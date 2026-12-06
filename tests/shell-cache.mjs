import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

async function test(source,html){
 const revision=source.match(/const SHELL_REVISION='([^']+)'/)[1];
 const scope='https://example.test/household-pwa/';
 const callbacks={},stores=new Map(),network=[];
 const requestUrl=r=>typeof r==='string'?r:r.url;
 const response=(name,ok=true)=>({name,ok,async text(){return staleInstall?html.replaceAll(revision,'stale'):html},clone(){return response(name,ok)}});
 const cacheFor=name=>{
   if(!stores.has(name))stores.set(name,new Map());
   const m=stores.get(name);
   return {async addAll(requests){for(const r of requests){assert.equal(r.cache,'reload');m.set(r.url,response('installed:'+r.url))}},
     async match(r){return m.get(requestUrl(r))},async put(r,v){m.set(requestUrl(r),v)}};
 };
 const caches={async open(n){return cacheFor(n)},async keys(){return [...stores.keys()]},async delete(n){return stores.delete(n)}};
 let offline=false,failedHttp=false,claimed=false,staleInstall=true,skipped=false;
 const self={registration:{scope},location:{origin:'https://example.test'},
   addEventListener(n,fn){callbacks[n]=fn},async skipWaiting(){skipped=true},clients:{async claim(){claimed=true}}};
 const fetch=async(r,opt)=>{network.push({url:requestUrl(r),cache:opt?.cache});if(offline)throw Error('OFFLINE');return response('network:'+requestUrl(r),!failedHttp)};
 class Request{constructor(url,options={}){this.url=url;this.method='GET';this.cache=options.cache}}
 const Response={error:()=>response('error',false)};
 new Function('self','caches','fetch','Request','Response','URL',source)(self,caches,fetch,Request,Response,URL);
 async function lifecycle(n){let p;callbacks[n]({waitUntil(x){p=x}});await p}
 async function event(url,method='GET'){
   let p;const tasks=[];callbacks.fetch({request:{url,method},respondWith(x){p=x},waitUntil(x){tasks.push(x)}});
   const result=p?await p:undefined;await Promise.all(tasks);return result;
 }
 const prefix='kurashi-scope-'+encodeURIComponent('/household-pwa/')+'-';
 const other='kurashi-scope-'+encodeURIComponent('/household-pwa/previews/test/')+'-old';
 await caches.open(prefix+'old');await caches.open(other);
 await assert.rejects(lifecycle('install'),/SHELL_REVISION_MISMATCH/);
 assert.equal(skipped,false);assert.equal(stores.has(prefix+'old'),true);
 staleInstall=false;
 await lifecycle('install');assert.equal(skipped,true);await lifecycle('activate');
 assert.ok(claimed);assert.equal(stores.has(prefix+'old'),false);assert.equal(stores.has(other),true);
 const assets=[...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+)"/g)].map(m=>m[1]);
 assert.equal(assets.length,9);
 assert.ok(assets.includes('input-validation.js?v='+revision),'Shared validator is part of the offline shell');
 for(const path of assets){
  assert.ok(path.endsWith('?v='+revision));
  assert.equal((await event(scope+path)).name,'installed:'+scope+path);
 }
 assert.equal(network.length,0);
 assert.equal((await event(scope)).name,'network:'+scope);
 assert.equal(network.at(-1).cache,'no-store');
 const future=scope+'app.js?v=future';
 assert.equal((await event(future)).name,'network:'+future);
 assert.equal(network.at(-1).cache,'no-store');
 assert.equal(await event(scope+'previews/test/app.js?v='+revision),undefined);
 assert.equal(await event(scope+'app.js?v='+revision,'POST'),undefined);
 offline=true;
 assert.equal((await event(scope)).name,'installed:'+scope+'index.html');
 assert.equal((await event(scope+'app.js?v='+revision)).name,'installed:'+scope+'app.js?v='+revision);
 assert.equal((await event(future)).name,'error');
 offline=false;failedHttp=true;
 assert.equal((await event(scope)).name,'installed:'+scope+'index.html');
}

const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
await test(sw,html);
await test(sw.replaceAll('source-shell-v1','123456789abc'),html.replaceAll('source-shell-v1','123456789abc'));
console.log('Release-scoped shell cache and offline fallback: passed');
