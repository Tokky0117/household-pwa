// Current production owner migration backup. Retired migration helpers are kept in Git and deployment history.
/** Owner-only backup before 2-sync -> 2-sync-owner; not routed via doPost. */
function kurashiBackupProductionV101(){
 const ok=(v,c)=>{if(!v)throw Error(c)};
 ok(ScriptApp.getScriptId()==='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn','WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();ok(kurashiAcquireLock_(lock),'BUSY');
 try{
  const service=PropertiesService.getScriptProperties(),props=service.getProperties();
  ok(props.KURASHI_SCHEMA_VERSION==='2-sync'&&props.KURASHI_SYNC_MANAGED==='yes','WRONG_SCHEMA');
  const raw=JSON.parse(props.KURASHI_SYNC_CONTROL||'null');
  ok(raw&&raw.pending===null,'PENDING_OPERATION');
  const book=kurashiSyncMigrationBook_(service);
  const homes=kurashiRows_('households',book);ok(homes.length===1,'HOUSEHOLD_COUNT');
  const hid=String(homes[0].value.household_id),state=kurashiSyncState_(book,hid);
  ok(state&&!state.pending&&Number.isSafeInteger(state.delta_floor),'INVALID_SYNC_STATE');
  const rows={};
  for(const name of Object.keys(KURASHI_SYNC_SCHEMA)){const sheet=kurashiSheet_(name,book,KURASHI_SYNC_SCHEMA);rows[name]=sheet.getLastRow()-1;}
  kurashiSyncMigrationVerifyRows_(book,hid);
  const sorted=o=>Object.fromEntries(Object.keys(o).sort().map(k=>[k,o[k]]));
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{const range=s.getDataRange();return [s.getName(),{values:range.getValues(),formulas:range.getFormulas(),formats:range.getNumberFormats(),lastRow:s.getLastRow(),lastColumn:s.getLastColumn(),hidden:s.isSheetHidden()}]}).sort((a,b)=>a[0].localeCompare(b[0])));
  const before=capture(book);
  for(const [name,headers] of Object.entries(KURASHI_SYNC_SCHEMA)){
   ok(eq(before[name].values[0],headers)&&before[name].lastColumn===headers.length&&!before[name].formulas.some(r=>r.some(Boolean)),'HEADER_OR_FORMULA:'+name);
  }
  const stamp=Utilities.formatDate(new Date(),book.getSpreadsheetTimeZone(),'yyyyMMdd_HHmmss');
  const backup=book.copy('くらしストック_本番_Ver1.0.1移行前_'+stamp);
  ok(backup.getId()!==book.getId()&&backup.getSpreadsheetTimeZone()===book.getSpreadsheetTimeZone()&&eq(capture(backup),before),'WORKBOOK_BACKUP_MISMATCH');
  const meta=SpreadsheetApp.create('くらしストック_本番_Ver1.0.1設定バックアップ_'+stamp),tab=meta.getSheets()[0];tab.setName('migration_backup');
  const encoded=Utilities.base64EncodeWebSafe(JSON.stringify({format:1,sourceWorkbookId:book.getId(),backupWorkbookId:backup.getId(),sourceDeploymentVersion:7,sourceMainCommit:'ec36d37436c2f42468a39c467e05cf0e52c8d293',properties:sorted(props),rows,sequence_no:state.committed_sequence}),Utilities.Charset.UTF_8);
  const parts=encoded.match(/.{1,30000}/g).map((p,i)=>[i+1,p]);
  tab.getRange(1,1,1,2).setValues([['part','base64url_utf8']]);tab.getRange(2,2,parts.length,1).setNumberFormat('@');tab.getRange(2,1,parts.length,2).setValues(parts);
  SpreadsheetApp.flush();
  ok(eq(tab.getRange(2,1,parts.length,2).getValues(),parts),'PROPERTY_BACKUP_VERIFY_FAILED');
  ok(eq(capture(book),before)&&eq(sorted(service.getProperties()),sorted(props)),'SOURCE_CHANGED_DURING_BACKUP');
  const result={status:'PRODUCTION_V101_BACKUP_VERIFIED',workbookBackupVerified:true,propertiesBackupVerified:true,columns:78,physicalSheets:Object.keys(before).length,rows,sequence_no:state.committed_sequence,prepared:0};
  console.log(JSON.stringify(result));return result;
 }finally{kurashiReleaseLock_(lock)}
}
