/** Post-recovery v2 migration preflight and verified full backup.
 * No writes to the source workbook or its script properties. */
function kurashiPlanRecoveredProductionV2_(source,day){
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const data={};
 for(const [name,headers] of Object.entries(KURASHI_PROD_V2_PLAN_SOURCE)){
  const t=source[name];
  if(!t||!t.values.length||t.formulas.some(r=>r.some(Boolean)))throw Error('INVALID_SOURCE:'+name);
  const old=name==='record_items'?headers.slice(0,14):headers;
  if(!eq(t.values[0],headers)&&!eq(t.values[0],old))throw Error('SCHEMA_MISMATCH:'+name);
  if(t.values.some(r=>r.length!==t.values[0].length))throw Error('ROW_WIDTH:'+name);
  const missing=headers.length-t.values[0].length;
  data[name]={values:[headers.slice(),...t.values.slice(1).map(r=>r.concat(Array(missing).fill('')))],
   formulas:t.values.map(r=>headers.map(()=>''))};
 }
 const rows=name=>data[name].values.slice(1).map(r=>Object.fromEntries(data[name].values[0].map((h,i)=>[h,r[i]])));
 const operations=rows('processed_operations'),logs=rows('change_log'),household=rows('households');
 if(household.length!==1||!household[0].household_id)throw Error('HOUSEHOLD_COUNT');
 const hid=String(household[0].household_id),opIds=new Set(),logIds=new Map(),sequences=new Set();
 for(const row of logs){
  const id=String(row.change_id||''),seq=Number(row.sequence_no);
  if(!id||logIds.has(id)||String(row.household_id)!==hid||!Number.isSafeInteger(seq)||seq<1||sequences.has(seq))throw Error('INVALID_CHANGE_LOG');
  logIds.set(id,row);sequences.add(seq);
 }
 for(const row of operations){
  const id=String(row.operation_id||'');
  let result;try{result=JSON.parse(String(row.result))}catch(_){throw Error('INVALID_JOURNAL')}
  if(!result||result.status!=='completed')throw Error('UNFINISHED_JOURNAL');
  if(!id||opIds.has(id)||String(row.household_id)!==hid||!/^[0-9a-f]{64}$/i.test(String(row.request_hash)))throw Error('INVALID_OPERATION');
  opIds.add(id);
  const log=logIds.get(id);
  if(!log||log.action!==result.action||Number(log.sequence_no)!==Number(result.sequence_no))throw Error('JOURNAL_LOG_MISMATCH');
 }
 if(logIds.size!==opIds.size)throw Error('JOURNAL_LOG_COUNT_MISMATCH');
 const plan=kurashiProdV2PlanSchema_(data,day);
 return {...plan,report:{...plan.report,prepared:0,completed:operations.length,changeLogEntries:logs.length,sourceColumns:Object.keys(data).reduce((n,k)=>n+source[k].values[0].length,0)}};
}
function kurashiBackupRecoveredProductionV2(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_PRODUCTION_WORKBOOK');
  const book=SpreadsheetApp.openById(id);
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{
   const r=s.getDataRange();return [s.getName(),{values:r.getValues(),formulas:r.getFormulas()}];
  }));
  const before=capture(book),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const day=d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd');
  const result=kurashiPlanRecoveredProductionV2_(before,day).report;
  if(result.tables!==9||result.columns!==76||result.prepared!==0)throw Error('UNEXPECTED_TARGET');
  const name='くらしストック_本番_v2移行前_'+Utilities.formatDate(new Date(),book.getSpreadsheetTimeZone(),'yyyyMMdd_HHmmss');
  const backup=book.copy(name);
  if(backup.getId()===id||backup.getSpreadsheetTimeZone()!==book.getSpreadsheetTimeZone()||!eq(capture(backup),before)||!eq(capture(book),before))throw Error('BACKUP_VERIFICATION_FAILED');
  const active=Object.fromEntries(Object.keys(KURASHI_PROD_V2_PLAN_SOURCE).map(k=>[k,before[k]]));
  const digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(active)).map(n=>(n&255).toString(16).padStart(2,'0')).join('');
  const report={status:'PRODUCTION_V2_BACKUP_VERIFIED',backupVerified:true,backupName:backup.getName(),backupId:backup.getId(),sourceDigest:digest,sheets:Object.keys(before).length,...result};
  console.log('PRODUCTION_V2_BACKUP '+JSON.stringify(report));return report;
 }finally{lock.releaseLock()}
}
