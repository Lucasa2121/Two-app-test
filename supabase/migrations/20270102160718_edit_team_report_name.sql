-- Edit the report-matching name without changing the identity or history.
create function elevate_private.set_team_report_name(p_employee_id uuid,p_expected_name text,p_full_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 prior_name text;
 new_name text;
begin
 if actor is null or not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required.' using errcode='42501';
 end if;
 new_name := regexp_replace(btrim(p_full_name),'\s+',' ','g');
 if new_name is null or char_length(btrim(new_name)) not between 1 and 100
    or p_full_name ~ '[[:cntrl:]]' then
  raise exception 'Enter a report name of 1–100 characters on one line.' using errcode='22023';
 end if;
 new_name := btrim(new_name);
 -- Reuse the commission import lock so its name matching cannot straddle this edit.
 perform pg_advisory_xact_lock(hashtext('elevate-commission-detail'));
 lock table public.team_profiles in share row exclusive mode;
 if not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required.' using errcode='42501';
 end if;
 select full_name into prior_name from public.team_profiles where user_id=p_employee_id;
 if not found then raise exception 'This account no longer exists.' using errcode='22023'; end if;
 if prior_name is distinct from p_expected_name then
  raise exception 'The name changed. Reopen Edit name and try again.' using errcode='40001';
 end if;
 if prior_name is distinct from new_name then
  if exists(select 1 from public.team_profiles where user_id<>p_employee_id
     and lower(regexp_replace(btrim(full_name),'\s+',' ','g'))=lower(new_name)) then
   raise exception 'That report name already belongs to another account.' using errcode='23505';
  end if;
  update public.team_profiles set full_name=new_name where user_id=p_employee_id;
  insert into public.audit_events(actor_id,action,target_id,detail)
   values(actor,'set_team_report_name',p_employee_id,'{}'::jsonb);
 end if;
 return jsonb_build_object('full_name',new_name);
end;
$$;

create function public.set_team_report_name(p_employee_id uuid,p_expected_name text,p_full_name text)
returns jsonb language sql security invoker set search_path='' as $$
 select elevate_private.set_team_report_name(p_employee_id,p_expected_name,p_full_name);
$$;
revoke all on function elevate_private.set_team_report_name(uuid,text,text),public.set_team_report_name(uuid,text,text) from public,anon,authenticated;
grant execute on function elevate_private.set_team_report_name(uuid,text,text),public.set_team_report_name(uuid,text,text) to authenticated;
