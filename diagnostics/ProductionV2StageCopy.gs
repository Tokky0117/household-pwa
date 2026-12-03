/** Owner-run isolated migration rehearsal. The source and verified backup
 * are read-only; all changes are confined to a newly created copy.
 * Never updates the live endpoint, workbook ID, or schema properties. */
function kurashiStageProductionV2Copy(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),liveId=p.getProperty('SPREADSHEET_ID');
  if(!liveId||liveId!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_PRODUCTION_WORKBOOK');
  const live=SpreadsheetApp.openById(liveId);
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{
   const r=s.getDataRange();return [s.getName(),{values:r.getValues(),formulas:r.getFormulas()}];
  }));
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const before=capture(live);
  const day=d=>Utilities.formatDate(d,live.getSpreadsheetTimeZone(),'yyyy-MM-dd');
  const plan=kurashiPlanRecoveredProductionV2_(before,day);
  if(plan.report.tables!==9||plan.report.columns!==76||plan.report.prepared!==0)throw Error('UNEXPECTED_TARGET');
  const stamp=Utilities.formatDate(new Date(),live.getSpreadsheetTimeZone(),'yyyyMMdd_HHmmss');
  const copy=live.copy('くらしストック_v2移行候補_'+stamp);
  if(copy.getId()===liveId||copy.getSpreadsheetTimeZone()!==live.getSpreadsheetTimeZone()||!eq(capture(copy),before))throw Error('COPY_VERIFICATION_FAILED');
  // Archive all original active tables intact. No sheet or column deletion.
  const archive={};
  for(const name of Object.keys(KURASHI_PROD_V2_PLAN_SOURCE)){
   const archived='v1_archive_'+stamp+'_'+name;
   if(copy.getSheetByName(archived))throw Error('ARCHIVE_NAME_CONFLICT');
   archive[name]=archived;
  }
  for(const [name,archived] of Object.entries(archive))copy.getSheetByName(name).setName(archived);
  for(const [name,values] of Object.entries(plan.tables)){
   const sheet=copy.insertSheet(name);
   if(sheet.getMaxColumns()<values[0].length)sheet.insertColumnsAfter(sheet.getMaxColumns(),values[0].length-sheet.getMaxColumns());
   if(sheet.getMaxRows()<values.length)sheet.insertRowsAfter(sheet.getMaxRows(),values.length-sheet.getMaxRows());
   // Text cells are literal, not interpreted as numbers, dates or formulas.
   if(values.length>1)for(let j=0;j<values[0].length;j++){
    const column=values.slice(1).map(r=>r[j]);
    if(column.every(v=>typeof v==='string'))sheet.getRange(2,j+1,column.length,1).setNumberFormat('@');
   }
   if(values.some(r=>r.some(v=>typeof v==='string'&&v.startsWith('='))))throw Error('FORMULA_LIKE_VALUE_REQUIRES_REVIEW');
   sheet.getRange(1,1,values.length,values[0].length).setValues(values);
   sheet.setFrozenRows(1);
  }
  SpreadsheetApp.flush();
  const after=capture(copy);
  for(const [name,values] of Object.entries(plan.tables)){
   if(!after[name]||!eq(after[name].values,values)||after[name].formulas.some(r=>r.some(Boolean)))throw Error('TARGET_VERIFY_FAILED:'+name);
  }
  for(const [name,t] of Object.entries(before)){
   if(!eq(after[archive[name]||name],t))throw Error('ARCHIVE_VERIFY_FAILED:'+name);
  }
  if(!eq(capture(live),before)||p.getProperty('SPREADSHEET_ID')!==liveId||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('LIVE_CHANGED_DURING_STAGE');
  const active=Object.fromEntries(Object.keys(KURASHI_PROD_V2_PLAN_SOURCE).map(k=>[k,before[k]]));
  const sourceDigest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(active)).map(n=>(n&255).toString(16).padStart(2,'0')).join('');
  const report={status:'PRODUCTION_V2_COPY_READY',liveUnchanged:true,archiveVerified:true,candidateId:copy.getId(),candidateName:copy.getName(),sourceDigest,archivedTables:Object.keys(archive).length,...plan.report};
  console.log('PRODUCTION_V2_COPY '+JSON.stringify(report));return report;
 }finally{lock.releaseLock()}
}
