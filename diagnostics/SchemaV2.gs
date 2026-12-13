/** Explicit schema v1 -> v2 migration. Not part of the deployed API.
 * Run only after the API and client support v2 and all device queues are empty.
 * The current v1 API must remain unable to serve a v2 workbook.
 * Production is intentionally excluded from the writer.
 */
const KURASHI_V2_SOURCE = {
  "households": [
    "household_id",
    "display_name",
    "version",
    "updated_at"
  ],
  "users": [
    "user_id",
    "household_id",
    "display_name",
    "auth_subject"
  ],
  "categories": [
    "category_id",
    "name",
    "fixed_order"
  ],
  "retail_chains": [
    "chain_id",
    "household_id",
    "canonical_name",
    "normalized_name",
    "aliases",
    "version",
    "updated_at",
    "deleted_at"
  ],
  "household_items": [
    "household_item_id",
    "household_id",
    "category_id",
    "name",
    "normalized_name",
    "in_stock",
    "sort_order",
    "is_hidden",
    "version",
    "created_at",
    "updated_at",
    "deleted_at",
    "sub_name"
  ],
  "products": [
    "product_id",
    "household_id",
    "household_item_id",
    "name",
    "normalized_name",
    "package_quantity",
    "package_unit",
    "household_item_order",
    "version",
    "created_at",
    "updated_at",
    "deleted_at"
  ],
  "receipt_name_mappings": [
    "receipt_name_id",
    "auto_match_product_id",
    "chain_id",
    "normalized_receipt_name",
    "version",
    "updated_at",
    "ocr_name"
  ],
  "records": [
    "record_id",
    "household_id",
    "record_type",
    "chain_id",
    "record_date",
    "created_at",
    "updated_at",
    "version",
    "deleted_at"
  ],
  "record_items": [
    "record_item_id",
    "record_id",
    "line_order",
    "linked_product_id",
    "quantity",
    "line_total_tax_included",
    "created_at",
    "updated_at",
    "version",
    "deleted_at",
    "receipt_name_id",
    "non_ocr_name",
    "product_name_candidate",
    "candidate_match_type",
    "package_quantity_candidate",
    "package_unit_candidate"
  ],
  "change_log": [
    "change_id",
    "sequence_no",
    "household_id",
    "entity_type",
    "entity_id",
    "action",
    "occurred_at"
  ],
  "processed_operations": [
    "household_id",
    "operation_id",
    "request_hash",
    "result",
    "processed_at"
  ]
};
const KURASHI_V2_TARGET = {
  "households": [
    "household_id",
    "display_name",
    "version",
    "updated_at"
  ],
  "retail_chains": [
    "chain_id",
    "household_id",
    "canonical_name",
    "aliases",
    "version",
    "updated_at",
    "deleted_at"
  ],
  "household_items": [
    "household_item_id",
    "household_id",
    "name",
    "in_stock",
    "sort_order",
    "is_hidden",
    "version",
    "created_at",
    "updated_at",
    "deleted_at"
  ],
  "products": [
    "product_id",
    "household_id",
    "household_item_id",
    "name",
    "package_quantity",
    "package_unit",
    "household_item_order",
    "version",
    "created_at",
    "updated_at",
    "deleted_at"
  ],
  "receipt_name_mappings": [
    "receipt_name_id",
    "auto_match_product_id",
    "chain_id",
    "normalized_receipt_name",
    "version",
    "updated_at",
    "ocr_name"
  ],
  "records": [
    "record_id",
    "household_id",
    "record_type",
    "chain_id",
    "record_date",
    "created_at",
    "updated_at",
    "version",
    "deleted_at"
  ],
  "record_items": [
    "record_item_id",
    "record_id",
    "line_order",
    "linked_product_id",
    "quantity",
    "line_total_tax_included",
    "created_at",
    "updated_at",
    "version",
    "deleted_at",
    "receipt_name_id",
    "non_ocr_name",
    "product_name_candidate",
    "candidate_match_type",
    "package_quantity_candidate",
    "package_unit_candidate"
  ],
  "change_log": [
    "change_id",
    "sequence_no",
    "household_id",
    "entity_type",
    "entity_id",
    "action",
    "occurred_at"
  ],
  "processed_operations": [
    "household_id",
    "operation_id",
    "request_hash",
    "result",
    "processed_at"
  ]
};
const KURASHI_V2_TRIAL_SCRIPT = '1I0l8OgHv2Mi9LhgAKpL-VGrpG2VJiTLhZMwuFDUtz6urddO2Gg3Ud0ci';
const KURASHI_V2_TIMESTAMPS = ['created_at','updated_at','deleted_at','occurred_at','processed_at'];
const kurashiV2Eq_=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function kurashiV2Date_(table,key,value,calendarDay){
  if(value==='')return value;
  const purchase=table==='records'&&key==='record_date';
  if(!purchase&&!KURASHI_V2_TIMESTAMPS.includes(key))return value;
  const isDate=Object.prototype.toString.call(value)==='[object Date]';
  if(purchase&&typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)){
    const d=new Date(value+'T00:00:00Z');
    if(Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value)return value;
    throw Error('INVALID_PURCHASE_DATE');
  }
  if(!isDate&&(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)))
    throw Error('INVALID_DATE:'+table+'.'+key);
  const d=isDate?value:new Date(value);
  if(!Number.isFinite(d.getTime()))throw Error('INVALID_DATE:'+table+'.'+key);
  return purchase?calendarDay(d):d.toISOString();
}
// Diagnostic only: preserve row IDs, visibility, stock, and product/history
// references so a duplicate can be resolved deliberately rather than merged.
function kurashiV2ItemLabel_(row){
  return String(row.name)+(row.sub_name?' ／ '+row.sub_name:'');
}
function kurashiV2ItemKey_(row){
  return kurashiV2ItemLabel_(row).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
}
function kurashiV2DuplicateItems_(source){
  const get=table=>{
    const values=source[table]?.values,headers=KURASHI_V2_SOURCE[table];
    if(!values||!kurashiV2Eq_(values[0],headers))throw Error('SCHEMA_MISMATCH:'+table);
    return values.slice(1).map((v,i)=>({...Object.fromEntries(headers.map((k,j)=>[k,v[j]])),sheetRow:i+2}));
  };
  const products=get('products'),details=get('record_items'),records=get('records');
  const activeRecordIds=new Set(records.filter(r=>!r.deleted_at).map(r=>String(r.record_id)));
  const groups=new Map();
  for(const row of get('household_items')){
    if(row.deleted_at)continue;
    const key=kurashiV2ItemKey_(row),group=groups.get(key)||[];
    group.push(row);groups.set(key,group);
  }
  const duplicates=[...groups.entries()].filter(([,rows])=>rows.length>1).map(([key,rows])=>({
    normalizedLabel:key,items:rows.map(row=>{
      const linked=products.filter(p=>String(p.household_item_id)===String(row.household_item_id));
      const ids=new Set(linked.map(p=>String(p.product_id)));
      const history=details.filter(d=>ids.has(String(d.linked_product_id)));
      return {row:row.sheetRow,id:row.household_item_id,name:row.name,subName:row.sub_name,
        mergedName:kurashiV2ItemLabel_(row),category:row.category_id,hidden:row.is_hidden,
        inStock:row.in_stock,sortOrder:row.sort_order,version:row.version,
        linkedProducts:linked.map(p=>({id:p.product_id,name:p.name,deleted:!!p.deleted_at})),
        historyLines:history.length,activeHistoryLines:history.filter(d=>!d.deleted_at&&activeRecordIds.has(String(d.record_id))).length};
    })
  }));
  return {duplicateGroups:duplicates.length,duplicateItems:duplicates.reduce((n,g)=>n+g.items.length,0),duplicates};
}
function kurashiPlanSchemaV2_(source,calendarDay){
  const result={},names=new Set();let merged=0,dates=0;
  const rows={};
  for(const [table,headers] of Object.entries(KURASHI_V2_SOURCE)){
    const t=source[table];
    if(!t||!kurashiV2Eq_(t.values[0],headers))throw Error('SCHEMA_MISMATCH:'+table);
    if(t.formulas.some(row=>row.some(Boolean)))throw Error('FORMULAS_REQUIRE_REVIEW:'+table);
    if(t.values.some(row=>row.length!==headers.length))throw Error('ROW_WIDTH:'+table);
    rows[table]=t.values.slice(1).map(row=>Object.fromEntries(headers.map((k,i)=>[k,row[i]])));
  }
  for(const row of rows.processed_operations){
    let plan;try{plan=JSON.parse(String(row.result))}catch(_){throw Error('INVALID_JOURNAL')}
    if(!plan||plan.status!=='completed')throw Error('UNFINISHED_JOURNAL');
  }
  const ids={};
  for(const [table,headers] of Object.entries(KURASHI_V2_TARGET)){
    if(table==='processed_operations')continue;
    const key=headers[0],seen=new Set();
    for(const row of rows[table]){
      const id=String(row[key]??'');
      if(!id||seen.has(id))throw Error('INVALID_ID:'+table);
      seen.add(id);
    }
    ids[table]=seen;
  }
  if(rows.households.length!==1)throw Error('HOUSEHOLD_COUNT');
  const refs=[
    ['retail_chains','household_id','households',true],['household_items','household_id','households',true],
    ['products','household_id','households',true],['products','household_item_id','household_items',false],
    ['records','household_id','households',true],['records','chain_id','retail_chains',true],
    ['record_items','record_id','records',true],['record_items','linked_product_id','products',false],
    ['record_items','receipt_name_id','receipt_name_mappings',false],
    ['receipt_name_mappings','chain_id','retail_chains',true],['receipt_name_mappings','auto_match_product_id','products',false]
  ];
  for(const [table,key,target,required] of refs)for(const row of rows[table]){
    const id=String(row[key]??'');
    if((required||id)&&!ids[target].has(id))throw Error('ORPHAN_REFERENCE:'+table+'.'+key);
  }
  const recordTypes={};
  for(const row of rows.records){
    if(!['receipt','price_tag'].includes(row.record_type))throw Error('UNKNOWN_RECORD_TYPE');
    if(!row.record_date)throw Error('MISSING_PURCHASE_DATE');
    recordTypes[row.record_type]=(recordTypes[row.record_type]||0)+1;
  }
  for(const [table,headers] of Object.entries(KURASHI_V2_TARGET)){
    result[table]=[headers,...rows[table].map(row=>{
      if(table==='household_items'){
        const name=kurashiV2ItemLabel_(row);
        if(!name.trim()||name.length>80||/^[=+@-]/.test(name)||/[\x00-\x1f\x7f<>]/.test(name))throw Error('ITEM_NAME_REQUIRES_REVIEW');
        const normalized=kurashiV2ItemKey_(row);
        if(!row.deleted_at&&names.has(normalized))throw Error('DUPLICATE_ITEM_LABEL');
        if(!row.deleted_at)names.add(normalized);
        if(row.sub_name)merged++;
        row.name=name;
      }
      return headers.map(key=>{
        const value=kurashiV2Date_(table,key,row[key],calendarDay);
        if(value!==row[key])dates++;
        return value;
      });
    })];
  }
  return {tables:result,report:{tables:Object.keys(result).length,columns:Object.values(result).reduce((n,r)=>n+r[0].length,0),
    mergedNames:merged,normalizedDates:dates,recordTypes,rows:Object.fromEntries(Object.entries(result).map(([k,v])=>[k,v.length-1]))}};
}
function kurashiV2Capture_(book){
  return Object.fromEntries(book.getSheets().map(sheet=>{
    const range=sheet.getDataRange();return [sheet.getName(),{values:range.getValues(),formulas:range.getFormulas()}];
  }));
}
function kurashiV2TrialBook_(){
  if(ScriptApp.getScriptId()!==KURASHI_V2_TRIAL_SCRIPT)throw Error('WRONG_TRIAL_SCRIPT');
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')!=='yes')
    throw Error('WRONG_TRIAL_WORKBOOK');
  return SpreadsheetApp.openById(id);
}
function kurashiSchemaV2Preflight(){
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const book=kurashiV2TrialBook_();
    const p=PropertiesService.getScriptProperties();
    if(p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('NOT_SCHEMA_V1');
    const source=kurashiV2Capture_(book);
    const duplicates=kurashiV2DuplicateItems_(source);
    if(duplicates.duplicateGroups){
      console.log('SCHEMA_V2_DUPLICATE_ITEMS '+JSON.stringify(duplicates));
      return {status:'BLOCKED',reason:'DUPLICATE_ITEM_LABEL',...duplicates};
    }
    const plan=kurashiPlanSchemaV2_(source,d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
    console.log('SCHEMA_V2_PREFLIGHT '+JSON.stringify(plan.report));return plan.report;
  }finally{lock.releaseLock()}
}
/** Deliberately requires a future v2 API, explicit queue verification, and owner execution.
 * Any failure after mutation leaves schema version in migration state, blocking old API.
 * The verified backup is retained; no automatic overwrite or queue deletion.
 */
function kurashiApplySchemaV2(){
  if(typeof kurashiSchemaForVersion_!=='function'||!kurashiV2Eq_(kurashiSchemaForVersion_('2'),KURASHI_V2_TARGET))throw Error('V2_API_NOT_INSTALLED');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const book=kurashiV2TrialBook_(),p=PropertiesService.getScriptProperties();
    if(p.getProperty('KURASHI_V2_DEPLOYMENT_VERIFIED')!=='yes')throw Error('V2_DEPLOYMENT_VERIFICATION_REQUIRED');
    if(p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('NOT_SCHEMA_V1');
    if(p.getProperty('KURASHI_V2_DEVICE_QUEUES_VERIFIED')!=='yes')throw Error('DEVICE_QUEUE_VERIFICATION_REQUIRED');
    const before=kurashiV2Capture_(book),duplicates=kurashiV2DuplicateItems_(before);
    if(duplicates.duplicateGroups){
      console.log('SCHEMA_V2_DUPLICATE_ITEMS '+JSON.stringify(duplicates));
      throw Error('DUPLICATE_ITEM_LABEL');
    }
    const plan=kurashiPlanSchemaV2_(before,d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
    const backup=book.copy('くらしストック_試作_スキーマv2移行前_'+new Date().toISOString());
    if(backup.getId()===book.getId()||!kurashiV2Eq_(kurashiV2Capture_(backup),before))throw Error('BACKUP_VERIFICATION_FAILED');
    p.setProperty('KURASHI_V2_BACKUP_ID',backup.getId());
    p.setProperty('KURASHI_SCHEMA_VERSION','2-migrating');
    for(const [table,values] of Object.entries(plan.tables)){
      const sheet=book.getSheetByName(table),headers=values[0],old=KURASHI_V2_SOURCE[table];
      for(let i=old.length-1;i>=0;i--)if(!headers.includes(old[i]))sheet.deleteColumn(i+1);
      if(values.length>1){
        headers.forEach((key,i)=>{
          if((table==='records'&&key==='record_date')||KURASHI_V2_TIMESTAMPS.includes(key))
            sheet.getRange(2,i+1,values.length-1,1).setNumberFormat('@');
        });
        // Only name and dates require data writes; all other columns retain
        // original values and formats, including the completed journal JSON.
        headers.forEach((key,i)=>{
          if((table==='household_items'&&key==='name')||(table==='records'&&key==='record_date')||KURASHI_V2_TIMESTAMPS.includes(key))
            sheet.getRange(2,i+1,values.length-1,1).setValues(values.slice(1).map(row=>[row[i]]));
        });
      }
    }
    for(const table of ['users','categories'])book.deleteSheet(book.getSheetByName(table));
    SpreadsheetApp.flush();
    const after=kurashiV2Capture_(book);
    for(const [table,values] of Object.entries(plan.tables)){
      if(!after[table]||!kurashiV2Eq_(after[table].values,values)||after[table].formulas.some(row=>row.some(Boolean)))
        throw Error('VERIFY_FAILED:'+table);
    }
    if(after.users||after.categories)throw Error('RETIRED_TABLE_PRESENT');
    for(const [table,value] of Object.entries(before)){
      if(!KURASHI_V2_SOURCE[table]&&!kurashiV2Eq_(after[table],value))throw Error('UNEXPECTED_CHANGE:'+table);
    }
    p.deleteProperty('KURASHI_V2_DEVICE_QUEUES_VERIFIED');
    p.deleteProperty('KURASHI_V2_DEPLOYMENT_VERIFIED');
    p.setProperty('KURASHI_SCHEMA_VERSION','2');
    const report={status:'SCHEMA_V2_READY',backupVerified:true,...plan.report};
    console.log(JSON.stringify(report));return report;
  }finally{lock.releaseLock()}
}

/** Read-only prepared-operation comparison for the v1 production or trial
 * workbook. Reports column names and comparison outcomes, never row values,
 * operation IDs, or receipt contents. Does not retry or modify any journal.
 */
function kurashiRecoveryCompare_(source,calendarDay){
  const rows={};
  for(const [table,t] of Object.entries(source)){
    if(!KURASHI_V2_SOURCE[table])continue;
    const head=t.values[0],expected=KURASHI_V2_SOURCE[table];
    if(!kurashiV2Eq_(head,expected)&&!(table==='record_items'&&kurashiV2Eq_(head,expected.slice(0,14))))
      throw Error('SCHEMA_MISMATCH:'+table);
    rows[table]={head,entries:t.values.slice(1).map(r=>Object.fromEntries(head.map((k,i)=>[k,r[i]])))};
  }
  if(!rows.processed_operations||!rows.change_log)throw Error('JOURNAL_MISSING');
  const pending=[],statuses={};
  for(const row of rows.processed_operations.entries){
    const plan=JSON.parse(String(row.result));
    statuses[plan.status]=(statuses[plan.status]||0)+1;
    if(plan.status==='prepared')pending.push({row,plan});
  }
  const reports=pending.map(({row,plan})=>{
    const comparisons=[];
    function check(table,before,after){
      if(!after||!rows[table])throw Error('INVALID_PLAN:'+table);
      const {head,entries}=rows[table],id=head[0];
      if(!after[id]||(before&&String(before[id])!==String(after[id])))throw Error('INVALID_PLAN_ID:'+table);
      const matches=entries.filter(x=>String(x[id])===String(after[id]));
      if(matches.length!==1){
        comparisons.push({table,state:matches.length?'duplicate':before?'missing-update':'not-written'});return;
      }
      const actual=matches[0];
      function differences(expected,normalize){
        if(!expected)return null;
        return head.filter(key=>{
          const a=actual[key]??'',b=expected[key]??'';
          if(!normalize)return String(a)!==String(b);
          try{return String(kurashiV2Date_(table,key,a,calendarDay))!==String(kurashiV2Date_(table,key,b,calendarDay));}
          catch(_){return true}
        });
      }
      const rawBefore=differences(before,false),rawAfter=differences(after,false),
        normalizedBefore=differences(before,true),normalizedAfter=differences(after,true);
      comparisons.push({table,state:!normalizedAfter.length?'after':normalizedBefore&&!normalizedBefore.length?'before':'conflict',
        rawBefore,rawAfter,normalizedBefore,normalizedAfter});
    }
    const one={
      'item.create':'household_items','item.update':'household_items','product.create':'products','product.update':'products',
      'store.create':'retail_chains','store.rename':'retail_chains','store.delete':'retail_chains','store.alias.upsert':'retail_chains',
      'alias.upsert':'receipt_name_mappings','alias.link':'receipt_name_mappings','record.item.link':'record_items'
    };
    if(one[plan.action])check(one[plan.action],plan.before,plan.entity);
    else if(['item.reorder','product.reorder'].includes(plan.action)){
      if(!Array.isArray(plan.before)||!Array.isArray(plan.entities)||plan.before.length!==plan.entities.length)throw Error('INVALID_REORDER_PLAN');
      const table=plan.action==='item.reorder'?'household_items':'products';
      const id=rows[table].head[0];
      for(const after of plan.entities){
        const before=plan.before.find(x=>String(x[id])===String(after[id]));
        if(!before)throw Error('REORDER_BEFORE_MISSING');
        check(table,before,after);
      }
    }else if(['record.create','record.update','record.delete'].includes(plan.action)){
      check('records',plan.beforeRecord,plan.record);
      if((plan.beforeItems||[]).length!==(plan.expiredItems||[]).length)throw Error('INVALID_RECORD_PLAN');
      for(let i=0;i<(plan.beforeItems||[]).length;i++)check('record_items',plan.beforeItems[i],plan.expiredItems[i]);
      for(const after of plan.aliases||[])check('receipt_name_mappings',null,after);
      for(const change of plan.aliasUpdates||[])check('receipt_name_mappings',change.before,change.after);
      for(const after of plan.items||[])check('record_items',null,after);
    }else throw Error('UNKNOWN_ACTION');
    const logs=rows.change_log.entries.filter(x=>String(x.change_id)===String(row.operation_id));
    return {action:plan.action,comparisons,changeLogMatches:logs.length,
      changeLogSequenceMatches:logs.length===1&&Number(logs[0].sequence_no)===Number(plan.sequence_no),
      changeLogHouseholdMatches:logs.length===1&&String(logs[0].household_id)===String(row.household_id),
      changeLogActionMatches:logs.length===1&&logs[0].action===plan.action};
  });
  return {statuses,pending:reports};
}
function kurashiInspectPreparedOperations(){
  const allowed=[KURASHI_V2_TRIAL_SCRIPT,'1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn'];
  if(!allowed.includes(ScriptApp.getScriptId()))throw Error('WRONG_SCRIPT');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
    if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_WORKBOOK');
    const book=SpreadsheetApp.openById(id);
    const result=kurashiRecoveryCompare_(kurashiV2Capture_(book),d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
    console.log('PREPARED_RECOVERY_REPORT '+JSON.stringify(result));return result;
  }finally{lock.releaseLock()}
}

/** Owner entrypoint: all trial devices must have no pending operations and
 * be closed. Verify the public API and client before changing any data. */
function kurashiApplySchemaV2AfterQueueCheck(){
  kurashiV2TrialBook_();
  const p=PropertiesService.getScriptProperties();
  if(p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('NOT_SCHEMA_V1');
  const endpoint='https://script.google.com/macros/s/AKfycbwn-SfXqRBIjJWVUUIKEsJuaUR6DLAEWbMVR-_rEB3iVZy2zi0ZNSA7JjNmyykvKjvdoQ/exec';
  const response=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'text/plain;charset=utf-8',payload:JSON.stringify({action:'bootstrap',payload:{},client_schema_version:2}),followRedirects:true,muteHttpExceptions:true});
  if(response.getResponseCode()!==200)throw Error('TRIAL_DEPLOYMENT_NOT_REACHABLE');
  const result=JSON.parse(response.getContentText());
  if(!result.ok||result.data.schema_version!==1||!result.data.supported_schema_versions?.includes(2)||!result.data.household_flat_ready)
    throw Error('TRIAL_DEPLOYMENT_NOT_V2_READY');
  const prefix='https://tokky0117.github.io/household-pwa/previews/preview-v99-household-first/';
  const query='?schema-check='+Date.now();
  const app=UrlFetchApp.fetch(prefix+'app.js'+query,{muteHttpExceptions:true});
  const client=UrlFetchApp.fetch(prefix+'live-client.js'+query,{muteHttpExceptions:true});
  if(app.getResponseCode()!==200||client.getResponseCode()!==200||
     !app.getContentText().includes("const APP_VERSION='0.99.44';")||
     !client.getContentText().includes('client_schema_version:2')||
     !client.getContentText().includes('const isV2='))
    throw Error('TRIAL_PAGES_NOT_V2_READY');
  p.setProperty('KURASHI_V2_DEVICE_QUEUES_VERIFIED','yes');
  p.setProperty('KURASHI_V2_DEPLOYMENT_VERIFIED','yes');
  try{return kurashiApplySchemaV2()}
  finally{
    p.deleteProperty('KURASHI_V2_DEVICE_QUEUES_VERIFIED');
    p.deleteProperty('KURASHI_V2_DEPLOYMENT_VERIFIED');
  }
}


/** Trial-only owner entrypoint. Run after all trial devices have synchronized
 * and closed. Both backups are created and verified under the same script lock
 * as the physical schema migration. No receipt or property values are logged.
 * For an interrupted migration, verify the original backup instead of backing
 * up a half-migrated workbook. Existing completed migrations are read-only.
 */
function kurashiMigrateTrialPricingAfterQueueCheck(){
 const trial=kurashiV2TrialBook_();
 return kurashiPricingMigration_(true,(book,props,version,state)=>{
  if(book.getId()!==trial.getId())throw Error('WRONG_TRIAL_WORKBOOK');
  const markerKey='KURASHI_PRICING_BACKUP';
  const canonical=x=>JSON.stringify(x);
  const snapshot=kurashiV2Capture_(book);
  if(version==='2-sync-owner'){
   const propertyValues=props.getProperties();
   const stamp=new Date().toISOString();
   const backup=book.copy('くらしストック_試作_価格情報移行前_'+stamp);
   if(backup.getId()===book.getId()||!kurashiV2Eq_(kurashiV2Capture_(backup),snapshot))
    throw Error('PRICING_WORKBOOK_BACKUP_VERIFICATION_FAILED');
   // Script properties may contain credentials. Do not put them in a sheet
   // that may be shared with household members. Keep a separate Drive file.
   const payload=canonical(propertyValues);
   const file=DriveApp.createFile('くらしストック_試作_価格情報移行前_設定_'+stamp+'.json',payload,MimeType.PLAIN_TEXT);
   if(file.getSharingAccess()!==DriveApp.Access.PRIVATE)file.setSharing(DriveApp.Access.PRIVATE,DriveApp.Permission.NONE);
   if(file.getSharingAccess()!==DriveApp.Access.PRIVATE||
      file.getBlob().getDataAsString('UTF-8')!==payload||
      canonical(Object.entries(props.getProperties()).sort())!==canonical(Object.entries(propertyValues).sort()))
    throw Error('PRICING_PROPERTIES_BACKUP_VERIFICATION_FAILED');
   props.setProperty(markerKey,canonical({version:1,workbookId:book.getId(),
    backupId:backup.getId(),propertiesFileId:file.getId(),sequence:state.committed_sequence}));
   return true;
  }
  if(version!=='2-sync-owner-pricing-migrating')throw Error('PRICING_BACKUP_STATE_INVALID');
  let marker,originalProps;
  try{marker=JSON.parse(props.getProperty(markerKey));
   originalProps=JSON.parse(DriveApp.getFileById(marker.propertiesFileId).getBlob().getDataAsString('UTF-8'));
  }catch(_){throw Error('PRICING_ORIGINAL_BACKUP_REQUIRED')}
  if(marker.version!==1||marker.workbookId!==book.getId()||marker.backupId===book.getId()||
     marker.sequence!==state.committed_sequence||
     originalProps.SPREADSHEET_ID!==book.getId()||originalProps.KURASHI_SCHEMA_VERSION!=='2-sync-owner')
   throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
  const original=kurashiV2Capture_(SpreadsheetApp.openById(marker.backupId));
  if(Object.keys(original).sort().join('|')!==Object.keys(snapshot).sort().join('|'))
   throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
  for(const [name,before] of Object.entries(original)){
   const current=snapshot[name],width=before.values[0].length;
   const expected=KURASHI_OWNER_SCHEMA[name],next=KURASHI_PRICING_SCHEMA[name];
   if(current.values.length!==before.values.length||current.formulas.length!==before.formulas.length)
    throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
   if(!expected||expected.length===next.length){
    if(!kurashiV2Eq_(current,before))throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
    continue;
   }
   if(!kurashiV2Eq_(current.values.map(row=>row.slice(0,width)),before.values)||
      !kurashiV2Eq_(current.formulas.map(row=>row.slice(0,width)),before.formulas)||
      current.values.slice(1).some(row=>row.slice(width).some(v=>v!==''&&v!==null))||
      current.formulas.some(row=>row.slice(width).some(Boolean)))
    throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
  }
  const ignored=new Set([markerKey,'KURASHI_SCHEMA_VERSION',KURASHI_SYNC_STATE_]);
  const stable=p=>Object.fromEntries(Object.keys(p).filter(k=>!ignored.has(k)).sort().map(k=>[k,p[k]]));
  if(canonical(stable(originalProps))!==canonical(stable(props.getProperties())))
   throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
  const beforeState=JSON.parse(originalProps[KURASHI_SYNC_STATE_]);
  const stableState=v=>Object.fromEntries(Object.keys(v).filter(k=>!['generation_id','delta_floor'].includes(k)).sort().map(k=>[k,v[k]]));
  if(canonical(stableState(beforeState))!==canonical(stableState(state)))
   throw Error('PRICING_ORIGINAL_BACKUP_MISMATCH');
  return true;
 });
}
