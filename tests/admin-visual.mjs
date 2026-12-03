// Local visual evidence only. Requires a seeded, disposable site and Chromium CDP.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const base = process.env.PWA_TEST_URL || 'http://localhost:18829';
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const [tab] = await (await fetch((process.env.PWA_CDP_URL || 'http://localhost:18830')+'/json/list')).json();
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
let seq=0;const pending=new Map();
ws.onmessage=({data})=>{const d=JSON.parse(data),p=pending.get(d.id);if(p){pending.delete(d.id);d.error?p.reject(d.error):p.resolve(d.result);}};
const call=(method,params={})=>new Promise((resolve,reject)=>{pending.set(++seq,{resolve,reject});ws.send(JSON.stringify({id:seq,method,params}));});
const ev=async expression=>(await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
const wait=async expression=>{for(let i=0;i<80;i++){if(await ev(expression))return;await new Promise(r=>setTimeout(r,100));}throw Error(expression);};
const mode=process.argv[2];assert.ok(['before','after'].includes(mode));
const output=process.env.PWA_VISUAL_DIR||'docs/visual';fs.mkdirSync(`${output}/${mode}`,{recursive:true});
const admin='/wp-admin/admin?page=pursae-web-app';
const names=['dashboard','identity','branding','screenshots','installation','publish'];
const user=process.env.PWA_TEST_USER,password=process.env.PWA_TEST_PASSWORD;assert.ok(user&&password);
let count=0;
try{
 await call('Page.enable');await call('Network.enable');await call('Network.clearBrowserCookies');await call('Network.setCacheDisabled',{cacheDisabled:true});
 await call('Page.navigate',{url:base+'/wp-login'});await wait('!!document.querySelector("#loginform")');
 await ev(`(()=>{document.querySelector('#user_login').value=${JSON.stringify(user)};document.querySelector('#user_pass').value=${JSON.stringify(password)};document.querySelector('[name=redirect_to]').value=${JSON.stringify(admin)};document.querySelector('#loginform').submit()})()`);
 await wait('!!document.querySelector("#pwa-admin-screen.pwa-enhanced")');
 for(const width of mode==='before'?[1440,390]:[1920,1440,1280,1024,768,390]){
  await call('Emulation.setDeviceMetricsOverride',{width,height:width>768?975:844,deviceScaleFactor:1,mobile:false});
  for(const [i,name] of names.entries()){
   const url=base+admin+'&step='+i;
   await call('Page.navigate',{url});
   await wait(`location.href===${JSON.stringify(url)} && !!document.querySelector('#pwa-admin-screen.pwa-enhanced') && document.readyState==='complete'`);
   await ev(`document.fonts.ready.then(()=>true)`);
   const sizes=await ev(`({view:innerWidth, body:document.documentElement.scrollWidth, root:document.querySelector('#pwa-admin-screen').scrollWidth, frame:document.querySelector('#pwa-admin-screen').clientWidth})`);
   if(mode==='after'){assert.ok(sizes.body <= width+1 && sizes.root<=sizes.frame+1, `${width} ${name}: ${JSON.stringify(sizes)}`);count++;}
   if(width===1440||width===390){
    const layout=await call('Page.getLayoutMetrics');
    const capture=await call('Page.captureScreenshot',{format:'webp',quality:83,captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.min(4600,layout.cssContentSize.height),scale:1}});
    fs.writeFileSync(`${output}/${mode}/${width}-${name}.webp`,Buffer.from(capture.data,'base64'));
   }
  }
 }
 console.log(`${mode}: captured all six screens at 1440 and 390px; ${count} overflow checks`);
}finally{ws.close();}
