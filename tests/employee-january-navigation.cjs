const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const dir=path.resolve(__dirname,'..'),base='http://localhost:8580',day='2027-01-05';
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
  const page=await browser.newPage({viewport:{width:320,height:800},timezoneId:'Asia/Tokyo'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date(day+'T16:00:00Z'));
  await page.addInitScript(()=>{
   window.copyBehavior='fail';
   Object.defineProperty(navigator,'clipboard',{value:{
    async writeText(text){
     if(window.copyBehavior==='fail')throw Error('Clipboard denied');
     if(window.copyBehavior==='pending')return new Promise((_resolve,reject)=>window.rejectCopy=reject);
     window.copied=text;
    }
   }});
   Object.defineProperty(navigator,'share',{value:async payload=>{
    window.shared=payload.text;throw new DOMException('Canceled','AbortError');
   }});
  });
  let hasCurrentManual=false;
  await page.route('**/*',route=>{
   const u=new URL(route.request().url()),p=u.pathname,send=(body,contentType)=>route.fulfill({body,contentType});
   if(u.origin===base&&p==='/')return send('<meta name="viewport" content="width=device-width"><body style="margin:0"><iframe style="width:100%;height:800px;border:0" src="/employee.html"></iframe></body>','text/html');
   if(u.hostname==='cdn.jsdelivr.net'&&p.includes('supabase'))return send(`
    window.supabase={createClient:()=>({
     auth:{async getUser(){return {data:{user:{id:'rep'}}}},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
     rpc(f){return fetch('/mock',{method:'POST',body:JSON.stringify({f})}).then(x=>x.json())},
     from(t){let one=false;return {
      select(){return this},eq(){return this},gte(){return this},lte(){return this},lt(){return this},
      order(){return this},limit(){return this},single(){one=true;return this},maybeSingle(){one=true;return this},
      then(y,n){return fetch('/mock',{method:'POST',body:JSON.stringify({t,one})}).then(x=>x.json()).then(y,n)}
     }}
    })};
   `,'application/javascript');
   if(u.origin===base&&p==='/mock'){
    const {t,one,f}=JSON.parse(route.request().postData());
    let data=one?null:[];
    if(t==='team_profiles')data={user_id:'rep',full_name:'Sample Rep',active:true,role:'employee',att_uid:'ZZ0001'};
    if(t==='shift_logs')data=[{shift_date:day}];
    if(t==='employee_kpis')data=[{actuals:{VGA:1,OPPS:0,UP:2,INT:0,FN:1,CRU:0,EVENTS:2},
     gp:213,apo:0,htp:1,published_at:day+'T15:00:00Z',kpi_reports:{report_end:day,status:'published',created_at:day+'T14:00:00Z'}}];
    if(f==='get_my_automatic_bonus_estimate')data={status:'estimate',period_start:'2027-01-01',period_end:day,base:42.50,kicker:12,total:54.50};
    if(t==='estimate_publications')data=[...(hasCurrentManual?[{kind:'bonus',amount:82,period_start:'2027-01-01',period_end:day,approved_at:day+'T13:00:00Z'}]:[]),{kind:'bonus',amount:75,period_start:'2026-12-01',period_end:'2026-12-31',approved_at:day+'T12:00:00Z'}];
    return send(JSON.stringify({data,error:null}),'application/json');
   }
   const file=path.resolve(dir,'.'+p);
   if(u.origin===base&&file.startsWith(dir+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())
    return send(fs.readFileSync(file),p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/javascript');
   return route.fulfill({status:404,body:''});
  });
  await page.goto(base);
  const frame=page.frameLocator('iframe'),body=frame.locator('body'),
   dialog=frame.getByRole('dialog',{name:'Copy ADT manually'}),manual=frame.locator('#manualAdtText');
  await frame.getByText('Approved Sales through '+day+' · current month',{exact:true}).waitFor();
  await frame.locator('#employeeToday').getByText('Shift logged',{exact:true}).waitFor();
  assert.equal(await frame.locator('#employeeToday dt').count(),2);
  assert.equal(await frame.locator('#employeeToday button').count(),1);
  for(const width of [320,390,1366]){
   await page.setViewportSize({width,height:800});
   assert.equal(await frame.getByRole('button',{name:/Go to (Sales|Payouts)/}).count(),0);
   const fastNames=await frame.locator('#fastMetrics .fast-metric-top strong').allTextContents();
   assert.deepEqual(fastNames,['Voice Gross Adds','Internet','FirstNet','Corporate Responsibility User','Opportunities','Upgrades','Premium Out-of-Store Events']);
   assert.ok(await frame.locator('#fastMetrics .fast-metric-top strong').evaluateAll(els=>els.every(el=>el.scrollWidth<=el.clientWidth)));
   await frame.getByRole('button',{name:'Go to ADT'}).click();
   assert.equal(await body.evaluate(()=>document.activeElement.id),'employeePriorityHeading');
   assert.ok(await body.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await frame.locator('#employeeBonus').getByText('$54.50',{exact:true}).waitFor();
  await frame.locator('#employeeBonusCoverage').getByText(/Ranker through 2027-01-05.*base.*Elite 8.*eligibility not verified/).waitFor();
  const history=frame.locator('#publishedEstimateHistory');
  assert.equal(await history.evaluate(x=>x.open),false);
  await history.locator('summary').click();
  await history.getByText(/Bonus estimate.*2026-12-01 to 2026-12-31/).waitFor();
  assert.equal(await frame.locator('#employeeShiftHistory').evaluate(x=>x.open),false);
  const copy=frame.getByRole('button',{name:'Copy adjusted daily targets in priority order'});
  await copy.click();
  await dialog.waitFor();
  const lines=(await manual.inputValue()).split('\n');
  assert.equal(await frame.locator('#priorities').getByText('Corporate Responsibility User',{exact:true}).count(),1);
  const priorities=await frame.locator('#priorities .unified-title').evaluateAll(els=>els.map(el=>el.dataset.kpiKey));
  assert.equal(lines.length,7);
  assert.deepEqual(lines.map(line=>line.split(': ')[0]),priorities);
  assert.deepEqual(await manual.evaluate(el=>[el.selectionStart,el.selectionEnd,el.readOnly]),[0,lines.join('\n').length,true]);
  await frame.locator('#manualAdtSelect').click();
  await dialog.getByRole('button',{name:'Close'}).click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await manual.inputValue(),'');
  await frame.getByRole('button',{name:'Share adjusted daily targets in priority order'}).click();
  assert.equal(await body.evaluate(()=>window.shared),lines.join('\n'));
  assert.equal(await frame.locator('#toast').textContent(),'');
  await body.evaluate(()=>window.copyBehavior='ok');
  await copy.click();
  await frame.locator('#toast').getByText('ADT targets copied in priority order.').waitFor();
  assert.equal(await body.evaluate(()=>window.copied),lines.join('\n'));
  await body.evaluate(()=>window.copyBehavior='pending');
  await copy.click();
  await body.evaluate(()=>{
   document.getElementById('employeeSignOut').click();
   window.rejectCopy(Error('Clipboard denied'));
  });
  await dialog.waitFor({state:'hidden'});
  assert.equal(await manual.inputValue(),'');
  await body.evaluate(()=>window.copyBehavior='fail');
  await copy.click();
  await dialog.waitFor();
  await body.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await dialog.waitFor({state:'hidden'});
  assert.equal(await manual.inputValue(),'');
  hasCurrentManual=true;
  await page.goto(base);
  await frame.locator('#employeeBonus').getByText('$82.00',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Employee January: compact 3-part strip and accessible jumps at 320/390/1366px; coverage, private history, 7-line clipboard fallback, silent share cancel, cleanup passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
