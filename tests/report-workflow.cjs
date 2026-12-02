const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const admin = fs.readFileSync(path.join(__dirname, '../admin.html'), 'utf8');
const markup = admin.slice(0, admin.indexOf('const SUPABASE_URL'));
for (const id of ['pdf','rankerImport','commissionImport','salesImport','payoutLastReportDate']) {
  assert.ok(markup.indexOf('id="'+id+'"') > markup.indexOf('id="reports"'));
  assert.ok(markup.indexOf('id="'+id+'"') < markup.indexOf('id="accounts"'));
}
assert.match(markup, /id="publish" type="button">Publish to Store and Employee Dashboards/);
assert.match(markup, /id="saveTestSnapshot" type="button">Save local test snapshot only/);
assert.equal((markup.match(/<header\b/g)||[]).length,1);

const save = admin.slice(admin.indexOf('async function saveKpiReport('), admin.indexOf("$('publish').onclick=()=>saveKpiReport"));
const sample = {uid:'ZZ12345',gp:1050.21,VGA:18,UP:11,CRU:0,FN:1,INT:3,OPPS:31,EVENTS:0,APO:19.57,HTP:3};
function harness({existing = false, accepted = true, rowError = null, refreshError = false, cloud = false}={}) {
  const rows = [{...sample},{...sample,uid:'ZZ55555',VGA:5,testing:true}];
  const calls = [];
  const elements = new Map();
  const $=id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id)};
  $('start').value='2026-12-01';
  $('end').value='2026-12-02';
  $('cloudHistory').checked=cloud;
  const box={$,
    reviewRows:rows,
    storeDay:()=> '2026-12-02',
    confirm:()=>{calls.push('confirm');return accepted},
    flash:()=>{},
    load:async()=>{calls.push('load');if(refreshError)throw Error('refresh unavailable')},
    db:{
      from:table=>{assert.equal(table,'kpi_reports');return {select(){return this},eq(){return this},limit:async()=>({data:existing?[{id:'report'}]:[]})}},
      rpc:async(name,args)=>{calls.push({name,args});return {error:rowError}}
    },
    compactHistory:[],
    testKpis:{},
    testReportMeta:null,
    storeSavedPdf:()=>true,
    reconcileTestingFromPublished:()=>{},
    saveLocalTestData:()=>true,
    render:()=>calls.push('render')
  };
  return {calls, rows, $, run:vm.runInNewContext(save+'\nsaveKpiReport',box)};
}
(async()=>{
  let t=harness();
  await t.run(false);
  assert.equal(t.calls[0],'confirm');
  const [{name,args}]=t.calls.filter(c=>typeof c==='object');
  assert.equal(name,'publish_collective_report_with_store');
  assert.equal(args.p_store_employee_count,2);
  assert.equal(args.p_store_totals.VGA,23);
  assert.equal(args.p_store_totals.APO,undefined);
  assert.equal(args.p_rows.length,1);
  assert.equal(args.p_rows[0].uid,'ZZ12345');
  assert.equal(args.p_rows[0].actuals.VGA,18);
  assert.equal(args.p_rows[0].apo,19.57);
  assert.equal(t.calls.at(-1),'load');
  assert.match(t.$('kpiPublishStatus').textContent,/Published 1 employee KPI row/);
  assert.equal(t.$('review').hidden,true);

  t=harness({accepted:false});
  await t.run(false);
  assert.deepEqual(t.calls,['confirm']);

  t=harness({existing:true});
  await t.run(false);
  assert.deepEqual(t.calls,['confirm']);
  assert.match(t.$('kpiPublishStatus').textContent,/already published/);

  t=harness({cloud:true});
  await t.run(false);
  assert.deepEqual(t.calls,[]);
  assert.match(t.$('kpiPublishStatus').textContent,/monthly history/);

  t=harness({rowError:{message:'permission denied'}});
  await t.run(false);
  assert.match(t.$('kpiPublishStatus').textContent,/failed/);
  assert.equal(t.$('publish').disabled,false);

  t=harness({refreshError:true});
  await t.run(false);
  assert.match(t.$('kpiPublishStatus').textContent,/Published.*Refresh Management/);

  t=harness();
  t.rows[1].VGA=0;
  await t.run(true);
  assert.deepEqual(t.calls,['confirm','render']);
  assert.match(t.$('kpiPublishStatus').textContent,/No official employee records changed/);

  t=harness();
  t.rows[1].HTP='';
  await t.run(false);
  assert.deepEqual(t.calls,[]);
  assert.match(t.$('kpiPublishStatus').textContent,/Do not guess/);
  console.log('Report routing, validation, official publish and local-only paths passed');
})().catch(e=>{console.error(e);process.exitCode=1});

const apoCode=admin.slice(admin.indexOf('function approvedStoreApo('),admin.indexOf('async function refreshDailyImports'));
const end='2026-12-02', start='2026-12-01';
const row=(value,date=end)=>({period_start:start,period_end:date,extracted_data:{verified_store_apo:value,store:{accessory_gp:397.01,postpaid_opportunities:31}}});
const checkApo=rows=>vm.runInNewContext(apoCode+'\napprovedStoreApo',{reviewedSales:rows})(end);
assert.equal(checkApo([row(undefined)]),null,'Unverified ratio must not appear as Store APO');
assert.equal(checkApo([row(0)]),0);
assert.equal(checkApo([row(15.25)]),15.25);
assert.equal(checkApo([row(15.25,'2026-12-01')]),null);
assert.equal(checkApo([row(15.25),row(15.26)]),null,'Conflicting reviewed values must not be silently selected');
console.log('Store APO requires a matching, non-conflicting verified value');
const storeCode=admin.slice(admin.indexOf('function currentStoreRows('),admin.indexOf('function renderHome('));
const storeDay=()=> '2026-12-09';
const reports=[{id:'official',status:'published',report_end:'2026-12-06'}];
const collectiveStoreTotals=[{report_id:'official',employee_count:3,totals:{VGA:31}}];
const kpis=[{report_id:'official',actuals:{VGA:11}}];
const ctx={storeDay,reports,collectiveStoreTotals,kpis,testReportMeta:{end:'2026-12-07'},compactHistory:[],profiles:[],testKpis:{test:{report_end:'2026-12-07'}}};
const official=vm.runInNewContext(storeCode+'\ncurrentStoreRows()',ctx);
assert.equal(official.effectiveDate,'2026-12-06');
assert.equal(official.aggregate.totals.VGA,31);
assert.equal(official.testing.length,0,'Local test totals must not replace or double-count the approved whole-store report');
console.log('Store Overview selects the full published store report over local test rows');
