import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
const schema=vm.runInNewContext(execFileSync('git',['show','8f69a03cf00ba4d2683d74d1daf2757cad4459fa:gas/Setup.gs'],{encoding:'utf8'})+'; KURASHI_NEW_SCHEMA');
const legacy=vm.runInNewContext(readFileSync(new URL('../scripts/production-v94-converter.gs',import.meta.url),'utf8')+'; KURASHI_PROD_V94_OLD');
const archiveNames=Object.keys(legacy).map(k=>'__v88_archive_'+k);
const code=readFileSync(new URL('../diagnostics/ProductionV1Backup.gs',import.meta.url),'utf8');
function run(extra,marker='KURASHI_SCHEMA_AUDIT_V1',missing){
 const props={SPREADSHEET_ID:'original',KURASHI_NEW_WORKBOOK_ID:'original',KURASHI_HOUSEHOLD_FLAT_READY:'yes',KURASHI_SCHEMA_VERSION:'2'};
 const tables=Object.fromEntries(Object.entries(schema).map(([k,v])=>[k,[Array.from(v)]]));
 tables.households.push(['h','home',1,'']);
 if(extra==='archives'||extra==='archives+audit'||extra==='archive-invalid'){
  for(const [k,v] of Object.entries(legacy))tables['__v88_archive_'+k]=[Array.from(v)];
  if(extra==='archives+audit')tables._schema_audit=[['audit'],[marker]];
  if(extra==='archive-invalid')tables.__v88_archive_products=[['wrong']];
 }else if(extra)tables[extra]=[['audit'],[marker]];
 if(missing)delete tables[missing];
 let copies=0,metaCreated=0,logs=[];
 const clone=v=>JSON.parse(JSON.stringify(v)),empty=(v,x)=>v.map(row=>row.map(()=>x));
 const sheet=(name,v)=>({getName:()=>name,getDataRange:()=>({getValues:()=>clone(v),getFormulas:()=>empty(v,''),getNumberFormats:()=>empty(v,'@')}),getLastRow:()=>v.length,getLastColumn:()=>v[0].length,isSheetHidden:()=>name.startsWith('__v88_archive_')});
 const book=(id,data)=>({getId:()=>id,getName:()=>id,getSpreadsheetTimeZone:()=> 'Asia/Tokyo',getSheets:()=>Object.entries(data).map(([k,v])=>sheet(k,v)),copy:()=>{copies++;return book('backup',clone(data))}});
 const data={};
 const meta={getName:()=> 'meta',getSheets:()=>[{setName(){},getRange(row){return {setValues(v){data[row]=clone(v)},getValues(){return data[row]},setNumberFormat(){}}}}]};
 const ctx=vm.createContext({KURASHI_NEW_SCHEMA:schema,ScriptApp:{getScriptId:()=> '1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn'},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},PropertiesService:{getScriptProperties:()=>({getProperties:()=>clone(props)})},SpreadsheetApp:{openById:()=>book('original',tables),create:()=>{metaCreated++;return meta},flush(){}},Utilities:{formatDate:()=> '20261206',base64EncodeWebSafe:x=>Buffer.from(x).toString('base64url'),Charset:{UTF_8:'UTF_8'}},console:{log:x=>logs.push(JSON.parse(x))}});
 let result,error;try{result=vm.runInContext(code+'; kurashiBackupProductionV1()',ctx)}catch(e){error=e}
 return {result,error,copies,metaCreated,logs};
}
for(const extra of [undefined,'_schema_audit','archives','archives+audit']){
 const x=run(extra);
 assert.ifError(x.error);assert.equal(x.result.status,'PRODUCTION_V1_BACKUP_VERIFIED');
 assert.equal(x.result.physicalSheets,9+(['archives','archives+audit'].includes(extra)?12:0)+(['_schema_audit','archives+audit'].includes(extra)?1:0));assert.equal(x.result.sheets,9);
 if(extra?.startsWith('archives'))for(const name of archiveNames)assert.ok(x.result.preservedExtraSheets.includes(name));
 assert.equal(x.copies,1);assert.equal(x.metaCreated,1);
}
for(const x of [run('_schema_audit','unexpected'),run('users'),run('__v88_archive_unknown'),run('archive-invalid'),run(undefined,undefined,'products')]){
 assert.match(x.error?.message,/SHEET_SET_MISMATCH/);assert.equal(x.copies,0);assert.equal(x.metaCreated,0);assert.equal(x.logs[0].status,'PRODUCTION_V1_SHEET_INVENTORY');
}
console.log('Backup: nine active tables, marked audit and 12 verified historical archives preserved, malformed, unknown or missing sheets fail before copying');
