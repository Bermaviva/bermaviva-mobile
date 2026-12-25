/* BERMAVIVA — fonctionnement hors réseau : l'application est gardée en cache ; les journées sont stockées dans le téléphone. */
const CACHE='bmv-app-1.6.0';const LINKS='bmv-liens';
const SHELL=['./','index.html','app.js','app.css','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE&&k!==LINKS).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(u.pathname.includes('/d/'))return; // données : toujours depuis le réseau (l'application garde sa propre copie)
  // page du lien reçu par SMS : réseau d'abord ; sans réseau, la copie gardée dans le téléphone (la journée s'ouvre depuis la mémoire)
  if(u.pathname.includes('/j/')){e.respondWith(fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(LINKS).then(c=>c.put(u.origin+u.pathname,cp));}return r;}).catch(()=>caches.open(LINKS).then(c=>c.match(u.origin+u.pathname,{ignoreSearch:true})).then(r=>r||new Response('<!DOCTYPE html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><body style="font:17px sans-serif;text-align:center;padding:30px"><h2>Pas de réseau</h2><p>Ouvrez ce lien une première fois avec du réseau (à la loge) : il fonctionnera ensuite sans réseau.</p></body>',{headers:{'Content-Type':'text/html; charset=utf-8'}}))));return;}
  // application : réseau d'abord (mises à jour), sinon cache
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp));}return r;}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));});
