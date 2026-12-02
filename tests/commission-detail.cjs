const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const h=read('admin.html'),ctx=vm.createContext({});
vm.runInContext(h.slice(h.indexOf('function reportNumber('),h.indexOf('// Only this verified export layout'))+read('reports.js')+read('commission-detail.js'),ctx);
function fixture(){
 const records=[
 [[40,'Employee Commission Detail 11/1/2026 - 11/15/2026']],
 [[163,'Date'],[740,'Qty'],[910,'Commission']],
 [[42,'Location: Cherrydale Point'],[172,'11/7/2026'],[750,'1'],[938,'$10.00']],
 [[172,'11/8/2026'],[750,'-1'],[938,'-$3.00']],
 [[750,'0'],[938,'$7.00']],
 [[570,'Employee Totals: Rep One'],[750,'0'],[938,'$7.00']]
 ];
 return [records.flatMap((line,i)=>line.map(([x,text])=>({text,x,y:600-i*22})))];
}
const parsed=ctx.parseDatedCommissionReport(fixture());
assert.deepEqual(JSON.parse(JSON.stringify(parsed)),{start:'2026-11-01',end:'2026-11-15',roster:[{name:'Rep One',amount_cents:700,days:{'2026-11-07':1000,'2026-11-08':-300}}]});
let malformed=fixture();malformed[0][malformed[0].findIndex(x=>x.text==='$7.00')].text='$8.00';
assert.throws(()=>ctx.parseDatedCommissionReport(malformed),/undated amount does not match/);
malformed=fixture();malformed[0].find(x=>x.text==='11/8/2026').text='11/16/2026';
assert.throws(()=>ctx.parseDatedCommissionReport(malformed),/outside the report date range/);
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 const admin='00000000-0000-0000-0000-000000000001',rep='00000000-0000-0000-0000-000000000002',other='00000000-0000-0000-0000-000000000003';
 try{
 await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
 create schema elevate_private;grant usage on schema elevate_private to authenticated;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function public.is_team_admin() returns boolean language sql as $$select auth.uid()='${admin}'::uuid$$;
 create function public.is_active_employee() returns boolean language sql as $$select auth.uid() is not null$$;
 create schema storage; create table storage.objects(bucket_id text,name text);
 insert into storage.objects select 'management-report-files','${admin}/commission/'||repeat(x,64)||'.pdf' from unnest(array['a','b','c','e']) as x;
 create table public.team_profiles(user_id uuid primary key,full_name text,active bool);
 insert into team_profiles values ('${admin}','Test Manager',true),('${rep}','Rep One',true),('${other}','Rep Two',true);
 create table public.monthly_estimator_rules(kind text, effective_month date, approved_at timestamptz default now(),rules jsonb);
 insert into monthly_estimator_rules(kind,effective_month,rules) values ('commission','2026-11-01','{"payroll_calendar":[{"start":"2026-10-25","end":"2026-11-07","payDate":"2026-11-20"},{"start":"2026-11-08","end":"2026-11-21","payDate":"2026-12-04"}]}');
 `);
 const mig=fs.readdirSync(path.join(root,'supabase/migrations')).find(n=>n.endsWith('_commission_detail_pay_periods.sql'));
 await db.exec(read('supabase/migrations/'+mig));
 const login=async id=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);};
 const post=(s,e,sha,rows)=>db.query('select public.post_commission_detail($1,$2,$3,$4::jsonb) as result',[s,e,sha.repeat(64),JSON.stringify(rows)]).then(x=>x.rows[0].result);
 const summary=()=>db.query('select pay_date::text,covered_days,amount_cents::int from public.commission_pay_period_estimates order by pay_date').then(x=>x.rows);
 await login(admin);
 assert.deepEqual(await post(parsed.start,parsed.end,'a',parsed.roster),{duplicate:false,employees:1,estimates:2,partial:2});
 assert.deepEqual(await post(parsed.start,parsed.end,'a',parsed.roster),{duplicate:true});
 assert.deepEqual(await summary(),[{pay_date:'2026-11-20',covered_days:7,amount_cents:1000},{pay_date:'2026-12-04',covered_days:8,amount_cents:-300}]);
 await assert.rejects(()=>post(parsed.start,parsed.end,'e',[{...parsed.roster[0],days:{'2026-11-07':800},amount_cents:800}]),/ending on the same date has different amounts/);
 assert.deepEqual(await post('2026-11-08','2026-11-21','b',[{name:'Rep One',amount_cents:1700,days:{'2026-11-08':-300,'2026-11-19':2000}}]),{duplicate:false,employees:1,estimates:1,partial:0});
 assert.deepEqual(await summary(),[{pay_date:'2026-11-20',covered_days:7,amount_cents:1000},{pay_date:'2026-12-04',covered_days:14,amount_cents:1700}]);
 await assert.rejects(()=>post('2026-11-08','2026-11-11','c',[{name:'Missing name',days:{},amount_cents:0}]),/exactly one active/);
 await assert.rejects(()=>post('2026-11-22','2026-11-24','c',[{name:'Rep One',days:{},amount_cents:0}]),/Upload Commission Rules/);
 await login(rep);assert.equal((await summary()).length,2);
 await assert.rejects(()=>post(parsed.start,parsed.end,'c',parsed.roster),/Management sign-in required/);
 await assert.rejects(db.query('select * from public.commission_detail_imports'),/permission denied/);
 await login(other);assert.deepEqual(await summary(),[]);
 await db.exec('reset role;set role anon');await assert.rejects(summary,/permission denied/);
 console.log('Commission upload: cutoffs, partial coverage, overlap replacement, reconciled negatives, duplicates, ambiguous or missing records and private rep reads passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
