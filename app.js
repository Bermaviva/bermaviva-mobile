/* BERMAVIVA — application téléphone (consultation des journées + bilan de ligne).
   Données reçues chiffrées (AES-GCM) ; la clé est dans le lien du mail (#j=…&k=…) et n'est jamais envoyée au serveur.
   Rien n'est saisi dans la base du club depuis le téléphone : le bilan est envoyé par mail au responsable,
   qui l'importe dans BERMAVIVA (une case par journée + battue + ligne → pas de doublon). */
'use strict';
const APP_VERSION='1.6.0';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const frDate=iso=>{try{return new Date(iso+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});}catch(_e){return iso;}};
const frShort=iso=>{const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:iso;};
const isExpired=d=>!!(d&&d.day&&String(d.day.date)<todayIso()); // la journée n'est plus accessible le lendemain
const todayIso=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
function toast(msg,ms=2600){const t=$('#toast');t.textContent=msg;t.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>t.hidden=true,ms);}

/* ---------- stockage (IndexedDB : les plans sont des images) ---------- */
const DB={db:null,
  open(){return this.db?Promise.resolve(this.db):new Promise((res,rej)=>{const r=indexedDB.open('bermaviva-mobile',1);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('days'))d.createObjectStore('days',{keyPath:'j'});};r.onsuccess=()=>{this.db=r.result;res(this.db);};r.onerror=()=>rej(r.error);});},
  async all(){const d=await this.open();return new Promise((res,rej)=>{const q=d.transaction('days').objectStore('days').getAll();q.onsuccess=()=>res(q.result||[]);q.onerror=()=>rej(q.error);});},
  async get(j){const d=await this.open();return new Promise((res,rej)=>{const q=d.transaction('days').objectStore('days').get(j);q.onsuccess=()=>res(q.result||null);q.onerror=()=>rej(q.error);});},
  async put(rec){const d=await this.open();return new Promise((res,rej)=>{const t=d.transaction('days','readwrite');t.objectStore('days').put(rec);t.oncomplete=()=>res();t.onerror=()=>rej(t.error);});},
  async del(j){const d=await this.open();return new Promise((res,rej)=>{const t=d.transaction('days','readwrite');t.objectStore('days').delete(j);t.oncomplete=()=>res();t.onerror=()=>rej(t.error);});}};
const LS={get(k,d){try{const v=localStorage.getItem('bmv.'+k);return v==null?d:JSON.parse(v);}catch(_e){return d;}},set(k,v){try{localStorage.setItem('bmv.'+k,JSON.stringify(v));}catch(_e){}}};

/* ---------- chiffrement ---------- */
const b64uToBytes=s=>{s=String(s).replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';const b=atob(s);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;};
const bytesToB64u=u=>{let s='';const n=u.length;for(let i=0;i<n;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
async function decryptPayload(buf,keyB64){
  const raw=new Uint8Array(buf);const magic=new TextDecoder().decode(raw.slice(0,4));if(magic!=='BMV1')throw new Error('format');
  const iv=raw.slice(4,16),data=raw.slice(16);
  const key=await crypto.subtle.importKey('raw',b64uToBytes(keyB64),'AES-GCM',false,['decrypt']);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,data);
  return JSON.parse(new TextDecoder().decode(plain));}
async function fetchDay(j,k){
  const r=await fetch(`d/${encodeURIComponent(j)}.bmv?t=${Date.now()}`,{cache:'no-store'});
  if(!r.ok)throw new Error(r.status===404?'introuvable':'réseau');
  return decryptPayload(await r.arrayBuffer(),k);}

/* ---------- navigation ---------- */
const state={rec:null,tab:'lines'};
function setHeader(title,sub,back,refresh){$('#hdrTitle').textContent=title;$('#hdrSub').textContent=sub||'';$('#back').hidden=!back;$('#refresh').hidden=!refresh;}
$('#back').onclick=()=>{location.hash='';};
$('#refresh').onclick=()=>refreshCurrent(true);
window.addEventListener('hashchange',route);

async function route(){
  const h=location.hash.replace(/^#/,'');const p=new URLSearchParams(h);
  if(p.get('dir')&&p.get('k')){await receiveDir(p.get('dir'),p.get('k'));return;}
  if(h.startsWith('/directeur')){const rec=await DB.get('__dir');if(rec){renderDir(h.split('/')[2]||'home');return;}}
  if(p.get('j')&&p.get('k')){await receive(p.get('j'),p.get('k'),p.get('r'),p.get('p'));return;}
  const m=h.match(/^\/jour\/([^/]+)(?:\/(\w+))?/);
  if(m){const rec=await DB.get(decodeURIComponent(m[1]));if(rec&&isExpired(rec.data)){await DB.del(rec.j);expiredView(rec.data);return;}if(rec){state.rec=rec;state.tab=m[2]||state.tab||'lines';renderDay();return;}}
  renderHome();}

async function receive(j,k,r,pg){
  // la page du lien reçu par SMS est gardée dans le téléphone : le même lien s'ouvre ensuite dans le bois, sans réseau
  if(pg&&/^[\w-]+$/.test(pg)&&'caches' in window){caches.open('bmv-liens').then(c=>c.add('j/'+pg+'.html')).catch(()=>{});}
  $('#view').innerHTML='<div class="loading">Ouverture de la journée…</div>';
  let old=await DB.get(j);
  try{const data=await fetchDay(j,k);if(isExpired(data)){if(old)await DB.del(j);expiredView(data);return;}await DB.put({j,k,r:r||old?.r||null,data,savedAt:Date.now()});toast('Journée reçue ✓ — enregistrée dans le téléphone, lisible sans réseau');}
  catch(e){if(!old){$('#view').innerHTML=`<div class="card empty"><div class="big">⚠️</div><h2>Impossible d'ouvrir la journée</h2><p class="muted">${e.message==='introuvable'?'Cette journée n\'est plus disponible.':(e.message==='format'||e.name==='OperationError'?'Le lien est incomplet ou abîmé. Rouvrez-le depuis le SMS reçu.':'Pas de réseau : réessayez quand vous aurez du réseau.')}</p><button class="btn pri" onclick="location.hash=''">Mes journées</button></div>`;return;}
    if(r&&!old.r){old.r=r;await DB.put(old);}toast('Pas de réseau : dernière version enregistrée');}
  history.replaceState(null,'',location.pathname+'#/jour/'+encodeURIComponent(j));route();}

function expiredView(data){setHeader('BERMAVIVA','Journées de chasse',false,false);history.replaceState(null,'',location.pathname);
  $('#view').innerHTML=`<div class="card empty"><div class="big">📅</div><h2>Journée terminée</h2><p class="muted">Le lien de la journée du ${esc(data?.day?.date?frDate(data.day.date):'')} n’est plus valable. Utilisez le lien reçu pour la prochaine journée.</p><button class="btn pri" onclick="location.hash=''">Mes journées</button></div>`;}
async function purgeExpired(){const all=await DB.all();for(const r of all){if(isExpired(r.data)){await DB.del(r.j);try{localStorage.removeItem('bmv.draft.'+r.j);}catch(_e){}}}}
async function refreshCurrent(manual){const rec=state.rec;if(!rec)return;
  try{const data=await fetchDay(rec.j,rec.k);const changed=data.publishedAt!==rec.data.publishedAt;rec.data=data;rec.savedAt=Date.now();await DB.put(rec);if(changed||manual){renderDay();toast(changed?'Journée mise à jour ✓':'Déjà à jour');}}
  catch(_e){if(manual)toast('Pas de réseau : version enregistrée affichée');}}

/* ---------- accueil ---------- */
async function renderHome(){
  state.rec=null;setHeader('BERMAVIVA','Journées de chasse',false,false);await purgeExpired();
  const allRec=await DB.all();const dirRec=allRec.find(r=>r.j==='__dir');
  const all=allRec.filter(r=>r.j!=='__dir'&&r.data?.day).sort((a,b)=>String(b.data?.day?.date).localeCompare(String(a.data?.day?.date)));
  if(dirRec&&!all.length){location.hash='#/directeur';return;}
  const t=todayIso();
  if(!all.length){$('#view').innerHTML=`<div class="card empty"><div class="big">🦌</div><h2>Aucune journée pour le moment</h2><p class="muted">Ouvrez le lien reçu par SMS pour la journée de chasse : elle s'ajoutera ici et restera consultable même sans réseau, jusqu'au soir de la journée.</p></div>${installHint()}<p class="pub">Version ${APP_VERSION}</p>`;return;}
  $('#view').innerHTML=`<p class="muted" style="text-align:center;margin:0 0 10px">Chaque journée disparaît automatiquement le lendemain.</p>`+all.map(r=>{const d=r.data,c=d.counts||{};return `<button class="day-card ${d.day.date===t?'today':''}" data-j="${esc(r.j)}">${d.day.date===t?'<span class="badge-today">Aujourd\'hui</span>':''}<div class="d">${esc(frDate(d.day.date))}</div><div class="l">${esc(d.day.label||'Journée de chasse')}${(d.beats||[]).length?` · ${(d.beats||[]).length} battue${d.beats.length>1?'s':''}`:''}</div>
    <div class="chips"><span class="chip"><b>${c.postes||0}</b>postés</span><span class="chip tr"><b>${c.traqueurs||0}</b>traqueurs</span><span class="chip pr"><b>${c.presents||0}</b>présents</span><span class="chip"><b>${c.actionnaires||0}</b>actionnaires</span></div></button>`;}).join('')+installHint()+`<p class="pub">Version ${APP_VERSION}</p>`;
  if(dirRec)$('#view').insertAdjacentHTML('afterbegin','<button class="day-card dir-card" id="openDir"><div class="d">📊 Vue Directeur</div><div class="l">Journées, prélèvements, actionnaires, finances</div></button>');
  if($('#openDir'))$('#openDir').onclick=()=>{location.hash='#/directeur';};
  document.querySelectorAll('[data-j]').forEach(b=>b.onclick=()=>{location.hash='#/jour/'+encodeURIComponent(b.dataset.j);});}
function installHint(){const standalone=window.navigator.standalone||matchMedia('(display-mode: standalone)').matches;if(standalone)return '';
  return `<div class="card"><h2>📲 Astuce</h2><p class="muted">Dans Safari, touchez <b>Partager</b> puis <b>« Sur l'écran d'accueil »</b> pour retrouver BERMAVIVA comme une application. Les journées s'ouvrent toujours depuis le lien reçu par SMS.</p></div>`;}

/* ---------- journée ---------- */
function renderDay(){
  $('#refresh').onclick=()=>refreshCurrent(true);
  const d=state.rec.data,c=d.counts||{};
  setHeader(frShort(d.day.date)+(d.day.label?' — '+d.day.label:''),'Diffusé le '+new Date(d.publishedAt).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),true,true);
  const me=meRec();
  const tabs=[['lines','Lignes'],...(d.beats||[]).map(b=>['b'+b.number,`Battue ${b.number}`]),...(d.general?.img?[['gen','Plan général']]:[]),...(me?.bilan?[['bilan','📝 Mon bilan']]:[]),...(me?.synth&&d.synthesis?[['synth','📊 Synthèse']]:[])];
  if(me?.synth&&d.synthesis&&!state._synthShown){state._synthShown=true;state.tab='synth';}
  if(!tabs.some(t=>t[0]===state.tab))state.tab='lines';
  $('#view').innerHTML=`${me?`<div class="hello">Bonjour <b>${esc(me.first||me.name)}</b>${me.line?` — vous êtes à la <b>Ligne ${esc(me.line)}</b>`:(me.role?` — ${esc(me.role)}`:'')}</div>`:''}<div class="counters"><div class="cnt p"><b>${c.postes||0}</b><span>Postés</span>${c.chefs?`<small>dont ${c.chefs} chefs</small>`:''}</div><div class="cnt t"><b>${c.traqueurs||0}</b><span>Traqueurs</span></div><div class="cnt a"><b>${c.presents||0}</b><span>Présents</span><small>${c.actionnaires||0} actionnaires</small></div></div>
    <div class="tabs">${tabs.map(([k,l])=>`<button class="tab ${state.tab===k?'on':''}" data-tab="${k}">${esc(l)}</button>`).join('')}</div><div id="pane"></div>`;
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.tab;history.replaceState(null,'','#/jour/'+encodeURIComponent(state.rec.j)+'/'+state.tab);renderDay();});
  if(state.tab==='synth')paneSynth();else if(state.tab==='lines')paneLines();else if(state.tab==='bilan')paneBilan();else if(state.tab==='gen')paneGeneral();else paneBeat((d.beats||[]).find(b=>'b'+b.number===state.tab));
  if(!renderDay._auto){renderDay._auto=true;setTimeout(()=>{refreshCurrent(false);renderDay._auto=false;},400);}
}
// destinataire du lien (lien personnel « &r=… ») : sa ligne s'affiche ouverte, le bilan seulement s'il est autorisé
const meRec=()=>{const rec=state.rec;if(!rec?.r)return null;return (rec.data.recipients||[]).find(x=>x.r===rec.r)||null;};
const myName=()=>{const m=meRec();return m?{name:m.name,role:m.roleKey||''}:null;};
function lineOpen(l){const m=meRec();if(!m)return true;return m.line!=null&&Number(m.line)===Number(l.n);}
function lineBlock(l,me){const txt=['#ffffff','#f9a825','#fdd835'].includes(String(l.hex).toLowerCase())?'#222':'#fff';const mine=meRec()&&Number(meRec().line)===Number(l.n);
  return `<details class="line ${mine?'mine':''}" ${lineOpen(l)?'open':''}><summary class="line-h" style="background:${esc(l.hex)};color:${txt}"><span>${mine?'★ ':''}Ligne ${esc(l.n)} — ${esc(l.color||'')}${mine?' (votre ligne)':''}</span><small>${(l.posts||[]).length} poste${(l.posts||[]).length>1?'s':''}${l.lengthM?` · ${l.lengthM>=1000?(l.lengthM/1000).toFixed(2).replace('.',',')+' km':Math.round(l.lengthM)+' m'}`:''}</small></summary>
  <ol>${(l.posts||[]).map(p=>`<li class="${p.leader?'lead':''} ${me&&p.name===me.name?'me':''}"><b>${esc(p.name||'—')}</b></li>`).join('')||'<li class="muted">Aucun chasseur attribué</li>'}</ol></details>`;}
function sortedLines(list){const m=meRec();return (list||[]).slice().sort((a,b)=>(m&&Number(b.n)===Number(m.line))-(m&&Number(a.n)===Number(m.line))||a.n-b.n);}
function paneLines(){const d=state.rec.data,me=myName(),mr=meRec();const trqOpen=!mr||mr.traq||mr.line==null;
  $('#pane').innerHTML=`${mr&&mr.line!=null?'':''}${sortedLines(d.lines).map(l=>lineBlock(l,me)).join('')||'<div class="card muted">Les lignes ne sont pas encore attribuées.</div>'}
   ${mr?'<p class="muted hint">Touchez une ligne pour l’ouvrir ou la refermer.</p>':''}
   <details class="card trqcard" ${trqOpen?'open':''}><summary><h2>Traqueurs (${(d.traqueurs||[]).length})</h2></summary>${d.chefTraque?`<p style="margin:0 0 6px">★ Chef de traque : <b>${esc(d.chefTraque)}</b></p>`:''}<ol class="trq">${(d.traqueurs||[]).map(n=>`<li class="${me&&n===me.name?'me':''}">${esc(n)}</li>`).join('')}</ol></details>
   ${d.message?`<div class="card"><h2>Message</h2><p style="margin:0;white-space:pre-wrap">${esc(d.message)}</p></div>`:''}`;}

/* ---------- synthèse du soir (honneurs au gibier) ---------- */
function paneSynth(){const sy=state.rec.data.synthesis;if(!sy){paneLines();return;}const SP=sy.species||[];
  const sp=(o,zero='aucun')=>SP.filter(k=>Number(o?.[k])>0).map(k=>`<span class="sy-n"><b>${o[k]}</b> ${esc(k.toLowerCase())}${o[k]>1&&!/s$/i.test(k)?'s':''}</span>`).join('')||`<span class="muted">${zero}</span>`;
  const kg=v=>v?` <small>(${String(Math.round(v*10)/10).replace('.',',')} kg)</small>`:'';
  $('#pane').innerHTML=`<p class="muted" style="text-align:center;margin:0 0 8px">Synthèse du ${new Date(sy.generatedAt).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})} — à lire lors des honneurs</p>
   ${sy.beats.map(b=>`<div class="card syc"><h2>Battue ${b.number}${b.label?' — '+esc(b.label):''}</h2>
     <div class="sy-row"><div class="sy-lbl">👁 Animaux vus</div><div class="sy-val">${sp(b.seen)}</div></div>
     <div class="sy-row"><div class="sy-lbl">🎯 Balles tirées</div><div class="sy-val"><span class="sy-n"><b>${b.bullets}</b></span></div></div>
     <div class="sy-row"><div class="sy-lbl">🦌 Animaux prélevés</div><div class="sy-val">${sp(b.harv)}${kg(b.kg)}</div></div>
     ${b.list.length?`<details class="sy-det"><summary>Détail des prélèvements (${b.list.length})</summary><ol>${b.list.map(h=>`<li>${esc(h.species)}${h.sex?' '+esc(h.sex.toLowerCase()):''}${h.weight?` — ${String(h.weight).replace('.',',')} kg`:''}${h.shooter?` — <b>${esc(h.shooter)}</b>`:''}${h.line?` <small>(ligne ${h.line===-1?'traque':h.line})</small>`:''}</li>`).join('')}</ol></details>`:''}
     <details class="sy-det"><summary>Détail par ligne</summary>${b.lines.map(l=>`<div class="kv"><span>Ligne ${l.n} ${esc(l.color||'')}</span><span>${SP.map(k=>l.seen[k]?`${l.seen[k]} ${k.slice(0,4).toLowerCase()}.`:'').filter(Boolean).join(' ')||'—'} · ${l.bullets} b.</span></div>`).join('')}<div class="kv"><span>Traque</span><span>${SP.map(k=>b.traque.seen[k]?`${b.traque.seen[k]} ${k.slice(0,4).toLowerCase()}.`:'').filter(Boolean).join(' ')||'—'} · ${b.traque.bullets} b.</span></div></details></div>`).join('')}
   <div class="card syc sy-gen"><h2>Général de la journée</h2>
     <div class="sy-row"><div class="sy-lbl">👁 Animaux vus</div><div class="sy-val">${sp(sy.total.seen)}</div></div>
     <div class="sy-row"><div class="sy-lbl">🎯 Balles tirées</div><div class="sy-val"><span class="sy-n"><b>${sy.total.bullets}</b></span></div></div>
     <div class="sy-row"><div class="sy-lbl">🦌 Animaux prélevés</div><div class="sy-val"><span class="sy-n"><b>${sy.total.count}</b> au total</span>${sp(sy.total.harv)}${kg(sy.total.kg)}</div></div>
     ${sy.approche?.count?`<p class="muted" style="margin:6px 0 0">À l’approche ce jour : ${SP.filter(k=>sy.approche.harv[k]).map(k=>sy.approche.harv[k]+' '+k.toLowerCase()).join(', ')}</p>`:''}</div>`;}

/* ---------- plan général (point de ralliement) ---------- */
function paneGeneral(){const g=state.rec.data.general||{};
  $('#pane').innerHTML=`<div class="card" style="padding:10px 12px"><h2 style="margin:0">Plan général des forêts</h2><div class="muted">${g.rally?`📍 ${esc(g.rally)}`:'Battues de la journée'}${(g.plans||[]).length?' · '+g.plans.map(esc).join(' · '):''}</div></div>
   <div class="mapbox" id="mapbox"><div class="stage" id="stage"><img id="planimg" alt="Plan général" src="${g.img}"><div class="acc" id="acc"></div><div class="me" id="me"></div></div>
   <div class="mapctl"><button id="zin">+</button><button id="zout">−</button><button id="zfit" title="Plan entier">⤢</button><button id="gps" title="Me localiser">📍</button></div></div><div class="gpsinfo" id="gpsinfo">Pincez pour zoomer, glissez pour vous déplacer. 📍 pour vous situer.</div>`;
  setupMap(g);}

/* ---------- plan de battue : zoom/déplacement au doigt + position GPS ---------- */
function paneBeat(b){if(!b){paneLines();return;}const me=myName();
  $('#pane').innerHTML=`<div class="card" style="padding:10px 12px"><h2 style="margin:0">${esc(b.label||'Battue '+b.number)}</h2>${b.times?`<div class="muted">${esc(b.times)}</div>`:''}</div>
   ${b.img?`<div class="mapbox" id="mapbox"><div class="stage" id="stage"><img id="planimg" alt="Plan de la battue" src="${b.img}"><div class="acc" id="acc"></div><div class="me" id="me"></div></div>
     <div class="mapctl"><button id="zin">+</button><button id="zout">−</button><button id="zfit" title="Plan entier">⤢</button><button id="gps" title="Me localiser">📍</button></div></div><div class="gpsinfo" id="gpsinfo">Pincez pour zoomer, glissez pour vous déplacer. 📍 pour vous situer.</div>`:'<div class="card muted">Plan non disponible pour cette battue.</div>'}
   ${sortedLines(b.lines).map(l=>lineBlock(l,me)).join('')}
   ${(b.offPosts||[]).length?`<div class="card"><h2>Postes hors ligne</h2>${b.offPosts.map(o=>`<div class="kv"><span><b>${esc(o.ini||'')}</b></span><span>${esc(o.name||'')}</span></div>`).join('')}</div>`:''}
   ${(b.reposts||[]).length?`<div class="card"><h2>Repostes</h2>${b.reposts.map(r=>`<div class="kv"><span>Ligne ${esc(r.line)}</span><span>postes ${esc(r.from)} à ${esc(r.to)}</span></div>`).join('')}</div>`:''}
   ${b.traqueOrder?`<div class="card"><h2>Ordre des traques</h2><p style="margin:0">${esc(b.traqueOrder)}</p></div>`:''}`;
  if(b.img)setupMap(b);}
let gpsWatch=null;
function setupMap(b){
  const box=$('#mapbox'),stage=$('#stage'),img=$('#planimg');let s=1,tx=0,ty=0,minS=.2;const W=b.geo?.W||img.naturalWidth,H=b.geo?.H||img.naturalHeight;
  const apply=()=>{stage.style.transform=`translate(${tx}px,${ty}px) scale(${s})`;};
  const fit=()=>{const bw=box.clientWidth,bh=box.clientHeight;s=Math.min(bw/W,bh/H);minS=s*.8;tx=(bw-W*s)/2;ty=(bh-H*s)/2;apply();};
  img.style.width=W+'px';img.style.height=H+'px';stage.style.width=W+'px';stage.style.height=H+'px';
  if(img.complete)fit();else img.onload=fit;setTimeout(fit,50);
  const zoomAt=(f,cx,cy)=>{const ns=Math.max(minS,Math.min(6,s*f));tx=cx-(cx-tx)*ns/s;ty=cy-(cy-ty)*ns/s;s=ns;apply();};
  $('#zin').onclick=()=>zoomAt(1.5,box.clientWidth/2,box.clientHeight/2);$('#zout').onclick=()=>zoomAt(1/1.5,box.clientWidth/2,box.clientHeight/2);$('#zfit').onclick=fit;
  const pts=new Map();let last=null;
  box.addEventListener('pointerdown',e=>{if(e.target.closest('.mapctl'))return;box.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});last=null;});
  box.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;const r=box.getBoundingClientRect();pts.set(e.pointerId,{x:e.clientX,y:e.clientY});const a=[...pts.values()];
    if(a.length===1){const p=a[0];if(last&&last.n===1){tx+=p.x-last.x;ty+=p.y-last.y;apply();}last={n:1,x:p.x,y:p.y};}
    else if(a.length>=2){const cx=(a[0].x+a[1].x)/2-r.left,cy=(a[0].y+a[1].y)/2-r.top,dd=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);if(last&&last.n===2){tx+=cx-last.cx;ty+=cy-last.cy;zoomAt(dd/last.dd,cx,cy);}last={n:2,cx,cy,dd};}});
  const up=e=>{pts.delete(e.pointerId);last=null;};box.addEventListener('pointerup',up);box.addEventListener('pointercancel',up);
  box.addEventListener('wheel',e=>{e.preventDefault();const r=box.getBoundingClientRect();zoomAt(e.deltaY<0?1.2:1/1.2,e.clientX-r.left,e.clientY-r.top);},{passive:false});
  let dbl=0;box.addEventListener('pointerup',e=>{const n=Date.now();if(n-dbl<300){const r=box.getBoundingClientRect();zoomAt(2,e.clientX-r.left,e.clientY-r.top);dbl=0;}else dbl=n;});
  // position GPS → pixel de l'image (projection Web Mercator, même calcul que le PC)
  const toPx=(lon,lat)=>{const g=b.geo;if(!g)return null;const sc=256*Math.pow(2,g.zz),sin=Math.sin(lat*Math.PI/180);const x=(lon+180)/360*sc,y=(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*sc;return [(x-g.left)*(g.k||1),(y-g.top)*(g.k||1)];};
  const mpp=lat=>{const g=b.geo;return 156543.03392*Math.cos(lat*Math.PI/180)/Math.pow(2,g.zz)/(g.k||1);};
  const btn=$('#gps'),info=$('#gpsinfo'),dot=$('#me'),acc=$('#acc');
  const stop=()=>{if(gpsWatch!=null)navigator.geolocation.clearWatch(gpsWatch);gpsWatch=null;btn.classList.remove('on');};
  btn.onclick=()=>{if(gpsWatch!=null){stop();dot.style.display='none';acc.style.display='none';info.textContent='Localisation arrêtée.';return;}
    if(!navigator.geolocation||!b.geo){info.textContent='Localisation indisponible sur cet appareil.';return;}
    btn.classList.add('on');info.textContent='Recherche de votre position…';let first=true;
    gpsWatch=navigator.geolocation.watchPosition(pos=>{const p=toPx(pos.coords.longitude,pos.coords.latitude);if(!p)return;dot.style.display='block';dot.style.left=p[0]+'px';dot.style.top=p[1]+'px';
      const rr=Math.max(4,pos.coords.accuracy/mpp(pos.coords.latitude));acc.style.display='block';acc.style.left=(p[0]-rr)+'px';acc.style.top=(p[1]-rr)+'px';acc.style.width=acc.style.height=(2*rr)+'px';
      const inside=p[0]>=0&&p[1]>=0&&p[0]<=W&&p[1]<=H;info.textContent=inside?`📍 Vous êtes ici (précision ±${Math.round(pos.coords.accuracy)} m)`:'📍 Vous êtes en dehors de ce plan.';
      if(first&&inside){first=false;const bw=box.clientWidth,bh=box.clientHeight;s=Math.max(s,Math.min(bw/W,bh/H)*2.2);tx=bw/2-p[0]*s;ty=bh/2-p[1]*s;apply();}},
      err=>{stop();info.textContent=err.code===1?'Localisation refusée : autorisez-la dans Réglages › Safari › Localisation.':'Position introuvable pour le moment.';},{enableHighAccuracy:true,maximumAge:5000,timeout:30000});};
}

/* ---------- bilan de ligne ---------- */
function draftKey(){return 'draft.'+state.rec.j;}
function paneBilan(){
  const d=state.rec.data;const mr=meRec();if(!mr||!mr.bilan){paneLines();return;}const recips=[mr];let me={name:mr.name,role:mr.roleKey||''};
  const dr=LS.get(draftKey(),{});
  const beats=d.beats||[];const beatNo=dr.beat??(beats[0]?.number??1);const beat=beats.find(b=>b.number===Number(beatNo));
  const linesOf=beat?.lines?.length?beat.lines:(d.lines||[]);
  let mine=dr.line;if(mine===undefined&&me){const l=linesOf.find(l=>(l.posts||[]).some(p=>p.leader&&p.name===me.name))||linesOf.find(l=>(l.posts||[]).some(p=>p.name===me.name));mine=l?l.n:(me.role==='traque'?'T':undefined);}
  if(dr.line===undefined&&mr.line!=null)mine=mr.line;else if(dr.line===undefined&&mr.traq)mine='T';
  if(mine===undefined)mine=linesOf[0]?.n??'T';
  const line=String(mine)==='T'?null:linesOf.find(l=>String(l.n)===String(mine));
  const shooters=String(mine)==='T'?(d.traqueurs||[]):(line?.posts||[]).map(p=>p.name).filter(Boolean);
  const sp=d.species||['Sanglier','Chevreuil','Cerf'];const seen=dr.seen||{};
  const shots=dr.shots||[];const harv=dr.harvests||[];
  const sentInfo=(LS.get('sent',{})[state.rec.j+'|'+beatNo+'|'+mine]);
  $('#pane').innerHTML=`<div class="card"><h2>Bilan rempli par</h2><select id="bMe"><option value="${esc(mr.name)}" selected>${esc(mr.name)}${mr.role?' · '+esc(mr.role):''}</option></select></div>
   <div class="card"><h2>Battue et ligne</h2><div class="grid2"><div><label class="f">Battue</label><select id="bBeat">${beats.map(b=>`<option value="${b.number}" ${Number(beatNo)===b.number?'selected':''}>Battue ${b.number}</option>`).join('')||'<option value="1">Battue 1</option>'}</select></div>
     <div><label class="f">Ligne</label><select id="bLine">${linesOf.map(l=>`<option value="${l.n}" ${String(mine)===String(l.n)?'selected':''}>Ligne ${l.n} — ${esc(l.color||'')}</option>`).join('')}<option value="T" ${String(mine)==='T'?'selected':''}>Traque (traqueurs)</option></select></div></div>
     ${beat?`<p class="muted" style="margin:8px 0 0">${esc(beat.label||'')}</p>`:''}</div>
   <div class="card"><h2>Animaux vus sortir</h2>${sp.map(s=>`<div class="sp"><span>${esc(s)}</span><div class="step"><button data-m="${esc(s)}">−</button><input type="number" inputmode="numeric" min="0" data-seen="${esc(s)}" value="${Number(seen[s])||0}"><button data-p="${esc(s)}">+</button></div></div>`).join('')}</div>
   <div class="card"><h2>Tirs</h2><div id="shots">${shots.map((t,i)=>shotRow(t,i,shooters,sp)).join('')}</div><button class="btn sec small" id="addShot">+ Ajouter un tir</button>
     <label class="f">Total des balles tirées</label><input type="number" inputmode="numeric" min="0" id="bBullets" value="${dr.bullets??''}" placeholder="calculé avec les tirs"></div>
   <div class="card"><h2>Animaux prélevés</h2><p class="muted" style="margin:0 0 6px">Indiquez le <b>n° de bracelet</b>, le sexe, le poids et le tireur : le prélèvement sera créé directement dans le registre à l’import du bilan.</p><div id="harv">${harv.map((h,i)=>harvRow(h,i,shooters,sp)).join('')}</div><button class="btn sec small" id="addHarv">+ Ajouter un animal prélevé</button></div>
   <div class="card"><h2>Remarques</h2><textarea id="bNotes" placeholder="Observations, incidents, animaux blessés…">${esc(dr.notes||'')}</textarea></div>
   ${sentInfo?`<div class="sent">✓ Bilan envoyé le ${esc(new Date(sentInfo).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))}. Vous pouvez le corriger et le renvoyer : la nouvelle version remplacera l'ancienne.</div>`:''}

   ${d.bilanPhone?'<button class="btn pri" id="sendSms">💬 Envoyer mon bilan par SMS</button>':''}<button class="btn ${d.bilanPhone?'sec':'pri'}" id="send">✉️ Envoyer mon bilan par mail</button><button class="btn sec small" id="clear">Effacer ce bilan</button>`;
  const save=()=>{const o=collect();LS.set(draftKey(),o);return o;};
  const collect=()=>{const o={beat:Number($('#bBeat').value)||1,line:$('#bLine').value==='T'?'T':Number($('#bLine').value),seen:{},shots:[],harvests:[],bullets:$('#bBullets').value===''?null:Math.max(0,Number($('#bBullets').value)||0),notes:$('#bNotes').value.trim()};
    document.querySelectorAll('[data-seen]').forEach(i=>o.seen[i.dataset.seen]=Math.max(0,Number(i.value)||0));
    document.querySelectorAll('#shots .rowbox').forEach(r=>{const a=r.querySelector('.sa').value,b=r.querySelector('.sb').value,c=r.querySelector('.so').value;if(a||b||c)o.shots.push({author:a,bullets:b===''?'':Math.max(0,Number(b)||0),obs:c});});
    document.querySelectorAll('#harv .rowbox').forEach(r=>{const s=r.querySelector('.hs').value,x=r.querySelector('.hx').value,t=r.querySelector('.ht').value,n=r.querySelector('.hn').value;const bz=(r.querySelector('.hb')?.value||'').replace(/\s/g,''),wg=(r.querySelector('.hw')?.value||'').replace(',','.').trim(),tm=r.querySelector('.hh')?.value||'';if(s)o.harvests.push({species:s,sex:x,shooter:t,note:n,bracelet:bz,weight:wg,time:tm});});
    return o;};

  $('#bBeat').onchange=()=>{save();paneBilan();};$('#bLine').onchange=()=>{save();paneBilan();};
  $('#pane').oninput=()=>save();
  document.querySelectorAll('[data-m],[data-p]').forEach(bt=>bt.onclick=()=>{const k=bt.dataset.m||bt.dataset.p;const i=document.querySelector(`[data-seen="${CSS.escape(k)}"]`);i.value=Math.max(0,(Number(i.value)||0)+(bt.dataset.p?1:-1));save();});
  $('#addShot').onclick=()=>{const o=save();o.shots.push({author:'',bullets:'',obs:''});LS.set(draftKey(),o);paneBilan();};
  $('#addHarv').onclick=()=>{const o=save();o.harvests.push({species:sp[0],sex:'',shooter:'',note:'',bracelet:'',weight:'',time:new Date().toTimeString().slice(0,5)});LS.set(draftKey(),o);paneBilan();};
  document.querySelectorAll('[data-delshot]').forEach(b=>b.onclick=()=>{b.closest('.rowbox').remove();save();});
  document.querySelectorAll('[data-delharv]').forEach(b=>b.onclick=()=>{b.closest('.rowbox').remove();save();});
  $('#clear').onclick=()=>{if(confirm('Effacer ce bilan ?')){LS.set(draftKey(),{});paneBilan();}};
  const sendBilan=via=>{const who=$('#bMe').value;if(!who){toast('Choisissez d\'abord votre nom');$('#bMe').focus();return;}
    const o=save();const bullets=o.bullets!=null?o.bullets:o.shots.reduce((a,t)=>a+(Number(t.bullets)||0),0);
    const lineObj=o.line==='T'?null:linesOf.find(l=>String(l.n)===String(o.line));
    const bil={t:'bmv-bilan',v:1,uid:Math.random().toString(36).slice(2)+Date.now().toString(36),j:state.rec.j,dayId:d.day.id,date:d.day.date,beat:o.beat,line:o.line,lineColor:lineObj?.color||'',author:who,at:new Date().toISOString(),seen:o.seen,shots:o.shots,bullets,harvests:o.harvests,notes:o.notes};
    const code=bytesToB64u(new TextEncoder().encode(JSON.stringify(bil)));
    const lineTxt=o.line==='T'?'Traque':`Ligne ${o.line}${lineObj?.color?' ('+lineObj.color+')':''}`;
    const subj=`Bilan ${lineTxt} — battue ${o.beat} — ${frShort(d.day.date)} — ${who}`;
    const lines=[`Bilan de ${lineTxt}, battue ${o.beat}, journée du ${frShort(d.day.date)}`,`Rempli par : ${who}`,'',
      'Animaux vus sortir : '+(Object.entries(o.seen).map(([k,v])=>`${k} ${v}`).join(', ')||'aucun'),
      `Balles tirées : ${bullets}`,...o.shots.map((t,i)=>`  Tir ${i+1} : ${t.author||'?'} — ${t.bullets||0} balle(s)${t.obs?' — '+t.obs:''}`),
      'Animaux prélevés : '+(o.harvests.length?'':'aucun'),...o.harvests.map(h=>`  - ${h.species}${h.sex?' '+h.sex:''}${h.bracelet?' — bracelet '+h.bracelet:''}${h.weight?' — '+h.weight+' kg':''}${h.shooter?' — tireur : '+h.shooter:''}${h.time?' — '+h.time:''}${h.note?' — '+h.note:''}`),
      o.notes?`Remarques : ${o.notes}`:'','','(Ne pas modifier le code ci-dessous : il permet l\'import automatique dans BERMAVIVA.)',`BMV-BILAN:${code}:FIN`];
    const ios=/iPhone|iPad|iPod/.test(navigator.userAgent);
    const url=via==='sms'?`sms:${d.bilanPhone}${ios?'&':'?'}body=${encodeURIComponent(subj+'\n'+lines.join('\n'))}`:`mailto:${encodeURIComponent(d.bilanEmail||'')}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(lines.join('\n'))}`;
    const sent=LS.get('sent',{});sent[state.rec.j+'|'+o.beat+'|'+o.line]=Date.now();LS.set('sent',sent);
    location.href=url;setTimeout(()=>paneBilan(),800);};
  $('#send').onclick=()=>sendBilan('mail');if($('#sendSms'))$('#sendSms').onclick=()=>sendBilan('sms');
}
function shooterOpts(list,val){const l=[...new Set([...(list||[]),...(val&&!(list||[]).includes(val)?[val]:[])])];return `<option value="">— tireur —</option>${l.map(n=>`<option ${n===val?'selected':''}>${esc(n)}</option>`).join('')}`;}
function shotRow(t,i,shooters,sp){return `<div class="rowbox"><button class="x" data-delshot="${i}">✕</button><label class="f" style="margin-top:0">Tir ${i+1} — auteur</label><select class="sa">${shooterOpts(shooters,t.author)}</select>
  <div class="grid2"><div><label class="f">Balles</label><input class="sb" type="number" inputmode="numeric" min="0" value="${esc(t.bullets??'')}"></div><div><label class="f">Espèce / observation</label><input class="so" list="spl" value="${esc(t.obs||'')}"></div></div><datalist id="spl">${sp.map(s=>`<option value="${esc(s)}">`).join('')}<option value="Manqué"><option value="Blessé"></datalist></div>`;}
function harvRow(h,i,shooters,sp){return `<div class="rowbox"><button class="x" data-delharv="${i}">✕</button><div class="grid2"><div><label class="f" style="margin-top:0">Espèce</label><select class="hs">${sp.map(s=>`<option ${s===h.species?'selected':''}>${esc(s)}</option>`).join('')}</select></div>
  <div><label class="f" style="margin-top:0">Sexe</label><select class="hx">${['','Mâle','Femelle','Indéterminé'].map(s=>`<option value="${s}" ${s===h.sex?'selected':''}>${s||'—'}</option>`).join('')}</select></div></div>
  <div class="grid2"><div><label class="f">N° de bracelet</label><input class="hb" inputmode="numeric" value="${esc(h.bracelet||'')}" placeholder="ex. 5989"></div><div><label class="f">Poids (kg)</label><input class="hw" inputmode="decimal" value="${esc(h.weight||'')}" placeholder="ex. 52"></div></div>
  <div class="grid2"><div><label class="f">Tireur</label><select class="ht">${shooterOpts(shooters,h.shooter)}</select></div><div><label class="f">Heure</label><input class="hh" type="time" value="${esc(h.time||'')}"></div></div>
  <label class="f">Remarque</label><input class="hn" value="${esc(h.note||'')}" placeholder="lieu, recherche au sang…"></div>`;}

/* ---------- démarrage ---------- */

/* ---------- Vue Directeur (consultation complète, lien personnel #dir=…&k=…) ---------- */
async function receiveDir(j,k){$('#view').innerHTML='<div class="loading">Ouverture de la vue Directeur…</div>';
  const old=await DB.get('__dir');
  try{const data=await fetchDay(j,k);if(data?.t!=='bmv-dir')throw new Error('format');await DB.put({j:'__dir',id:j,k,data,savedAt:Date.now()});toast('Vue Directeur à jour ✓ — lisible sans réseau');}
  catch(e){if(!old||old.id!==j){$('#view').innerHTML=`<div class="card empty"><div class="big">⚠️</div><h2>Impossible d'ouvrir la vue Directeur</h2><p class="muted">${e.message==='introuvable'?'Pas encore publiée depuis le PC.':'Vérifiez la connexion et rouvrez le lien.'}</p></div>`;return;}toast('Pas de réseau : dernière version enregistrée');}
  if('caches' in window)caches.open('bmv-liens').catch(()=>{});
  history.replaceState(null,'',location.pathname+'#/directeur');route();}
async function refreshDir(manual){const rec=await DB.get('__dir');if(!rec)return;
  try{const data=await fetchDay(rec.id,rec.k);const changed=data.publishedAt!==rec.data.publishedAt;rec.data=data;rec.savedAt=Date.now();await DB.put(rec);if(changed||manual){renderDir(state.dirTab);toast(changed?'Vue Directeur mise à jour ✓':'Déjà à jour');}}
  catch(_e){if(manual)toast('Pas de réseau : version enregistrée affichée');}}
const eur=v=>(Number(v)||0).toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
const fkg=v=>v?(Math.round(v*10)/10).toLocaleString('fr-FR')+' kg':'—';
async function renderDir(tab){const rec=await DB.get('__dir');if(!rec){renderHome();return;}const d=rec.data;state.dirTab=tab||state.dirTab||'home';state.rec=null;
  setHeader('📊 Directeur',`Publié le ${new Date(d.publishedAt).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}`,true,true);
  $('#refresh').onclick=()=>refreshDir(true);$('#back').onclick=()=>{location.hash='';};
  const tabs=[['home','Accueil'],['days','Journées'],['harv','Prélèvements'],['people','Chasseurs'],['money','Finances']];
  $('#view').innerHTML=`<div class="tabs">${tabs.map(([k,l])=>`<button class="tab ${state.dirTab===k?'on':''}" data-dt="${k}">${l}</button>`).join('')}</div><div id="pane"></div>`;
  document.querySelectorAll('[data-dt]').forEach(b=>b.onclick=()=>{history.replaceState(null,'','#/directeur/'+b.dataset.dt);renderDir(b.dataset.dt);});
  ({home:dirHome,days:dirDays,harv:dirHarv,people:dirPeople,money:dirMoney}[state.dirTab]||dirHome)(d);
  if(!renderDir._auto){renderDir._auto=true;setTimeout(()=>{refreshDir(false);renderDir._auto=false;},500);}}
function dirStats(list){const san=list.filter(h=>h.species==='Sanglier'),F=san.filter(h=>h.sex==='Femelle');
  return {n:list.length,kg:list.reduce((a,h)=>a+(h.weight||0),0),san:san.length,sanM:san.filter(h=>h.sex==='Mâle').length,sanF:F.length,l60:F.filter(h=>(h.weight||0)>60).length,
    c1:san.filter(h=>h.weight&&h.weight<30).length,c2:san.filter(h=>h.weight>=30&&h.weight<=60).length,c3:san.filter(h=>h.weight>60).length,
    che:list.filter(h=>h.species==='Chevreuil').length,cer:list.filter(h=>h.species==='Cerf').length,moy:(()=>{const w=san.filter(h=>h.weight);return w.length?w.reduce((a,h)=>a+h.weight,0)/w.length:0;})()};}
const pc=(a,b)=>b?Math.round(a*100/b)+' %':'—';
function dirTiles(st){return `<div class="dtiles"><div class="dt big"><b>${st.n}</b><span>prélevés</span><small>${fkg(st.kg)}</small></div>
  <div class="dt"><b>${st.san}</b><span>🐗 sangliers</span><small>♂ ${st.sanM} · ♀ ${st.sanF}</small></div>
  <div class="dt red"><b>${pc(st.l60,st.san)}</b><span>laies &gt; 60 kg</span><small>${st.l60} sur ${st.san}</small></div>
  <div class="dt"><b>${st.c1}·${st.c2}·${st.c3}</b><span>&lt;30 · 30–60 · &gt;60</span><small>moy. ${fkg(st.moy)}</small></div>
  <div class="dt"><b>${st.che}</b><span>🦌 chevreuils</span></div><div class="dt"><b>${st.cer}</b><span>cerfs</span></div></div>`;}
function dirPlans(d){return (d.plans||[]).map(p=>`<div class="dplan"><div class="dph"><b>${esc(p.name)}</b><span>${p.used}/${p.total} · <b class="red">${p.sangliers?Math.round(p.laies60*100/p.sangliers)+' %':'—'}</b> laies&gt;60</span></div><div class="dbar"><i style="width:${p.total?Math.round(p.used*100/p.total):0}%"></i></div>
  <div class="dps">${p.species.map(s=>`${esc(s.species)} ${s.used}/${s.total}`).join(' · ')}</div></div>`).join('');}
function dirDayCard(x,open){const c=x.counts||{};return `<details class="card dday" ${open?'open':''}><summary><div class="d">${esc(frDate(x.date))}</div><div class="l">${esc(x.label||'Journée de chasse')}${x.harvests?` · ${x.harvests} prélevé${x.harvests>1?'s':''}`:''}</div>
  <div class="chips"><span class="chip"><b>${c.postes}</b>postés</span><span class="chip tr"><b>${c.traqueurs}</b>traqueurs</span><span class="chip pr"><b>${c.presents}</b>présents</span><span class="chip ml"><b>${c.repas}</b>repas${c.repasAConfirmer?` · ${c.repasAConfirmer} ?`:''}</span></div></summary>
  ${x.plans?.length?`<p class="muted">🗺 ${x.plans.map(esc).join(' · ')}</p>`:''}${x.link?`<a class="btn sec small" href="${esc(x.link)}">Ouvrir la journée diffusée (plans)</a>`:''}
  ${(x.lines||[]).length?`<h3>Lignes</h3>${x.lines.map(l=>`<div class="kv"><span>Ligne ${l.n} ${esc(l.color||'')}</span><span>${esc(l.leader||'—')} · ${l.count}</span></div>`).join('')}`:''}
  <h3>Inscrits (${(x.entries||[]).length})</h3><ul class="dlist">${(x.entries||[]).map(e=>`<li><span><b>${esc(e.name)}</b>${e.guest?' <i>invité</i>':''}<small>${esc(e.role||'')}${e.line?' · L'+e.line:''}</small></span><span class="dm">${e.meal==null?'<em>repas ?</em>':e.meal?'🍽 '+e.meal:'—'}${e.phone?` <a href="tel:${esc(e.phone)}">📞</a>`:''}</span></li>`).join('')}</ul></details>`;}
function dirHome(d){const t=todayIso();const next=(d.days||[]).find(x=>x.date>=t);const st=dirStats(d.harvests||[]);
  $('#pane').innerHTML=`${next?`<h2 class="dsec">Prochaine journée</h2>${dirDayCard(next,false)}`:''}<h2 class="dsec">Prélèvements de la saison</h2>${dirTiles(st)}<div class="card">${dirPlans(d)}</div>
   <div class="card"><h2>Finances</h2><div class="kv"><span>Trésorerie</span><b>${eur(d.treasury?.total)}</b></div><div class="kv"><span>Actions — reste à percevoir</span><b>${eur(d.actions?.remaining)}</b></div><div class="kv"><span>Actions non soldées</span><b>${(d.actions?.rows||[]).length}</b></div></div>`;}
function dirDays(d){const t=todayIso();const fut=(d.days||[]).filter(x=>x.date>=t),past=(d.days||[]).filter(x=>x.date<t).reverse();
  $('#pane').innerHTML=`${fut.map((x,i)=>dirDayCard(x,i===0)).join('')||'<div class="card muted">Aucune journée à venir.</div>'}${past.length?`<h2 class="dsec">Journées passées</h2>${past.map(x=>dirDayCard(x,false)).join('')}`:''}`;}
function dirHarv(d){const all=d.harvests||[];const f=state.dirF||(state.dirF={plan:'',sp:''});
  const list=all.filter(h=>(!f.plan||String(h.planId)===f.plan)&&(!f.sp||h.species===f.sp));
  $('#pane').innerHTML=`<div class="grid2"><select id="fPlan"><option value="">Tous les plans</option>${(d.plans||[]).map(p=>`<option value="${p.id}" ${String(p.id)===f.plan?'selected':''}>${esc(p.name)}</option>`).join('')}</select>
   <select id="fSp"><option value="">Toutes espèces</option>${[...new Set(all.map(h=>h.species))].map(s=>`<option ${s===f.sp?'selected':''}>${esc(s)}</option>`).join('')}</select></div>
   ${dirTiles(dirStats(list))}<ul class="dlist hv">${list.map(h=>`<li><span><b>${esc(h.species)} ${esc(h.sex||'')}${h.weight?' · '+fkg(h.weight):''}</b><small>${esc(frShort(h.date))} · ${esc(h.shooter||'?')} · ${esc(h.beat||'')}${h.line?' · '+esc(h.line):''}</small></span><span class="dm">n° ${esc(h.bracelet||'—')}<small>${esc(h.plan||'')}${h.blood?' 🩸':''}</small></span></li>`).join('')||'<li class="muted">Aucun prélèvement</li>'}</ul>`;
  $('#fPlan').onchange=e=>{f.plan=e.target.value;dirHarv(d);};$('#fSp').onchange=e=>{f.sp=e.target.value;dirHarv(d);};}
function dirPeople(d){const q=state.dirQ||'';const norm=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const list=(d.people||[]).filter(p=>!q||norm(p.name+' '+p.phone).includes(norm(q)));
  $('#pane').innerHTML=`<input id="pq" type="search" placeholder="🔎 Nom ou téléphone" value="${esc(q)}"><ul class="dlist ppl">${list.map(p=>{const miss=[!p.permit&&'permis',!p.insurance&&'assurance',!p.sig&&'signature'].filter(Boolean);
    return `<li><details><summary><span><b>${esc(p.name)}</b><small>${p.member?esc(p.status||'Actionnaire'):'Invité'}${miss.length?` · <em>manque : ${miss.join(', ')}</em>`:''}</small></span>${p.phone?`<a class="dm" href="tel:${esc(p.phone)}">📞</a>`:''}</summary>
      <div class="kv"><span>Téléphone</span><span>${p.phone?`<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a> · <a href="sms:${esc(p.phone)}">SMS</a>`:'—'}</span></div>${p.email?`<div class="kv"><span>Mail</span><a href="mailto:${esc(p.email)}">${esc(p.email)}</a></div>`:''}
      <div class="kv"><span>Permis</span><span>${esc(p.permit||'—')}</span></div><div class="kv"><span>Validation</span><span>${esc(p.validation||'—')}</span></div><div class="kv"><span>Assurance</span><span>${esc(p.insurance||'—')}</span></div>
      <div class="kv"><span>Signature / consignes</span><span>${p.sig?'✓':'✗'} / ${p.safety?'✓':'✗'}</span></div>${p.group?`<div class="kv"><span>Groupe</span><span>${esc(p.group)}</span></div>`:''}</details></li>`;}).join('')}</ul>`;
  const i=$('#pq');i.oninput=()=>{state.dirQ=i.value;const pos=i.selectionStart;dirPeople(d);const n=$('#pq');n.focus();n.setSelectionRange(pos,pos);};}
function dirMoney(d){const a=d.actions||{};
  $('#pane').innerHTML=`<div class="card"><h2>Trésorerie</h2><div class="kv"><span>Banque</span><b>${eur(d.treasury?.bank)}</b></div><div class="kv"><span>Caisse</span><b>${eur(d.treasury?.cash)}</b></div><div class="kv"><span>Total</span><b>${eur(d.treasury?.total)}</b></div></div>
   <div class="card"><h2>Actions ${esc(d.season||'')}</h2><div class="kv"><span>Attendu</span><b>${eur(a.expected)}</b></div><div class="kv"><span>Versé</span><b>${eur(a.paid)}</b></div><div class="kv"><span>Reste à percevoir</span><b class="red">${eur(a.remaining)}</b></div></div>
   <h2 class="dsec">Actions non soldées (${(a.rows||[]).length})</h2><ul class="dlist">${(a.rows||[]).map(r=>`<li><span><b>${esc(r.name)}</b><small>${esc(r.status||'')} · versé ${eur(r.paid)} sur ${eur(r.amount)}</small></span><span class="dm"><b class="red">${eur(r.remaining)}</b>${r.phone?` <a href="tel:${esc(r.phone)}">📞</a>`:''}</span></li>`).join('')||'<li class="muted">Toutes les actions sont soldées ✓</li>'}</ul>`;}

if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
route();
