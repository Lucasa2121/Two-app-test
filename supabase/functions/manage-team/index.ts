
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async req => {
 const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS'
 };
 const respond = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers });

 if (req.method === 'OPTIONS') return new Response(null, { headers });
 if (req.method !== 'POST') return respond({ error: 'POST only' }, 405);

 try {
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const bearer = req.headers.get('Authorization') || '';
  const auth = createClient(url, anon, {
   global: { headers: { Authorization: bearer } }
  });

  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (authError || !user) return respond({ error: 'Unauthorized' }, 401);

  const admin = createClient(url, service);
  const { data: caller } = await admin.from('team_profiles')
   .select('role,active').eq('user_id', user.id).single();

  if (!caller?.active || caller.role !== 'admin')
   return respond({ error: 'Admin required' }, 403);

  const body = await req.json();

  if (body?.action === 'invite') {
   const name = typeof body.name === 'string' ? body.name.trim() : '';
   const uid = typeof body.uid === 'string' ? body.uid.trim().toUpperCase() : '';
   const email = typeof body.email === 'string' ? body.email.trim() : '';
   const role = body.role;
   if (!['admin','employee'].includes(role) || !name ||
       !/^[A-Z0-9]{4,20}$/.test(uid) || !/^[^\s@]+@[^\s@]+$/.test(email))
    return respond({ error: 'Check the name, AT&T UID, email and role before inviting.' }, 400);

   // Do not request an email if the app cannot check the seat or UID.
   // This is preflight only; the unique key still arbitrates concurrent inserts.
   const { count, error: countError } = await admin.from('team_profiles')
    .select('user_id', { count: 'exact', head: true }).eq('active', true);
   if (countError || typeof count !== 'number')
    return respond({ error: 'Could not check active accounts. No invitation was requested.' }, 503);
   if (count >= 10) return respond({ error: '10 active accounts maximum' }, 409);

   const { data: existing, error: uidError } = await admin.from('team_profiles')
    .select('user_id').ilike('att_uid', uid).limit(1);
   if (uidError || !Array.isArray(existing))
    return respond({ error: 'Could not check the AT&T UID. No invitation was requested.' }, 503);
   if (existing.length)
    return respond({ error: 'That AT&T UID is already linked. Check Employee Management before inviting.' }, 409);

   const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { full_name: name },
    ...(new URL(url).hostname === 'nrysdyykkqpsxefmoibt.supabase.co'
     ? { redirectTo: 'https://cherrydale-employee-test.zts7tw2wgw.workers.dev/' }
     : {})
   });
   const invitedId = data?.user?.id;
   if (error || !invitedId)
    return respond({ error: 'Invitation could not be confirmed. Check for the account before retrying.' }, 409);

   const profile = { user_id: invitedId, full_name: name, att_uid: uid, role, active: true };
   const { error: insertError } = await admin.from('team_profiles').insert(profile);
   if (insertError) {
    // A write can succeed even when its response fails. Never look up or
    // activate an arbitrary Auth identity by email as part of this request.
    const { data: saved, error: readError } = await admin.from('team_profiles')
     .select('user_id,full_name,att_uid,role,active').eq('user_id', invitedId).maybeSingle();
    if (readError || !saved || saved.full_name !== name ||
        saved.att_uid !== uid || saved.role !== role || saved.active !== true)
     return respond({
      code: 'invite_profile_unconfirmed',
      error: 'The invitation was requested, but access was not confirmed. Do not resend. Verify the invited identity and its Elevate profile first.'
     }, 409);
   }

   const { error: auditError } = await admin.from('audit_events').insert({
    actor_id: user.id, action: 'invite_account', target_id: invitedId, detail: { role }
   });

   return respond({ ok: true, audit_recorded: !auditError });
  }

  // Account retirement is deliberately not a simple active=false toggle.
  // It requires a verified independent store backup, scrubbing individual
  // history/snapshot rows, revoking sessions and deleting the Auth identity.
  // Block both the old update path and any direct retirement request until
  // that privileged, audited workflow is deployed.
  if (body.action === 'deactivate' || body.action === 'delete') {
    return respond({ error: 'Employee retirement is unavailable until secure purge verification is complete' }, 409);
  }

  if (body.action === 'update') {
   if (body.user_id === user.id)
    return respond({ error: 'Cannot change your own access' }, 400);

   const { data: target } = await admin.from('team_profiles')
    .select('role,active').eq('user_id', body.user_id).single();

   if (!target) return respond({ error: 'Account not found' }, 404);
   if (body.active === false)
    return respond({ error: 'Deactivation requires the verified permanent-purge workflow; no account was changed' }, 409);

   if (target.role === 'admin' &&
       (body.role === 'employee' || body.active === false)) {
    const { count } = await admin.from('team_profiles')
     .select('user_id', { count: 'exact', head: true })
     .eq('role', 'admin').eq('active', true);

    if ((count || 0) <= 1)
     return respond({ error: 'Cannot remove last active Admin' }, 409);
   }

   if (body.active === true && !target.active) {
    const { count } = await admin.from('team_profiles')
     .select('user_id', { count: 'exact', head: true })
     .eq('active', true);

    if ((count || 0) >= 10)
     return respond({ error: '10 active accounts maximum' }, 409);
   }

   const patch: Record<string,unknown> = {};

   if (typeof body.active === 'boolean')
    patch.active = body.active;

   if (['admin','employee'].includes(body.role))
    patch.role = body.role;

   if (!Object.keys(patch).length)
    return respond({ error: 'No valid change' }, 400);

   const { error } = await admin.from('team_profiles')
    .update(patch).eq('user_id', body.user_id);

   if (error) return respond({ error: error.message }, 400);

   await admin.from('audit_events').insert({
    actor_id: user.id,
    action: 'update_account',
    target_id: body.user_id,
    detail: patch
   });

   return respond({ ok: true });
  }

  return respond({ error: 'Unknown action' }, 400);
 } catch (e) {
  return respond({ error: String(e) }, 500);
 }
});
