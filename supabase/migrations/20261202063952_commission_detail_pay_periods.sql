create table public.commission_detail_imports(
 id uuid primary key default gen_random_uuid(),
 document_sha256 text not null unique check(document_sha256 ~ '^[0-9a-f]{64}$'),
 storage_path text not null,
 report_start date not null, report_end date not null,
 created_by uuid not null, created_at timestamptz not null default now(),
 check(report_end-report_start between 0 and 35)
);
create table public.commission_uploaded_days(
 employee_id uuid not null references public.team_profiles(user_id) on delete cascade,
 sale_day date not null,
 cents bigint not null check(cents between -1000000000 and 1000000000),
 source_id uuid not null references public.commission_detail_imports(id),
 source_end date not null,
 primary key(employee_id,sale_day)
);
create table public.commission_pay_period_estimates(
 employee_id uuid not null references public.team_profiles(user_id) on delete cascade,
 period_start date not null, period_end date not null, pay_date date not null,
 amount_cents bigint not null, covered_days int not null,
 last_report_date date not null, primary key(employee_id,period_start),
 check(period_end-period_start=13 and pay_date>=period_end and covered_days between 1 and 14)
);
alter table public.commission_detail_imports enable row level security;
alter table public.commission_uploaded_days enable row level security;
alter table public.commission_pay_period_estimates enable row level security;
revoke all on public.commission_detail_imports, public.commission_uploaded_days, public.commission_pay_period_estimates from public, anon, authenticated;
grant select on public.commission_pay_period_estimates to authenticated;
create policy commission_pay_period_private on public.commission_pay_period_estimates for select to authenticated
 using ((select public.is_team_admin()) or
   ((select public.is_active_employee()) and employee_id=(select auth.uid())));

create function elevate_private.post_commission_detail(p_start date,p_end date,p_digest text,p_roster jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid();
 v_source uuid;
 v_rep jsonb;
 v_employee uuid;
 v_employees uuid[]:='{}';
 v_matches int;
 v_item record;
 v_item_cents bigint;
 v_total bigint;
 v_periods jsonb;
 v_period jsonb;
 v_begin date;
 v_end date;
 v_pay date;
 v_touched int:=0;
 v_partial int:=0;
 v_covered int;
 day_count int;
 matched_days int;
begin
 if v_actor is null or not coalesce(public.is_team_admin(),false) then raise exception 'Management sign-in required' using errcode='42501'; end if;
 if p_start is null or p_end is null or p_end-p_start not between 0 and 35 or p_end>(now() at time zone 'America/New_York')::date
  or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_roster) is distinct from 'array' then raise exception 'Invalid report range or file'; end if;
 if jsonb_array_length(p_roster) not between 1 and 50 or octet_length(p_roster::text)>100000 then raise exception 'Invalid report size'; end if;
 perform pg_advisory_xact_lock(hashtext('elevate-commission-detail'));
 if exists(select 1 from public.commission_detail_imports where document_sha256=p_digest) then return jsonb_build_object('duplicate',true); end if;

 -- Choose the latest approved calendar that covers each day. Duplicated
 -- entries within that calendar are rejected, as are gaps and different
 -- rules versions assigning the same day to overlapping periods.
 select coalesce(jsonb_agg(distinct slot.period),'[]'::jsonb),count(*),count(distinct d.day) into v_periods,day_count,matched_days
 from generate_series(p_start::timestamp,p_end::timestamp,interval '1 day') as d(day)
 cross join lateral (
   select distinct c.period
   from (
    select value as period, dense_rank() over(order by r.effective_month desc,r.approved_at desc) priority
    from public.monthly_estimator_rules r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.rules->'payroll_calendar')='array' then r.rules->'payroll_calendar' else '[]'::jsonb end)
    where r.kind='commission' and value->>'start'<=d.day::date::text and value->>'end'>=d.day::date::text
   ) c where c.priority=1
 ) as slot;
 if matched_days<>p_end-p_start+1 then raise exception 'Upload Commission Rules covering every report date before posting'; end if;
 if day_count<>matched_days then raise exception 'Conflicting payroll calendar for these dates'; end if;
 for v_period in select value from jsonb_array_elements(v_periods) loop
  v_begin:=(v_period->>'start')::date;v_end:=(v_period->>'end')::date;v_pay:=(v_period->>'payDate')::date;
  if v_begin is null or v_end is null or v_pay is null or v_end-v_begin<>13 or v_pay-v_end not between 0 and 28
   or exists(select 1 from jsonb_array_elements(v_periods) o where o<>v_period and daterange((o->>'start')::date,(o->>'end')::date,'[]')&&daterange(v_begin,v_end,'[]'))
   then raise exception 'Conflicting payroll calendar for these dates'; end if;
 end loop;

 if not exists(select 1 from storage.objects o where o.bucket_id='management-report-files' and o.name=v_actor::text||'/commission/'||p_digest||'.pdf')
 then raise exception 'The original report was not saved privately; nothing was posted'; end if;
 insert into public.commission_detail_imports(document_sha256,storage_path,report_start,report_end,created_by)
 values(p_digest,v_actor::text||'/commission/'||p_digest||'.pdf',p_start,p_end,v_actor) returning id into v_source;
 for v_rep in select value from jsonb_array_elements(p_roster) loop
  if jsonb_typeof(v_rep->'days') is distinct from 'object' or jsonb_typeof(v_rep->'amount_cents') is distinct from 'number'
    or nullif(btrim(v_rep->>'name'),'') is null then raise exception 'Invalid employee subtotal'; end if;
  select count(*),min(t.user_id::text)::uuid into v_matches,v_employee
    from public.team_profiles t where t.active is true and
      lower(regexp_replace(btrim(t.full_name),'\s+',' ','g'))=lower(regexp_replace(btrim(v_rep->>'name'),'\s+',' ','g'));
  if v_matches<>1 or v_employee=any(v_employees) then raise exception 'Every printed employee must match exactly one active Elevate account'; end if;
  v_employees:=array_append(v_employees,v_employee);
  v_total:=0;
  for v_item in select key,value from jsonb_each(v_rep->'days') loop
   if v_item.key !~ '^\d{4}-\d{2}-\d{2}$' or v_item.key::date not between p_start and p_end or
      jsonb_typeof(v_item.value)<>'number' or v_item.value::text !~ '^-?\d+$' then raise exception 'Invalid dated commission value'; end if;
   v_item_cents:=v_item.value::text::bigint;
   if v_item_cents not between -1000000000 and 1000000000 then raise exception 'Invalid dated commission value'; end if;
   v_total:=v_total+v_item_cents;
  end loop;
  if (v_rep->>'amount_cents') !~ '^-?\d+$' or v_total<>(v_rep->>'amount_cents')::bigint then raise exception 'Commission lines do not reconcile to the PDF subtotal'; end if;
  if exists(select 1 from public.commission_uploaded_days d where d.employee_id=v_employee and d.sale_day between p_start and p_end
    and d.source_end=p_end and d.cents<>coalesce((v_rep->'days'->>d.sale_day::text)::bigint,0))
  then raise exception 'An earlier export ending on the same date has different amounts; nothing was posted'; end if;

  insert into public.commission_uploaded_days as old(employee_id,sale_day,cents,source_id,source_end)
   select v_employee,d.day::date,coalesce((v_rep->'days'->>d.day::date::text)::bigint,0),v_source,p_end
    from generate_series(p_start::timestamp,p_end::timestamp,interval '1 day') as d(day)
  on conflict(employee_id,sale_day) do update set cents=excluded.cents,source_id=excluded.source_id,source_end=excluded.source_end
   where excluded.source_end>old.source_end;

  for v_period in select value from jsonb_array_elements(v_periods) loop
   v_begin:=(v_period->>'start')::date;v_end:=(v_period->>'end')::date;v_pay:=(v_period->>'payDate')::date;
   if exists(select 1 from public.commission_pay_period_estimates e where e.employee_id=v_employee
     and daterange(e.period_start,e.period_end,'[]')&&daterange(v_begin,v_end,'[]')
     and (e.period_start,e.period_end,e.pay_date)<>(v_begin,v_end,v_pay))
    then raise exception 'The configured schedule disagrees with a previously posted pay period'; end if;
   insert into public.commission_pay_period_estimates(employee_id,period_start,period_end,pay_date,amount_cents,covered_days,last_report_date)
    select v_employee,v_begin,v_end,v_pay,sum(cents),count(*),max(source_end)
      from public.commission_uploaded_days where employee_id=v_employee and sale_day between v_begin and v_end
    on conflict(employee_id,period_start) do update set amount_cents=excluded.amount_cents,
       covered_days=excluded.covered_days,last_report_date=excluded.last_report_date
    returning covered_days into v_covered;
   v_touched:=v_touched+1;
   if v_covered<14 then v_partial:=v_partial+1; end if;
  end loop;
 end loop;
 return jsonb_build_object('duplicate',false,'employees',cardinality(v_employees),'estimates',v_touched,'partial',v_partial);
end $$;
revoke all on function elevate_private.post_commission_detail(date,date,text,jsonb) from public,anon,authenticated;
grant execute on function elevate_private.post_commission_detail(date,date,text,jsonb) to authenticated;
create function public.post_commission_detail(p_start date,p_end date,p_digest text,p_roster jsonb) returns jsonb
 language sql security invoker set search_path='' as $$
 select elevate_private.post_commission_detail(p_start,p_end,p_digest,p_roster);
$$;
revoke all on function public.post_commission_detail(date,date,text,jsonb) from public,anon,authenticated;
grant execute on function public.post_commission_detail(date,date,text,jsonb) to authenticated;
