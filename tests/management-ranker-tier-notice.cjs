const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const admin=fs.readFileSync(path.join(__dirname,'../admin.html'),'utf8');
const source=admin.slice(admin.indexOf('function reportCoverage('),admin.indexOf('function renderReportOverview('));
const notice=vm.runInNewContext(source+';rankerTierNotice');
assert.equal(notice(null),'');
assert.equal(notice({configured_tier:3,different_tiers:[3],period_end:'2026-12-04'}),'');
assert.match(notice({configured_tier:3,different_tiers:[2,4],period_end:'2026-12-04'}),/lists Tier 2 and Tier 4.*configured Tier 3/);
const els={payoutLastReportDate:{value:'2026-12-05'},payoutNextReportReminder:{}};
let update;
vm.runInNewContext(admin.match(/<script>(\(function\(\)\{function update\(\)\{const el=document.getElementById\('payoutLastReportDate'\)[\s\S]*?)<\/script>/)[1],
 {document:{getElementById:k=>els[k],addEventListener:(name,fn)=>update=fn}});
update({target:{id:'payoutLastReportDate'}});
assert.match(els.payoutNextReportReminder.textContent,/December 8, 2026.*post automatically; conflicts/);
assert.doesNotMatch(admin,/Manual upload and Management approval required/);

(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role authenticated; create role anon;
   create schema elevate_private;grant usage on schema elevate_private to authenticated;
   create function public.is_team_admin() returns boolean language sql stable as
     $$ select current_setting('fixture.admin',true)='yes' $$;
   create table elevate_private.bonus_store_tier_checks(effective_month date,expected_tier smallint);
   create table public.report_imports(id uuid default gen_random_uuid(),report_type text,status text,
    period_start date,period_end date,extracted_data jsonb,created_at timestamptz default now());
  `);
  const folder=path.join(__dirname,'../supabase/migrations');
  await db.exec(fs.readFileSync(path.join(folder,fs.readdirSync(folder).find(f=>f.endsWith('_management_ranker_tier_notice.sql'))),'utf8'));
  const {day,month,prior}=(await db.query(`select (now() at time zone 'America/New_York')::date::text as day,
   to_char(now() at time zone 'America/New_York','YYYY-MM-01') as month,
   to_char((now() at time zone 'America/New_York')-interval '1 month','YYYY-MM-01') as prior`)).rows[0];
  await db.query('insert into elevate_private.bonus_store_tier_checks values($1,3)',[prior]);
  const get=async role=>{
   await db.exec('set role '+role);
   try{return (await db.query('select public.management_ranker_tier_notice() v')).rows[0].v;}
   finally{await db.exec('reset role');}
  };
  await assert.rejects(()=>get('anon'),/permission denied/);
  await assert.rejects(()=>get('authenticated'),/Management sign-in required/);
  await db.exec("select set_config('fixture.admin','yes',false)");
  assert.equal(await get('authenticated'),null);
  const rows=(tier,extra={})=>({tier,bonus_home_store_confirmed:true,...extra});
  const insert=(ranker_rows,status='approved',verification=true)=>db.query(
   "insert into public.report_imports(report_type,status,period_start,period_end,extracted_data) values('rsc_ranker',$1,$2,$3,$4)",
   [status,month,day,{bonus_actual_version:1,period_manually_verified:true,metrics_verified:verification,detected_dates:[month,day],ranker_rows}]);
  await insert([rows('Tier 3'),rows(''),rows('Tier 2',{bonus_home_store_confirmed:false})]);
  assert.equal(await get('authenticated'),null);
  await insert([rows('Tier 2')],'pending');
  assert.equal(await get('authenticated'),null);
  await insert([rows('Tier 2'),rows('Tier 2'),rows('Tier 4'),rows(null)]);
  assert.deepEqual(await get('authenticated'),{configured_tier:3,different_tiers:[2,4],period_end:day});
  assert.equal((await db.query('select count(*)::integer n from elevate_private.bonus_store_tier_checks')).rows[0].n,1);
  console.log('Ranker tier notice, access control, and one-step upload reminder passed');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
