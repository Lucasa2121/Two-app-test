-- Isolated test work. Historical plans and published estimates are append-only.
create unique index payout_plan_document_version on public.payout_plans
  (plan_type,effective_from,(extracted_rules->>'sha256'))
  where extracted_rules ? 'sha256';

create function public.guard_reviewed_plan() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'approved' then raise exception 'Approved plan versions are immutable'; end if;
  if tg_op='DELETE' then return old; end if;
  if new.status='approved' and (
    new.extracted_rules->'rules' is null or
    coalesce(new.extracted_rules->>'review_note','')='' or
    new.effective_from <> date_trunc('month',new.effective_from)::date
  ) then raise exception 'Review the complete monthly rules first'; end if;
  return new;
end $$;
create trigger protect_reviewed_plan before update or delete on public.payout_plans
  for each row execute function public.guard_reviewed_plan();

-- Only the reviewed calculator parameters are readable by employees.
create table public.monthly_estimator_rules (
  plan_id uuid primary key references public.payout_plans(id),
  kind text not null, effective_month date not null, rules jsonb not null,
  approved_at timestamptz not null default clock_timestamp()
);
alter table public.monthly_estimator_rules enable row level security;
revoke all on public.monthly_estimator_rules from public,anon,authenticated;
grant select,insert on public.monthly_estimator_rules to authenticated;
create policy read_approved_rules on public.monthly_estimator_rules for select to authenticated
using ((select public.is_active_employee()));
create policy add_approved_rules on public.monthly_estimator_rules for insert to authenticated
with check ((select public.is_team_admin()) and exists (
  select 1 from public.payout_plans p where p.id=plan_id and p.status='approved'
  and p.plan_type=kind and p.effective_from=effective_month and p.extracted_rules->'rules'=rules
));
create function public.copy_reviewed_rules() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.monthly_estimator_rules(plan_id,kind,effective_month,rules)
  values(new.id,new.plan_type,new.effective_from,new.extracted_rules->'rules');
  return new;
end $$;
create trigger activate_reviewed_rules after update on public.payout_plans
  for each row when (new.status='approved' and old.status<>'approved')
  execute function public.copy_reviewed_rules();

create table public.estimate_publications (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.team_profiles(user_id),
  kind text not null check (kind in ('commission','bonus')),
  report_id uuid not null references public.report_imports(id),
  plan_id uuid not null references public.monthly_estimator_rules(plan_id),
  period_start date not null, period_end date not null check(period_end>=period_start),
  amount numeric(12,2) not null,
  approved_by uuid not null default auth.uid(),
  approved_at timestamptz not null default clock_timestamp(),
  unique(employee_id,kind,period_start,period_end),
  unique(employee_id,kind,report_id)
);
alter table public.estimate_publications enable row level security;
revoke all on public.estimate_publications from public,anon,authenticated;
grant select on public.estimate_publications to authenticated;
grant insert(employee_id,kind,report_id,plan_id,period_start,period_end,amount)
  on public.estimate_publications to authenticated;
create policy read_private_estimate on public.estimate_publications for select to authenticated
using ((select public.is_team_admin()) or
       ((select public.is_active_employee()) and employee_id=(select auth.uid())));
create policy publish_verified_estimate on public.estimate_publications for insert to authenticated
with check (
  (select public.is_team_admin()) and approved_by=(select auth.uid()) and
  exists(select 1 from public.team_profiles t where t.user_id=employee_id and t.active) and
  exists(select 1 from public.report_imports s where s.id=report_id and s.status='approved'
         and s.period_start=estimate_publications.period_start and s.period_end=estimate_publications.period_end
         and (s.report_type,estimate_publications.kind) in (('commission','commission'),('rsc_ranker','bonus'))
         and s.extracted_data->>'metrics_verified'='true') and
  exists(select 1 from public.monthly_estimator_rules r where r.plan_id=estimate_publications.plan_id
         and r.kind=estimate_publications.kind and r.effective_month=date_trunc('month',period_end)::date)
);
-- Permit overlapping MTD snapshots of one type with different end dates. Keep
-- the existing non-MTD overlap constraint and reject identical periods atomically.
alter table public.report_imports drop constraint report_imports_approved_no_overlap;
alter table public.report_imports add constraint non_mtd_intake_overlap
 exclude using gist (report_type with =, daterange(period_start,period_end,'[]') with &&)
 where (status='approved' and extract(day from period_start)<>1);
alter table public.report_imports add constraint different_start_intake_overlap
 exclude using gist (report_type with =, daterange(period_start,period_end,'[]') with &&, period_start with <>)
 where (status='approved');
create unique index approved_intake_period on public.report_imports(report_type,period_start,period_end) where status='approved';
create unique index intake_document_digest on public.report_imports(report_type,(extracted_data->>'sha256')) where extracted_data ? 'sha256';

-- Keep existing policies and additionally require active membership for private reads.
create policy active_kpi_reader on public.employee_kpis as restrictive for select to authenticated
 using ((select public.is_active_employee()));
create policy active_shift_reader on public.shift_logs as restrictive for select to authenticated
 using ((select public.is_active_employee()));
