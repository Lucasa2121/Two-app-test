const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const src=n=>fs.readFileSync(path.join(root,n),'utf8');
const admin=src('admin.html');
const utils=admin.slice(admin.indexOf('function reportNumber('),admin.indexOf('// Only this verified export layout'));
const ctx=vm.createContext({});
vm.runInContext(utils+src('estimator.js')+src('payout-rules.js'),ctx);
const asPage=rows=>rows.flatMap((row,i)=>row.map(([x,text])=>({text,x,y:850-i*10})));
const raster=lines=>[asPage(lines.map(s=>[[20,s]]))];
const commSections=['Postpaid Gross Voice Activations','CRU Postpaid Voice Activations','Entertainment','Upgrades','Strategic Products',
 'AT&T OneConnect: Your Online Store Only','Prepaid Voice Activations','Protection Sales','Seller Spiffs'];
function commission(){
 const rows=[[[20,'Cellular World Commission']],[[20,'January 2027']],[[415,'Pay Period'],[495,'Pay Date']],
 [[402,'12/20/26 - 01/02/27'],[495,'01/15/27']],[[402,'01/03/27 - 01/16/27'],[495,'01/29/27']],
 [[402,'01/17/27 - 01/30/27'],[495,'02/12/27']]];
 for(const [i,n] of [5,3,10,3,4,3,6,4,3].entries()){
  rows.push([[20,commSections[i]],[300,'Commission Payout']]);
  for(let j=0;j<n;j++)rows.push([[20,'Disposable fixed rate '+i+' #'+j],[300,'$10.00']]);
 }
 rows.push([[20,'Accessory APO'],[300,'Commission Payout']],[[20,'There is no accessory commission on Apple Branded Accessories.']],[[20,'Category'],[300,'10% of Gross Profit']]);
 return rows;
}
function bonus(max){
 const source=[
 'January 2027 Performance Bonus Details',
 'Maximum points available is '+max+' which is equal to $'+max*15+'.00*',
 'BonusMetric Tier Target1 Pts1 Target2 Pts2 Target3 Pts3 DNMM Source'
 ];
 for(const [name,n] of [['APO - $',3],['Postpaid Voice GA Cnt',3],['Internet',3],['Opp Postpaid Count',3],
   ['CRU Voice Pstpd GA',3],['Protection Attch Rt',2],['NextUp Mix',2],['Prem Out of Store Event Sales',3]]){
  source.push(name+' Points '+(n===3?'5 10 15':'5 10'));
  for(let tier=1;tier<=4;tier++)source.push(name+' Tier '+tier+' '+(n===3?'2 $75.00 4 $150.00 6 $225.00':'85% $75.00 90% $150.00')+' 0 System');
 }
 return [...source,'$ / Point $15','Total Max Pts 110','Total Max Bonus $1,650','Elite 8 Participation Kicker $300',
 'Sellers must achieve a minimum of 20 Opp Postpaid Cnt to earn a bonus.',
 'Must have at least 1 FirstNet GA to qualify.',
 'If 1 FirstNet GA is not sold 5 Points will be deducted from CRU.',
 'Sellers must achieve a minimum of 8% HTP Tot Feat Att Rt.',
 'If 8% is not achieved 10 Points will be deducted from Protection.'];
}
const c=ctx.parsePayoutRules('commission',[asPage(commission())]);
assert.equal(c.month,'2027-01');assert.equal(c.parameters.length,41);assert.equal(c.payrollCalendar[0].payDate,'2027-01-15');
const bad=commission();bad[4][0][1]='01/04/27 - 01/16/27';
assert.throws(()=>ctx.parsePayoutRules('commission',[asPage(bad)]),/incomplete, overlapping, or invalid/);
const b=ctx.parsePayoutRules('bonus',raster(bonus(110)));
assert.equal(b.month,'2027-01');assert.equal(b.parameters.minimumOpp,20);assert.equal(b.parameters.metrics.Next.targets[3][1],90);
assert.throws(()=>ctx.parsePayoutRules('bonus',raster(bonus(155))),/overview maximum 155 points; detailed table maximum 110 points/);
const altered=bonus(110);altered[altered.findIndex(s=>s==='Internet Points 5 10 15')]='Internet Points 4 10 15';
assert.throws(()=>ctx.parsePayoutRules('bonus',raster(altered)),/point legend and tier table disagree/);
console.log('Rules PDFs: valid commission/calendar and bonus tiers, malformed pay dates and conflicting rules blocked.');
