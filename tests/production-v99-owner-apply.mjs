import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const setup=read('gas/Setup.gs');
const schema=vm.runInNewContext(setup+'; KURASHI_NEW_SCHEMA');
const code=read('scripts/production-v99-owner-apply.gs');
const id='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn';
const clone=o=>JSON.parse(JSON.stringify(o));
function fixture({prepared=false,wrong=false,interrupt=false,collision=false}={}){
 const tables=Object.fromEntries(Object.entries(schema).map(([k,h])=>[k,[Array.from(h)]]));
 tables.retail_chains[0].pop();
 if(collision)tables.retail_chains[0].push('unexpected');
 tables.households.push(['h','household',1,'']);
 const row=(name,cat,order,hidden=false,deleted='')=>['item-'+name,'h',cat,name,name,true,order,hidden,1,'','',deleted,''];
 tables.household_items.push(row('a',4,1),row('b',0,1),row('c',0,2,true),row('d',0,4,false,'deleted'));
 tables.retail_chains.push(['chain','h','store','store','',1,'']);
 tables.products.push(['p','h','item-a','product','product',1,'g',1,1,'','','']);
 tables.records.push(['r','h','receipt','chain','2026-11-01','','',1,'']);
 tables.record_items.push(['l','r',1,'p',1,100,'','',1,'','','','','']);
 tables.receipt_name_mappings.push(['alias','p','chain','read',1,'','read']);
 tables.processed_operations.push(['h','op','hash',JSON.stringify({status:prepared?'prepared':'completed'}),'']);
 tables.__v88_archive_items=[['legacy'],['keep']];
 const props={SPREADSHEET_ID:'prod',KURASHI_NEW_WORKBOOK_ID:'prod',KURASHI_SCHEMA_VERSION:'1'};
 const books={prod:tables};let copies=0,writes=0;
 const wrap=(bid)=>({
  getId:()=>bid,
  getSheets:()=>Object.keys(books[bid]).map(k=>wrap(bid).getSheetByName(k)),
  getSheetByName:k=>{
   const data=books[bid][k];
   const matrix=()=>data.map(r=>Array.from({length:Math.max(...data.map(r=>r.length))},(_,i)=>r[i]??''));
   return {getName:()=>k,getDataRange:()=>({getValues:matrix,getFormulas:()=>matrix().map(r=>r.map(()=>''))}),
    getMaxColumns:()=>26,getRange:(r,c)=>({getValue:()=>data[r-1]?.[c-1]??'',setValue:v=>{
     writes++;if(interrupt&&writes===2)throw Error('INTERRUPTED');
     while(data[r-1].length<c)data[r-1].push('');data[r-1][c-1]=v;
    }})};
  },
  copy:()=>{copies++;books.backup=clone(books[bid]);return wrap('backup')}
 });
 const ctx=vm.createContext({
  ScriptApp:{getScriptId:()=>wrong?'wrong':id},
  SpreadsheetApp:{openById:x=>{assert.ok(books[x]);return wrap(x)},flush:()=>{}},
  LockService:{getScriptLock:()=>({waitLock:()=>{},releaseLock:()=>{}})},
  PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]||null,setProperties:o=>Object.assign(props,o),setProperty:(k,v)=>props[k]=v})},
  console:{log:()=>{}}
 });
 vm.runInContext(setup+'\n'+code,ctx);
 return {tables,props,books,run:()=>vm.runInContext('kurashiProductionV99OwnerApply()',ctx),copies:()=>copies,writes:()=>writes};
}
for(const [opts,err] of [[{wrong:true},/WRONG_PRODUCTION_GAS/],[{prepared:true},/SERVER_OPERATION_RECOVERY_REQUIRED/],[{collision:true},/RETAIL_DELETED_AT_COLUMN_OCCUPIED/]]){
 const f=fixture(opts);assert.throws(f.run,err);assert.equal(f.copies(),0);assert.equal(f.writes(),0);
}
for(const interrupt of [false,true]){
 const f=fixture({interrupt}),before=clone(f.tables);
 if(interrupt){assert.throws(f.run,/INTERRUPTED/);assert.equal(f.props.KURASHI_HOUSEHOLD_FLAT_READY,undefined);}
 assert.equal(f.run(),'PRODUCTION_V99_READY');
 assert.equal(f.copies(),1);assert.deepEqual(f.books.backup,before);
 assert.equal(f.tables.retail_chains[0][7],'deleted_at');
 assert.deepEqual(f.tables.household_items.slice(1).map(r=>r[6]),[3,1,2,4]);
 assert.equal(f.tables.household_items[1][8],2);
 for(const k of Object.keys(before).filter(k=>!['household_items','retail_chains'].includes(k)))assert.deepEqual(f.tables[k],before[k]);
 const n=f.writes();assert.equal(f.run(),'PRODUCTION_V99_READY');assert.equal(f.writes(),n);
 f.tables.products[1][3]='changed';assert.throws(f.run,/UNEXPECTED_CELL_CHANGE/);
}
console.log('v99 production migration: identity, prepared journal, column collision, backup, preservation, resume and idempotence OK');
