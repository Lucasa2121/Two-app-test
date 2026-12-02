'use strict';
const byId = id => document.getElementById(id);
const client = window.cherrydaleClient;
let account = null;
let currentView = null;
let frameSequence = 0;
let pendingDashboard = null;
let frameTimer;
const frame = byId('dashboard');
const loader = byId('dashboardLoader');

function resetDashboardLoad() {
  clearTimeout(frameTimer);
  pendingDashboard = null;
  if (!loader) return; // Older cached shells do not have a loading panel.
  frame.hidden = true;
  loader.hidden = true;
  byId('retryDashboard').hidden = true;
}

function openDashboardFrame(view) {
  resetDashboardLoad();
  const path = view === 'management' ? './admin.html' : './employee.html';
  if (!loader) { frame.src = path; return; }
  const request = String(++frameSequence);
  pendingDashboard = {view,request};
  const management = view === 'management';
  frame.title = management ? 'Management dashboard' : 'My Employee Dashboard';
  byId('dashboardLoadingText').textContent = management ? 'Opening Management…' : 'Opening My Employee Dashboard…';
  loader.hidden = false;
  frame.src = path+'?elevate-view='+request;
  frameTimer = setTimeout(() => {
    if (pendingDashboard?.request !== request) return;
    byId('dashboardLoadingText').textContent = 'This dashboard is taking longer than expected.';
    byId('retryDashboard').hidden = false;
  }, 12000);
}

if (loader) byId('retryDashboard').onclick = () => {
  const requested = currentView;
  if (!requested) return;
  currentView = null;
  void route(requested);
};

let revision = 0;
let signingIn = false;
let undoTimer;
let deadline = 0;

let passwordPromptShown = false;
const passwordDialog = byId('passwordDialog');
function openPassword(){
 if(!account || passwordDialog.open) return;
 passwordPromptShown = true;
 byId('passwordForm').reset();
 byId('passwordForm').hidden = false;
 byId('passwordStatus').textContent = '';
 passwordDialog.showModal();
}
byId('openPassword').onclick = openPassword;
byId('closePassword').onclick = () => passwordDialog.close();
passwordDialog.addEventListener('close', () => byId('passwordForm').reset());
passwordDialog.addEventListener('cancel', e => { if(byId('savePassword').disabled) e.preventDefault(); });
byId('passwordForm').onsubmit = async e => {
 e.preventDefault();
 const status = byId('passwordStatus');
 const save = byId('savePassword');
 if(save.disabled || !account) return;
 const owner = account.user_id;
 if(byId('newPassword').value !== byId('confirmPassword').value){
  status.textContent = 'The passwords must match.';
  return;
 }
 save.disabled = byId('closePassword').disabled = true;
 status.textContent = 'Saving…';
 try{
  const {data,error} = await client.auth.getUser();
  if(error || data.user?.id !== owner || account?.user_id !== owner) throw Error('Your session changed. Sign in again.');
  const result = await client.auth.updateUser({password:byId('newPassword').value});
  if(result.error) throw result.error;
  byId('passwordForm').reset();
  byId('passwordForm').hidden = true;
  status.textContent = 'Password saved. Use your email and password the next time you sign in.';
 }catch(error){status.textContent = error.message || 'Could not save the password. Try again.';}
 finally{save.disabled = byId('closePassword').disabled = false;}
};

function lock() {
  document.body.classList.remove('dashboard-open');
  document.body.classList.remove('employee-view');
  if (passwordDialog.open) passwordDialog.close();
  revision++;
  account = currentView = null;
  clearInterval(undoTimer);
  deadline = 0;
  byId('shiftUndo').hidden = true;
  resetDashboardLoad();
  frame.removeAttribute('src');
  byId('app').style.display = 'none';
  byId('signout').style.display = 'none';
  byId('login').style.display = 'block';
}

async function route(requested) {
  const version = ++revision;
  try {
    const {data: {user}, error} = await client.auth.getUser();
    if (version !== revision) return;
    if (!user || error) { lock(); return; }
    if (account && user.id !== account.user_id) { lock(); return route(); }
    const profile = await client.from('team_profiles').select('user_id,role,active')
      .eq('user_id', user.id).single();
    if (version !== revision) return;
    if (profile.error || !profile.data?.active || !['employee','admin'].includes(profile.data.role))
      throw Error('Your dashboard is unavailable. Contact Management to verify access.');
    account = profile.data;
    document.body.classList.add('dashboard-open');
    const admin = account.role === 'admin';
    const view = admin ? requested || currentView || 'management' : 'employee';
    document.body.classList.toggle('employee-view', view === 'employee');
    byId('login').style.display = 'none';
    byId('app').style.display = 'block';
    byId('signout').style.display = 'inline-block';
    byId('switcher').style.display = admin ? 'flex' : 'none';
    byId('dashboardTitle').textContent = view === 'management' ? 'Management Dashboard' : 'My Employee Dashboard';
    if (view !== currentView) {
      currentView = view;
      openDashboardFrame(view);
    }
    if (openedFromEmail && !passwordPromptShown) openPassword();
    return account;
  } catch (err) {
    if (version === revision) { lock(); byId('loginError').textContent = err.message; }
  }
}

function undoStatus(message, canUndo = false) {
  byId('shiftUndo').hidden = false;
  byId('shiftUndoMessage').textContent = message;
  byId('undoShift').hidden = !canUndo;
}

async function logOnLogin(owner) {
  const {data,error} = await client.rpc('log_my_shift');
  if (owner !== account?.user_id) return;
  if (error) { undoStatus('Shift logging could not be confirmed. ' + error.message); return; }
  deadline = Date.parse(data?.undo_deadline);
  clearInterval(undoTimer);
  function tick() {
    const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    undoStatus(seconds ? 'Shift logged. Undo within ' + seconds + ' seconds.' : 'Today’s shift is recorded.', seconds > 0);
    if (!seconds) clearInterval(undoTimer);
  }
  undoTimer = setInterval(tick, 250);
  tick();
  byId('dashboard').contentWindow?.dispatchEvent(new Event('shiftchange'));
}

if (emailCallbackError) {
  byId('setupStatus').textContent = emailCallbackError.get('error_code') === 'otp_expired'
    ? 'This email link has expired or has already been used. Enter your invited email address and request a new setup link.'
    : 'This email link could not be verified. Enter your invited email address to request a new setup link.';
}

const allowSetupEmail = true;
byId('requestSetup').hidden = !allowSetupEmail;
byId('requestSetup').onclick = async () => {
  if(!allowSetupEmail)return;
  const email = byId('email');
  const button = byId('requestSetup');
  const status = byId('setupStatus');
  if (button.disabled || !email.reportValidity()) return;
  if (!client) { status.textContent = 'Sign-in service unavailable. Reload and try again.'; return; }
  button.disabled = true;
  status.textContent = 'Requesting a setup email…';
  try {
    const { error } = await client.auth.signInWithOtp({
      email: email.value.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: 'https://cherrydale-employee-test.zts7tw2wgw.workers.dev/' }
    });
    if (error && (error.status === 429 || error.status >= 500)) throw error;
    status.textContent = 'If this email address has access, check your inbox and open the newest Elevate setup email promptly.';
  } catch {
    status.textContent = 'The setup email request could not be completed. Wait a minute and try again.';
  } finally { button.disabled = false; }
};

byId('loginForm').onsubmit = async event => {
  event.preventDefault();
  if (signingIn || !client) return;
  signingIn = true;
  const button = event.currentTarget.querySelector('button');
  const shouldLog = byId('loginShift').checked;
  button.disabled = true;
  byId('loginError').textContent = '';
  try {
    const {data,error} = await client.auth.signInWithPassword({email:byId('email').value.trim(),password:byId('password').value});
    if (error) throw Error('Sign-in failed. Check your credentials.');
    byId('password').value = '';
    byId('loginShift').checked = false;
    const verified = await route();
    if (shouldLog && verified?.user_id === data.user.id) await logOnLogin(data.user.id);
  } catch (err) { byId('loginError').textContent = err.message; }
  finally { signingIn = false; button.disabled = false; }
};
byId('undoShift').onclick = async () => {
  const owner = account?.user_id;
  byId('undoShift').disabled = true;
  try {
    const {data,error} = await client.rpc('undo_my_shift');
    if (owner !== account?.user_id) return;
    clearInterval(undoTimer);
    undoStatus(data && !error ? 'Shift log undone.' : 'Undo could not be confirmed. Check your shift history.');
    byId('dashboard').contentWindow?.dispatchEvent(new Event('shiftchange'));
  } finally { byId('undoShift').disabled = false; }
};
byId('signout').onclick = async () => {
  lock();
  const {error} = await client.auth.signOut({scope:'local'});
  if (error) byId('loginError').textContent = 'Sign-out could not be confirmed. Please retry.';
};
byId('managementButton').onclick = () => route('management');
byId('employeeButton').onclick = () => route('employee');
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== frame.contentWindow || !account) return;
  if (event.data?.type === 'elevate-dashboard-ready') {
    if (!pendingDashboard || event.data.view !== currentView ||
        event.data.view !== pendingDashboard.view || event.data.request !== pendingDashboard.request) return;
    clearTimeout(frameTimer);
    pendingDashboard = null;
    loader.hidden = true;
    frame.hidden = false;
    return;
  }
  const fromEmployee=currentView === 'employee' && event.data?.type === 'employee-dashboard-action';
  const fromManagement=currentView === 'management' && account.role === 'admin' && event.data?.type === 'management-dashboard-action';
  if(!fromEmployee && !fromManagement)return;
  switch (event.data.action) {
    case 'password': openPassword(); break;
    case 'signout': byId('signout').click(); break;
    case 'management': if (fromEmployee && account.role === 'admin') void route('management'); break;
    case 'employee': if (fromManagement) void route('employee'); break;
  }
});
if (client) {
  const recheck = () => { if (!signingIn) void route(); };
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'SIGNED_OUT') lock();
    else if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
      if (account && account.user_id !== session?.user?.id) lock();
      setTimeout(recheck,0);
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
  window.addEventListener('pageshow', e => { if (e.persisted) recheck(); });
  void route();
} else byId('loginError').textContent = 'Sign-in service unavailable. Check your connection and reload.';
