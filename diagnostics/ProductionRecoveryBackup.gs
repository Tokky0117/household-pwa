/** Owner-run backup before enabling v1 synchronization recovery. */
function kurashiBackupProductionBeforeRecovery(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_PRODUCTION_WORKBOOK');
  const book=SpreadsheetApp.openById(id);
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{
   const range=s.getDataRange();return [s.getName(),{values:range.getValues(),formulas:range.getFormulas()}];
  }));
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const before=capture(book);
  const result=kurashiPlanProductionV2_(before,d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd')).report;
  if(result.action!=='record.delete'||result.recordRows!==1||result.itemRows!==8||result.rows.processed_operations!==136)throw Error('PREFLIGHT_CHANGED');
  const backup=book.copy('くらしストック_本番_同期復旧前_'+new Date().toISOString());
  if(backup.getId()===book.getId()||backup.getSpreadsheetTimeZone()!==book.getSpreadsheetTimeZone()||!eq(capture(backup),before)||!eq(capture(book),before))throw Error('BACKUP_VERIFICATION_FAILED');
  const report={status:'PRODUCTION_RECOVERY_BACKUP_VERIFIED',backupVerified:true,sheets:Object.keys(before).length,recordRows:result.recordRows,itemRows:result.itemRows};
  console.log(JSON.stringify(report));return report;
 }finally{lock.releaseLock()}
}
