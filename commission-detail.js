'use strict';

function parseDatedCommissionReport(pages){
 const bad=message=>{throw Error(message+' Nothing was posted.');};
 const content=pages.flatMap(page=>pdfRows(page).map(r=>r.cells));
 const flattened=c=>c.map(v=>v.text).join(' ');
 const title=content.slice(0,12).map(flattened).filter(s=>/^Employee Commission Detail\b/i.test(s));
 if(title.length!==1)bad('Expected one Employee Commission Detail report and date range.');
 const period=periodIn(title[0]);
 if(period.length!==2||period[0]>period[1]||Date.parse(period[1])-Date.parse(period[0])>35*86400000)
  bad('Commission detail period is missing or exceeds 36 days.');
 const header=content.find(c=>['Date','Qty','Commission'].every(x=>c.some(v=>v.text===x)));
 if(!header)bad('The report date, quantity and commission columns were not found.');
 const col=x=>header.find(v=>v.text===x).x;
 const dateX=col('Date'),quantityX=col('Qty'),amountX=col('Commission');
 const cents=s=>{
  if(!/^(?:-?\$\d[\d,]*\.\d{2}|\(\$\d[\d,]*\.\d{2}\))$/.test(s))bad('An invalid dollar amount was found.');
  const sign=s.startsWith('(')||s.startsWith('-')?-1:1;
  const n=Number(s.replace(/[^\d]/g,''));
  if(!Number.isSafeInteger(n))bad('A commission amount is outside the supported range.');
  return sign*n;
 };
 function iso(s){
  const [m,d,y]=s.split('/').map(Number),p=new Date(Date.UTC(y,m-1,d));
  if(p.getUTCFullYear()!==y||p.getUTCMonth()!==m-1||p.getUTCDate()!==d)bad('A transaction has an invalid date.');
  return p.toISOString().slice(0,10);
 }
 const roster=[],seen=new Set();
 let location=false,group=0,groupUnits=0,groupRows=0,total=0,totalUnits=0,days={},rows=0;
 for(const c of content.slice(content.indexOf(header)+1)){
  const loc=c.find(x=>/^Location:/i.test(x.text));
  if(loc){if(!/^Location:\s*Cherrydale Point$/i.test(loc.text))bad('The report includes a different or unverifiable location.');location=true;}
  const date=c.filter(v=>v.x>=dateX-12&&v.x<=dateX+35&&/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v.text));
  const amounts=c.filter(v=>v.x>=amountX-13&&/^[-(]?\$/.test(v.text));
  const employee=c.find(v=>/^Employee Totals:/i.test(v.text));
  if(!date.length&&!amounts.length&&!employee)continue;
  if(amounts.length!==1||date.length>1)bad('A transaction or subtotal is missing a single verifiable commission amount.');
  const value=cents(amounts[0].text);
  const units=c.filter(v=>v.x>=quantityX-12&&v.x<=quantityX+28&&/^-?\d+$/.test(v.text));
  if(units.length!==1)bad('A transaction or subtotal is missing its printed quantity.');
  const q=Number(units[0].text);
  if(employee){
   const name=employee.text.replace(/^Employee Totals:\s*/i,'').trim();
   const key=name.toLowerCase().replace(/\s+/g,' ');
   if(!name||seen.has(key)||!rows||groupRows||total!==value||totalUnits!==q)bad('An employee subtotal does not reconcile to all of its dated lines.');
   seen.add(key);roster.push({name,amount_cents:total,days});group=0;groupUnits=0;total=0;totalUnits=0;rows=0;days={};location=false;
  }else if(date.length){
   if(!location)bad('A dated transaction appears before a verified store location.');
   const day=iso(date[0].text);
   if(day<period[0]||day>period[1])bad('A transaction falls outside the report date range.');
   days[day]=(days[day]||0)+value;
   rows++;groupRows++;group+=value;groupUnits+=q;total+=value;totalUnits+=q;
  }else{
   if(!groupRows||group!==value||groupUnits!==q)bad('An undated amount does not match the preceding transaction subtotal.');
   group=0;groupUnits=0;groupRows=0;
  }
 }
 if(!roster.length||rows||groupRows)bad('The final employee subtotal is missing.');
 return {start:period[0],end:period[1],roster};
}
