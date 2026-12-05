const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'employee.html'),'utf8');
const rules=fs.readFileSync(path.join(root,'supabase/migrations/20261124061508_private_shift_submissions.sql'),'utf8');
const src=html.slice(html.indexOf('const individualSalesColumns='),html.indexOf('function clock()'));
const columns=[
 ['Market','Employee','ATTUid','Location'],['Employee GP','PSTPD Acts','FN PSTPD Acts','PSTPD \\ 50%PPD','PSTPD Voice Acts','CRU Acts'],
 ['CRU Voice Acts','Ups','PSTPD Opps','Prepaid Acts','Wearables','Tablets','WHP','MiFi'],
 ['Strategics','Internet Air','Prem TV','HSI','Entertainment','Hometech','Accy GP','APO'],['Event Sales']
];
const rows=[
 ['Sample Market','Sample Name','ZZ123XY','#306 Cherrydale Point Store'],['$2,130.00','0','1','0','5','0'],
 ['2','3','7','0','0','0','0','0'],['0','2','0','1','0','0','0','0.00'],['0']
];
const fieldIds={};function node(id){return fieldIds[id]??={disabled:false,setAttribute(){},removeAttribute(){}}}
const day='2026-12-06',req=[],inserts=[],KEYS=['VGA','UP','CRU','FN','INT','OPPS','EVENTS'];
let active=true,candidates=['2026-12-01','2026-12-05'],insertError=null,fixture;
const query={select(){return this},eq(k,v){req.push(['eq',k,v]);return this},gte(k,v){req.push(['gte',k,v]);return this},
 async lte(k,v){req.push(['lte',k,v]);return {data:candidates.map(shift_date=>({shift_date})),error:null}}};
const db={from(table){assert.ok(['shift_logs','shift_submissions'].includes(table));return table==='shift_logs'?query:{
 async insert(row){inserts.push(JSON.parse(JSON.stringify(row)));return {error:insertError}}
}}};
const window={pdfjsLib:{getDocument(){return {promise:Promise.resolve({numPages:5,async getPage(index){
 return {async getTextContent(){return {items:fixture[index-1].map(c=>({str:c.text,transform:[0,0,0,0,c.x,c.y]}))}}};
}})}}}};
const file={name:'my-sales.pdf',size:10,arrayBuffer:async()=>new ArrayBuffer(1)};
const ctx=vm.createContext({KEYS,validNum:x=>typeof x==='number'&&Number.isFinite(x)&&x>=0,
 storeDay:()=>day,cloudClient:db,employeeOwner:'rep',employeeUid:'ZZ123XY',uploadBusy:false,$:node,
 window,document:{body:{classList:{contains:s=>s==='allowIndividualUploads'&&active}}},notify(){}});
const run=x=>vm.runInContext(x,ctx);
function fresh(title='Sales Performance Report: 12/1/2026 - 12/5/2026'){
 const line=(cells,y)=>cells.map((text,i)=>({text,x:20+i*90,y}));
 const pages=columns.map((heads,i)=>[...line(heads,640),...line(rows[i],615)]);
 pages[0].push({text:title,x:20,y:710});return pages;
}
const parse=(pages,uid='ZZ123XY')=>{ctx.pages=pages;ctx.uid=uid;return run('parseIndividualSales(pages,uid,storeDay())')};
(async()=>{
 run(src);
 const parsed=parse(fresh());
 assert.deepEqual(JSON.parse(JSON.stringify(parsed)),{reportEnd:'2026-12-05',actuals:{VGA:5,UP:3,CRU:2,FN:1,INT:3,OPPS:7,EVENTS:0},gp:2130,htp:0,apo:0});
 assert.throws(()=>parse(fresh(),'ZZ000AA'),/does not match/);
 assert.throws(()=>parse(fresh('Sales Performance Report: 12/1/2026 - 12/7/2026')),/current-month/);
 assert.throws(()=>parse(fresh('Sales Performance Report: 12/1/2026 - 12/32/2026')),/current-month/);
 const shifted=fresh();shifted[3][8].x+=40;
 assert.throws(()=>parse(shifted),/original Sales PDF/);
 const store=fresh();store[0][7].text='#101 Other Store';
 assert.throws(()=>parse(store),/not for Cherrydale/);
 const multi=fresh();multi[0].push(...multi[0].slice(4,8).map(c=>({...c,y:590})));
 assert.throws(()=>parse(multi),/only your employee row/);
 const missing=fresh();missing[4][1].text='—';
 assert.throws(()=>parse(missing),/missing a valid Event Sales/);
 assert.doesNotMatch(html,/<button[^>]*id="calculate"|id="shiftsWorkedInput"/);
 assert.match(rules,/employee_id=\(select auth.uid\(\)\).*status='pending'/);
 assert.match(html,/from\('shift_submissions'\).*eq\('status','approved'\)/s);
 fixture=fresh();ctx.file=file;
 await run('upload(file)');
 assert.equal(inserts.length,1,'file selection submits, without an extra click');
 assert.match(node('fileStatus').textContent,/sent for Management verification.*official numbers haven’t changed/);
 assert.deepEqual(req,[['eq','employee_id','rep'],['eq','state','active'],['gte','shift_date','2026-12-01'],['lte','shift_date','2026-12-05']]);
 assert.deepEqual(inserts[0],{report_end:'2026-12-05',shift_number:2,actuals:{VGA:5,UP:3,CRU:2,FN:1,INT:3,OPPS:7,EVENTS:0},gp:2130,htp:0,apo:0});
 candidates=['2026-12-01'];
 await run('upload(file)');
 assert.equal(inserts.length,1);assert.match(node('fileStatus').textContent,/No worked shift is logged/);
 candidates=['2026-12-01','2026-12-05'];insertError={code:'23505'};
 await run('upload(file)');
 assert.equal(inserts.length,2);assert.match(node('fileStatus').textContent,/already recorded/);
 active=false;
 await run('upload(file)');
 assert.equal(inserts.length,2,'feature flag remains a gate');
 console.log('Employee one-step PDF: exact report/UID/date validation, same-owner shifts, pending write, duplicate and disabled handling passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
