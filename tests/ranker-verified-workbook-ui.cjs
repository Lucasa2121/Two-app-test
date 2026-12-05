const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright-core');
const sp=require('@sparticuz/chromium').default??require('@sparticuz/chromium');
const reportCode=path.join(__dirname,'..','reports.js');
const labels=['Acc Profit Per Opp','PSTPD Voice Acts','Internet Sales Cnt','Opp Pstpd Cnt','CRU Voice Pstpd GA CT','Premium Out of Store Event Sales - PPV/Fiber/AIA','FirstNet GA'];
function parts(fixture){
 const inline=(a,value)=>'<c r="'+a+'" t="inlineStr"><is><t>'+value.replace(/&/g,'&amp;')+'</t></is></c>';
 const num=(a,value)=>'<c r="'+a+'"><v>'+value+'</v></c>';
 const row=(...fields)=>'<row>'+fields.join('')+'</row>';
 const sheet=(...rows)=>'<worksheet><sheetData>'+rows.join('')+'</sheetData></worksheet>';
 const name=['SPR Data','CW Rep Ranking','My Results Rep Data'];
 const rateRows=[[1674,'0'],[3487,'0.82'],[3491,'0.1'],[3493,fixture.missing?'':'0.91']];
 if(fixture.duplicate)rateRows.push([1674,'0.9']);
 if(fixture.badNumber)rateRows[1]=[3487,'unknown'];
 const uid=fixture.uid||'zz12345';
 return {
  'xl/workbook.xml':'<workbook xmlns:r="urn:example"><sheets>'+name.map((n,i)=>'<sheet name="'+n+'" r:id="rId'+i+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships>'+name.map((n,i)=>'<Relationship Id="rId'+i+'" Target="worksheets/sheet'+i+'.xml"/>').join('')+'</Relationships>',
  'xl/worksheets/sheet0.xml':sheet(row(inline('A1',fixture.period||'12/1/2026 - 12/5/2026'))),
  'xl/worksheets/sheet1.xml':sheet(
   row(...labels.map((label,i)=>inline(String.fromCharCode(65+i)+'1',fixture.badHeader&&i===3?'Not the verified Opportunities field':label))),
   row(inline('H2','ATT UID'),inline('I2','Location Name'),inline('J2','Employee Name'),inline('K2','Roster Location Name'),inline('L2','Location Tier')),
   row(...[32,19,7,76,0,4,0].map((value,i)=>num(String.fromCharCode(65+i)+'3',value)),
    inline('H3',uid),inline('I3','#306 Cherrydale Point Store'),inline('J3','Synthetic Rep'),inline('K3','Cherrydale Point Store'),inline('L3','Tier 3'))),
  'xl/worksheets/sheet2.xml':sheet(row(inline('G1','ATTUID'),inline('J1','KPI ID'),inline('K1',fixture.otherMonth?'Nov 2026 Actual':'Dec 2026 Actual')),
   ...rateRows.map(([id,value],i)=>row(inline('G'+(2+i),uid),num('J'+(2+i),id),num('K'+(2+i),value))))
 };
}
(async()=>{
 const browser=await chromium.launch({args:sp.args,executablePath:await sp.executablePath()});
 try{
  const page=await browser.newPage();
  await page.addScriptTag({path:reportCode});
  const verify=async fixture=>page.evaluate(async data=>{
   const encoder=new TextEncoder(),decoder=new TextDecoder();
   window.fflate={unzipSync:()=>Object.fromEntries(Object.entries(data).map(([key,xml])=>[key,encoder.encode(xml)])),
    strFromU8:bytes=>decoder.decode(bytes)};
   const report=await inspectRankerWorkbook(new File(['fixture'],'ranker.xlsx'));
   return verifiedRankerIntake(report,'2026-12-05');
  },parts(fixture));
  const clean=await verify({});
  assert.deepEqual(clean.diagnostics,[]);
  assert.equal(clean.start,'2026-12-01');assert.equal(clean.end,'2026-12-05');
  assert.deepEqual(clean.rows[0].rates,{csat:0,protAdv:.82,htpAr:.1,nextUp:.91});
  assert.equal(clean.rows[0].uid,'ZZ12345');
  assert.equal(clean.rows[0].bonus_actuals.Cru,0);
  assert.equal(clean.rows[0].bonus_actuals.Next,91);
  assert.equal(clean.rows[0].bonus_home_store_confirmed,true);
  const missing=await verify({missing:true});
  assert.deepEqual(missing.diagnostics,[]);
  assert.equal(missing.incomplete,1);
  assert.equal(missing.rows[0].rates.nextUp,null);
  assert.equal(missing.rows[0].bonus_actuals.Next,undefined);
  for(const [fixture,issue] of [[{duplicate:true},/Repeated rate/],[{badNumber:true},/Invalid protAdv/],[{badHeader:true},/bonus column/],
   [{uid:'unexpected uid'},/invalid.*UID/],[{otherMonth:true},/has no unique Dec 2026 Actual/],
   [{period:'11/1/2026 - 11/30/2026'},/current-month-to-date/],
   [{period:'12/1/2026 - 12/5/2026 or 12/1/2026 - 12/4/2026'},/conflicting report periods/]]){
   const result=await verify(fixture);
   assert.match(result.diagnostics.join(' '),issue);
   assert.equal(result.rows,undefined,'conflicted workbook must not provide posting rows');
  }
  console.log('Browser OOXML parser: clean Ranker/zero, blanks, duplicate and invalid rates, malformed UID, headers, and dates passed.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1;});
