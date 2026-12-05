const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{PGlite}=require('@electric-sql/pglite');
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),admin=uid(1),rep=uid(2),inactive=uid(3);
(async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create schema elevate_private;
 grant usage on schema elevate_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.team_profiles(user_id uuid,role text,active bool);
 create table public.shift_logs(employee_id uuid,shift_date date,state text,undone_at timestamptz,logged_at timestamptz default now(),unique(employee_id,shift_date));
 create table public.audit_events(actor_id uuid,action text,target_id uuid,detail jsonb);
 insert into public.team_profiles values ('${admin}','admin',true),('${rep}','employee',true),('${inactive}','employee',false);`);
 const m=fs.readdirSync(path.resolve(__dirname,'../supabase/migrations')).find(x=>x.endsWith('_admin_add_missed_shift.sql'));
 await db.exec(fs.readFileSync(path.resolve(__dirname,'../supabase/migrations',m),'utf8'));
 const days=(await db.query("select ((now() at time zone 'America/New_York')::date - 1)::text as prior, ((now() at time zone 'America/New_York')::date + 1)::text as future")).rows[0];
 const as=async(id,fn)=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');try{return await fn();}finally{await db.exec('reset role');}};
 const add=(id,day)=>db.query('select public.admin_add_missed_shift($1,$2) as val',[id,day]).then(r=>r.rows[0].val.status);
 await assert.rejects(()=>as(rep,()=>add(rep,days.prior)),/Active Management/);
 await assert.rejects(()=>as(admin,()=>add(inactive,days.prior)),/active account/);
 await assert.rejects(()=>as(admin,()=>add(rep,days.future)),/earlier shift date/);
 assert.equal(await as(admin,()=>add(rep,days.prior)),'added');
 assert.equal(await as(admin,()=>add(rep,days.prior)),'already_logged');
 const initial=(await db.query('select logged_at from public.shift_logs')).rows[0];
 assert.equal((await db.query('select count(*)::int as n from public.audit_events')).rows[0].n,1);
 await db.exec("update public.shift_logs set state='undone',undone_at=now();");
 assert.equal(await as(admin,()=>add(rep,days.prior)),'added');
 const after=(await db.query('select state,undone_at,logged_at from public.shift_logs')).rows;
 assert.equal(after.length,1);assert.equal(after[0].state,'active');assert.equal(after[0].undone_at,null);assert.equal(+after[0].logged_at,+initial.logged_at);
 const audit=(await db.query('select actor_id,target_id,detail from public.audit_events order by actor_id')).rows;
 assert.equal(audit.length,2);assert.equal(audit[0].actor_id,admin);assert.equal(audit[0].target_id,rep);
 assert.equal(audit[0].detail.date,days.prior);
 await db.exec('set role anon');await assert.rejects(()=>add(rep,days.prior),/permission denied/);
 console.log('Missed shift: active admin only, Eastern date guard, add once, reactivate, and audit passed.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
