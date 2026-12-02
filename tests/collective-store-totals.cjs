// Run with @electric-sql/pglite available, e.g. set NODE_PATH to a temporary npm installation.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
  // Minimal stand-ins for existing app objects, with the same publishing contract.
  await db.exec(`
   create role anon;
   create role authenticated;
   create table public.kpi_reports(id uuid primary key,report_start date,report_end date);
   create table public.employee_kpis(report_id uuid references public.kpi_reports,uid text);
   create function public.is_team_admin() returns boolean language sql stable as
     'select current_setting(''elevate.role'',true) = ''admin''';
   create function public.publish_collective_report(p_start date,p_end date,p_rows jsonb)
    returns uuid language plpgsql as $body$
   declare rid uuid;
   begin
    if not coalesce(public.is_team_admin(),false) then raise exception 'Admin required'; end if;
    rid:=gen_random_uuid();
    insert into public.kpi_reports values (rid,p_start,p_end);
    insert into public.employee_kpis select rid,value->>'uid' from jsonb_array_elements(p_rows);
    return rid;
   end
   $body$;
  `);
  const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261202052318_collective_store_totals.sql'),'utf8');
  const counts={VGA:6,UP:9,CRU:1,FN:0,INT:2,OPPS:20,EVENTS:0};
  const matched=[{uid:'ZZ111',gp:123.45,htp:1,actuals:counts}];
  const totals={...counts,VGA:14,OPPS:39,gp:240,HTP:3};
  const call=(values=totals,size=2)=>db.query(
    "select public.publish_collective_report_with_store('2026-12-01','2026-12-02',$1::jsonb,$2,$3::jsonb) as id",
    [JSON.stringify(matched),size,JSON.stringify(values)]);
  const legacy=()=>db.query("select public.publish_collective_report('2026-11-01','2026-11-02',$1::jsonb) as id",[JSON.stringify(matched)]);
  await db.exec("set elevate.role = 'admin'");
  const preExistingId=(await legacy()).rows[0].id;
  await assert.rejects(call(),/does not exist/);
  await db.exec(migration);
  assert.equal((await db.query("select id from public.kpi_reports where report_end='2026-11-02'")).rows[0].id,preExistingId);
  await db.exec(`
   create function public.reject_store_fixture() returns trigger language plpgsql as $body$
   begin
    raise exception 'Simulated aggregate write failure';
   end
   $body$;
   create trigger reject_store_fixture before insert on public.collective_store_totals
    for each row when (new.employee_count=9000) execute function public.reject_store_fixture();
  `);
  await db.exec("set role authenticated; set elevate.role = 'employee'");
  await assert.rejects(call(),/Admin required/);
  await db.exec("set elevate.role = 'admin'");
  await assert.rejects(call({...totals,VGA:5}),/below the matched employee subtotal/);
  await assert.rejects(call(totals,1),/does not match the fully enrolled report/);
  await assert.rejects(call({...totals,VGA:"14"}),/not numeric/);
  // This fault occurs after the original RPC has inserted its rows.
  await assert.rejects(call(totals,9000),/Simulated aggregate write failure/);
  await db.exec('reset role');
  assert.equal((await db.query('select * from public.kpi_reports')).rows.length,1);
  assert.equal((await db.query('select * from public.employee_kpis')).rows.length,1);
  assert.equal((await db.query('select * from public.collective_store_totals')).rows.length,0);
  await db.exec('set role authenticated');
  const published=await call();
  const rid=published.rows[0].id;
  const store=await db.query('select * from public.collective_store_totals where report_id=$1',[rid]);
  assert.equal(store.rows[0].employee_count,2);
  assert.deepEqual(store.rows[0].totals,totals);
  await assert.rejects(db.query('delete from public.collective_store_totals'),/permission denied/);
  await db.exec("set elevate.role = 'employee'");
  assert.deepEqual((await db.query('select * from public.collective_store_totals')).rows,[]);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select uid from public.employee_kpis where report_id=$1',[rid])).rows,[{uid:'ZZ111'}]);
  const legacyRead=await db.query('select report_end::text from public.kpi_reports where id=$1',[rid]);
  assert.equal(legacyRead.rows[0].report_end,'2026-12-02');
  // A frontend rollback calls only the legacy function; it does not remove the new table or publication.
  await db.exec("set elevate.role = 'admin'");
  const legacyAfterUpdate=(await legacy()).rows[0].id;
  assert.notEqual(legacyAfterUpdate,preExistingId);
  assert.equal((await db.query('select * from public.kpi_reports')).rows.length,3);
  assert.equal((await db.query('select * from public.collective_store_totals')).rows.length,1);
  console.log('Postgres: atomic publishing, full store totals, matched employee rows, admin-only rollup, old-client compatibility, and rollback after a partial write passed (isolated database)');
 }finally{await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
