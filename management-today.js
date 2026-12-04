/* Read-only summary of existing Management records. */
(function(root){
 'use strict';
 const dayFormat=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const stampFormat=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York',timeZoneName:'short'});
 const states=new WeakMap();
 function through(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const d=new Date(value+'T12:00:00Z');
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===value?dayFormat.format(d):null;
 }
 function updated(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(value))return '';
  const d=new Date(value);return Number.isFinite(+d)?'Updated '+stampFormat.format(d):'';
 }
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 function model(input={}){
  const loading=input.loading===true,sales=through(input.salesThrough),commission=through(input.commissionThrough);
  const coverage=(date,raw)=>date?'Through '+date:loading?'Checking…':raw===null?'Not posted yet':'Unavailable';
  const reports=count(input.pendingReports),rules=count(input.pendingRules),unmatched=count(input.unmatchedSales);
  const pending=[];
  if(rules>0)pending.push({action:'rules',label:'Review rules',detail:rules===1?'1 rules PDF needs review':rules+' rules PDFs need review'});
  if(reports>0)pending.push({action:'reports',label:'Review reports',detail:reports===1?'1 upload needs review':reports+' uploads need review'});
  if(unmatched>0)pending.push({action:'accounts',label:'Check rep matches',detail:unmatched===1?'1 Sales row isn’t linked to a rep':unmatched+' Sales rows aren’t linked to reps'});
  const incomplete=input.unavailable===true||[reports,rules,unmatched].includes(null)||
   (input.salesThrough!==null&&!sales)||(input.commissionThrough!==null&&!commission);
  let status,next;
  if(pending.length){status=pending.map(p=>p.detail).join(' · ')+(incomplete?' · Some checks are unavailable.':'.');next=pending[0];}
  else if(loading){status='Checking today’s uploads and follow-ups…';}
  else if(incomplete){status='Some checks are unavailable. Open Reports to see what’s posted.';next={action:'upload',label:'Open Reports'};}
  else {status=sales||commission?'You’re caught up. Nothing is waiting for review or matching.':'Nothing is waiting for review. Your first upload will appear here.';next={action:'upload',label:'Open Reports'};}
  return {sales:coverage(sales,input.salesThrough),commission:coverage(commission,input.commissionThrough),salesUpdated:updated(input.salesUpdatedAt),commissionUpdated:updated(input.commissionUpdatedAt),status,action:next?.action??null,label:next?.label??null};
 }
 function render(host,input={}){
  const view=model(input);
  if(!host)return view;
  const key=JSON.stringify(view),prior=states.get(host);
  if(prior?.key===key){prior.onAction=input.onAction;return view;}
  const doc=host.ownerDocument;
  const make=(tag,content,cls)=>{const el=doc.createElement(tag);if(content)el.textContent=content;if(cls)el.className=cls;return el;};
  const summary=make('dl',null,'row');
  summary.style.cssText='align-items:flex-start;gap:10px 24px;margin:0 0 10px;';
  for(const [label,description,stamp] of [['Sales',view.sales,view.salesUpdated],['Commission',view.commission,view.commissionUpdated]]){
   const pair=make('div'),desc=make('dd',description);
   desc.style.margin='4px 0 0';
   if(stamp){const small=make('small',stamp,'muted');small.style.display='block';desc.append(small);}
   pair.append(make('dt',label),desc);summary.append(pair);
  }
  const footer=make('div',null,'row'),status=make('p',view.status);
  status.style.cssText='flex:1 1 210px;margin:0;';status.setAttribute('role','status');footer.append(status);
  const state={key,onAction:input.onAction};
  if(view.action){
   const button=make('button',view.label);button.type='button';
   button.addEventListener('click',()=>state.onAction?.(view.action));footer.append(button);
  }
  host.replaceChildren(make('h2','Today'),summary,footer);states.set(host,state);return view;
 }
 const api=Object.freeze({model,render});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ElevateManagementToday=api;
})(typeof window==='object'?window:globalThis);
