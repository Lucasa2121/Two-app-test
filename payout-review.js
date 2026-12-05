'use strict';
async function documentDigest(file) {
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), b=>b.toString(16).padStart(2,'0')).join('');
}

function reviewElement(tag,text) {
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  return el;
}

function take(result) {
  if(result.error)throw result.error;
  return result.data;
}

function action(label,run) {
  const button=reviewElement('button',label);
  button.type='button';
  button.onclick=async()=>{
    button.disabled=true;
    try { await run(); }
    catch(err){ flash(err.message); }
    finally{button.disabled=false;}
  };
  return button;
}

async function storePrivateRuleFile(file,digest){
 const path=me.user_id+'/plans/'+digest+'.pdf';
 const stored=await db.storage.from('management-report-files').upload(path,file,{upsert:false,contentType:'application/pdf'});
 if(stored.error&&!/already exists|duplicate/i.test(stored.error.message))throw stored.error;
 return path;
}

async function queueRuleForReview(kind,file,digest,reason,safeExtract){
 const existing=take(await db.from('payout_rule_review_queue').select('id,status')
  .eq('kind',kind).eq('document_sha256',digest).maybeSingle());
 if(existing)return {queued:true,reason,status:existing.status,already:true};
 const path=await storePrivateRuleFile(file,digest);
 const result=await db.from('payout_rule_review_queue').insert({
  kind,document_sha256:digest,original_filename:file.name.slice(0,180),
  storage_path:path,reason:reason.slice(0,400),extracted_text:safeExtract
 });
 if(result.error?.code==='23505')return {queued:true,reason,status:'pending',already:true};
 take(result);
 return {queued:true,reason,status:'pending',already:false};
}

async function readRuleForUpload(kind,file,digest){
 if(!(await file.slice(0,1024).text()).includes('%PDF-'))throw Error('This file is not a PDF.');
 let pages;
 try{pages=await textPages(file);}
 catch(e){
  if(!window.pdfjsLib)throw Error('The PDF reader did not load. Refresh and try again.');
  return queueRuleForReview(kind,file,digest,'The rules PDF could not be read automatically.',null);
 }
 const lines=pages.flatMap(page=>pdfRows(page).map(row=>row.cells.map(c=>c.text).join(' ')));
 const early=lines.slice(0,24).join(' ');
 if(/Employee Commission Detail|Sales Performance Report/i.test(early))
  throw Error('This is a detail report, not a rules PDF. Use Reports for this file.');
 const expected=kind==='commission'?/Cellular World Commission/i:/Performance Bonus (Details|Rules)/i;
 const other=kind==='commission'?/Performance Bonus Details/i:/Cellular World Commission\b/i;
 if(!expected.test(early)&&other.test(early))throw Error('Choose the matching Commission or Bonus Rules upload.');
 try{return {parsed:parsePayoutRules(kind,pages)};}
 catch(e){
  // Unknown or scanned layout stays private. Only share extracted text if
  // the headings identify it as the expected rules document.
  const extract=expected.test(early)?lines.join('\n').replace(/[\u0000-\u0008\u000B-\u001F]/g,'').slice(0,18000):null;
  return queueRuleForReview(kind,file,digest,String(e.message||'Rules need a closer look.'),extract||null);
 }
}

async function activateUploadedRules(kind,file){
  if(!me?.active||me.role!=='admin')throw Error('Sign in as an active administrator.');
  if(!/\.pdf$/i.test(file.name)||!file.size||file.size>15*1024*1024)throw Error('Choose a PDF under 15 MB.');
  const digest=await documentDigest(file);
  // An exact already-approved document is idempotent, including one-off
  // versions explicitly reconciled outside automatic PDF validation.
  const approved=take(await db.from('payout_plans').select('effective_from').eq('plan_type',kind)
    .eq('extracted_rules->>sha256',digest).eq('status','approved').limit(2))||[];
  if(approved.length===1){
   return {parsed:{month:approved[0].effective_from.slice(0,7)},already:true};
  }
  const checked=await readRuleForUpload(kind,file,digest);
  if(checked.queued)return checked;
  const {parsed}=checked;
  const month=parsed.month+'-01';
  const query=()=>db.from('payout_plans').select('id,status').eq('plan_type',kind)
    .eq('effective_from',month).eq('extracted_rules->>sha256',digest).maybeSingle();
  let plan=take(await query());
  if(plan?.status==='approved')return {parsed,already:true};
  if(plan?.status==='rejected')throw Error('This version was rejected. Upload the corrected rules PDF.');
  if(!plan){
    const path=await storePrivateRuleFile(file,digest);
    const pending=await db.from('payout_plans').insert({plan_type:kind,effective_from:month,original_filename:file.name,
      storage_path:path,uploaded_by:me.user_id,extracted_rules:{sha256:digest},status:'pending'}).select('id,status').single();
    if(pending.error?.code==='23505')plan=take(await query());
    else plan=take(pending);
  }
  if(plan?.status==='approved')return {parsed,already:true};
  if(plan?.status!=='pending')throw Error('The saved document is not ready for activation.');
  const rules={parameters:parsed.parameters,...(kind==='commission'?{payroll_calendar:parsed.payrollCalendar,accessory_pct:parsed.accessoryPct}:parsed.kickerQualification?{kickerQualification:parsed.kickerQualification}:{})};
  const affected=take(await db.from('payout_plans').update({status:'approved',
    extracted_rules:{sha256:digest,rules,review_note:'Validated against the supported document layout.'}
  }).eq('id',plan.id).eq('status','pending').select('id'));
  if(!affected.length){
    if(take(await query())?.status==='approved')return {parsed,already:true};
    throw Error('The document changed before activation.');
  }
  return {parsed,already:false};
}

async function refreshRuleSettings(){
  const plans=take(await db.from('payout_plans').select('effective_from,plan_type,status,original_filename').order('effective_from',{ascending:false}).order('created_at',{ascending:false}).limit(20))||[];
  const root=$('payoutRulesReviewDetails');
  root.replaceChildren();
  for(const plan of plans){
   const status=plan.status==='approved'?'Applied':plan.status==='pending'?'Not applied':plan.status;
   root.append(reviewElement('p',plan.effective_from.slice(0,7)+' · '+plan.plan_type+' · '+status+' · '+plan.original_filename));
  }
  if(!plans.length)root.append(reviewElement('p','No rule documents uploaded yet.'));
  const queued=take(await db.from('payout_rule_review_queue').select('kind,original_filename,reason')
   .eq('status','pending').order('created_at',{ascending:false}).limit(20))||[];
  const queue=$('ruleReviewQueueList');queue.replaceChildren();
  for(const row of queued)queue.append(reviewElement('p',row.kind+' · '+row.original_filename+' · '+row.reason));
  if(!queued.length)queue.append(reviewElement('p','No rules waiting for review.'));
  const source=take(await db.from('monthly_estimator_rules').select('rules,effective_month').eq('kind','commission')
   .order('effective_month',{ascending:false}).order('approved_at',{ascending:false}).limit(15))||[];
  const upcoming=source.flatMap(p=>Array.isArray(p.rules?.payroll_calendar)?p.rules.payroll_calendar:[]);
  const unique=Array.from(new Map(upcoming.filter(p=>p.payDate>=storeDay()).reverse().map(p=>[p.start,p])).values())
   .sort((a,b)=>a.start.localeCompare(b.start)).slice(0,8);
  const calendar=$('payrollCalendarSummary');calendar.replaceChildren();
  for(const p of unique)calendar.append(reviewElement('p',p.start+' to '+p.end+' · Pay date '+p.payDate));
  if(!unique.length)calendar.append(reviewElement('p','No upcoming pay dates in the uploaded rules.'));
}

async function postCommissionUpload(file){
 const status=$('commissionPostStatus');
 try{
  if(!me?.active||me.role!=='admin')throw Error('Management sign-in required.');
  if(!/\.pdf$/i.test(file.name)||!file.size||file.size>30*1024*1024)throw Error('Choose a Commission Detail PDF under 30 MB.');
  status.textContent='Verifying dated transactions and subtotals…';
  const report=parseDatedCommissionReport(await textPages(file));
  const digest=await documentDigest(file);
  const path=me.user_id+'/commission/'+digest+'.pdf';
  const saved=await db.storage.from('management-report-files').upload(path,file,{upsert:false,contentType:'application/pdf'});
  if(saved.error&&!/already exists|duplicate/i.test(saved.error.message))throw saved.error;
  const posted=take(await db.rpc('post_commission_detail',{p_start:report.start,p_end:report.end,p_digest:digest,p_roster:report.roster}));
  const title=posted.duplicate?'Commission already posted':'Commission posted through '+report.end;
  const detail=posted.duplicate?'No duplicate estimates were added.':
   posted.estimates+' private pay-period estimate(s) · '+posted.employees+' matched account(s) · '+posted.partial+' partial period(s). No payroll was sent.';
  if(typeof reportReceipt==='function')reportReceipt('commission',title,detail);
  status.textContent=typeof reportReceipt==='function'?'':title+'. '+detail;
  if(typeof refreshWorkflow==='function')void refreshWorkflow();
  return true;
 }catch(e){status.textContent='Commission not posted. '+(e.message||'Try the original report again.');return false;}
}

async function showCommissionPayPeriods(history){
 const result=await db.from('commission_pay_period_estimates').select('employee_id,period_start,period_end,pay_date,amount_cents,covered_days,last_report_date').order('pay_date',{ascending:false}).limit(100);
 if(result.error||!result.data.length)return;
 history.append(reviewElement('h4','Commission Detail estimates'));
 for(const r of result.data)history.append(reviewElement('p',name(r.employee_id)+' · '+r.period_start+' to '+r.period_end+' · Pay date '+r.pay_date+' · '+money(r.amount_cents/100)+' · '+(r.covered_days<14?'Partial ('+r.covered_days+'/14 days)':'All 14 days covered')+' · Reported through '+(r.last_report_date>r.period_end?r.period_end:r.last_report_date)));
}

async function loadPayoutReview() {
  const records=take(await db.from('estimate_publications').select('*').order('period_end',{ascending:false}));
  const history=$('payoutHistory');history.replaceChildren(reviewElement('h3','Payout history'));
  for(const row of records)history.append(reviewElement('p',name(row.employee_id)+' · '+row.kind+' · '+row.period_start+' to '+row.period_end+' · '+money(row.amount)+' · estimate only'));
  await showCommissionPayPeriods(history);
  if(!records.length&&history.children.length===1)history.append(reviewElement('p','No published estimates yet.'));
  const automatic=await db.rpc('get_team_automatic_bonus_estimates');
  const automaticIds=new Map();
  const automaticCard=reviewElement('details');
  automaticCard.append(reviewElement('summary','Automatic bonus estimates'));
  const automaticRows=automatic?.data;
  if(automatic?.error)automaticCard.append(reviewElement('p','Automatic bonus estimates could not be checked.'));
  else if(!Array.isArray(automaticRows)||!automaticRows.length)automaticCard.append(reviewElement('p','No automatic bonus estimates yet. An approved current Ranker and verified bonus rules are required.'));
  else for(const {employee_id,estimate:e} of automaticRows){
   if(e?.status==='tier_mismatch'){
    automaticCard.append(reviewElement('p',name(employee_id)+' · Ranker tier differs from the confirmed store tier. Check the workbook before estimating a bonus.'));
    automaticIds.set(employee_id,storeDay().slice(0,7)+'-01');
    continue;
   }
   if(e?.status!=='estimate'||!Number.isFinite(e.total))continue;
   automaticIds.set(employee_id,e.period_start);
   if(records.some(r=>r.kind==='bonus'&&r.employee_id===employee_id&&r.period_start?.slice(0,7)===e.period_start.slice(0,7)))continue;
   automaticCard.append(reviewElement('p',name(employee_id)+' · Ranker through '+e.period_end+' · '+money(e.total)+
    ' estimated · '+money(e.base)+' base'+(e.kicker>0?' + '+money(e.kicker)+' Elite 8':'')+(Number.isInteger(e.tier)?' · Store Tier '+e.tier:'')+
    (e.tier_mismatch?' (differs from the Ranker; configured tier used)':'')+' · Payroll eligibility not verified'));
  }
  if(automaticCard.children.length===1)automaticCard.append(reviewElement('p','Existing published estimates are listed above.'));
  history.append(automaticCard);
  const sources=take(await db.from('report_imports').select('*').eq('status','approved').order('period_end',{ascending:false}));
  const active=take(await db.from('monthly_estimator_rules').select('plan_id,kind,effective_month').order('approved_at',{ascending:false}));
  for(const source of sources.filter(s=>s.extracted_data?.metrics_verified)){
    const kind=source.report_type==='commission'?'commission':source.report_type==='rsc_ranker'?'bonus':null;
    const version=active.find(r=>r.kind===kind&&r.effective_month===source.period_end.slice(0,7)+'-01');
    if(!version)continue;
    const candidates=source.extracted_data.commissions||source.extracted_data.ranker_rows||[];
    for(const c of candidates){
      const matches=profiles.filter(p=>p.active && (c.uid ? p.att_uid?.toUpperCase()===c.uid.toUpperCase() :
        p.full_name.trim().toLowerCase()===c.name.trim().toLowerCase()));
      const box=reviewElement('div');box.className='card';
      box.append(reviewElement('strong',c.name+' · '+kind+' · through '+source.period_end));
      if(matches.length!==1){box.append(reviewElement('p','Employee match requires review.'));history.append(box);continue;}
      const employee=matches[0];
      if(kind==='bonus'&&automaticIds.get(employee.user_id)===source.period_start)continue;
      if(records.some(r=>r.employee_id===employee.user_id&&r.kind===kind&&r.report_id===source.id))continue;
      const amount=reviewElement('input');amount.type='number';amount.step='0.01';amount.setAttribute('aria-label','Reviewed estimate amount');
      if(kind==='commission'){amount.value=c.amount;amount.readOnly=true;}
      box.append(amount,action('Publish private estimate',async()=>{
        if(!amount.value.trim()||!Number.isFinite(amount.valueAsNumber))throw Error('Enter the verified estimate.');
        if(!confirm('Publish '+money(amount.valueAsNumber)+' as an estimate for '+employee.full_name+' through '+source.period_end+'?'))return;
        take(await db.from('estimate_publications').insert({employee_id:employee.user_id,kind,report_id:source.id,
          plan_id:version.plan_id,period_start:source.period_start,period_end:source.period_end,amount:amount.valueAsNumber}));
        await loadPayoutReview();
      }));history.append(box);
    }
  }
}

let rulesUploadBusy=false;
for(const [kind,id] of [['commission','payoutCommissionRulesFile'],['bonus','payoutBonusRulesFile']]){
 const input=$(id);
 input.onchange=async()=>{
  const file=input.files?.[0],status=$('payoutRulesReviewStatus');
  if(!file||rulesUploadBusy)return;
  rulesUploadBusy=true;
  const inputs=[$('payoutCommissionRulesFile'),$('payoutBonusRulesFile')];
  inputs.forEach(control=>control.disabled=true);
  status.textContent='Checking '+kind+' rules PDF…';
  try{
   const result=await activateUploadedRules(kind,file);
   if(result.queued){
    const line=result.status==='resolved'?'This PDF has already been reviewed.':(result.already?'Already in the private review queue.':'Saved to the private review queue.')+' No rules were applied.';
    status.textContent=line;
    try{await refreshRuleSettings();}catch{status.textContent=line+' Refresh Settings to see the queue.';}
    return;
   }
   const {parsed,already}=result;
   const summary=(kind==='commission'?'Commission':'Bonus')+' rules for '+parsed.month+
    (already?' were already applied.':' applied.')+(kind==='commission'&&parsed.payrollCalendar?' '+parsed.payrollCalendar.length+' verified pay periods.':'');
   status.textContent=summary;
   try{await refreshRuleSettings();}catch{status.textContent=summary+' Refresh Settings to see the update.';}
  }catch(e){status.textContent='Not applied. '+e.message;}
  finally{rulesUploadBusy=false;input.value='';inputs.forEach(control=>control.disabled=false);if(typeof refreshWorkflow==='function')void refreshWorkflow();}
 };
}

async function reviewSubmissions(canRender=()=>true){
  const rows=take(await db.from('shift_submissions').select('*').eq('status','pending').order('report_end',{ascending:false}));
  if(!canRender())return rows.length;
  const root=$('shiftSubmissions');root.replaceChildren(reviewElement('h2','Individual shift reports'));root.hidden=!rows.length;
  for(const row of rows){
    const entry=reviewElement('div'),heading=reviewElement('strong',name(row.employee_id)+' · '+row.report_end+' · shift '+row.shift_number);
    entry.append(heading,reviewElement('p',Object.entries(row.actuals).map(([k,v])=>k+' '+v).join(' · ')));
    for(const state of ['approved','rejected']){
      entry.append(action(state==='approved'?'Approve employee snapshot':'Reject employee snapshot',async()=>{
        if(!confirm('Mark this employee snapshot '+state+'?'))return;
        const updated=take(await db.from('shift_submissions').update({status:state}).eq('id',row.id).eq('status','pending').select('id'));
        if(!updated.length)throw Error('Report already reviewed.');
        if(typeof loadReportReview==='function'){await loadReportReview();void refreshWorkflow();}else await reviewSubmissions();
      }));
    }
    root.append(entry);
  }
  return rows.length;
}
