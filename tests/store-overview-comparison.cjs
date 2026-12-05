const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('admin.html','utf8');
const current=source.slice(source.indexOf('function currentStoreRows()'),source.indexOf('function renderHome()'));
const rendering=source.slice(source.indexOf('function priorComparableStoreRows('),source.indexOf("$('accountList').innerHTML=",source.indexOf('function priorComparableStoreRows(')));
const node={};
const args={collectiveStoreTotals:[],kpis:[],reports:[],storeDay:()=>'2026-12-06',
  $:id=>node[id]??=(Object.create(null)),renderCompactHistory(){},renderHome(){},renderTeamCards(){},
  n:v=>Number(v)||0,values:r=>r.actuals,esc:v=>String(v),kpiDisplayLabel:k=>k,
  money:v=>'$'+v,approvedStoreApo(){return null;}};
vm.createContext(args);
const script=new vm.Script(current+rendering+'}\nrender()');
const report=(id,end,start='01',status='published',month='12')=>({id,status,report_start:'2026-'+month+'-'+start,report_end:'2026-12-'+end,created_at:'2026-12-'+end});
const totals=(report_id,VGA)=>({report_id,totals:{VGA}});
const kpi=(report_id,employee_id,VGA)=>({report_id,employee_id,actuals:{VGA}});
const m=report('now','04'),valid=report('valid','02');
function vga(reports,collectiveStoreTotals,kpis=[]){
 Object.assign(args,{reports,collectiveStoreTotals,kpis});script.runInContext(args);
 return node.storeMetrics.innerHTML.match(/<small>VGA<\/small>(.*?)<\/div>/)[1];
}
const delta='<b>9</b><span class="kpi-delta">+5 since 2026-12-02</span>';
assert.equal(vga([m,valid],[totals('now',9),totals('valid',4)]),delta);
for(const unrelated of [report('ignore','05','01','pending'),report('ignore','03','03'),report('ignore','04'),report('ignore','03','01','pending')]){
 const all=[totals('now',9),totals('valid',4)];
 assert.equal(vga([m,unrelated,valid],[...all,totals('ignore',1)]),delta);
}
assert.equal(vga([m,report('no-total','03'),valid],[totals('now',9),totals('valid',4)]),delta);
assert.equal(vga([m,valid],[totals('now',9)],[kpi('valid','alice',4)]),'<b>9</b>');
assert.equal(vga([m],[totals('now',9)]),'<b>9</b>');
assert.equal(vga([m,valid],[],[kpi('now','alice',9),kpi('valid','alice',4)]),delta);
assert.equal(vga([m,valid],[],[kpi('now','alice',9),kpi('valid','bob',4)]),'<b>9</b>');
assert.equal(vga([m,valid],[totals('valid',4)],[kpi('now','alice',9),kpi('valid','alice',4)]),'<b>9</b>');
assert.equal(vga([],[]),'<b>—</b>');
console.log('Store Overview baseline cases passed.');
