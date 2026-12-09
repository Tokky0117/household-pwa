import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {IDBFactory} from 'fake-indexeddb';

const inputCode=readFileSync(new URL('../input-validation.js',import.meta.url),'utf8');
const packageCode=readFileSync(new URL('../product-package.js',import.meta.url),'utf8');
const client=readFileSync(new URL('../live-client.js',import.meta.url),'utf8');
const categories=['食品・飲料','キッチン','洗面・風呂','洗濯・掃除','その他','調味料']
 .map((name,i)=>({category_id:i,name,fixed_order:[1,3,4,5,6,2][i]}));
const oldBase={
 household_id:'h1',categories,sequence_no:8,
 item_groups:[{item_group_id:'item1',household_id:'h1',category_id:0,
  name:'袋',sub_name:'生ごみ用',version:2,in_stock:true,sort_order:1}],
 stores:[{chain_id:'chain1',household_id:'h1',canonical_name:'コノミヤ',
  normalized_name:'コノミヤ',version:1,aliases:''}],
 products:[{product_id:'product1',household_id:'h1',item_group_id:'item1',
  item_group_order:2,name:'袋 50枚',package_quantity:50,package_unit:'枚',version:3}],
 product_aliases:[{alias_id:'alias1',product_id:'product1',chain_id:'chain1',
  normalized_alias:'ふくろ',ocr_name:'フクロ',version:1}],
 records:[{record_id:'record1',household_id:'h1',branch_name:'',record_type:'receipt',
  chain_id:'chain1',record_date:'2026-11-14',version:2}],
 record_items:[{record_item_id:'line1',record_id:'record1',line_order:1,
  product_id:'product1',quantity:2,amount_tax_included:300,alias_id:'alias1',
  confirmed_name:'',suggested_product_name:'袋 50枚',suggestion_kind:'existing',
  version:1}]
};
const converted={
 ...oldBase,
 household_items:oldBase.item_groups.map(x=>({...x,household_item_id:x.item_group_id})),
 retail_chains:oldBase.stores,
 receipt_name_mappings:oldBase.product_aliases.map(x=>({...x,
  receipt_name_id:x.alias_id,auto_match_product_id:x.product_id,
  normalized_receipt_name:x.normalized_alias})),
 products:oldBase.products.map(x=>({...x,household_item_id:x.item_group_id,
  household_item_order:x.item_group_order})),
 records:oldBase.records,
 record_items:oldBase.record_items.map(x=>({...x,
  linked_product_id:x.product_id,line_total_tax_included:x.amount_tax_included,
  receipt_name_id:x.alias_id,non_ocr_name:x.confirmed_name,
  product_name_candidate:x.suggested_product_name,candidate_match_type:x.suggestion_kind}))
};
delete converted.item_groups;delete converted.stores;delete converted.product_aliases;
const v2={...converted,schema_version:2};
delete v2.categories;
v2.household_items=converted.household_items.map(({sub_name,category_id,normalized_name,item_group_id,...row})=>({...row,name:row.name+(sub_name?' ／ '+sub_name:'')}));
v2.products=converted.products.map(({normalized_name,item_group_id,item_group_order,...row})=>row);
v2.retail_chains=converted.retail_chains.map(({normalized_name,...row})=>row);
const frozen=JSON.parse(JSON.stringify(oldBase));
function open(db,name){
 return new Promise((resolve,reject)=>{const q=db.open(name,1);
  q.onupgradeneeded=()=>q.result.createObjectStore('workspace');
  q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
}
function idbTxn(db,mode,key,val){
 return new Promise((resolve,reject)=>{const tx=db.transaction('workspace',mode);
  const st=tx.objectStore('workspace');
  const q=mode==='readwrite'?st.put(val,key):st.get(key);
  q.onsuccess=()=>{if(mode!=='readwrite')resolve(q.result)};
  tx.oncomplete=()=>{if(mode==='readwrite')resolve(true)};
  tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)});
}
async function makeEnvironment({pending=false,localOnly=false,serverOld=false,serverBroken=false,legacyQueue=false}={}){
 const dom=new JSDOM('<!doctype html><html><body></body></html>',{
  url:'https://tokky0117.github.io/household-pwa/previews/preview-v94-schema-names/',
  runScripts:'outside-only'
 });
 const w=dom.window;
 w.indexedDB=new IDBFactory();
 w.crypto.randomUUID=()=>'test-uuid';
 const db=await open(w.indexedDB,'kurashi-stock-operations-v1');
 const source={base:JSON.parse(JSON.stringify(legacyQueue?converted:oldBase)),
  queue:(pending||legacyQueue)?[{id:'op-v46',kind:'create',name:'未送信',category_id:0}]:[],
  blocked:null,productIdMap:{},recordIdMap:{},recordItemIdMap:{}};
 if(!localOnly)await idbTxn(db,'readwrite','primary',source);
 else w.localStorage.setItem('kurashi-new-confirmed-snapshot-v1',JSON.stringify(source.base));
 let fetches=0;
 w.fetch=async(url,params)=>{
  assert.match(url,/script\.google\.com\/macros\/s\//);
  assert.equal(JSON.parse(params.body).action,'bootstrap');
  fetches++;
  return {ok:true,text:async()=>JSON.stringify({ok:true,data:serverOld?oldBase:
    serverBroken?{...v2,household_items:[{...v2.household_items[0],version:''}]}:v2})};
 };
 w.eval(inputCode);w.eval(packageCode);
 w.eval(client);
 return {w,db,source,fetches:()=>fetches,close:()=>{db.close();w.close()}};
}
{
 const e=await makeEnvironment();
 try{
  assert.equal(await e.w.KurashiLive.load(),true,'v46 local state upgrades, then syncs');
  assert.equal(e.w.KurashiLive.state().error,'');
  assert.equal(e.w.KurashiLive.state().loaded,true);
  assert.equal(e.w.KurashiLive.itemsOf({
   household_items:converted.household_items})[0].id,'item1');
  assert.ok(e.fetches()>0,'the app can now reach bootstrap');
  const backup=await idbTxn(e.db,'readonly','workspace-v46-backup-before-v94');
  assert.deepEqual(backup,e.source,'exact original workspace preserved');
  const stored=await idbTxn(e.db,'readonly','primary');
  assert.ok(stored.base.household_items&&stored.base.retail_chains);
  assert.equal(stored.base.record_items[0].linked_product_id,'product1');
  assert.equal(stored.base.receipt_name_mappings[0].auto_match_product_id,'product1');
  assert.equal(stored.base.schema_version,2);
  assert.equal(stored.base.household_items[0].name,'袋 ／ 生ごみ用');
  assert.ok(await idbTxn(e.db,'readonly','workspace-v1-backup-before-v2'));
  assert.deepEqual(frozen,oldBase,'fixture values never modified');
 }finally{e.close()}
}
{
 const e=await makeEnvironment({pending:true});
 try{
  await assert.rejects(()=>e.w.KurashiLive.load(),/旧試作版の未送信操作/);
  const untouched=await idbTxn(e.db,'readonly','primary');
  assert.deepEqual(untouched,e.source,'unsubmitted operations must not be modified');
  assert.equal(e.fetches(),0,'do not send old queued operations to v94 GAS');
 }finally{e.close()}
}
{
 const e=await makeEnvironment({localOnly:true});
 try{
  assert.equal(await e.w.KurashiLive.load(),true,'old localStorage snapshot also converts');
  assert.deepEqual(JSON.parse(e.w.localStorage.getItem('kurashi-new-confirmed-snapshot-v1')),frozen,
   'old localStorage backup is not overwritten');
 }finally{e.close()}
}
{
 const e=await makeEnvironment({serverOld:true});
 try{
  assert.equal(await e.w.KurashiLive.load(),false,'old GAS should be rejected safely');
  assert.match(e.w.KurashiLive.state().error,/GASの公開版が旧データ形式です/);
  const saved=await idbTxn(e.db,'readonly','primary');
  assert.equal(saved.base.household_items[0].household_item_id,'item1',
   'local snapshot migration succeeds even when GAS publication is old');
  assert.equal(saved.queue.length,0,'the old server is not given a write');
 }finally{e.close()}
}
{
 const e=await makeEnvironment({serverBroken:true});
 try{
  assert.equal(await e.w.KurashiLive.load(),false,'a malformed v94 server row fails safely');
  assert.equal(e.w.KurashiLive.state().error,'SERVER_DATA_INVALID:household_items.rows');
  assert.equal(e.w.KurashiLive.state().queued,0);
 }finally{e.close()}
}
{
 const e=await makeEnvironment({legacyQueue:true});
 try{
  assert.equal(await e.w.KurashiLive.load(),false);
  const until=Date.now()+3000;
  while(!e.w.KurashiLive.state().blocked&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
  assert.equal(e.w.KurashiLive.state().blocked,true);
  assert.equal(e.fetches(),0,'legacy queue is not sent to v2');
  assert.deepEqual((await idbTxn(e.db,'readonly','primary')).queue,e.source.queue);
  await assert.rejects(()=>e.w.KurashiLive.save('item.create',{name:'新規操作'}),/最新のデータ構造で同期/);
  assert.deepEqual((await idbTxn(e.db,'readonly','primary')).queue,e.source.queue);
 }finally{e.close()}
}
// Verify the actual production builder keeps the existing IndexedDB database,
// drafts, correction cache and v1 snapshot intact through a v2 cutover.
// A queued v1 request must never be transmitted to the v2 API.
{
 const dir=mkdtempSync(join(tmpdir(),'kurashi-prod-v2-client-'));
 try{
  const target=join(dir,'live-client.js');
  const endpoint='https://script.google.com/macros/s/AKfycb'+'P'.repeat(52)+'/exec';
  writeFileSync(target,client);
  execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/build-production.mjs',import.meta.url)),target],{
   env:{...process.env,PROD_GAS_EXEC_URL:endpoint}
  });
  const production=readFileSync(target,'utf8');
  for(const queued of [false,true]){
   const dom=new JSDOM('<!doctype html><html><body></body></html>',{
    url:'https://tokky0117.github.io/household-pwa/',runScripts:'outside-only'
   });
   const w=dom.window;
   w.indexedDB=new IDBFactory();
   const db=await open(w.indexedDB,'kurashi-stock-operations-production-v1');
   const original={base:JSON.parse(JSON.stringify(converted)),queue:queued?[{
    id:'op-existing-v1-delete-123456789',kind:'record-delete',targetId:'record1',
    request:{action:'record.delete',payload:{record_id:'record1',version:2},operationId:'op-existing-v1-delete-123456789'}
   }]:[],blocked:null,productIdMap:{},householdItemIdMap:{},recordIdMap:{},recordItemIdMap:{}};
   const draft={date:'2026-11-14',items:[{productId:'product1',quantity:1}]};
   const corrections={household_id:'h1',rows:[{chainId:'chain1',ocrName:'フクロ',productId:'product1'}]};
   await idbTxn(db,'readwrite','primary',original);
   await idbTxn(db,'readwrite','receipt-draft-1',draft);
   await idbTxn(db,'readwrite','ocr-corrections-1',corrections);
   let calls=[];
   w.fetch=async(url,params)=>{
    calls.push({url,body:JSON.parse(params.body)});
    assert.equal(url,endpoint);
    return {ok:true,text:async()=>JSON.stringify({ok:true,data:v2})};
   };
   try{
    w.eval(inputCode);w.eval(packageCode);
    w.eval(production);
    assert.equal(await w.KurashiLive.load(),!queued);
    const until=Date.now()+3000;
    while(queued&&!w.KurashiLive.state().blocked&&Date.now()<until)await new Promise(r=>setTimeout(r,10));
    const saved=await idbTxn(db,'readonly','primary');
    if(queued){
     assert.equal(w.KurashiLive.state().blocked,true);
     assert.equal(w.KurashiLive.state().canRetry,false);
     assert.equal(await w.KurashiLive.retry(),false);
     assert.deepEqual(saved.queue,original.queue);
     assert.equal(calls.length,0,'legacy queue must not reach the v2 endpoint');
    }else{
     assert.ok(calls.length>0);
     assert.ok(calls.every(x=>x.body.action==='bootstrap'&&x.body.client_schema_version===2));
     assert.equal(saved.base.schema_version,2);
     assert.equal(saved.base.household_items[0].household_item_id,'item1');
     assert.equal(saved.base.record_items[0].linked_product_id,'product1');
     assert.deepEqual(await idbTxn(db,'readonly','workspace-v1-backup-before-v2'),original);
    }
    assert.deepEqual(await idbTxn(db,'readonly','receipt-draft-1'),draft);
    assert.deepEqual(await idbTxn(db,'readonly','ocr-corrections-1'),corrections);
   }finally{db.close();w.close()}
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
}
console.log('Production v1 to v2 client: database, draft, corrections, snapshot and pending request preserved');

const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
// Keep the v94 release assertions intact; v99 is an isolated household-first
// preview which intentionally never loads the production GAS client.
const previewVersion=app.match(/^const APP_VERSION='(?:0\.(99\.\d+)|(1\.0\.\d+))';/);
if(previewVersion){
 // The unchanged client can have its own revision; app and CSS must match
 // the release version without requiring this test to be edited each time.
 const revision=previewVersion[1]||previewVersion[2];
 const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
 const shellRevision=sw.match(/const SHELL_REVISION='([^']+)'/)?.[1];
 if(shellRevision){
  assert.ok(shellRevision==='source-shell-v1'||/^[a-f0-9]{12}$/.test(shellRevision));
  const assets=[...index.matchAll(/(?:src|href)="([^"]+\.(?:js|css))\?v=([^"]+)"/g)];
  assert.equal(assets.length,index.includes('input-validation.js')?9:8);
  for(const [,asset,version] of assets){
   assert.equal(version,shellRevision,asset+' must share the worker revision');
   assert.ok(sw.includes("'./"+asset+"'"),asset+' must be precached');
  }
 }else{
  assert.ok(previewVersion[1],'Formal release requires coherent shell revision');
  assert.match(index,/live-client\.js\?v=99\.\d+-[a-z0-9-]+"/);
  for(const asset of ['app.js','styles.css']){
   const assetVersion=index.match(new RegExp(asset.replace('.','\\.')+'\\?v=([^"]+)"'))?.[1];
   assert.ok(assetVersion?.startsWith(revision+'-')&&assetVersion.length>revision.length+1,asset+' revision must match '+revision);
  }
  assert.match(index,/product-package\.js\?v=99-household-first/);
 }
}else{
 assert.match(app,/^const APP_VERSION='0\.94\.5';/);
 assert.match(index,/live-client\.js\?v=94\.5-package/);
 assert.match(index,/app\.js\?v=94\.5-package/);
 assert.ok(index.includes('product-package.js?v=94.5-package'));
}
console.log('v46 to v94 local cache, legacy server detection, browser asset versions OK');
