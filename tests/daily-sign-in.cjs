const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const shell=fs.readFileSync(path.join(__dirname,'../shell.js'),'utf8');
const session=fs.readFileSync(path.join(__dirname,'../session.js'),'utf8');
const storeDayCode=session.slice(session.indexOf('function storeDay('),session.indexOf('// In a standalone dashboard'));
const helperCode=shell.slice(shell.indexOf('function sessionClaims('),shell.indexOf('function watchDailySession('));
const storage=new Map();
const localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
function SlashedDateTimeFormat(locale,options){
  const real=new Intl.DateTimeFormat(locale,options);
  return {
    // Make consuming a localized string produce month/day/year.
    format:date=>new Intl.DateTimeFormat('en-US',options).format(date),
    formatToParts:date=>real.formatToParts(date).reverse()
  };
}
const fixture=vm.runInNewContext(storeDayCode+helperCode+'\n({storeDay,sessionDayStamp,nextEasternDateChange})',
  {atob,localStorage,dailyStampKey:'day',Intl:{DateTimeFormat:SlashedDateTimeFormat}});
const token=(id,time,iat)=>({access_token:'fixture.'+Buffer.from(JSON.stringify({
  session_id:id,amr:time?[{method:'password',timestamp:Date.parse(time)/1000}]:undefined,iat
})).toString('base64url')+'.fixture'});
const user={id:'test-user',last_sign_in_at:'2026-12-02T15:00:00Z'};
assert.equal(fixture.sessionDayStamp(user,token('old','2026-12-02T04:59:32Z',Date.parse('2026-12-02T16:00:00Z')/1000)).day,'2026-12-01');
assert.equal(fixture.sessionDayStamp(user,token('old',null)).day,'2026-12-01','Refresh and other-device sign-ins do not reset the local session day');
assert.equal(fixture.sessionDayStamp(user,token('fresh','2026-12-02T05:00:00Z')).day,'2026-12-02');
assert.equal(fixture.sessionDayStamp(user,token('legacy',null)).day,'2026-12-02');
for(const [from,expected] of [
  ['2026-12-02T04:59:50Z','2026-12-02T05:00:00Z'],
  ['2027-01-01T04:59:59.997Z','2027-01-01T05:00:00Z'],
  ['2026-08-13T03:59:50Z','2026-08-13T04:00:00Z'],
  ['2026-03-08T05:00:00Z','2026-03-09T04:00:00Z'],
  ['2026-11-01T04:00:00Z','2026-11-02T05:00:00Z']
])assert.equal(new Date(fixture.nextEasternDateChange(new Date(from))).toISOString(),new Date(expected).toISOString());
assert.equal(fixture.storeDay(new Date('2027-01-01T04:59:59Z')),'2026-12-31');
assert.equal(fixture.storeDay(new Date('2027-01-01T05:00:00Z')),'2027-01-01');
assert.equal(fixture.storeDay(new Date('2026-11-02T04:59:59Z')),'2026-11-01');
assert.equal(fixture.storeDay(new Date('2026-03-09T04:00:00Z')),'2026-03-09');
const versions=new Set();
for(const page of ['admin.html','employee.html','index.html']){
  const markup=fs.readFileSync(path.join(__dirname,'..',page),'utf8');
  const version=markup.match(/session\.js\?v=([^"]+)/)?.[1];
  assert.ok(version,'Session helper must be versioned in '+page);
  versions.add(version);
  assert.doesNotMatch(markup,/en-CA/);
}
assert.equal(versions.size,1,'Use the same session helper version in all three entry points');
console.log('Daily sign-in keeps the original browser session date and respects Eastern midnight through both DST changes.');
