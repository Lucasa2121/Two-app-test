const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{PGlite}=require('@electric-sql/pglite');
const dir=path.join(__dirname,'../supabase/migrations');
const owner='00000000-0000-0000-0000-000000000001', other='00000000-0000-0000-0000-000000000002';
(async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key);
 create schema elevate_private;grant usage on schema elevate_private to service_role,authenticated;
 create table public.team_profiles(user_id uuid primary key references auth.users(id) on delete cascade,role text,active bool);
 insert into auth.users values ('${owner}'),('${other}');
 insert into public.team_profiles values ('${owner}','admin',true),('${other}','admin',true);
 grant all on public.team_profiles,auth.users to service_role; grant usage on schema auth to service_role;`);
 const mig=fs.readdirSync(dir).find(x=>x.endsWith('_protected_elevate_owner.sql'));await db.exec(fs.readFileSync(path.join(dir,mig),'utf8'));
 await db.query('insert into elevate_private.protected_elevate_owners(user_id) values($1)',[owner]);
 await db.exec('set role service_role');
 const change=(sql,id=owner)=>db.query(sql,[id]);
 await assert.rejects(()=>change("update public.team_profiles set role='employee' where user_id=$1"),/protected Elevate owner/);
 await assert.rejects(()=>change('update public.team_profiles set active=false where user_id=$1'),/protected Elevate owner/);
 await assert.rejects(()=>change('delete from auth.users where id=$1'),/protected owner account|foreign key constraint/);
 await change("update public.team_profiles set role='employee' where user_id=$1",other);
 await change('delete from auth.users where id=$1',other);
 const remaining=(await db.query('select user_id,role,active from public.team_profiles')).rows;
 assert.deepEqual(remaining,[{user_id:owner,role:'admin',active:true}]);
 await assert.rejects(db.exec('delete from elevate_private.protected_elevate_owners'),/permission denied/);
 console.log('Owner stays active admin with service-role app writes and Auth deletion blocked. Other accounts still editable.');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
