const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
const db=new PGlite();
const [admin,rep,other]=[1,2,3].map(n=>'00000000-0000-0000-0000-00000000000'+n);
try{
await db.exec(`
create role anon;create role authenticated;
create schema auth;create schema elevate_private;
grant usage on schema auth,elevate_private to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function is_team_admin() returns boolean language sql as $$select auth.uid() = '${admin}'::uuid$$;
create table team_profiles(user_id uuid primary key,full_name text,att_uid text,role text,active bool,display_name text,email text);
create table audit_events(actor_id uuid,action text,target_id uuid,detail jsonb);
create table history(employee_id uuid references team_profiles);
insert into team_profiles values ('${admin}','Owner','ZZ100A','admin',true,null,'owner@example.test'),
('${rep}','Old Name','ZZ200A','employee',true,'Test Alias','rep@example.test'),
('${other}','Existing   PERSON','ZZ300A','employee',false,null,'other@example.test');
insert into history values ('${rep}');
`);
const folder=path.join(__dirname,'../supabase/migrations');
await db.exec(fs.readFileSync(path.join(folder,fs.readdirSync(folder).find(f=>f.endsWith('_edit_team_report_name.sql'))),'utf8'));
const act=async(role,who='')=>{await db.exec('reset role; '+(role?'set role '+role:''));await db.query("select set_config('request.jwt.claim.sub',$1,false)",[who]);};
const edit=(next,previous='Old Name')=>db.query('select public.set_team_report_name($1,$2,$3) as result',[rep,previous,next]);
await act('anon');await assert.rejects(edit('New Name'),{code:'42501'});
await act('authenticated',rep);await assert.rejects(edit('New Name'),{code:'42501'});
await act('authenticated',admin);
await assert.rejects(edit('existing person'),{code:'23505'});
await assert.rejects(edit(''),{code:'22023'});
await assert.rejects(edit('invalid\nname'),{code:'22023'});
assert.equal((await edit(' Corrected  Name ')).rows[0].result.full_name,'Corrected Name');
await assert.rejects(edit('Overwritten Name'),{code:'40001'});
await edit('Corrected Name','Corrected Name');
await act('');
assert.deepEqual((await db.query('select * from team_profiles where user_id=$1',[rep])).rows[0],
 {user_id:rep,full_name:'Corrected Name',att_uid:'ZZ200A',role:'employee',active:true,display_name:'Test Alias',email:'rep@example.test'});
assert.equal((await db.query('select employee_id from history')).rows[0].employee_id,rep);
assert.deepEqual((await db.query('select action,target_id,detail from audit_events')).rows,[{action:'set_team_report_name',target_id:rep,detail:{}}]);
console.log('Report name: role access, normalized collisions, stale edit, audit, history and identity preservation passed.');
}finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
