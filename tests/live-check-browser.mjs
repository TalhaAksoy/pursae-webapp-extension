// Real-engine regression for the Publish-tab live check. It runs the shipped
// module inside Chromium against a disposable local Pursae fixture, so the real
// fetch stack, admin CSP, redirect handling and image decoding are exercised.
// Local fixtures only: never point PWA_TEST_URL at a production site.
//   PWA_TEST_URL   base URL of the local fixture (default http://127.0.0.1:18829)
//   PWA_CDP_URL    Chromium DevTools endpoint (default http://127.0.0.1:18830)
//   PWA_TEST_USER / PWA_TEST_PASSWORD  optional sign-in for the admin page
import assert from 'node:assert/strict';

const base = process.env.PWA_TEST_URL || 'http://127.0.0.1:18829';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'local fixture only');
const cdp = process.env.PWA_CDP_URL || 'http://127.0.0.1:18830';
const admin = base + '/wp-admin/admin?page=pursae-web-app&step=5';
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;

const [tab] = await (await fetch(cdp + '/json/list')).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let id = 0;
const pending = new Map();
const requests = [];
const extraHeaders = new Map();
socket.onmessage = event => {
  const data = JSON.parse(event.data);
  if (data.method === 'Network.requestWillBeSent') {
    requests.push({id: data.params.requestId, url: data.params.request.url});
  }
  if (data.method === 'Network.requestWillBeSentExtraInfo') {
    extraHeaders.set(data.params.requestId, data.params.headers || {});
  }
  const waiter = pending.get(data.id);
  if (waiter) {
    pending.delete(data.id);
    if (data.error) waiter.reject(data.error); else waiter.resolve(data.result);
  }
};
const call = (method, params = {}) => new Promise((resolve, reject) => {
  pending.set(++id, {resolve, reject});
  socket.send(JSON.stringify({id, method, params}));
});
const evaluate = async expression => {
  const out = await call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.text);
  return out.result.value;
};
const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
const wait = async (expression, why) => {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(why);
};

try {
  await call('Network.enable');
  await call('Page.enable');
  await call('Network.clearBrowserCookies');
  if (user && password) {
    await call('Page.navigate', {url: base + '/wp-login'});
    await wait(`!!${q('#loginform')}`, 'login form');
    await evaluate(`(() => {${q('#user_login')}.value=${JSON.stringify(user)};${q('#user_pass')}.value=${JSON.stringify(password)};const redirect=${q('[name="redirect_to"]')};if(redirect)redirect.value=${JSON.stringify(admin)};const cookie=${q('[name="testcookie"]')};if(cookie)cookie.value='1';${q('#loginform')}.submit()})()`);
    await wait(`!location.pathname.startsWith('/wp-login')`, 'login completed');
  }
  await call('Page.navigate', {url: admin});
  await wait(`!!${q('#pwa-admin-screen')} && !!window.pursaeWebAppLiveCheck`, 'admin page with the live-check module');
  // RC.5 moved the live check into the Overview's Diagnostics disclosure (the
  // rc.4 Publish tab no longer exists). The module itself is still loaded
  // globally (main.go enqueues it), so the control is the only thing to reach.
  await evaluate(`(() => { const d = ${q('#pwa-admin-screen details')}; if (d) d.open = true; return true; })()`);
  await wait(`!!${q('#pwa-live-check:not([hidden])')}`, 'Overview Diagnostics live-check control');

  const origin = await evaluate('location.origin');
  const before = requests.length;
  await evaluate('window.pursaeWebAppLiveCheck.run().then(() => true)');
  await new Promise(resolve => setTimeout(resolve, 300));

  const state = await evaluate(`(() => ({
    summary: ${q('#pwa-live-check-status')}.textContent,
    live: ${q('#pwa-live-check-status')}.getAttribute('aria-live'),
    rows: [...${q('#pwa-live-check-results')}.children].map(item => ({
      text: item.textContent,
      pill: item.querySelector('.pwa-pill') ? item.querySelector('.pwa-pill').textContent : '',
    })),
    manual: document.body.textContent.includes('Manual gate'),
  }))()`);

  assert.deepEqual(state.rows.filter(row => /stopped unexpectedly/.test(row.text)), [], 'the module never reports an internal stop');
  assert.ok(state.rows.length > 0, 'the check reported rows');
  assert.ok(['Passed', 'Attention', 'Failed', 'Info'].includes(state.rows[0].pill), 'rows carry an accessible status label');
  assert.match(state.summary, /(Failed checks: |No blocking errors|Public responses match|withdrawn|could not settle)/, 'the run reached a terminal summary');
  assert.doesNotMatch(state.summary, /Checking the public site/, 'the run finished');
  assert.equal(state.live, 'polite', 'the status region stays a polite live region');
  assert.ok(state.manual, 'the manual installation gate remains visible');
  // Task 7: one outcome row for the normal/fresh pair, and the cache headers of
  // both responses when the browser can read them.
  const verdict = /answers normally, including a fresh request|browser’s cache likely held|server-side cache may still hold|endpoint answers but the public HTML links no manifest|normal and the fresh request disagree|state could not be determined/;
  assert.equal(state.rows.filter(row => verdict.test(row.text)).length, 1, 'exactly one cache outcome row');
  assert.ok(state.rows.some(row => /Cache headers · normal request/.test(row.text)), 'normal response headers are shown');
  assert.ok(state.rows.some(row => /Cache headers · fresh request/.test(row.text)), 'fresh response headers are shown');

  const checked = requests.slice(before).filter(request => request.url.startsWith(origin));
  assert.ok(checked.length >= 2, 'the page and the manifest were requested');
  assert.ok(checked.some(request => request.url.endsWith('/wp-json/pursae-web-app/v1/manifest')), 'the manifest endpoint was requested separately');
  // The normal pass and the fresh (revalidated) pass use the same URLs: the page
  // and the endpoint each appear twice, and no query-string cache buster exists.
  const page = new URL(origin + '/').href;
  const endpoint = origin + '/wp-json/pursae-web-app/v1/manifest';
  assert.ok(checked.filter(request => request.url === page).length >= 2, 'the page was requested twice (normal and fresh)');
  assert.ok(checked.filter(request => request.url === endpoint).length >= 2, 'the manifest was requested twice (normal and fresh)');
  const pageAndManifest = checked.filter(request => request.url === page || request.url === endpoint);
  assert.ok(pageAndManifest.every(request => !new URL(request.url).search), 'neither the page nor the manifest request carries a query string');
  // A Media Library file replacement is legitimately served under Pursae's own
  // `?v=<file version>` query, so a query string is only a failure when it is
  // anything other than that single stored parameter. This keeps the original
  // "the check never invents a cache buster" assertion while allowing the
  // versioned media URL that rc.2 accepts.
  for (const request of checked) {
    const params = [...new URL(request.url).searchParams.keys()];
    assert.ok(params.length === 0 || (params.length === 1 && params[0] === 'v'), 'no cache-buster query is added: ' + request.url);
  }
  for (const request of requests.slice(before)) assert.equal(new URL(request.url).origin, origin, 'every browser request stays on the configured origin');
  for (const request of checked) assert.equal(new URL(request.url).origin, origin, 'every request stays on the configured origin');
  for (const request of checked) {
    const headers = extraHeaders.get(request.id);
    if (!headers) continue;
    assert.ok(!Object.keys(headers).some(name => name.toLowerCase() === 'cookie'), 'no cookies were sent to ' + request.url);
  }
  console.log(`Passed live-check engine checks: ${state.rows.length} rows, ${checked.length} same-origin requests, normal and fresh pass, no internal stop, no cookies.`);
  console.log('Summary: ' + state.summary);
} finally {
  socket.close();
}
