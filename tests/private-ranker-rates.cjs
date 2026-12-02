const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
  create role anon;create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create table public.team_profiles(user_id uuid, att_uid text, active boolean);
  create table public.report_imports(report_type text,status text,period_start date,period_end date,extracted_data jsonb,created_at timestamptz default now());
  alter table public.report_imports enable row level security;
  grant select on public.report_imports to authenticated;
  insert into team_profiles values
  ('00000000-0000-0000-0000-000000000001',' ZZ1111 ',true),
  ('00000000-0000-0000-0000-000000000002','ZZ2222',true),
  ('00000000-0000-0000-0000-000000000003','ZZ1111',false),
  ('00000000-0000-0000-0000-000000000004','ZZ4444',true);
 `);
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261202050045_private_ranker_rates.sql'),'utf8'));
 const {rows:[{start,today}]}=await db.query("select (now() at time zone 'America/New_York')::date::text as today, date_trunc('month',now() at time zone 'America/New_York')::date::text as start");
 const report=(rows,overrides={})=>({ranker_rate_version:1,period_manually_verified:true,metrics_verified:true,detected_dates:[start,today],ranker_rows:rows,...overrides});
 const rows=[
  {uid:'ZZ1111',rates:{csat:0,protAdv:1.24,htpAr:null,nextUp:'0.4',internal:'hidden'}},
  {uid:'ZZ2222',name:'Must not appear',rates:{csat:0.92,nextUp:0.36}}
 ];
 const insert=(status,payload,day=today)=>db.query("insert into public.report_imports(report_type,status,period_start,period_end,extracted_data,created_at) values ('rsc_ranker',$1,$2,$3,$4::jsonb, clock_timestamp())",[status,start,day,JSON.stringify(payload)]);
 async function login(n){
  await db.exec('reset role;set role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",['00000000-0000-0000-0000-00000000000'+n]);
 }
 const mine=async()=>(await db.query('select public.get_my_ranker_rates() as result')).rows[0].result;
 await insert('approved',report(rows));
 await insert('pending',report([{uid:'ZZ1111',rates:{csat:1}}]));
 await insert('approved',report([{uid:'ZZ1111',rates:{csat:0.91}}]),'2999-01-01');
 await login(1);
 assert.deepEqual(await mine(),{report_end:today,rates:{csat:0,protAdv:1.24}});
 assert.deepEqual((await db.query('select * from public.report_imports')).rows,[]);
 await login(2);assert.deepEqual(await mine(),{report_end:today,rates:{csat:.92,nextUp:.36}});
 await login(3);assert.equal(await mine(),null);
 await login(4);assert.equal(await mine(),null);
 await db.exec('reset role; set role anon;');
 await assert.rejects(mine,/permission denied/);
 await db.exec('reset role;');
 await insert('approved',report([...rows,rows[0]]));
 await login(1);assert.equal(await mine(),null,'Duplicate UIDs must not be guessed');
 console.log('Ranker privacy: two distinct employees, inactive/missing/duplicate rows, raw-file policy, and anonymous denial passed');
 }finally{await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
