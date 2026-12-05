-- Show the configured store tier and any differing tier in the current posted Ranker.
create function elevate_private.management_ranker_tier_notice() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 today date := (now() at time zone 'America/New_York')::date;
 month_start date := date_trunc('month',today)::date;
 configured integer;
 source record;
 different jsonb;
begin
 if not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required' using errcode='42501';
 end if;
 select expected_tier into configured from elevate_private.bonus_store_tier_checks
 where effective_month<=month_start order by effective_month desc limit 1;
 if configured is null then return null; end if;
 select period_end,extracted_data into source from public.report_imports
 where report_type='rsc_ranker' and status='approved' and period_start=month_start
 and period_end between month_start and today
 order by period_end desc,created_at desc,id desc limit 1;
 if not found or not(source.extracted_data @> '{"bonus_actual_version":1,"period_manually_verified":true,"metrics_verified":true}'::jsonb)
    or source.extracted_data->'detected_dates'->>0 is distinct from month_start::text
    or source.extracted_data->'detected_dates'->>1 is distinct from source.period_end::text
    or jsonb_typeof(source.extracted_data->'ranker_rows') is distinct from 'array'
 then return null; end if;
 select jsonb_agg(tier order by tier) into different
 from (
  select distinct substring(r->>'tier' from '(?i)^Tier[[:space:]]+([1-4])$')::integer as tier
  from jsonb_array_elements(source.extracted_data->'ranker_rows') r
  where r @> '{"bonus_home_store_confirmed":true}'::jsonb
 ) tiers where tier<>configured;
 if different is null then return null; end if;
 return jsonb_build_object('configured_tier',configured,'different_tiers',different,'period_end',source.period_end);
end $$;
revoke all on function elevate_private.management_ranker_tier_notice() from public,anon,authenticated;
grant execute on function elevate_private.management_ranker_tier_notice() to authenticated;

create function public.management_ranker_tier_notice() returns jsonb
language sql stable security invoker set search_path='' as $$
 select elevate_private.management_ranker_tier_notice()
$$;
revoke all on function public.management_ranker_tier_notice() from public,anon,authenticated;
grant execute on function public.management_ranker_tier_notice() to authenticated;
