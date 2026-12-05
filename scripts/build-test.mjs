import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
const source = new URL('../', import.meta.url);
const sharedUrl = 'https://nrysdyykkqpsxefmoibt.supabase.co';
const sharedKey = 'sb_publishable_wfZmj5HeN1gbmlAYIBR8tw_M1GEH1Hk';
const configuredFiles = ['session.js', 'admin.html', 'employee.html'];
const target = process.env.ELEVATE_BUILD_TARGET || 'shared';
if (!['shared','staging'].includes(target)) throw Error('Unknown ELEVATE_BUILD_TARGET');
const staging = target === 'staging';
const destination = new URL(staging?'../dist-staging/':'../dist/', import.meta.url);
const stageUrl = process.env.ELEVATE_STAGING_SUPABASE_URL;
const stageKey = process.env.ELEVATE_STAGING_SUPABASE_PUBLISHABLE_KEY;

if (!staging && (stageUrl || stageKey)) {
  throw Error('Set ELEVATE_BUILD_TARGET=staging before using a staging project');
}
let url, key;
if (staging) {
  let parsed;
  try { parsed = new URL(stageUrl); } catch { throw Error('An explicit staging Supabase URL is required'); }
  const local = ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname);
  const valid = local ? ['http:','https:'].includes(parsed.protocol)
    : parsed.protocol === 'https:' && /^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) && !parsed.port;
  if (!valid || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw Error('Use a Supabase project origin or an isolated local backend origin');
  }
  url = parsed.origin;
  if (url === sharedUrl || stageKey === sharedKey) throw Error('A staging build cannot use the shared app database');
  key = stageKey;
  let anonJwt = false;
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key||'')) {
    try { anonJwt = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon'; } catch {}
  }
  if (!/^sb_publishable_[\w-]+$/.test(key||'') && !anonJwt) throw Error('Staging requires a public anon or publishable key, never a secret key');
}

const files = [
  'index.html', 'admin.html', 'employee.html', 'session.js', 'shell.js',
  'reports.js', 'kpi-labels.js', 'appointments.js', 'estimator.js', 'management-today.js', 'payout-review.js', 'payout-rules.js', 'commission-detail.js', 'manifest.webmanifest', 'elevate-theme.css',
  'icon-192.png', 'icon-512.png', 'cellular-world-logo.png'
];
const overridden = new Map();
if (staging) {
  for (const file of files) {
    if (!/\.(?:html|js)$/.test(file)) continue;
    const body = await readFile(new URL(file, source), 'utf8');
    const needsOverride = configuredFiles.includes(file);
    if (needsOverride && (!body.includes(sharedUrl) || !body.includes(sharedKey))) {
      throw Error('Update staging configuration coverage for '+file);
    }
    if(file==='shell.js'){
      const flag='const allowSetupEmail = true;';
      if(!body.includes(flag))throw Error('Update staging coverage for setup email');
      overridden.set(file,body.replace(flag,'const allowSetupEmail = false;'));
    }
    if (needsOverride) overridden.set(file,body.replaceAll(sharedUrl,url).replaceAll(sharedKey,key));
    else if (body.includes(sharedUrl) || body.includes(sharedKey)) throw Error('Unexpected shared database config in '+file);
  }
}

await mkdir(destination, { recursive: true });
for (const file of files) {
  const dest = new URL(file,destination);
  if (overridden.has(file)) await writeFile(dest,overridden.get(file));
  else await copyFile(new URL(file,source),dest);
}
