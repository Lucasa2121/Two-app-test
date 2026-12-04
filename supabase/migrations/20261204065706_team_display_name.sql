-- A cosmetic display label; canonical full_name and att_uid remain unchanged.
alter table public.team_profiles add column display_name text;
alter table public.team_profiles add constraint team_profiles_display_name_valid
 check (display_name is null or (
  char_length(display_name) between 1 and 48
  and display_name !~ '[[:cntrl:]]'
  and display_name = regexp_replace(display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g')
 ));

create function elevate_private.set_team_display_name(p_employee_id uuid,p_display_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid := auth.uid();
 v_previous text;
 v_name text;
begin
 if v_actor is null or not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required' using errcode='42501';
 end if;
 v_name:=nullif(regexp_replace(p_display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'),'');
 if v_name is not null and (char_length(v_name)>48 or v_name ~ '[[:cntrl:]]') then
  raise exception 'Enter a display name of 48 characters or fewer on one line.' using errcode='22023';
 end if;
 select p.display_name into v_previous from public.team_profiles p
 where p.user_id=p_employee_id for update;
 if not found then raise exception 'This account does not exist.' using errcode='22023'; end if;
 if v_previous is distinct from v_name then
  update public.team_profiles set display_name=v_name where user_id=p_employee_id;
  insert into public.audit_events(actor_id,action,target_id,detail)
  values(v_actor,'set_team_display_name',p_employee_id,jsonb_build_object('display_name_set',v_name is not null));
 end if;
 return jsonb_build_object('display_name',v_name);
end $$;

create function public.set_team_display_name(p_employee_id uuid,p_display_name text)
returns jsonb language sql security invoker set search_path='' as $$
 select elevate_private.set_team_display_name(p_employee_id,p_display_name);
$$;
revoke all on function elevate_private.set_team_display_name(uuid,text),public.set_team_display_name(uuid,text) from public,anon,authenticated;
grant execute on function elevate_private.set_team_display_name(uuid,text),public.set_team_display_name(uuid,text) to authenticated;
