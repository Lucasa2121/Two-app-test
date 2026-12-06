const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const raw=fs.readFileSync('payout-review.js','utf8');
const src=raw.slice(raw.indexOf('async function postCommissionUpload('),raw.indexOf('let rulesUploadBusy='));
const status={dataset:{}},outputs=[],saved=new Set();
const node=(tag,text)=>({tag,text,dataset:{},querySelector(){return this.children.find(n=>n.dataset.payoutBonusHistory);},children:[],append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x}});
const history=node('section'),details={open:false};
let postMode='normal',historyMode='empty',amount=null,historyReads=0,holdNext=false,release=null,legacy=[];
const c=vm.createContext({
 $:id=>id==='commissionPostStatus'?status:id==='reportPayoutHistory'?details:history,me:{active:true,role:'admin',user_id:'sample'},
 parseDatedCommissionReport:()=>({start:'2026-11-22',end:'2026-12-05',roster:[]}),textPages:async()=>[],documentDigest:async file=>file.name,
 take({data,error}){if(error)throw error;return data;},reportReceipt:(_kind,title,detail)=>outputs.push([title,detail]),
 reviewElement:node,name:id=>id,money:n=>'$'+n,
 db:{
  storage:{from:()=>({upload:async()=>({})})},
  rpc:async (fn,{p_digest}={})=>{
   if(fn==='get_team_automatic_bonus_estimates')return {data:[]};
   if(postMode==='lost-before')throw Error('connection lost');
   if(postMode==='validation')return {error:{code:'P0001',message:'Upload Commission Rules covering every report date before posting'}};
   if(postMode==='malformed')return {data:{}};
   if(saved.has(p_digest))return {data:{duplicate:true}};
   saved.add(p_digest);
   if(postMode==='lost-after')return {error:{message:'Failed to fetch'}};
   return {data:{duplicate:false,employees:1,estimates:1,partial:0}};
  },
  from:table=>({select(){return this},order(){return table==='estimate_publications'?{data:legacy}:this;},async limit(){
   historyReads++;
   if(holdNext){holdNext=false;return new Promise(resolve=>release=resolve);}
   if(historyMode==='throws')throw Error('network');
   if(historyMode==='error')return {error:{message:'unavailable'}};
   return {data:amount?[amount]:[]};
  }})
 }
});
vm.runInContext(src,c);
(async()=>{
 const upload=name=>c.postCommissionUpload({name:name+'.pdf',size:100});
 assert.equal(await upload('success'),true);
 assert.match(outputs.at(-1)[0],/posted through 2026-12-05/);
 postMode='lost-after';assert.equal(await upload('same'),false);assert.equal(status.dataset.outcome,'unconfirmed');
 assert.match(status.textContent,/retry the same original once/);assert.equal(saved.size,2);
 postMode='normal';assert.equal(await upload('same'),true);assert.equal(saved.size,2);assert.match(outputs.at(-1)[0],/already posted/);
 postMode='lost-before';assert.equal(await upload('never arrived'),false);assert.equal(saved.size,2);
 postMode='normal';assert.equal(await upload('never arrived'),true);assert.equal(saved.size,3);
 postMode='malformed';assert.equal(await upload('invalid response'),false);assert.equal(status.dataset.outcome,'unconfirmed');
 postMode='validation';assert.equal(await upload('rules missing'),false);assert.equal(status.dataset.outcome,'not-posted');
 assert.match(status.textContent,/Commission not posted.*Upload Commission Rules/);
 const rendered=()=>history.children.map(n=>n.text).join(' ');
 assert.equal(historyReads,0);
 details.open=true;
 const lines=async()=>{await c.refreshOpenPayoutHistory();return rendered();};
 assert.match(await lines(),/No Commission Detail estimates yet/);
 for(const mode of ['throws','error']){
  historyMode=mode;const result=await lines();
  assert.match(result,/Commission Detail estimates unavailable/);assert.doesNotMatch(result,/No Commission Detail estimates yet/);
 }
 postMode='normal';historyMode='normal';amount={employee_id:'rep',period_start:'2026-11-22',period_end:'2026-12-05',pay_date:'2026-12-18',amount_cents:100,covered_days:14,last_report_date:'2026-12-05'};
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 assert.equal(await upload('now open'),true);await tick();
 assert.match(rendered(),/Pay date 2026-12-18.*All 14 days covered.*2026-12-05/);
 history.querySelector().open=true;
 holdNext=true;const slow=lines();await tick();
 const before=historyReads;assert.equal(await upload('now open'),true);await tick();
 assert.equal(historyReads,before+1);
 release({data:[]});await slow;
 assert.match(rendered(),/All 14 days covered/);assert.equal(history.querySelector().open,true);
 historyMode='error';legacy=[{employee_id:'rep',kind:'bonus',amount:20,period_start:'2026-11-01',period_end:'2026-11-30'}];
 assert.match(await lines(),/bonus.*Commission Detail estimates unavailable/);
 details.open=false;const closed=historyReads;assert.equal(await upload('closed again'),true);await tick();
 assert.equal(historyReads,closed);
 console.log('Management commission posting confirmation and history outcomes passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
