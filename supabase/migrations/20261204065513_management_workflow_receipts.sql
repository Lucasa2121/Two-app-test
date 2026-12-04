-- Admin-only workflow summaries. Keep private values and stored PDF bytes out of this response.
create function elevate_private.management_workflow_status(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 today date := (now() at time zone 'America/New_York')::date;
 v_sales record;
 v_commission record;
 v_known boolean;
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Management sign-in required' using errcode='42501'; end if;
 select r.id,r.report_end,r.created_at into v_sales
 from public.kpi_reports r join public.collective_store_totals t on t.report_id=r.id
 where r.status='published' and r.report_end<=today and (p_report_id is null or r.id=p_report_id)
 order by r.report_end desc,r.created_at desc,r.id desc limit 1;
 if p_report_id is not null and v_sales.id is null then raise exception 'Published Sales receipt was not found'; end if;
 select c.report_end,c.created_at into v_commission from public.commission_detail_imports c
 where c.report_end<=today order by c.report_end desc,c.created_at desc,c.id desc limit 1;
 v_known := v_sales.id is null or v_sales.report_end<date_trunc('month',today)::date
  or exists(select 1 from elevate_private.collective_refresh_sources s where s.report_id=v_sales.id)
  or exists(select 1 from public.collective_store_totals t where t.report_id=v_sales.id and
      t.employee_count=(select count(*) from public.employee_kpis e where e.report_id=v_sales.id));
 return jsonb_build_object(
  'sales_id',v_sales.id,'sales_through',v_sales.report_end,'sales_updated_at',v_sales.created_at,
  'sales_matching_available',v_known,
  'unmatched_uids',case when v_known and (p_report_id is not null or v_sales.report_end>=date_trunc('month',today)::date)
     then coalesce((select jsonb_agg(u.att_uid order by u.att_uid)
               from elevate_private.collective_unlinked_rows u where u.report_id=v_sales.id),'[]'::jsonb)
     else '[]'::jsonb end,
  'commission_through',v_commission.report_end,'commission_updated_at',v_commission.created_at,
  'pending_rules',(select count(*) from public.payout_rule_review_queue where status='pending'),
  'pending_reports',(select count(*) from public.report_imports where status in ('pending','reviewed'))
                   +(select count(*) from public.shift_submissions where status='pending'));
end $$;

create function public.management_workflow_status(p_report_id uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select elevate_private.management_workflow_status(p_report_id)
$$;

-- Only correct a verified employee UID on an account without existing Sales history.
-- Link the exact still-unmatched row in the same transaction or change nothing.
create function elevate_private.correct_uid_and_link_sales(
 p_report_id uuid,p_employee_id uuid,p_expected_uid text,p_report_uid text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 today date := (now() at time zone 'America/New_York')::date;
 v_report_id uuid;
 v_target record;
 v_result jsonb;
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Management sign-in required' using errcode='42501'; end if;
 if p_report_uid is null or p_report_uid !~ '^[A-Z]{2}[0-9]{3,6}[A-Z0-9]*$'
  or char_length(p_report_uid)>25 then raise exception 'Invalid report UID'; end if;
 select r.id into v_report_id from public.kpi_reports r
 join public.collective_store_totals t on t.report_id=r.id
 where r.status='published' and r.report_end between date_trunc('month',today)::date and today
 order by r.report_end desc limit 1 for update of r;
 if v_report_id is null or v_report_id is distinct from p_report_id then
  raise exception 'A newer report is active. Reopen Check rep matches.';
 end if;
 if not exists(select 1 from elevate_private.collective_unlinked_rows u
   where u.report_id=v_report_id and u.att_uid=p_report_uid) then
  raise exception 'This report row is no longer waiting for a match.';
 end if;
 select p.att_uid,p.role,p.active into v_target from public.team_profiles p where p.user_id=p_employee_id for update;
 if not found or v_target.active is distinct from true or v_target.role is distinct from 'employee'
  or upper(btrim(v_target.att_uid)) is distinct from upper(btrim(p_expected_uid))
 then raise exception 'The selected employee account changed. Reopen Check rep matches.'; end if;
 if exists(select 1 from public.team_profiles p where p.user_id<>p_employee_id and upper(btrim(p.att_uid))=p_report_uid)
 then raise exception 'This AT&T UID already belongs to another account.'; end if;
 if exists(select 1 from public.employee_kpis where employee_id=p_employee_id)
  or exists(select 1 from public.employee_monthly_history where employee_id=p_employee_id)
  or exists(select 1 from public.shift_submissions where employee_id=p_employee_id)
  or exists(select 1 from elevate_private.collective_unlinked_rows where att_uid=upper(btrim(v_target.att_uid)) and att_uid<>p_report_uid)
 then raise exception 'This account already has Sales records or an unmatched row under its old UID. No information was changed.'; end if;
 update public.team_profiles set att_uid=p_report_uid where user_id=p_employee_id;
 v_result:=elevate_private.refresh_employee_sales(p_employee_id,null,null,null);
 if v_result->>'status' is distinct from 'linked' then
  raise exception 'The Sales row could not be linked. No information was changed.';
 end if;
 insert into public.audit_events(actor_id,action,target_id,detail)
 values(auth.uid(),'correct_uid_and_link_sales',p_employee_id,jsonb_build_object('report_id',v_report_id));
 return v_result;
end $$;

create function public.correct_uid_and_link_sales(p_report_id uuid,p_employee_id uuid,p_expected_uid text,p_report_uid text)
returns jsonb language sql security invoker set search_path='' as $$
 select elevate_private.correct_uid_and_link_sales(p_report_id,p_employee_id,p_expected_uid,p_report_uid)
$$;
revoke all on function elevate_private.management_workflow_status(uuid),public.management_workflow_status(uuid),
 elevate_private.correct_uid_and_link_sales(uuid,uuid,text,text),public.correct_uid_and_link_sales(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function elevate_private.management_workflow_status(uuid),public.management_workflow_status(uuid),
 elevate_private.correct_uid_and_link_sales(uuid,uuid,text,text),public.correct_uid_and_link_sales(uuid,uuid,text,text) to authenticated;
