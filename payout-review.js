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

async function storeRuleDocument(kind,file,month) {
  if(!file.size||file.size>15*1024*1024)throw Error('Choose a PDF under 15 MB.');
  const digest=await documentDigest(file);
  const pages=await textPages(file);
  const lines=pages.flatMap(page=>pdfRows(page).map(row=>row.cells.map(c=>c.text).join(' ')));
  const text=lines.join('\n');
  if(!text.trim())throw Error('Text unavailable. Use a searchable rule PDF.');
  const existing=take(await db.from('payout_plans').select('id').eq('plan_type',kind)
    .eq('effective_from',month+'-01').eq('extracted_rules->>sha256',digest).maybeSingle());
  if(existing)return;
  const path=me.user_id+'/plans/'+digest+'.pdf';
  const upload=await db.storage.from('management-report-files').upload(path,file,{upsert:false,contentType:'application/pdf'});
  if(upload.error && !/already exists|duplicate/i.test(upload.error.message))throw upload.error;
  take(await db.from('payout_plans').insert({plan_type:kind,effective_from:month+'-01',original_filename:file.name,
    storage_path:path,uploaded_by:me.user_id,extracted_rules:{sha256:digest,document_text:text},status:'pending'}));
}

async function loadPayoutReview() {
  const plans=take(await db.from('payout_plans').select('*').order('created_at',{ascending:false}));
  const root=$('payoutRulesReviewDetails');
  root.replaceChildren();
  for(const plan of plans){
    const card=reviewElement('details'), title=reviewElement('summary',
      plan.effective_from.slice(0,7)+' · '+plan.plan_type+' · '+plan.status+' · '+plan.original_filename);
    const extract=reviewElement('pre',plan.extracted_rules.document_text||'No extracted text on this version.');
    extract.style.whiteSpace='pre-wrap'; card.append(title,extract);
    if(plan.status==='pending'){
      const note=reviewElement('textarea');
      note.placeholder='Verified rules, exceptions and payroll clarifications';note.setAttribute('aria-label',note.placeholder);
      const params=reviewElement('textarea');
      params.setAttribute('aria-label','Calculator parameters to verify against the extracted document');
      params.rows=8;params.style.width='100%';
      const proposals=plan.plan_type==='commission'?
        plan.extracted_rules.document_text.split('\n').flatMap(line=>{
          const parsed=line.match(/^(.+?)\s+\$([\d,]+\.\d{2})(?:\s|$)/);
          return parsed ? [[parsed[1],Number(parsed[2].replace(/,/g,''))]] : [];
        }):bonusTemplate(bonusTable);
      params.value=JSON.stringify(proposals,null,2);
      card.append(reviewElement('p','Compare each calculator parameter with the PDF. Bonus parameters start from the November detailed table.'),params,note,action('Approve this plan version',async()=>{
        const parameters=validateRules(plan.plan_type,JSON.parse(params.value));
        if(!note.value.trim())throw Error('Enter the verified rules and exceptions.');
        if(plan.plan_type==='bonus' && plan.effective_from==='2026-11-01')throw Error('November bonus approval awaits payroll confirmation of the conflicting point maximum.');
        if(!confirm('Approve this version for '+plan.effective_from.slice(0,7)+'?'))return;
        const updated=take(await db.from('payout_plans').update({status:'approved',extracted_rules:{
          ...plan.extracted_rules,rules:{parameters},review_note:note.value.trim()
        }}).eq('id',plan.id).eq('status','pending').select('id'));
        if(!updated.length)throw Error('Another administrator already reviewed this version.');
        await syncEstimator();await loadPayoutReview();
      }));
    }
    root.append(card);
  }
  const records=take(await db.from('estimate_publications').select('*').order('period_end',{ascending:false}));
  const history=$('payoutHistory');history.replaceChildren(reviewElement('h3','Payout history'));
  for(const row of records)history.append(reviewElement('p',name(row.employee_id)+' · '+row.kind+' · '+row.period_start+' to '+row.period_end+' · '+money(row.amount)+' · estimate only'));
  if(!records.length)history.append(reviewElement('p','No published estimates yet.'));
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

$('payoutRulesReview').onclick=async()=>{
  const month=$('payoutRulesMonth').value, button=$('payoutRulesReview');
  const files=[['commission',$('payoutCommissionRulesFile')],['bonus',$('payoutBonusRulesFile')]].filter(([,input])=>input.files.length);
  if(!month||!files.length)return flash('Choose a month and at least one rule PDF.');
  button.disabled=true;
  try{
    for(const [kind,input] of files){await storeRuleDocument(kind,input.files[0],month);input.value='';}
    $('payoutRulesReviewStatus').textContent='Documents saved privately for review.';await loadPayoutReview();
  }catch(e){$('payoutRulesReviewStatus').textContent=e.message;}
  finally{button.disabled=false;}
};

async function reviewSubmissions(){
  const rows=take(await db.from('shift_submissions').select('*').eq('status','pending').order('report_end',{ascending:false}));
  const root=$('shiftSubmissions');root.replaceChildren(reviewElement('h2','Individual shift reports'));root.hidden=!rows.length;
  for(const row of rows){
    const entry=reviewElement('div'),heading=reviewElement('strong',name(row.employee_id)+' · '+row.report_end+' · shift '+row.shift_number);
    entry.append(heading,reviewElement('p',Object.entries(row.actuals).map(([k,v])=>k+' '+v).join(' · ')));
    for(const state of ['approved','rejected']){
      entry.append(action(state==='approved'?'Approve employee snapshot':'Reject employee snapshot',async()=>{
        if(!confirm('Mark this employee snapshot '+state+'?'))return;
        const updated=take(await db.from('shift_submissions').update({status:state}).eq('id',row.id).eq('status','pending').select('id'));
        if(!updated.length)throw Error('Report already reviewed.');
        await reviewSubmissions();
      }));
    }
    root.append(entry);
  }
}
