-- Store totals include every reviewed PDF row, independently of employee account enrollment.
-- Only the aggregate is persisted for unmatched rows. Existing per-employee policies stay unchanged.
create table public.collective_store_totals (
 report_id uuid primary key references public.kpi_reports(id) on delete cascade,
 employee_count integer not null check (employee_count > 0),
 totals jsonb not null check (jsonb_typeof(totals) = 'object')
);
alter table public.collective_store_totals enable row level security;
revoke all on public.collective_store_totals from public, anon, authenticated;
grant select on public.collective_store_totals to authenticated;
create policy "Management reads collective store totals" on public.collective_store_totals
 for select to authenticated using ((select public.is_team_admin()));

create function public.publish_collective_report_with_store(
 p_start date, p_end date, p_rows jsonb, p_store_employee_count integer, p_store_totals jsonb
) returns uuid
 language plpgsql security definer set search_path = ''
as $$
declare
 report_id uuid;
 metric text;
 value numeric;
 subtotal numeric;
 expected constant text[] := array['gp','VGA','UP','CRU','FN','INT','OPPS','EVENTS','HTP'];
begin
 if not coalesce(public.is_team_admin(),false) then raise exception 'Admin required'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array'
   or jsonb_typeof(p_store_totals) is distinct from 'object' then
  raise exception 'Invalid collective report or store totals';
 end if;
 if p_store_employee_count is null or p_store_employee_count < jsonb_array_length(p_rows)
   or jsonb_array_length(p_rows) = 0
   or not (p_store_totals ?& expected)
   or (select count(*) from jsonb_object_keys(p_store_totals)) <> cardinality(expected) then
  raise exception 'Missing collective report rows or store metrics';
 end if;
 foreach metric in array expected loop
  if jsonb_typeof(p_store_totals->metric) is distinct from 'number' then
   raise exception 'Store metric % is not numeric', metric;
  end if;
  value := (p_store_totals->>metric)::numeric;
  select sum((case metric when 'gp' then item->>'gp' when 'HTP' then item->>'htp'
              else item->'actuals'->>metric end)::numeric)
   into subtotal from jsonb_array_elements(p_rows) as r(item);
  if value < 0 or subtotal is null or round(value, 2) < round(subtotal, 2) then
   raise exception 'Store metric % is below the matched employee subtotal', metric;
  end if;
  if p_store_employee_count = jsonb_array_length(p_rows) and round(value, 2) <> round(subtotal, 2) then
   raise exception 'Store metric % does not match the fully enrolled report', metric;
  end if;
 end loop;
 report_id := public.publish_collective_report(p_start, p_end, p_rows);
 insert into public.collective_store_totals(report_id,employee_count,totals)
 values (report_id,p_store_employee_count,p_store_totals);
 return report_id;
end;
$$;
revoke all on function public.publish_collective_report_with_store(date,date,jsonb,integer,jsonb) from public, anon;
grant execute on function public.publish_collective_report_with_store(date,date,jsonb,integer,jsonb) to authenticated;
