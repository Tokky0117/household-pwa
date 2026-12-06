const CACHE='household-ui-v99-shell-49';
const SHELL_REVISION='source-shell-v1';
const ASSETS=['./','./index.html','./styles.css','./app.js','./live-client.js','./input-validation.js','./receipt-validation.js','./receipt-review-model.js','./receipt-chatgpt-import.js','./product-package.js','./japanese-reading.js','./THIRD_PARTY_NOTICES.md','./manifest.webmanifest','./icon.svg'];
// The deployment stamps the same revision into HTML and this worker. Never
// serve another release's JS/CSS or cache HTML fetched by a different release.
const scope=new URL(self.registration.scope);
const SCOPE_CACHE_PREFIX='kurashi-scope-'+encodeURIComponent(scope.pathname)+'-';
const SCOPED_CACHE=SCOPE_CACHE_PREFIX+CACHE;
const absolute=path=>new URL(path,scope);
const precache=ASSETS.map(path=>{
 const url=absolute(path);
 if(/\.(?:js|css)$/.test(url.pathname))url.searchParams.set('v',SHELL_REVISION);
 return url.href;
});
const immutable=new Set(precache.filter(path=>/\.(?:js|css)\?v=/.test(path)));
const shellPaths=new Set(ASSETS.map(path=>absolute(path).pathname));
const indexUrl=absolute('./index.html').href;
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(SCOPED_CACHE)
  .then(async cache=>{
   await cache.addAll(precache.map(url=>new Request(url,{cache:'reload'})));
   // A worker can arrive before its HTML has propagated to the same edge.
   // Refuse activation until every versioned entry in HTML matches this worker.
   const page=await cache.match(indexUrl);
   const html=page&&await page.text();
   if(!html||[...immutable].some(url=>!html.includes(new URL(url).pathname.slice(scope.pathname.length)+'?v='+SHELL_REVISION+'"')))
    throw Error('SHELL_REVISION_MISMATCH');
  }).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys
  .filter(name=>name.startsWith(SCOPE_CACHE_PREFIX)&&name!==SCOPED_CACHE)
  .map(name=>caches.delete(name)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.origin!==scope.origin)return;
 const shell=shellPaths.has(url.pathname);
 const ocr=url.pathname.startsWith(absolute('./ocr-engine/').pathname);
 // The root worker can see preview requests. Never cache or intercept them.
 if(!shell&&!ocr)return;
 const page=url.pathname===scope.pathname||url.pathname===absolute('./index.html').pathname;
 if(page){
  // Fetch the newest HTML; offline always use the installed, coherent release.
  event.respondWith(fetch(request,{cache:'no-store'}).then(response=>{
   if(response.ok)return response;
   throw Error('SHELL_HTTP_ERROR');
  }).catch(async()=>{const cache=await caches.open(SCOPED_CACHE);return (await cache.match(indexUrl))||Response.error()}));
  return;
 }
 if(immutable.has(url.href)){
  event.respondWith(caches.open(SCOPED_CACHE).then(async cache=>{
   const cached=await cache.match(url.href);
   // Installation verified the complete release. A missing entry must not
   // silently fall back to a differently versioned asset.
   return cached||Response.error();
  }));
  return;
 }
 if(shell){
  // Unknown JS/CSS revisions may belong to a newly deployed HTML page.
  // Fetch them from the network, never substitute an older cached revision.
  event.respondWith(fetch(request,{cache:'no-store'}).catch(async()=>{
   if(/\.(?:js|css)$/.test(url.pathname))return Response.error();
   const cache=await caches.open(SCOPED_CACHE);
   return (await cache.match(url.href))||Response.error();
  }));
  return;
 }
 // Preserve the previous network-first OCR behavior, scoped to this app.
 event.respondWith(fetch(request).then(response=>{
  if(response.ok){const copy=response.clone();event.waitUntil(caches.open(SCOPED_CACHE).then(cache=>cache.put(request,copy)).catch(()=>{}))}
  return response;
 }).catch(async()=>{const cache=await caches.open(SCOPED_CACHE);return (await cache.match(request))||Response.error()}));
});
