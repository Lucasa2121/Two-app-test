-- Keep only unmatched rows, in the private schema. Each row is consumed
-- when a manager links it to an active account; no change to the store total.
create table elevate_private.collective_refresh_sources(
  report_id uuid primary key references public.kpi_reports(id) on delete cascade
);
create table elevate_private.collective_unlinked_rows(
  report_id uuid not null references elevate_private.collective_refresh_sources(report_id) on delete cascade,
  att_uid text not null, payload jsonb not null, primary key(report_id,att_uid)
);
alter table elevate_private.collective_refresh_sources enable row level security;
alter table elevate_private.collective_unlinked_rows enable row level security;
revoke all on elevate_private.collective_refresh_sources,elevate_private.collective_unlinked_rows from public,anon,authenticated;

create function elevate_private.check_sales_refresh_rows(p_rows jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare
 rowdata jsonb;
 k text;
 seen text[]:='{}';
 required constant text[]:=array['VGA','UP','CRU','FN','INT','OPPS','EVENTS'];
 uid text;
begin
 if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Invalid Sales PDF rows'; end if;
 if jsonb_array_length(p_rows) not between 1 and 50 or octet_length(p_rows::text)>50000 then raise exception 'Unsupported Sales PDF row count'; end if;
 for rowdata in select value from jsonb_array_elements(p_rows) loop
   uid:=rowdata->>'uid';
   if uid is null or uid !~ '^[A-Z]{2}[0-9]{3,6}[A-Z0-9]*$' or char_length(uid)>25 or uid=any(seen) then raise exception 'Invalid or duplicate AT&T UID'; end if;
   seen:=array_append(seen,uid);
   if jsonb_typeof(rowdata->'actuals') is distinct from 'object' then raise exception 'Missing Sales KPI values'; end if;
   if not (rowdata->'actuals' ?& required) or (select count(*) from jsonb_object_keys(rowdata->'actuals'))<>7 then raise exception 'Missing or unexpected Sales KPI values'; end if;
   foreach k in array required loop
    if jsonb_typeof(rowdata->'actuals'->k) is distinct from 'number' or (rowdata->'actuals'->>k)::numeric not between 0 and 1000000000 then raise exception 'Invalid Sales KPI value'; end if;
   end loop;
   foreach k in array ARRAY['gp','apo','htp'] loop
    if jsonb_typeof(rowdata->k) is distinct from 'number' or (rowdata->>k)::numeric not between 0 and 1000000000 then raise exception 'Invalid Sales metric'; end if;
   end loop;
 end loop;
end $$;
revoke all on function elevate_private.check_sales_refresh_rows(jsonb) from public,anon,authenticated;

create function elevate_private.sales_refresh_totals(p_rows jsonb) returns jsonb
language sql immutable set search_path='' as $$
select jsonb_object_agg(metric,n)
from (
 select metric,round(sum(metrics.value::numeric),2) as n
 from jsonb_array_elements(p_rows) r
 cross join lateral jsonb_each_text((r->'actuals')||jsonb_build_object('gp',r->'gp','HTP',r->'htp')) as metrics(metric,value)
 group by metric
) totals
$$;
revoke all on function elevate_private.sales_refresh_totals(jsonb) from public,anon,authenticated;

create function elevate_private.publish_sales_with_refresh(p_start date,p_end date,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_report uuid;
 linked jsonb;
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Management sign-in required' using errcode='42501'; end if;
 perform elevate_private.check_sales_refresh_rows(p_rows);
 if p_start is null or p_end is null or p_start<>date_trunc('month',p_end)::date or p_end<p_start or p_end>(now() at time zone 'America/New_York')::date then raise exception 'Invalid Sales report dates'; end if;
 if exists(select 1 from public.team_profiles t join jsonb_array_elements(p_rows) r on upper(btrim(t.att_uid))=r->>'uid' where t.active group by upper(btrim(t.att_uid)) having count(*)>1)
  then raise exception 'More than one account matches an AT&T UID'; end if;
 select coalesce(jsonb_agg(jsonb_set(r,'{uid}',to_jsonb(t.att_uid))),'[]'::jsonb) into linked
 from jsonb_array_elements(p_rows) r join public.team_profiles t on t.active and upper(btrim(t.att_uid))=r->>'uid';
 if jsonb_array_length(linked)=0 then raise exception 'No active employee accounts matched; check their AT&T UIDs'; end if;
 v_report:=public.publish_collective_report_with_store(p_start,p_end,linked,jsonb_array_length(p_rows),elevate_private.sales_refresh_totals(p_rows));
 insert into elevate_private.collective_refresh_sources values(v_report);
 insert into elevate_private.collective_unlinked_rows(report_id,att_uid,payload)
 select v_report,r->>'uid',r from jsonb_array_elements(p_rows) r
 where not exists(select 1 from jsonb_array_elements(linked) l where upper(btrim(l->>'uid'))=r->>'uid');
 return jsonb_build_object('report_id',v_report,'matched',jsonb_array_length(linked),'rows',jsonb_array_length(p_rows));
end $$;
revoke all on function elevate_private.publish_sales_with_refresh(date,date,jsonb) from public,anon,authenticated;
grant execute on function elevate_private.publish_sales_with_refresh(date,date,jsonb) to authenticated;
create function public.publish_sales_with_refresh(p_start date,p_end date,p_rows jsonb) returns jsonb
language sql security invoker set search_path='' as $$
 select elevate_private.publish_sales_with_refresh(p_start,p_end,p_rows);
$$;
revoke all on function public.publish_sales_with_refresh(date,date,jsonb) from public,anon,authenticated;
grant execute on function public.publish_sales_with_refresh(date,date,jsonb) to authenticated;

create function elevate_private.refresh_employee_sales(p_employee_id uuid,p_start date,p_end date,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 t_uid text;
 v_report record;
 v_row jsonb;
 today date:=(now() at time zone 'America/New_York')::date;
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Management sign-in required' using errcode='42501'; end if;
 select upper(btrim(att_uid)) into t_uid from public.team_profiles where user_id=p_employee_id and active;
 if not found or t_uid is null or t_uid !~ '^[A-Z]{2}[0-9]{3,6}[A-Z0-9]*$' then raise exception 'Set a valid AT&T UID on the active account first'; end if;
 if (select count(*) from public.team_profiles where active and upper(btrim(att_uid))=t_uid)<>1 then raise exception 'More than one account matches that AT&T UID'; end if;
 select r.id,r.report_start,r.report_end,s.employee_count,s.totals into v_report
 from public.kpi_reports r join public.collective_store_totals s on s.report_id=r.id
 where r.status='published' and r.report_end between date_trunc('month',today)::date and today
 order by r.report_end desc limit 1 for update of r;
 if not found then return jsonb_build_object('status','no_report'); end if;
 if exists(select 1 from public.employee_kpis where report_id=v_report.id and employee_id=p_employee_id)
 then return jsonb_build_object('status','already_linked','report_end',v_report.report_end); end if;
 if not exists(select 1 from elevate_private.collective_refresh_sources where report_id=v_report.id) then
   if p_rows is null then return jsonb_build_object('status','need_original','report_end',v_report.report_end); end if;
   perform elevate_private.check_sales_refresh_rows(p_rows);
   if p_start is distinct from v_report.report_start or p_end is distinct from v_report.report_end
     or jsonb_array_length(p_rows)<>v_report.employee_count or elevate_private.sales_refresh_totals(p_rows)<>v_report.totals
     then raise exception 'The selected PDF does not match the already-posted report dates, rows and store totals'; end if;
   if not exists(select 1 from public.employee_kpis where report_id=v_report.id)
     or exists(
       select 1 from public.employee_kpis e join public.team_profiles p on p.user_id=e.employee_id
       where e.report_id=v_report.id and not exists (
         select 1 from jsonb_array_elements(p_rows) j where j->>'uid'=upper(btrim(p.att_uid))
         and j->'actuals'=e.actuals and (j->>'gp')::numeric is not distinct from e.gp
         and (j->>'apo')::numeric is not distinct from e.apo and (j->>'htp')::numeric is not distinct from e.htp
       )
     ) then raise exception 'The selected PDF does not match the employee figures already posted'; end if;
   insert into elevate_private.collective_refresh_sources values(v_report.id);
   insert into elevate_private.collective_unlinked_rows(report_id,att_uid,payload)
   select v_report.id,r->>'uid',r from jsonb_array_elements(p_rows) r where not exists(
     select 1 from public.employee_kpis e join public.team_profiles p on p.user_id=e.employee_id
      where e.report_id=v_report.id and upper(btrim(p.att_uid))=r->>'uid'
   );
 end if;

 select payload into v_row from elevate_private.collective_unlinked_rows where report_id=v_report.id and att_uid=t_uid;
 if not found then return jsonb_build_object('status','uid_not_found','report_end',v_report.report_end); end if;
 insert into public.employee_kpis(report_id,employee_id,actuals,gp,apo,htp)
 values(v_report.id,p_employee_id,v_row->'actuals',(v_row->>'gp')::numeric,(v_row->>'apo')::numeric,(v_row->>'htp')::numeric);
 delete from elevate_private.collective_unlinked_rows where report_id=v_report.id and att_uid=t_uid;
 insert into public.audit_events(actor_id,action,target_id,detail)
 values(auth.uid(),'link_collective_sales_employee',p_employee_id,jsonb_build_object('report_id',v_report.id));
 return jsonb_build_object('status','linked','report_end',v_report.report_end);
end $$;
revoke all on function elevate_private.refresh_employee_sales(uuid,date,date,jsonb) from public,anon,authenticated;
grant execute on function elevate_private.refresh_employee_sales(uuid,date,date,jsonb) to authenticated;
create function public.refresh_employee_sales(p_employee_id uuid,p_start date default null,p_end date default null,p_rows jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select elevate_private.refresh_employee_sales(p_employee_id,p_start,p_end,p_rows);
$$;
revoke all on function public.refresh_employee_sales(uuid,date,date,jsonb) from public,anon,authenticated;
grant execute on function public.refresh_employee_sales(uuid,date,date,jsonb) to authenticated;
