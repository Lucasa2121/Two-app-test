const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const raw=fs.readFileSync('admin.html','utf8'),start=raw.indexOf('let missedShiftTarget=');
const code=raw.slice(start,raw.indexOf('let onboardingRequest=',start));
async function run(mode){
 const date='2026-11-30',els={},calls=[];
 const $=id=>els[id]??={showModal(){this.open=true},focus(){},addEventListener(){}};
 const c=vm.createContext({$,storeDay:()=> '2026-12-06',profiles:[{user_id:'rep',active:true}],me:{user_id:'manager',role:'admin',active:true},displayRep:()=> 'Sample',load:async()=>{calls.push('refresh');if(mode==='refresh fails')throw Error('offline');},
 db:{
  async rpc(name,{p_employee,p_date}){assert.equal(name,'admin_add_missed_shift');assert.equal(p_employee,'rep');assert.equal(p_date,date);
   calls.push('write');
   if(mode==='rejected')return {error:{code:'22023',message:'Choose an active account'}};
   if(mode==='duplicate')return {data:{status:'already_logged'}};
   if(['success','refresh fails'].includes(mode))return {data:{status:'added'}};
   throw Error('lost confirmation');
  },
  from(table){assert.equal(table,'shift_logs');const keys={};return {select(){return this;},eq(k,v){keys[k]=v;return this;},async maybeSingle(){
   calls.push('read');assert.deepEqual(keys,{employee_id:'rep',shift_date:date,state:'active'});
   if(mode==='failed read')return {error:true};
   if(mode==='changed admin')c.me={user_id:'other',role:'admin',active:true};
   return {data:['lost after','changed admin'].includes(mode)?{shift_date:date}:null};
  }}}
 }});
 vm.runInContext(code,c);c.openManualShift('rep',null);$('manualShiftDate').value=date;
 await $('manualShiftForm').onsubmit({preventDefault(){}});
 assert.equal($('manualShiftDate').value,date);assert.equal($('manualShiftDate').readOnly,false);assert.equal($('manualShiftSave').disabled,false);
 return {calls,text:$('manualShiftStatus').textContent};
}
(async()=>{
 for(const [mode,expected,calls] of [
 ['lost after',/shift is recorded/,['write','read','refresh']],
 ['lost before',/Could not confirm/,['write','read']],
 ['failed read',/Could not confirm/,['write','read']],
 ['changed admin',/Checking whether/,['write','read']],
 ['duplicate',/already logged/,['write','refresh']],
 ['success',/Shift added/,['write','refresh']],
 ['refresh fails',/Shift added.*could not refresh/,['write','refresh']],
 ['rejected',/Shift not added.*Choose an active account/,['write']]
 ]){
  const result=await run(mode);assert.match(result.text,expected);assert.deepEqual(result.calls,calls);
 }
 console.log('Admin missed-shift recovery uses the exact rep and worked date without repeating a write.');
})().catch(e=>{console.error(e);process.exitCode=1});
