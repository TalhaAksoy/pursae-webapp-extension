import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/install.js', import.meta.url), 'utf8');
const helpCode = fs.readFileSync(new URL('../assets/js/install-help.js', import.meta.url), 'utf8');
function setup({secure = true, standalone = false, count = 1} = {}) {
  class El { closest() { return this; } }
  const link = new El(); link.hidden = true;
  const global = {}, doc = {};
  const children = [];
  const document = {
    querySelectorAll(selector) { return selector.startsWith('a.') ? [link] : Array(count).fill({href:'https://app.test/wp-json/pursae-web-app/v1/manifest'}); },
    documentElement: {lang:'en'},
    addEventListener(name, handler) { doc[name] = handler; },
    createElement() { return {setAttribute(){},textContent:''}; },
  };
  link.replaceWith = x => children.push(x);
  const window = {isSecureContext:secure};
  const sandbox = {window, document, URL, location:{origin:'https://app.test'},
    navigator:{standalone,userAgent:'Firefox'}, Element:El,
    matchMedia:()=>({matches:false,addEventListener(){}}),
    addEventListener(name,handler){global[name]=handler;}};
  // The manual guidance and help dialog are a separate, lazily requested asset.
  vm.runInNewContext(helpCode, sandbox);
  vm.runInNewContext(code, sandbox);
  return {link,doc,global,children,click:()=>doc.click({target:link,preventDefault(){}})};
}
test('the rc.2 guidance text is not part of the always-loaded controller', () => {
  assert.doesNotMatch(code, /Add to Home Screen/);
  assert.match(helpCode, /Add to Home Screen/);
});
test('insecure contexts and duplicate manifests get no controller', () => {
  for (const config of [{secure:false},{count:2}]) {const r=setup(config);assert.equal(r.link.hidden,true);assert.equal(r.doc.click,undefined);}
});
test('standalone and appinstalled hide the button', () => {
  assert.equal(setup({standalone:true}).link.hidden,true);
  const r=setup();assert.equal(r.link.hidden,false);r.global.appinstalled();assert.equal(r.link.hidden,true);
});
test('only the user action requests prompt, which cannot be reused', async () => {
  const r=setup();let requests=0;
  r.global.beforeinstallprompt({preventDefault(){},prompt:async()=>{requests++;},userChoice:Promise.resolve({outcome:'dismissed'})});
  assert.equal(requests,0);
  await r.click();
  assert.equal(requests,1);
  await r.click();
  assert.equal(requests,1);
  assert.match(r.children[0].textContent,/browser menu/);
});
