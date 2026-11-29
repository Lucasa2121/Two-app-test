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
