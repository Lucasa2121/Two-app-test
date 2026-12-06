const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function extract(file,a,b){const s=fs.readFileSync(file,'utf8');return s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));}
const employee=extract('employee.html','let shiftRequestBusy=false;','async function activate(user');
const shell=extract('shell.js','async function logOnLogin(owner)','if (emailCallbackError)');
function fixture(path,mode){
 let writes=0,reads=0,logged=false,refreshes=0,undos=0,currentStrip=false,shellMessage=null;
 const date='2026-12-05',els={};const $=id=>els[id]??={style:{},contentWindow:{dispatchEvent(){refreshes++;}}};
 const c=vm.createContext({$,byId:$,Date,storeDay:()=>c.day,day:date,current:{user_id:'rep'},account:{user_id:'rep'},
  activeDailySession:{day:date},Event:class{},setInterval(){undos++;return 1;},clearInterval(){},undoTimer:0,undoDeadline:NaN,deadline:NaN,
  renderTodayShift(value){currentStrip=value;},undoStatus(line,canUndo=false){shellMessage=[line,canUndo];},
  refresh:async()=>{refreshes++;},countShifts:async(day,owner)=>{
   assert.equal(day,date);assert.equal(owner,'rep');reads++;
   if(mode==='read-fail')throw Error('offline');
   if(mode==='changed-owner')c.current={user_id:'next'};
   return {loggedToday:logged};
  },
  client:{
   from(table){
    assert.equal(table,'shift_logs');const filters={};return {select(){return this;},eq(k,v){filters[k]=v;return this;},
     async maybeSingle(){
      reads++;
      assert.deepEqual(filters,{employee_id:'rep',shift_date:date,state:'active'});
      if(mode==='precheck-fail'||(mode==='read-fail'&&writes))return {error:true};
      if(mode==='changed-owner'&&writes)c.account={user_id:'next'};
      return {data:logged?{shift_date:date}:null};
     }
    };
   },
   async rpc(name){
    assert.equal(name,'log_my_shift');writes++;
    logged=mode!=='lost-before';
    if(mode==='new-day')c.day='2026-12-06';
    if(mode==='normal')return {data:{undo_deadline:new Date(Date.now()+30000).toISOString(),can_undo:true}};
    if(mode==='malformed')return {data:{}};
    throw Error('lost response');
   }
  }
 });
 vm.runInContext(path==='employee'?employee:shell,c);
 return {run:()=>path==='employee'?c.logShift():c.logOnLogin('rep'),state:()=>({writes,reads,refreshes,undos,currentStrip,
  message:path==='employee'?$('employeeShiftNotice').textContent:shellMessage?.[0],canUndo:shellMessage?.[1]})};
}
(async()=>{
 for(const path of ['employee','login']){
  for(const [mode,expected,count,refreshes] of [
   ['lost-after',/Today’s shift is recorded/,1,1],['malformed',/Today’s shift is recorded/,1,1],
   ['lost-before',/Could not confirm the shift yet/,1,0],['read-fail',/Could not check today’s shift/,1,0],
   ['changed-owner',/Checking/,1,0],['new-day',/^$/,0,0],['normal',/Undo within|^$/,0,1]
  ]){
   const f=fixture(path,mode);await f.run();const s=f.state();
   assert.match(s.message??'',expected,path+' '+mode);
   assert.equal(s.writes,1);assert.equal(s.reads,count+(path==='employee'?1:0));assert.equal(s.refreshes,refreshes);
   assert.equal(s.undos,mode==='normal'?1:0);
   if(path==='employee'&&mode==='lost-after')assert.equal(s.currentStrip,true);
  }
 }
 const failed=fixture('employee','precheck-fail');await failed.run();assert.equal(failed.state().writes,0);
 assert.match(failed.state().message,/No new shift request was sent/);
 console.log('Shift confirmation recovery checks once without writing or restarting Undo.');
})().catch(e=>{console.error(e);process.exitCode=1});
