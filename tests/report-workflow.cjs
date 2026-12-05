const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const admin = fs.readFileSync(path.join(__dirname, '../admin.html'), 'utf8');
const markup = admin.slice(0, admin.indexOf('const SUPABASE_URL'));
for (const id of ['rankerImport','commissionImport','salesImport','payoutLastReportDate']) {
  assert.ok(markup.indexOf('id="'+id+'"') > markup.indexOf('id="reports"'));
  assert.ok(markup.indexOf('id="'+id+'"') < markup.indexOf('id="accounts"'));
}
assert.match(markup, /id="stageDailyReports"[^>]*>Upload selected reports/);
assert.doesNotMatch(markup, /id="(?:testSalesReport|cloudHistory|undoSnapshot|testEmployeeForm|toggleBetaShifts)"/);
assert.doesNotMatch(markup, /id="publish"|id="reviewRows"|id="pdf"|id="kpiReportCard"/);
assert.equal((markup.match(/<header\b/g)||[]).length,1);
const reportsJs = fs.readFileSync(path.join(__dirname, '../reports.js'), 'utf8');
const source=admin.slice(admin.indexOf('function reportNumber('),admin.indexOf('/* November 2026 payout'));
const intake=admin.slice(admin.indexOf("$('stageDailyReports').onclick"),admin.indexOf('// Exact original app calculation'));
const period=reportsJs.slice(reportsJs.indexOf('function periodIn('),reportsJs.indexOf('function salesMetrics('));
const headers=[
 ['Market','Employee','ATTUid','Location'],
 ['Employee GP','PSTPD Acts','FN PSTPD Acts','PSTPD \\ 50%PPD','PSTPD Voice Acts','CRU Acts'],
 ['CRU Voice Acts','Ups','PSTPD Opps','Prepaid Acts','Wearables','Tablets','WHP','MiFi'],
 ['Strategics','Internet Air','Prem TV','HSI','Entertainment','Hometech','Accy GP','APO'],
 ['Event Sales']
];
function makePages(){
 const store='#306 Cherrydale Point Store';
 const values=[
  [['Market A','Example One','ZZ12345',store],['Market A','Example Two','ZZ55555',store]],
  [['$1,050.21','19','1','0','18','0'],['$500.00','5','0','0','5','0']],
  [['0','11','31','0','0','0','0','0'],['0','3','9','0','0','0','0','0']],
  [['0','1','0','2','0','3','0','$19.57'],['0','0','0','1','0','0','0','$10.00']],
  [['0'],['2']]
 ];
 return headers.map((h,i)=>[
  ...(i?[]:[{text:'Sales Performance Report: 12/1/2026 - 12/2/2026',x:0,y:110}]),
  ...[h,...values[i]].flatMap((r,j)=>r.map((text,k)=>({text,x:k*55,y:90-15*j})))
 ]);
}
function harness({duplicate=false,rowError=null,refreshError=false,active=['ZZ12345'],pages=makePages(),admin=true}={}){
 const calls=[],elements=new Map();
 const $=id=>{if(!elements.has(id))elements.set(id,{replaceChildren(){},replaceWith(){},append(){}});return elements.get(id)};
 for(const id of ['salesImport','rankerImport','commissionImport'])$(id).files=[];
 const box={$,reportAttemptFailures:{},renderReportOverview(){},workflowData:null,postCommissionUpload:async()=>{calls.push('commission-posted');return true},saveIntakeFiles:async(input)=>{for(const item of input)calls.push(item.type)},
  me:admin?{role:'admin',active:true}:null,
  textPages:async()=>{calls.push('parse');return pages},
  storeDay:()=> '2026-12-02',
  importNode:()=>({append(){}}),document:{querySelectorAll:()=>[]},
  load:async()=>{calls.push('load');if(refreshError)throw Error('refresh unavailable')},
  db:{
   from:table=>{assert.equal(table,'team_profiles');return {
    select(){return this},eq:async(key,value)=>{assert.equal(key,'active');assert.equal(value,true);return {data:active.map(att_uid=>({att_uid}))}}
   }},
   rpc:async(name,args)=>{calls.push({name,args});return {data:{matched:1,rows:2},error:duplicate?{code:'23505',message:'Duplicate report period'}:rowError||(!active.length?{message:'No active employee accounts'}:active.length>1?{message:'More than one account matches that AT&T UID'}:null)}}
  },
  render:()=>calls.push('render'),loadSalesHistory:async()=>{}
 };
 vm.runInNewContext(period+source+intake,box);
 const post=()=>{ $('salesImport').files=[{name:'report.pdf',size:1234}];return $('stageDailyReports').onclick(); };
 return {calls,$,post,extract:vm.runInNewContext('extractCollectiveReport',box)};
}
(async()=>{
 let t=harness();
 await Promise.all([t.post(),t.post()]);
 const rpcs=t.calls.filter(c=>typeof c==='object');
 assert.equal(rpcs.length,1);
 const [{name,args}]=rpcs;
 assert.equal(name,'publish_sales_with_refresh');
 assert.equal(args.p_rows.length,2);
 assert.equal(args.p_rows.reduce((sum,row)=>sum+row.actuals.VGA,0),23);
 assert.equal(args.p_rows[0].uid,'ZZ12345');
 assert.equal(args.p_rows[0].actuals.VGA,18);
 assert.equal(args.p_rows[0].actuals.INT,3);
 assert.equal(args.p_rows[0].apo,19.57);
 assert.equal(t.calls.at(-1),'load');
 assert.equal(t.$('kpiPublishStatus').textContent,'');
 assert.equal(t.$('reportReceipts').hidden,false);
 assert.equal(t.$('salesImport').disabled,false);
 assert.equal(t.$('salesImport').value,'');

 for(const [options,expected] of [
  [{duplicate:true},/already posted/],
  [{rowError:{message:'permission denied'}},/Not posted.*Publishing failed/],
  [{refreshError:true},/posted.*Refresh Management/],
  [{active:[]},/No active employee accounts/],
  [{active:['zz12345','ZZ12345']},/More than one account matches/],
  [{admin:false},/Sign in to Management/]
 ]){
  t=harness(options);
  await t.post();
  assert.match(t.$('kpiPublishStatus').textContent,expected);
  assert.equal(t.$('salesImport').disabled,false);
 }
 for(const [alter,expected] of [
  [p=>{p[0][0].text='Sales Performance Report: 12/1/2026 - 12/3/2026'},/no later than today/],
  [p=>{p[0][8].text='#999 Another Store'},/different store/],
  [p=>p[3].splice(16,1),/Missing or misaligned/],
  [p=>{p[2][1].text='PSTPD Opps';p[2][2].text='Ups'},/Unexpected column headings/],
  [p=>{p[4][2].y-=4},/do not line up/],
  [p=>{p[4][2].text='1,2'},/Missing or invalid/]
 ]){
  const pages=makePages();alter(pages);t=harness({pages});await t.post();
  assert.deepEqual(t.calls,['parse']);
  assert.match(t.$('kpiPublishStatus').textContent,expected);
 }
 t=harness();t.$('commissionImport').files=[{name:'commission.pdf'}];t.$('rankerImport').files=[{name:'ranker.xlsx'}];await t.post();
 assert.deepEqual(t.calls.filter(c=>typeof c==='string'),['parse','load','commission-posted','rsc_ranker']);
 assert.equal(t.calls.filter(c=>typeof c==='object').length,1);
 t=harness();t.$('commissionImport').files=[{name:'commission.pdf'}];await t.$('stageDailyReports').onclick();
 assert.deepEqual(t.calls,['commission-posted'],'Commission-only upload must not publish KPIs');
 if(process.env.ELEVATE_PRIVATE_TEST_PDF){
  const reader=require('pdfjs-dist/legacy/build/pdf.js');
  const doc=await reader.getDocument({data:new Uint8Array(fs.readFileSync(process.env.ELEVATE_PRIVATE_TEST_PDF))}).promise;
  const pages=[];
  for(let n=1;n<=doc.numPages;n++){
   const {items}=await (await doc.getPage(n)).getTextContent();
   pages.push(items.filter(i=>i.str.trim()).map(i=>({text:i.str.trim(),x:i.transform[4],y:i.transform[5]})));
  }
  await doc.destroy();
  const actual=t.extract(pages,'2026-12-02');
  assert.equal(actual.rows.length,3);
  assert.equal(actual.rows.reduce((sum,row)=>sum+row.VGA,0),31);
  console.log('Original PDF layout and three-row voice total passed');
 }
 console.log('Unified uploader posting, wrong-file blocking, and duplicate handling passed');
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
assert.equal(official.list.length,1);
ctx.reports.length=0;
const empty=vm.runInNewContext(storeCode+'\ncurrentStoreRows()',ctx);
assert.equal(empty.effectiveDate,undefined);
assert.equal(empty.list.length,0,'Leftover browser test rows must not populate an empty live store view');
assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../employee.html'),'utf8'),/rep_shift_tests/);
console.log('Store Overview selects the full published store report over local test rows');

const rankerIntake=admin.slice(admin.indexOf('async function saveIntakeFiles('),admin.indexOf("$('stageDailyReports').onclick"));
async function testRankerReceipt(scenario){
 const receipt=[],elements=new Map(),writes=[],rpc=[];
 const details={open:false};
 let reviewOpened=false;
 const $=id=>{
  if(!elements.has(id))elements.set(id,{value:'ranker.xlsx',closest:()=>details,scrollIntoView(){details.open=true;}});
  return elements.get(id);
 };
 const rows=[{uid:'ZZ12345',rates:{csat:0.9},bonus_actuals:{},bonus_home_store_confirmed:true}];
 const ctx={
  $,reportAttemptFailures:{},openReportsReview(){reviewOpened=true;},reportReceipt:(...args)=>receipt.push(args),
  db:{
   auth:{getUser:async()=>({data:{user:{id:'fixture-admin'}}})},
   storage:{from:()=>({upload:async(path,file,opts)=>{
    assert.match(path,/^fixture-admin\/intake\/fixture-digest\.xlsx$/);assert.equal(opts.upsert,false);
    return {error:scenario==='duplicate'?{message:'Object already exists'}:null};
   }})},
   rpc:async(name,args)=>{
    rpc.push({name,args});
    if(scenario==='conflict')return {error:{code:'22023',message:'Conflicting existing report period.'}};
    if(scenario==='transport')return {error:{code:'503',message:'Temporary service error.'}};
    return {data:{status:scenario==='duplicate'?'duplicate':'posted',period_end:'2026-12-02'}};
   },
   from:table=>{assert.equal(table,'report_imports');return {insert:async row=>{writes.push(row);return {error:null};}}}
  },
  storeDay:()=> '2026-12-03',
  documentDigest:async()=> 'fixture-digest',
  inspectRankerWorkbook:async()=>{if(scenario==='parse')throw Error('Missing or ambiguous worksheet.');return {ranker_rows:rows};},
  verifiedRankerIntake:metadata=>({rows:metadata.ranker_rows,start:'2026-12-01',end:'2026-12-02',diagnostics:scenario==='diagnostic'?['Invalid workbook dates.']:[]}),
  refreshDailyImports:async()=>{},refreshWorkflow:async()=>{}
 };
 await vm.runInNewContext(rankerIntake+"\nsaveIntakeFiles([{file:{name:'ranker.xlsx',size:1024},type:'rsc_ranker',exts:['xlsx'],id:'rankerImport'}])",ctx);
 if(scenario==='transport'){
  assert.equal(receipt.length,0);assert.equal(writes.length,0);
  assert.match($('dailyImportStatus').textContent,/Upload stopped: Temporary service error/);
  return;
 }
 assert.equal(receipt.length,1);
 const [type,title,detail,action,label]=receipt[0];
 assert.equal(type,'ranker');
 if(['parse','diagnostic','conflict'].includes(scenario)){
  assert.equal(writes.length,1);
  assert.equal(writes[0].status,'pending');
  assert.equal(writes[0].extracted_data.review_required,true);
  assert.equal(writes[0].extracted_data.ranker_post_conflict,true);
  assert.ok(writes[0].extracted_data.ranker_diagnostics.length);
  if(scenario==='parse')assert.equal(writes[0].extracted_data.extraction_error,'Missing or ambiguous worksheet.');
  assert.equal(rpc.length,Number(scenario==='conflict'));
  assert.equal(title,'Ranker held for review');
  assert.equal(label,'Review reports');action();assert.equal(reviewOpened,true);
 }else{
  assert.equal(writes.length,0);assert.equal(rpc.length,1);
  assert.equal(rpc[0].name,'post_verified_ranker');
  assert.equal(rpc[0].args.p_rows,rows);assert.equal(rpc[0].args.p_start,'2026-12-01');assert.equal(rpc[0].args.p_end,'2026-12-02');
  if(scenario==='duplicate'){
   assert.equal(title,'Ranker already received'); assert.match(detail,/No new copy was saved/);
   assert.equal(label,'Open report history');action();assert.equal(details.open,true);
  }else{
   assert.equal(title,'Ranker posted through 2026-12-02'); assert.match(detail,/No payroll was sent/);
   assert.equal(label,undefined);
  }
 }
}
Promise.all(['clean','duplicate','parse','diagnostic','conflict','transport'].map(testRankerReceipt))
 .then(()=>console.log('Ranker: verified auto-post, duplicate, held conflicts, diagnostics, and transient failure paths passed'))
 .catch(e=>{console.error(e);process.exitCode=1});
