const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../admin.html'),'utf8');
const code=html.slice(html.indexOf('let storeHistory='),html.indexOf("$('historyScope').onchange="));
const today='2026-12-04';
const node=(value='')=>({value,innerHTML:'',textContent:''});
const nodes={historyScope:node('store'),historyMetric:node('voice'),historyEmployee:node('rep-a'),historyRows:node(),historyStatus:node()};
const report=(report_end,overrides={})=>({report_start:report_end.slice(0,7)+'-01',report_end,status:'published',created_at:report_end+'T18:00Z',...overrides});
const snapshot=(end,report_id,VGA,overrides={})=>({report_id,totals:{VGA,UP:0,gp:1500,HTP:0},kpi_reports:report(end,overrides)});
const rep=(end,report_id,employee_id,VGA,apo=null)=>({report_id,employee_id,gp:213,apo,htp:0,actuals:{VGA,UP:0},published_at:end+'T18:00Z',kpi_reports:report(end)});
const store=[snapshot('2026-12-02','old',80),snapshot('2026-12-04','latest',167),
 snapshot('2026-12-04','older-same-date',101,{created_at:'2026-12-04T12:00Z'}),
 snapshot('2026-12-03','wrong-start',901,{report_start:'2026-12-02'}),
 snapshot('2026-12-05','future',923),snapshot('2026-12-04','draft',972,{status:'pending'})];
const data={
 store_monthly_history:[{month:'2026-11-01',report_end:'2026-11-30',voice:100},{month:'2025-12-01',report_end:'2025-12-31',voice:200}],
 employee_monthly_history:[{employee_id:'rep-a',month:'2026-11-01',report_end:'2026-11-29',voice:10}],
 collective_store_totals:store,
 employee_kpis:[rep('2026-12-02','old','rep-a',3),rep('2026-12-04','latest','rep-a',17,0),rep('2026-12-04','latest','rep-b',23,4)]
};
const db={from(table){
 assert.ok(table in data);
 let select,filters=[],order=[];
 const q={select(v){select=v;return this},gte(k,v){filters.push(['gte',k,v]);return this},
  lte(k,v){filters.push(['lte',k,v]);return this},eq(k,v){filters.push(['eq',k,v]);return this},
  order(k){order.push(k);return this},async range(a,b){
   assert.ok(order.length>0);
   const source=data[table];
   if(table==='collective_store_totals'||table==='employee_kpis'){
    assert.match(select,/kpi_reports!inner/);
    assert.deepEqual(filters.find(f=>f[0]==='eq'),['eq','kpi_reports.status','published']);
    assert.ok(filters.some(f=>f[0]==='gte'&&f[1]==='kpi_reports.report_end'));
    assert.ok(filters.some(f=>f[0]==='lte'&&f[1]==='kpi_reports.report_end'&&f[2]===today));
   }
   return {data:source.slice(a,b+1),error:null};
  }};return q;
}};
const ctx=vm.createContext({db,$:id=>nodes[id],esc:x=>String(x),storeDay:()=>today,
 approvedStoreApo:()=>null,profiles:[{user_id:'rep-a',full_name:'Sample A'},{user_id:'rep-b',full_name:'Sample B'}]});
const go=statement=>vm.runInContext(statement,ctx);
(async()=>{
 go(code);
 await go('loadSalesHistory()');
 assert.match(nodes.historyRows.innerHTML,/<td>2026-12<\/td><td>167<\/td><td>67.0%<\/td><td>-16.5%<\/td><td>2026-12-04<\/td>/);
 assert.match(nodes.historyRows.innerHTML,/<td>2026-11<\/td><td>100<\/td>/);
 assert.equal((nodes.historyRows.innerHTML.match(/<td>2026-12<\/td>/g)||[]).length,1);
 assert.doesNotMatch(nodes.historyRows.innerHTML,/901|923|972/);
 nodes.historyMetric.value='apo';go('renderSalesHistory()');
 assert.match(nodes.historyRows.innerHTML,/<td>2026-12<\/td><td>N\/A<\/td>/,'missing store APO is not inferred from reps');
 nodes.historyScope.value='employee';nodes.historyMetric.value='voice';go('renderSalesHistory()');
 assert.match(nodes.historyRows.innerHTML,/<td>2026-12<\/td><td>17<\/td><td>70.0%<\/td>/);
 assert.doesNotMatch(nodes.historyRows.innerHTML,/<td>23<\/td>/);
 nodes.historyMetric.value='apo';go('renderSalesHistory()');
 assert.match(nodes.historyRows.innerHTML,/<td>2026-12<\/td><td>0<\/td>/,'real employee zero APO is retained');
 // A departed employee’s rows can disappear without changing the stored rollup.
 data.employee_kpis.splice(2,1);nodes.historyScope.value='store';nodes.historyMetric.value='voice';
 await go('loadSalesHistory()');
 assert.match(nodes.historyRows.innerHTML,/<td>2026-12<\/td><td>167<\/td>/);
 // When no new-format snapshot exists, legacy history remains intact.
 assert.match(nodes.historyRows.innerHTML,/<td>2026-11<\/td><td>100<\/td>/);
 console.log('Historical Sales: monthly consolidation, coverage, store/rep isolation, legacy fallback and real zeros passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
