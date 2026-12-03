/** Production v2 preflight: pure planning only. Shared planner copied from the verified trial migration. */
const KURASHI_PROD_V2_PLAN_SOURCE = {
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
const KURASHI_PROD_V2_PLAN_TARGET = {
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
const KURASHI_PROD_V2_PLAN_TIMESTAMPS = ['created_at','updated_at','deleted_at','occurred_at','processed_at'];
const kurashiProdV2PlanEq_=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function kurashiProdV2PlanDate_(table,key,value,calendarDay){
  if(value==='')return value;
  const purchase=table==='records'&&key==='record_date';
  if(!purchase&&!KURASHI_PROD_V2_PLAN_TIMESTAMPS.includes(key))return value;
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
function kurashiProdV2PlanItemLabel_(row){
  return String(row.name)+(row.sub_name?' ／ '+row.sub_name:'');
}
function kurashiProdV2PlanItemKey_(row){
  return kurashiProdV2PlanItemLabel_(row).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
}
function kurashiProdV2PlanDuplicateItems_(source){
  const get=table=>{
    const values=source[table]?.values,headers=KURASHI_PROD_V2_PLAN_SOURCE[table];
    if(!values||!kurashiProdV2PlanEq_(values[0],headers))throw Error('SCHEMA_MISMATCH:'+table);
    return values.slice(1).map((v,i)=>({...Object.fromEntries(headers.map((k,j)=>[k,v[j]])),sheetRow:i+2}));
  };
  const products=get('products'),details=get('record_items'),records=get('records');
  const activeRecordIds=new Set(records.filter(r=>!r.deleted_at).map(r=>String(r.record_id)));
  const groups=new Map();
  for(const row of get('household_items')){
    if(row.deleted_at)continue;
    const key=kurashiProdV2PlanItemKey_(row),group=groups.get(key)||[];
    group.push(row);groups.set(key,group);
  }
  const duplicates=[...groups.entries()].filter(([,rows])=>rows.length>1).map(([key,rows])=>({
    normalizedLabel:key,items:rows.map(row=>{
      const linked=products.filter(p=>String(p.household_item_id)===String(row.household_item_id));
      const ids=new Set(linked.map(p=>String(p.product_id)));
      const history=details.filter(d=>ids.has(String(d.linked_product_id)));
      return {row:row.sheetRow,id:row.household_item_id,name:row.name,subName:row.sub_name,
        mergedName:kurashiProdV2PlanItemLabel_(row),category:row.category_id,hidden:row.is_hidden,
        inStock:row.in_stock,sortOrder:row.sort_order,version:row.version,
        linkedProducts:linked.map(p=>({id:p.product_id,name:p.name,deleted:!!p.deleted_at})),
        historyLines:history.length,activeHistoryLines:history.filter(d=>!d.deleted_at&&activeRecordIds.has(String(d.record_id))).length};
    })
  }));
  return {duplicateGroups:duplicates.length,duplicateItems:duplicates.reduce((n,g)=>n+g.items.length,0),duplicates};
}
function kurashiProdV2PlanSchema_(source,calendarDay){
  const result={},names=new Set();let merged=0,dates=0;
  const rows={};
  for(const [table,headers] of Object.entries(KURASHI_PROD_V2_PLAN_SOURCE)){
    const t=source[table];
    if(!t||!kurashiProdV2PlanEq_(t.values[0],headers))throw Error('SCHEMA_MISMATCH:'+table);
    if(t.formulas.some(row=>row.some(Boolean)))throw Error('FORMULAS_REQUIRE_REVIEW:'+table);
    if(t.values.some(row=>row.length!==headers.length))throw Error('ROW_WIDTH:'+table);
    rows[table]=t.values.slice(1).map(row=>Object.fromEntries(headers.map((k,i)=>[k,row[i]])));
  }
  for(const row of rows.processed_operations){
    let plan;try{plan=JSON.parse(String(row.result))}catch(_){throw Error('INVALID_JOURNAL')}
    if(!plan||plan.status!=='completed')throw Error('UNFINISHED_JOURNAL');
  }
  const ids={};
  for(const [table,headers] of Object.entries(KURASHI_PROD_V2_PLAN_TARGET)){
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
  for(const [table,headers] of Object.entries(KURASHI_PROD_V2_PLAN_TARGET)){
    result[table]=[headers,...rows[table].map(row=>{
      if(table==='household_items'){
        const name=kurashiProdV2PlanItemLabel_(row);
        if(!name.trim()||name.length>80||/^[=+@-]/.test(name)||/[\x00-\x1f\x7f<>]/.test(name))throw Error('ITEM_NAME_REQUIRES_REVIEW');
        const normalized=kurashiProdV2PlanItemKey_(row);
        if(!row.deleted_at&&names.has(normalized))throw Error('DUPLICATE_ITEM_LABEL');
        if(!row.deleted_at)names.add(normalized);
        if(row.sub_name)merged++;
        row.name=name;
      }
      return headers.map(key=>{
        const value=kurashiProdV2PlanDate_(table,key,row[key],calendarDay);
        if(value!==row[key])dates++;
        return value;
      });
    })];
  }
  return {tables:result,report:{tables:Object.keys(result).length,columns:Object.values(result).reduce((n,r)=>n+r[0].length,0),
    mergedNames:merged,normalizedDates:dates,recordTypes,rows:Object.fromEntries(Object.entries(result).map(([k,v])=>[k,v.length-1]))}};
}

/** Production-only planning. No writes; refuses unexpected journal states. */
function kurashiPlanProductionV2_(source,day){
 const s=Object.fromEntries(Object.entries(source).map(([k,t])=>[k,{values:t.values.map(r=>r.slice()),formulas:t.formulas.map(r=>r.slice())}]));
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const fail=x=>{throw Error(x)};
 for(const [k,h] of Object.entries(KURASHI_PROD_V2_PLAN_SOURCE)){
  const t=s[k];if(!t||t.formulas.some(r=>r.some(Boolean)))fail('INVALID_SOURCE:'+k);
  const old=k==='record_items'?h.slice(0,14):h;
  if(!eq(t.values[0],old)&&!eq(t.values[0],h))fail('SCHEMA_MISMATCH:'+k);
  if(t.values.some(r=>r.length!==t.values[0].length))fail('ROW_WIDTH:'+k);
  if(k==='record_items'&&t.values[0].length===14){
   t.values[0]=h.slice();for(const r of t.values.slice(1))r.push('','');
   t.formulas=t.values.map(r=>r.map(()=> ''));
  }
 }
 const entries=k=>s[k].values.slice(1).map((r,i)=>({i:i+1,v:Object.fromEntries(s[k].values[0].map((h,j)=>[h,r[j]]))}));
 const journal=entries('processed_operations');
 const ids=new Set();
 for(const {v} of journal){
  if(!v.operation_id||ids.has(String(v.operation_id)))fail('DUPLICATE_OPERATION');
  ids.add(String(v.operation_id));
 }
 const prepared=journal.filter(({v})=>JSON.parse(String(v.result)).status==='prepared');
 if(prepared.length!==1||journal.some(({v})=>!['prepared','completed'].includes(JSON.parse(String(v.result)).status)))fail('UNEXPECTED_JOURNAL');
 const {i:ji,v:j}=prepared[0],p=JSON.parse(String(j.result));
 if(p.action!=='record.delete'||!p.beforeRecord||!p.record||!Array.isArray(p.beforeItems)||!Array.isArray(p.expiredItems)||p.beforeItems.length!==p.expiredItems.length||!Array.isArray(p.items)||p.items.length||!Array.isArray(p.aliases)||p.aliases.length||!Array.isArray(p.aliasUpdates)||p.aliasUpdates.length)fail('UNEXPECTED_DELETE_PLAN');
 const rid=String(p.record.record_id),hid=String(j.household_id),op=String(j.operation_id);
 if(!rid||!hid||!op||!/^[a-f0-9]{64}$/i.test(String(j.request_hash))||String(p.beforeRecord.household_id)!==hid||String(p.record.household_id)!==hid||!p.updated_at||!Number.isSafeInteger(p.sequence_no)||p.sequence_no<1)fail('INVALID_DELETE_PLAN');
 const date=(k,h,v)=>kurashiProdV2PlanDate_(k,h,v??'',day);
 const equal=(k,h,a,b)=>String(date(k,h,a))===String(date(k,h,b));
 const updates=[];
 function transition(k,b,a){
  const h=KURASHI_PROD_V2_PLAN_SOURCE[k],id=h[0];
  if(!b[id]||String(b[id])!==String(a[id])||b.deleted_at||!a.deleted_at||Number(a.version)!==Number(b.version)+1||!equal(k,'deleted_at',a.deleted_at,p.updated_at)||!equal(k,'updated_at',a.updated_at,p.updated_at))fail('INVALID_TRANSITION:'+k);
  if(h.some(x=>!['deleted_at','updated_at','version'].includes(x)&&!equal(k,x,b[x],a[x])))fail('NON_DELETE_CHANGE:'+k);
  const found=entries(k).filter(x=>String(x.v[id])===String(b[id]));
  if(found.length!==1||!h.every(x=>equal(k,x,found[0].v[x],b[x])))fail('ROW_NOT_BEFORE:'+k);
  updates.push({table:k,index:found[0].i,after:h.map(x=>date(k,x,a[x]))});
 }
 const active=entries('record_items').filter(x=>String(x.v.record_id)===rid&&!x.v.deleted_at).map(x=>String(x.v.record_item_id)).sort();
 const planned=p.beforeItems.map(x=>String(x.record_item_id)).sort();
 if(!eq(active,planned)||new Set(planned).size!==planned.length||p.beforeItems.some(x=>String(x.record_id)!==rid)||p.expiredItems.some(x=>String(x.record_id)!==rid))fail('ACTIVE_LINES_MISMATCH');
 transition('records',p.beforeRecord,p.record);
 p.beforeItems.forEach((b,i)=>transition('record_items',b,p.expiredItems[i]));
 const logs=entries('change_log'),seq=logs.filter(x=>String(x.v.household_id)===hid).map(x=>Number(x.v.sequence_no));
 if(logs.some(x=>String(x.v.change_id)===op)||seq.some(x=>!Number.isSafeInteger(x)||x<1)||Math.max(0,...seq)+1!==p.sequence_no)fail('CHANGE_LOG_CONFLICT');
 for(const x of updates)s[x.table].values[x.index]=x.after;
 const log={change_id:op,sequence_no:p.sequence_no,household_id:hid,entity_type:'records',entity_id:rid,action:p.action,occurred_at:p.updated_at};
 s.change_log.values.push(KURASHI_PROD_V2_PLAN_SOURCE.change_log.map(k=>log[k]));
 s.change_log.formulas.push(KURASHI_PROD_V2_PLAN_SOURCE.change_log.map(()=> ''));
 const complete={status:'completed',action:p.action,record:p.record,items:[],aliases:[],sequence_no:p.sequence_no};
 // Keep the operation ID and request hash byte-for-byte; only complete its result.
 s.processed_operations.values[ji]=KURASHI_PROD_V2_PLAN_SOURCE.processed_operations.map(k=>k==='result'?JSON.stringify(complete):k==='processed_at'?p.updated_at:j[k]);
 const migration=kurashiProdV2PlanSchema_(s,day);
 return {recovered:s,migration,report:{action:p.action,recordRows:1,itemRows:p.beforeItems.length,journalCompleted:1,changeLogAppended:1,...migration.report}};
}
function kurashiPreflightProductionV2(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_PRODUCTION_WORKBOOK');
  const book=SpreadsheetApp.openById(id),source={};
  for(const k of Object.keys(KURASHI_PROD_V2_PLAN_SOURCE)){
   const sheet=book.getSheetByName(k);if(!sheet)throw Error('MISSING_TABLE:'+k);
   const r=sheet.getDataRange();source[k]={values:r.getValues(),formulas:r.getFormulas()};
  }
  const result=kurashiPlanProductionV2_(source,d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd')).report;
  console.log('PRODUCTION_V2_PREFLIGHT '+JSON.stringify(result));return result;
 }finally{lock.releaseLock()}
}
