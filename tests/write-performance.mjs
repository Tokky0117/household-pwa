import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const setup=readFileSync(new URL('../gas/Setup.gs',import.meta.url),'utf8');
const api=readFileSync(new URL('../gas/Api.gs',import.meta.url),'utf8');
const client=readFileSync(new URL('../live-client.js',import.meta.url),'utf8');

const schema=new Function(setup+';return KURASHI_NEW_SCHEMA')();
const dates=new Set(['created_at','updated_at','deleted_at','occurred_at','processed_at','cleanup_after']);
const isDate=(n,k)=>dates.has(k)||n==='records'&&k==='record_date';
function fixture(src,delta=false,rawJournal=false){
 const schema=delta?new Function(setup+';return KURASHI_SYNC_SCHEMA')():new Function(setup+';return KURASHI_NEW_SCHEMA')();
 const syncSchema=new Function(setup+';return KURASHI_SYNC_SCHEMA')();
 const db=Object.fromEntries(Object.entries(schema).map(([n,h])=>[n,[h.slice()]]));
 const add=(n,o)=>db[n].push(schema[n].map(k=>o[k]??''));
 add('households',{household_id:'h',version:1});
 add('retail_chains',{chain_id:'c',household_id:'h',canonical_name:'店',version:1});
 add('household_items',{household_item_id:'i',household_id:'h',name:'袋',version:1,in_stock:false});
 add('products',{product_id:'p',household_id:'h',name:'商品',version:1,household_item_id:'i'});
 const formats=new Set(),count={};let locked=false,uuid=0,failTable=null,failProperty=false,failAt=null,clock='2026-12-04T00:00:00.000Z'; const props={};
 const bump=k=>{count[k]=(count[k]||0)+1};
 const sheet=n=>({
   getLastRow(){bump('getLastRow');return db[n].length},
   getLastColumn(){bump('getLastColumn');return Math.max(...db[n].map(r=>r.length))},
   getMaxColumns(){bump('getMaxColumns');return 26},
   getRange(row,col,height,width){bump('getRange');return {
     createTextFinder(id){return {matchEntireCell(){return this},matchCase(){return this},findAll(){return db[n].slice(1).flatMap((r,i)=>String(r[col-1])===id?[{getRow:()=>i+2}]:[])}}},
     getValues(){bump('getValues');if(row>1){bump('read.'+n);count['rows.'+n]=(count['rows.'+n]||0)+height;}return Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>db[n][row+i-1]?.[col+j-1]??''))},
     setNumberFormat(fmt){bump('setNumberFormat');assert.equal(locked,true);assert.equal(fmt,'@');assert.ok(row>1);for(let i=0;i<height;i++)for(let j=0;j<width;j++){
       assert.equal(isDate(n,syncSchema[n][col+j-1]),true);formats.add(n+':'+(row+i)+':'+(col+j));
     }},
     setValues(matrix){bump('setValues');assert.equal(locked,true);if(failTable===n){if(failAt!==null&&failAt>0)failAt--;else{failTable=null;failAt=null;throw Error('INJECTED_WRITE_FAILURE')}}
       matrix.forEach((values,i)=>{const r=row+i;const dest=db[n][r-1]||Array(schema[n].length).fill('');
       values.forEach((v,j)=>{if(typeof v==='string')assert.ok(v.length<=50000);const c=col+j;if(r>1&&isDate(n,syncSchema[n][c-1]))assert.ok(formats.has(n+':'+r+':'+c));dest[c-1]=v});db[n][r-1]=dest});
     }
   }}
 });
 const properties={getScriptProperties(){return {getProperty(k){bump('property.'+k);return props[k]??(k==='KURASHI_SCHEMA_VERSION'?(delta?'2-sync':'2'):k==='KURASHI_HOUSEHOLD_FLAT_READY'?'yes':k.startsWith('KURASHI_SYNC_')?'':'id')},setProperty(k,v){if(failProperty&&k==='KURASHI_SYNC_CONTROL'&&JSON.parse(v).pending===null){failProperty=false;throw Error('INJECTED_PROPERTY_FAILURE')}props[k]=v}}}};
 const spreadsheet={flush(){bump('flush');assert.equal(locked,true)},openById(){bump('openById');return {getSheetByName(n){bump('getSheetByName');return db[n]?sheet(n):null},getSpreadsheetTimeZone(){return 'Asia/Tokyo'}}}};
 const locks={getScriptLock(){return {tryLock(){bump('tryLock');if(locked)return false;locked=true;return true},releaseLock(){bump('releaseLock');locked=false}}}};
 const content={MimeType:{JSON:'json'},createTextOutput(x){return {setMimeType(){return JSON.parse(x)}}}};
 const utilities={getUuid(){return String(++uuid).padStart(8,'0')},DigestAlgorithm:{SHA_256:1},computeDigest(_,t){return [...createHash('sha256').update(t).digest()]},newBlob(v){const b=typeof v==='string'?Buffer.from(v):Buffer.from(v);return {getBytes:()=>[...b],getDataAsString:()=>b.toString('utf8')}},gzip(b){return rawJournal?b:this.newBlob(gzipSync(Buffer.from(b.getBytes())))},ungzip(b){return this.newBlob(gunzipSync(Buffer.from(b.getBytes())))},base64Encode(v){return Buffer.from(v).toString('base64')},base64Decode(v){return [...Buffer.from(v,'base64')]},formatDate(d){return d.toISOString().slice(0,10)}};
 class Clock extends Date{constructor(...args){super(...(args.length?args:[clock]))}}
 const f=new Function('PropertiesService','SpreadsheetApp','LockService','ContentService','Utilities','Date','console',setup+'\n'+src+'\nreturn {doPost,kurashiInitializeSyncControl,kurashiInspectSyncMigration,kurashiMigrateSyncSchema,kurashiMigrateOwnerSchema,kurashiInspectPricingMigration,kurashiMigratePricingSchema}')(properties,spreadsheet,locks,content,utilities,Clock,console);
 const call=(action,payload={},operation_id,sync_cursor,snapshot_protocol,compact_snapshot)=>{for(const k of Object.keys(count))delete count[k];const result=f.doPost({postData:{contents:JSON.stringify({action,payload,operation_id,sync_cursor,snapshot_protocol,compact_snapshot,client_schema_version:2,schema_version:2})}});assert.equal(locked,false);return {result,count:{...count}}};
 return {call,db,formats,props,clock:v=>{clock=v},init:()=>f.kurashiInitializeSyncControl(),inspect:()=>f.kurashiInspectSyncMigration(),migrate:()=>f.kurashiMigrateSyncSchema(),migrateOwner:()=>f.kurashiMigrateOwnerSchema(),inspectPricing:()=>f.kurashiInspectPricingMigration(),migratePricing:()=>f.kurashiMigratePricingSchema(),fail(n,after=0){failTable=n;failAt=after},failCommit(){failProperty=true}};
}
function scenario(src){
 const f=fixture(src),steps={};
 const step=(key,action,payload,id)=>{const r=f.call(action,payload,id);steps[key]=r;return r.result};
 const stock={household_item_id:'i',version:1,in_stock:true};
 assert.equal(step('stock','item.update',stock,'op-stock-1234567890').ok,true);
 assert.equal(step('stockReplay','item.update',stock,'op-stock-1234567890').ok,true);
 const receipt={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:Array.from({length:10},(_,i)=>({raw_name:'商品'+i,linked_product_id:'p',quantity:1,line_total_tax_included:100}))};
 f.fail('record_items');
 assert.equal(step('partial','record.create',receipt,'op-receipt-1234567890').ok,false);
 assert.equal(step('pending','bootstrap',{}).error.code,'RECOVERY_REQUIRED');
 const recovered=step('recover','sync.recover',{});
 assert.equal(recovered.ok,true);assert.equal(recovered.data.recovered,1);
 const replay=step('receiptReplay','record.create',receipt,'op-receipt-1234567890');assert.equal(replay.ok,true);
 assert.equal(replay.data.items.length,10);
 assert.equal(f.db.records.length,2);assert.equal(f.db.record_items.length,11);
 assert.equal(f.db.change_log.length,3);assert.equal(f.db.processed_operations.length,3);
 const receipt2={...receipt,items:receipt.items.slice(0,2)};
 assert.equal(step('receiptCreate','record.create',receipt2,'op-receipt-2234567890').ok,true);
 assert.equal(step('bootstrap','bootstrap',{}).ok,true);
 return {steps,db:f.db,formats:[...f.formats].sort()};
}

const result=scenario(api);
assert.equal(result.steps.stock.count.setNumberFormat,4);
assert.equal(result.steps.receiptCreate.count.setNumberFormat,7);
assert.equal(result.steps.stock.count['property.KURASHI_SCHEMA_VERSION'],13);
assert.equal(result.steps.receiptCreate.count['read.processed_operations'],1);
assert.equal(result.steps.receiptCreate.count['read.change_log'],1);
assert.equal(result.steps.receiptCreate.count['read.record_items'],1);
// The lock-scoped cache is never reused across requests, including recovery.
for(const size of [100,1000,10000]){
 const f=fixture(api);
 for(let i=1;i<=size;i++){
  const id='old-op-'+String(i).padStart(12,'0');
  f.db.change_log.push(schema.change_log.map(k=>({change_id:id,sequence_no:i,household_id:'h',entity_type:'household_items',entity_id:'i',action:'item.update'})[k]??''));
  f.db.processed_operations.push(schema.processed_operations.map(k=>({household_id:'h',operation_id:id,request_hash:'old',result:JSON.stringify({status:'completed',action:'item.update',sequence_no:i})})[k]??''));
 }
 const first=f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'new-stock-operation-00001');
 assert.equal(first.result.ok,true);
 assert.equal(first.result.data.sequence_no,size+1);
 assert.equal(first.count['read.processed_operations'],1);
 assert.equal(first.count['read.change_log'],1);
 assert.equal(first.count['rows.processed_operations'],size);
 assert.equal(first.count['rows.change_log'],size);
 const second=f.call('item.update',{household_item_id:'i',version:2,in_stock:false},'new-stock-operation-00002');
 assert.equal(second.result.ok,true);
 assert.equal(second.result.data.sequence_no,size+2);
 assert.equal(second.count['rows.processed_operations'],size+1);
 assert.equal(second.count['rows.change_log'],size+1);
}
console.log('Write formatting and recovery performance: passed');

for(const stage of ['processed_operations','household_items','change_log','journal-complete','commit-state']){
 const f=fixture(api);
 assert.equal(f.init().status,'SYNC_CONTROL_READY');
 const id='managed-stock-operation-'+stage,payload={household_item_id:'i',version:1,in_stock:true};
 if(stage==='commit-state')f.failCommit();
 else if(stage==='journal-complete')f.fail('processed_operations',1);
 else f.fail(stage);
 assert.equal(f.call('item.update',payload,id).result.ok,false);
 const state=JSON.parse(f.props.KURASHI_SYNC_CONTROL);
 assert.equal(state.committed_sequence,0);
 assert.equal(state.pending.id,id);
 assert.equal(f.call('sync.recover',{}).result.ok,true);
 const retry=f.call('item.update',payload,id).result;
 assert.equal(retry.ok,true);
 assert.equal(retry.data.sequence_no,1);
 assert.equal(f.db.change_log.length,2);
 assert.equal(f.db.processed_operations.length,2);
 assert.equal(JSON.parse(f.props.KURASHI_SYNC_CONTROL).pending,null);
 const next=f.call('item.update',{...payload,version:2,in_stock:false},id+'-next');
 assert.equal(next.result.ok,true);
 assert.equal(next.result.data.sequence_no,2);
 assert.equal(next.count['rows.processed_operations'],1);
 assert.equal(next.count['rows.change_log'],1);
}
for(const size of [100,1000,10000]){
 const f=fixture(api);
 for(let i=1;i<=size;i++){
  const id='old-op-'+String(i).padStart(12,'0');
  f.db.change_log.push(schema.change_log.map(k=>({change_id:id,sequence_no:i,household_id:'h',entity_type:'household_items',entity_id:'i',action:'item.update'})[k]??''));
  f.db.processed_operations.push(schema.processed_operations.map(k=>({household_id:'h',operation_id:id,request_hash:'old',result:JSON.stringify({status:'completed',action:'item.update',sequence_no:i})})[k]??''));
 }
 assert.equal(f.init().sequence_no,size);
 const next=f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'managed-scale-stock-00001');
 assert.equal(next.result.ok,true);
 assert.equal(next.result.data.sequence_no,size+1);
 assert.equal(next.count['rows.processed_operations'],1);
 assert.equal(next.count['rows.change_log'],1);
 const boot=f.call('bootstrap');
 assert.equal(boot.result.ok,true);
 assert.equal(boot.result.data.sequence_no,size+1);
 assert.equal(boot.count['rows.processed_operations']??0,0);
 assert.equal(boot.count['rows.change_log'],1);
 // Unexpected append stops all normal writes instead of reusing a stale cursor.
 f.db.change_log.push(schema.change_log.map(()=>'')); 
 assert.equal(f.call('bootstrap').result.error.code,'RECOVERY_CONFLICT');
}
console.log('Managed sequence: five interruption phases and 100/1,000/10,000 histories passed');

{
 const f=fixture(api,true),init=f.init(),g=init.generation_id;
 assert.equal(init.status,'SYNC_CONTROL_READY');
 const delta=(n,generation_id=g)=>f.call('sync.delta',{generation_id,sequence_no:n}).result;
 assert.equal(delta(0).data.status,'delta');
 assert.equal(delta(0,'wrong').data.status,'reset_required');
 assert.equal(f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'delta-stock-000000001').result.ok,true);
 assert.equal(f.call('item.update',{household_item_id:'i',version:2,in_stock:false},'delta-stock-000000002').result.ok,true);
 let d=delta(0).data;
 assert.equal(d.sequence_no,2);
 assert.equal(d.changes.household_items.length,1);
 assert.equal(d.changes.household_items[0].version,3);
 assert.equal(d.changes.household_items[0].in_stock,false);
 const receipt={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:[{raw_name:'商品',linked_product_id:'p',quantity:1,line_total_tax_included:100}]};
 const created=f.call('record.create',receipt,'delta-receipt-create-01').result;
 assert.equal(created.ok,true);
 const id=created.data.record.record_id,old=created.data.items[0].record_item_id;
 d=delta(2).data;
 assert.deepEqual(d.replace_record_items,[id]);
 assert.equal(d.changes.record_items.length,1);
 assert.equal(d.changes.receipt_name_mappings.length,1);
 assert.equal(f.call('record.update',{chain_id:'c',record_date:'2026-12-05',record_id:id,version:1,items:[{...receipt.items[0],quantity:2}]},'delta-receipt-update-01').result.ok,true);
 d=delta(2).data;
 assert.deepEqual(d.replace_record_items,[id]);
 assert.equal(d.changes.record_items.length,1);
 assert.equal(d.changes.record_items[0].quantity,2);
 assert.ok(d.changes.record_items[0].record_item_id!==old);
 assert.equal(f.call('record.delete',{record_id:id,version:2},'delta-receipt-delete-01').result.ok,true);
 d=delta(2).data;
 assert.deepEqual(d.deleted.records,[id]);
 assert.deepEqual(d.replace_record_items,[id]);
 assert.equal(d.changes.record_items?.length??0,0);
 assert.equal(f.call('bootstrap').result.data.generation_id,g);
}
console.log('Delta: cursor, deduplication, receipt replacement and deletion passed');

{
 const f=fixture(api,true),g=f.init().generation_id;
 const base=f.call('bootstrap').result.data,cursor={generation_id:g,sequence_no:0};
 const other=f.call('item.create',{name:'別端末'},'other-device-create-0001').result;
 assert.equal(other.ok,true);
 const payload={household_item_id:'i',version:1,in_stock:true},id='bundled-stock-operation-01';
 const result=f.call('item.update',payload,id,cursor).result;
 assert.equal(result.ok,true);
 assert.equal(result.data.sequence_no,2);
 assert.equal(result.data.sync.from_sequence,0);
 assert.equal(result.data.sync.sequence_no,2);
 assert.equal(result.data.sync.changes.household_items.length,2);
 const later=f.call('item.update',{...payload,version:2,in_stock:false},'other-device-stock-0001').result;
 assert.equal(later.ok,true);
 const replay=f.call('item.update',payload,id,cursor).result;
 assert.equal(replay.ok,true);
 assert.equal(replay.data.entity.in_stock,true);
 assert.equal(replay.data.sync.sequence_no,3);
 assert.equal(replay.data.sync.changes.household_items.find(i=>i.household_item_id==='i').in_stock,false);
 assert.equal(f.db.change_log.length,4);
 // Execute the actual pure client merge function (without browser I/O).
 const deltaCode=client.slice(client.indexOf(' const deltaTables='),client.indexOf(' async function fullSnapshot('));
 const snapshotCode=client.slice(client.indexOf(' function invalidSnapshot('),client.indexOf(' function upgradeV46Snapshot('));
 const apply=new Function('const positiveVersion=v=>Number.isInteger(Number(v))&&Number(v)>=1;const isV2=b=>Number(b.schema_version)===2;const canonicalPurchaseDate=v=>v;'+snapshotCode+deltaCode+'return applyDelta;')();
 const merged=apply(base,replay.data.sync);
 assert.equal(merged.sequence_no,3);
 assert.equal(merged.household_items.length,2);
 assert.equal(merged.household_items.find(i=>i.household_item_id==='i').in_stock,false);
 assert.equal(base.sequence_no,0);
 const before=f.db.change_log.length;
 assert.equal(f.call('item.update',{...payload,version:3},'invalid-cursor-operation-01',{generation_id:g,sequence_no:-1}).result.error.code,'BAD_REQUEST');
 assert.equal(f.db.change_log.length,before);
}
console.log('Bundled save: concurrent updates, replay and client merge passed');

{
 const f=fixture(api,true),g=f.init().generation_id;
 const m=f.call('bootstrap',{},undefined,undefined,1).result.data;
 assert.equal(m.status,'snapshot_manifest');
 assert.equal(m.bounds.household_items,2);
 const page=f.call('sync.snapshot.page',{generation_id:g,sequence_no:0,table:'household_items',next_row:2,end_row:2}).result.data;
 assert.equal(page.done,true);assert.equal(page.next_offset,3);assert.equal(page.entries[0].household_item_id,'i');
 const base=f.call('bootstrap').result.data;
 for(let i=0;i<501;i++){
  const id='paged-test-op-'+String(i).padStart(10,'0');
  assert.equal(f.call('item.update',{household_item_id:'i',version:i+1,in_stock:i%2===0},id).result.ok,true);
 }
 assert.equal(f.call('sync.delta',{generation_id:g,sequence_no:0}).result.data.status,'range_too_large');
 const request={generation_id:g,sequence_no:0,head:null,window_from:0,offset:0};
 const first=f.call('sync.delta.page',request).result.data;
 assert.equal(first.sequence_no,501);assert.equal(first.window_to,100);assert.equal(first.entries.length,1);assert.equal(first.entries[0][2].version,502);
 assert.equal(f.call('item.update',{household_item_id:'i',version:502,in_stock:false},'paged-test-intervening-001').result.ok,true);
 assert.equal(f.call('sync.delta.page',{...request,head:501,window_from:100}).result.data.status,'restart_required');
 const snapshotCode=client.slice(client.indexOf(' function invalidSnapshot('),client.indexOf(' function upgradeV46Snapshot('));
 const deltaCode=client.slice(client.indexOf(' const deltaTables='),client.indexOf(' function installConfirmed('));
 let inject=false;
 const requestWithRecovery=async(action,payload={})=>{
  const r=f.call(action,payload,undefined,undefined,action==='bootstrap'?1:undefined).result;
  if(!r.ok)throw Error(JSON.stringify(r.error));
  if(inject&&action==='sync.snapshot.page'&&payload.table==='household_items'){
   inject=false;assert.equal(f.call('item.update',{household_item_id:'i',version:503,in_stock:true},'snapshot-intervening-0001').result.ok,true);
  }
  return r.data;
 };
 const methods=new Function('requestWithRecovery','const householdFlatPreview=true;const positiveVersion=v=>Number.isInteger(Number(v))&&Number(v)>=1;const isV2=b=>Number(b.schema_version)===2;const canonicalPurchaseDate=v=>v;'+snapshotCode+deltaCode+'return {pagedDelta,fullSnapshot};')(requestWithRecovery);
 const latest=await methods.pagedDelta(base);
 assert.equal(latest.sequence_no,502);assert.equal(latest.household_items[0].version,503);
 assert.deepEqual(await methods.fullSnapshot(),latest);
 inject=true;
 const after=await methods.fullSnapshot();
 assert.equal(after.sequence_no,503);assert.equal(after.household_items[0].in_stock,true);
 assert.deepEqual(after,f.call('bootstrap').result.data);
 const bound=new Function(api.slice(api.indexOf('function kurashiUtf8Size_('),api.indexOf('function kurashiDelta_('))+api.slice(api.indexOf('function kurashiBoundPage_('),api.indexOf('function kurashiSnapshotManifest_('))+'return kurashiBoundPage_;')();
 const big=Array.from({length:20},()=>({name:'あ'.repeat(30000)}));
 const bounded=bound({status:'test'},big,0,false);
 assert.equal(bounded.done,false);assert.ok(bounded.next_offset>0&&bounded.next_offset<big.length);
 assert.ok(new TextEncoder().encode(JSON.stringify({ok:true,data:bounded})).length<=800000);
}
console.log('Paged synchronization: fixed-head restart, full snapshot catch-up and UTF-8 response bound passed');

{
 const f=fixture(api,true),g=f.init().generation_id,delta=()=>f.call('sync.delta',{generation_id:g,sequence_no:0,cleanup_unused_products:true});
 const product=()=>{const r=f.call('product.create',{household_item_id:null,name:'整理候補'+f.db.products.length,package_quantity:null,package_unit:null},'cleanup-create-'+String(f.db.products.length).padStart(12,'0')).result;assert.equal(r.ok,true);return r.data.entity.product_id};
 const row=id=>f.db.products.find(r=>r[0]===id),col=f.db.products[0].indexOf('cleanup_after'),deleted=f.db.products[0].indexOf('deleted_at');
 const id=product();
 assert.equal(row(id)[col],'2026-12-05T00:00:00.000Z');
 assert.equal(delta().result.ok,true);assert.equal(row(id)[deleted],'');
 f.clock('2026-12-04T12:00:00.000Z');
 const alias=f.call('alias.upsert',{auto_match_product_id:id,chain_id:'c',raw_alias:'候補'},'cleanup-alias-create-01').result;
 assert.equal(alias.ok,true);assert.equal(row(id)[col],'');
 f.clock('2026-12-05T12:00:00.000Z');
 assert.equal(delta().result.ok,true);assert.equal(row(id)[deleted],'');
 assert.equal(f.call('alias.link',{auto_match_product_id:null,receipt_name_id:alias.data.entity.receipt_name_id,version:1},'cleanup-alias-unlink-01').result.ok,true);
 assert.equal(row(id)[col],'2026-12-06T12:00:00.000Z');
 f.clock('2026-12-06T11:59:59.000Z');assert.equal(delta().result.ok,true);assert.equal(row(id)[deleted],'');
 f.clock('2026-12-06T12:00:00.000Z');const removed=delta().result;assert.equal(removed.ok,true);assert.ok(row(id)[deleted]);assert.equal(row(id)[col],'');assert.ok(removed.data.deleted.products.includes(id));
 const idle=f.call('sync.delta',{generation_id:g,sequence_no:removed.data.sequence_no,cleanup_unused_products:true});
 assert.equal(idle.result.ok,true);assert.equal(idle.count['rows.record_items']??0,0);assert.equal(idle.count['rows.receipt_name_mappings']??0,0);
 const second=product(),receipt={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:[{raw_name:'',non_ocr_name:'確認商品',linked_product_id:second,quantity:1,line_total_tax_included:100}]};
 const saved=f.call('record.create',receipt,'cleanup-record-create-01').result;assert.equal(saved.ok,true);assert.equal(row(second)[col],'');
 const rec=saved.data.record;
 assert.equal(f.call('record.delete',{record_id:rec.record_id,version:1},'cleanup-record-delete-01').result.ok,true);
 assert.equal(row(second)[col],'2026-12-07T12:00:00.000Z');
 assert.equal(f.call('product.delete_unused',{product_id:second,version:1},'cleanup-old-client-0001').result.ok,true);assert.equal(row(second)[deleted],'');
 f.clock('2026-12-07T12:00:00.000Z');
 f.fail('products',1);
 assert.equal(delta().result.ok,false);
 assert.equal(f.call('sync.recover').result.ok,true);
 assert.ok(row(second)[deleted]);assert.equal(row(second)[col],'');
 assert.equal(f.call('bootstrap').result.data.products.some(p=>Object.hasOwn(p,'cleanup_after')),false);
}
console.log('Cleanup: grace, re-reference, receipt deletion, old-client guard, interrupted deletion and idle read budget passed');

{
 const helperCode=client.slice(client.indexOf(" const ENTITY_PREFIX="),client.indexOf(" // One atomic IndexedDB transaction per change."));
 const deltaCode=client.slice(client.indexOf(" const deltaTables="),client.indexOf(" async function pagedDelta("));
 const snapshotCode=client.slice(client.indexOf(" function invalidSnapshot("),client.indexOf(" function upgradeV46Snapshot("));
 const helpers=new Function('const positiveVersion=v=>Number.isInteger(Number(v))&&Number(v)>=1;const isV2=b=>Number(b.schema_version)===2;const canonicalPurchaseDate=v=>v;'+snapshotCode+deltaCode+helperCode+'return {entityDiff,entityMetadata,assembleEntities,applyDelta};')();
 const f=fixture(api,true),g=f.init().generation_id,base=f.call('bootstrap').result.data;
 const initial=helpers.entityDiff(null,base);
 assert.equal(initial.puts.length,3);assert.equal(initial.deletes.length,0);
 assert.deepEqual(helpers.assembleEntities(helpers.entityMetadata(base),initial.puts.map(x=>x.value)),base);
 const unchanged=helpers.applyDelta(base,f.call('sync.delta',{generation_id:g,sequence_no:0}).result.data);
 assert.equal(unchanged,base);
 assert.equal(f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'idb-selective-stock-0001').result.ok,true);
 const next=helpers.applyDelta(base,f.call('sync.delta',{generation_id:g,sequence_no:0}).result.data);
 const diff=helpers.entityDiff(base,next);
 assert.equal(diff.puts.length,1);assert.equal(diff.deletes.length,0);
 assert.equal(diff.puts[0].value.table,'household_items');
 const receipt={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:[{raw_name:'商品',linked_product_id:'p',quantity:1,line_total_tax_included:100}]};
 const created=f.call('record.create',receipt,'idb-selective-receipt-01').result.data;
 const withRecord=helpers.applyDelta(next,f.call('sync.delta',{generation_id:g,sequence_no:1}).result.data);
 assert.equal(f.call('record.delete',{record_id:created.record.record_id,version:1},'idb-selective-delete-01').result.ok,true);
 const withoutRecord=helpers.applyDelta(withRecord,f.call('sync.delta',{generation_id:g,sequence_no:2}).result.data);
 assert.equal(helpers.entityDiff(withRecord,withoutRecord).deletes.length,2);
 // A stock change in a 50,000-line base never writes those receipt rows.
 const big={...base,record_items:Array.from({length:50000},(_,i)=>({record_item_id:'line-'+i}))};
 const changed={...big,household_items:next.household_items,sequence_no:next.sequence_no};
 assert.equal(helpers.entityDiff(big,changed).puts.length,1);
 assert.equal(helpers.entityDiff(big,big).puts.length,0);
}
console.log('Entity storage: selective rows, no-change reuse, deletion and 50,000-line write budget passed');

{
 // 100 long receipt lines, then a full replacement. Force incompressible
 // storage in the fixture to exercise the multi-row path as well as gzip.
 for(const raw of [false,true]){
  const f=fixture(api,true,raw);f.init();
  const items=Array.from({length:100},(_,i)=>({raw_name:'商品'+i+'あ'.repeat(90),linked_product_id:'p',quantity:1,line_total_tax_included:100}));
  const payload={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items};
  const op='large-journal-create-00001';
  const result=f.call('record.create',payload,op).result;
  assert.equal(result.ok,true,JSON.stringify(result));
  const record=result.data.record;
  const change={chain_id:'c',record_id:record.record_id,version:1,record_date:'2026-12-05',items:items.map(x=>({...x,quantity:2}))};
  const id='large-journal-update-00001';
  f.fail('record_items');
  assert.equal(f.call('record.update',change,id).result.ok,false);
  assert.equal(f.call('sync.recover').result.ok,true);
  const replay=f.call('record.update',change,id).result;
  assert.equal(replay.ok,true);
  assert.equal(replay.data.items.length,100);
  assert.equal(f.call('bootstrap').result.data.record_items.length,100);
  assert.equal(f.call('bootstrap').result.data.sequence_no,2);
  assert.equal(f.db.change_log.length,3);
  if(raw)assert.ok(f.db.processed_operations.some(r=>String(r[1]).startsWith('~retired~')));
  else assert.ok(f.db.processed_operations.some(r=>String(r[3]).includes('"codec":"gzip"')));
 }
 // Failure before the fragment set is complete must not touch entities.
 const f=fixture(api,true,true);f.init();
 const payload={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:Array.from({length:100},(_,i)=>({raw_name:'商品'+i+'あ'.repeat(90),linked_product_id:'p',quantity:1,line_total_tax_included:100}))};
 f.fail('processed_operations',1);
 const id='large-journal-part-failure-01';
 assert.equal(f.call('record.create',payload,id).result.ok,false);
 assert.equal(f.db.records.length,1);
 assert.equal(f.call('sync.recover').result.ok,true);
 assert.equal(f.call('record.create',payload,id).result.ok,true);
 assert.equal(f.call('bootstrap').result.data.sequence_no,1);
 assert.equal(f.db.records.length,2);
}
console.log('Large journal: gzip, fragment fallback, incomplete preparation and replay passed');

{
 const f=fixture(api);
 assert.equal(f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'migration-stock-seed-0001').result.ok,true);
 const before=JSON.stringify(f.db),ready=f.inspect();
 assert.equal(ready.status,'SYNC_MIGRATION_READY');assert.equal(ready.sequence_no,1);assert.equal(JSON.stringify(f.db),before);
 f.fail('change_log');
 let failed=false;try{f.migrate()}catch(e){failed=true}
 assert.equal(failed,true);
 assert.equal(f.props.KURASHI_SCHEMA_VERSION,'2-sync-migrating');
 assert.equal(f.call('bootstrap').result.error.code,'SCHEMA_CUTOVER_REQUIRED');
 assert.equal(f.call('item.update',{household_item_id:'i',version:2,in_stock:false},'migration-blocked-0001').result.ok,false);
 const done=f.migrate();assert.equal(done.status,'SYNC_MIGRATION_COMPLETE');assert.equal(done.sequence_no,1);
 assert.equal(f.props.KURASHI_SCHEMA_VERSION,'2-sync');
 assert.equal(f.migrate().status,'SYNC_MIGRATION_ALREADY_COMPLETE');
 const base=f.call('bootstrap').result.data;
 assert.equal(base.sequence_no,1);assert.equal(base.household_items[0].in_stock,true);
 assert.equal(f.call('item.update',{household_item_id:'i',version:2,in_stock:false},'migration-after-0001').result.ok,true);
 assert.equal(f.call('sync.delta',{generation_id:base.generation_id,sequence_no:1}).result.data.changes.household_items[0].in_stock,false);
}
console.log('Migration: dry-run, interrupted cutover, blocked writes, resume and delta passed');

{
 const f=fixture(api,true);f.init();
 const receipt={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:[{raw_name:'商品',linked_product_id:'p',quantity:1,line_total_tax_included:100}]};
 const saved=f.call('record.create',receipt,'targeted-link-seed-0001').result;assert.equal(saved.ok,true);
 const line=saved.data.items[0];
 // Unrelated historical rows must not be materialized during a single link.
 const headers=f.db.record_items[0];
 for(let i=0;i<1000;i++)f.db.record_items.push(headers.map(k=>({record_item_id:'old-line-'+i,record_id:saved.data.record.record_id,version:1,deleted_at:'2026-01-01T00:00:00.000Z'})[k]??''));
 const linked=f.call('record.item.link',{record_item_id:line.record_item_id,linked_product_id:null,version:1},'targeted-link-update-0001');
 assert.equal(linked.result.ok,true);assert.ok((linked.count['rows.record_items']||0)<10);
 const alias=saved.data.aliases[0];
 const a=f.call('alias.link',{receipt_name_id:alias.receipt_name_id,auto_match_product_id:null,version:1},'targeted-alias-link-0001');
 assert.equal(a.result.ok,true);
 const projectCode=client.slice(client.indexOf(' let notificationProjection='),client.indexOf(' const notify='));
 const tablesCode=client.slice(client.indexOf(' const deltaTables='),client.indexOf(' function syncCursor('));
 const projection=new Function('project',tablesCode+projectCode+'return notificationSnapshot;')(doc=>({...doc.base,household_items:doc.base.household_items.map(x=>({...x,in_stock:false}))}));
 const base=f.call('bootstrap').result.data;
 const initial=projection({base,queue:[]});
 assert.equal(projection({base,queue:[]}),initial);
 const stock=projection({base,queue:[{kind:'toggle'}]});
 assert.equal(stock.record_items,initial.record_items);assert.equal(stock.products,initial.products);
 const next={...base,household_items:base.household_items.map(x=>({...x,in_stock:false}))};
 const confirmed=projection({base:next,queue:[]});
 assert.equal(confirmed.record_items,initial.record_items);assert.equal(confirmed.products,initial.products);
 assert.ok(confirmed.household_items!==initial.household_items);
}
console.log('Targeted historical link and status/stock projection reuse passed');

{
 const f=fixture(api,true),g=f.init().generation_id;
 const first=f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'bundle-single-lock-seed-01',{generation_id:g,sequence_no:0});
 assert.equal(first.result.ok,true);
 assert.equal(first.count.tryLock,1);assert.equal(first.count.releaseLock,1);
 assert.equal(first.count.openById,2); // pre-lock identity + one locked workbook
 assert.equal(first.result.data.sync.changes.household_items[0].in_stock,true);
 assert.equal(first.count['rows.household_items'],1);
 assert.equal(first.count['rows.change_log']??0,0);
 const old=f.call('item.update',{household_item_id:'i',version:2,in_stock:false},'bundle-single-lock-other-01',{generation_id:g,sequence_no:0});
 assert.equal(old.result.ok,true);assert.equal(old.count.tryLock,1);
 assert.equal(old.result.data.sync.sequence_no,2);
 assert.equal(old.result.data.sync.changes.household_items[0].in_stock,false);
 const replay=f.call('item.update',{household_item_id:'i',version:1,in_stock:true},'bundle-single-lock-seed-01',{generation_id:g,sequence_no:0});
 assert.equal(replay.result.ok,true);assert.equal(replay.result.data.entity.in_stock,true);
 assert.equal(replay.result.data.sync.changes.household_items[0].in_stock,false);
 assert.equal(replay.count.tryLock,1);
 // A failed write must release the real lock and retain the recovery journal.
 f.fail('household_items');
 const broken=f.call('item.update',{household_item_id:'i',version:3,in_stock:true},'bundle-single-lock-fail-01',{generation_id:g,sequence_no:2});
 assert.equal(broken.result.ok,false);assert.equal(broken.count.releaseLock,1);
 assert.equal(f.call('sync.recover').result.ok,true);
 assert.equal(f.call('bootstrap').result.data.household_items[0].in_stock,true);
}
console.log('Bundled lock, committed cache, stale replay and interruption passed');

// Append-only owner migration with generation invalidation; no history rewrites.
{
 const f=fixture(api,true);f.init();
 const prior=f.call('bootstrap').result.data,logs=JSON.stringify(f.db.change_log),journals=JSON.stringify(f.db.processed_operations);
 const result=f.migrateOwner();assert.equal(result.status,'OWNER_MIGRATION_COMPLETE');
 assert.equal(f.props.KURASHI_SCHEMA_VERSION,'2-sync-owner');assert.equal(f.db.household_items[0].at(-1),'owner');
 assert.equal(JSON.stringify(f.db.change_log),logs);assert.equal(JSON.stringify(f.db.processed_operations),journals);
 assert.equal(f.call('sync.delta',{generation_id:prior.generation_id,sequence_no:prior.sequence_no}).result.data.status,'reset_required');
 assert.equal(f.call('bootstrap').result.data.owner_enabled,true);
 assert.equal(f.migrateOwner().status,'OWNER_MIGRATION_ALREADY_COMPLETE');
 const a=f.call('item.create',{name:'袋',owner:'kazumasa'},'owner-create-kazumasa-001').result;assert.equal(a.ok,true);assert.equal(a.data.entity.owner,'kazumasa');
 const b=f.call('item.create',{name:'袋',owner:'miyuu'},'owner-create-miyuu-00001').result;assert.equal(b.ok,true);
 assert.equal(f.call('item.create',{name:'袋',owner:'shared'},'owner-duplicate-shared-01').result.error.code,'DUPLICATE');
 assert.equal(f.call('item.create',{name:'袋',owner:'kazumasa'},'owner-duplicate-kazumasa-01').result.error.code,'DUPLICATE');
 assert.equal(f.call('item.update',{household_item_id:a.data.entity.household_item_id,version:1,name:'袋',owner:'miyuu'},'owner-edit-duplicate-001').result.error.code,'DUPLICATE');
 const edit=f.call('item.update',{household_item_id:a.data.entity.household_item_id,version:1,name:'別の袋',owner:'miyuu'},'owner-edit-miyuu-00001').result;assert.equal(edit.ok,true);assert.equal(edit.data.entity.owner,'miyuu');
 const replay=f.call('item.create',{name:'袋',owner:'kazumasa'},'owner-create-kazumasa-001').result;assert.equal(replay.ok,true);assert.equal(replay.data.entity.household_item_id,a.data.entity.household_item_id);
 console.log('Owner migration, identity, versioned edit, duplicate checks and replay: OK');
}

 // One journaled bulk command creates a new master once, links every line,
 // rejects a stale candidate before writing, and recovers interrupted writes.
 {
  const f=fixture(api,true),g=f.init().generation_id;
  const item=(name,kind)=>({raw_name:name,linked_product_id:null,quantity:1,line_total_tax_included:100,product_name_candidate:name,candidate_match_type:kind});
  const saved=f.call('record.create',{chain_id:'c',record_type:'receipt',record_date:'2026-12-04',items:[item('新しい商品','new'),item('新しい商品','new'),item('商品','existing')]},'bulk-seed-receipt-00001').result;
  assert.equal(saved.ok,true,JSON.stringify(saved));
  const payload={record_id:saved.data.record.record_id,products:[{key:'local-bulk-new',name:'新しい商品',package_quantity:null,package_unit:null}],items:saved.data.items.map((x,i)=>({record_item_id:x.record_item_id,version:Number(x.version),product_ref:i===2?'p':'local-bulk-new',candidate_name:x.product_name_candidate,candidate_kind:x.candidate_match_type,candidate_quantity:String(x.package_quantity_candidate??''),candidate_unit:String(x.package_unit_candidate??'')}))};
  const stale={...payload,items:payload.items.map((x,i)=>i?x:{...x,version:x.version+1})};
  assert.equal(f.call('record.products.bulk',stale,'bulk-stale-command-00001').result.ok,false);
  assert.equal(f.db.products.length,2);
  f.fail('record_items');
  assert.equal(f.call('record.products.bulk',payload,'bulk-save-command-000001').result.ok,false);
  assert.equal(f.call('sync.recover').result.ok,true);
  const done=f.call('record.products.bulk',payload,'bulk-save-command-000001').result;
  assert.equal(done.ok,true,JSON.stringify(done));
  assert.equal(done.data.sequence_no,2);
  assert.equal(done.data.new_products.length,1);
  assert.equal(done.data.items[0].linked_product_id,done.data.items[1].linked_product_id);
  assert.equal(done.data.items[2].linked_product_id,'p');
  const d=f.call('sync.delta',{generation_id:g,sequence_no:1}).result.data;
  assert.equal(d.changes.products.length,1);assert.equal(d.changes.record_items.length,3);
  assert.equal(f.call('record.products.bulk',payload,'bulk-save-command-000001').result.ok,true);
  assert.equal(f.db.products.length,3);
 }

 // Small snapshots complete in one response, including an owner generation
 // reset; large row counts and large UTF-8 responses preserve paged sync.
 {
  const f=fixture(api,true);f.init();f.migrateOwner();
  const normal=f.call('bootstrap').result.data;
  const compact=f.call('bootstrap',{},undefined,undefined,1,true);
  assert.equal(compact.result.ok,true);assert.deepEqual(compact.result.data,normal);
  assert.equal(compact.result.data.owner_enabled,true);assert.equal(compact.count.tryLock,1);
  const before=JSON.stringify(f.db);assert.equal(f.call('bootstrap',{},undefined,undefined,1,true).result.ok,true);assert.equal(JSON.stringify(f.db),before);
  const original=f.db.products[1].slice();
  const name=f.db.products[0].indexOf('name');
  f.db.products[1][name]='あ'.repeat(300000);
  const oversized=f.call('bootstrap',{},undefined,undefined,1,true).result;
  assert.equal(oversized.ok,true);assert.equal(oversized.data.status,'snapshot_manifest');
  f.db.products[1]=original;
  for(let i=0;i<1001;i++)f.db.products.push(original.slice());
  const large=f.call('bootstrap',{},undefined,undefined,1,true);
  assert.equal(large.result.ok,true);assert.equal(large.result.data.status,'snapshot_manifest');
  assert.equal(large.count['rows.products']??0,0);
  console.log('Compact owner snapshot, bounded fallback and unchanged rows: OK');
 }

 // Shared row transition writer, stock batch, recovery, version conflict and
 // one sequence/one delta. Noncontiguous rows allow a partial write injection.
 {
  const f=fixture(api,true);f.init();f.migrateOwner();
  const middle=f.call('item.create',{name:'中間',owner:'miyuu'},'stock-bulk-seed-middle-001').result.data.entity;
  const last=f.call('item.create',{name:'末尾',owner:'kazumasa'},'stock-bulk-seed-last-00001').result.data.entity;
  const initial=f.call('bootstrap').result.data,g=initial.generation_id;
  assert.equal(initial.stock_bulk_enabled,true);
  const p={items:[{household_item_id:'i',in_stock:true,version:1},{household_item_id:last.household_item_id,in_stock:true,version:1}]};
  const journalCount=f.db.processed_operations.length,logCount=f.db.change_log.length;
  assert.equal(f.call('item.stock.bulk',{items:[p.items[0],{...p.items[1],version:2}]},'stock-bulk-conflict-00001').result.error.code,'VERSION_CONFLICT');
  assert.equal(f.db.processed_operations.length,journalCount);assert.equal(f.db.change_log.length,logCount);
  assert.equal(f.call('item.stock.bulk',{items:[p.items[0],p.items[0]]},'stock-bulk-duplicate-0001').result.error.code,'BAD_REQUEST');
  const id='stock-bulk-interrupt-00001';
  f.fail('household_items',1);
  assert.equal(f.call('item.stock.bulk',p,id,{generation_id:g,sequence_no:initial.sequence_no}).result.ok,false);
  assert.equal(f.call('bootstrap').result.error.code,'RECOVERY_REQUIRED');
  assert.equal(f.call('sync.recover').result.ok,true);
  const replay=f.call('item.stock.bulk',p,id,{generation_id:g,sequence_no:initial.sequence_no}).result;
  assert.equal(replay.ok,true,JSON.stringify(replay));
  assert.equal(replay.data.sequence_no,initial.sequence_no+1);
  assert.equal(replay.data.entities.length,2);
  assert.equal(replay.data.sync.changes.household_items.length,2);
  assert.equal(f.db.change_log.length,logCount+1);
  const now=f.call('bootstrap').result.data.household_items;
  assert.equal(now.find(i=>i.household_item_id==='i').in_stock,true);
  assert.equal(now.find(i=>i.household_item_id===last.household_item_id).owner,'kazumasa');
  assert.equal(now.find(i=>i.household_item_id===middle.household_item_id).in_stock,false);
  assert.equal(f.call('item.stock.bulk',{items:[{...p.items[0],in_stock:false},p.items[1]]},id).result.error.code,'OPERATION_REUSED');
  console.log('Stock batch: single sequence, selective delta, partial recovery, replay and conflicts OK');
 }
 {
  const code=client.slice(client.indexOf(' function compactStockQueue('),client.indexOf(' function resolveOperation('));
  const compact=new Function('const syncCursor=b=>b.generation_id;const operationId=()=>"batch-new-id";'+code+'return compactStockQueue;')();
  const stock=(targetId,stock=true)=>({id:'id-'+targetId,kind:'toggle',targetId,stock,retries:0});
  const base={generation_id:'g',stock_bulk_enabled:true,household_items:['a','b','c'].map(household_item_id=>({household_item_id}))};
  const doc={base,queue:[stock('a'),stock('b'),{kind:'edit',targetId:'c'},stock('c')]};
  compact(doc);assert.equal(doc.queue.length,3);assert.deepEqual(doc.queue[0].entries,[{targetId:'a',stock:true},{targetId:'b',stock:true}]);
  const sent={...stock('a'),request:{operationId:'sent'}},immutable={base,queue:[sent,stock('b')]};
  compact(immutable);assert.equal(immutable.queue[0],sent);assert.equal(immutable.queue.length,2);
  const legacy={base:{...base,stock_bulk_enabled:false},queue:[stock('a'),stock('b')]};compact(legacy);assert.equal(legacy.queue.length,2);
  const temporary={base,queue:[stock('a'),stock('local-1'),stock('b')]};compact(temporary);assert.equal(temporary.queue.length,3);
  console.log('Stock queue compaction: immutable head, order barrier and compatibility OK');
 }

 // Positive reference evidence from committed rows is reusable. Removed or
 // absent references must still be searched by the normal cleanup logic.
 {
  const f=fixture(api,true);f.init();
  const p=f.call('product.create',{name:'未設定商品',household_item_id:null,package_quantity:null,package_unit:null},'cleanup-ref-new-product-01').result.data.entity;
  const before=f.db.products.find(r=>r[0]===p.product_id);
  const col=f.db.products[0].indexOf('cleanup_after');assert.ok(before[col]);
  const record=f.call('record.create',{chain_id:'c',record_date:'2026-12-04',record_type:'receipt',items:[{raw_name:'',linked_product_id:p.product_id,quantity:1,line_total_tax_included:100}]},'cleanup-ref-record-000001');
  assert.equal(record.result.ok,true,JSON.stringify(record.result));assert.equal(f.db.products.find(r=>r[0]===p.product_id)[col],'');
  assert.equal(record.count['rows.receipt_name_mappings']??0,0);
  const del=f.call('record.delete',{record_id:record.result.data.record.record_id,version:1},'cleanup-ref-delete-000001');
  assert.equal(del.result.ok,true);assert.ok(f.db.products.find(r=>r[0]===p.product_id)[col]);
  console.log('Cleanup: confirmed reference reuse and deletion recheck OK');
 }

 // Compound manual receipt: new chain, two new products and receipt rows
 // commit once. Recover partial writes before accepting another command.
 {
  const f=fixture(api,true);f.init();
  const cursor=f.call('bootstrap').result.data;
  assert.equal(cursor.compound_enabled,true);
  const p=(key,name)=>({key,name,household_item_id:null,package_quantity:null,package_unit:null});
  const payload={chain_id:'local-shop',new_chain:{key:'local-shop',name:'新店舗'},new_products:[p('local-a','新商品A'),p('local-b','新商品B')],record_type:'receipt',record_date:'2026-12-04',items:['local-a','local-b','local-a'].map(linked_product_id=>({raw_name:'',linked_product_id,quantity:1,line_total_tax_included:100}))};
  const id='compound-manual-receipt-001',c={generation_id:cursor.generation_id,sequence_no:cursor.sequence_no};
  const invalid={...payload,items:[...payload.items,{...payload.items[0],quantity:0}]};
  assert.equal(f.call('record.create.compound',invalid,'compound-invalid-record-001').result.ok,false);
  assert.equal(f.db.products.length,2);assert.equal(f.db.retail_chains.length,2);
  f.fail('record_items');
  assert.equal(f.call('record.create.compound',payload,id,c).result.ok,false);
  assert.equal(f.call('bootstrap').result.error.code,'RECOVERY_REQUIRED');
  assert.equal(f.call('sync.recover').result.ok,true);
  const done=f.call('record.create.compound',payload,id,c).result;
  assert.equal(done.ok,true,JSON.stringify(done));
  assert.equal(done.data.sequence_no,c.sequence_no+1);
  assert.equal(done.data.new_products.length,2);assert.equal(done.data.items.length,3);
  assert.equal(done.data.items[0].linked_product_id,done.data.items[2].linked_product_id);
  assert.equal(done.data.record.chain_id,done.data.new_chain.entity.chain_id);
  assert.equal(done.data.sync.changes.products.length,2);assert.equal(done.data.sync.changes.retail_chains.length,1);
  assert.equal(f.db.products.length,4);assert.equal(f.db.records.length,2);
  assert.equal(f.call('record.create.compound',payload,id).result.ok,true);
  assert.equal(f.db.records.length,2);
  console.log('Compound manual record: atomic journal, validation, new store/product IDs, recovery and delta OK');
 }
 {
  const f=fixture(api,true);f.init();
  const receipt=f.call('record.create',{chain_id:'c',record_date:'2026-12-04',record_type:'receipt',items:[1,2].map(()=>({raw_name:'未登録の読み取り名',linked_product_id:null,quantity:1,line_total_tax_included:100}))},'compound-register-seed-0001').result.data;
  const cursor=f.call('bootstrap').result.data,c={generation_id:cursor.generation_id,sequence_no:cursor.sequence_no};
  const payload={record_id:receipt.record.record_id,source_item_id:receipt.items[0].record_item_id,product:{key:'local-single',name:'登録する商品',household_item_id:null,package_quantity:null,package_unit:null},items:receipt.items.map(x=>({record_item_id:x.record_item_id,version:x.version})),alias:{receipt_name_id:receipt.aliases[0].receipt_name_id,version:receipt.aliases[0].version}};
  const invalid={...payload,items:payload.items.slice(0,1)};
  assert.equal(f.call('record.product.register',invalid,'compound-register-stale-001').result.error.code,'VERSION_CONFLICT');
  assert.equal(f.db.products.length,2);
  const id='compound-register-product-001';
  f.fail('receipt_name_mappings');
  assert.equal(f.call('record.product.register',payload,id,c).result.ok,false);
  assert.equal(f.call('sync.recover').result.ok,true);
  const done=f.call('record.product.register',payload,id,c).result;
  assert.equal(done.ok,true,JSON.stringify(done));assert.equal(done.data.sequence_no,c.sequence_no+1);
  const productId=done.data.new_products[0].entity.product_id;
  assert.ok(done.data.items.every(x=>x.linked_product_id===productId));
  assert.equal(done.data.aliases[0].auto_match_product_id,productId);
  assert.equal(done.data.sync.changes.record_items.length,2);assert.equal(done.data.sync.changes.receipt_name_mappings.length,1);
  assert.equal(f.call('record.product.register',payload,id).result.ok,true);
  assert.equal(f.db.products.length,3);
  console.log('Compound receipt product: sibling rows, alias learning, partial recovery and replay OK');
 }

 // The actual managed GAS implementation plus a real fake-IndexedDB client,
 // not a mocked compound response. Simulate lost responses after commits.
 {
  const {JSDOM}=await import('jsdom');
  const {IDBFactory,IDBKeyRange}=await import('fake-indexeddb');
  const f=fixture(api,true);f.init();
  const seed=f.call('record.create',{chain_id:'c',record_date:'2026-12-04',record_type:'receipt',items:[1,2].map(()=>({raw_name:'読み取り名',linked_product_id:null,quantity:1,line_total_tax_included:100}))},'compound-client-receipt-seed').result.data;
  const db=new IDBFactory(),sent=[];
  let loseAction='record.create.compound';
  const input=readFileSync(new URL('../input-validation.js',import.meta.url),'utf8'),packages=readFileSync(new URL('../product-package.js',import.meta.url),'utf8');
  const open=()=>{
   const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'https://example.invalid/',runScripts:'outside-only',pretendToBeVisual:true});
   const w=dom.window;
   Object.defineProperty(w,'indexedDB',{configurable:true,value:db});Object.defineProperty(w,'IDBKeyRange',{configurable:true,value:IDBKeyRange});
   w.fetch=async(_url,options)=>{
    const req=JSON.parse(options.body);sent.push(req);
    const result=f.call(req.action,req.payload,req.operation_id,req.sync_cursor,req.snapshot_protocol,req.compact_snapshot).result;
    if(result.ok&&req.action===loseAction){loseAction=null;throw Error('SIMULATED_RESPONSE_LOST_AFTER_COMMIT')}
    return {ok:true,text:async()=>JSON.stringify(result)};
   };
   w.eval(input);w.eval(packages);w.eval(client);
   w.document.dispatchEvent(new w.Event('DOMContentLoaded',{bubbles:true}));return dom;
  };
  const wait=async(predicate,label)=>{
   const end=Date.now()+10000;
   while(!predicate()){if(Date.now()>end)throw Error(label+' '+JSON.stringify({state:live.state(),actions:sent.map(r=>r.action)}));await new Promise(r=>setTimeout(r,10))}
  };
  let phone=open(),live=phone.window.KurashiLive;
  await wait(()=>live.state().loaded&&!live.state().busy,'compound client bootstrap');
  const sequence=f.call('bootstrap').result.data.sequence_no;
  const newRecord=await live.saveRecord({chain_id:'__new__',chain_name:'追加店舗',record_type:'receipt',record_date:'2026-12-04',manual_products:true,items:['新規手入力A','新規手入力B','新規手入力A'].map(product_name=>({product_name,quantity:1,line_total_tax_included:100}))});
  assert.ok(newRecord?.record_id.startsWith('local-'));
  await wait(()=>loseAction===null&&!live.state().busy,'compound record commit with lost response');
  assert.equal(live.state().queued,1);assert.equal(live.state().blocked,false);
  // Simulate the previous release's erroneous self-reference hold. Startup
  // must clear only that hold and replay the exact persisted request.
  await new Promise((resolve,reject)=>{
   const req=db.open('kurashi-stock-operations-v1',1);
   req.onerror=()=>reject(req.error);req.onsuccess=()=>{
    const conn=req.result,tx=conn.transaction('workspace','readwrite'),store=tx.objectStore('workspace'),read=store.get('primary');
    read.onsuccess=()=>{
     const ws=read.result,head=ws.queue[0];
     ws.blocked={id:head.id,reason:'PRODUCT_REFERENCE',productId:head.newProducts[0].clientId,message:'old self-reference hold'};
     store.put(ws,'primary');
    };
    tx.oncomplete=()=>{conn.close();resolve()};tx.onerror=()=>reject(tx.error);
   };
  });
  const localRecordId=newRecord.record_id;
  phone.window.close();phone=open();live=phone.window.KurashiLive;
  await wait(()=>live.state().loaded&&!live.state().busy&&live.state().queued===0,'compound record replay');
  const records=sent.filter(x=>x.action==='record.create.compound');
  assert.equal(records.length,2);assert.equal(records[0].operation_id,records[1].operation_id);assert.deepEqual(records[0].payload,records[1].payload);
  let snapshot=f.call('bootstrap').result.data;
  assert.equal(snapshot.sequence_no,sequence+1);
  const created=snapshot.records.find(x=>x.record_id===live.resolveRecordId(localRecordId));
  assert.ok(created);assert.equal(snapshot.record_items.filter(x=>x.record_id===created.record_id).length,3);
  assert.equal(snapshot.products.filter(x=>x.name.startsWith('新規手入力')).length,2);
  assert.equal(snapshot.retail_chains.filter(x=>x.canonical_name==='追加店舗').length,1);
  loseAction='record.product.register';
  const product=await live.registerReceiptItemProduct(seed.items[0].record_item_id,'明細から登録する商品');
  assert.ok(product.product_id.startsWith('local-'));
  await wait(()=>loseAction===null&&!live.state().busy,'compound product commit with lost response');
  assert.equal(live.state().queued,1);assert.equal(live.state().blocked,false);
  phone.window.close();phone=open();live=phone.window.KurashiLive;
  await wait(()=>live.state().loaded&&!live.state().busy&&live.state().queued===0,'compound product replay');
  const writes=sent.filter(x=>x.action==='record.product.register');
  assert.equal(writes.length,2);assert.equal(writes[0].operation_id,writes[1].operation_id);assert.deepEqual(writes[0].payload,writes[1].payload);
  snapshot=f.call('bootstrap').result.data;
  assert.equal(snapshot.sequence_no,sequence+2);
  const productId=live.confirmedProductId(product.product_id);
  assert.ok(snapshot.products.some(x=>x.product_id===productId&&x.name==='明細から登録する商品'));
  assert.ok(snapshot.record_items.filter(x=>x.record_id===seed.record.record_id).every(x=>x.linked_product_id===productId));
  assert.equal(snapshot.receipt_name_mappings.find(x=>x.receipt_name_id===seed.aliases[0].receipt_name_id).auto_match_product_id,productId);
  phone.window.close();
  console.log('Compound managed client: actual GAS, optimistic IDs, durable replay and mapping OK');
 }


// Pricing migration and journaled storage: synthetic data only.
{
 const f=fixture(api,true);f.init();f.migrateOwner();
 const old={chain_id:'c',record_type:'receipt',record_date:'2026-12-04',
  items:[{raw_name:'旧商品',linked_product_id:'p',quantity:1,line_total_tax_included:50}]};
 const oldId='pricing-legacy-create-0001';
 assert.equal(f.call('record.create',old,oldId).result.ok,true);
 const line={version:1,lineKey:'a',quantity:1,taxBasis:'excluded',taxCategory:'taxable',taxRate:10,
  printedAmount:100,printedAmountRole:'gross',printedUnitPrice:null,grossAmount:100,individualDiscount:0,excluded:false};
 const bag={...line,lineKey:'bag',printedAmount:5,grossAmount:5,excluded:true};
 const pricing={version:1,taxBasis:'excluded',printedTotal:105,printedCount:2,
  printedSubtotals:[],printedTaxes:[{taxBasis:'excluded',taxRate:10,amount:10}],
  groupDiscounts:[{key:'discount',amount:10,taxBasis:'excluded',lineKeys:['a'],taxAmounts:null}],
  lineKeys:['a','bag'],excludedLines:[{reason:'checkout-bag',linePricing:bag}]};
 const payload={...old,receipt_pricing:pricing,items:[{...old.items[0],raw_name:'価格商品',
  line_total_tax_included:99,line_total_before_discount_tax_included:110,line_pricing:line}]};
 assert.equal(f.call('record.create',payload,'pricing-before-migration-01').result.error.code,'SCHEMA_CLIENT_UPDATE_REQUIRED');
 const prior=f.call('bootstrap').result.data,logs=JSON.stringify(f.db.change_log),journals=JSON.stringify(f.db.processed_operations),oldRows=JSON.stringify(f.db.records.slice(1)),oldItems=JSON.stringify(f.db.record_items.slice(1));
 const propsBefore=JSON.stringify(f.props),sheetsBefore=JSON.stringify(f.db);
 assert.equal(f.inspectPricing().status,'PRICING_MIGRATION_READY');
 assert.equal(JSON.stringify(f.props),propsBefore);
 assert.equal(JSON.stringify(f.db),sheetsBefore);
 f.fail('record_items');
 assert.throws(()=>f.migratePricing(),/INJECTED_WRITE_FAILURE/);
 assert.equal(f.props.KURASHI_SCHEMA_VERSION,'2-sync-owner-pricing-migrating');
 assert.equal(f.call('bootstrap').result.error.code,'SCHEMA_CUTOVER_REQUIRED');
 assert.equal(f.inspectPricing().status,'PRICING_MIGRATION_READY');
 assert.equal(f.migratePricing().status,'PRICING_MIGRATION_COMPLETE');
 assert.equal(f.props.KURASHI_SCHEMA_VERSION,'2-sync-owner-pricing');
 assert.equal(Object.values(f.db).reduce((s,rows)=>s+rows[0].length,0),82);
 assert.equal(JSON.stringify(f.db.records.slice(1)),oldRows);
 assert.equal(JSON.stringify(f.db.record_items.slice(1)),oldItems);
 assert.equal(JSON.stringify(f.db.change_log),logs);
 assert.equal(JSON.stringify(f.db.processed_operations),journals);
 assert.equal(f.call('sync.delta',{generation_id:prior.generation_id,sequence_no:prior.sequence_no}).result.data.status,'reset_required');
 const boot=f.call('bootstrap').result.data;
 assert.equal(boot.receipt_pricing_enabled,true);
 assert.equal(boot.owner_enabled,true);
 assert.equal(f.migratePricing().status,'PRICING_MIGRATION_ALREADY_COMPLETE');
 assert.equal(f.call('record.create',old,oldId).result.ok,true);
 const tamper={...payload,items:[{...payload.items[0],line_total_tax_included:98}]};
 assert.equal(f.call('record.create',tamper,'pricing-tamper-operation-01').result.error.code,'BAD_REQUEST');
 const id='pricing-create-recovery-001';
 f.fail('record_items');
 assert.equal(f.call('record.create',payload,id).result.ok,false);
 assert.equal(f.call('sync.recover',{}).result.ok,true);
 const saved=f.call('record.create',payload,id).result;
 assert.equal(saved.ok,true,JSON.stringify(saved));
 const record=saved.data.record,item=saved.data.items[0];
 assert.equal(JSON.parse(record.receipt_pricing).registeredTotal,99);
 assert.equal(JSON.parse(record.receipt_pricing).excludedTotal,6);
 assert.equal(JSON.parse(item.line_pricing).calculated.displayAmount,100);
 assert.equal(item.line_total_before_discount_tax_included,110);
 assert.equal(item.line_total_tax_included,99);
 const delta=f.call('sync.delta',{generation_id:boot.generation_id,sequence_no:boot.sequence_no}).result.data;
 assert.equal(delta.changes.records.find(r=>r.record_id===record.record_id).receipt_pricing,record.receipt_pricing);
 assert.equal(delta.changes.record_items.find(r=>r.record_item_id===item.record_item_id).line_pricing,item.line_pricing);
 const linked=f.call('record.item.link',{record_item_id:item.record_item_id,linked_product_id:null,version:item.version},'pricing-link-preserve-001').result;
 assert.equal(linked.ok,true,JSON.stringify(linked));
 assert.equal(linked.data.entity.line_pricing,item.line_pricing);
 const update={chain_id:'c',record_id:record.record_id,record_date:'2026-12-05',version:record.version,items:old.items};
 const beforeBad=JSON.stringify(f.db);
 assert.equal(f.call('record.update',update,'pricing-old-update-0001').result.error.code,'RECEIPT_PRICING_UPDATE_REQUIRED');
 assert.equal(JSON.stringify(f.db),beforeBad);
 const updated=f.call('record.update',{...update,receipt_pricing:pricing,items:payload.items},'pricing-update-00000001').result;
 assert.equal(updated.ok,true,JSON.stringify(updated));
 assert.equal(updated.data.record.receipt_pricing,record.receipt_pricing);
 assert.equal(updated.data.items[0].line_pricing,item.line_pricing);
 const newKey='local-pricing-chain';
 const compound=f.call('record.create.compound',{...payload,chain_id:newKey,new_chain:{key:newKey,name:'試験店舗'},new_products:[]},'pricing-compound-create-001').result;
 assert.equal(compound.ok,true,JSON.stringify(compound));
 assert.equal(compound.data.record.receipt_pricing,record.receipt_pricing);
 assert.equal(compound.data.items[0].line_pricing,item.line_pricing);
 assert.equal(f.call('record.delete',{record_id:record.record_id,version:updated.data.record.version},'pricing-delete-00000001').result.ok,true);
 console.log('Pricing append-only migration, compatibility, create/update/compound, recovery and delta: OK');
}
