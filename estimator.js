'use strict';
function bonusTemplate(tiers) {
  const repeat=values=>Array.from({length:4},()=>[...values]);
  return {minimumOpp:20,dollarsPerPoint:15,kicker:300,metrics:{
    Apo:{targets:tiers.apo,points:[10,15,20],miss:5},
    Voice:{targets:tiers.voice,points:[15,25,30],miss:10},
    Internet:{targets:tiers.internet,points:[15,20,25]},
    Opp:{targets:tiers.opp,points:[10,15,20]},
    Cru:{targets:tiers.cru,points:[5,10,15]},
    Protection:{targets:repeat([85,90]),points:[10,15]},
    Next:{targets:repeat([85,90]),points:[5,10]},
    Events:{targets:repeat([1,3,4]),points:[0,5,10],miss:5}
  },firstNetMinimum:1,firstNetDeduction:5,htpMinimum:8,htpDeduction:10};
}

function validateRules(kind,rules){
 const numeric=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 if(kind==='commission'){
   if(!Array.isArray(rules)||!rules.length||rules.some(r=>!Array.isArray(r)||typeof r[0]!=='string'||!r[0].trim()||!numeric(r[1]))||
     new Set(rules.map(r=>r[0])).size!==rules.length)throw Error('Every commission category needs a unique name and a nonnegative rate.');
 }else{
   for(const k of ['minimumOpp','dollarsPerPoint','kicker','firstNetMinimum','firstNetDeduction','htpMinimum','htpDeduction'])
     if(!numeric(rules?.[k]))throw Error('Invalid bonus rule: '+k);
   for(const k of ['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events']){
     const m=rules.metrics?.[k];
     if(!m||!Array.isArray(m.points)||!m.points.length||!m.points.every(numeric)||!Array.isArray(m.targets)||m.targets.length!==4||
       m.targets.some(t=>!Array.isArray(t)||t.length!==m.points.length||!t.every((x,i)=>numeric(x)&&(!i||x>t[i-1])))||
       (m.miss!==undefined&&!numeric(m.miss)))throw Error('Invalid tier thresholds or points for '+k);
   }
 }
 return rules;
}

function estimateBonus(v,tier,r){
 if(v.Opp<r.minimumOpp)return {points:0,base:0,kicker:0};
 let points=0,elite=true;
 for(const key of ['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events']){
   const m=r.metrics[key],thresholds=m.targets[tier];
   let earned=-(m.miss||0);
   thresholds.forEach((t,i)=>{if(v[key]>=t)earned=m.points[i];});
   points+=earned;
   if(v[key]<thresholds[0])elite=false;
 }
 if(v.Fn<r.firstNetMinimum){points-=r.firstNetDeduction;elite=false;}
 if(v.Htp<r.htpMinimum){points-=r.htpDeduction;elite=false;}
 return {points,base:Math.max(0,points*r.dollarsPerPoint),kicker:elite?r.kicker:0};
}

async function activeEstimatorRules(client,month){
 const {data,error}=await client.from('monthly_estimator_rules').select('kind,rules,plan_id').eq('effective_month',month+'-01').order('approved_at',{ascending:false});
 if(error)throw error;
 const result={};
 for(const row of data)if(!result[row.kind])result[row.kind]={id:row.plan_id,params:validateRules(row.kind,row.rules.parameters)};
 return result;
}

// Non-publishing preview. The caller must link by exact UID and establish
// employer eligibility separately; an Elevate login is not proof of eligibility.
function calculateBonusDraft({row,period,plan}={}){
 const fail=reason=>({status:'blocked',reason});
 const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&
  Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
 if(!date(period?.start)||!date(period?.end)||period.start>period.end||
    period.start!==period.end.slice(0,7)+'-01')return fail('verified_mtd_report_required');
 if(!date(plan?.month)||plan.month!==period.start)return fail('same_month_rules_required');
 let rules;
 try{rules=validateRules('bonus',plan.parameters);}catch{return fail('invalid_bonus_rules');}
 // A numeric kicker in the current stored plan does not verify its eligibility
 // terms. Do not apply the old calculator’s extra FirstNet gate by assumption.
 if(plan.kickerQualification!=='target_one_all_eight_and_htp')return fail('kicker_terms_unverified');
 const tier=/^tier\s+([1-4])$/i.exec(String(row?.tier??'').trim());
 if(!tier)return fail('store_tier_required');
 const values=row.bonus_actuals??{},keys=['Apo','Voice','Internet','Opp','Cru','Protection','Next','Events'];
 const missing=[...keys,'Fn','Htp'].filter(k=>!Number.isFinite(values[k])||k!=='Apo'&&values[k]<0||
  ['Voice','Internet','Opp','Cru','Events','Fn'].includes(k)&&!Number.isSafeInteger(values[k]));
 if(missing.length)return {...fail('required_ranker_actuals_missing'),missing};
 const totals={};
 let points=0,hitAllFirst=true;
 const eligibleByOpp=values.Opp>=rules.minimumOpp;
 for(const key of keys){
  const m=rules.metrics[key],thresholds=m.targets[Number(tier[1])-1],actual=values[key];
  let earned=-(m.miss||0);
  thresholds.forEach((t,i)=>{if(actual>=t)earned=m.points[i];});
  hitAllFirst&&=actual>=thresholds[0];
  if(key==='Cru'&&values.Fn<rules.firstNetMinimum)earned-=rules.firstNetDeduction;
  if(key==='Protection'&&values.Htp<rules.htpMinimum)earned-=rules.htpDeduction;
  totals[key]=eligibleByOpp?earned:0;
  points+=totals[key];
 }
 const base=Math.round(Math.max(0,points*rules.dollarsPerPoint)*100)/100;
 const kicker=eligibleByOpp&&hitAllFirst&&values.Htp>=rules.htpMinimum?rules.kicker:0;
 return {status:'estimate_only',eligibility:'not_verified',points,base,kicker,
  total:Math.round((base+kicker)*100)/100,metricPoints:totals};
}

// Build a private review batch from one workbook. Never reuse a name, older
// plan, or another rep’s row to fill a missing match. Does not write estimates.
function prepareBonusDrafts({report,plan,profiles}={}){
 if(report?.type!=='rsc_ranker'||report.status!=='approved'||!report.metricsVerified||
    !Array.isArray(report.rows)||!Array.isArray(profiles))return {status:'blocked',reason:'approved_ranker_required'};
 const uid=v=>String(v??'').trim().toUpperCase();
 const byUid=new Map(),accounts=new Map();
 for(const row of report.rows){
  const key=uid(row?.uid);
  if(/^[A-Z0-9]{4,20}$/.test(key))byUid.set(key,[...(byUid.get(key)??[]),row]);
 }
 for(const account of profiles){
  const key=uid(account?.att_uid);
  if(account?.active===true&&/^[A-Z0-9]{4,20}$/.test(key))accounts.set(key,[...(accounts.get(key)??[]),account]);
 }
 const entries=[];
 for(const [key,rows] of byUid){
  const matched=accounts.get(key)??[];
  if(rows.length!==1||matched.length!==1){
   entries.push({uid:key,status:'blocked',reason:rows.length!==1?'duplicate_ranker_uid':matched.length?'duplicate_account_uid':'no_active_account'});
   continue;
  }
  entries.push({employeeId:matched[0].user_id,...calculateBonusDraft({row:rows[0],period:report.period,plan})});
 }
 return {status:'preview_only',entries};
}
