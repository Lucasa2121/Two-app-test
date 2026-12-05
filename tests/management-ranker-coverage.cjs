const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('admin.html','utf8');
const fragment=source.slice(source.indexOf('function reportCoverage('),source.indexOf('async function reviewIntakeRows('));
const node=(tag,text)=>({tag,text,children:[],append(...nodes){this.children.push(...nodes)}});
const c=vm.createContext({importNode:node,storeDay:()=> '2026-12-05',rankerCoverageUnavailable:false,reportAttemptFailures:{},openReportsReview(){}});
vm.runInContext(fragment,c);
const row=(status,id='other',period_end='2026-12-02')=>({status,id,period_end,created_at:'2026-12-05T12:00:00Z'});
function run(state,active={id:'current',end:'2026-12-04'}){
 Object.assign(c,{latestRankerState:state,rankerSnapshot:active});
 return c.renderRankerOverview(node('section')).children;
}
const words=nodes=>nodes.map(n=>n.text).join(' / ');
for(const [status,expected] of [['pending','Needs review'],['rejected','Rejected'],['approved','Approved (not in use)']]){
 const nodes=run({row:row(status)});
 assert.match(words(nodes),/In use · Through Dec 4, 2026/);
 assert.ok(words(nodes).includes(expected));
 assert.equal(nodes.some(n=>n.tag==='button'),status==='pending');
 if(status==='approved')assert.match(words(nodes),/not in use\) · Through Dec 2/);
}
assert.match(words(run({row:row('approved','current','2026-12-04')})),/Latest recorded upload: Posted/);
assert.match(words(run({unavailable:true})),/In use · Through Dec 4, 2026.*Could not check upload history/);
assert.match(words(run({},null)),/No verified Ranker in use this month/);
assert.doesNotMatch(words(run({}, {id:'prior',end:'2026-11-30'})),/Nov 30/);
c.rankerCoverageUnavailable=true;
assert.match(words(run({row:row('pending')},null)),/Could not check active Ranker coverage.*Needs review/);
c.reportAttemptFailures.ranker=true;
assert.match(words(run({row:row('rejected')})),/In use · Through Dec 4.*Latest attempt: Couldn’t post.*Last recorded upload: Rejected/);
assert.match(c.rankerHoldGuidance({ranker_diagnostics:['Another workbook already posted for those dates. Existing figures were not changed.']}),/will not replace it/);
assert.match(c.rankerHoldGuidance({}),/upload a corrected original/);
console.log('Ranker coverage stays separate from latest upload outcome.');
