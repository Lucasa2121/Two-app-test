-- Removable calculator overrides. Never writes a shift log or affects payroll.
insert into public.app_options(key,value) values ('beta_shift_tests','false'::jsonb) on conflict (key) do nothing;

create table public.rep_shift_tests (
 employee_id uuid not null references public.team_profiles(user_id) on delete cascade,
 store_month date not null check (extract(day from store_month)=1),
 shift_count integer not null check (shift_count between 0 and 31),
 updated_by uuid references public.team_profiles(user_id) on delete set null,
 updated_at timestamptz not null default now(),
 primary key(employee_id,store_month)
);
alter table public.rep_shift_tests enable row level security;
revoke all on public.rep_shift_tests from public, anon, authenticated;
grant select on public.rep_shift_tests to authenticated;
create policy rep_shift_tests_reader on public.rep_shift_tests for select to authenticated
 using ((select exists(select 1 from public.app_options where key='beta_shift_tests' and value='true'::jsonb))
  and ((select public.is_team_admin()) or
       (employee_id=(select auth.uid()) and (select public.is_active_employee()))));

create function elevate_private.set_test_shifts(p_employee_id uuid,p_shift_count integer) returns void
language plpgsql security definer set search_path = ''
as $$
declare
 month_start date:=date_trunc('month',now() at time zone 'America/New_York')::date;
 max_shifts integer:=extract(day from month_start+interval '1 month' - interval '1 day');
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 if not exists(select 1 from public.app_options where key='beta_shift_tests' and value='true'::jsonb)
 then raise exception 'Beta shift testing is off'; end if;
 if not exists(select 1 from public.team_profiles p where p.user_id=p_employee_id and p.active is true)
 then raise exception 'Active account required'; end if;
 if p_shift_count is null then
  delete from public.rep_shift_tests where employee_id=p_employee_id and store_month=month_start;
  return;
 end if;
 if p_shift_count<0 or p_shift_count>max_shifts then raise exception 'Invalid shift count for this month'; end if;
 insert into public.rep_shift_tests(employee_id,store_month,shift_count,updated_by)
 values(p_employee_id,month_start,p_shift_count,auth.uid())
 on conflict(employee_id,store_month) do update
 set shift_count=excluded.shift_count,updated_by=excluded.updated_by,updated_at=now();
end;
$$;
revoke all on function elevate_private.set_test_shifts(uuid,integer) from public, anon, authenticated;
grant execute on function elevate_private.set_test_shifts(uuid,integer) to authenticated;

create function public.admin_set_test_shifts(p_employee_id uuid,p_shift_count integer) returns void
language sql security invoker set search_path = ''
as $$ select elevate_private.set_test_shifts(p_employee_id,p_shift_count); $$;
revoke all on function public.admin_set_test_shifts(uuid,integer) from public, anon, authenticated;
grant execute on function public.admin_set_test_shifts(uuid,integer) to authenticated;

create function elevate_private.enable_test_shifts(p_enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 update public.app_options set value=to_jsonb(coalesce(p_enabled,false)) where key='beta_shift_tests';
end;
$$;
revoke all on function elevate_private.enable_test_shifts(boolean) from public, anon, authenticated;
grant execute on function elevate_private.enable_test_shifts(boolean) to authenticated;

create function public.admin_enable_test_shifts(p_enabled boolean) returns void
language sql security invoker set search_path = ''
as $$ select elevate_private.enable_test_shifts(p_enabled); $$;
revoke all on function public.admin_enable_test_shifts(boolean) from public, anon, authenticated;
grant execute on function public.admin_enable_test_shifts(boolean) to authenticated;
