const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../admin.html'),'utf8');
const helpers=html.slice(html.indexOf('function currentPublishedKpi('),html.indexOf('const homeIcons='));
const open=html.slice(html.indexOf('function openEmployee('),html.indexOf("$('closeDetail').onclick"));
assert.ok(helpers.includes('function snap(')&&open.includes('function openEmployee('));
const rep={user_id:'rep',att_uid:'ZZ00001',full_name:'Sample Rep'},elements={};
const context=vm.createContext({
  reports:[],kpis:[],rankerSnapshot:null,profiles:[rep],shifts:[],storeDay:()=> '2026-12-02',
  selected:null,selectedTestId:null,trial:null,testCountFor:()=>context.trial,total:()=>1,
  $:id=>elements[id]??=( {classList:{remove(){}},scrollIntoView(){}} ),
  showPage:()=>{},esc:x=>String(x),money:x=>'$'+x,formatRankerRate:x=>x??'—',
  ratesForRep:()=>({}),compute:(shifts,actuals)=>[{key:'VGA',actual:actuals.VGA,target:1,adjusted:0,status:{label:'Met'}}],
  values:r=>r.actuals
});
vm.runInContext(helpers+'\n'+open,context);
const report=(id,report_end,status='published')=>({id,report_end,status});
const row=(report_id,gp,published_at,employee_id='rep')=>({report_id,employee_id,gp,published_at,htp:2,actuals:{VGA:7,INT:1}});
context.reports=[report('old','2026-11-15'),report('future','2026-12-03'),report('draft','2026-12-02','draft'),report('other','2026-12-02')];
context.kpis=[row('old',5721,'2026-12-02'),row('future',9999,'2026-12-03'),row('draft',8888,'2026-12-02'),row('other',7777,'2026-12-02','other')];
const card=()=>context.snap(rep),openRep=()=>context.openEmployee('rep');
assert.match(card(),/No published Sales report for this rep this month/);
assert.doesNotMatch(card(),/5721|9999|8888|7777/);
for(const trial of [null,3]){
 context.trial=trial;openRep();
 assert.doesNotMatch(elements.detailMetrics.innerHTML,/5721|9999|8888|7777/);
 assert.match(elements.detailOfficial.innerHTML,/Waiting for a published Sales report/);
}
context.reports.push(report('current','2026-12-02'),report('earlier','2026-12-01'));
context.kpis.push(row('current',1234,'2026-12-02'),row('earlier',4321,'2026-12-03'));
assert.match(card(),/Sales through 2026-12-02/);
assert.match(card(),/\$1234/);assert.doesNotMatch(card(),/4321/);
openRep();assert.match(elements.detailMetrics.innerHTML,/\$1234/);assert.match(elements.detailOfficial.innerHTML,/Official AGT \/ ADT Results/);
assert.equal(context.kpis.length,6);assert.equal(context.reports.length,6);
console.log('Management cards and rep details exclude old, future, draft, and other-account reports and display current published figures.');
