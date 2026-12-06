const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('admin.html','utf8');
const start=source.indexOf('function renderFast(){');
const renderer=source.slice(start,source.indexOf('renderFastGoals();renderFast();',start));
const result={children:[],replaceChildren(){this.children=[]},append(line){this.children.push(line)}};
const button={},status={},elements={fastResults:result,refreshFast:button,fastRefreshStatus:status};
const report=(id,end,publication='published',report_start='2026-12-01')=>({id,report_start,report_end:'2026-12-'+end,status:publication});
const kpi=(report_id,VGA,employee_id='rep')=>({report_id,employee_id,actuals:{VGA}});
const c=vm.createContext({
 $:id=>elements[id],document:{createElement:()=>({})},me:{user_id:'sample-admin'},day:'2026-12-06',
 fastKeys:[['VGA','VGA']],cloudFastGoals:{VGA:25},
 profiles:[{user_id:'rep',active:true}],reports:[report('earlier','06')],kpis:[kpi('earlier',9)],
 storeDay:()=>c.day
});
c.load=async()=>{if(c.failed)throw Error('offline');c.reports.push(report('cutoff','07'));c.kpis.push(kpi('cutoff',10));};
vm.runInContext(renderer,c);
const line=()=>result.children[0].textContent;
(async()=>{
 c.reports.push(report('pending','07','pending'),report('future','07'),report('short','06','published','2026-12-06'));
 c.kpis.push(kpi('future',99),kpi('short',55));
 c.renderFast();assert.match(line(),/9 through 2026-12-06/);
 c.reports=c.reports.filter(r=>r.id!=='future');c.day='2026-12-08';
 c.renderFast();assert.match(line(),/9 through 2026-12-06/);
 c.kpis.push(kpi('pending',88));c.renderFast();assert.match(line(),/9 through 2026-12-06/);
 c.reports.push(report('late','08'));c.kpis.push(kpi('late',100));
 await button.onclick();assert.match(line(),/10 through 2026-12-07/);
 assert.match(status.textContent,/refreshed/);
 c.failed=true;await button.onclick();assert.match(status.textContent,/Could not refresh/);
 assert.match(line(),/10 through 2026-12-07/);assert.equal(button.disabled,false);
 c.kpis=c.kpis.filter(r=>r.report_id!=='cutoff');
 c.renderFast();assert.match(line(),/Incomplete approved snapshot/);
 c.reports=[report('pending','07','pending')];c.renderFast();assert.match(line(),/No published first-week Sales report/);
 console.log('Management Fast Start published cutoff and true refresh passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
