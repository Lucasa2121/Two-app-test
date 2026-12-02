const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=n=>fs.readFileSync(path.join(root,n),'utf8');
const file={name:'Rules.pdf',size:500,slice(){return {text:async()=>'%PDF-1.7'}}};
const sha='a'.repeat(64), admin='00000000-0000-0000-0000-000000000001', rep='00000000-0000-0000-0000-000000000002';
const markup=read('admin.html');
for (const id of ['ruleReviewQueueList','payoutHistory','payoutCommissionRulesFile','payoutBonusRulesFile'])assert.ok(markup.includes('id="'+id+'"'));
assert.doesNotMatch(markup,/id="(?:commissionAdd|calculateBonus|payoutCommissionTab|payoutBonusTab)"/);
const js=read('payout-review.js');
const subset=js.slice(js.indexOf('async function storePrivateRuleFile'),js.indexOf('async function refreshRuleSettings'));
async function simulate(heading,{conflict=false,already=false,malformed=false}={}){
 let queued=already,history=[];
 const make=table=>{
  let op='read',where={},data;return {select(){return this},eq(k,v){where[k]=v;return this},limit(){return this},maybeSingle(){return this},single(){return this},insert(v){op='insert';data=v;return this},update(v){op='update';data=v;return this},then(resolve){
   history.push({table,op,data,where});
   const records=table==='payout_plans'?(op==='read'?(where.status==='approved'?[]:null):op==='insert'?{id:'plan',status:'pending'}:[{id:'plan'}]):
    op==='read'?(queued?{id:'queue',status:'pending'}:null):(queued=true,null);
   return Promise.resolve({data:records,error:null}).then(resolve);
  }};
 };
 const context={me:{role:'admin',active:true,user_id:admin},window:{pdfjsLib:true},documentDigest:async()=>sha,
 db:{from:make,storage:{from(){return {upload:async k=>(history.push({op:'storage',k}),{error:null})}}}},
 textPages:async()=>{if(malformed)throw Error('Unreadable');return [[{text:heading}]]},
 pdfRows:cells=>[{cells}],parsePayoutRules(){if(conflict)throw Error('155 vs 145.');return {month:'2026-12',parameters:{}}},take:r=>r.data};
 vm.createContext(context);vm.runInContext(subset,context);
 try{return {result:await context.activateUploadedRules('bonus',file),history};}catch(error){return {error,history};}
}
(async()=>{
 let r=await simulate('Performance Bonus Details',{conflict:true});
 assert.ok(r.result.queued);
 const queued=r.history.find(x=>x.op==='insert');
 assert.equal(queued.table,'payout_rule_review_queue');assert.equal(queued.data.extracted_text,'Performance Bonus Details');
 assert.ok(!r.history.some(x=>x.table==='payout_plans'&&x.op!=='read'));
 r=await simulate('Unknown title',{conflict:true,already:true});
 assert.ok(r.result.already&&!r.history.some(x=>x.op==='storage'));
 r=await simulate('Unknown title',{conflict:true});
 assert.equal(r.history.find(x=>x.op==='insert').data.extracted_text,null);
 r=await simulate('Employee Commission Detail',{conflict:true});
 assert.match(r.error?.message,/detail report/);assert.ok(!r.history.some(x=>x.op==='storage'||x.op==='insert'));
 r=await simulate('Performance Bonus Details',{malformed:true});
 assert.equal(r.history.find(x=>x.op==='insert').data.extracted_text,null);
 r=await simulate('Performance Bonus Details');
 assert.ok(r.history.some(x=>x.table==='payout_plans'&&x.op==='update'));assert.ok(!r.history.some(x=>x.table==='payout_rule_review_queue'));
 console.log('Rule upload routing: valid applies, conflict queues, unidentified PDF shares no extracted text, detail reports rejected, duplicate no-write.');

 const {PGlite}=require('@electric-sql/pglite');const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
   create function auth.uid() returns uuid language sql stable as $$select current_setting('request.jwt.claim.sub')::uuid$$;
   create function public.is_team_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;`);
  const mig=fs.readdirSync(path.join(root,'supabase/migrations')).find(n=>n.endsWith('_payout_rule_review_queue.sql'));
  await db.exec(read('supabase/migrations/'+mig));
  const set=async id=>{await db.exec('reset role;set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);};
  const payload=`insert into public.payout_rule_review_queue(kind,document_sha256,original_filename,storage_path,reason,extracted_text)values('bonus','${sha}','Rules.pdf','${admin}/plans/${sha}.pdf','Conflicting totals','Private sample')`;
  await set(admin);await db.exec(payload);assert.equal((await db.query('select * from public.payout_rule_review_queue')).rows.length,1);
  await assert.rejects(db.exec(payload),/duplicate/);
  await assert.rejects(db.exec('update public.payout_rule_review_queue set status=\'resolved\''),/permission denied/);
  await set(rep);assert.deepEqual((await db.query('select * from public.payout_rule_review_queue')).rows,[]);
  await assert.rejects(db.exec(payload.replace(admin,rep)),/row-level security/);
  await db.exec('reset role;set role anon');await assert.rejects(db.query('select * from public.payout_rule_review_queue'),/permission denied/);
  console.log('Queue SQL: Management only, duplicate protected, no client updates and no anonymous access.');
 }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
