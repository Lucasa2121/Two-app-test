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
const dailyStatus = byId('dailySignInStatus');
const allowSetupEmail = true;
const dailyStampKey = 'elevate.daily-sign-in.v1';
let activeDailySession = null;
let dayExpiryTimer;
let endingDailySession = false;

function sessionClaims(session) {
  try {
    const payload = session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    return JSON.parse(atob(payload));
  } catch { return {}; }
}

function sessionDayStamp(user, session) {
  const claims = sessionClaims(session);
  const sessionId = typeof claims.session_id === 'string' ? claims.session_id : null;
  try {
    const saved = JSON.parse(localStorage.getItem(dailyStampKey));
    if (sessionId && saved?.sessionId === sessionId && saved.userId === user.id &&
        /^\d{4}-\d{2}-\d{2}$/.test(saved.day)) return saved;
  } catch {}
  // AMR is the authentication time of this session, not the issue time of a refreshed JWT.
  const authTimes = Array.isArray(claims.amr) ? claims.amr.map(a=>a?.timestamp)
    .filter(t=>Number.isFinite(t)&&t>0) : [];
  const signedIn = authTimes.length ? new Date(Math.min(...authTimes)*1000) : new Date(user.last_sign_in_at);
  const day = Number.isFinite(signedIn.getTime()) ? storeDay(signedIn) : null;
  const stamp = {userId:user.id,sessionId,day};
  if (sessionId && day) try { localStorage.setItem(dailyStampKey,JSON.stringify(stamp)); } catch {}
  return stamp;
}

function nextEasternDateChange(now) {
  const today = storeDay(now);
  let low = now.getTime(), high = low + 27*60*60*1000;
  // A store-local day can be 23 or 25 hours when daylight saving time changes.
  while (high-low > 1) {
    const mid = Math.floor((low+high)/2);
    if (storeDay(new Date(mid)) === today) low = mid;
    else high = mid;
  }
  return high;
}

function watchDailySession(stamp) {
  activeDailySession = stamp;
  clearTimeout(dayExpiryTimer);
  const now = new Date();
  dayExpiryTimer = setTimeout(() => {
    if (!checkDailySession() && activeDailySession) watchDailySession(activeDailySession);
  }, Math.max(1,nextEasternDateChange(now)-now.getTime()));
}

function checkDailySession() {
  if (endingDailySession) return true;
  if (!activeDailySession || activeDailySession.day === storeDay()) return false;
  void expireDailySession(activeDailySession);
  return true;
}

async function expireDailySession(expired) {
  if (endingDailySession) return;
  endingDailySession = true;
  lock();
  if (dailyStatus) dailyStatus.textContent = 'It’s a new day. Sign in again to open your dashboard and log today’s shift.';
  const signInButton = byId('loginForm').querySelector('button[type="submit"]');
  signInButton.disabled = true;
  let anotherSession = false;
  try {
    const {data} = await client.auth.getSession();
    const session = data?.session;
    if (session && (session.user?.id !== expired.userId ||
        (expired.sessionId && sessionClaims(session).session_id !== expired.sessionId))) {
      anotherSession = true;
    } else if (session) {
      await client.auth.signOut({scope:'local'});
    }
  } catch {
    // Keep the dashboard locked even if the device is offline.
  } finally {
    endingDailySession = false;
    if (!signingIn) signInButton.disabled = false;
  }
  if (anotherSession) void route();
}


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
    showSessionSplash(false);
  }, 12000);
}

if (loader) byId('retryDashboard').onclick = () => {
  const requested = retryView || currentView;
  if (!requested) return;
  currentView = null;
  void route(requested);
};

let revision = 0;
let signingIn = false;
let retryView = null;
let routeRetryPending = false;
let shiftConsent = null;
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

function showSignIn(visible) {
  const login = byId('login');
  login.hidden = !visible;
  login.style.display = visible ? 'block' : 'none';
}
function showSessionSplash(visible) {
  const splash = byId('sessionSplash');
  if (splash) splash.hidden = !visible;
}
function clearRouteRetry() {
  routeRetryPending = false;
  retryView = null;
  const retry = byId('retrySignIn');
  if (retry) retry.hidden = true;
  byId('loginForm').hidden = false;
  byId('requestSetup').hidden = !allowSetupEmail;
  byId('loginTitle').textContent = 'Sign in';
  const help = byId('loginHelp');
  if (help) help.hidden = false;
}

function isMissingSession(error) {
  return error?.name === 'AuthSessionMissingError' ||
    ['session_not_found','session_expired','refresh_token_not_found','refresh_token_already_used','bad_jwt','user_not_found'].includes(error?.code);
}

function passwordErrorMessage(error) {
  if (error?.code === 'invalid_credentials') return 'That email and password didn’t match. Check them and try again.';
  if (error?.status === 429 || error?.code === 'over_request_rate_limit') return 'Too many sign-in attempts. Wait a minute and try again.';
  if (error?.code === 'email_not_confirmed') return 'Finish setup with your Elevate email link, then sign in.';
  return 'Couldn’t sign in right now. Check your connection and try again.';
}

function lock(showLogin = true) {
  clearRouteRetry();
  shiftConsent = null;
  byId('loginError').textContent = '';
  document.body.classList.remove('dashboard-open');
  document.body.classList.remove('employee-view');
  if (passwordDialog.open) passwordDialog.close();
  revision++;
  account = currentView = null;
  activeDailySession = null;
  clearTimeout(dayExpiryTimer);
  clearInterval(undoTimer);
  deadline = 0;
  byId('shiftUndo').hidden = true;
  resetDashboardLoad();
  frame.removeAttribute('src');
  byId('app').style.display = 'none';
  byId('signout').style.display = 'none';
  showSignIn(showLogin);
  showSessionSplash(!showLogin);
}

function showRouteRetry(requested) {
  const consent = shiftConsent;
  const view = requested || currentView || retryView;
  lock();
  shiftConsent = consent?.day === storeDay() ? consent : null;
  retryView = view;
  routeRetryPending = true;
  byId('loginError').textContent = 'Couldn’t verify access right now. Check your connection and try again.';
  const retry = byId('retrySignIn');
  if (retry) retry.hidden = false;
  byId('loginForm').hidden = true;
  byId('requestSetup').hidden = true;
  byId('loginTitle').textContent = 'Can’t verify access';
  const help = byId('loginHelp');
  if (help) help.hidden = true;
}

const retrySignIn = byId('retrySignIn');
if (retrySignIn) retrySignIn.onclick = async () => {
  if (signingIn || endingDailySession) return;
  signingIn = retrySignIn.disabled = true;
  try { await route(retryView); }
  finally { signingIn = retrySignIn.disabled = false; }
};

async function route(requested) {
  if (checkDailySession()) return;
  requested ||= retryView;
  const version = ++revision;
  try {
    const {data, error} = await client.auth.getUser();
    if (version !== revision) return;
    if (error && !isMissingSession(error)) { showRouteRetry(requested); return; }
    const user = data?.user;
    if (!user || error) { lock(); return; }
    if (shiftConsent?.userId !== user.id) shiftConsent = null;
    if (account && user.id !== account.user_id) { lock(false); return route(); }
    const profile = await client.from('team_profiles').select('user_id,role,active')
      .eq('user_id', user.id).maybeSingle();
    if (version !== revision) return;
    if (profile.error) { showRouteRetry(requested); return; }
    if (profile.data?.active !== true || !['employee','admin'].includes(profile.data.role)) {
      lock();
      byId('loginError').textContent = 'Your dashboard is unavailable. Contact Management to verify access.';
      return;
    }
    const sessionResult = await client.auth.getSession();
    if (version !== revision) return;
    if (sessionResult.error && !isMissingSession(sessionResult.error)) { showRouteRetry(requested); return; }
    const session = sessionResult.data?.session;
    if (sessionResult.error || session?.user?.id !== user.id) { lock(); return; }
    const stamp = sessionDayStamp(user,session);
    if (stamp.day !== storeDay()) {
      void expireDailySession(stamp);
      return;
    }
    if (!activeDailySession || activeDailySession.sessionId !== stamp.sessionId ||
        activeDailySession.day !== stamp.day) watchDailySession(stamp);
    clearRouteRetry();
    byId('loginError').textContent = '';
    if (dailyStatus) dailyStatus.textContent = '';
    account = profile.data;
    document.body.classList.add('dashboard-open');
    const admin = account.role === 'admin';
    const view = admin ? requested || currentView || 'management' : 'employee';
    document.body.classList.toggle('employee-view', view === 'employee');
    showSignIn(false);
    byId('app').style.display = 'block';
    byId('signout').style.display = 'inline-block';
    byId('switcher').style.display = admin ? 'flex' : 'none';
    byId('dashboardTitle').textContent = view === 'management' ? 'Management Dashboard' : 'My Employee Dashboard';
    if (view !== currentView) {
      currentView = view;
      openDashboardFrame(view);
    }
    // Keep the first-paint splash visible until the requested dashboard is ready.
    if (!pendingDashboard) showSessionSplash(false);
    if (openedFromEmail && !passwordPromptShown) openPassword();
    const consent = shiftConsent;
    shiftConsent = null;
    if (consent?.sessionId && consent.sessionId === stamp.sessionId && consent.userId === user.id &&
        consent.day === stamp.day && consent.day === storeDay()) await logOnLogin(user.id);
    return account;
  } catch {
    if (version === revision) showRouteRetry(requested);
  }
}

function undoStatus(message, canUndo = false) {
  byId('shiftUndo').hidden = false;
  byId('shiftUndoMessage').textContent = message;
  byId('undoShift').hidden = !canUndo;
}

async function logOnLogin(owner) {
  const stamp = activeDailySession, day = stamp?.day;
  const sameScope = () => owner === account?.user_id && stamp === activeDailySession && day === storeDay();
  if (!sameScope()) return;
  const {data,error} = await Promise.resolve().then(() => client.rpc('log_my_shift'))
    .catch(e => ({error:e}));
  if (!sameScope()) return;
  const confirmedDeadline = Date.parse(data?.undo_deadline);
  if (error || !Number.isFinite(confirmedDeadline)) {
    undoStatus('Checking whether today’s shift was recorded…');
    const result = await Promise.resolve().then(() => client.from('shift_logs').select('shift_date')
      .eq('employee_id', owner).eq('shift_date', day).eq('state', 'active').maybeSingle())
      .catch(() => null);
    if (!sameScope()) return;
    if (result?.data?.shift_date === day && !result.error) {
      undoStatus('Today’s shift is recorded.');
      byId('dashboard').contentWindow?.dispatchEvent(new Event('shiftchange'));
    } else {
      undoStatus(result && !result.error ? 'Could not confirm the shift yet. Check again in a moment.'
        : 'Could not check today’s shift. Check again when the connection recovers.');
    }
    return;
  }
  deadline = confirmedDeadline;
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
  if (signingIn || endingDailySession || !client) return;
  signingIn = true;
  const button = event.currentTarget.querySelector('button');
  const shouldLog = byId('loginShift').checked;
  const signInDay = storeDay();
  clearRouteRetry();
  shiftConsent = null;
  button.disabled = true;
  byId('loginError').textContent = '';
  try {
    const {data,error} = await client.auth.signInWithPassword({email:byId('email').value.trim(),password:byId('password').value});
    if (error) throw error;
    byId('password').value = '';
    byId('loginShift').checked = false;
    const sessionId = sessionClaims(data.session).session_id;
    if (shouldLog && data.user?.id && typeof sessionId === 'string' && signInDay === storeDay())
      shiftConsent = {userId:data.user.id, sessionId, day:signInDay};
    await route();
  } catch (err) { byId('loginError').textContent = passwordErrorMessage(err); }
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
    showSessionSplash(false);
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
  const recheck = () => { if (!signingIn && !routeRetryPending && !checkDailySession()) void route(); };
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'SIGNED_OUT') lock();
    else if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
      if ((account && account.user_id !== session?.user?.id) ||
          (shiftConsent && (shiftConsent.userId !== session?.user?.id ||
            shiftConsent.sessionId !== sessionClaims(session).session_id))) lock(false);
      setTimeout(recheck,0);
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
  window.addEventListener('focus', recheck);
  window.addEventListener('pageshow', e => { if (e.persisted) recheck(); });
  void route();
} else {
  lock();
  byId('loginError').textContent = 'Sign-in service unavailable. Check your connection and reload.';
}
