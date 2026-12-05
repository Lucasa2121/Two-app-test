-- Calculate a private, estimate-only current-month result from one approved
-- Ranker. No payout writes, owner-scoped employee reads, and no HR decisions.
-- An optional confirmed home-store tier is a cross-check, never an override.
create table elevate_private.bonus_store_tier_checks (
 effective_month date primary key check(extract(day from effective_month)=1),
 expected_tier smallint not null check(expected_tier between 1 and 4)
);
alter table elevate_private.bonus_store_tier_checks enable row level security;
revoke all on elevate_private.bonus_store_tier_checks from public,anon,authenticated;
create function elevate_private.automatic_bonus_estimate(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
 today date := (now() at time zone 'America/New_York')::date;
 month_start date := date_trunc('month',today::timestamp)::date;
 me public.team_profiles%rowtype;
 source public.report_imports%rowtype;
 plan jsonb;
 row_data jsonb;
 vals jsonb;
 r jsonb;
 m jsonb;
 tier integer;
 k text;
 i integer;
 actual numeric;
 earned numeric;
 points numeric := 0;
 base_amount numeric := 0;
 kicker numeric := 0;
 hit_all boolean := true;
 metric_keys text[] := array['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events'];
begin
 if auth.uid() is null or (p_employee is distinct from auth.uid() and not coalesce(public.is_team_admin(),false)) then return null; end if;
 select * into me from public.team_profiles where user_id=p_employee and active is true;
 if not found or coalesce(upper(btrim(me.att_uid)),'') !~ '^[A-Z0-9]{4,20}$' then return null; end if;
 if (select count(*) from public.team_profiles where active and upper(btrim(att_uid))=upper(btrim(me.att_uid)))<>1 then return null; end if;

 select * into source from public.report_imports
 where report_type='rsc_ranker' and status='approved' and period_start=month_start and period_end between month_start and today
 order by period_end desc,created_at desc,id desc limit 1;
 if not found then return jsonb_build_object('status','ranker_missing'); end if;
 if not(source.extracted_data @> '{"bonus_actual_version":1,"period_manually_verified":true,"metrics_verified":true}'::jsonb)
    or source.extracted_data->'detected_dates'->>0 is distinct from source.period_start::text
    or source.extracted_data->'detected_dates'->>1 is distinct from source.period_end::text
    or jsonb_typeof(source.extracted_data->'ranker_rows') is distinct from 'array'
 then return jsonb_build_object('status','ranker_unverified'); end if;

 select rules into plan from public.monthly_estimator_rules
 where kind='bonus' and effective_month=month_start order by approved_at desc,plan_id desc limit 1;
 if not found or plan->>'kickerQualification' is distinct from 'target_one_all_eight_and_htp'
 then return jsonb_build_object('status','rules_unverified'); end if;
 r:=plan->'parameters';
 foreach k in array array['minimumOpp','dollarsPerPoint','kicker','firstNetMinimum','firstNetDeduction','htpMinimum','htpDeduction'] loop
  if jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric not between 0 and 1000000 then
   return jsonb_build_object('status','rules_unverified');
  end if;
 end loop;

 select j into row_data from jsonb_array_elements(source.extracted_data->'ranker_rows') j
 where upper(btrim(j->>'uid'))=upper(btrim(me.att_uid))
 and (select count(*) from jsonb_array_elements(source.extracted_data->'ranker_rows') checked
      where upper(btrim(checked->>'uid'))=upper(btrim(me.att_uid)))=1;
 if not found then return jsonb_build_object('status','match_missing'); end if;
 tier := substring(coalesce(row_data->>'tier','') from '(?i)^Tier[[:space:]]+([1-4])$')::integer - 1;
 if tier is null then return jsonb_build_object('status','actuals_missing'); end if;
 if exists(select 1 from elevate_private.bonus_store_tier_checks
           where effective_month=month_start and expected_tier<>tier+1)
 then return jsonb_build_object('status','tier_mismatch'); end if;
 vals:=row_data->'bonus_actuals';
 foreach k in array metric_keys || array['Fn','Htp'] loop
  if jsonb_typeof(vals->k) is distinct from 'number' then return jsonb_build_object('status','actuals_missing'); end if;
  actual:=(vals->>k)::numeric;
  if abs(actual)>10000000 or (k<>'Apo' and actual<0)
     or (k in ('Voice','Internet','Opp','Cru','Events','Fn') and actual<>trunc(actual))
  then return jsonb_build_object('status','actuals_missing'); end if;
 end loop;

 foreach k in array metric_keys loop
  m:=r->'metrics'->k;
  if jsonb_typeof(m->'targets'->tier) is distinct from 'array' or jsonb_typeof(m->'points') is distinct from 'array'
  then return jsonb_build_object('status','rules_unverified'); end if;
  if jsonb_array_length(m->'points') not between 1 and 8 or jsonb_array_length(m->'points')<>jsonb_array_length(m->'targets'->tier)
     or (m ? 'miss' and jsonb_typeof(m->'miss') is distinct from 'number')
     or coalesce((m->>'miss')::numeric,0) not between 0 and 1000000
  then return jsonb_build_object('status','rules_unverified'); end if;
  earned:=-coalesce((m->>'miss')::numeric,0);
  actual:=(vals->>k)::numeric;
  for i in 0..jsonb_array_length(m->'points')-1 loop
   if jsonb_typeof(m->'points'->i) is distinct from 'number' or jsonb_typeof(m->'targets'->tier->i) is distinct from 'number'
   then return jsonb_build_object('status','rules_unverified'); end if;
   if (m->'points'->>i)::numeric not between 0 and 1000000
      or (m->'targets'->tier->>i)::numeric not between 0 and 10000000
      or (i>0 and (m->'targets'->tier->>i)::numeric <= (m->'targets'->tier->>(i-1))::numeric)
   then return jsonb_build_object('status','rules_unverified'); end if;
   if i=0 and actual<(m->'targets'->tier->>i)::numeric then hit_all:=false; end if;
   if actual>=(m->'targets'->tier->>i)::numeric then earned:=(m->'points'->>i)::numeric; end if;
  end loop;
  if k='Cru' and (vals->>'Fn')::numeric < (r->>'firstNetMinimum')::numeric then earned:=earned-(r->>'firstNetDeduction')::numeric; end if;
  if k='Protection' and (vals->>'Htp')::numeric < (r->>'htpMinimum')::numeric then earned:=earned-(r->>'htpDeduction')::numeric; end if;
  points:=points+earned;
 end loop;
 if (vals->>'Opp')::numeric >= (r->>'minimumOpp')::numeric then
  base_amount:=round(greatest(0,points*(r->>'dollarsPerPoint')::numeric),2);
  if hit_all and (vals->>'Htp')::numeric >= (r->>'htpMinimum')::numeric then kicker:=(r->>'kicker')::numeric; end if;
 else points:=0;
 end if;
 return jsonb_build_object('status','estimate','period_start',source.period_start,'period_end',source.period_end,
  'base',base_amount,'kicker',kicker,'total',round(base_amount+kicker,2),'points',points);
exception when invalid_text_representation or numeric_value_out_of_range then
 return jsonb_build_object('status','actuals_missing');
end;
$$;
revoke all on function elevate_private.automatic_bonus_estimate(uuid) from public,anon,authenticated;
grant execute on function elevate_private.automatic_bonus_estimate(uuid) to authenticated;
create function public.get_my_automatic_bonus_estimate() returns jsonb
language sql stable security invoker set search_path=''
as $$ select elevate_private.automatic_bonus_estimate(auth.uid()); $$;
revoke all on function public.get_my_automatic_bonus_estimate() from public,anon,authenticated;
grant execute on function public.get_my_automatic_bonus_estimate() to authenticated;

create function public.get_team_automatic_bonus_estimates() returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_team_admin(),false) then
  raise exception 'Management sign-in required' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('employee_id',p.user_id,'estimate',e.data) order by p.user_id),'[]'::jsonb)
 into result from public.team_profiles p cross join lateral
  (select elevate_private.automatic_bonus_estimate(p.user_id) as data) e
 where p.active and e.data->>'status' in ('estimate','tier_mismatch');
 return result;
end;
$$;
revoke all on function public.get_team_automatic_bonus_estimates() from public,anon,authenticated;
grant execute on function public.get_team_automatic_bonus_estimates() to authenticated;
