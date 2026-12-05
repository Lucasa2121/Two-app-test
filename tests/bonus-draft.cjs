const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),load=f=>fs.readFileSync(path.join(root,f),'utf8');
const ctx=vm.createContext({});vm.runInContext(load('reports.js')+'\n'+load('estimator.js'),ctx);
const make=vm.runInContext('rankerBonusActuals',ctx),calculate=vm.runInContext('calculateBonusDraft',ctx);
const labels={a:'Acc Profit Per Opp',b:'PSTPD Voice Acts',c:'Internet  Sales Cnt',d:'Opp Pstpd Cnt',e:'CRU Voice Pstpd GA CT',f:'Premium Out of Store Event Sales - PPV/Fiber/AIA',g:'FirstNet GA',other:'Internet Sales Cnt Trending'};
const source={a:'38',b:'35',c:'11',d:'85',e:'12',f:'4',g:'0',other:'99'};
const actuals=make(labels,source,{protAdv:.90,nextUp:.90,htpAr:.08});
assert.equal(actuals.Internet,11);assert.equal(actuals.Htp,8);assert.equal(actuals.Fn,0);
assert.equal(make({...labels,duplicate:'Internet Sales Cnt'},source,{}).Internet,undefined);
assert.equal(make(labels,{...source,g:''},{}).Fn,undefined);
assert.equal(make(labels,source,{htpAr:null}).Htp,undefined);
const repeat=a=>[a,a,a,a], metric=(targets,points,miss=0)=>({targets:repeat(targets),points,miss});
const parameters={minimumOpp:12,dollarsPerPoint:7,kicker:90,firstNetMinimum:1,firstNetDeduction:3,htpMinimum:7,htpDeduction:6,metrics:{
 Apo:metric([10,20,30],[2,4,6],1), Voice:metric([15,20,30],[2,4,8],2),
 Internet:metric([2,4,8],[1,3,6]),Opp:metric([25,45,70],[2,4,6]),Cru:metric([2,4,8],[1,2,4]),
 Protection:metric([70,80],[2,4]),Next:metric([70,80],[1,3]),Events:metric([1,2,3],[0,1,3],1)
}};
const plan={month:'2026-11-01',parameters,kickerQualification:'target_one_all_eight_and_htp'};
const period={start:'2026-11-01',end:'2026-11-16'};
const draft=(v,opts={})=>calculate({row:{tier:'Tier 4',bonus_actuals:v},period,plan,...opts});
assert.equal(draft({...actuals,Fn:1}).points,40);
assert.equal(draft({...actuals,Fn:1}).total,370);
assert.equal(draft(actuals).points,37);assert.equal(draft(actuals).kicker,90);
assert.equal(draft({...actuals,Htp:6.99}).kicker,0);
assert.equal(draft({...actuals,Opp:11}).base,0);
assert.equal(draft({...actuals,Next:undefined}).reason,'required_ranker_actuals_missing');
assert.equal(draft(actuals,{plan:{...plan,month:'2026-12-01'}}).reason,'same_month_rules_required');
assert.equal(draft(actuals,{plan:{...plan,kickerQualification:undefined}}).reason,'kicker_terms_unverified');
assert.equal(draft(actuals,{period:{...period,start:'2026-11-06'}}).reason,'verified_mtd_report_required');
assert.equal(draft(actuals).eligibility,'not_verified');
console.log('Bonus draft: actuals and rates, approved month matching, tiers, gates, and missing inputs passed.');
const prepare=vm.runInContext('prepareBonusDrafts',ctx);
const row={uid:'ZZ0001',tier:'Tier 4',bonus_actuals:actuals};
const report={type:'rsc_ranker',status:'approved',metricsVerified:true,period,rows:[row]};
const profiles=[{user_id:'rep-a',active:true,att_uid:'zz0001'}];
assert.equal(prepare({report,plan,profiles}).entries[0].employeeId,'rep-a');
assert.equal(prepare({report:{...report,status:'pending'},plan,profiles}).reason,'approved_ranker_required');
assert.equal(prepare({report:{...report,rows:[row,row]},plan,profiles}).entries[0].reason,'duplicate_ranker_uid');
assert.equal(prepare({report,plan,profiles:[]}).entries[0].reason,'no_active_account');
assert.equal(prepare({report,plan,profiles:[...profiles,{...profiles[0],user_id:'rep-b'}]}).entries[0].reason,'duplicate_account_uid');
console.log('Bonus draft batch: approved Ranker and unique active UID only; no publication.');
