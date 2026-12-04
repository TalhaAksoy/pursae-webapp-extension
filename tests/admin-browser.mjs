// Local disposable Pursae v0.6.6 fixture only. Requires alpha.2 with explicit
// admin:scripts grant, Chromium CDP, and PNG/JPEG fixtures listed below.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const base = process.env.PWA_TEST_URL || 'http://localhost:18829';
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const cdp = process.env.PWA_CDP_URL || 'http://localhost:18830';
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
const fixtures = process.env.PWA_TEST_IMAGES;
assert.ok(user && password && fixtures);
const jpeg = fs.readFileSync(path.join(fixtures, 'desktop.jpg')).toString('base64');
const [tab] = await (await fetch(cdp + '/json/list')).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r,j) => {ws.onopen=r;ws.onerror=j;});
let id = 0, checks=0;
const pending = new Map();
ws.onmessage = e => {
  const d=JSON.parse(e.data), p=pending.get(d.id);
  if (p) {pending.delete(d.id); if(d.error) p.reject(d.error); else p.resolve(d.result);}
};
const call = (method, params = {}) => new Promise((resolve,reject) => {pending.set(++id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
const ev = async expression => {
  const r = await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
  return r.result.value;
};
const wait = async (expr, why) => {
  for (let i=0;i<100;i++) {if (await ev(expr)) return;await new Promise(r=>setTimeout(r,100));}
  let statuses; try {statuses=await ev(`Array.from(document.querySelectorAll('.pwa-media-status')).map(x=>x.textContent)`);} catch {}
  throw Error(why + (statuses ? ': '+ statuses.join(' | ') : ''));
};
const ok = async (expr, label) => {assert.ok(await ev(expr),label);console.log(`ok ${++checks} - ${label}`);};
const q = sel => `document.querySelector(${JSON.stringify(sel)})`;
const click = sel => ev(`${q(sel)}.click(); true`);
// Phase 7 renders only the active group's secondary nav, so this harness posts
// the same pwa_tab field a real tab button posts (through requestSubmit) instead
// of clicking an element that may live in another group. That keeps the
// historical "switching tabs saves the draft" behaviour under test, which a GET
// deep link would skip.
const step = async n => {
  await ev(`(()=>{const form=${q('#pwa-admin-screen')}.closest('form');const button=document.createElement('button');button.type='submit';button.name='pwa_tab';button.value='${n}';button.hidden=true;form.append(button);form.requestSubmit(button);return true})()`);
  await wait(`${q('input[name=pwa_step]')}?.value === '${n}' && ${q('#pwa-admin-screen')}?.classList.contains('pwa-enhanced')`, 'tab '+n);
};
const choose = async (sel, file) => {
  const {root}=await call('DOM.getDocument');
  const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector:sel});
  assert.ok(nodeId);
  await call('DOM.setFileInputFiles',{files:[path.resolve(fixtures,file)],nodeId});
};
const admin = '/wp-admin/admin?page=pursae-web-app';
try {
  await call('Network.enable');
  await call('Network.clearBrowserCache');
  await call('Network.setCacheDisabled',{cacheDisabled:true});
  await call('Network.clearBrowserCookies');
  await call('Page.navigate',{url:base+'/wp-login'});
  await wait(!!user && `!!${q('#loginform')}`, 'login form');
  await ev(`(() => {${q('#user_login')}.value=${JSON.stringify(user)}; ${q('#user_pass')}.value=${JSON.stringify(password)}; ${q('[name=redirect_to]')}.value=${JSON.stringify(admin)};${q('#loginform')}.submit()})()`);
  await wait(`!!${q('#pwa-admin-screen.pwa-enhanced')}`, 'admin initial render');
  await ok(`document.querySelectorAll('.pwa-group').length===3 && ${q('.pwa-tabs')}.children.length===2 && !!${q('#pwa-app-preview')}`, 'three group destinations, the Manage secondary nav (Dashboard · Publish) and the shared preview');
  await step(1);
  await ok(`!!${q('.pwa-setup progress')} && !${q('.pwa-details')}.open && ${q('#pwa_lang')}.tagName==='SELECT'`, 'first-time setup, language select and collapsed advanced fields');
  const set = (sel,val) => ev(`(()=>{const a=${q(sel)};a.value=${JSON.stringify(val)};a.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await set('#pwa_name','PWA UI test');
  await set('#pwa_short_name','PWA Test');
  await set('#pwa_description','A short description for the web app.');
  await ok(`${q('[data-preview-name]')}.textContent==='PWA UI test' && ${q('[data-counter]')}.textContent.startsWith('36') && ${q('[data-preview-origin]')}.textContent==='Unsaved draft'`, 'identity preview, count and unsaved status update live');
  await step(2);
  await set('.pwa-hex','#2468AC');
  await ok(`${q('#pwa_theme')}.value==='#2468ac' && ${q('.pwa-preview-device')}.style.getPropertyValue('--preview-theme')==='#2468ac'`, 'editable hex updates color and live preview');
  await click('#pwa-generate-icon');
  await wait(`!!${q('.pwa-library[open]')}`, 'icon source picker');
  await call('Page.enable');
  await call('Page.setInterceptFileChooserDialog',{enabled:true});
  await click('.pwa-library-upload');
  await choose('#pwa-icon-source','icon512.png');
  await call('Page.setInterceptFileChooserDialog',{enabled:false});
  await wait(`${q('#pwa-icon-status')}.textContent.startsWith('Three icons created')`, 'first-source generation');
  await ok(`['192','512','180'].every((x,i)=>document.querySelector('[name='+['icon192','icon512','apple'][i]+'_w]').value===x)`, 'one source generates and uploads all three PNG icon sizes');
  await step(3);
  await ok(`document.querySelectorAll('.pwa-media-group .pwa-add').length===2 && !${q('.pwa-media-card')}`, 'empty groups use one shared uploader each');
  await click('[data-group=mobile] .pwa-add');
  await wait(`!!${q('.pwa-library[open]')}`, 'gallery media library');
  await set('.pwa-library-search','mobile');
  await ev(`${q('.pwa-library-search')}.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))`);
  await wait(`Array.from(document.querySelectorAll('.pwa-library-item:not(:disabled)')).some(b=>b.textContent.includes('720 × 1280'))`, 'valid public library screenshot');
  await click('.pwa-library-item:not(:disabled)');
  await wait(`${q('[name=mobile_1_w]')}?.value==='720' && !${q('.pwa-library')}`, 'existing media chosen');
  const dropImages=(selector, items)=>ev(`(()=>{const d=new DataTransfer();for(const item of ${JSON.stringify(items)}){const bytes=Uint8Array.from(atob(item.bytes),c=>c.charCodeAt(0));d.items.add(new File([bytes],item.name,{type:item.type}));}${q(selector)}.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));})()`);
  const mobile=fs.readFileSync(path.join(fixtures,'mobile.png')).toString('base64');
  await dropImages('[data-group=mobile] .pwa-add',[{bytes:mobile,name:'second-mobile.png',type:'image/png'},{bytes:mobile,name:'third-mobile.png',type:'image/png'}]);
  await wait(`['mobile_2','mobile_3'].every(x=>document.querySelector('[name='+x+'_w]')?.value==='720')`,'bulk portrait media');
  await set('[name=mobile_1_label]','Original mobile');
  await set('[name=mobile_2_label]','Second mobile');
  await set('[name=mobile_3_label]','Third mobile');
  await click('[data-group=mobile] .pwa-media-card:nth-child(2) [data-dir="-1"]');
  await ok(`${q('[name=mobile_1_label]')}.value==='Second mobile' && ${q('.pwa-preview-gallery [data-shot=mobile]:not([hidden])')}.alt==='Second mobile'`, 'keyboard-accessible reorder updates the gallery preview');
  await click('[data-group=mobile] .pwa-media-card:nth-child(3) .pwa-remove');
  await ok(`!${q('[name=mobile_3_src]')}`, 'removing a card clears only the draft slot');
  await click('[data-group=mobile] .pwa-media-preview');
  await ok(`!!${q('.pwa-image-dialog[open] img')}`, 'larger screenshot preview opens');
  await click('.pwa-image-dialog button');
  await dropImages('[data-group=desktop] .pwa-add',[{bytes:jpeg,name:'dropped-desktop.jpg',type:'image/jpeg'}]);
  await wait(`${q('[name=desktop_1_w]')}?.value==='1280'`, 'desktop upload');
  await click('[data-preview-mode=desktop]');
  await ok(`!!${q('.pwa-preview-gallery [data-shot=desktop]:not([hidden])')}`, 'desktop preview shows landscape screenshot');
  await step(4);
  await set('#pwa_install_label','Get the app');
  await ok(`${q('#pwa-install-preview')}.textContent==='Get the app'`, 'install button preview follows its label');
  await step(5);
  await ok(`!!${q('button[value=publish]')} && !!${q('.pwa-checklist')} && !${q('.pwa-error')}`, 'review groups checks and offers first publication');
  const request=()=>fetch(base+'/wp-json/pursae-web-app/v1/manifest');
  assert.equal((await request()).status,404);
  await click('button[value=publish]');
  await wait(`${q('input[name=pwa_step]')}?.value==='0' && document.body.textContent.includes('Your Web App configuration has been published.')`, 'published');
  let manifest=await (await request()).json();
  assert.equal(manifest.id,'/');
  assert.equal(manifest.name,'PWA UI test');
  assert.equal(manifest.theme_color,'#2468ac');
  assert.deepEqual(manifest.screenshots.map(x=>x.label||''),['Second mobile','Original mobile','']);
  console.log(`ok ${++checks} - publication retains stable ID and reflects screenshot order`);
  await step(5);
  await ok(`!${q('button[value=publish]')} && document.body.textContent.includes('Up to date')`, 'unchanged publication offers no republish action');
  await step(1);
  await ok(`!${q('.pwa-setup')} && ${q('[data-save-draft]')}.disabled && ${q('#pwa_app_id')}.readOnly`, 'published sites use management mode and lock app identity');
  await set('#pwa_name','Discard me');
  await click('.pwa-discard');
  await wait(`!!${q('dialog[open]')}`,'discard confirmation');
  await click('dialog .button-primary');
  await wait(`${q('#pwa_name')}?.value==='PWA UI test'`,'discard returns to saved draft');
  await set('#pwa_name','Draft name only');
  await step(5);
  manifest=await (await request()).json();
  assert.equal(manifest.name,'PWA UI test');
  await ok(`${q('button[value=publish]')}.textContent==='Publish changes' && document.body.textContent.includes('Unpublished draft changes')`, 'editing saves draft without replacing public manifest');
  await step(0);
  await click('.pwa-details summary');
  await click('[data-unpublish]');
  await wait(`!!${q('dialog[open]')}`, 'unpublish asks for confirmation');
  await click('dialog .button-primary');
  await wait(`document.body?.textContent.includes('Web App unpublished.')`,'unpublished');
  assert.equal((await request()).status,404);
  await step(5);
  await click('button[value=publish]');
  await wait(`${q('input[name=pwa_step]')}?.value==='0'`, 'republished');
  assert.equal((await (await request()).json()).id,'/');
  console.log(`ok ${++checks} - confirmation, unpublish and republish preserve the app identity`);
} finally {ws.close();}
