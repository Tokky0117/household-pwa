/**
 * Owner-run production v99 cutover. Staged in the existing production GAS only.
 * No public endpoint, no trial migration, no workbook recreation.
 * Stop both clients before running. Backup all sheets, preserve extra/archive sheets.
 */
function kurashiProductionV99OwnerApply(){
 const scriptId='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn';
 if(ScriptApp.getScriptId()!==scriptId)throw Error('WRONG_PRODUCTION_GAS');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')
   throw Error('PRODUCTION_CONFIG_MISMATCH');
  const book=SpreadsheetApp.openById(id);
  const readyKey='KURASHI_HOUSEHOLD_FLAT_READY',backupKey='KURASHI_PRODUCTION_V99_BACKUP_ID',timeKey='KURASHI_PRODUCTION_V99_STARTED_AT';
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const read=b=>Object.fromEntries(b.getSheets().map(s=>{
   const range=s.getDataRange();return [s.getName(),{values:range.getValues(),formulas:range.getFormulas()}];
  }));
  const clone=x=>x.map(r=>r.slice());
  const blank=v=>v===''||v===null||v===undefined;
  const current=read(book);
  let backupId=p.getProperty(backupKey),started=p.getProperty(timeKey);
  if(p.getProperty(readyKey)==='yes'&&!backupId)throw Error('UNRECOGNIZED_READY_MARKER');
  if(Boolean(backupId)!==Boolean(started))throw Error('INCOMPLETE_MIGRATION_METADATA');
  const original=backupId?read(SpreadsheetApp.openById(backupId)):current;
  if(backupId===id)throw Error('BACKUP_EQUALS_SOURCE');
  // The staged old production schema is authoritative for all unchanged columns.
  const schema=Object.assign({},KURASHI_NEW_SCHEMA,{retail_chains:
   ['chain_id','household_id','canonical_name','normalized_name','aliases','version','updated_at','deleted_at']});
  if(Object.keys(schema).length!==11)throw Error('EXPECTED_ELEVEN_ACTIVE_TABLES');
  for(const [name,cols] of Object.entries(schema)){
   const table=original[name],h=table?.values?.[0];
   if(!h||!equal(h.slice(0,name==='retail_chains'?7:cols.length),cols.slice(0,name==='retail_chains'?7:cols.length)))
    throw Error('SCHEMA_MISMATCH:'+name);
   if(name==='retail_chains'&&h[7]!=='deleted_at'){
    if(!blank(h[7])||table.values.slice(1).some(r=>!blank(r[7]))||table.formulas.some(r=>!blank(r[7])))
     throw Error('RETAIL_DELETED_AT_COLUMN_OCCUPIED');
   }
  }
  for(const row of current.processed_operations.values.slice(1)){
   if(row.every(blank))continue;
   let state;try{state=JSON.parse(String(row[3]))}catch(_){throw Error('INVALID_SERVER_OPERATION_JOURNAL')}
   if(!state||state.status==='prepared')throw Error('SERVER_OPERATION_RECOVERY_REQUIRED');
  }
  const households=original.households.values.slice(1).filter(r=>!blank(r[0]));
  if(households.length!==1)throw Error('EXPECTED_SINGLE_HOUSEHOLD');
  const hid=String(households[0][0]),rank=[0,5,1,2,3,4];
  const rows=original.household_items.values;
  const active=rows.map((r,i)=>({r,i})).filter(x=>x.i>0&&!blank(x.r[0])&&blank(x.r[11]));
  const seen=new Set();
  for(const {r,i} of active){
   if(String(r[1])!==hid||seen.has(String(r[0]))||!rank.includes(Number(r[2]))||
      !Number.isSafeInteger(Number(r[8]))||Number(r[8])<1||
      !Number.isFinite(Number(r[6]))||[6,8,10].some(j=>!blank(original.household_items.formulas[i]?.[j])))
    throw Error('INVALID_HOUSEHOLD_ORDER_DATA');
   seen.add(String(r[0]));
  }
  active.sort((a,b)=>rank.indexOf(Number(a.r[2]))-rank.indexOf(Number(b.r[2]))||
   Number(a.r[6])-Number(b.r[6])||a.i-b.i);
  // Check every active and archived sheet before and after, including formulas.
  // The only permitted cell changes are the new header and sort/version/timestamp.
  const timestamp=started||new Date().toISOString();
  const expected=Object.fromEntries(Object.entries(original).map(([name,t])=>[name,{values:clone(t.values),formulas:clone(t.formulas)}]));
  const edits=[];
  function edit(name,row,col,value){
   const t=expected[name],old=t.values[row][col]??'';
   if(equal(old,value))return;
   t.values[row][col]=value;edits.push({name,row,col,old,value});
  }
  if(original.retail_chains.values[0][7]!=='deleted_at'){
   const t=expected.retail_chains;
   for(const r of [...t.values,...t.formulas])while(r.length<8)r.push('');
   edit('retail_chains',0,7,'deleted_at');
  }
  active.forEach(({r,i},n)=>{
   if(Number(r[6])===n+1)return;
   edit('household_items',i,6,n+1);
   edit('household_items',i,8,Number(r[8])+1);
   edit('household_items',i,10,timestamp);
  });
  const canonical=(t,width)=>{
   const pad=r=>Array.from({length:width},(_,i)=>r[i]??'');
   return {values:t.values.map(pad),formulas:t.formulas.map(pad)};
  };
  const verify=(actual,partial)=>{
   if(!equal(Object.keys(actual).sort(),Object.keys(expected).sort()))throw Error('SHEET_SET_CHANGED');
   for(const [name,target] of Object.entries(expected)){
    const before=original[name],got=actual[name];
    if(got.values.length!==target.values.length)throw Error('ROW_COUNT_CHANGED:'+name);
    const width=Math.max(before.values[0].length,target.values[0].length,got.values[0].length);
    const b=canonical(before,width),t=canonical(target,width),g=canonical(got,width);
    if(!equal(b.formulas,g.formulas))throw Error('FORMULAS_CHANGED:'+name);
    for(let i=0;i<t.values.length;i++)for(let j=0;j<width;j++)
     if(!equal(g.values[i][j],t.values[i][j])&&(!partial||!equal(g.values[i][j],b.values[i][j])))
      throw Error('UNEXPECTED_CELL_CHANGE:'+name+':'+(i+1)+':'+(j+1));
   }
  };
  verify(current,Boolean(backupId));
  if(!backupId){
   const backup=book.copy('くらしストック_本番_v99移行前_'+timestamp);
   backupId=backup.getId();
   if(!backupId||backupId===id||!equal(read(backup),original))throw Error('BACKUP_VERIFICATION_FAILED');
   p.setProperties({[backupKey]:backupId,[timeKey]:timestamp});
  }
  if(p.getProperty(readyKey)==='yes'){
   verify(current,false);
   console.log('PRODUCTION_V99_READY: verified existing backup and migration');
   return 'PRODUCTION_V99_READY';
  }
  for(const e of edits){
   const sheet=book.getSheetByName(e.name);
   if(e.col+1>sheet.getMaxColumns())sheet.insertColumnsAfter(sheet.getMaxColumns(),e.col+1-sheet.getMaxColumns());
   const cell=sheet.getRange(e.row+1,e.col+1);
   if(!equal(cell.getValue(),e.value))cell.setValue(e.value);
  }
  SpreadsheetApp.flush();
  verify(read(book),false);
  p.setProperty(readyKey,'yes');
  console.log('PRODUCTION_V99_READY: backup verified; active household items='+active.length+'; changed cells='+edits.length+'; all other data preserved');
  return 'PRODUCTION_V99_READY';
 }finally{lock.releaseLock()}
}
