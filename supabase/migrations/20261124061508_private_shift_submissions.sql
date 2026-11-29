create table public.shift_submissions (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null default auth.uid() references public.team_profiles(user_id),
 report_end date not null,
 shift_number numeric not null check(shift_number>0 and shift_number<=60 and mod(shift_number,.5)=0),
 actuals jsonb not null check(jsonb_typeof(actuals)='object' and actuals ?& array['VGA','UP','CRU','FN','INT','OPPS','EVENTS']
 and not jsonb_path_exists(actuals,'$.* ? (@.type() != "number" || @ < 0)')),
 gp numeric, htp numeric, apo numeric,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 created_at timestamptz not null default clock_timestamp()
);
create unique index one_report_per_shift on public.shift_submissions(employee_id,date_trunc('month',report_end::timestamp),shift_number) where status<>'rejected';
create unique index one_shift_report_per_day on public.shift_submissions(employee_id,report_end) where status<>'rejected';
alter table public.shift_submissions enable row level security;
revoke all on public.shift_submissions from public,anon,authenticated;
grant select on public.shift_submissions to authenticated;
grant insert(report_end,shift_number,actuals,gp,htp,apo),update(status) on public.shift_submissions to authenticated;
create policy view_shift_submissions on public.shift_submissions for select to authenticated using
 ((select public.is_team_admin()) or (employee_id=(select auth.uid()) and (select public.is_active_employee())));
create policy submit_own_report on public.shift_submissions for insert to authenticated with check
 (employee_id=(select auth.uid()) and (select public.is_active_employee()) and status='pending'
 and report_end<=(now() at time zone 'America/New_York')::date
 and exists(select 1 from public.app_options where key='allow_individual_uploads' and value='true'::jsonb));
create policy review_shift_submission on public.shift_submissions for update to authenticated
 using ((select public.is_team_admin()) and status='pending') with check ((select public.is_team_admin()) and status in ('approved','rejected'));
