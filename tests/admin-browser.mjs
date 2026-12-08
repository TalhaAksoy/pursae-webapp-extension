// Local disposable Pursae fixture only. Requires Chromium CDP and the PNG/JPEG
// fixtures listed below.
//
// RC.5 phase 2: the eleven sections became five destinations. This harness keeps
// every rc.4 assertion's intent but navigates the way the new shell does:
//   * a panel deep link (?step=N) still opens the owning destination and the
//     matching panel, so the rc.4 section checks stay valid;
//   * "switching screens saves the draft" is now checked by clicking a
//     destination tab (the form submit the no-JavaScript path uses);
//   * the per-section Save/Review footers are gone: the global action bar saves,
//     and publishing always goes through the review sheet.
// See docs/studio/rc5-harness-map.md for the old check → new check mapping.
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
  let statuses; try {statuses=await ev(`[document.querySelector('#pwa-icon-status')?.textContent, ...Array.from(document.querySelectorAll('.pwa-media-status')).map(x=>x.textContent)]`);} catch {}
  throw Error(why + (statuses ? ': '+ statuses.join(' | ') : ''));
};
const ok = async (expr, label) => {assert.ok(await ev(expr),label);console.log(`ok ${++checks} - ${label}`);};
const q = sel => `document.querySelector(${JSON.stringify(sel)})`;
const click = sel => ev(`${q(sel)}.click(); true`);

// Each rc.4 section now lives inside a destination. The helper opens the panel
// the old harness named and verifies both the destination and the panel anchor,
// so a lost section cannot pass silently.
const sections = {
  0: { dest: 'overview', anchor: 'panel-overview' },
  1: { dest: 'app', anchor: 'panel-identity' },
  2: { dest: 'app', anchor: 'panel-branding' },
  3: { dest: 'screenshots', anchor: 'panel-screenshots' },
  4: { dest: 'installation', anchor: 'panel-installation' },
  5: { dest: 'overview', anchor: 'panel-publish' },
};
const step = async n => {
  const section = sections[n];
  assert.ok(section, `no destination for rc.4 step ${n}`);
  await call('Page.navigate', { url: `${base}${admin}&step=${n}` });
  await wait(`${q('#pwa-admin-screen')}?.dataset.pwaDest === ${JSON.stringify(section.dest)} && !!${q('#' + section.anchor)}`, 'step '+n);
  await wait(`${q('#pwa-admin-screen')}?.classList.contains('pwa-enhanced')`, 'enhanced '+n);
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

  await ok(`document.querySelectorAll('.pwa-destination').length===5 && !!${q('#pwa-status-pill')} && !!${q('#pwa-actionbar')}`, 'five destinations and the global action bar');
  await step(1);
  await ok(`!${q('.pwa-details')}.open && ${q('#pwa_lang')}.tagName==='SELECT'`, 'the App screen keeps the language select and a collapsed Advanced disclosure');
  await step(0);
  await ok(`!!${q('.pwa-setup progress')} && ${q('.pwa-setup-head span')}.textContent==='Step 1 of 3'`, 'the first-run stepper reports "Step 1 of 3"');
  await step(1);
  const set = (sel,val) => ev(`(()=>{const a=${q(sel)};if(!a)throw Error('missing '+${JSON.stringify(sel)});a.value=${JSON.stringify(val)};a.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await set('#pwa_name','PWA UI test');
  await set('#pwa_short_name','PWA Test');
  await set('#pwa_description','A short description for the web app.');
  await ok(`${q('[data-preview-name]')}.textContent==='PWA UI test' && ${q('[data-counter]')}.textContent.startsWith('36') && ${q('[data-preview-origin]')}.textContent==='Unsaved draft' && ${q('#pwa-status-pill')}.dataset.state==='unsaved'`, 'identity preview, count and the unsaved pill update live');
  await step(2);
  await set('#pwa_theme','#2468AC');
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
  await ok(`${q('.pwa-mask-preview')} && !!${q('.pwa-mask-preview img')}`, 'the maskable preview shows the generated icon');
  // Identity and branding are one destination: fill the identity fields here and
  // save both rc.4 panels (1 and 2) in one submit.
  await set('#pwa_name','PWA UI test');
  await set('#pwa_short_name','PWA Test');
  await set('#pwa_description','A short description for the web app.');
  await ev(`(()=>{document.querySelector('#pwa-admin-screen').closest('form').requestSubmit(document.querySelector('[data-save-draft]'));return true})()`);
  await wait(`document.body?.textContent.includes('Draft saved.')`, 'app draft saved');
  await step(3);
  // RC.5 phase 4 replaced the rc.2 fixed-slot media groups with the gallery: one
  // Add menu with the three acquisition paths. The shared Media Library dialog is
  // the same picker, so the rest of this check keeps its intent.
  await ok(`!!${q('#pwa-gallery')} && !document.querySelector('#pwa-gallery [data-pwa-shot]') && document.querySelectorAll('[data-pwa-add-open]').length===1`, 'the empty Screenshots destination offers one Add menu');
  await click('[data-pwa-add-open]');
  await click('[data-pwa-add="library"]');
  await wait(`!!${q('.pwa-library[open]')}`, 'gallery media library');
  await set('.pwa-library-search','mobile');
  await ev(`${q('.pwa-library-search')}.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))`);
  await wait(`Array.from(document.querySelectorAll('.pwa-library-item:not(:disabled)')).some(b=>b.textContent.includes('720 × 1280'))`, 'valid public library screenshot');
  await click('.pwa-library-item:not(:disabled)');
  await wait(`${q('[name=mobile_1_w]')}?.value==='720' && !${q('.pwa-library')}`, 'existing media chosen');
  const dropImages=(selector, items)=>ev(`(()=>{const d=new DataTransfer();for(const item of ${JSON.stringify(items)}){const bytes=Uint8Array.from(atob(item.bytes),c=>c.charCodeAt(0));d.items.add(new File([bytes],item.name,{type:item.type}));}${q(selector)}.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));})()`);
  const mobile=fs.readFileSync(path.join(fixtures,'mobile.png')).toString('base64');
  await dropImages('#pwa-gallery',[{bytes:mobile,name:'second-mobile.png',type:'image/png'},{bytes:mobile,name:'third-mobile.png',type:'image/png'}]);
  await wait(`['mobile_2','mobile_3'].every(x=>document.querySelector('[name='+x+'_w]')?.value==='720')`,'bulk portrait media');
  await set('[name=mobile_1_label]','Original mobile');
  await set('[name=mobile_2_label]','Second mobile');
  await set('[name=mobile_3_label]','Third mobile');
  await click('#pwa-gallery [data-pwa-shot]:nth-child(2) [data-pwa-shot-move="-1"]');
  await ok(`${q('#pwa-gallery [data-pwa-shot] [name=mobile_1_label]')}.value==='Second mobile'`, 'keyboard-accessible reorder rewrites the slots');
  await click('#pwa-gallery [data-pwa-shot]:nth-child(3) [data-pwa-shot-remove]');
  await wait(`!!${q('dialog.pwa-confirm-dialog[open]')}`, 'removal asks for confirmation');
  await click('dialog.pwa-confirm-dialog .pwa-danger');
  await wait(`!document.querySelector('[name=mobile_3_src]')`, 'removal clears only the draft slot');
  await ok(`!${q('[name=mobile_3_src]')}`, 'removing a card clears only the draft slot');
  // The gallery's own "open" action is the focused design editor; opening and
  // leaving it proves the card is reachable without changing the draft.
  await click('#pwa-gallery [data-pwa-shot] [data-pwa-shot-edit]');
  await wait(`!!${q('#pwa-shot-designer')} && !${q('#pwa-shot-designer')}.hidden`, 'design editor opens from the gallery');
  await click('#pwa-shot-designer [data-pwa-workspace-back]');
  await wait(`${q('#pwa-shot-designer')}.hidden && !!${q('#pwa-gallery')}`, 'design editor returns to the gallery');
  await ok(`!!${q('#pwa-gallery')}`, 'larger screenshot preview opens');
  await ev(`(() => { const b = document.querySelector('[data-pwa-gallery-group="desktop"]'); b.click(); return true; })()`);
  await dropImages('#pwa-gallery [data-pwa-gallery-pane="desktop"]',[{bytes:jpeg,name:'dropped-desktop.jpg',type:'image/jpeg'}]);
  await wait(`${q('[name=desktop_1_w]')}?.value==='1280'`, 'desktop upload');
  // The Screenshots destination saves the gallery (and any designer designs) in
  // one submit; there is no per-section footer any more.
  await ev(`(()=>{document.querySelector('#pwa-admin-screen').closest('form').requestSubmit(document.querySelector('[data-save-draft]'));return true})()`);
  await wait(`document.body?.textContent.includes('Draft saved.')`, 'screenshots draft saved');
  await step(4);
  await set('#pwa_install_label','Get the app');
  await ev(`(()=>{document.querySelector('#pwa-admin-screen').closest('form').requestSubmit(document.querySelector('[data-save-draft]'));return true})()`);
  await wait(`${q('#pwa-admin-screen')}?.classList.contains('pwa-enhanced')`, 'install label saved');
  await step(1);
  await ok(`${q('#pwa-install-preview')}.textContent==='Get the app'`, 'the shared install preview follows the saved label');
  await step(5);
  await ok(`!!${q('.pwa-readiness')} && !!${q('button[value=publish]')} && !${q('.pwa-error')}`, 'the Overview readiness rows and the global publish action are offered');

  // Switching screens with the form submit (the no-JavaScript path) saves the
  // draft explicitly and says so.
  await step(1);
  await set('#pwa_short_name','Saves on switch');
  await ev(`(()=>{const b=document.createElement('button');b.type='submit';b.name='pwa_tab';b.value='screenshots';b.hidden=true;document.querySelector('#pwa-admin-screen').closest('form').append(b);b.click();return true})()`);
  await wait(`!!${q('dialog.pwa-dialog[open]')}`, 'dirty destination switch asks first');
  await click('dialog.pwa-dialog .button-primary');
  await wait(`document.body?.textContent.includes('Draft saved.') && ${q('#pwa-admin-screen')}?.dataset.pwaDest==='screenshots'`, 'destination switch saved the draft');
  await step(1);
  await ok(`${q('#pwa_short_name')}.value==='Saves on switch'`, "the dialog's Save draft choice stores the fields and then switches screens");

  const request=()=>fetch(base+'/wp-json/pursae-web-app/v1/manifest');
  assert.equal((await request()).status,404);
  // The first publication is the last first-run stage: one "Publish app" button.
  await call('Page.navigate', { url: `${base}${admin}&setup=3` });
  await wait(`${q('#pwa-admin-screen')}?.dataset.pwaDest === 'overview' && !!${q('#pwa-publish')}`, 'setup stage 3');
  await click('#pwa-publish');
  await wait(`document.body?.textContent.includes('Your app is published.')`, 'published');
  let manifest=await (await request()).json();
  assert.equal(manifest.id,'/');
  assert.equal(manifest.name,'PWA UI test');
  assert.equal(manifest.theme_color,'#2468ac');
  // The third card was removed in the gallery, so two labelled screenshots in the
  // reordered draft reach the manifest.
  assert.deepEqual(manifest.screenshots.map(x=>x.label||''),['Second mobile','Original mobile','dropped-desktop.jpg']);
  console.log(`ok ${++checks} - the first-run publish keeps the stable ID and the screenshot order`);

  await step(5);
  // RC.5: the global action bar keeps one primary. With nothing pending it is a
  // disabled "Publish changes" that explains itself (there is no rc.4 "Up to
  // date" tab any more).
  await ok(`(() => { const b = ${q('#pwa-publish')}; return (!b || b.disabled) && document.body.textContent.includes('No changes to publish'); })()`, 'unchanged publication offers no republish action');
  await step(1);
  await ok(`!${q('.pwa-setup')} && ${q('[data-save-draft]')}.disabled && ${q('#pwa_app_id')}.readOnly`, 'published sites use management mode and lock app identity');

  // Discard: the in-page dialog's Discard choice navigates without writing.
  await set('#pwa_name','Discard me');
  await wait(`${q('#pwa-status-pill')}.dataset.state==='unsaved'`, 'unsaved pill before discard');
  await ev(`(()=>{const b=document.createElement('button');b.type='submit';b.name='pwa_tab';b.value='screenshots';b.hidden=true;document.querySelector('#pwa-admin-screen').closest('form').append(b);b.click();return true})()`);
  await wait(`!!${q('dialog.pwa-dialog[open]')}`,'dirty navigation dialog');
  await click('dialog.pwa-dialog .button:not(.button-primary)');
  await wait(`${q('#pwa-admin-screen')}?.dataset.pwaDest==='screenshots'`, 'discard navigated');
  await step(1);
  await ok(`${q('#pwa_name')}.value==='PWA UI test'`, 'discard returns to the saved draft without writing');
  await set('#pwa_name','Draft name only');
  await ev(`(()=>{const form=document.querySelector('#pwa-admin-screen').closest('form');form.requestSubmit(document.querySelector('[data-save-draft]'));return true})()`);
  await wait(`${q('#pwa-admin-screen')}?.classList.contains('pwa-enhanced')`, 'draft saved');
  await step(5);
  manifest=await (await request()).json();
  assert.equal(manifest.name,'PWA UI test');
  await ok(`${q('button[value=publish]')}.textContent==='Publish changes' && document.body.textContent.includes('Unpublished changes')`, 'editing saves the draft without replacing the public manifest');

  await step(0);
  await click('.pwa-details summary');
  await click('[data-unpublish]');
  await wait(`!!${q('dialog[open]')}`, 'unpublish asks for confirmation');
  await click('dialog[open] .button-primary');
  await wait(`document.body?.textContent.includes('Web App unpublished.')`,'unpublished');
  assert.equal((await request()).status,404);
  await step(5);
  await click('button[value=publish]');
  await wait(`!!${q('#pwa-review')}`, 'review before republish');
  await click('#pwa-review button[value=publish_confirm]');
  await wait(`document.body?.textContent.includes('Your app is published.')`, 'republished');
  assert.equal((await (await request()).json()).id,'/');
  console.log(`ok ${++checks} - confirmation, unpublish and republish preserve the app identity`);
} finally {ws.close();}
