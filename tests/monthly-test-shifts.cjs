const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite(),admin='00000000-0000-0000-0000-000000000001',rep='00000000-0000-0000-0000-000000000002',other='00000000-0000-0000-0000-000000000003',inactive='00000000-0000-0000-0000-000000000004';
 try{
 await db.exec(`
  create role anon;create role authenticated;
  create schema auth;grant usage on schema auth to authenticated;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create table public.team_profiles(user_id uuid primary key,role text,active boolean);
  create table public.shift_logs(employee_id uuid,shift_date date);
  create table public.app_options(key text primary key,value jsonb not null);
  grant select on public.app_options to authenticated;
  create function public.is_team_admin() returns boolean language sql security definer set search_path='' as $$select coalesce((select active and role='admin' from public.team_profiles where user_id=auth.uid()),false)$$;
  create function public.is_active_employee() returns boolean language sql security definer set search_path='' as $$select coalesce((select active from public.team_profiles where user_id=auth.uid()),false)$$;
  insert into public.team_profiles values ('${admin}','admin',true),('${rep}','employee',true),('${other}','employee',true),('${inactive}','employee',false);
  insert into public.shift_logs values ('${rep}',current_date);
  create schema elevate_private;grant usage on schema elevate_private to authenticated;
 `);
 await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261202050252_monthly_test_shifts.sql'),'utf8'));
 async function login(id){
  await db.exec('reset role;set role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
 }
 const set=(id,n)=>db.query('select public.admin_set_test_shifts($1,$2)',[id,n]);
 const flag=on=>db.query('select public.admin_enable_test_shifts($1)',[on]);
 const get=async()=>(await db.query('select employee_id,shift_count from public.rep_shift_tests order by employee_id')).rows;
 await login(admin);
 await assert.rejects(()=>set(rep,3),/off/);
 await flag(true);
 await set(rep,3);await set(other,0);await set(admin,1);
 await assert.rejects(()=>set(rep,32),/Invalid/);
 await assert.rejects(()=>set(inactive,2),/Active account/);
 assert.equal((await get()).length,3);
 await login(rep);assert.deepEqual(await get(),[{employee_id:rep,shift_count:3}]);
 await assert.rejects(()=>set(rep,9),/Admin required/);
 await assert.rejects(()=>flag(false),/Admin required/);
 await assert.rejects(()=>db.exec('delete from public.rep_shift_tests'),/permission denied/);
 await login(other);assert.deepEqual(await get(),[{employee_id:other,shift_count:0}]);
 await login(admin);await set(rep,null);assert.equal((await get()).length,2);
 await flag(false);assert.deepEqual(await get(),[]);
 await login(other);assert.deepEqual(await get(),[]);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::int n from public.shift_logs')).rows[0].n,1);
 console.log('Beta shifts: off by default, own saved count, explicit zero, active roles, reset, cross-account protection, and unchanged real logs passed');
 }finally{await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
