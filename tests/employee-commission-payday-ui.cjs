const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const dir=path.resolve(__dirname,'..'),base='http://localhost:8579';
const dec4={employee_id:'rep',period_start:'2026-11-08',period_end:'2026-11-21',pay_date:'2026-12-04',amount_cents:26921,covered_days:8,last_report_date:'2026-11-15'};
const dec18={employee_id:'rep',period_start:'2026-11-22',period_end:'2026-12-05',pay_date:'2026-12-18',amount_cents:43100,covered_days:12,last_report_date:'2026-12-03'};
const rows=[dec4,dec18,{...dec4,employee_id:'other',amount_cents:99999}];
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
  const page=await browser.newPage({viewport:{width:320,height:850},timezoneId:'Asia/Tokyo'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-12-03T22:00:00Z'));
  await page.route('**/*',route=>{
   const u=new URL(route.request().url()),p=u.pathname,send=(body,contentType)=>route.fulfill({body,contentType});
   if(u.origin===base&&p==='/')return send('<meta name="viewport" content="width=device-width"><body style="margin:0"><iframe style="width:100%;height:1200px;border:0" src="/employee.html"></iframe></body>','text/html');
   if(u.hostname==='cdn.jsdelivr.net'&&p.includes('supabase'))return send(`
    window.supabase={createClient:()=>({
     auth:{async getUser(){return {data:{user:{id:'rep'}}}},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
     rpc(){return Promise.resolve({data:null,error:null})},
     from(t){let f=[],one=false,limit,asc;return {
      select(){return this},eq(k,v){f.push(['eq',k,v]);return this},gte(k,v){f.push(['gte',k,v]);return this},
      lte(k,v){f.push(['lte',k,v]);return this},lt(k,v){f.push(['lt',k,v]);return this},
      order(k,opts){asc=opts?.ascending;return this},limit(n){limit=n;return this},
      single(){one=true;return this},maybeSingle(){one=true;return this},
      then(y,n){return fetch('/mock',{method:'POST',body:JSON.stringify({t,f,one,limit,asc})}).then(x=>x.json()).then(y,n)}
     }}
    })};
   `,'application/javascript');
   if(u.origin===base&&p==='/mock'){
    const {t,f,one,limit,asc}=JSON.parse(route.request().postData());
    let data=one?null:[];
    if(t==='team_profiles')data={user_id:'rep',full_name:'Sample Rep',active:true,role:'employee',att_uid:'ZZ00001'};
    if(t==='commission_pay_period_estimates'){
     assert.ok(f.some(([op,k,v])=>op==='eq'&&k==='employee_id'&&v==='rep'));
     data=rows.filter(r=>f.every(([op,k,v])=>({eq:r[k]===v,gte:r[k]>=v,lte:r[k]<=v,lt:r[k]<v})[op]));
     data.sort((a,b)=>(asc?1:-1)*a.pay_date.localeCompare(b.pay_date));
     if(limit)data=data.slice(0,limit);
    }
    return send(JSON.stringify({data,error:null}),'application/json');
   }
   const file=path.resolve(dir,'.'+p);
   if(u.origin===base&&file.startsWith(dir+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())
    return send(fs.readFileSync(file),p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':'application/javascript');
   return route.fulfill({status:404,body:''});
  });
  await page.goto(base);
  const frame=page.frameLocator('iframe'),current=frame.locator('#commissionCurrentPeriod'),
   upcoming=frame.locator('#commissionUpcomingPay'),history=frame.locator('#commissionPaidHistory');
  const amount=(box,text)=>box.getByText(text,{exact:true}).waitFor();
  const at=async time=>{
   await page.clock.setFixedTime(new Date(time));
   await frame.locator('body').evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  };
  await amount(current,'$431.00');await amount(upcoming,'$269.21');
  assert.match(await upcoming.textContent(),/Partial estimate: 8 of 14 days covered/);
  const box=await current.boundingBox();
  assert.ok(box.x+box.width<=320,'commission card fits a 320px phone');
  await at('2026-12-05T04:59:59Z');
  await amount(upcoming,'$269.21');
  assert.equal(await history.count(),0);
  await at('2026-12-05T05:00:00Z');
  await upcoming.waitFor({state:'detached'});
  await history.locator('summary').click();
  await amount(history,'$269.21');
  await amount(current,'$431.00');
  await at('2026-12-06T05:00:00Z');
  await amount(current,'No commission estimate for the current pay period yet.');
  await amount(upcoming,'$431.00');
  await amount(history,'$269.21'); // stays open on refresh
  assert.equal(await frame.getByText('$999.99',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log('320px Employee Dashboard: current, upcoming through payday Eastern, and history after midnight all passed.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
