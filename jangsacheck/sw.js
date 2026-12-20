const CACHE='jangsa-check-web-v2.0.2';
const BASE=new URL('./',self.location.href);
const resources=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-180.png','./icon-maskable.png'].map(x=>new URL(x,BASE).href);
self.addEventListener('install',event=>{event.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(resources);await self.skipWaiting();})());});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('jangsa-check-web-')&&k!==CACHE)await caches.delete(k);await self.clients.claim();})());});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET'||new URL(req.url).origin!==BASE.origin)return;
 if(req.mode==='navigate'){event.respondWith((async()=>{try{const r=await fetch(req);if(r.ok){const c=await caches.open(CACHE);await c.put(new URL('./',BASE).href,r.clone());return r;}const offline=await caches.match(new URL('./',BASE).href);return offline||r;}catch(e){return (await caches.match(new URL('./',BASE).href))||Response.error();}})());return;}
 if(resources.includes(req.url))event.respondWith((async()=>{const hit=await caches.match(req);if(hit)return hit;return fetch(req)})());
});
