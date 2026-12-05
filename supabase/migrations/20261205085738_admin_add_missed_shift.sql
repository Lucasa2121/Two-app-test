-- Correct a real worked date. Do not restart the undo window or write another
-- audit event if an active shift for that date already exists.
create function elevate_private.admin_add_missed_shift(p_employee uuid,p_date date)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 actor uuid:=auth.uid();
 changed integer;
begin
 if actor is null then raise exception 'Active Management account required' using errcode='42501'; end if;
 perform 1 from public.team_profiles where user_id=actor and active is true and role='admin' for share;
 if not found then raise exception 'Active Management account required' using errcode='42501'; end if;
 if p_date is null or not isfinite(p_date) or p_date>(now() at time zone 'America/New_York')::date then
  raise exception 'Choose today or an earlier shift date' using errcode='22023'; end if;
 perform 1 from public.team_profiles where user_id=p_employee and active is true and role in ('employee','admin') for share;
 if not found then raise exception 'Choose an active account' using errcode='22023'; end if;
 insert into public.shift_logs as existing(employee_id,shift_date,state)
 values(p_employee,p_date,'active')
 on conflict(employee_id,shift_date) do update set state='active',undone_at=null
 where existing.state is distinct from 'active';
 get diagnostics changed=row_count;
 if changed=0 then return jsonb_build_object('status','already_logged'); end if;
 insert into public.audit_events(actor_id,action,target_id,detail)
 values(actor,'admin_set_shift',p_employee,jsonb_build_object('date',p_date,'worked',true,'source','employee_management'));
 return jsonb_build_object('status','added');
end;
$$;
revoke all on function elevate_private.admin_add_missed_shift(uuid,date) from public,anon,authenticated;
grant execute on function elevate_private.admin_add_missed_shift(uuid,date) to authenticated;
create function public.admin_add_missed_shift(p_employee uuid,p_date date)
returns jsonb language sql security invoker set search_path=''
as $$ select elevate_private.admin_add_missed_shift(p_employee,p_date); $$;
revoke all on function public.admin_add_missed_shift(uuid,date) from public,anon,authenticated;
grant execute on function public.admin_add_missed_shift(uuid,date) to authenticated;
