const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const directory=path.join(__dirname,'../supabase/migrations');
const find=file=>fs.readFileSync(path.join(directory,fs.readdirSync(directory).find(x=>x.endsWith(file))),'utf8');
(async()=>{
 const db=new PGlite();
 const admin='00000000-0000-0000-0000-000000000001', rep='00000000-0000-0000-0000-000000000002', other='00000000-0000-0000-0000-000000000003';
 const snapshot=(uid,voice)=>({uid,gp:101.5,apo:10,htp:2,actuals:{VGA:voice,UP:1,CRU:0,FN:0,INT:0,OPPS:4,EVENTS:0}});
 const rows=[snapshot('AA11111',6),snapshot('BB22222',9),snapshot('CC33333',4)];
 try{
  await db.exec(`create role anon;create role authenticated;
   create schema auth;grant usage on schema auth to authenticated;
   create schema elevate_private;grant usage on schema elevate_private to authenticated;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function public.is_team_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;
   create table public.team_profiles(user_id uuid primary key,att_uid text,active bool);
   insert into team_profiles values ('${admin}','AA11111',true);
   create table public.kpi_reports(id uuid primary key default gen_random_uuid(),report_start date,report_end date,status text not null default 'published',unique(report_start,report_end));
   create table public.employee_kpis(report_id uuid references kpi_reports(id) on delete cascade,employee_id uuid references team_profiles(user_id),actuals jsonb,gp numeric,apo numeric,htp numeric, primary key(report_id,employee_id));
   create table public.audit_events(actor_id uuid,action text,target_id uuid,detail jsonb);
   create function public.publish_collective_report(p_start date,p_end date,p_rows jsonb) returns uuid language plpgsql as $$
    declare rid uuid; r jsonb;
    begin
     insert into public.kpi_reports(report_start,report_end) values(p_start,p_end) returning id into rid;
     for r in select value from jsonb_array_elements(p_rows) loop
      insert into public.employee_kpis select rid,user_id,r->'actuals',(r->>'gp')::numeric,(r->>'apo')::numeric,(r->>'htp')::numeric
      from public.team_profiles where att_uid=r->>'uid' and active;
     end loop;return rid;
    end $$;`);
  await db.exec(find('_collective_store_totals.sql'));await db.exec(find('_sales_account_refresh.sql'));
  const clock=(await db.query("select (now() at time zone 'America/New_York')::date::text as today,date_trunc('month',now() at time zone 'America/New_York')::date::text as start")).rows[0];
  const as=async who=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[who]);};
  const publish=(x)=>db.query('select public.publish_sales_with_refresh($1,$2,$3::jsonb) result',[clock.start,clock.today,JSON.stringify(x)]).then(x=>x.rows[0].result);
  const refresh=(id,x=null,start=clock.start)=>db.query('select public.refresh_employee_sales($1,$2,$3,$4::jsonb) result',[id,start,clock.today,x?JSON.stringify(x):null]).then(x=>x.rows[0].result);
  const totals=async()=> (await db.query("select totals->>'VGA' as voice,employee_count from public.collective_store_totals")).rows;
  await as(admin);const official=await publish(rows);assert.equal(official.rows,3);assert.equal(official.matched,1);
  assert.deepEqual(await totals(),[{voice:'19.00',employee_count:3}]);
  await db.exec('reset role');await db.query('insert into team_profiles values($1,$2,true),($3,$4,true)',[rep,'BB22222',other,'CC33333']);
  await as(rep);await assert.rejects(()=>refresh(rep),/Management sign-in required/);
  await assert.rejects(db.query('select * from elevate_private.collective_unlinked_rows'),/permission denied/);
  await as(admin);assert.equal((await refresh(rep)).status,'linked');assert.equal((await refresh(rep)).status,'already_linked');
  assert.deepEqual(await totals(),[{voice:'19.00',employee_count:3}]);
  await db.exec('reset role');const after=(await db.query("select employee_id,actuals->>'VGA' as voice from public.employee_kpis order by employee_id")).rows;
  assert.deepEqual(after,[{employee_id:admin,voice:'6'},{employee_id:rep,voice:'9'}]);
  // Rehearse an old report made before the unmatched-row archive.
  await db.exec('delete from public.kpi_reports');
  await db.query('select public.publish_collective_report_with_store($1,$2,$3::jsonb,3,elevate_private.sales_refresh_totals($4::jsonb))',[clock.start,clock.today,JSON.stringify([rows[0]]),JSON.stringify(rows)]);
  await as(admin);assert.equal((await refresh(rep)).status,'need_original');
  const changed=[snapshot('AA11111',7),snapshot('BB22222',8),rows[2]];
  await assert.rejects(()=>refresh(rep,changed),/employee figures already posted/);
  await assert.rejects(()=>refresh(rep,[rows[0],rows[1]]),/store totals/);
  assert.equal((await refresh(rep,rows)).status,'linked');
  assert.deepEqual(await totals(),[{voice:'19.00',employee_count:3}]);
  await db.exec('reset role;set role anon');await assert.rejects(()=>refresh(rep),/permission denied/);
  console.log('New account refresh: future archived row, original-PDF verification, one-account update, unchanged store totals and private access passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
