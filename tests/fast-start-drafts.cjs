const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const admin=read('admin.html'),employee=read('employee.html');
const editor=admin.slice(admin.indexOf('function activeFastMonth('),admin.indexOf('function renderFast(){'));
const renderer=employee.slice(employee.indexOf('function renderFast(){'),employee.indexOf('function renderFastAdmin('));
const refresh=employee.slice(employee.indexOf('async function refresh(){'),employee.indexOf('async function logShift('));
function fieldHarness(){
 let day='2026-12-07',rows=[],fields=[],rebuild=0,inputListener,upsert;
 const element=()=>({textContent:'',disabled:false});
 const status=element(),save=element(),activeField={current:null};
 const root={get childElementCount(){return fields.length},set innerHTML(html){
  rebuild++;fields=[...html.matchAll(/data-fast-goal="(\w+)"/g)].map(m=>({dataset:{fastGoal:m[1]},value:'',validity:{badInput:false}}));
 },querySelectorAll(){return fields},addEventListener(type,fn){assert.equal(type,'input');inputListener=fn}};
 const els={fastGoalInputs:root,fastGoalStatus:status,saveFastGoals:save};
 const ctx={
  kpiDisplayLabel:require('../kpi-labels.js').kpiDisplayLabel,  $:id=>els[id],me:{user_id:'admin'},storeDay:()=>day,renderFast:()=>{},
  db:{auth:{getUser:async()=>({data:{user:{id:'admin'}}})},
   from:table=>{assert.equal(table,'fast_start_goals');return {select(){return this},eq(){return Promise.resolve({data:rows})},upsert:data=>upsert(data)}}}
 };
 vm.runInNewContext(editor+'\nrenderFastGoals()',ctx);
 return {
  save:()=>save.onclick(),load:()=>vm.runInContext('loadFastGoals()',ctx),getFields:()=>fields,getRebuild:()=>rebuild,status,activeField,
  edit:(key,value)=>{const field=fields.find(f=>f.dataset.fastGoal===key);activeField.current=field;field.value=value;inputListener({target:field})},
  setRows:value=>rows=value,setDay:value=>day=value,setOwner:value=>ctx.me={user_id:value},setUpsert:value=>upsert=value,
  saved:()=>vm.runInContext('cloudFastGoals',ctx)
 };
}
const goals=value=>['VGA','UP','CRU','FN','INT','OPPS','EVENTS'].map(metric=>({metric,target:value}));
async function management(){
 const h=fieldHarness();await h.load();
 const nodes=h.getFields();h.edit('VGA','25');h.edit('UP','26');
 await h.load();assert.equal(nodes[0].value,'25');assert.equal(nodes[1].value,'26');
 h.setRows(goals(2));await h.load();
 assert.equal(h.getFields(),nodes);assert.equal(h.getRebuild(),1);assert.equal(h.activeField.current,nodes[1]);
 assert.deepEqual(nodes.map(x=>x.value),['25','26','2','2','2','2','2']);
 assert.equal(h.saved().VGA,2,'checkpoint uses saved value');
 h.setUpsert(async()=>({error:{message:'offline'}}));
 await h.save();assert.match(h.status.textContent,/Could not save/);assert.equal(nodes[0].value,'25');
 let release;
 h.setUpsert(data=>new Promise(resolve=>{assert.equal(data.length,7);assert.equal(data[0].goal_month,'2026-12-01');assert.equal(data[0].target,25);release=resolve;}));
 const saving=h.save();await new Promise(setImmediate);h.edit('VGA','27');release({});await saving;
 assert.equal(h.saved().VGA,25);assert.equal(nodes[0].value,'27');assert.match(h.status.textContent,/New edits/);
 h.setRows(goals(7));await h.load();assert.equal(nodes[0].value,'27');assert.equal(nodes[1].value,'7');
 h.setDay('2027-01-01');h.setRows([]);await h.load();assert.deepEqual(nodes.map(x=>x.value),Array(7).fill(''));
 h.edit('VGA','41');h.setOwner('other');await h.load();assert.equal(nodes[0].value,'');
}
function node(text=''){return {textContent:text,style:{},children:[],append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},setAttribute(){}}}
async function employeeFast(){
 let day='2026-12-07',shifts=0,actuals={VGA:5,UP:1,CRU:1,FN:1,INT:1,OPPS:1,EVENTS:1},note='',rank=0;
 const report={kpi_reports:{report_end:day},actuals,gp:100};
 const elements=Object.fromEntries(['fastPeriod','fastMetrics','fastNote','employeeShiftCount'].map(id=>[id,node()]));
 const ctx={current:{user_id:'rep'},official:null,storeRankState:null,approvedDisplayGp:null,pending:null,whatIf:null,pendingVerified:null,refreshBusy:false,rerun:false,verifiedFastLatest:null,verifiedFastDeadline:null,fastLatest:{date:day,values:{VGA:999}},
  client:{from:table=>({select(){return this},eq(){return this},lte(){return this},order(){return this},limit(){return Promise.resolve({data:table==='employee_kpis'&&report.actuals?[report]:[]})}}),rpc:async()=>{rank++;return {data:[]}}},
  countShifts:async()=>({count:shifts,loggedToday:!!shifts}),storeDay:()=>day,localDate:()=>day,monthKey:()=>day.slice(0,7),
  refreshEmployeeExtras:async()=>{},refreshPrivateHistory:async()=>{},refreshMyRanker:async()=>{},refreshPrivateCommission:async()=>{},
  renderTodayShift(){},renderTodayUpload(){},renderSalesCoverage(){},clearApproved(){},renderGP(){},writeJSON(){},renderHtp(){},uploadStamp(){},positionFastStart(){},
  clone:structuredClone,renderOfficial(){},renderWhatIf(){},renderChart(){},renderStoreRank(){},wait:t=>note=t,
  document:{querySelector:()=>null},$:id=>elements[id],FAST_ITEMS:[{key:'VGA',label:'Voice'}],cloudReady:true,
  validNum:n=>n!=null&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0,
  fastGoals:()=>({VGA:25}),make:(tag,cls,text)=>node(text),fmt:n=>String(n)
 };
 vm.runInNewContext(renderer+refresh,ctx);
 await vm.runInContext('refresh()',ctx);
 assert.match(note,/Log a worked shift/);assert.equal(rank,0);assert.match(elements.fastNote.textContent,/through 2026-12-07/);
 assert.equal(elements.fastMetrics.children[0].children[1].textContent,'5 · Day-7 target 9');
 shifts=1;await vm.runInContext('refresh()',ctx);assert.equal(rank,1);
 assert.equal(elements.fastMetrics.children[0].children[1].textContent,'5 · Day-7 target 9');
 report.actuals=null;await vm.runInContext('refresh()',ctx);assert.match(elements.fastMetrics.children[0].children[1].textContent,/No verified value/);
 ctx.verifiedFastDeadline={date:'2026-12-07',values:{VGA:7}};
 day='2026-12-08';vm.runInContext('renderFast()',ctx);assert.match(elements.fastNote.textContent,/First-week progress through 2026-12-07/);
 assert.equal(elements.fastMetrics.children[0].children[1].textContent,'7 · Day-7 target 9');
 day='2027-01-08';vm.runInContext('renderFast()',ctx);assert.match(elements.fastMetrics.children[0].children[1].textContent,/No verified value/);
}
Promise.all([management(),employeeFast()]).then(()=>console.log('Fast Start drafts survive polls and saves, and verified totals do not depend on shifts.')).catch(e=>{console.error(e);process.exitCode=1});
