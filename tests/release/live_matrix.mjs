// Real Chromium requests to a disposable local Pursae/TLS reverse proxy.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import nodePath from 'node:path';
const base=process.env.PWA_TEST_URL||'https://localhost:18443';
assert.equal(new URL(base).hostname,'localhost');
const path='/wp-json/pursae-web-app/v1/manifest';
const target=(await(await fetch((process.env.PWA_CDP_URL||'http://localhost:18834')+'/json/list')).json()).find(t=>t.type==='page');
const modeFile=process.env.PWA_PROXY_MODE; assert.ok(modeFile);
const set=x=>{fs.writeFileSync(modeFile+'.tmp',JSON.stringify(x));fs.renameSync(modeFile+'.tmp',modeFile);};
set({});
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
let i=0, ok=0;const pending=new Map();ws.onmessage=e=>{const d=JSON.parse(e.data),p=pending.get(d.id);if(p){pending.delete(d.id);d.error?p.reject(Error(d.error.message)):p.resolve(d.result)}};
const call=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}));});
const ev=async expression=>{const d=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(d.exceptionDetails)throw Error(d.exceptionDetails.text);return d.result.value;};
// A wait may span a navigation: Runtime.evaluate throws while the execution
// context is being replaced, so an evaluation error counts as "not yet" and the
// same condition is retried. The condition itself must still become true inside
// the same window, so no assertion is weakened.
const wait=async expr=>{let last=null;for(let k=0;k<200;k++){try{if(await ev(expr))return;}catch(error){last=error;}await new Promise(r=>setTimeout(r,100));}throw Error(expr+(last?' ('+last.message+')':''));};
const admin='/wp-admin/admin?page=pursae-web-app';
const page=()=>base+admin+'&step=5';
const check=async () => {
 await call('Network.clearBrowserCache');
 // RC.5 renders the live check inside the Overview's Diagnostics disclosure. A
 // closed <details> has an empty innerText, so open every disclosure before the
 // report is read (the check itself runs from the same button).
 await ev(`document.querySelectorAll('details').forEach(d=>{d.open=true});true`);
 await ev(`document.querySelector('#pwa-live-check').click();true`);
 await wait(`!document.querySelector('[data-pwa-live-check]')?.hasAttribute('aria-busy') && document.querySelector('#pwa-live-check-results')?.children.length>0`);
 return ev(`document.querySelector('[data-pwa-live-check]').innerText`);
};
const assertion=(name,text,re)=>{assert.match(text,re,name+'\n'+text);console.log(JSON.stringify({index:++ok,name,ok:true,result:text.replace(/\s+/g,' ').slice(0,600)}));};
try {
 await call('Page.enable');await call('Network.enable');await call('Network.clearBrowserCookies');
 await call('Page.navigate',{url:base+'/wp-login'});await wait(`location.href===${JSON.stringify(base+'/wp-login')} && document.readyState==='complete' && !!document.querySelector('#loginform')`);
 await ev(`(()=>{document.querySelector('#user_login').value=${JSON.stringify(process.env.PWA_TEST_USER)};document.querySelector('#user_pass').value=${JSON.stringify(process.env.PWA_TEST_PASSWORD)};document.querySelector('[name=redirect_to]').value=${JSON.stringify(admin)};document.querySelector('#loginform').submit()})()`);
 await wait(`location.href===${JSON.stringify(base+admin)} && document.readyState==='complete' && !!document.querySelector('#pwa-admin-screen')`);
 await call('Page.navigate',{url:page()});await wait(`location.href===${JSON.stringify(page())} && document.readyState==='complete' && !!document.querySelector('#pwa-live-check:not([hidden])')`);
 const m=await ev(`fetch(${JSON.stringify(path)}, {credentials:'omit'}).then(r=>r.json())`);
 assert.ok(m.icons.length && m.screenshots.length);
 if(process.env.PWA_STOCK_CACHE_ONLY==='1'){
  const db=new URL(process.env.DATABASE_URL);
  // The database socket lives in the disposable fixture directory. The fixture
  // may sit anywhere (the evidence runner keeps it under .build/tmp so a small
  // /tmp tmpfs cannot fill up), so the guard is "a pursae-beta-* fixture", not a
  // fixed prefix.
  assert.ok(db.hostname==='localhost' && /\/pursae-beta-[A-Za-z0-9]+$/.test(db.searchParams.get('host')||'') && process.env.PWA_TEST_IMAGES && process.env.PURSAE);
  const stale=await check();
  assertion('real Pursae Cache: warmed page omits link',stale,/public HTML has no manifest link/i);
  assertion('real Pursae Cache: endpoint remains available',stale,/matches the published configuration/i);
  execFileSync(process.env.PURSAE,['cache','flush'],{cwd:process.env.PWA_TEST_IMAGES,env:process.env,stdio:'pipe'});
  assertion('real Pursae Cache: same public URL recovers after purge',await check(),/public HTML links the published manifest/i);
  process.exitCode=0;
 } else {
 assertion('TLS baseline: site HTML',await check(), /public HTML links the published manifest/i);
 assertion('TLS baseline: contents',await check(), /matches the published configuration/i);
 assertion('TLS baseline: image bytes',await check(), /images loaded with the declared sizes|images verified/i);
 const cases=[
  ['missing',/HTML has no manifest link|visitors are not receiving/i],['duplicate',/more than one manifest link|multiple.*manifest/i],
  ['stale',/application name differs|older configuration/i],['scope',/scope differs/i],['malformed',/not valid JSON/i],
  ['manifest404',/HTTP 404/i],['manifest500',/HTTP 500/i],['icon404',/HTTP 404/i,m.icons[0].src],
  ['shot404',/HTTP 404/i,m.screenshots[0].src],['broken-image',/not a PNG or JPEG|not match|invalid image/i,m.icons[0].src],
  ['wrong-file-size',/size differs|dimensions do not match|does not match the declared size/i,m.icons[1].src],
  ['foreign',/no redirects|did not follow|was redirected|redirects were not followed|redirect was not followed/i],
  ['too-large',/larger than.*limit|too large/i],['timeout',/did not finish in time|timed out/i],
 ];
 for(const [mode,re,asset] of cases){set({mode,asset,bytes:process.env.PWA_WRONG_ICON});const text=await check();assertion(mode,text,re);assert.match(text,/failed checks|could not be verified|could not confirm/i);}
 set({});assertion('recovered without cache-buster',await check(),/public HTML links the published manifest/i);
 if (process.env.PWA_PROXY_RECOVERY==='1') {
  const database=new URL(process.env.DATABASE_URL);
  assert.ok(process.env.PWA_TEST_IMAGES && process.env.PURSAE && database.hostname==='localhost'
    // The socket lives in a disposable fixture directory: `pursae-beta-*` for
    // the fixture.sh instances and `pursae-tls-*` for this TLS proxy fixture, both
    // under the runner's TMPDIR (.build/tmp by default, not necessarily /tmp).
    && /\/pursae-(?:beta|tls)-[A-Za-z0-9]+$/.test(database.searchParams.get('host')||'') && database.pathname==='/pwa_beta_tls'
    && process.env.PURSAE_ADDR==='127.0.0.1:18833','cache recovery is limited to the disposable TLS fixture');
  // Phase 7 navigated with a numeric pwa_tab; the RC.5 shell navigates with a
  // destination key, because a numeric pwa_tab is a *destination* index there (the
  // historical ?step=/number contract is the GET deep link, tested by
  // admin_nav_test.go). A GET would discard an unsaved edit, so the navigation is
  // a real form submit of the same submit button the destination row renders;
  // that also saves the current step, exactly like a click by the administrator.
  const DESTINATION_FOR_STEP={0:'overview',1:'app',2:'app',3:'screenshots',5:'overview',6:'installation',7:'screenshots',8:'share',9:'share',10:'share'};
  const goTab=async step=>{
   const key=DESTINATION_FOR_STEP[step]||'overview';
   const submitted=await ev(`(()=>{const screen=document.querySelector('#pwa-admin-screen');if(!screen)return false;const form=screen.closest('form');if(!form)return false;const b=document.createElement('button');b.type='submit';b.name='pwa_tab';b.value=${JSON.stringify(key)};b.hidden=true;form.append(b);form.requestSubmit(b);return true})()`);
   if(!submitted) throw Error('the admin form is missing; cannot navigate to '+key);
   // An unsaved edit makes the shell ask how to leave the screen (Save draft /
   // Discard / Stay). The administrator keeps the edit, so choose Save draft: the
   // server then saves the current step and switches in one request — the exact
   // behaviour this recovery flow depends on.
   await wait(`document.querySelector('#pwa-admin-screen')?.dataset.pwaDest===${JSON.stringify(key)} || !!document.querySelector('dialog.pwa-dialog[open]')`);
   if(await ev(`!!document.querySelector('dialog.pwa-dialog[open]')`)){
    await ev(`(()=>{const b=document.querySelector('dialog.pwa-dialog[open] [data-choice="save"]');if(!b)return false;b.click();return true})()`);
    await wait(`!document.querySelector('dialog.pwa-dialog[open]')`);
   }
   await wait(`document.querySelector('#pwa-admin-screen')?.dataset.pwaDest===${JSON.stringify(key)} && document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced') && document.readyState==='complete'`);
  };
  const publicManifest=()=>ev(`fetch(${JSON.stringify(path)},{credentials:'omit'}).then(r=>r.text())`);
  // RC.5: every publication goes through the review sheet, and the success panel
  // says "Your app is published." instead of rc.4's notice text.
  const publishThroughReview=async()=>{
   await ev(`(()=>{const b=document.querySelector('#pwa-publish')||document.querySelector('button[name=pwa_action][value=publish]');if(!b)return false;b.click();return true})()`);
   await wait(`!!document.querySelector('#pwa-review') || document.body.textContent.includes('Your app is published.')`);
   if(await ev(`!!document.querySelector('#pwa-review')`)) await ev(`(()=>{const b=document.querySelector('#pwa-review .button-primary');if(!b)return false;b.click();return true})()`);
   await wait(`document.body?.textContent.includes('Your app is published.')`);
  };
  // Fail the second of three variant uploads. Published configuration and draft URL must not move.
  const original=await publicManifest();
  await goTab(2);const oldIcon=await ev(`document.querySelector('[name=icon512_src]').value`);
  set({mode:'second-upload-denied',epoch:String(Date.now())});
  const doc=await call('DOM.getDocument');const node=await call('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#pwa-icon-source'});
  await call('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[nodePath.resolve(process.env.PWA_TEST_IMAGES,'icon512.png')]});
  await wait(`document.querySelector('#pwa-icon-status')?.textContent.includes('Could not create all icon sizes')`);
  assert.equal(await ev(`document.querySelector('[name=icon512_src]').value`),oldIcon);
  assert.equal(await publicManifest(),original);
  assertion('partial icon upload recovery',await ev(`document.querySelector('#pwa-icon-status').textContent`),/Draft icons were kept/i);
  set({});await goTab(5);
  const flush=()=>execFileSync(process.env.PURSAE,['cache','flush'],{cwd:nodePath.dirname(modeFile),env:process.env,stdio:'pipe'});
  const epoch=String(Date.now());
  flush();set({cache:['/',path],epoch:'old-public-'+epoch});
  await check(); // independent proxy captures both public responses while configuration A is live
  await goTab(1);
  await ev(`document.querySelector('#pwa_name').value='TLS fixture '+Date.now();document.querySelector('#pwa_name').dispatchEvent(new Event('input',{bubbles:true}));true`);
  await goTab(5);
  assert.equal(JSON.parse(await publicManifest()).name,JSON.parse(original).name);
  await publishThroughReview();
  await goTab(5);
  assertion('independently cached manifest retained configuration A',await check(),/application name differs/i);
  flush();set({cache:['/',path],epoch:'new-public-'+epoch});
  assertion('proxy and host purge serve configuration B',await check(),/matches the published configuration/i);
  await goTab(0);
  await ev(`document.querySelector('.pwa-details summary').click();document.querySelector('[data-unpublish]').click();true`);
  await wait(`!!document.querySelector('dialog[open] .button-primary')`);
  await ev(`document.querySelector('dialog[open] .button-primary').click();true`);
  await wait(`document.body?.textContent.includes('Web App unpublished.')`);
  await goTab(5);
  assertion('withdrawal detects cached public link and old manifest',await check(),/still links the withdrawn manifest/i);
  flush();set({});
  assertion('withdrawal is visible after purge',await check(),/Web App is withdrawn/i);
  await publishThroughReview();
  flush();
 }
 }
}finally{set({});ws.close();}
