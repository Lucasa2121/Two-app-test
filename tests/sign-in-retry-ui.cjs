const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const root=path.resolve(__dirname,'..'),base='http://localhost:8587',now='2026-12-05T19:00:00Z';
const user={id:'fixture-admin',last_sign_in_at:now};
const accessToken='fixture.'+Buffer.from(JSON.stringify({session_id:'fixture-session',amr:[{timestamp:Date.parse(now)/1000}]})).toString('base64url')+'.fixture';
const sdk=`
const user=${JSON.stringify(user)}, session={user,access_token:${JSON.stringify(accessToken)}};
function ask(body){return fetch('/fixture',{method:'POST',body:JSON.stringify(body)}).then(r=>r.json())}
window.supabase={createClient:()=>({
 auth:{getUser:()=>ask({auth:'user'}),getSession:async()=>({data:{session}}),
   onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}},signOut:args=>ask({auth:'out',args})},
 rpc:(f,args)=>ask({f,args}),
 from(t){let columns,filters={},one=false;return {select(v){columns=v;return this},
   eq(k,v){filters[k]=v;return this},in(){return this},gte(){return this},lte(){return this},lt(){return this},
   order(){return this},limit(){return this},range(){return this},single(){one=true;return this},maybeSingle(){one=true;return this},
   then(y,n){return ask({t,columns,filters,one}).then(y,n)}}}
})};`;
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Tokyo'});
 await page.addInitScript(()=>{
  const d=Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype,'format');
  Object.defineProperty(Intl.DateTimeFormat.prototype,'format',{...d,get(){
    const opts=this.resolvedOptions();
    return opts.locale==='en-CA'?d.get.call(new Intl.DateTimeFormat('en-US',opts)):d.get.call(this);
  }});
  const original=Date.prototype.toLocaleDateString;
  Date.prototype.toLocaleDateString=function(locale,options){return original.call(this,locale==='en-CA'?'en-US':locale,options);};
 });
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date(now)});
 let notifyFailure;const employeeFailureSeen=new Promise(resolve=>{notifyFailure=resolve});
 let launchError=true,employeeError=false,employeeFailures=0,signouts=0,shifts=0;
 await page.route('**/*',route=>{
  const url=new URL(route.request().url()),part=url.pathname;
  const send=(body,contentType)=>route.fulfill({body,contentType});
  if(url.hostname==='cdn.jsdelivr.net'&&part.includes('supabase'))return send(sdk,'application/javascript');
  if(url.origin===base&&part==='/fixture'){
   const {auth,f,t,columns,one}=JSON.parse(route.request().postData());
   if(auth==='user')return send(JSON.stringify(launchError?{data:{user:null},error:{status:503}}:{data:{user}}),'application/json');
   if(auth==='out')signouts++;
   if(f==='log_my_shift')shifts++;
   let data=one?null:[],error=null;
   const profile={user_id:user.id,active:true,role:'admin',full_name:'Fixture Owner',att_uid:'ZZ001'};
   if(t==='team_profiles'){
    if(employeeError&&columns?.includes('full_name,display_name,att_uid,role,active')){
     employeeFailures++;error={status:503};notifyFailure();
    }else data=one?profile:[profile];
   }
   return send(JSON.stringify({data,error}),'application/json');
  }
  const local=path.resolve(root,part==='/'?'index.html':'.'+part);
  if(url.origin===base&&local.startsWith(root+path.sep)&&fs.existsSync(local)&&fs.statSync(local).isFile()){
   return send(fs.readFileSync(local),local.endsWith('.html')?'text/html':local.endsWith('.css')?'text/css':local.endsWith('.js')?'application/javascript':'application/octet-stream');
  }
  return route.fulfill({status:404,body:''});
 });
 await page.goto(base);
 await page.locator('#retrySignIn').waitFor();
 assert.equal(await page.locator('#loginForm').isVisible(),false);
 launchError=false;
 await page.locator('#retrySignIn').click();
 await page.locator('#dashboard').waitFor();
 assert.match(await page.locator('#dashboard').getAttribute('src'),/admin\.html/);
 employeeError=true;
 const menu=page.frameLocator('#dashboard').locator('#managementMenu');
 await menu.locator('summary').click();
 await menu.getByRole('button',{name:/Employee Dashboard/i}).click();
 await page.waitForFunction(()=>document.querySelector('#dashboard').getAttribute('src')?.includes('employee.html'));
 await Promise.race([employeeFailureSeen,new Promise((_,reject)=>setTimeout(()=>reject(Error('Employee profile request was not reached. Browser errors: '+errors.join(', '))),8000))]);
 await page.clock.runFor(12500);
 await page.locator('#retryDashboard').waitFor();
 assert.equal(employeeFailures,1);
 assert.equal(await page.locator('#loginForm').isVisible(),false);
 assert.equal(signouts,0);
 employeeError=false;
 await page.locator('#retryDashboard').click();
 await page.locator('#dashboard').waitFor();
 await page.frameLocator('#dashboard').getByText('Fixture Owner',{exact:true}).first().waitFor();
 assert.equal(shifts,0);
 assert.equal(signouts,0);
 await page.clock.setSystemTime(new Date('2026-12-06T04:59:55Z'));
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.locator('#dashboard').waitFor();
 assert.equal(signouts,0);
 await page.clock.setSystemTime(new Date('2026-12-06T05:00:00Z'));
 const localLogout=page.waitForResponse(r=>r.url().endsWith('/fixture')&&r.request().method()==='POST'&&r.request().postDataJSON()?.auth==='out');
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 const request=(await localLogout).request();
 assert.equal(request.postDataJSON().args.scope,'local');
 await page.locator('#dailySignInStatus').getByText(/It’s a new day/).waitFor();
 assert.equal(await page.locator('#loginForm').isVisible(),true);
 assert.equal(signouts,1);
 assert.deepEqual(errors,[]);
 console.log('390px real shell: launch retry, embedded Employee retry, same session before midnight and local sign-out at Eastern midnight passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
