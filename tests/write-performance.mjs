import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const setup=readFileSync(new URL('../gas/Setup.gs',import.meta.url),'utf8');
const api=readFileSync(new URL('../gas/Api.gs',import.meta.url),'utf8');

const schema=new Function(setup+';return KURASHI_NEW_SCHEMA')();
const dates=new Set(['created_at','updated_at','deleted_at','occurred_at','processed_at']);
const isDate=(n,k)=>dates.has(k)||n==='records'&&k==='record_date';
function fixture(src){
 const db=Object.fromEntries(Object.entries(schema).map(([n,h])=>[n,[h.slice()]]));
 const add=(n,o)=>db[n].push(schema[n].map(k=>o[k]??''));
 add('households',{household_id:'h',version:1});
 add('retail_chains',{chain_id:'c',household_id:'h',canonical_name:'店',version:1});
 add('household_items',{household_item_id:'i',household_id:'h',name:'袋',version:1,in_stock:false});
 add('products',{product_id:'p',household_id:'h',name:'商品',version:1,household_item_id:'i'});
 const formats=new Set(),count={};let locked=false,uuid=0,failTable=null;
 const bump=k=>{count[k]=(count[k]||0)+1};
 const sheet=n=>({
   getLastRow(){bump('getLastRow');return db[n].length},
   getLastColumn(){bump('getLastColumn');return Math.max(...db[n].map(r=>r.length))},
   getMaxColumns(){bump('getMaxColumns');return 26},
   getRange(row,col,height,width){bump('getRange');return {
     getValues(){bump('getValues');if(row>1){bump('read.'+n);count['rows.'+n]=(count['rows.'+n]||0)+height;}return Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>db[n][row+i-1]?.[col+j-1]??''))},
     setNumberFormat(fmt){bump('setNumberFormat');assert.equal(locked,true);assert.equal(fmt,'@');assert.ok(row>1);for(let i=0;i<height;i++)for(let j=0;j<width;j++){
       assert.equal(isDate(n,schema[n][col+j-1]),true);formats.add(n+':'+(row+i)+':'+(col+j));
     }},
     setValues(matrix){bump('setValues');assert.equal(locked,true);if(failTable===n){failTable=null;throw Error('INJECTED_WRITE_FAILURE')}
       matrix.forEach((values,i)=>{const r=row+i;const dest=db[n][r-1]||Array(schema[n].length).fill('');
       values.forEach((v,j)=>{const c=col+j;if(isDate(n,schema[n][c-1]))assert.ok(formats.has(n+':'+r+':'+c));dest[c-1]=v});db[n][r-1]=dest});
     }
   }}
 });
 const properties={getScriptProperties(){return {getProperty(k){bump('property.'+k);return k==='KURASHI_SCHEMA_VERSION'?'2':k==='KURASHI_HOUSEHOLD_FLAT_READY'?'yes':'id'}}}};
 const spreadsheet={openById(){bump('openById');return {getSheetByName(n){bump('getSheetByName');return db[n]?sheet(n):null},getSpreadsheetTimeZone(){return 'Asia/Tokyo'}}}};
 const locks={getScriptLock(){return {tryLock(){if(locked)return false;locked=true;return true},releaseLock(){locked=false}}}};
 const content={MimeType:{JSON:'json'},createTextOutput(x){return {setMimeType(){return JSON.parse(x)}}}};
 const utilities={getUuid(){return String(++uuid).padStart(8,'0')},DigestAlgorithm:{SHA_256:1},computeDigest(_,t){return Array.from(t).map(c=>c.charCodeAt(0)&255)},formatDate(d){return d.toISOString().slice(0,10)}};
 class Clock extends Date{constructor(...args){super(...(args.length?args:['2026-12-04T00:00:00.000Z']))}}
 const f=new Function('PropertiesService','SpreadsheetApp','LockService','ContentService','Utilities','Date',setup+'\n'+src+'\nreturn doPost')(properties,spreadsheet,locks,content,utilities,Clock);
 const call=(action,payload={},operation_id)=>{for(const k of Object.keys(count))delete count[k];const result=f({postData:{contents:JSON.stringify({action,payload,operation_id,client_schema_version:2,schema_version:2})}});assert.equal(locked,false);return {result,count:{...count}}};
 return {call,db,formats,fail(n){failTable=n}};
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
assert.equal(result.steps.stock.count['property.KURASHI_SCHEMA_VERSION'],12);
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
