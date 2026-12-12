// Showcall service worker: offline cache, push notifications and notification taps.
const CACHE='showcall-v3-17';
const FILES=['./','index.html','app.html','owner.html','beo.html','store.js','templates.js','manifest.webmanifest','icon-192.png','icon-512.png','icon-180.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;
 const u=new URL(e.request.url);if(u.origin!==location.origin)return; // never cache push-server or other sites
 e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match('app.html'))))});

// Web Push (for a future Showcall push server). Payload: {title, body, sev, id}
self.addEventListener('push',e=>{
 let m={};try{m=e.data?e.data.json():{}}catch(_){m={title:'Showcall',body:e.data?e.data.text():''}}
 const sev=m.sev||'warn',pat=sev==='stop'?[400,150,400,150,400]:sev==='go'?[150,80,150]:[250,120,250];
 const title=(sev==='stop'?'⛔ ':sev==='go'?'✅ ':'⚠️ ')+(m.title||'Showcall');
 e.waitUntil(self.registration.showNotification(title,{body:m.body||'',tag:m.id||'showcall',renotify:true,vibrate:pat,icon:'icon-192.png',badge:'icon-192.png',
  requireInteraction:sev==='stop',data:{id:m.id||null},actions:String(m.id||'').startsWith('late-')?[{action:'ack',title:'Got it'}]:[{action:'open',title:'Open'}]}));
});

// Tap a notification: "Got it" acknowledges without opening; anything else opens the app.
self.addEventListener('notificationclick',e=>{
 const n=e.notification,id=n.data&&n.data.id;n.close();
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
  const app=cs.find(c=>/app\.html/.test(c.url))||cs[0];
  if(e.action==='ack'&&id){cs.forEach(c=>c.postMessage({type:'ack',id}));if(app)return;}
  if(app){app.postMessage(e.action==='ack'?{type:'ack',id}:{type:'open',id});return app.focus()}
  return self.clients.openWindow('app.html'+(e.action==='ack'&&id?'#ack='+encodeURIComponent(id):''));
 }));
});

// Keep a phone signed up when its browser rotates the push subscription. The app saves the push server address,
// channel and current endpoint in IndexedDB when the person turns background alerts on, and deletes them when they
// turn alerts off, so this only renews that person's own opt-in. Nothing is sent to anyone.
function wpDb(mode,fn){return new Promise((res,rej)=>{const o=indexedDB.open('showcall-push',1);o.onupgradeneeded=()=>o.result.createObjectStore('kv');
 o.onerror=()=>rej(o.error);o.onsuccess=()=>{const t=o.result.transaction('kv',mode),r=fn(t.objectStore('kv'));t.oncomplete=()=>{o.result.close();res(r&&r.result)};t.onerror=()=>rej(t.error)}})}
function wpKeyBytes(s){s=String(s).replace(/-/g,'+').replace(/_/g,'/');const b=atob(s+'='.repeat((4-s.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0))}
async function renewPush(oldSub,newSub){
 const rec=await wpDb('readonly',st=>st.get('sub'));
 if(!rec||!/^https:\/\/|^http:\/\/localhost[:/]/.test(rec.url||'')||!/^[A-Za-z0-9_-]{8,64}$/.test(rec.ch||''))return {ok:false,why:'not opted in'};
 let sub=newSub;
 if(!sub){let key=oldSub&&oldSub.options&&oldSub.options.applicationServerKey;
  if(!key){const kr=await fetch(rec.url+'/vapid-public-key');if(!kr.ok)return {ok:false,why:'key'};key=wpKeyBytes((await kr.json()).key)}
  sub=await self.registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})}
 const sj=sub.toJSON?sub.toJSON():sub,old=(oldSub&&oldSub.endpoint)||rec.endpoint;
 const r=await fetch(rec.url+'/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channel:rec.ch,subscription:sj,oldEndpoint:old})});
 if(!r.ok)return {ok:false,why:'server '+r.status};
 await wpDb('readwrite',st=>st.put({...rec,endpoint:sj.endpoint},'sub'));
 const cs=await self.clients.matchAll({type:'window',includeUncontrolled:true});cs.forEach(c=>c.postMessage({type:'wp-renewed',endpoint:sj.endpoint}));
 return {ok:true,endpoint:sj.endpoint};
}
self.renewPush=renewPush; // for tests
self.addEventListener('pushsubscriptionchange',e=>{e.waitUntil(renewPush(e.oldSubscription,e.newSubscription).catch(()=>{}))});
