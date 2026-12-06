/** Owner-only v1.0.0 pre-cutover backup. Never routed through doPost.
 * The original workbook and script properties are read only.
 * Keep both generated spreadsheets private in the owner's Google Drive.
 */
function kurashiBackupProductionV1(){
 const requireOk=(ok,code)=>{if(!ok)throw Error(code)};
 requireOk(ScriptApp.getScriptId()==='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn','WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const service=PropertiesService.getScriptProperties(),props=service.getProperties(),id=props.SPREADSHEET_ID;
  requireOk(id&&id===props.KURASHI_NEW_WORKBOOK_ID&&props.KURASHI_HOUSEHOLD_FLAT_READY==='yes'&&props.KURASHI_SCHEMA_VERSION==='2'&&props.KURASHI_SYNC_MANAGED!=='yes','WRONG_PRODUCTION_CONFIGURATION');
  const book=SpreadsheetApp.openById(id),schema=KURASHI_NEW_SCHEMA;
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const sorted=o=>Object.fromEntries(Object.keys(o).sort().map(k=>[k,o[k]]));
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{
   const range=s.getDataRange();
   return [s.getName(),{values:range.getValues(),formulas:range.getFormulas(),formats:range.getNumberFormats(),lastRow:s.getLastRow(),lastColumn:s.getLastColumn(),hidden:s.isSheetHidden()}];
  }).sort((a,b)=>a[0].localeCompare(b[0])));
  const before=capture(book);
  const missing=Object.keys(schema).filter(k=>!Object.hasOwn(before,k));
  const extras=Object.keys(before).filter(k=>!Object.hasOwn(schema,k));
  // Historical v88 archive contract from scripts/production-v94-converter.gs.
  const legacy={
   households:['household_id','display_name','version','updated_at'],
   users:['user_id','household_id','display_name','auth_subject'],
   categories:['category_id','name','fixed_order'],
   stores:['chain_id','household_id','canonical_name','normalized_name','aliases','version','updated_at'],
   item_groups:['item_group_id','household_id','category_id','name','normalized_name','in_stock','sort_order','is_hidden','version','created_at','updated_at','deleted_at'],
   products:['product_id','household_id','item_group_id','name','normalized_name','package_quantity','package_unit','item_group_order','version','created_at','updated_at','deleted_at'],
   product_aliases:['alias_id','product_id','chain_id','normalized_alias','version','updated_at','ocr_name'],
   records:['record_id','household_id','record_type','chain_id','branch_name','raw_store_name','record_date','created_at','updated_at','version','deleted_at'],
   record_items:['record_item_id','record_id','line_order','raw_name','product_id','quantity','amount_tax_included','category_id','price_eligible','created_at','updated_at','version','deleted_at','alias_id','confirmed_name','inferred_name'],
   change_log:['change_id','sequence_no','household_id','entity_type','entity_id','action','occurred_at'],
   processed_operations:['household_id','operation_id','request_hash','result','processed_at'],
   receipt_rules:['rule_id','chain_id','pattern','priority','enabled','version','updated_at']
  };
  const archives=Object.fromEntries(Object.entries(legacy).map(([k,v])=>['__v88_archive_'+k,v]));
  const recognized=extras.filter(k=>
   (k==='_schema_audit'&&before[k].values[1]?.[0]==='KURASHI_SCHEMA_AUDIT_V1')||
   (Object.hasOwn(archives,k)&&eq(before[k].values[0],archives[k])));

  const unknown=extras.filter(k=>!recognized.includes(k));
  console.log(JSON.stringify({status:'PRODUCTION_V1_SHEET_INVENTORY',activeSheets:Object.keys(schema).length,physicalSheets:Object.keys(before).length,missing,recognizedExtras:recognized,unknownExtras:unknown}));
  requireOk(!missing.length&&!unknown.length,'SHEET_SET_MISMATCH: see inventory above');
  // Audit and verified legacy archive sheets are not application tables.
  // Preserve their data, formulas, number formats and visibility in the full copy.

  const rows={},entries={};
  for(const [name,cols] of Object.entries(schema)){
   const t=before[name];
   requireOk(eq(t.values[0],cols)&&t.lastColumn===cols.length&&t.lastRow===t.values.length,'HEADER_MISMATCH:'+name);
   requireOk(!t.formulas.some(row=>row.some(Boolean)),'UNEXPECTED_FORMULA:'+name);
   rows[name]=t.values.length-1;
   entries[name]=t.values.slice(1).map(row=>Object.fromEntries(cols.map((k,i)=>[k,row[i]])));
  }
  requireOk(Object.values(schema).reduce((n,c)=>n+c.length,0)===76,'COLUMN_COUNT_MISMATCH');
  requireOk(entries.households.length===1&&entries.households[0].household_id,'HOUSEHOLD_COUNT');
  const hid=String(entries.households[0].household_id),ids={};
  const keys={household_items:'household_item_id',products:'product_id',retail_chains:'chain_id',receipt_name_mappings:'receipt_name_id',records:'record_id',record_items:'record_item_id'};
  for(const [name,key] of Object.entries(keys)){
   ids[name]=new Set();
   for(const row of entries[name]){
    const k=String(row[key]||'');
    requireOk(k&&!ids[name].has(k)&&(!('household_id'in row)||String(row.household_id)===hid),'INVALID_ENTITY:'+name);
    ids[name].add(k);
   }
  }
  for(const row of entries.record_items)requireOk(ids.records.has(String(row.record_id)),'MISSING_RECORD');
  for(const row of entries.receipt_name_mappings)requireOk(ids.retail_chains.has(String(row.chain_id)),'MISSING_CHAIN');
  const journal=new Map();
  for(const row of entries.processed_operations){
   const op=String(row.operation_id||'');let plan;
   try{plan=JSON.parse(String(row.result))}catch(_){throw Error('INVALID_JOURNAL_JSON')}
   requireOk(op&&!op.startsWith('~')&&!journal.has(op)&&String(row.household_id)===hid&&plan?.status==='completed','INVALID_OR_PREPARED_JOURNAL');
   journal.set(op,plan);
  }
  const seen=new Set();
  entries.change_log.forEach((row,i)=>{
   const op=String(row.change_id||''),p=journal.get(op);
   requireOk(op&&!seen.has(op)&&String(row.household_id)===hid&&Number(row.sequence_no)===i+1&&p&&Number(p.sequence_no)===i+1&&p.action===row.action,'JOURNAL_SEQUENCE_MISMATCH');
   seen.add(op);
  });
  requireOk(seen.size===journal.size,'JOURNAL_COUNT_MISMATCH');
  const stamp=Utilities.formatDate(new Date(),book.getSpreadsheetTimeZone(),'yyyyMMdd_HHmmss');
  const backup=book.copy('くらしストック_本番_Ver1.0.0移行前_'+stamp);
  requireOk(backup.getId()!==id&&backup.getSpreadsheetTimeZone()===book.getSpreadsheetTimeZone()&&eq(capture(backup),before),'WORKBOOK_BACKUP_MISMATCH');
  const meta=SpreadsheetApp.create('くらしストック_本番_Ver1.0.0設定バックアップ_'+stamp);
  const tab=meta.getSheets()[0];tab.setName('migration_backup');
  const data=JSON.stringify({format:1,sourceWorkbookId:id,backupWorkbookId:backup.getId(),sourceDeploymentVersion:6,sourceMainCommit:'8f69a03cf00ba4d2683d74d1daf2757cad4459fa',properties:sorted(props),rows,preservedExtraSheets:recognized,sequence_no:journal.size});
  const encoded=Utilities.base64EncodeWebSafe(data,Utilities.Charset.UTF_8);
  const parts=encoded.match(/.{1,30000}/g)||[];
  tab.getRange(1,1,1,2).setValues([['part','base64url_utf8']]);
  tab.getRange(2,2,parts.length,1).setNumberFormat('@');
  tab.getRange(2,1,parts.length,2).setValues(parts.map((p,i)=>[i+1,p]));
  SpreadsheetApp.flush();
  requireOk(eq(tab.getRange(2,1,parts.length,2).getValues(),parts.map((p,i)=>[i+1,p])),'PROPERTY_BACKUP_VERIFY_FAILED');
  requireOk(eq(capture(book),before)&&eq(sorted(service.getProperties()),sorted(props)),'SOURCE_CHANGED_DURING_BACKUP');
  const report={status:'PRODUCTION_V1_BACKUP_VERIFIED',workbookBackupVerified:true,propertiesBackupVerified:true,sheets:9,physicalSheets:Object.keys(before).length,preservedExtraSheets:recognized,columns:76,rows,sequence_no:journal.size,prepared:0,previousDeploymentVersion:6,workbookBackupName:backup.getName(),propertiesBackupName:meta.getName()};
  console.log(JSON.stringify(report));return report;
 }finally{lock.releaseLock()}
}
