-- Keep original workbooks and all team rows inside the existing Management-only intake.
create schema if not exists elevate_private;
revoke all on schema elevate_private from public, anon;
grant usage on schema elevate_private to authenticated;

create function elevate_private.my_ranker_rates() returns jsonb
language sql stable security definer set search_path = ''
as $$
 with employee as (
  select upper(btrim(p.att_uid)) as uid
  from public.team_profiles p
  where p.user_id=auth.uid() and p.active is true
    and upper(btrim(p.att_uid)) ~ '^[A-Z0-9]{4,20}$'
 ), as_of as (
  select (now() at time zone 'America/New_York')::date as today
 ), current_ranker as (
  select i.period_start, i.period_end, i.extracted_data
  from public.report_imports i cross join as_of a
  where i.report_type='rsc_ranker' and i.status='approved'
    and i.period_start=date_trunc('month', a.today::timestamp)::date and i.period_end<=a.today
  order by i.period_end desc, i.created_at desc
  limit 1
 ), matched as (
  select i.period_end, source.row->'rates' as rates
  from current_ranker i cross join employee e
  cross join lateral jsonb_array_elements(
   case when jsonb_typeof(i.extracted_data->'ranker_rows')='array'
        then i.extracted_data->'ranker_rows' else '[]'::jsonb end
  ) as source(row)
  where i.extracted_data @> '{"ranker_rate_version":1,"period_manually_verified":true,"metrics_verified":true}'::jsonb
    and i.extracted_data->'detected_dates'->>0=i.period_start::text
    and i.extracted_data->'detected_dates'->>1=i.period_end::text
    and upper(btrim(source.row->>'uid'))=e.uid
 )
 select jsonb_build_object('report_end', m.period_end, 'rates',
  coalesce((select jsonb_object_agg(k, m.rates->k)
   from unnest(array['protAdv','htpAr','nextUp','csat']) as allowed(k)
   where case when jsonb_typeof(m.rates->k)='number' then (m.rates->>k)::numeric>=0 else false end
  ), '{}'::jsonb))
 from matched m
 where (select count(*) from matched)=1;
$$;

revoke all on function elevate_private.my_ranker_rates() from public, anon, authenticated;
grant execute on function elevate_private.my_ranker_rates() to authenticated;

-- The exposed wrapper is not privileged and accepts no UID or other user input.
create function public.get_my_ranker_rates() returns jsonb
language sql stable security invoker set search_path = ''
as $$ select elevate_private.my_ranker_rates(); $$;
revoke all on function public.get_my_ranker_rates() from public, anon, authenticated;
grant execute on function public.get_my_ranker_rates() to authenticated;
