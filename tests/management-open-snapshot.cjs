const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('admin.html','utf8');
const slice=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
const els={};
const $=id=>els[id]??=new class{
 classes=new Set(); classList={add:k=>this.classes.add(k),remove:k=>this.classes.delete(k),contains:k=>this.classes.has(k)};
 scrolls=0; scrollIntoView(){this.scrolls++;}
 replaceChildren(){this.innerHTML='';}
};
$('employeeDetail').classList.add('hidden');
const shifts=[{employee_id:'rep',shift_date:'2026-12-01',state:'active'}];
const data={team_profiles:[{user_id:'rep',full_name:'Rep'},{user_id:'other',full_name:'Other'}],employee_kpis:[],shift_logs:shifts,kpi_reports:[],app_options:[],collective_store_totals:[]};
const c=vm.createContext({
 $,db:{from:key=>({select:async()=>c.failed===key?{error:new Error('offline')}:{data:structuredClone(data[key])}})},
 me:{user_id:'manager'},storeDay:()=> '2026-12-05',profiles:[],shifts:[],reports:[],kpis:[],selected:null,
 currentPublishedKpi:()=>({row:{}}),displayRep:p=>p.full_name,snap:(p,detail)=>p.full_name,
 values:()=>({}),compute:()=>[],esc:s=>s,kpiDisplayLabel:s=>s,
 showPage(page){if(page==='team'){$('team').classList.add('active');c.refreshOpenEmployeeSnapshot();}else $('team').classList.remove('active');},
 render(){},refreshOnboarding(){},refreshDailyImports(){},loadFastGoals(){},refreshWorkflow(){}
});
vm.runInContext('let collectiveStoreTotals=[];\n'+slice('const total=id','function showPage')+slice('function renderEmployeeSnapshot','$(\'markWorked\').onclick')+slice('let managementLoadSequence','let refreshBusy'),c);
(async()=>{
 await c.load();c.openEmployee('rep');
 assert.match($('detailOfficial').innerHTML,/1 shifts/);
 $('fixDate').value='2026-12-02';$('fixDate').focused=true;
 const scrolls=$('employeeDetail').scrolls;
 shifts.push({employee_id:'rep',shift_date:'2026-12-03',state:'active'});
 await c.load();
 assert.match($('detailOfficial').innerHTML,/2 shifts/);
 assert.match($('detailShifts').textContent,/2026-12-03/);
 assert.equal($('fixDate').value,'2026-12-02');
 assert.equal($('fixDate').focused,true);
 assert.equal($('employeeDetail').scrolls,scrolls);
 shifts.push({employee_id:'other',shift_date:'2026-12-04',state:'active'});
 await c.load();
 assert.doesNotMatch($('detailShifts').textContent,/2026-12-04/);
 shifts.push({employee_id:'rep',shift_date:'2026-12-05',state:'active'});
 c.failed='collective_store_totals';await assert.rejects(c.load(),/offline/);
 assert.match($('detailOfficial').innerHTML,/2 shifts/);
 c.failed=null;c.showPage('accounts');await c.load();
 assert.match($('detailOfficial').innerHTML,/2 shifts/);
 c.showPage('team');assert.match($('detailOfficial').innerHTML,/3 shifts/);
 $('closeDetail').onclick();await c.load();
 assert.equal($('employeeDetail').classList.contains('hidden'),true);
 console.log('Open Team Snapshot updates without reopening the correction form.');
})().catch(error=>{console.error(error);process.exitCode=1;});
