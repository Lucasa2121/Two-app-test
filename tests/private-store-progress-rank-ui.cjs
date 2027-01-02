const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const dir=path.resolve(__dirname,'..'),base='http://localhost:8576';
(async()=>{
const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
try{
const page=await browser.newPage({viewport:{width:320,height:850}});
const errors=[];let score=90,rank=1,tie=false,shifts=true;
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
await page.route('**/*',async route=>{
 const u=new URL(route.request().url()),p=u.pathname,send=(body,contentType)=>route.fulfill({body,contentType});
 if(u.origin===base&&p==='/')return send('<iframe style="width:100%;height:1200px;border:0" src="/employee.html"></iframe>','text/html');
 if(u.origin===base&&p==='/session.js')return send(`
 window.storeDay=()=> '2026-12-02';window.announceDashboardReady=()=>{};window.watchDashboardSession=()=>{};
 function req(type,args){return fetch('/mock',{method:'POST',body:JSON.stringify({type,...args})}).then(x=>x.json())}
 window.cherrydaleClient={from(t){let one=false;return {select(){return this},eq(){return this},gte(){return this},lte(){return this},lt(){return this},order(){return this},limit(){return this},single(){one=true;return this},maybeSingle(){one=true;return this},then(y,n){return req('read',{t,one}).then(y,n)}}},rpc(f){return req('rpc',{f})},auth:{async getUser(){return {data:{user:{id:'rep'}}}}}};
 `,'application/javascript');
 if(u.origin===base&&p==='/mock'){
   const {type,t,one,f}=JSON.parse(route.request().postData());
   let data=one?null:[];
   if(type==='read'&&t==='team_profiles')data={user_id:'rep',full_name:'Sample Rep',active:true,role:'employee',att_uid:'ZZ00001'};
   if(type==='read'&&t==='shift_logs'&&shifts)data=[{shift_date:'2026-12-02'}];
   if(type==='read'&&t==='employee_kpis'){
    const n=score/100;
    data=[{actuals:{VGA:1.25*n,UP:1.1*n,CRU:n/4,FN:n/6,INT:n/2,OPPS:2.35*n,EVENTS:n/4},gp:200,apo:4,htp:0,kpi_reports:{report_end:'2026-12-02',status:'published'}}];
   }
   if(type==='rpc'&&f==='get_my_store_progress_rank')data=[{store_rank:rank,is_tied:tie,progress_pct:score}];
   return send(JSON.stringify({data,error:null}),'application/json');
 }
 const file=path.resolve(dir,'.'+p);
 if(u.origin===base&&file.startsWith(dir+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return send(fs.readFileSync(file),p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/javascript');
 return route.fulfill({status:404,body:''});
});
await page.goto(base);
const frame=page.frameLocator('iframe'),badge=frame.locator('#storeProgressRank');
const expect=async value=>{await frame.getByText(value,{exact:true}).waitFor();assert.equal(await badge.textContent(),value)};
await expect('Rank in store: #1');
let box=await badge.boundingBox();assert.ok(box.x+box.width<=320,'rank fits a narrow phone');
assert.equal(await frame.locator('.lights .active').textContent(),'90%');
const checkLights=async()=>frame.locator('.lights').evaluate(lights=>{
 const bulbs=[...lights.querySelectorAll('.bulb')], boxes=bulbs.map(b=>b.getBoundingClientRect()), active=lights.querySelector('.active');
 if(getComputedStyle(lights).display!=='grid')throw Error('Lights are not evenly distributed');
 if(!boxes.every(b=>b.width>=45&&Math.abs(b.width-b.height)<1.5))throw Error('Circle is too small or not round');
 const centers=boxes.map(b=>b.left+b.width/2);
 if(Math.abs((centers[1]-centers[0])-(centers[2]-centers[1]))>1)throw Error('Circles are unevenly spaced');
 if(active){const rng=document.createRange();rng.selectNodeContents(active);const text=rng.getBoundingClientRect(),circle=active.getBoundingClientRect();
 if(text.left<circle.left+3||text.right>circle.right-3||text.top<circle.top||text.bottom>circle.bottom)throw Error('Progress text overflows circle');}
});
await checkLights();

const refresh=()=>frame.locator('body').evaluate(()=>window.dispatchEvent(new Event('shiftchange')));
score=70;rank=2;await refresh();await expect('Rank in store: #2');await checkLights();
score=90;rank=1;tie=true;await refresh();await expect('Rank in store: #1 (tie)');
box=await badge.boundingBox();assert.ok(box.x+box.width<=320,'tied rank fits a narrow phone');
shifts=false;await refresh();await expect('Rank in store: —');await checkLights();
assert.deepEqual(errors,[]);
console.log('320px Employee Dashboard: #1, #2, #1 (tie), and unranked all rendered correctly.');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
