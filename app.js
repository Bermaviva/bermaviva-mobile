/* BERMAVIVA — application téléphone (consultation des journées + bilan de ligne).
   Données reçues chiffrées (AES-GCM) ; la clé est dans le lien du mail (#j=…&k=…) et n'est jamais envoyée au serveur.
   Rien n'est saisi dans la base du club depuis le téléphone : le bilan est envoyé par mail au responsable,
   qui l'importe dans BERMAVIVA (une case par journée + battue + ligne → pas de doublon). */
'use strict';
const APP_VERSION='1.0.0';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const frDate=iso=>{try{return new Date(iso+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});}catch(_e){return iso;}};
const frShort=iso=>{const m=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:iso;};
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
  if(p.get('j')&&p.get('k')){await receive(p.get('j'),p.get('k'));return;}
  const m=h.match(/^\/jour\/([^/]+)(?:\/(\w+))?/);
  if(m){const rec=await DB.get(decodeURIComponent(m[1]));if(rec){state.rec=rec;state.tab=m[2]||state.tab||'lines';renderDay();return;}}
  renderHome();}

async function receive(j,k){
  $('#view').innerHTML='<div class="loading">Ouverture de la journée…</div>';
  let old=await DB.get(j);
  try{const data=await fetchDay(j,k);await DB.put({j,k,data,savedAt:Date.now()});toast('Journée reçue ✓');}
  catch(e){if(!old){$('#view').innerHTML=`<div class="card empty"><div class="big">⚠️</div><h2>Impossible d'ouvrir la journée</h2><p class="muted">${e.message==='introuvable'?'Cette journée n\'est plus disponible.':(e.message==='format'||e.name==='OperationError'?'Le lien est incomplet ou abîmé. Rouvrez-le depuis le mail.':'Pas de réseau : réessayez quand vous aurez du réseau.')}</p><button class="btn pri" onclick="location.hash=''">Mes journées</button></div>`;return;}
    toast('Pas de réseau : dernière version enregistrée');}
  history.replaceState(null,'',location.pathname+'#/jour/'+encodeURIComponent(j));route();}

async function refreshCurrent(manual){const rec=state.rec;if(!rec)return;
  try{const data=await fetchDay(rec.j,rec.k);const changed=data.publishedAt!==rec.data.publishedAt;rec.data=data;rec.savedAt=Date.now();await DB.put(rec);if(changed||manual){renderDay();toast(changed?'Journée mise à jour ✓':'Déjà à jour');}}
  catch(_e){if(manual)toast('Pas de réseau : version enregistrée affichée');}}

/* ---------- accueil ---------- */
async function renderHome(){
  state.rec=null;setHeader('BERMAVIVA','Journées de chasse',false,false);
  const all=(await DB.all()).sort((a,b)=>String(b.data?.day?.date).localeCompare(String(a.data?.day?.date)));
  const t=todayIso();
  if(!all.length){$('#view').innerHTML=`<div class="card empty"><div class="big">🦌</div><h2>Aucune journée pour le moment</h2><p class="muted">Ouvrez le lien reçu par mail le matin de la chasse : la journée s'ajoutera ici et restera consultable même sans réseau.</p></div>${installHint()}<p class="pub">Version ${APP_VERSION}</p>`;return;}
  $('#view').innerHTML=all.map(r=>{const d=r.data,c=d.counts||{};return `<button class="day-card ${d.day.date===t?'today':''}" data-j="${esc(r.j)}">${d.day.date===t?'<span class="badge-today">Aujourd\'hui</span>':''}<div class="d">${esc(frDate(d.day.date))}</div><div class="l">${esc(d.day.label||'Journée de chasse')}${(d.beats||[]).length?` · ${(d.beats||[]).length} battue${d.beats.length>1?'s':''}`:''}</div>
    <div class="chips"><span class="chip"><b>${c.postes||0}</b>postés</span><span class="chip tr"><b>${c.traqueurs||0}</b>traqueurs</span><span class="chip pr"><b>${c.presents||0}</b>présents</span><span class="chip"><b>${c.actionnaires||0}</b>actionnaires</span></div></button>`;}).join('')+installHint()+`<p class="pub">Version ${APP_VERSION}</p>`;
  document.querySelectorAll('[data-j]').forEach(b=>b.onclick=()=>{location.hash='#/jour/'+encodeURIComponent(b.dataset.j);});}
function installHint(){const standalone=window.navigator.standalone||matchMedia('(display-mode: standalone)').matches;if(standalone)return '';
  return `<div class="card"><h2>📲 Astuce</h2><p class="muted">Dans Safari, touchez <b>Partager</b> puis <b>« Sur l'écran d'accueil »</b> pour retrouver BERMAVIVA comme une application. Les journées s'ouvrent toujours depuis le lien du mail.</p></div>`;}

/* ---------- journée ---------- */
function renderDay(){
  const d=state.rec.data,c=d.counts||{};
  setHeader(frShort(d.day.date)+(d.day.label?' — '+d.day.label:''),'Diffusé le '+new Date(d.publishedAt).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),true,true);
  const tabs=[['lines','Lignes'],...(d.beats||[]).map(b=>['b'+b.number,`Battue ${b.number}`]),['bilan','📝 Mon bilan']];
  if(!tabs.some(t=>t[0]===state.tab))state.tab='lines';
  $('#view').innerHTML=`<div class="counters"><div class="cnt p"><b>${c.postes||0}</b><span>Postés</span>${c.chefs?`<small>dont ${c.chefs} chefs</small>`:''}</div><div class="cnt t"><b>${c.traqueurs||0}</b><span>Traqueurs</span></div><div class="cnt a"><b>${c.presents||0}</b><span>Présents</span><small>${c.actionnaires||0} actionnaires</small></div></div>
    <div class="tabs">${tabs.map(([k,l])=>`<button class="tab ${state.tab===k?'on':''}" data-tab="${k}">${esc(l)}</button>`).join('')}</div><div id="pane"></div>`;
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{state.tab=b.dataset.tab;history.replaceState(null,'','#/jour/'+encodeURIComponent(state.rec.j)+'/'+state.tab);renderDay();});
  if(state.tab==='lines')paneLines();else if(state.tab==='bilan')paneBilan();else paneBeat((d.beats||[]).find(b=>'b'+b.number===state.tab));
  if(!renderDay._auto){renderDay._auto=true;setTimeout(()=>{refreshCurrent(false);renderDay._auto=false;},400);}
}
const myName=()=>LS.get('me',null);
function lineBlock(l,me){const txt=['#ffffff','#f9a825','#fdd835'].includes(String(l.hex).toLowerCase())?'#222':'#fff';
  return `<div class="line"><div class="line-h" style="background:${esc(l.hex)};color:${txt}"><span>Ligne ${esc(l.n)} — ${esc(l.color||'')}</span><small>${(l.posts||[]).length} poste${(l.posts||[]).length>1?'s':''}${l.lengthM?` · ${l.lengthM>=1000?(l.lengthM/1000).toFixed(2).replace('.',',')+' km':Math.round(l.lengthM)+' m'}`:''}</small></div>
  <ol>${(l.posts||[]).map(p=>`<li class="${p.leader?'lead':''} ${me&&p.name===me.name?'me':''}"><b>${esc(p.name||'—')}</b></li>`).join('')||'<li class="muted">Aucun chasseur attribué</li>'}</ol></div>`;}
function paneLines(){const d=state.rec.data,me=myName();
  $('#pane').innerHTML=`${(d.lines||[]).map(l=>lineBlock(l,me)).join('')||'<div class="card muted">Les lignes ne sont pas encore attribuées.</div>'}
   <div class="card"><h2>Traqueurs (${(d.traqueurs||[]).length})</h2>${d.chefTraque?`<p style="margin:0 0 6px">★ Chef de traque : <b>${esc(d.chefTraque)}</b></p>`:''}<ol class="trq">${(d.traqueurs||[]).map(n=>`<li>${esc(n)}</li>`).join('')}</ol></div>
   ${d.message?`<div class="card"><h2>Message</h2><p style="margin:0;white-space:pre-wrap">${esc(d.message)}</p></div>`:''}`;}

/* ---------- plan de battue : zoom/déplacement au doigt + position GPS ---------- */
function paneBeat(b){if(!b){paneLines();return;}const me=myName();
  $('#pane').innerHTML=`<div class="card" style="padding:10px 12px"><h2 style="margin:0">${esc(b.label||'Battue '+b.number)}</h2>${b.times?`<div class="muted">${esc(b.times)}</div>`:''}</div>
   ${b.img?`<div class="mapbox" id="mapbox"><div class="stage" id="stage"><img id="planimg" alt="Plan de la battue" src="${b.img}"><div class="acc" id="acc"></div><div class="me" id="me"></div></div>
     <div class="mapctl"><button id="zin">+</button><button id="zout">−</button><button id="zfit" title="Plan entier">⤢</button><button id="gps" title="Me localiser">📍</button></div></div><div class="gpsinfo" id="gpsinfo">Pincez pour zoomer, glissez pour vous déplacer. 📍 pour vous situer.</div>`:'<div class="card muted">Plan non disponible pour cette battue.</div>'}
   ${(b.lines||[]).map(l=>lineBlock(l,me)).join('')}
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
  const d=state.rec.data;const recips=d.recipients||[];let me=myName();
  if(me&&!recips.some(r=>r.name===me.name)&&recips.length)me=null;
  const dr=LS.get(draftKey(),{});
  const beats=d.beats||[];const beatNo=dr.beat??(beats[0]?.number??1);const beat=beats.find(b=>b.number===Number(beatNo));
  const linesOf=beat?.lines?.length?beat.lines:(d.lines||[]);
  let mine=dr.line;if(mine===undefined&&me){const l=linesOf.find(l=>(l.posts||[]).some(p=>p.leader&&p.name===me.name))||linesOf.find(l=>(l.posts||[]).some(p=>p.name===me.name));mine=l?l.n:(me.role==='traque'?'T':undefined);}
  if(mine===undefined)mine=linesOf[0]?.n??'T';
  const line=String(mine)==='T'?null:linesOf.find(l=>String(l.n)===String(mine));
  const shooters=String(mine)==='T'?(d.traqueurs||[]):(line?.posts||[]).map(p=>p.name).filter(Boolean);
  const sp=d.species||['Sanglier','Chevreuil','Cerf'];const seen=dr.seen||{};
  const shots=dr.shots||[];const harv=dr.harvests||[];
  const sentInfo=(LS.get('sent',{})[state.rec.j+'|'+beatNo+'|'+mine]);
  $('#pane').innerHTML=`<div class="card"><h2>Qui remplit ?</h2><select id="bMe"><option value="">— choisissez votre nom —</option>${recips.map(r=>`<option ${me&&me.name===r.name?'selected':''} value="${esc(r.name)}">${esc(r.name)}${r.role?' · '+esc(r.role):''}</option>`).join('')}</select></div>
   <div class="card"><h2>Battue et ligne</h2><div class="grid2"><div><label class="f">Battue</label><select id="bBeat">${beats.map(b=>`<option value="${b.number}" ${Number(beatNo)===b.number?'selected':''}>Battue ${b.number}</option>`).join('')||'<option value="1">Battue 1</option>'}</select></div>
     <div><label class="f">Ligne</label><select id="bLine">${linesOf.map(l=>`<option value="${l.n}" ${String(mine)===String(l.n)?'selected':''}>Ligne ${l.n} — ${esc(l.color||'')}</option>`).join('')}<option value="T" ${String(mine)==='T'?'selected':''}>Traque (traqueurs)</option></select></div></div>
     ${beat?`<p class="muted" style="margin:8px 0 0">${esc(beat.label||'')}</p>`:''}</div>
   <div class="card"><h2>Animaux vus sortir</h2>${sp.map(s=>`<div class="sp"><span>${esc(s)}</span><div class="step"><button data-m="${esc(s)}">−</button><input type="number" inputmode="numeric" min="0" data-seen="${esc(s)}" value="${Number(seen[s])||0}"><button data-p="${esc(s)}">+</button></div></div>`).join('')}</div>
   <div class="card"><h2>Tirs</h2><div id="shots">${shots.map((t,i)=>shotRow(t,i,shooters,sp)).join('')}</div><button class="btn sec small" id="addShot">+ Ajouter un tir</button>
     <label class="f">Total des balles tirées</label><input type="number" inputmode="numeric" min="0" id="bBullets" value="${dr.bullets??''}" placeholder="calculé avec les tirs"></div>
   <div class="card"><h2>Animaux prélevés</h2><p class="muted" style="margin:0 0 6px">Déclaration pour le bilan : le prélèvement officiel (bracelet) reste saisi au rendez-vous.</p><div id="harv">${harv.map((h,i)=>harvRow(h,i,shooters,sp)).join('')}</div><button class="btn sec small" id="addHarv">+ Ajouter un animal prélevé</button></div>
   <div class="card"><h2>Remarques</h2><textarea id="bNotes" placeholder="Observations, incidents, animaux blessés…">${esc(dr.notes||'')}</textarea></div>
   ${sentInfo?`<div class="sent">✓ Bilan envoyé le ${esc(new Date(sentInfo).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))}. Vous pouvez le corriger et le renvoyer : la nouvelle version remplacera l'ancienne.</div>`:''}
   ${d.bilanEmail?'':'<div class="warn">Adresse de réception non renseignée par le responsable : vous choisirez le destinataire dans le mail.</div>'}
   <button class="btn pri" id="send">✉️ Envoyer mon bilan par mail</button><button class="btn sec small" id="clear">Effacer ce bilan</button>`;
  const save=()=>{const o=collect();LS.set(draftKey(),o);return o;};
  const collect=()=>{const o={beat:Number($('#bBeat').value)||1,line:$('#bLine').value==='T'?'T':Number($('#bLine').value),seen:{},shots:[],harvests:[],bullets:$('#bBullets').value===''?null:Math.max(0,Number($('#bBullets').value)||0),notes:$('#bNotes').value.trim()};
    document.querySelectorAll('[data-seen]').forEach(i=>o.seen[i.dataset.seen]=Math.max(0,Number(i.value)||0));
    document.querySelectorAll('#shots .rowbox').forEach(r=>{const a=r.querySelector('.sa').value,b=r.querySelector('.sb').value,c=r.querySelector('.so').value;if(a||b||c)o.shots.push({author:a,bullets:b===''?'':Math.max(0,Number(b)||0),obs:c});});
    document.querySelectorAll('#harv .rowbox').forEach(r=>{const s=r.querySelector('.hs').value,x=r.querySelector('.hx').value,t=r.querySelector('.ht').value,n=r.querySelector('.hn').value;if(s)o.harvests.push({species:s,sex:x,shooter:t,note:n});});
    return o;};
  $('#bMe').onchange=e=>{const r=recips.find(x=>x.name===e.target.value);LS.set('me',r?{name:r.name,role:r.roleKey||''}:null);const o=save();delete o.line;LS.set(draftKey(),o);paneBilan();};
  $('#bBeat').onchange=()=>{save();paneBilan();};$('#bLine').onchange=()=>{save();paneBilan();};
  $('#pane').oninput=()=>save();
  document.querySelectorAll('[data-m],[data-p]').forEach(bt=>bt.onclick=()=>{const k=bt.dataset.m||bt.dataset.p;const i=document.querySelector(`[data-seen="${CSS.escape(k)}"]`);i.value=Math.max(0,(Number(i.value)||0)+(bt.dataset.p?1:-1));save();});
  $('#addShot').onclick=()=>{const o=save();o.shots.push({author:'',bullets:'',obs:''});LS.set(draftKey(),o);paneBilan();};
  $('#addHarv').onclick=()=>{const o=save();o.harvests.push({species:sp[0],sex:'',shooter:'',note:''});LS.set(draftKey(),o);paneBilan();};
  document.querySelectorAll('[data-delshot]').forEach(b=>b.onclick=()=>{b.closest('.rowbox').remove();save();});
  document.querySelectorAll('[data-delharv]').forEach(b=>b.onclick=()=>{b.closest('.rowbox').remove();save();});
  $('#clear').onclick=()=>{if(confirm('Effacer ce bilan ?')){LS.set(draftKey(),{});paneBilan();}};
  $('#send').onclick=()=>{const who=$('#bMe').value;if(!who){toast('Choisissez d\'abord votre nom');$('#bMe').focus();return;}
    const o=save();const bullets=o.bullets!=null?o.bullets:o.shots.reduce((a,t)=>a+(Number(t.bullets)||0),0);
    const lineObj=o.line==='T'?null:linesOf.find(l=>String(l.n)===String(o.line));
    const bil={t:'bmv-bilan',v:1,uid:Math.random().toString(36).slice(2)+Date.now().toString(36),j:state.rec.j,dayId:d.day.id,date:d.day.date,beat:o.beat,line:o.line,lineColor:lineObj?.color||'',author:who,at:new Date().toISOString(),seen:o.seen,shots:o.shots,bullets,harvests:o.harvests,notes:o.notes};
    const code=bytesToB64u(new TextEncoder().encode(JSON.stringify(bil)));
    const lineTxt=o.line==='T'?'Traque':`Ligne ${o.line}${lineObj?.color?' ('+lineObj.color+')':''}`;
    const subj=`Bilan ${lineTxt} — battue ${o.beat} — ${frShort(d.day.date)} — ${who}`;
    const lines=[`Bilan de ${lineTxt}, battue ${o.beat}, journée du ${frShort(d.day.date)}`,`Rempli par : ${who}`,'',
      'Animaux vus sortir : '+(Object.entries(o.seen).map(([k,v])=>`${k} ${v}`).join(', ')||'aucun'),
      `Balles tirées : ${bullets}`,...o.shots.map((t,i)=>`  Tir ${i+1} : ${t.author||'?'} — ${t.bullets||0} balle(s)${t.obs?' — '+t.obs:''}`),
      'Animaux prélevés : '+(o.harvests.length?'':'aucun'),...o.harvests.map(h=>`  - ${h.species}${h.sex?' '+h.sex:''}${h.shooter?' — tireur : '+h.shooter:''}${h.note?' — '+h.note:''}`),
      o.notes?`Remarques : ${o.notes}`:'','','(Ne pas modifier le code ci-dessous : il permet l\'import automatique dans BERMAVIVA.)',`BMV-BILAN:${code}:FIN`];
    const url=`mailto:${encodeURIComponent(d.bilanEmail||'')}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(lines.join('\n'))}`;
    const sent=LS.get('sent',{});sent[state.rec.j+'|'+o.beat+'|'+o.line]=Date.now();LS.set('sent',sent);
    location.href=url;setTimeout(()=>paneBilan(),800);};
}
function shooterOpts(list,val){const l=[...new Set([...(list||[]),...(val&&!(list||[]).includes(val)?[val]:[])])];return `<option value="">— tireur —</option>${l.map(n=>`<option ${n===val?'selected':''}>${esc(n)}</option>`).join('')}`;}
function shotRow(t,i,shooters,sp){return `<div class="rowbox"><button class="x" data-delshot="${i}">✕</button><label class="f" style="margin-top:0">Tir ${i+1} — auteur</label><select class="sa">${shooterOpts(shooters,t.author)}</select>
  <div class="grid2"><div><label class="f">Balles</label><input class="sb" type="number" inputmode="numeric" min="0" value="${esc(t.bullets??'')}"></div><div><label class="f">Espèce / observation</label><input class="so" list="spl" value="${esc(t.obs||'')}"></div></div><datalist id="spl">${sp.map(s=>`<option value="${esc(s)}">`).join('')}<option value="Manqué"><option value="Blessé"></datalist></div>`;}
function harvRow(h,i,shooters,sp){return `<div class="rowbox"><button class="x" data-delharv="${i}">✕</button><div class="grid2"><div><label class="f" style="margin-top:0">Espèce</label><select class="hs">${sp.map(s=>`<option ${s===h.species?'selected':''}>${esc(s)}</option>`).join('')}</select></div>
  <div><label class="f" style="margin-top:0">Sexe</label><select class="hx">${['','Mâle','Femelle','Indéterminé'].map(s=>`<option value="${s}" ${s===h.sex?'selected':''}>${s||'—'}</option>`).join('')}</select></div></div>
  <label class="f">Tireur</label><select class="ht">${shooterOpts(shooters,h.shooter)}</select><label class="f">Remarque</label><input class="hn" value="${esc(h.note||'')}" placeholder="poids estimé, lieu…"></div>`;}

/* ---------- démarrage ---------- */
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
route();
