-- Accounts and their personal rows are removed in one transaction only after
-- a read-only inventory, explicit confirmation, and an active admin check.
create or replace function elevate_private.employee_deactivation_summary(p_employee_id uuid)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
 p public.team_profiles%rowtype;
 blockers text[] := '{}';
 target_uid text;
begin
 if auth.uid() is null or not coalesce(public.is_team_admin(),false) then
  raise exception 'Active administrator required' using errcode='42501';
 end if;
 select * into p from public.team_profiles where user_id=p_employee_id;
 if not found or p_employee_id=auth.uid() or p.role is distinct from 'employee'
    or exists(select 1 from elevate_private.protected_elevate_owners where user_id=p_employee_id) then
  raise exception 'Only employee accounts can be removed. Administrator accounts are protected.' using errcode='42501';
 end if;
 target_uid:=upper(trim(p.att_uid));
 if coalesce(target_uid,'')='' or not exists(select 1 from auth.users where id=p_employee_id) then
  blockers:=array_append(blockers,'The employee login or AT&T UID could not be verified.');
 end if;
 if exists(select 1 from public.team_profiles other where other.user_id<>p_employee_id and upper(trim(other.att_uid))=target_uid) then
  blockers:=array_append(blockers,'This AT&T UID is linked to multiple accounts. Resolve the duplicate before deleting.');
 end if;
 if exists(select 1 from public.employee_kpis k where k.employee_id=p_employee_id
   and not exists(select 1 from public.collective_store_totals t where t.report_id=k.report_id)) then
  blockers:=array_append(blockers,'An older linked Sales report does not have independent store totals. Preserve its totals before deleting this employee.');
 end if;
 if exists(select 1 from public.employee_monthly_history e where e.employee_id=p_employee_id
   and not exists(select 1 from public.store_monthly_history h join public.store_snapshot_backups b using(month)
    where h.month=e.month and
     (h.report_end,h.gp,h.voice,h.upgrades,h.cru,h.firstnet,h.internet,h.opportunities,h.events,h.hometech,h.apo)
     is not distinct from
     (b.report_end,b.gp,b.voice,b.upgrades,b.cru,b.firstnet,b.internet,b.opportunities,b.events,b.hometech,b.apo))) then
  blockers:=array_append(blockers,'A month of team history has no matching store backup. Preserve that history before deleting this employee.');
 end if;
 if exists(select 1 from storage.objects o where o.owner_id=p_employee_id::text or o.owner=p_employee_id) then
  blockers:=array_append(blockers,'This login owns uploaded files. Review those files separately before deleting the account.');
 end if;
 if exists(select 1 from public.audit_events where actor_id=p_employee_id)
  or exists(select 1 from public.kpi_reports where uploaded_by=p_employee_id)
  or exists(select 1 from public.report_imports where uploaded_by=p_employee_id)
  or exists(select 1 from public.payout_plans where uploaded_by=p_employee_id)
  or exists(select 1 from public.fast_start_goals where updated_by=p_employee_id)
  or exists(select 1 from public.employee_payouts where approved_by=p_employee_id and employee_id is distinct from p_employee_id)
  or exists(select 1 from public.estimate_publications where approved_by=p_employee_id and employee_id is distinct from p_employee_id)
  or exists(select 1 from public.rep_shift_tests where updated_by=p_employee_id and employee_id is distinct from p_employee_id)
  or exists(select 1 from public.commission_detail_imports where created_by=p_employee_id)
  or exists(select 1 from public.payout_rule_review_queue where created_by=p_employee_id)
  or exists(select 1 from public.management_kpi_snapshots where approved_by=p_employee_id)
  or exists(select 1 from public.store_snapshot_backups where captured_by=p_employee_id) then
  blockers:=array_append(blockers,'This login is linked to shared reports or past admin actions. An administrator must review those records separately.');
 end if;
 return jsonb_build_object(
  'employee_id',p_employee_id,'att_uid',target_uid,'name',p.full_name,'active',p.active,'created_at',p.created_at,
  'blockers',to_jsonb(blockers),
  'counts',jsonb_build_object(
   'shifts',(select count(*) from public.shift_logs where employee_id=p_employee_id),
   'sales',(select count(*) from public.employee_kpis where employee_id=p_employee_id),
   'pending_sales',(select count(*) from elevate_private.collective_unlinked_rows where att_uid=target_uid),
   'history',(select count(*) from public.employee_monthly_history where employee_id=p_employee_id),
   'submissions',(select count(*) from public.shift_submissions where employee_id=p_employee_id),
   'payouts',(select count(*) from public.employee_payouts where employee_id=p_employee_id),
   'estimates',(select count(*) from public.estimate_publications where employee_id=p_employee_id)
     +(select count(*) from public.commission_pay_period_estimates where employee_id=p_employee_id),
   'commission_days',(select count(*) from public.commission_uploaded_days where employee_id=p_employee_id),
   'shift_overrides',(select count(*) from public.rep_shift_tests where employee_id=p_employee_id)
  ));
end;
$$;

create or replace function elevate_private.confirm_employee_deactivation(
 p_employee_id uuid,p_expected jsonb
) returns void
language plpgsql security definer set search_path=''
as $$
declare
 v_actor uuid := auth.uid();
 v_current jsonb;
 v_uid text;
begin
 -- Lock the actor's authorization and both target identities for the duration.
 perform 1 from public.team_profiles where user_id=v_actor and active and role='admin' for share;
 if not found then raise exception 'Active administrator required' using errcode='42501'; end if;
 if p_employee_id is null or p_employee_id=v_actor then raise exception 'Cannot remove your own account' using errcode='42501'; end if;
 -- Fail before acquiring a target lock for other admins.
 perform 1 from public.team_profiles where user_id=p_employee_id and role='employee' for update;
 if not found then raise exception 'Only employee accounts can be removed' using errcode='42501'; end if;
 perform 1 from auth.users where id=p_employee_id for update;
 v_current:=elevate_private.employee_deactivation_summary(p_employee_id);
 if jsonb_array_length(v_current->'blockers')<>0 then
  raise exception 'Account cannot be removed until the warning screen checks pass';
 end if;
 if v_current is distinct from p_expected then
  raise exception 'Employee records changed. Close the warning and open it again before deleting.' using errcode='40001';
 end if;
 v_uid:=v_current->>'att_uid';

 delete from elevate_private.collective_unlinked_rows where att_uid=v_uid;
 delete from public.estimate_publications where employee_id=p_employee_id;
 delete from public.employee_payouts where employee_id=p_employee_id;
 delete from public.shift_submissions where employee_id=p_employee_id;
 delete from public.shift_logs where employee_id=p_employee_id;
 delete from public.employee_kpis where employee_id=p_employee_id;
 -- The profile, sessions, monthly history, commission rows, and any beta
 -- overrides cascade from the Auth identity. Do not touch shared source files.
 delete from auth.users where id=p_employee_id;
 if not found or exists(select 1 from public.team_profiles where user_id=p_employee_id) then
  raise exception 'Account deletion did not complete';
 end if;
 insert into public.audit_events(actor_id,action,target_id,detail)
  values(v_actor,'delete_employee_account',p_employee_id,jsonb_build_object('counts',v_current->'counts'));
end;
$$;

create or replace function public.management_employee_deactivation_preflight(p_employee_id uuid)
returns jsonb language sql security invoker set search_path=''
as $$ select elevate_private.employee_deactivation_summary(p_employee_id); $$;

create or replace function public.management_confirm_employee_deactivation(
 p_employee_id uuid,p_expected jsonb
) returns void language sql security invoker set search_path=''
as $$ select elevate_private.confirm_employee_deactivation(p_employee_id,p_expected); $$;

revoke all on function elevate_private.employee_deactivation_summary(uuid),
 elevate_private.confirm_employee_deactivation(uuid,jsonb),
 public.management_employee_deactivation_preflight(uuid),
 public.management_confirm_employee_deactivation(uuid,jsonb)
 from public,anon,authenticated;
grant execute on function elevate_private.employee_deactivation_summary(uuid),
 elevate_private.confirm_employee_deactivation(uuid,jsonb),
 public.management_employee_deactivation_preflight(uuid),
 public.management_confirm_employee_deactivation(uuid,jsonb)
 to authenticated;
