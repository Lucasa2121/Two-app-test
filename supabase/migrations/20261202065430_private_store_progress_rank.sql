-- A caller may learn only their own rank. No other employee's report or score
-- is exposed, and the existing official AGT/ADT formulas are not changed.
create function elevate_private.my_store_progress_rank()
returns table(store_rank integer, is_tied boolean, progress_pct integer)
language sql stable security definer set search_path = ''
as $$
 with caller as (
   select p.user_id from public.team_profiles p
   where p.user_id = (select auth.uid()) and p.active
 ), store_clock as (
   select (now() at time zone 'America/New_York')::date as today,
          date_trunc('month',now() at time zone 'America/New_York')::date as month_start,
          exists(select 1 from public.app_options where key='beta_shift_tests' and value='true'::jsonb) as allow_test
 ), candidates as (
   select p.user_id, coalesce(test.shift_count, logged.shift_count)::double precision as shifts,
          case when submitted.report_end > published.report_end or published.report_end is null
               then submitted.actuals else published.actuals end as actuals
   from public.team_profiles p cross join store_clock c
   left join public.rep_shift_tests test on c.allow_test and test.employee_id=p.user_id and test.store_month=c.month_start
   cross join lateral (
     select count(*)::integer as shift_count from public.shift_logs s
     where s.employee_id=p.user_id and s.state='active'
       and s.shift_date>=c.month_start and s.shift_date<c.month_start+interval '1 month'
   ) logged
   left join lateral (
     select r.report_end, k.actuals from public.employee_kpis k
     join public.kpi_reports r on r.id=k.report_id
     where k.employee_id=p.user_id and r.status='published' and r.report_end between c.month_start and c.today
     order by r.report_end desc, k.published_at desc, r.id desc limit 1
   ) published on true
   left join lateral (
     select s.report_end,s.actuals from public.shift_submissions s
     where s.employee_id=p.user_id and s.status='approved' and s.report_end between c.month_start and c.today
     order by s.report_end desc limit 1
   ) submitted on true
   where p.active and exists(select 1 from caller)
 ), scores as (
   select c.user_id, floor(sum(least(1::double precision,v.amount/(case when m.span=1
       then m.units*c.shifts else m.units*(c.shifts/m.span) end)) order by m.position)/7.0*100.0+0.5)::integer as pct
   from candidates c
   cross join (values (1,'VGA',1.25,1),(2,'UP',1.1,1),(3,'CRU',1,4),
                      (4,'FN',1,6),(5,'INT',1,2),(6,'OPPS',2.35,1),(7,'EVENTS',1,4))
             m(position,kpi,units,span)
   cross join lateral (
     select case
       when jsonb_typeof(c.actuals->m.kpi)='number' then least(1000000000,(c.actuals->m.kpi)::numeric)::double precision
       when jsonb_typeof(c.actuals->m.kpi)='string'
         and length(c.actuals->>m.kpi)<=64 and trim(c.actuals->>m.kpi) ~ '^[+]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]{1,3})?$'
         then least(1000000000,trim(c.actuals->>m.kpi)::numeric)::double precision
     end as amount
   ) v
   where c.shifts>0 and v.amount>=0
   group by c.user_id having count(*)=7
 ), ranked as (
   select user_id,rank() over(order by pct desc) as place,
          count(*) over(partition by pct)>1 as tied,pct
   from scores
 )
 select r.place::integer,r.tied,r.pct from ranked r join caller c on c.user_id=r.user_id;
$$;

revoke all on function elevate_private.my_store_progress_rank() from public, anon, authenticated;
grant execute on function elevate_private.my_store_progress_rank() to authenticated;

create function public.get_my_store_progress_rank()
returns table(store_rank integer, is_tied boolean, progress_pct integer)
language sql stable security invoker set search_path = ''
as $$ select * from elevate_private.my_store_progress_rank(); $$;

revoke all on function public.get_my_store_progress_rank() from public, anon, authenticated;
grant execute on function public.get_my_store_progress_rank() to authenticated;
