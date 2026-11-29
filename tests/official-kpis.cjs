const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const repo = path.join(__dirname, '..');

for (const app of ['admin.html','employee.html']) {
  const current = fs.readFileSync(path.join(repo,app),'utf8');
  const original = execFileSync('git',['show','33e57c3:'+app],{cwd:repo,encoding:'utf8'});
  function protectedCode(source) {
    const config = source.match(/(?:let|const) KPI_CONFIG\s*=\s*\[[\s\S]*?\];/)[0];
    const status = source.match(/function statusFor\([^\n]+/)[0];
    const compute = source.match(/function compute\([^\n]+/)[0];
    return [config,status,compute].join('\n');
  }
  assert.equal(protectedCode(current), protectedCode(original));
  if(app==='employee.html')assert.equal(current.match(/const overall=counts\.red[^;]+;/)[0],original.match(/const overall=counts\.red[^;]+;/)[0]);
  const run = vm.runInNewContext(protectedCode(current)+'\ncompute');
  for(const shifts of [0,.5,1,4,6,8,24,60]){
    for(const ratio of [0,.74,.75,.99,1,1.5]){
      const targets=run(shifts,{}),actuals=Object.fromEntries(targets.map(r=>[r.key,r.target*ratio]));
      const rows=run(shifts,actuals);assert.equal(rows.length,7);
      for(const row of rows){
        assert.ok(Number.isFinite(row.adjusted));
        if(ratio>=1)assert.equal(row.status.code,'green');
      }
    }
  }
  console.log(app+' protected calculations passed');
}
