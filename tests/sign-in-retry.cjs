const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const shell=read('shell.js'),employee=read('employee.html');
const now='2026-12-05T19:00:00Z';
const user={id:'sample-owner',last_sign_in_at:now};
const jwt=(id='sample-session')=>'fixture.'+Buffer.from(JSON.stringify({session_id:id,amr:[{timestamp:Date.parse(now)/1000}]})).toString('base64url')+'.fixture';
const token=(id)=>({user,access_token:jwt(id)});
const transient=Object.assign(Error('Fixture network failure'),{status:503});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const nodes=new Map(),events={},storage=new Map();
 const state={user:null,session:null,profile:{data:{user_id:user.id,role:'admin',active:true}},passwordAttempts:0,shifts:0,signouts:[],day:'2026-12-05'};
 const frameWindow={dispatchEvent(){}};
 const $=id=>{
  if(!nodes.has(id))nodes.set(id,{hidden:true,style:{},textContent:'',value:'',disabled:false,querySelector:()=>({}),
   addEventListener(){},removeAttribute(key){delete this[key];},contentWindow:frameWindow});
  return nodes.get(id);
 };
 const ctx={console,atob,location:{origin:'http://localhost'},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
  window:{addEventListener:(name,fn)=>events[name]=fn},document:{getElementById:$,addEventListener(){},body:{classList:{add(){},remove(){},toggle(){}}}},
  clearTimeout(){},clearInterval(){},setTimeout(){},setInterval(){},emailCallbackError:false,openedFromEmail:false,storeDay:date=>date?date.toISOString().slice(0,10):state.day,Event,
 };
 ctx.window.cherrydaleClient={
  auth:{
   async getUser(){return {data:{user:state.user},error:state.userError};},
   async getSession(){return {data:{session:state.session},error:state.sessionError};},
   async signInWithPassword(){state.passwordAttempts++;if(state.passwordError)return {error:state.passwordError};state.user=user;state.session=token();return {data:{user,session:state.session}};},
   onAuthStateChange(fn){state.authEvent=fn;},
   async signOut(options){state.signouts.push(options?.scope);return {};}
  },
  from(){return {select(){return this},eq(){return this},async maybeSingle(){return state.profile;}};},
  async rpc(name){assert.equal(name,'log_my_shift');state.shifts++;return {data:{undo_deadline:now}};}
 };
 const route=vm.runInNewContext(shell+'\nroute',ctx);
 const log=()=> $('loginForm').onsubmit({preventDefault(){},currentTarget:$('loginForm')});
 return {$,state,route,log,events,frameWindow};
}
async function employeeResult(profile){
 const start=employee.indexOf('async function activate(user,shouldLog=false)'),
   end=employee.indexOf("$('employeeLogin').addEventListener",start);
 let message,ready=0,signouts=0,shifts=0;
 const ctx={
  client:{from(){return{select(){return this},eq(){return this},async maybeSingle(){return profile;}};},auth:{async signOut(){signouts++;}}},
  $:()=>({}),msg:v=>message=v,current:null,employeeOwner:null,employeeUid:null,init(){},
  document:{body:{classList:{add(){}}}},official:null,pending:null,whatIf:null,clone:x=>x,DEFAULT_ACTUALS:{},
  renderOfficial(){},renderGP(){},renderWhatIf(){},async refresh(){},async cloudRefresh(){},async logShift(){shifts++;},announceDashboardReady(){ready++;}
 };
 const activate=vm.runInNewContext(employee.slice(start,end)+'\nactivate',ctx);
 await activate(user,false);
 return {message,ready,signouts,shifts};
}
(async()=>{
 let t=fixture();await flush();
 for(const [error,message] of [
  [{code:'invalid_credentials'},/didn’t match/],
  [{status:429},/Too many/],
  [transient,/Check your connection/]
 ]){
  t.state.passwordError=error;await t.log();
  assert.match(t.$('loginError').textContent,message);
  assert.equal(t.$('retrySignIn').hidden,true);
 }
 t=fixture();await flush();
 t.state.userError=transient;await t.route();
 assert.equal(t.$('loginForm').hidden,true);
 assert.equal(t.$('retrySignIn').hidden,false);
 assert.equal(t.$('app').style.display,'none');
 t.state.userError=null;t.state.user=user;t.state.session=token();
 await t.$('retrySignIn').onclick();
 assert.equal(t.state.passwordAttempts,0,'launch recovery uses the existing session');
 assert.equal(t.state.shifts,0,'launch recovery must not log a shift');
 assert.match(t.$('dashboard').src,/admin\.html/);
 t.state.profile={error:transient};
 await t.route('employee');
 assert.equal(t.$('app').style.display,'none');
 assert.equal(t.$('loginForm').hidden,true,'switch failure does not present password sign-in');
 t.state.profile={data:{user_id:user.id,role:'admin',active:true}};
 await t.$('retrySignIn').onclick();
 assert.match(t.$('dashboard').src,/employee\.html/);
 assert.deepEqual(t.state.signouts,[]);
 t=fixture();await flush();
 t.state.profile={error:transient};
 t.$('password').value='temporary test input';t.$('loginShift').checked=true;
 await t.log();
 assert.equal(t.$('password').value,'');assert.equal(t.state.shifts,0);
 assert.match(t.$('loginError').textContent,/Couldn’t verify access/);
 t.state.profile={data:{user_id:user.id,role:'admin',active:true}};
 await t.$('retrySignIn').onclick();await t.route();
 assert.equal(t.state.passwordAttempts,1);assert.equal(t.state.shifts,1);
 t=fixture();await flush();
 t.state.profile={error:transient};t.$('loginShift').checked=true;
 await t.log();
 t.state.profile={data:{user_id:user.id,role:'admin',active:true}};
 t.state.session=token('different-session');
 await t.$('retrySignIn').onclick();
 assert.equal(t.state.shifts,0,'consent must not carry across sessions');
 t=fixture();await flush();
 t.state.profile={error:transient};t.$('loginShift').checked=true;
 await t.log();
 t.state.profile={data:{user_id:user.id,role:'admin',active:true}};t.state.day='2026-12-06';
 await t.$('retrySignIn').onclick();await flush();
 assert.equal(t.state.shifts,0,'yesterday’s consent is not reusable');
 assert.deepEqual(t.state.signouts,['local']);
 t=fixture();await flush();
 t.state.profile={data:{user_id:user.id,role:'employee',active:false}};
 await t.log();
 assert.match(t.$('loginError').textContent,/Contact Management/);
 assert.equal(t.$('loginForm').hidden,false);assert.equal(t.$('retrySignIn').hidden,true);
 assert.equal(t.state.shifts,0);
 const temp=await employeeResult({error:transient});
 assert.deepEqual(temp,{message:'Couldn’t verify access. Try opening your dashboard again.',ready:0,signouts:0,shifts:0});
 const inactive=await employeeResult({data:{role:'employee',active:false}});
 assert.match(inactive.message,/Contact Management/);
 assert.deepEqual([inactive.ready,inactive.signouts,inactive.shifts],[0,0,0]);
 const active=await employeeResult({data:{user_id:user.id,role:'admin',active:true}});
 assert.deepEqual([active.ready,active.signouts,active.shifts],[1,0,0]);
 console.log('Password errors, launch and dashboard retry, consent binding, midnight, and Employee profile gating passed.');
})().catch(e=>{console.error(e); process.exitCode=1;});
