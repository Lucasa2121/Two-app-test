const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const admin='00000000-0000-0000-0000-000000000100',rep='00000000-0000-0000-0000-000000000200';
const digest=i=>i.toString(16).padStart(64,'a');
(async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role authenticated; create role anon;
 create schema elevate_private;create schema auth;create schema storage;
 grant usage on schema auth,elevate_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function public.is_team_admin() returns bool language sql stable as $$select auth.uid()='${admin}'::uuid$$;
 create table storage.objects(bucket_id text,name text);
 create table public.team_profiles(user_id uuid primary key,active boolean,att_uid text);
 insert into public.team_profiles values ('${rep}',true,'AB0001');
 create table public.monthly_estimator_rules(plan_id uuid default gen_random_uuid(),kind text,effective_month date,rules jsonb,approved_at timestamptz default now());

 create table public.report_imports(id uuid default gen_random_uuid() primary key,report_type text,period_start date,period_end date,
 original_filename text,storage_path text,status text default 'pending',extracted_data jsonb not null default '{}',uploaded_by uuid,created_at timestamptz default now());
 create unique index intake_digest on report_imports(report_type,(extracted_data->>'sha256'));
 alter table public.report_imports enable row level security;
 grant select,insert,update,delete on public.report_imports to authenticated;
 create policy admin_reports on public.report_imports to authenticated using(public.is_team_admin()) with check(public.is_team_admin());
 create table public.estimate_publications(employee_id uuid,kind text,report_id uuid,plan_id uuid,period_start date,period_end date,amount numeric);
 alter table public.estimate_publications enable row level security;
 grant select on public.estimate_publications to authenticated;
 grant insert(employee_id,kind,report_id,plan_id,period_start,period_end,amount) on public.estimate_publications to authenticated;
 create policy read_own_fixture on estimate_publications for select to authenticated using(employee_id=auth.uid());
 create policy publish_verified_estimate on estimate_publications for insert to authenticated with check(public.is_team_admin());
 insert into estimate_publications(employee_id,kind,amount) values ('${rep}','bonus',15);
 `);
 const filename=fs.readdirSync(path.resolve(__dirname,'../supabase/migrations')).find(x=>x.endsWith('_one_step_ranker_and_retire_manual_estimates.sql'));
 await db.exec(fs.readFileSync(path.resolve(__dirname,'../supabase/migrations',filename),'utf8'));
 for(const version of ['20261202052320_private_ranker_rates.sql','20261205081322_automatic_bonus_estimate.sql','20261205081416_configured_bonus_store_tier.sql'])
  await db.exec(fs.readFileSync(path.resolve(__dirname,'../supabase/migrations',version),'utf8'));

 const {day,month}=(await db.query("select (now() at time zone 'America/New_York')::date::text as day, to_char(now() at time zone 'America/New_York','YYYY-MM-01') as month")).rows[0];
 for(const i of [1,2,3,4,5,6])await db.query('insert into storage.objects values($1,$2)',['management-report-files',admin+'/intake/'+digest(i)+'.xlsx']);
 const as=async(uid,run)=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');try{return await run();}finally{await db.exec('reset role');}};
 const actuals={Apo:3,Voice:3,Internet:3,Opp:3,Cru:3,Protection:90,Next:90,Events:3,Fn:1,Htp:9};
 const entry={uid:'AB0001',name:'Fixture Rep',tier:'Tier 3',rates:{csat:.92,nextUp:.90,htpAr:.09,protAdv:.90},bonus_actuals:actuals,bonus_home_store_confirmed:true};
 const post=(i,rows=[entry],start=month,end=day)=>db.query('select post_verified_ranker($1,$2,$3,$4,$5) as val',['report.xlsx',digest(i),start,end,rows]).then(r=>r.rows[0].val);
 await assert.rejects(()=>as(rep,()=>post(1)),/Management sign-in required/);
 await assert.rejects(()=>as(admin,()=>post(7)),/not saved privately/);
 await assert.rejects(()=>as(admin,()=>post(2,[entry,entry])),/repeated AT&T UID/);
 await assert.rejects(()=>as(admin,()=>post(3,[{...entry,rates:{csat:null}}])),/no verified current-month rates/);
 await assert.rejects(()=>as(admin,()=>post(4,[entry],'2000-01-01','2000-01-30')),/dates must cover this month/);
 const held=(await as(admin,()=>db.query("insert into report_imports(report_type,original_filename,storage_path,status,extracted_data,uploaded_by) values ('rsc_ranker','report.xlsx',$1,'pending',$2,$3) returning id",[admin+'/intake/'+digest(1)+'.xlsx',{sha256:digest(1),review_required:true},admin]))).rows[0];
 await assert.rejects(()=>as(admin,()=>db.query("update report_imports set status='approved' where id=$1",[held.id])),/row-level security/);
 const posted=await as(admin,()=>post(1));
 assert.equal(posted.status,'posted');assert.equal(posted.report_id,held.id);
 assert.equal((await as(admin,()=>post(1))).status,'duplicate');
 const metric={points:[1,2],targets:[[1,2],[1,2],[1,2],[1,2]]};
 const plan={kickerQualification:'target_one_all_eight_and_htp',parameters:{minimumOpp:3,dollarsPerPoint:7,kicker:20,firstNetMinimum:1,firstNetDeduction:1,htpMinimum:8,htpDeduction:1,
  metrics:Object.fromEntries(['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events'].map(k=>[k,metric]))}};
 await db.query("insert into monthly_estimator_rules(kind,effective_month,rules) values ('bonus',$1,$2)",[month,plan]);
 await db.query("insert into elevate_private.bonus_store_tier_checks values ($1,3)",[month]);
 const ranker=(await as(rep,()=>db.query('select public.get_my_ranker_rates() as val'))).rows[0].val;
 assert.equal(ranker.rates.csat,.92);
 const bonus=(await as(rep,()=>db.query('select public.get_my_automatic_bonus_estimate() as val'))).rows[0].val;
 assert.equal(bonus.total,132);

 await assert.rejects(()=>as(admin,()=>post(5)),/Another workbook already posted/);
 const historic=(await as(rep,()=>db.query('select amount from estimate_publications'))).rows;
 assert.equal(historic.length,1);
 await assert.rejects(()=>as(admin,()=>db.query("insert into estimate_publications(employee_id,kind,amount) values($1,'bonus',10)",[rep])),/permission denied/);
 await assert.rejects(()=>as(admin,()=>db.query("insert into report_imports(report_type,original_filename,storage_path,status,extracted_data,uploaded_by) values ('rsc_ranker','x.xlsx',$1,'approved',$2,$3)",[admin+'/intake/'+digest(6)+'.xlsx',{sha256:digest(6),review_required:true},admin])),/row-level security/);
 assert.equal((await as(rep,()=>db.query('select id from report_imports'))).rows.length,0);
 const meta=(await db.query('select status,extracted_data from report_imports')).rows;
 assert.equal(meta.length,1);assert.equal(meta[0].status,'approved');assert.equal(meta[0].extracted_data.verification_method,'automatic');
 assert.equal(meta[0].extracted_data.bonus_actual_version,1);
 await db.exec('set role anon');
 await assert.rejects(()=>post(1),/permission denied/);
 console.log('Ranker auto-post, private original, duplicate/conflict guards, role isolation and legacy write retirement passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
