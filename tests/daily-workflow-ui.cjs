const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const dir=path.resolve(__dirname,'..'),base='http://localhost:8581';
const day='2026-12-04';
const fixtureRows=[
 [['Market','Employee','ATTUid','Location'],['Market','Sample Owner','ZZ111A','#306 Cherrydale Point Store'],['Market','Canonical Rep','ZZ333C','#306 Cherrydale Point Store']],
 [['Employee GP','PSTPD Acts','FN PSTPD Acts','PSTPD \\ 50%PPD','PSTPD Voice Acts','CRU Acts'],['$1,050.21','19','1','0','18','0'],['$500.00','5','0','0','5','0']],
 [['CRU Voice Acts','Ups','PSTPD Opps','Prepaid Acts','Wearables','Tablets','WHP','MiFi'],['0','11','31','0','0','0','0','0'],['0','3','9','0','0','0','0','0']],
 [['Strategics','Internet Air','Prem TV','HSI','Entertainment','Hometech','Accy GP','APO'],['0','1','0','2','0','3','0','$19.57'],['0','0','0','1','0','0','0','$10.00']],
 [['Event Sales'],['0'],['2']]
];
const pdfPages=fixtureRows.map((p,i)=>[...(i?[]:[{str:'Sales Performance Report: 12/1/2026 - 12/4/2026',transform:[1,0,0,1,0,110]}]),...p.flatMap((r,j)=>r.map((str,k)=>({str,transform:[1,0,0,1,k*55,90-15*j]})))]);
const appClient=`
 window.supabase={createClient:()=>({
  auth:{async getUser(){return {data:{user:{id:location.pathname.includes('employee')?'rep':'admin'}}}},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
  rpc(f,args){return ask({f,args})},
  from(t){let filters={},sort=[],maxRows,single=false;return {select(){return this},eq(k,v){filters[k]=v;return this},in(k,v){filters[k]=v;return this},
   gte(){return this},lte(){return this},lt(){return this},order(k){sort.push(k);return this},limit(n){maxRows=n;return this},range(){return this},
   single(){single=true;return this},maybeSingle(){single=true;return this},
   then(y,n){return ask({t,filters,sort,maxRows,single}).then(y,n)}}}
 })};
 function ask(data){return fetch('/mock',{method:'POST',body:JSON.stringify({...data,rep:location.pathname.includes('employee')})}).then(x=>x.json());}
`;
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
 for(const width of [320,1440]){
  const page=await browser.newPage({viewport:{width,height:900},timezoneId:'Asia/Tokyo'});
  page.setDefaultTimeout(10000);
 await page.addInitScript(()=>{
  const d=Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype,'format');
  Object.defineProperty(Intl.DateTimeFormat.prototype,'format',{...d,get(){
    const opts=this.resolvedOptions();
    return opts.locale==='en-CA'?d.get.call(new Intl.DateTimeFormat('en-US',opts)):d.get.call(this);
  }});
  const original=Date.prototype.toLocaleDateString;
  Date.prototype.toLocaleDateString=function(locale,options){return original.call(this,locale==='en-CA'?'en-US':locale,options);};
 });
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await page.clock.setFixedTime(new Date(day+'T18:00:00Z'));
  let alias=null,canonicalName='Canonical Rep',uid='ZZ222B',posted=false,linked=false,shift=false,reviewScenario=null,includeAppointment=true,appointmentFailure=false,missedShift=null,rpcCalls=[];
  await page.route('**/*',route=>{
   const u=new URL(route.request().url()),p=u.pathname,send=(body,contentType)=>route.fulfill({body,contentType});
   if(u.origin===base&&(p==='/test-admin'||p==='/test-employee'))return send('<meta name="viewport" content="width=device-width"><body style="margin:0"><iframe style="width:100%;height:98vh;border:0" src="/'+(p==='/test-admin'?'admin':'employee')+'.html"></iframe></body>','text/html');
   if(u.hostname==='cdn.jsdelivr.net'&&p.includes('supabase'))return send(appClient,'application/javascript');
   if(u.hostname==='cdnjs.cloudflare.com'&&p.endsWith('/pdf.min.js'))return send(`const fixture=${JSON.stringify(pdfPages)};window.pdfjsLib={GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve({numPages:fixture.length,destroy:async()=>{},getPage:async i=>({cleanup(){},getTextContent:async()=>({items:fixture[i-1]})})})})};`,'application/javascript');
   if(u.origin===base&&p==='/mock'){
    const {f,t,args,single,filters,sort,maxRows,rep}=JSON.parse(route.request().postData());
    const owner={user_id:'admin',full_name:'Sample Owner',display_name:null,att_uid:'ZZ111A',active:true,role:'admin'};
    const employee={user_id:'rep',full_name:canonicalName,display_name:alias,att_uid:uid,active:true,role:'employee'};
    let data=single?null:[];
    if(t==='audit_events'){
     assert.equal(rep,false);
     assert.equal(filters.action,'invite_account');
     assert.ok(filters.target_id.includes('rep'));
     data=[{target_id:'rep'}];
    }
    if(t==='kpi_reports'&&!rep&&posted)data=[{id:'report',report_end:day,report_start:'2026-12-01',status:'published',created_at:day+'T18:00:00Z'}];
    if(t==='employee_kpis'&&!rep&&linked)data=[{report_id:'report',employee_id:'rep',actuals:{VGA:5},gp:500}];
    if(t==='team_profiles')data=single?(filters.user_id==='rep'?employee:owner):[owner,employee];
    if(t==='kpi_reports'&&!rep)data=[{id:'previous',status:'published',report_start:'2026-11-01',report_end:'2026-11-13',created_at:'2026-11-14T14:00:00Z'},...(posted?[{id:'report',status:'published',report_start:'2026-12-01',report_end:day,created_at:day+'T18:00:00Z'}]:[])];
    if(t==='report_imports'&&!rep&&reviewScenario==='older'){
     const pending={id:'pending-ranker',status:'pending',report_type:'rsc_ranker',original_filename:'Older pending workbook.xlsx',created_at:'2026-11-30T12:00:00Z'};
     const done=Array.from({length:30},(_,i)=>({id:'closed-'+i,status:'approved',report_type:'rsc_ranker',original_filename:'Completed '+i+'.xlsx',created_at:day+'T12:00:00Z'}));
     if(Array.isArray(filters.status))data=[...done,pending].filter(r=>filters.status.includes(r.status)).slice(0,maxRows);
     else if(filters.report_type==='rsc_ranker'&&!filters.status)data=done.slice(0,maxRows);
    }
    if(t==='shift_submissions'&&!rep&&reviewScenario==='individual'&&filters.status==='pending')data=[{id:'submission',employee_id:'rep',report_end:day,shift_number:1,actuals:{VGA:1}}];
    if(t==='shift_logs')data=rep?(single?(shift?{shift_date:day}:null):[{shift_date:'2026-12-01'},...(shift?[{shift_date:day}]:[])]):[{shift_date:'2026-12-01',state:'active',employee_id:'rep'}];
    if(t==='employee_kpis'&&rep){
     const actuals={VGA:0,UP:0,CRU:0,FN:0,INT:0,OPPS:0,EVENTS:0};
     const sales=[
      {actuals,gp:200,apo:0,htp:1,published_at:day+'T17:00:00Z',kpi_reports:{report_end:day,status:'published',created_at:day+'T14:00:00Z'}},
      {actuals,gp:100,apo:0,htp:0,published_at:day+'T16:00:00Z',kpi_reports:{report_end:'2026-12-03',status:'published',created_at:day+'T16:00:00Z'}},
      {actuals,gp:100,apo:0,htp:0,published_at:day+'T13:00:00Z',kpi_reports:{report_end:'2026-12-01',status:'published',created_at:day+'T13:00:00Z'}}
     ];
     const by=(key)=>key==='kpi_reports(created_at)'?row=>row.kpi_reports.created_at:
      key==='kpi_reports(report_end)'?row=>row.kpi_reports.report_end:row=>row.published_at;
     const value=by(sort[0]);
     data=sales.sort((a,b)=>value(b).localeCompare(value(a))).slice(0,maxRows);
    }
    if(f){
     rpcCalls.push(f);
     if(f==='management_today_appointments'){
      if(appointmentFailure)return send(JSON.stringify({data:null,error:{message:'fixture offline'}}),'application/json');
      data=includeAppointment?[{time:'3:30 PM',customer_name:'Synthetic Customer',rep:'Friendly Rep'}]:[];
     }
     if(f==='management_ranker_tier_notice')data={configured_tier:3,different_tiers:[2],period_end:day};
     if(f==='management_workflow_status')data={sales_id:posted?'report':null,sales_through:posted?day:null,sales_updated_at:posted?day+'T18:00:00Z':null,unmatched_uids:posted&&!linked?['ZZ333C']:[],sales_matching_available:true,commission_through:'2026-12-03',commission_updated_at:day+'T17:00:00Z',pending_reports:reviewScenario?1:0,pending_rules:0};
     if(f==='publish_sales_with_refresh'){assert.equal(args.p_rows[1].uid,'ZZ333C');assert.ok(!('reportName' in args.p_rows[1]));posted=true;data={report_id:'report',matched:1,rows:2};}
     if(f==='correct_uid_and_link_sales'){assert.equal(args.p_employee_id,'rep');assert.equal(args.p_expected_uid,'ZZ222B');assert.equal(args.p_report_uid,'ZZ333C');uid='ZZ333C';linked=true;data={status:'linked',report_end:day};}
     if(f==='set_team_report_name'){assert.equal(args.p_employee_id,'rep');assert.equal(args.p_expected_name,canonicalName);canonicalName=args.p_full_name;data={full_name:canonicalName};}
     if(f==='set_team_display_name'){assert.equal(args.p_employee_id,'rep');alias=args.p_display_name;data={display_name:alias};}
     if(f==='log_my_shift'){shift=true;data={shift_date:day,can_undo:false,undo_deadline:day+'T18:00:30Z'};}
     if(f==='admin_add_missed_shift'){assert.equal(rep,false);assert.equal(args.p_employee,'rep');assert.equal(args.p_date,'2026-12-02');data={status:missedShift?'already_logged':'added'};missedShift=args.p_date;}

    }
    return send(JSON.stringify({data,error:null}),'application/json');
   }
   const file=path.resolve(dir,'.'+p);
   if(u.origin===base&&file.startsWith(dir+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())
    return send(fs.readFileSync(file),p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/javascript');
   return route.fulfill({status:404,body:''});
  });
  await page.goto(base+'/test-admin');
  const frame=page.frameLocator('iframe');
  const today=frame.locator('#managementToday');
  assert.equal(await today.evaluate(e=>e.open),false,'Today starts collapsed');
  assert.equal(rpcCalls.includes('management_today_appointments'),false,'Do not fetch customer info while collapsed');
  await today.locator('summary').click();

  await today.getByText(/Commission/).waitFor().catch(async e=>{console.error((await frame.locator('body').innerText()).slice(0,1050));throw e;});
  await today.getByText('Through Dec 3, 2026').waitFor();
  const appointments=today.locator('#managementTodayAppointments');
  await appointments.getByText('3:30 PM ET · Synthetic Customer · Friendly Rep',{exact:true}).waitFor();
  const appointmentStatus=today.locator('#managementTodayAppointmentStatus');
  appointmentFailure=true;
  await today.evaluate(()=>refreshTodayAppointments());
  await appointmentStatus.getByText('Couldn’t check today’s appointments. Retrying automatically.',{exact:true}).waitFor();
  assert.equal(await appointmentStatus.getAttribute('role'),'status');
  assert.equal(await appointments.isVisible(),false);
  assert.equal(await appointments.locator('li').count(),0);
  appointmentFailure=false;
  await today.evaluate(()=>refreshTodayAppointments());
  await appointments.getByText('3:30 PM ET · Synthetic Customer · Friendly Rep',{exact:true}).waitFor();
  assert.equal(await appointmentStatus.textContent(),'');

  const todayToggle=today.locator('summary');
  assert.equal(await today.evaluate(e=>e.open),true);
  await todayToggle.click();
  assert.equal(await today.evaluate(e=>e.open),false);
  await today.getByText('Through Dec 3, 2026').waitFor({state:'hidden'});
  await today.evaluate(()=>refreshWorkflow());
  assert.equal(await today.evaluate(e=>e.open),false,'background refresh must keep Today collapsed');
  assert.equal(await appointments.getByText('Synthetic Customer',{exact:false}).count(),0);
  includeAppointment=false;
  await todayToggle.press('Enter');
  await today.evaluate(()=>refreshTodayAppointments());
  await appointments.waitFor({state:'hidden'});
  assert.equal(await today.evaluate(e=>e.open),true);
  assert.equal(await appointmentStatus.textContent(),'');
  await today.getByText('Through Dec 3, 2026').waitFor();

  await frame.locator('[data-home="reports"]').getByText('No Sales report this month',{exact:true}).waitFor();
  await frame.locator('[data-home="overview"]').click();
  await frame.locator('#storeMetrics').getByText('VGA',{exact:true}).waitFor();
  for(const label of ['CRU','OPPS','Event Sales'])await frame.locator('#storeMetrics').getByText(label,{exact:true}).waitFor();
  const historicalLabels=await frame.locator('#historyMetric option').allTextContents();
  for(const label of ['VGA','CRU','OPPS','Event Sales'])assert.ok(historicalLabels.includes(label));

  await frame.locator('#storeBreakdown').getByText('No Sales report this month. In Reports, choose a Sales Performance PDF and tap Upload selected reports.',{exact:true}).waitFor();
  await frame.locator('#homeButton').click();
  assert.equal(await today.getByRole('button',{name:'Open Reports'}).count(),0);
  assert.equal(await frame.getByRole('button',{name:/Payout Center/}).count(),0);
  await frame.locator('[data-home="reports"]').click();
  await frame.locator('#reportWorkflowSummary').getByText(/posted Ranker.*Tier 2.*configured Tier 3/).waitFor();
  const payoutHistory=frame.locator('#reportPayoutHistory');
  assert.equal(await payoutHistory.evaluate(e=>e.open),false);
  await payoutHistory.locator(':scope > summary').click();
  await payoutHistory.getByRole('heading',{name:'Payout history'}).waitFor();
  await payoutHistory.locator(':scope > summary').click();
  const opus=frame.getByRole('link',{name:'OpusX',exact:true});
  await opus.waitFor();
  assert.equal(await opus.getAttribute('href'),'https://apps.cellularworld.net/');
  assert.equal(await opus.getAttribute('target'),'_blank');
  await frame.locator('#reportSources summary').click();
  await frame.getByText('Open Outlook and find the daily RSC Ranker email.',{exact:true}).waitFor();

  await frame.locator('#salesImport').setInputFiles({name:'sample-sales.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-fixture')});
  await frame.locator('#stageDailyReports').click();
  const receipt=frame.locator('#receipt-sales');
  await receipt.getByText('Sales posted through '+day,{exact:true}).waitFor().catch(async e=>{console.error(await frame.locator('#kpiPublishStatus').innerText());throw e;});
  assert.match(await receipt.textContent(),/2 rows count toward store totals · 1 rep matched · 1 row needs an account match/);
  await receipt.getByRole('button',{name:'Check rep matches'}).click();
  await frame.locator('#salesMatchList').getByRole('button',{name:'Canonical Rep · ZZ333C'}).click();
  const dialog=frame.locator('#salesMatchDialog');
  assert.equal(await dialog.locator('select').inputValue(),'rep');
  assert.equal(await dialog.getByRole('button',{name:'Correct UID and refresh'}).isEnabled(),false);
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button',{name:'Correct UID and refresh'}).click();
  await frame.locator('#salesMatchStatus').getByText(/No PDF upload needed/).waitFor();
  const checklist=frame.locator('#onboardingChecklist');
  await checklist.locator('summary').click();
  await checklist.getByText('Invite sent · Account active · Sales matched through '+day,{exact:true}).waitFor();
  await checklist.getByText('No invite recorded · Account active · Not matched to Sales through '+day,{exact:true}).waitFor();
  const checklistBounds=await checklist.boundingBox();
  assert.ok(checklistBounds.x+checklistBounds.width<=width+1);

  assert.equal(rpcCalls.filter(x=>x==='publish_sales_with_refresh').length,1);
  const name=frame.locator('#inviteForm').getByRole('textbox',{name:'Full name',exact:true});
  await name.waitFor();
  assert.equal(await name.getAttribute('aria-describedby'),'inviteReportNameHelp');
  const hint=frame.locator('#inviteReportNameHelp');
  await hint.getByText('Use the name shown under Employee Totals in Commission Detail. For a preferred display name, use Goes by after inviting.',{exact:true}).waitFor();
  const hintBox=await hint.boundingBox();
  assert.ok(hintBox.width>0&&hintBox.x+hintBox.width<=width+1);
  const edit=frame.locator('[data-alias-id="rep"]');
  await edit.getByRole('checkbox',{name:'Goes by'}).check();
  await edit.getByRole('textbox',{name:'Display name'}).fill('Friendly Rep');
  await edit.getByRole('button',{name:'Save display name'}).click();
  await edit.getByText('Saved. Report matching is unchanged.').waitFor();
  await frame.getByText('Report name: Canonical Rep',{exact:true}).waitFor();
  const rename=frame.locator('[data-edit-report-name="rep"]');
  await rename.click();
  const naming=frame.getByRole('dialog',{name:'Edit name'});
  assert.equal(await naming.getByRole('textbox',{name:'Name on reports'}).inputValue(),'Canonical Rep');
  await naming.getByRole('textbox',{name:'Name on reports'}).fill('Discarded name');
  await naming.getByRole('button',{name:'Cancel'}).click();
  assert.equal(rpcCalls.includes('set_team_report_name'),false);
  await rename.click();
  await naming.getByRole('textbox',{name:'Name on reports'}).fill('Corrected Report Name');
  await naming.getByRole('button',{name:'Save name'}).click();
  await naming.waitFor({state:'hidden'});
  await frame.getByText('Report name: Corrected Report Name',{exact:true}).waitFor();
  assert.equal(alias,'Friendly Rep');
  assert.equal(rpcCalls.filter(x=>x==='set_team_report_name').length,1);
  if(process.env.ELEVATE_TEST_REPORT_NAME_ONLY){ assert.deepEqual(errors,[]); await page.close(); continue; }

  await frame.locator('body').evaluate(()=>openEmployee('rep'));
  assert.equal(await frame.locator('#fixDate').inputValue(),day);
  await frame.locator('#detailOfficial').getByText(/Official AGT \/ ADT Results · 1 shifts/).waitFor();
  await frame.locator('#homeButton').click();
  await frame.locator('[data-home="accounts"]').click();
  await frame.locator('[data-manual-shift="rep"]').click();
  const missed=frame.getByRole('dialog',{name:'Add missed shift'});
  await missed.getByText('Friendly Rep',{exact:true}).waitFor();
  assert.equal(await missed.getByLabel('Shift date').inputValue(),day);
  assert.equal(await missed.getByLabel('Shift date').getAttribute('max'),day);
  await missed.getByLabel('Shift date').fill('2026-12-02');
  await missed.getByRole('button',{name:'Add shift',exact:true}).click();
  await missed.getByText('Shift added for 2026-12-02.',{exact:true}).waitFor();
  await missed.getByRole('button',{name:'Add shift',exact:true}).click();
  await missed.getByText('A shift is already logged for that date. Nothing changed.',{exact:true}).waitFor();
  await missed.getByRole('button',{name:'Cancel'}).click();

  const bounds=await edit.boundingBox();
  assert.ok(bounds.x+bounds.width<=width+1);
  await frame.locator('#homeButton').click();
  await frame.locator('[data-home="reports"]').getByText('Sales through '+day,{exact:true}).waitFor();
  await frame.locator('[data-home="overview"]').click();
  await frame.locator('#storeBreakdown').getByText(/Data through 2026-12-04/).waitFor();
  await page.goto(base+'/test-employee');
  const employee=frame.locator('#employeeToday');
  await frame.getByText('Friendly Rep',{exact:true}).waitFor();
  await employee.getByText('Not logged yet',{exact:true}).waitFor();
  await employee.getByText('Last upload',{exact:true}).waitFor();
  await employee.getByText(/Dec 4.*11:00 AM ET/).waitFor();
  await frame.locator('#employeeWaiting').getByText('Approved report synced · '+day+' · 1 logged shift.').waitFor();
  assert.equal(await employee.getByRole('button',{name:'Log shift'}).count(),0);
  assert.equal(await employee.getByRole('link').count(),0);
  assert.doesNotMatch(await employee.textContent(),/Next focus|See all priorities/);
  await employee.getByRole('button',{name:'Go to ADT'}).click();
  assert.equal(await frame.locator('#employeePriorityHeading').evaluate(e=>e.ownerDocument.activeElement===e),true);
  await frame.locator('#menuButton').click();
  await frame.locator('#employeeLogShift').click();
  await frame.locator('#logShiftDialog').waitFor();
  assert.equal(rpcCalls.includes('log_my_shift'),false,'opening the menu prompt never logs');
  await frame.locator('#logShiftDialog').getByRole('button',{name:'Log shift',exact:true}).click();
  await employee.getByText('Shift logged',{exact:true}).waitFor();
  assert.equal(rpcCalls.filter(x=>x==='log_my_shift').length,1);
  await frame.locator('#employeeShiftHistory > summary').click();
  const history=frame.locator('#employeeHistoryNotice');
  await history.getByText(/2026-12-04 · Shift 2 · VGA: \+0.*GP difference: \$100/).waitFor();
  await history.getByText('2026-12-03 · MTD snapshot · No shift logged for this date',{exact:true}).waitFor();
  await history.getByText('2026-12-04 · Official ADT history · 2 logged shifts',{exact:true}).waitFor();

  const repBox=await employee.boundingBox();
  assert.ok(repBox.x+repBox.width<=width+1);
  assert.ok(repBox.height<=88,'Today is one compact strip');
  for(const scenario of ['older','individual']){
   reviewScenario=scenario;
   await page.goto(base+'/test-admin');
   const review=frame.locator('#reportReviewHeading');
   assert.equal(await frame.locator('#managementToday').evaluate(e=>e.open),false);
   await frame.locator('#managementToday summary').click();

   await frame.locator('#managementToday').getByRole('button',{name:'Review reports'}).click();
   assert.equal(await review.evaluate(node=>node.ownerDocument.activeElement===node),true);
   const rows=frame.locator('#pendingReportList');
   const history=frame.locator('#dailyImportHistory');
   assert.equal(await history.evaluate(node=>node.closest('details').open),false);
   const cards=frame.locator('#reportWorkflowSummary');
   await cards.getByRole('heading',{name:'Sales',exact:true}).waitFor();
   await cards.getByText('Through Dec 4, 2026',{exact:true}).waitFor();
   assert.equal(await cards.getByRole('heading').count(),3);
   if(scenario==='older'){
    await rows.getByText('Older pending workbook.xlsx',{exact:true}).waitFor();
    assert.equal(await rows.getByRole('group').count(),1);
    assert.doesNotMatch(await history.textContent(),/Older pending workbook/);
    assert.match(await history.textContent(),/Completed 29/);
   }else{
    await frame.locator('#shiftSubmissions').getByRole('button',{name:'Approve employee snapshot'}).waitFor();
    await frame.locator('#reportReviewStatus').getByText('Open an item below to review it.').waitFor();
    assert.equal(await rows.getByRole('group').count(),0);
   }
  }
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('Actual Management and Employee pages: upload receipt, report match, cosmetic alias, and rep summary passed at 320px and 1440px.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
