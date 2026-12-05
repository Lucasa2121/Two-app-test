const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const root=path.resolve(__dirname,'..');
const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002',off='00000000-0000-0000-0000-000000000003';
(async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role authenticated; create role anon;
 create schema auth; create schema elevate_private;
 grant usage on schema elevate_private,auth to authenticated;
 create function auth.uid() returns uuid language sql stable as
 $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function public.is_team_admin() returns bool language sql stable as $$ select auth.uid()='00000000-0000-0000-0000-000000000004'::uuid $$;
 create table public.team_profiles(user_id uuid primary key,active boolean,att_uid text);
 create table public.report_imports(id uuid default gen_random_uuid(),report_type text,status text,period_start date,period_end date,created_at timestamptz default now(),extracted_data jsonb);
 create table public.monthly_estimator_rules(plan_id uuid default gen_random_uuid(),kind text,effective_month date,rules jsonb,approved_at timestamptz default now());
 grant select on public.team_profiles to authenticated;
 insert into team_profiles values ('${a}',true,'AA0001'),('${b}',true,'BB0002'),('${off}',false,'CC0003');
 `);
 await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261205081322_automatic_bonus_estimate.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261205081416_configured_bonus_store_tier.sql'),'utf8'));
 const date=(await db.query("select (now() at time zone 'America/New_York')::date::text as day")).rows[0].day;
 const month=date.slice(0,7)+'-01';
 const metric={points:[2,4],targets:[[1,2],[1,2],[1,2],[1,2]],miss:1};
 const params={minimumOpp:2,dollarsPerPoint:5,kicker:30,firstNetMinimum:1,firstNetDeduction:1,htpMinimum:6,htpDeduction:2,
  metrics:Object.fromEntries(['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events'].map(k=>[k,metric]))};
 const plan={parameters:params,kickerQualification:'target_one_all_eight_and_htp'};
 const actuals={Apo:5,Voice:2,Internet:2,Opp:2,Cru:2,Protection:5,Next:5,Events:2,Fn:1,Htp:6};
 const row=(uid,values=actuals)=>({uid,tier:'Tier 2',bonus_actuals:values,bonus_home_store_confirmed:true});
 const rows=[row('AA0001'),row('BB0002',{...actuals,Fn:0}),row('CC0003')];
 const report=lines=>({bonus_actual_version:1,period_manually_verified:true,metrics_verified:true,detected_dates:[month,date],ranker_rows:lines});
 await db.query("insert into report_imports(report_type,status,period_start,period_end,extracted_data) values ('rsc_ranker','approved',$1,$2,$3)",[month,date,report(rows)]);
 const as=async uid=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');try{return (await db.query('select public.get_my_automatic_bonus_estimate() as value')).rows[0].value;}finally{await db.exec('reset role');}};
 assert.equal((await as(a)).status,'rules_unverified');
 await db.query("insert into monthly_estimator_rules(kind,effective_month,rules) values ('bonus',$1,$2)",[month,plan]);
 const first=await as(a),second=await as(b);
 assert.deepEqual(first,{base:160,kicker:30,points:32,status:'estimate',total:190,period_start:month,period_end:date,tier:2,tier_mismatch:false});
 assert.equal(second.total,185);
 await db.query("insert into elevate_private.bonus_store_tier_checks values (($1::date - interval '1 month')::date,3)",[month]);
 assert.equal((await as(a)).tier,3);assert.equal((await as(a)).tier_mismatch,true);
 await db.query('update elevate_private.bonus_store_tier_checks set expected_tier=2 where effective_month<=$1',[month]);
 assert.equal((await as(a)).total,190);assert.equal(await as(off),null);
 assert.ok(!('uid' in first||'ranker_rows' in first));
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[a]);
 await db.exec('set role authenticated');
 assert.equal((await db.query('select elevate_private.automatic_bonus_estimate($1) as value',[b])).rows[0].value,null);
 await assert.rejects(()=>db.query('select public.get_team_automatic_bonus_estimates()'),/Management sign-in required/);
 await db.exec('reset role');
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-0000-0000-000000000004']);
 await db.exec('set role authenticated');
 assert.equal((await db.query('select public.get_team_automatic_bonus_estimates() as value')).rows[0].value.length,2);
 await db.exec('reset role');
 await db.query('update report_imports set extracted_data=$1',[report([...rows,row('AA0001')])]);
 assert.equal((await as(a)).status,'match_missing');assert.equal((await as(b)).total,185);
 await db.query('update report_imports set extracted_data=$1',[report([row('AA0001',{...actuals,Htp:undefined})])]);
 assert.equal((await as(a)).status,'actuals_missing');
 await db.query('update report_imports set extracted_data=$1',[report([{...row('AA0001'),bonus_home_store_confirmed:false}])]);
 assert.equal((await as(a)).status,'home_store_unverified');
 await db.query('update report_imports set extracted_data=$1',[report([row('AA0001',{...actuals,Htp:5})])]);
 assert.equal((await as(a)).total,150);assert.equal((await as(a)).kicker,0);
 await db.exec("update report_imports set status='reviewed'");
 assert.equal((await as(a)).status,'ranker_missing');
 await db.exec('set role anon');
 await assert.rejects(()=>db.query('select public.get_my_automatic_bonus_estimate()'),/permission denied/);
 console.log('Automatic bonus: active account isolation, exact UID, monthly rules, totals, qualifiers and missing data passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
