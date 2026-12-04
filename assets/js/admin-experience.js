(() => {
  'use strict';
  const root=document.querySelector('#pwa-admin-screen');
  if(!root || new URLSearchParams(location.search).get('page')!=='pursae-web-app')return;
  // Shared Media Library URL rule (assets/js/media-url.js), bound to this
  // site's layout so a subdirectory install previews the right URLs.
  const media=globalThis.pursaeMediaURL?.create({home:root.dataset.pwaHome,uploads:root.dataset.pwaUploads,rest:root.dataset.pwaRest});
  if(!media)return;
  const q=(selector,node=root)=>node.querySelector(selector);
  const t=(en,tr)=>root.dataset.lang==='tr'?tr:en;
  // Phase 7: optional-enhancements checklist on the Dashboard. Dismissal is a
  // per-browser convenience (localStorage), never a site setting, and it only
  // hides a checklist — publishing is never affected.
  const enhancements=q('[data-pwa-enhancements]');
  if(enhancements){
    let dismissed=false;
    try{dismissed=localStorage.getItem('pwa-studio-enhancements-dismissed-v1')==='1';}catch{}
    if(dismissed)enhancements.hidden=true;
    const dismiss=q('[data-pwa-enhancements-dismiss]',enhancements);
    if(dismiss){
      dismiss.hidden=false;
      dismiss.addEventListener('click',()=>{
        try{localStorage.setItem('pwa-studio-enhancements-dismissed-v1','1');}catch{}
        enhancements.hidden=true;
        const modules=q('.pwa-modules');
        if(modules){modules.setAttribute('tabindex','-1');modules.focus();}
      });
    }
  }
  // Dashboard: show the last live-check result recorded by this browser. The
  // result is never stored on the site; without a readable value the neutral
  // server text stays. A stale result is labelled with its date.
  const liveResult=q('[data-pwa-live-result]');
  if(liveResult){
    try{
      const stored=JSON.parse(localStorage.getItem('pwa-studio-live-check-result-v1')||'null');
      const lang=root.dataset.lang==='tr'?'tr':'en';
      // A result recorded in the other language is not mixed into this page; the
      // neutral server text (already localised) stays instead.
      if(stored&&stored.lang===lang&&typeof stored.summary==='string'&&stored.summary&&typeof stored.at==='number'){
        const when=new Date(stored.at).toLocaleString(root.dataset.lang==='tr'?'tr-TR':'en-GB');
        liveResult.textContent=stored.summary+' · '+when;
      }
    }catch{}
  }
  // Server-side save/publish notices render outside this screen; mirror them
  // into a polite live region so a screen reader announces the result of the
  // reload it just performed.
  const notices=[...document.querySelectorAll('.notice')].filter(node=>!root.contains(node));
  if(notices.length){
    const live=document.createElement('p');
    live.className='pwa-sr-only';
    live.setAttribute('role','status');
    live.setAttribute('aria-live','polite');
    live.textContent=notices.map(node=>node.textContent.trim()).filter(Boolean).join(' ');
    root.append(live);
  }
  // Post-publish cache invalidation (ARCHITECTURE §10.1): publish writes the
  // options, not the page cache, so the freshly reloaded admin page performs one
  // purge through the administrator's own session. Draft saves never reach this
  // branch. A missing route or a denied request falls back to the visible manual
  // instruction and never claims success.
  if(root.dataset.pwaJustPublished==='1'&&media.rest){
    const note=document.getElementById('pwa-cache-purge-status');
    (async()=>{
      try{
        const nonceResponse=await fetch(media.adminAjax('rest-nonce'),{credentials:'same-origin',cache:'no-store',redirect:'error'});
        const nonce=(await nonceResponse.text()).trim();
        if(!nonceResponse.ok||!/^[A-Za-z0-9_-]{6,100}$/.test(nonce))throw Error('nonce');
        const prefix=media.rest.replace(/\/wp-json\/wp\/v2\/media$/,'');
        const purge=await fetch(prefix+'/wp-json/pursae/v1/cache/purge',{method:'POST',credentials:'same-origin',redirect:'error',
          headers:{'X-WP-Nonce':nonce,'Content-Type':'application/json'},body:'{"all":true}'});
        if(!purge.ok)throw Error('purge');
        if(note)note.textContent=t('Page cache purged. Reload the public page to see the published changes.','Sayfa önbelleği temizlendi. Yayımlanan değişiklikleri görmek için herkese açık sayfayı yenileyin.');
      }catch{
        if(note)note.textContent=t('The page cache could not be purged automatically. Use Pursae Cache → Toolbox → Purge All.','Sayfa önbelleği otomatik temizlenemedi. Pursae Cache → Araçlar → Tümünü temizle yolunu kullanın.');
      }
    })();
  }
  const form=root.closest('form');
  const context=q('input[name=pwa_step]').value;
  const baseline=JSON.stringify([...new FormData(form)]);
  let dirty=false, submitted=false;
  const state=q('.pwa-save-state');
  const save=q('[data-save-draft]');
  const discard=q('.pwa-discard');
  const origin=q('[data-preview-origin]');
  const initialOrigin=origin?origin.textContent:'';
  function dirtyState(){
    dirty=JSON.stringify([...new FormData(form)])!==baseline;
    root.classList.toggle('pwa-dirty',dirty);
    if(state)state.textContent=dirty ? t('Unsaved changes · switching tabs saves the draft','Kaydedilmemiş değişiklikler · sekme değiştirmek taslağı kaydeder') : t('Editing saved draft','Kayıtlı taslak düzenleniyor');
    if(save)save.disabled=!dirty;
    if(discard)discard.hidden=!dirty;
    if(origin)origin.textContent=dirty?t('Unsaved draft','Kaydedilmemiş taslak'):initialOrigin;
  }
  function confirmation(trigger, title, description, confirm, run, closed=()=>{}){
    const d=document.createElement('dialog');
    const h=document.createElement('h2');h.id='pwa-confirm-title';h.textContent=title;
    const p=document.createElement('p');p.textContent=description;
    const bar=document.createElement('div');bar.className='pwa-toolbar';
    const stop=document.createElement('button');stop.className='button';stop.type='button';stop.textContent=t('Cancel','İptal');
    const go=document.createElement('button');go.className='button button-primary';go.type='button';go.textContent=confirm;
    d.setAttribute('aria-labelledby',h.id);
    stop.addEventListener('click',()=>d.close());
    go.addEventListener('click',()=>{d.close();run();});
    d.addEventListener('close',()=>{closed();d.remove();trigger.focus();},{once:true});
    bar.append(stop,go);d.append(h,p,bar);root.append(d);d.showModal();stop.focus();
  }
  discard?.addEventListener('click',()=>confirmation(discard,t('Discard unsaved changes?','Kaydedilmemiş değişiklikler geri alınsın mı?'),t('This restores the saved draft on this tab. Any uploaded files remain in Media Library.','Bu sekmede kayıtlı taslak geri yüklenir. Yüklenen dosyalar Medya Kitaplığı’nda kalır.'),t('Discard changes','Değişiklikleri geri al'),()=>{submitted=true;location.assign('/wp-admin/admin?page=pursae-web-app&step='+context);}));
  let confirmed=false, confirmationOpen=false;
  form.addEventListener('submit',event=>{
    if(event.defaultPrevented)return;
    if(submitted){event.preventDefault();return;}
    const trigger=event.submitter;
    const action=trigger?.name==='pwa_action'?trigger.value:'';
    if(action==='unpublish'&&!confirmed){
      event.preventDefault();if(confirmationOpen)return;confirmationOpen=true;
      confirmation(trigger,t('Unpublish the Web App?','Web App yayından kaldırılsın mı?'),t('This removes public install metadata. Your saved draft stays; installed apps are not removed from devices.','Herkese açık yükleme bilgileri kaldırılır. Kayıtlı taslak kalır; cihazlardaki kurulumlar silinmez.'),t('Unpublish','Yayından kaldır'),()=>{confirmed=true;trigger.value='unpublish_confirm';form.requestSubmit(trigger);},()=>{confirmationOpen=false;});
      return;
    }
    submitted=true;
    // Keep the submitter enabled so the browser includes its name/value.
    if(state) state.textContent=t('Saving…','Kaydediliyor…');
    if(trigger&&action==='publish')trigger.textContent=t('Publishing…','Yayımlanıyor…');
  });
  window.addEventListener('pageshow',()=>{submitted=false;confirmed=false;});
  window.addEventListener('beforeunload',event=>{if(dirty&&!submitted){event.preventDefault();event.returnValue='';}});


  const preview=q('.pwa-preview-device');
  const gallery=q('.pwa-preview-gallery');
  const carousel=q('.pwa-preview-controls');
  let cursor=0;
  function photos(){
    // The install-interface designer has its own preview panel; the shared app
    // preview is not rendered on that tab.
    if(!preview||!gallery||!carousel)return 0;
    const mode=preview.dataset.mode;
    const expected=mode==='mobile'?'mobile':'desktop';
    const images=[...gallery.querySelectorAll('img')].filter(im=>im.dataset.shot===expected);
    if(cursor>=images.length)cursor=0;
    for(const image of gallery.querySelectorAll('img'))image.hidden=mode==='home'||image!==images[cursor];
    carousel.hidden=mode==='home'||images.length<2;
    q('span',carousel).textContent=images.length?`${cursor+1} / ${images.length}`:'';
    return images.length;
  }
  for(const button of root.querySelectorAll('[data-preview-mode]')){
    button.hidden=false;
    button.addEventListener('click',()=>{
      preview.dataset.mode=button.dataset.previewMode;
      for(const b of root.querySelectorAll('[data-preview-mode]'))b.setAttribute('aria-pressed',String(b===button));
      cursor=0;photos();
    });
  }
  for(const button of carousel?carousel.querySelectorAll('[data-preview-slide]'):[])button.addEventListener('click',()=>{
    const n=photos();cursor=(cursor+Number(button.dataset.previewSlide)+n)%n;photos();
  });
  const textBindings=[['#pwa_name','[data-preview-name]'],['#pwa_short_name','[data-preview-short]'],['#pwa_description','[data-preview-description]'],['#pwa_install_label','#pwa-install-preview']];
  function ink(hex){
    const rgb=(hex.slice(1).match(/../g)||[]).map(v=>{const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});
    const light=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    return light>.179?'#000':'#fff';
  }
  function paint(){
    for(const [input,output] of textBindings){const a=q(input),b=q(output);if(a&&b)b.textContent=a.value||b.dataset.default||'';}
    for(const counter of root.querySelectorAll('[data-counter]')){const field=document.getElementById(counter.dataset.counter);if(field)counter.textContent=`${[...field.value].length} / ${field.maxLength}`;}
    const panel=q('#pwa-app-preview');
    if(!panel||!preview)return;
    for(const [name,hex] of [['theme',q('#pwa_theme')?.value||panel.dataset.previewTheme],['bg',q('#pwa_background')?.value||panel.dataset.previewBg]]){
      preview.style.setProperty('--preview-'+name,hex);
      preview.style.setProperty(name==='theme'?'--preview-button-ink':'--preview-ink',ink(hex));
    }
  }
  // Same rule as the Go validator (assets/js/media-url.js): no query, or exactly
  // the Media Library's file version (?v=), which is kept so the preview shows
  // the current version.
  const imagePath=src=>media.upload(src)||'';
  function paintMedia(){
    if(!gallery)return;
    if(context==='2'){
      const image=imagePath(q('[name=icon512_src]')?.value)||imagePath(q('[name=icon192_src]')?.value);
      for(const frame of root.querySelectorAll('.pwa-brand-primary .pwa-app-icon,.pwa-preview-identity .pwa-app-icon')){
        if(image){if(frame.firstElementChild?.tagName!=='IMG'){const im=document.createElement('img');im.alt='';frame.replaceChildren(im);}frame.firstElementChild.src=image;}
        else {const fallback=document.createElement('span');fallback.setAttribute('aria-hidden','true');fallback.textContent='▦';frame.replaceChildren(fallback);}
      }
    }
    if(context==='3'){
      const items=[];
      for(const group of root.querySelectorAll('.pwa-media-group'))for(const card of group.querySelectorAll('.pwa-media-card')){
        const src=imagePath(q('[data-pwa-value=src]',card)?.value);if(!src)continue;
        const img=document.createElement('img');img.src=src;img.loading='lazy';img.dataset.shot=group.dataset.group;img.alt=q('input[type=text]',card).value;items.push(img);
      }
      gallery.replaceChildren(...items);
    }
    photos();
  }
  for(const control of root.querySelectorAll('.pwa-color-row')){
    const color=q('input[type=color]',control),hex=q('.pwa-hex',control),reset=q('.pwa-reset-color',control);
    reset.hidden=false;
    color.addEventListener('input',()=>{hex.value=color.value.toUpperCase();hex.setCustomValidity('');});
    hex.addEventListener('input',()=>{
      const valid=/^#[0-9a-f]{6}$/i.test(hex.value);
      hex.setCustomValidity(valid?'':t('Use a six-digit hexadecimal color such as #181818.','Örnek: #181818 gibi altı basamaklı bir renk kodu girin.'));
      if(valid)color.value=hex.value;
    });
    reset.addEventListener('click',()=>{color.value=control.dataset.reset;color.dispatchEvent(new Event('input',{bubbles:true}));});
  }
  for(const shortcut of root.querySelectorAll('.pwa-shortcut')){
    shortcut.hidden=shortcut.dataset.empty==='true';
    const clear=q('.pwa-shortcut-clear',shortcut);clear.hidden=false;
    clear.addEventListener('click',()=>{for(const input of shortcut.querySelectorAll('input'))input.value='';shortcut.hidden=true;shortcut.open=false;const add=q('.pwa-shortcut-add');add.hidden=false;add.focus();dirtyState();});
  }
  const addShortcut=q('.pwa-shortcut-add');
  if(addShortcut){
    addShortcut.hidden=!q('.pwa-shortcut[hidden]');
    addShortcut.addEventListener('click',()=>{const row=q('.pwa-shortcut[hidden]');if(row){row.hidden=false;row.open=true;q('input',row).focus();addShortcut.hidden=!q('.pwa-shortcut[hidden]');}});
  }
  root.addEventListener('pwa:media',()=>{dirtyState();paintMedia();});
  root.addEventListener('input',event=>{
    dirtyState();paint();
    if(event.target.closest('.pwa-media-card')&&context==='3'){paintMedia();}
  });
  paint();photos();dirtyState();
})();
