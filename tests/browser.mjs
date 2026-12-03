// Run against a published local fixture in a fresh Chromium with a CDP port.
// This verifies Chromium installability diagnostics, not browser-owned install UI.
import assert from 'node:assert/strict';
const base = process.env.PWA_TEST_URL || 'http://localhost:18829/';
const cdp = process.env.PWA_CDP_URL || 'http://localhost:18830';
const [tab] = await (await fetch(cdp + '/json/list')).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let id = 0;
const pending = new Map();
socket.onmessage = e => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); if (d.error) p.reject(d.error); else p.resolve(d.result); } };
const call = (method, params = {}) => new Promise((resolve,reject) => {pending.set(++id, {resolve,reject}); socket.send(JSON.stringify({id,method,params}));});
const evaluate = async expression => {
  const out = await call('Runtime.evaluate', {expression,awaitPromise:true,returnByValue:true});
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.text);
  return out.result.value;
};
try {
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
  await call('Page.navigate', {url:base});
  let loaded = false;
  for (let i = 0; i < 60; i++) {
    loaded = await evaluate(`location.href===${JSON.stringify(base)}&&document.readyState==='complete'`);
    if (loaded) break;
    await new Promise(resolve => setTimeout(resolve,100));
  }
  assert.equal(loaded,true,'fixture loaded');
  assert.equal(await evaluate(`document.querySelectorAll('link[rel~="manifest"]').length`),1);
  const parsed = await call('Page.getAppManifest');
  assert.deepEqual(parsed.errors,[]);
  const m = JSON.parse(parsed.data);
  assert.deepEqual([...new Set(m.screenshots.map(s => s.form_factor))],['narrow','wide']);
  assert.deepEqual(await evaluate(`Promise.all(${JSON.stringify([...m.icons,...m.screenshots])}.map(a=>new Promise((resolve,reject)=>{const i=new Image;i.onload=()=>resolve(i.naturalWidth+'x'+i.naturalHeight);i.onerror=reject;i.src=a.src})))`), [...m.icons,...m.screenshots].map(s=>s.sizes));
  const installability = await call('Page.getInstallabilityErrors');
  assert.deepEqual(installability.installabilityErrors,[]);
  assert.equal(await evaluate(`!!document.querySelector('a.pwa-install:not([hidden])')`),true,'controller ran and button is visible');
  assert.equal(await evaluate(`navigator.serviceWorker.getRegistrations().then(registrations=>registrations.length)`),0);
  console.log('Passed 8 Chromium checks: navigation, unique link, manifest parse, screenshot groups, image dimensions, installability diagnostics, controller under CSP, no worker registration.');
} finally {socket.close();}
