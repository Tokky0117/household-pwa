import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const setup=readFileSync(new URL('../gas/Setup.gs',import.meta.url),'utf8');
const api=readFileSync(new URL('../gas/Api.gs',import.meta.url),'utf8');

const schema=new Function(setup+';return KURASHI_NEW_SCHEMA')();
const values={
  households:[{household_id:'h'}],
  retail_chains:[{chain_id:'c',household_id:'h'},{chain_id:'other',household_id:'other'}],
  household_items:[{household_item_id:'i',household_id:'h'}],
  products:[{product_id:'p',household_id:'h'},{product_id:'q',household_id:'h',deleted_at:'x'},{product_id:'z',household_id:'other'}],
  receipt_name_mappings:[{receipt_name_id:'a',chain_id:'c',auto_match_product_id:'p'},{receipt_name_id:'b',chain_id:'c',auto_match_product_id:'q'},{receipt_name_id:'c',chain_id:'other',auto_match_product_id:'p'},{receipt_name_id:'d',chain_id:'c'}],
  records:[{record_id:'r',household_id:'h'},{record_id:'r2',household_id:'h',deleted_at:'x'}],
  record_items:[{record_item_id:'l',record_id:'r'},{record_item_id:'m',record_id:'r2'},{record_item_id:'n',record_id:'r',deleted_at:'x'}],
  change_log:[{household_id:'h',sequence_no:1},{household_id:'h',sequence_no:2},{household_id:'other',sequence_no:99}],
  processed_operations:[{household_id:'h',result:'{"status":"completed"}'}]
};
function run(src,kind='normal'){
 const count={};const bump=n=>{count[n]=(count[n]||0)+1};
 let locked=false,released=false;
 const book={getSheetByName(n){bump('getSheetByName');if(!schema[n])return null;
   const h=schema[n],rows=values[n];
   return {getMaxColumns(){bump('getMaxColumns');return h.length},getLastColumn(){bump('getLastColumn');return h.length},
     getLastRow(){bump('getLastRow');return rows.length+1},
     getRange(row){bump('getRange');return {getValues(){bump(row===1?'header.getValues':'data.getValues');
       if(row===1)return [kind==='bad-header'&&n==='record_items'?h.map((k,i)=>i===0?'wrong':k):h];
       if(n!=='households'&&!locked)throw Error('READ_OUTSIDE_LOCK');
       return rows.map(r=>h.map(k=>n==='processed_operations'&&k==='result'&&kind==='prepared'?'{"status":"prepared"}':n==='processed_operations'&&k==='result'&&kind==='invalid-journal'?'invalid':r[k]??''));
     }}}}
 }};
 const properties={getScriptProperties(){bump('getScriptProperties');return {getProperty(k){bump('property.'+k);return k==='KURASHI_SCHEMA_VERSION'?'2':k==='KURASHI_HOUSEHOLD_FLAT_READY'?'yes':'id'}}}};
 const spreadsheet={openById(){bump('openById');return book}};
 const locks={getScriptLock(){return {tryLock(){if(kind==='busy')return false;locked=true;return true},releaseLock(){locked=false;released=true}}}};
 const content={MimeType:{JSON:'json'},createTextOutput(x){return {setMimeType(){return JSON.parse(x)}}}};
 const f=new Function('PropertiesService','SpreadsheetApp','LockService','ContentService',setup+'\n'+src+'\nreturn doPost')(properties,spreadsheet,locks,content);
 const result=f({postData:{contents:JSON.stringify({action:'bootstrap',client_schema_version:2,schema_version:2,payload:{}})}});
 const spreadsheetCalls=Object.entries(count).filter(([k])=>!k.startsWith('property.')&&k!=='getScriptProperties').reduce((sum,[,v])=>sum+v,0);
 return {result,released,count,spreadsheetCalls};
}
function verify(src){
 const normal=run(src);
 assert.equal(normal.result.ok,true);assert.equal(normal.released,true);
 const d=normal.result.data;
 assert.deepEqual(d.products.map(x=>x.product_id),['p']);
 assert.deepEqual(d.retail_chains.map(x=>x.chain_id),['c']);
 assert.deepEqual(d.records.map(x=>x.record_id),['r']);
 assert.deepEqual(d.record_items.map(x=>x.record_item_id),['l']);
 assert.deepEqual(d.receipt_name_mappings.map(x=>x.receipt_name_id),['a','d']);
 assert.equal(d.sequence_no,2);
 assert.equal(normal.count['property.KURASHI_SCHEMA_VERSION'],3);
 assert.equal(normal.count['header.getValues'],10);
 assert.equal(normal.count['data.getValues'],9);
 assert.equal(normal.spreadsheetCalls,80);
 for(const [kind,code] of [['bad-header','SCHEMA_ERROR'],['prepared','RECOVERY_REQUIRED'],['invalid-journal','RECOVERY_CONFLICT'],['busy','BUSY']]){
   const x=run(src,kind);assert.equal(x.result.error.code,code);
   assert.equal(x.released,kind!=='busy');
 }
 console.log('Bootstrap service-call regression: '+JSON.stringify(normal.count));
}

verify(api);
