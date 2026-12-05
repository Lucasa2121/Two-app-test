const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const root=path.resolve(__dirname,'..'),base='http://localhost:8597';
const sdk=owner=>`
const owner=${JSON.stringify(owner)};
function ask(body){return fetch('/fixture',{method:'POST',body:JSON.stringify(body)}).then(r=>r.json())}
window.supabase={createClient:()=>({
 auth:{getUser:async()=>({data:{user:{id:owner}}}),onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
 rpc:(f,args)=>ask({f,args}),
 from(t){let one=false;return {select(){return this},eq(){return this},in(){return this},gte(){return this},lte(){return this},lt(){return this},
 order(){return this},limit(){return this},range(){return this},single(){one=true;return this},maybeSingle(){one=true;return this},
 then(y,n){return ask({t,one}).then(y,n)}}}
})};`;
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
 const records=new Map(),errors=[],events=[],attemptIds=[];
 let nextCreateOutcome='ok';
 const make=async(owner,width)=>{
  const page=await browser.newPage({viewport:{width,height:850},timezoneId:'Asia/Tokyo'});
  page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:new Date('2026-12-05T15:00:00Z')});
  await page.route('**/*',route=>{
   const url=new URL(route.request().url()),p=url.pathname;
   const send=(body,contentType)=>route.fulfill({body,contentType});
   if(url.hostname==='cdn.jsdelivr.net'&&p.includes('supabase'))return send(sdk(owner),'application/javascript');
   if(url.origin===base&&p==='/fixture'){
    const {f,t,args,one}=JSON.parse(route.request().postData());
    let data=one?null:[],error=null;
    if(t==='team_profiles')data={user_id:owner,active:true,role:owner==='admin'?'admin':'employee',full_name:owner==='rep'?'Sample Rep':'Sample '+owner};
    if(f==='get_my_ranker_rates')data=null;
    if(f==='store_appointment_action'){
     const {p_action:a,p_id:id,p_name:name,p_phone:phone,p_day:day,p_time:time,p_version:version}=args;
     events.push([owner,a]);
     if(a==='list')data=[...records.values()].map(r=>({...r,can_manage:r.owner===owner||owner==='admin'}));
     else if(a==='create'){
      attemptIds.push(id);
      const outcome=nextCreateOutcome;nextCreateOutcome='ok';
      if(!['validation','lost-before-save'].includes(outcome)){
       records.set(id,{id,owner,customer_name:name,phone:phone.replace(/[^0-9]/g,''),day,time,past_due:false,rep:'Sample Rep',version:1});data={status:'saved',id};
      }
      if(outcome==='validation'){error={code:'22023',message:'Enter a valid phone number'};data=null;}
      if(outcome.startsWith('lost'))return route.abort('failed');
     }else{
      const r=records.get(id);assert.equal(version,r.version);
      if(a==='reschedule'){r.day=day;r.time=time;r.version++;data={status:'saved'};}
      else {records.delete(id);data={status:a==='close'?'closed':'deleted'};}
     }
    }
    return send(JSON.stringify({data,error}),'application/json');
   }
   if(url.origin===base&&p==='/')return send('<meta name="viewport" content="width=device-width"><body style="margin:0"><iframe style="width:100%;height:98vh;border:0" src="/employee.html"></iframe></body>','text/html');
   const file=path.resolve(root,'.'+p);
   if(url.origin===base&&file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){
    return send(fs.readFileSync(file),file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':file.endsWith('.js')?'application/javascript':'application/octet-stream');
   }
   return route.fulfill({status:404,body:''});
  });
  await page.goto(base);
  const frame=page.frameLocator('iframe'),panel=frame.locator('#employeeAppointments');
  await panel.waitFor();
  assert.equal(await panel.evaluate(x=>x.open),false);
  assert.equal(await panel.evaluate(x=>x.parentElement.lastElementChild===x),true);
  await panel.locator('summary').first().click();
  return {page,frame,panel};
 };
 const first=await make('rep',320),peer=await make('peer',390),manager=await make('admin',1440);
 const openRecord=async view=>{
  const row=view.panel.locator('.appointment-row').filter({hasText:'Sample Customer'});
  await row.locator('summary').waitFor();
  if(!await row.evaluate(x=>x.open))await row.locator('summary').click();
  await row.getByText('Phone: (202) 555-0108',{exact:true}).waitFor();
  return row;
 };
 async function beginCreate(){
  await first.panel.getByRole('button',{name:'New appointment'}).click();
  const editor=first.frame.getByRole('dialog',{name:'New appointment'});
  await editor.getByLabel('Customer name').fill('Sample Customer');
  await editor.getByLabel('Phone number').fill('(202) 555-0108');
  await editor.getByLabel('Date',{exact:true}).fill('2026-12-06');
  await editor.getByLabel('Time (Eastern)').fill('13:15');
  assert.ok(await editor.evaluate(e=>e.scrollWidth<=e.clientWidth));
  return editor;
 }
 async function create(){
  const editor=await beginCreate();
  await editor.getByRole('button',{name:'Save appointment'}).click();
  await editor.waitFor({state:'hidden'});
 }
 await create();
 const ownRow=await openRecord(first);
 await ownRow.getByText(/1:15 PM ET · Sample Rep/).waitFor();
 // The second session picks up the saved row after the normal background check.
 await peer.page.clock.runFor(16000);
 const peerRow=await openRecord(peer);
 assert.equal(await peerRow.getByRole('button').count(),0);
 await manager.panel.getByRole('button',{name:'Refresh appointments'}).click();
 const adminRow=await openRecord(manager);
 await adminRow.getByRole('button',{name:'Edit date or time'}).click();
 const edit=manager.frame.getByRole('dialog',{name:'Edit appointment time'});
 assert.equal(await edit.getByLabel('Phone number').isVisible(),false);
 await edit.getByLabel('Time (Eastern)').fill('16:45');
 await edit.getByRole('button',{name:'Save appointment'}).click();
 await adminRow.getByText(/4:45 PM ET/).waitFor();
 await first.panel.getByRole('button',{name:'Refresh appointments'}).click();
 await ownRow.getByText(/4:45 PM ET/).waitFor();
 await ownRow.getByRole('button',{name:'Delete',exact:true}).click();
 const remove=first.frame.getByRole('dialog',{name:'Delete appointment?'});
 await remove.getByRole('button',{name:'Cancel'}).click();
 assert.equal(events.some(([,a])=>a==='delete'),false);
 await ownRow.getByRole('button',{name:'Close out',exact:true}).click();
 await first.frame.getByRole('dialog',{name:'Close out appointment?'}).getByRole('button',{name:'Close out'}).click();
 await first.panel.getByText('No upcoming appointments.').waitFor();
 await create();
 const next=await openRecord(first);
 await next.getByRole('button',{name:'Delete',exact:true}).click();
 await remove.getByRole('button',{name:'Delete appointment'}).click();
 await first.panel.getByText('No upcoming appointments.').waitFor();
 await peer.panel.getByRole('button',{name:'Refresh appointments'}).click();
 await peer.panel.getByText('No upcoming appointments.').waitFor();
 assert.equal(await peer.panel.getByText('Sample Customer').count(),0);
 for(const outcome of ['lost-after-save','lost-before-save']){
  const editor=await beginCreate();nextCreateOutcome=outcome;
  await editor.getByRole('button',{name:'Save appointment'}).click();
  const retry=editor.getByRole('button',{name:'Retry save'});
  await retry.waitFor();
  assert.equal(await editor.getByLabel('Customer name').evaluate(e=>e.readOnly),true);
  assert.equal(records.size,outcome==='lost-after-save'?1:0);
  await retry.click();
  await editor.waitFor({state:'hidden'});assert.equal(records.size,1);
  assert.equal(attemptIds.at(-1),attemptIds.at(-2));
  records.clear();
  await first.panel.getByRole('button',{name:'Refresh appointments'}).click();
  await first.panel.getByText('No upcoming appointments.').waitFor();
 }
 const invalid=await beginCreate();nextCreateOutcome='validation';
 await invalid.getByRole('button',{name:'Save appointment'}).click();
 await invalid.getByText('Enter a valid phone number').waitFor();
 assert.equal(await invalid.getByLabel('Customer name').evaluate(e=>e.readOnly),false);
 await invalid.getByRole('button',{name:'Cancel',exact:true}).click();
 await invalid.waitFor({state:'hidden'});
 const abandoned=await beginCreate();nextCreateOutcome='lost-after-save';
 await abandoned.getByRole('button',{name:'Save appointment'}).click();
 await abandoned.getByRole('button',{name:'Close and check list'}).click();
 await abandoned.waitFor({state:'hidden'});
 await first.panel.getByText(/Check the shared list before entering it again/).waitFor();
 await openRecord(first);
 assert.equal(records.size,1);
 await create();assert.equal(records.size,2,'a deliberate new booking is not merged');
 await first.page.clock.setFixedTime(new Date('2026-12-08T15:00:00Z'));
 await first.panel.evaluate(()=>renderFast());
 assert.equal(await first.panel.evaluate(x=>x.parentElement.lastElementChild===x),true,'Appointments stays last after Fast Start moves down');

 assert.deepEqual(errors,[]);
 console.log('Employee Appointments UI: rep and admin sharing, phone view, automatic sync, edit, close, and confirmed deletion at 320/390/1440 passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
