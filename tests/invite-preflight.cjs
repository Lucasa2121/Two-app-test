const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync(path.join(__dirname,'../supabase/functions/manage-team/index.ts'),'utf8');
const script=stripTypeScriptTypes(source.replace(/^import.*$/m,''));
const body={action:'invite',name:' Example Rep ',uid:' ab1234 ',email:' rep@example.test ',role:'employee'};
const intended={user_id:'new-auth',full_name:'Example Rep',att_uid:'AB1234',role:'employee',active:true};
const run=async(options={},input=body)=>{
 const operations=[];
 let handle;
 const auth={auth:{getUser:async()=>({data:{user:options.signedOut?null:{id:'fixture-admin'}}})}};
 const admin={auth:{admin:{inviteUserByEmail:async(address,params)=>{
  operations.push(['invite',address,params]);
  return options.authError?{error:{message:'fixture duplicate identity'}}:{data:{user:{id:'new-auth'}}};
 }}},from(table){return {
  select(fields,p){return {
   eq(k,v){return {
    async single(){assert.equal(k,'user_id');assert.equal(v,'fixture-admin');return {data:{role:options.role||'admin',active:true}};},
    async maybeSingle(){operations.push(['confirm',k,v]);return {data:options.saved||null,error:options.readError};},
    then(resolve){assert.deepEqual([k,v],['active',true]);operations.push(['count']);return Promise.resolve({count:options.count??8,error:options.countError}).then(resolve);}
   };},
   ilike(k,v){return {async limit(n){operations.push(['UID',k,v,n]);return {data:options.exists?[{user_id:'other'}]:[],error:options.uidError};}};}
  };},
  async insert(payload){operations.push([table,payload]);return {error:table==='team_profiles'?options.insertError:options.auditError};}
 };}};
 vm.runInNewContext(script,{Deno:{serve:h=>{handle=h;},env:{get:k=>({SUPABASE_URL:'https://nrysdyykkqpsxefmoibt.supabase.co',SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service'})[k]}},
  createClient:(url,key)=>key==='fixture-anon'?auth:admin,Response,URL});
 const response=await handle(new Request('https://example.test',{method:'POST',body:JSON.stringify(input)}));
 return {status:response.status,body:await response.json(),operations,names:operations.map(x=>x[0])};
};
(async()=>{
 const good=await run();
 assert.equal(good.status,200);
 assert.equal(good.body.audit_recorded,true);
 assert.deepEqual(good.names,['count','UID','invite','team_profiles','audit_events']);
 assert.deepEqual(good.operations[1],['UID','att_uid','AB1234',1]);
 assert.equal(good.operations[2][1],'rep@example.test');
 assert.equal(good.operations[2][2].redirectTo,'https://cherrydale-employee-test.zts7tw2wgw.workers.dev/');
 assert.deepEqual(JSON.parse(JSON.stringify(good.operations[3][1])),intended);
 for(const [fixture,status,writes] of [
  [{role:'employee'},403,[]],[{signedOut:true},401,[]],[{count:10},409,['count']],[{countError:true},503,['count']],
  [{uidError:true},503,['count','UID']],[{exists:true},409,['count','UID']],[{authError:true},409,['count','UID','invite']],
  [{insertError:true},409,['count','UID','invite','team_profiles','confirm']],
  [{insertError:true,saved:{...intended,role:'admin'}},409,['count','UID','invite','team_profiles','confirm']]
 ]){
  const out=await run(fixture);
  assert.equal(out.status,status);
  assert.deepEqual(out.names,writes);
  if(fixture.insertError)assert.match(out.body.error,/Do not resend/);
 }
 const invalid=await run({}, {...body,uid:'%ABC'});
 assert.equal(invalid.status,400);assert.deepEqual(invalid.names,[]);
 const uncertain=await run({insertError:true,saved:intended});
 assert.equal(uncertain.status,200);
 assert.deepEqual(uncertain.operations[4],['confirm','user_id','new-auth']);
 assert.equal(uncertain.names.filter(x=>x==='invite').length,1);
 const noAudit=await run({auditError:true});
 assert.equal(noAudit.status,200);assert.equal(noAudit.body.audit_recorded,false);
 console.log('Invite preflight: role, UID, seat cap, duplicate, partial profile, and audit cases passed with no email or live writes.');
})().catch(e=>{console.error(e);process.exitCode=1;});
