const emailCallbackError = [location.hash.slice(1), location.search.slice(1)]
  .map(part => new URLSearchParams(part))
  .find(params => params.has('error') || params.has('error_code'));
const openedFromEmail = !emailCallbackError && ['invite', 'signup', 'magiclink', 'recovery'].includes(new URLSearchParams(location.hash.slice(1)).get('type'));
// Embedded dashboards use the shell's authenticated client. Direct links still work.
const testProjectUrl = 'https://nrysdyykkqpsxefmoibt.supabase.co';
const testPublishableKey = 'sb_publishable_wfZmj5HeN1gbmlAYIBR8tw_M1GEH1Hk';
window.cherrydaleClient = (() => {
  if (window.parent !== window && document.referrer &&
      new URL(document.referrer).origin === location.origin && window.parent.cherrydaleClient) {
    return window.parent.cherrydaleClient;
  }
  return window.supabase?.createClient(testProjectUrl, testPublishableKey) ?? null;
})();

function storeDay(date = new Date()) {
  // Localized strings can reorder fields or use slashes. App and database
  // comparisons need an ISO date key independently of the browser locale.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const value = type => parts.find(part => part.type === type).value;
  return value('year').padStart(4, '0') + '-' + value('month') + '-' + value('day');
}

// In a standalone dashboard, discard the entire view when a different account signs in.
function watchDashboardSession(client, owner, lock) {
  const {data} = client.auth.onAuthStateChange((event, session) => {
    if (owner() && (event === 'SIGNED_OUT' || session?.user?.id !== owner())) {
      lock();
      setTimeout(() => location.reload(), 0);
    }
  });
  window.addEventListener('pagehide', () => data.subscription.unsubscribe(), {once:true});
}


// A child view only announces readiness after its existing account check and unlock.
function announceDashboardReady(view) {
  const request = new URLSearchParams(location.search).get('elevate-view');
  if (window.parent === window || !request) return;
  window.parent.postMessage({type:'elevate-dashboard-ready', view, request}, location.origin);
}
