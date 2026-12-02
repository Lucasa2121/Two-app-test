const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const directory=path.join(__dirname,'../supabase/migrations');
const sql=fs.readFileSync(path.join(directory,fs.readdirSync(directory).find(f=>f.endsWith('_private_store_progress_rank.sql'))),'utf8');
const user=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const stats=(n)=>JSON.stringify({VGA:1.25*n,UP:1.1*n,CRU:n/4,FN:n/6,INT:n/2,OPPS:2.35*n,EVENTS:n/4});
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
    create role anon; create role authenticated;
    create schema elevate_private; grant usage on schema elevate_private to authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table team_profiles(user_id uuid primary key,active boolean);
    create table app_options(key text primary key,value jsonb);
    create table rep_shift_tests(employee_id uuid,store_month date,shift_count integer,primary key(employee_id,store_month));
    create table shift_logs(employee_id uuid,state text,shift_date date);
    create table employee_kpis(report_id uuid,employee_id uuid,published_at timestamptz default now(),actuals jsonb);
    create table kpi_reports(id uuid primary key,status text,report_end date);
    create table shift_submissions(employee_id uuid,status text,report_end date,actuals jsonb);
    alter table employee_kpis enable row level security;
    grant select on employee_kpis to authenticated; grant usage on schema auth to authenticated;
    create policy own_kpis on employee_kpis for select to authenticated using (employee_id=auth.uid());
    create function month_start() returns date language sql stable as
      $$ select date_trunc('month',now() at time zone 'America/New_York')::date $$;
    insert into app_options values ('beta_shift_tests','false');
    insert into kpi_reports values ('${user(11)}','published',month_start()),('${user(12)}','published',month_start()-1),
      ('${user(13)}','published',(now() at time zone 'America/New_York')::date+1),('${user(14)}','draft',month_start());
   `);
  for(let n=1;n<=8;n++){
   await db.query('insert into team_profiles values ($1,$2)',[user(n),n!==5]);
   if(n!==6)await db.query("insert into shift_logs values($1,'active',month_start())",[user(n)]);
  }
  const report=(e,r,n)=>db.query('insert into employee_kpis(report_id,employee_id,actuals) values ($1,$2,$3)',[user(r),user(e),n]);
  await report(1,11,stats(.90));await report(2,11,stats(.70));await report(3,11,stats(.20));
  await report(4,12,stats(1));await report(4,13,stats(1));await report(4,14,stats(1));
  await report(5,11,stats(1));await report(6,11,stats(1));await report(7,11,'{"VGA":1}');
  await report(8,11,'{"VGA":-1,"UP":2,"CRU":3,"FN":4,"INT":5,"OPPS":6,"EVENTS":7}');
  await db.exec(sql);
  const rank=(n)=>testAs(n,()=>db.query('select * from public.get_my_store_progress_rank()').then(r=>r.rows));
  async function testAs(n,fn){
   await db.exec('reset role;set role authenticated');
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[n?user(n):'']);
   try{return await fn()}finally{await db.exec('reset role')}
  }
  const record=(store_rank,is_tied,progress_pct)=>[{store_rank,is_tied,progress_pct}];
  assert.deepEqual(await rank(1),record(1,false,90));
  assert.deepEqual(await rank(2),record(2,false,70));
  assert.deepEqual(await rank(3),record(3,false,20));
  for(const x of [null,4,5,6,7,8,99])assert.deepEqual(await rank(x),[]);
  assert.equal(await testAs(2,()=>db.query('select distinct employee_id from employee_kpis').then(r=>r.rows[0].employee_id)),user(2));
  await db.query('update employee_kpis set actuals=$2 where employee_id=$1',[user(2),stats(.904)]);
  for(const x of [1,2])assert.deepEqual(await rank(x),record(1,true,90));
  assert.deepEqual(await rank(3),record(3,false,20));
  await db.query("insert into shift_submissions values ($1,'approved',month_start(),$2)",[user(2),stats(1)]);
  assert.deepEqual(await rank(2),record(1,true,90)); // collective wins for the same date
  await db.query("insert into shift_submissions values ($1,'approved',(now() at time zone 'America/New_York')::date+1,$2)",[user(2),stats(1)]);
  assert.deepEqual(await rank(2),record(1,true,90)); // future submissions are ignored
  await db.query("insert into rep_shift_tests values($1,month_start(),1),($2,month_start(),0)",[user(6),user(3)]);
  assert.deepEqual(await rank(6),[]);
  await db.exec("update app_options set value='true'");
  assert.deepEqual(await rank(6),record(1,false,100));
  assert.deepEqual(await rank(1),record(2,true,90));assert.deepEqual(await rank(3),[]);
  await db.exec('set role anon');await assert.rejects(db.query('select * from public.get_my_store_progress_rank()'),/permission denied/);
  console.log('Store progress rank: different ranks, displayed-percent ties, exclusions, beta shifts and private response passed.');
 }finally{await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
