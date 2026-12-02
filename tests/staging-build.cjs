const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const original=/nrysdyykkqpsxefmoibt\.supabase\.co/;
const stage='http://127.0.0.1:54321', key='sb_publishable_isolated_fixture';
const base={...process.env,ELEVATE_BUILD_TARGET:'',ELEVATE_STAGING_SUPABASE_URL:'',ELEVATE_STAGING_SUPABASE_PUBLISHABLE_KEY:''};
const build=(env)=>spawnSync(process.execPath,['scripts/build-test.mjs'],{cwd:root,env:{...base,...env},encoding:'utf8'});
const staged={ELEVATE_BUILD_TARGET:'staging',ELEVATE_STAGING_SUPABASE_URL:stage,ELEVATE_STAGING_SUPABASE_PUBLISHABLE_KEY:key};
for(const env of [
 {ELEVATE_BUILD_TARGET:'staging'},
 {...staged,ELEVATE_STAGING_SUPABASE_URL:'https://nrysdyykkqpsxefmoibt.supabase.co'},
 {...staged,ELEVATE_STAGING_SUPABASE_URL:'https://user:pass@sample.supabase.co'},
 {...staged,ELEVATE_STAGING_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixtures_are_rejected'},
 {...staged,ELEVATE_BUILD_TARGET:''}
])assert.notEqual(build(env).status,0,JSON.stringify(env));
const shared=build({});assert.equal(shared.status,0,shared.stderr);
const stageResult=build(staged);assert.equal(stageResult.status,0,stageResult.stderr);
for(const file of ['admin.html','employee.html','session.js']){
 const prod=fs.readFileSync(path.join(root,'dist',file),'utf8'), local=fs.readFileSync(path.join(root,'dist-staging',file),'utf8');
 assert.match(prod,original);
 assert.doesNotMatch(local,original);
 assert.ok(local.includes(stage) && local.includes(key),file);
}
assert.match(fs.readFileSync(path.join(root,'dist/shell.js'),'utf8'),/const allowSetupEmail = true/);
assert.match(fs.readFileSync(path.join(root,'dist-staging/shell.js'),'utf8'),/const allowSetupEmail = false/);
console.log('Staging build requires a separate explicit database and refuses shared or secret credentials');
