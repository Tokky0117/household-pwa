/** Read-only check after owner-performed manual sheet migration.
 * No writes to Sheets, script properties or deployment. */
function kurashiVerifyManualV2Production(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  const candidateId='1wJLrrfXNwRZgp-vEBThSASQrIKyROJwlnRvAfV4hVEU';
  const backupId='10MF0WrWbedcZtjXzRT3Ck-7GwDBMBYPHdGqbCjkIQUE';
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||[candidateId,backupId].includes(id))throw Error('WRONG_PRODUCTION_WORKBOOK');
  const live=SpreadsheetApp.openById(id),candidate=SpreadsheetApp.openById(candidateId),backup=SpreadsheetApp.openById(backupId);
  const capture=(b,name)=>{const s=b.getSheetByName(name);if(!s)return null;const r=s.getDataRange();return {values:r.getValues(),formulas:r.getFormulas()};};
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const source=Object.fromEntries(Object.keys(KURASHI_PROD_V2_PLAN_SOURCE).map(k=>[k,capture(backup,k)]));
  const digest=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(source)).map(n=>(n&255).toString(16).padStart(2,'0')).join('');
  if(digest!=='8f6edacace968a787b60877dda6e67da4924ad883fe1530dc9b694c9b6d8a268')throw Error('BACKUP_DIGEST_MISMATCH');
  if(live.getSpreadsheetTimeZone()!==backup.getSpreadsheetTimeZone()||candidate.getSpreadsheetTimeZone()!==backup.getSpreadsheetTimeZone())throw Error('TIMEZONE_MISMATCH');
  const plan=kurashiPlanRecoveredProductionV2_(source,d=>Utilities.formatDate(d,backup.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
  const rows={},issues=[];
  if(live.getSheetByName('users'))issues.push('RETIRED_TABLE:users');
  if(live.getSheetByName('categories'))issues.push('RETIRED_TABLE:categories');
  const schema=kurashiSchemaForVersion_('2');
  for(const [name,values] of Object.entries(plan.tables)){
   const expected=values[0],a=capture(live,name),b=capture(candidate,name);
   if(!eq(schema[name],expected)||!b||!eq(b.values,values)||b.formulas.some(r=>r.some(Boolean)))throw Error('CANDIDATE_INVALID:'+name);
   if(!a){issues.push('MISSING_TABLE:'+name);continue}
   rows[name]=a.values.length-1;
   if(!eq(a.values[0],expected))issues.push('HEADER_MISMATCH:'+name);
   if(a.formulas.some(r=>r.some(Boolean)))issues.push('FORMULA_PRESENT:'+name);
   if(a.values.length!==values.length)issues.push('ROW_COUNT:'+name);
   if(!eq(a.values,values)){
    const cols=expected.filter((k,j)=>values.some((r,i)=>!eq(r[j],a.values[i]?.[j])));
    issues.push('DATA_MISMATCH:'+name+':'+cols.join(','));
   }
  }
  const report={status:issues.length?'MANUAL_V2_REVIEW_REQUIRED':'MANUAL_V2_VERIFIED',originalWorkbook:true,backupVerified:true,schemaVersion:p.getProperty('KURASHI_SCHEMA_VERSION'),tables:Object.keys(rows).length,columns:plan.report.columns,rows,issues,completed:plan.report.completed,prepared:plan.report.prepared};
  console.log('PRODUCTION_V2_MANUAL_VERIFY '+JSON.stringify(report));return report;
 }finally{lock.releaseLock()}
}
