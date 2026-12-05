const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../employee.html'),'utf8');
const source=html.slice(html.indexOf('function verifiedWorkedShiftDelta('),html.indexOf('function clearApproved('));
const validNum=vm.runInNewContext(html.match(/^const validNum=(.*);$/m)[1]);
const keys=['VGA','UP','CRU','FN','INT','OPPS','EVENTS'];
const at=(day,vga,gp=0)=>({date:day,actuals:Object.fromEntries(keys.map(k=>[k,k==='VGA'?vga:0])),gp});
const date=n=>'2026-12-0'+n;
const [a,b,c,d]=[at(date(1),4,20),at(date(2),4,20),at(date(3),9,40),at(date(4),13,62)];
const makeNode=()=>({textContent:'',children:[],append(...x){this.children.push(...x)},replaceChildren(){this.children=[]}});
const notice=makeNode(),filters=[];
const run=vm.createContext({validNum,$:()=>notice,storeDay:()=>date(5),current:{user_id:'fixture'},renderFast(){},compute:()=>[{key:'VGA',adjusted:3,status:{label:'fixture ADT result'}}],fmt:String,
 kpiDisplayLabel:k=>k,KPI_CONFIG:[{key:'VGA',type:'daily',dailyTarget:1.25}],document:{createElement:makeNode}});
vm.runInContext(source,run);
const calc=(item,all,nums)=>run.verifiedWorkedShiftDelta(item,all,nums.map(date),keys);
assert.equal(calc(c,[a,c],[1,3]).sales.VGA,5);
assert.equal(calc(c,[a,b,c],[1,3]).sales.VGA,5);
assert.equal(calc(c,[a,b,c],[1,3]).gp,20);
assert.equal(calc(c,[a,{...b,gp:21},c],[1,3]).gp,null);
assert.equal(calc(c,[a,{...b,gp:21},c],[1,3]).sales.VGA,5);
assert.equal(calc(c,[a,{...b,actuals:null},c],[1,3]),null);
assert.equal(calc(c,[a,at(date(2),6,20),c],[1,3]),null);
assert.equal(calc(c,[a,c],[1,2,3]),null);
assert.equal(calc(d,[a,b,c,d],[1,4]),null);
assert.equal(calc(d,[a,b,c,d],[1,3,4]).sales.VGA,4);
assert.equal(calc(c,[a,b,c],[1,2]),null);
assert.equal(calc(b,[at('2026-11-30',100,1000),at(date(1),0,0),b],[2]).sales.VGA,4);
assert.equal(calc(b,[a,b],[2]),null);
assert.equal(calc(at(date(2),2,-5),[a,at(date(2),2,-5)],[1,2]),null);

function mock(snapshots,worked,onQuery=()=>{}){
 run.client={from(table){
  const q={then(pass){return Promise.resolve().then(()=>{onQuery();return pass({error:null,data:table==='employee_kpis'?
   snapshots.map(r=>({actuals:r.actuals,gp:r.gp,kpi_reports:{report_end:r.date}})):worked.map(n=>({shift_date:date(n)}))});})}};
  for(const f of ['select','eq','gte','lte','order'])q[f]=(...args)=>{if(f==='eq')filters.push([table,...args]);return q;};
  return q;
 }};
}
(async()=>{
 mock([c,b,a],[1,3]);
 await run.refreshPrivateHistory();
 const title=node=>node.textContent||node.children[0]?.textContent;
 assert.match(title(notice.children[2]),/Shift 2 · VGA: \+5 \(\+3.75 vs shift target\).*GP difference: \$20/);
 assert.match(title(notice.children[3]),/Official ADT history · 2 logged shifts/);
 assert.match(title(notice.children[4]),/No shift logged for this date/);
 assert.ok(filters.some(f=>f.join()===['employee_kpis','employee_id','fixture'].join()));
 assert.ok(filters.some(f=>f.join()===['shift_logs','employee_id','fixture'].join()));
 mock([c,at(date(2),6),a],[1,3]);
 await run.refreshPrivateHistory();
 assert.match(title(notice.children[2]),/Shift delta unverified/);
 assert.match(title(notice.children[3]),/Official ADT history · 2 logged shifts/);
 notice.children=[];
 mock([c,b,a],[1,3],()=>{run.current=null;});
 await run.refreshPrivateHistory();
 assert.deepEqual(notice.children,[]);
 assert.doesNotMatch(html.match(/<dialog id="trackerDialog">[\s\S]*?<\/dialog>/)[0],/below the chart|Clear selection/);
 console.log('Approved shift history: days off, changed figures, missing snapshots, backfill, month reset and sign-out passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
