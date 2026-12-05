'use strict';

// Supported exports are the dated Cellular World commission schedule and the
// detailed, four-tier performance bonus table. Any ambiguity stops activation.
function parsePayoutRules(kind,pages){
 const problem=message=>{throw Error(message+' No rules were changed.');};
 const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
 const lines=pages.flatMap(page=>pdfRows(page).map(r=>r.cells));
 const asText=c=>c.map(x=>x.text).join(' ').replace(/\s+/g,' ').trim();
 const all=lines.map(asText);
 const title=kind==='bonus'
  ? all.map(x=>x.match(/^(\w+)\s+(20\d{2})\s+Performance Bonus Details$/i)).filter(Boolean)
  : all.map(x=>x.match(/^(\w+)\s+(20\d{2})(?:\s+following the Payroll Schedule)?$/i)).filter(Boolean);
 const effective=new Set(title.map(m=>months.includes(m[1].toLowerCase())?m[2]+'-'+String(months.indexOf(m[1].toLowerCase())+1).padStart(2,'0'):null));
 if(effective.size!==1||effective.has(null))problem('Could not identify one effective month from the document heading.');
 const [month]=effective;
 const num=v=>Number(String(v).replace(/[$,%\s]/g,''));
 if(kind==='commission'){
  if(!all.some(s=>/^Cellular World Commission\b/i.test(s)))problem('Choose a Cellular World Commission Rules PDF.');
  const heading=lines.find(c=>c.some(x=>/^Pay Period$/i.test(x.text))&&c.some(x=>/^Pay Date$/i.test(x.text)));
  if(!heading)problem('The pay-period and pay-date table was not found.');
  const right=heading.find(c=>/^Pay Period$/i.test(c.text)).x-35;
  const payRows=lines.map(c=>asText(c.filter(x=>x.x>=right)));
  const rateRows=lines.map(c=>c.filter(x=>x.x<right));
  const iso=s=>{
   const [m,d,y]=s.split('/').map(Number),year=y<100?2000+y:y;
   const date=new Date(Date.UTC(year,m-1,d));
   if(date.getUTCFullYear()!==year||date.getUTCMonth()!==m-1||date.getUTCDate()!==d)problem('Invalid date in the payroll calendar.');
   return date.toISOString().slice(0,10);
  };
  const calendar=[];
  for(const row of payRows){
   const re=/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[-–—]\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(\d{1,2}\/\d{1,2}\/\d{2,4})$/;
   const m=row.match(re);
   if(m)calendar.push({start:iso(m[1]),end:iso(m[2]),payDate:iso(m[3])});
   else if(/\d+\/\d+\/\d+/.test(row))problem('A payroll row could not be read completely.');
  }
  calendar.sort((a,b)=>a.start.localeCompare(b.start));
  const gap=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
  if(calendar.length<2||calendar.some((p,i)=>gap(p.end,p.start)!==13||gap(p.payDate,p.end)<0||gap(p.payDate,p.end)>28||
    (i&&(gap(p.start,calendar[i-1].end)!==1||p.payDate<=calendar[i-1].payDate))))problem('The payroll calendar has an incomplete, overlapping, or invalid period.');
  if(!calendar.some(p=>p.start.slice(0,7)<=month&&p.end.slice(0,7)>=month))problem('The payroll calendar does not cover the effective month.');
  const counts=Array(9).fill(0),rates=[];
  const sections=[/^Postpaid Gross Voice Activations/i,/^CRU Postpaid Voice Activations/i,/^Entertainment/i,/^Upgrades/i,/^Strategic Products/i,/^AT&T OneConnect: Your Online Store Only/i,/^Prepaid Voice Activations/i,/^Protection Sales/i,/^Seller Spiffs/i];
  let section=-1;
  for(const cells of rateRows){
   const s=asText(cells),n=sections.findIndex(p=>p.test(s)&&/Commission Payout$/i.test(s));
   if(n>=0){section=n;continue;}
   if(/^Accessory APO\b/.test(s)){section=-1;continue;}
   const last=cells.at(-1);
   if(section<0||!last||!/^\$\d[\d,]*\.\d{2}$/.test(last.text)||cells.length<2)continue;
   const name=asText(cells.slice(0,-1));
   if(!name||/^\*|^Note:/.test(name))continue;
   rates.push([name,num(last.text)]);counts[section]++;
  }
  if(counts.some((n,i)=>n!==[5,3,10,3,4,3,6,4,3][i])||new Set(rates.map(r=>r[0])).size!==rates.length)
   problem('The fixed-rate commission table does not match the supported layout.');
  // The existing estimator accepts fixed amounts. Preserve the separately
  // documented accessory rule as reference metadata; do not turn it into a flat rate.
  const accessory=[...new Set(all.flatMap(s=>[...s.matchAll(/(\d+(?:\.\d+)?)% of Gross Profit/gi)].map(m=>Number(m[1]))))];
  if(accessory.length!==1||!all.some(s=>/There is no accessory commission on Apple Branded Accessories/i.test(s)))
   problem('The accessory commission rule is missing, ambiguous, or unsupported.');
  return {month,parameters:validateRules(kind,rates),payrollCalendar:calendar,accessoryPct:accessory[0]};
 }
 if(kind!=='bonus')problem('Unknown rule document type.');
 const joined=all.join(' ');
 function unique(re,label){
  const seen=[...new Set([...joined.matchAll(re)].map(m=>num(m[1])))];
  if(seen.length!==1||!Number.isFinite(seen[0]))problem('Missing or conflicting '+label+' in the bonus PDF.');
  return seen[0];
 }
 const tableStarts=all.findIndex(s=>/BonusMetric.*Tier.*Target1.*Pts1.*Target2.*Pts2.*Target3.*Pts3.*DNMM/i.test(s));
 if(tableStarts<0)problem('The four-tier bonus table was not found.');
 const prose=unique(/Maximum points available is\s+([\d,\s]+?)\s+which is equal/gi,'maximum points in the overview');
 const tableMax=unique(/Total Max Pts\s+([\d,]+)/gi,'maximum points in the detailed table');
 if(prose!==tableMax)problem('Bonus PDF conflict: overview maximum '+prose+' points; detailed table maximum '+tableMax+' points.');
 const price=unique(/\$\s*\/\s*Point\s+\$([\d,.]+)/gi,'dollars per point');
 const statedMaximum=unique(/Total Max Bonus\s+\$([\d,.]+)/gi,'base maximum dollars');
 const overviewMaximum=unique(/Maximum points available is\s+[\d,\s]+?\s+which is equal to\s+\$\s*([\d,.\s]+?)(?=\s*\*|\s+Minimum)/gi,'overview maximum dollars');
 if(!price||statedMaximum!==tableMax*price||overviewMaximum!==statedMaximum)problem('The stated bonus maximum does not match the point value.');
 const minimumOpp=unique(/minimum of\s+([\d,]+)\s+Opp Postpaid Cnt to earn a bonus/gi,'opportunity minimum');
 const kicker=unique(/Elite 8 Participation Kicker(?:\s+3)?\s+\$([\d,.]+)/gi,'Elite 8 kicker');
 const firstNetMinimum=unique(/at least\s+(\d+)\s+FirstNet GA to qualify/gi,'FirstNet minimum');
 const firstNetDeduction=unique(/not sold\s+(\d+)\s+Points[^.]*deducted from CRU/gi,'FirstNet deduction');
 const htpMinimum=unique(/minimum of\s+(\d+(?:\.\d+)?)%\s+HTP Tot Feat Att Rt/gi,'HTP minimum');
 const htpDeduction=unique(/is not achieved\s+(\d+)\s+Points[^.]*deducted from Protection/gi,'HTP deduction');
 const metricNames={Apo:/^APO\s*-\s*\$/i,Voice:/^Postpaid Voice GA Cnt/i,Internet:/^Internet$/i,Opp:/^Opp Postpaid Count\s*\d?$/i,Cru:/^CRU Voice Pstpd GA/i,Protection:/^Protection Attch Rt/i,Next:/^NextUp Mix/i,Events:/^Prem Out of Store Event Sales$/i};
 const metrics={}, legends={};
 for(const line of all.slice(tableStarts+1)){
  const pointRow=line.match(/^(.+?)\s+Points\s+([\d\s-]+)$/i);
  if(pointRow){
   const label=pointRow[1].replace(/\s*\(KPI \d+\)\s*$/i,'');
   const key=Object.keys(metricNames).find(k=>metricNames[k].test(label));
   const points=pointRow[2].trim().split(/\s+/).map(Number);
   if(key){if(legends[key])problem('Duplicate point legend for '+key+'.');const miss=points.at(-1)<0?-points.pop():0;legends[key]={points,miss};}
  }
  const m=line.match(/^(.+?)\s+Tier\s+([1-4])\s+(.+?)\s+(System|MyResults)$/i);
  if(!m)continue;
  const key=Object.keys(metricNames).find(k=>metricNames[k].test(m[1]));
  if(!key)problem('Unexpected bonus metric in the tier table.');
  const words=m[3].split(/\s+/);
  const expectedLen=(key==='Protection'||key==='Next')?5:7;
  if(words.length!==expectedLen||words.some(x=>!(/^-?\$?\d[\d,]*(?:\.\d+)?%?$/.test(x))))problem('Incomplete tier thresholds for '+key+'.');
  const thresholds=[],pts=[];
  for(let i=0;i<words.length-1;i+=2){
   if(!/^\$[\d,.]+$/.test(words[i+1]))problem('Unreadable point amount for '+key+'.');
   thresholds.push(num(words[i]));pts.push(num(words[i+1])/price);
  }
  if(!pts.every(Number.isInteger))problem('A bonus amount does not align with the stated point value.');
  const obj=metrics[key]||={points:pts,targets:[null,null,null,null],miss:Math.abs(num(words.at(-1)))/price};
  const tier=Number(m[2])-1;
  if(obj.targets[tier]||pts.some((x,i)=>x!==obj.points[i])||Math.abs(num(words.at(-1)))/price!==obj.miss)
   problem('Tier point values or penalties are inconsistent for '+key+'.');
  obj.targets[tier]=thresholds;
 }
 const names=Object.keys(metricNames);
 if(names.some(k=>!metrics[k]||metrics[k].targets.some(t=>!t)))problem('Some bonus tiers are missing.');
 for(const key of names){const legend=legends[key],metric=metrics[key];
  if(!legend||legend.miss!==metric.miss||legend.points.length!==metric.points.length||legend.points.some((v,i)=>v!==metric.points[i]))problem('The point legend and tier table disagree for '+key+'.');
 }
 const points=names.reduce((sum,k)=>sum+metrics[k].points.at(-1),0);
 if(points!==tableMax)problem('The maximum summed from the tier table does not match the stated maximum.');
 const parameters=validateRules(kind,{minimumOpp,dollarsPerPoint:price,kicker,metrics,firstNetMinimum,firstNetDeduction,htpMinimum,htpDeduction});
 const qualification=/Elite 8 Participation Kicker Definition: When a seller hits Target 1 on all 8 metrics they will earn a \$[\d,.]+ kicker\. The HTP Qualifi?er Must be hit for Payout\./i.test(joined);
 return {month,parameters,...(qualification?{kickerQualification:'target_one_all_eight_and_htp'}:{})};
}
