CREATE OR REPLACE FUNCTION elevate_private.automatic_bonus_estimate(p_employee uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 ranker_tier integer;
 confirmed_tier integer;
 k text;
 i integer;
 actual numeric;
 earned numeric;
 points numeric := 0;
 base_amount numeric := 0;
 kicker numeric := 0;
 hit_all boolean := true;
 extended_qualifiers boolean := false;
 csat_percent numeric;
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
 if not found or coalesce(plan->>'kickerQualification','') not in ('target_one_all_eight_and_htp','target_one_all_eight_and_htp_tv_fn_csat')
 then return jsonb_build_object('status','rules_unverified'); end if;
 extended_qualifiers := plan->>'kickerQualification'='target_one_all_eight_and_htp_tv_fn_csat';
 r:=plan->'parameters';
 foreach k in array array['minimumOpp','dollarsPerPoint','kicker','firstNetMinimum','firstNetDeduction','htpMinimum','htpDeduction'] loop
  if jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric not between 0 and 1000000 then
   return jsonb_build_object('status','rules_unverified');
  end if;
 end loop;

 if extended_qualifiers then
  foreach k in array array['tvMinimum','tvDeduction','csatMinimumExclusive'] loop
   if jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric not between 0 and 1000000 then return jsonb_build_object('status','rules_unverified'); end if;
  end loop;
  if (r->>'csatMinimumExclusive')::numeric>100 or (r->>'tvMinimum')::numeric<>trunc((r->>'tvMinimum')::numeric) then return jsonb_build_object('status','rules_unverified'); end if;
 end if;

 select j into row_data from jsonb_array_elements(source.extracted_data->'ranker_rows') j
 where upper(btrim(j->>'uid'))=upper(btrim(me.att_uid))
 and (select count(*) from jsonb_array_elements(source.extracted_data->'ranker_rows') checked
      where upper(btrim(checked->>'uid'))=upper(btrim(me.att_uid)))=1;
 if not found then return jsonb_build_object('status','match_missing'); end if;
 if not(row_data @> '{"bonus_home_store_confirmed":true}'::jsonb) then return jsonb_build_object('status','home_store_unverified'); end if;
 ranker_tier := substring(coalesce(row_data->>'tier','') from '(?i)^Tier[[:space:]]+([1-4])$')::integer;
 select expected_tier into confirmed_tier from elevate_private.bonus_store_tier_checks
  where effective_month<=month_start order by effective_month desc limit 1;
 tier:=coalesce(confirmed_tier,ranker_tier)-1;
 if tier is null then return jsonb_build_object('status','actuals_missing'); end if;
 vals:=row_data->'bonus_actuals';
 foreach k in array metric_keys || array['Fn','Htp'] loop
  if jsonb_typeof(vals->k) is distinct from 'number' then return jsonb_build_object('status','actuals_missing'); end if;
  actual:=(vals->>k)::numeric;
  if abs(actual)>10000000 or (k<>'Apo' and actual<0)
     or (k in ('Voice','Internet','Opp','Cru','Events','Fn') and actual<>trunc(actual))
  then return jsonb_build_object('status','actuals_missing'); end if;
 end loop;

 if extended_qualifiers then
  if jsonb_typeof(vals->'Tv') is distinct from 'number' or (vals->>'Tv')::numeric not between 0 and 10000000 or (vals->>'Tv')::numeric<>trunc((vals->>'Tv')::numeric) then return jsonb_build_object('status','actuals_missing'); end if;
  if jsonb_typeof(row_data->'rates'->'csat')='number' and (row_data->'rates'->>'csat')::numeric between 0 and 1 then csat_percent:=(row_data->'rates'->>'csat')::numeric*100; end if;
 end if;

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
  if extended_qualifiers and k='Internet' and (vals->>'Tv')::numeric < (r->>'tvMinimum')::numeric then earned:=earned-(r->>'tvDeduction')::numeric; end if;
  points:=points+earned;
 end loop;
 if (vals->>'Opp')::numeric >= (r->>'minimumOpp')::numeric then
  base_amount:=round(greatest(0,points*(r->>'dollarsPerPoint')::numeric),2);
  if hit_all and (vals->>'Htp')::numeric >= (r->>'htpMinimum')::numeric then
   if not extended_qualifiers then kicker:=(r->>'kicker')::numeric;
   elsif (vals->>'Tv')::numeric >= (r->>'tvMinimum')::numeric and (vals->>'Fn')::numeric >= (r->>'firstNetMinimum')::numeric then
    if csat_percent is null then return jsonb_build_object('status','actuals_missing'); end if;
    if csat_percent > (r->>'csatMinimumExclusive')::numeric then kicker:=(r->>'kicker')::numeric; end if;
   end if;
  end if;
 else points:=0;
 end if;
 return jsonb_build_object('status','estimate','period_start',source.period_start,'period_end',source.period_end,
  'base',base_amount,'kicker',kicker,'total',round(base_amount+kicker,2),'points',points,
  'tier',tier+1,'tier_mismatch',ranker_tier is not null and confirmed_tier is not null and ranker_tier<>confirmed_tier);
exception when invalid_text_representation or numeric_value_out_of_range then
 return jsonb_build_object('status','actuals_missing');
end;
$function$
