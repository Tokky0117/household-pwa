/** Production schema v1 read-only recovery diagnosis.
 * No Sheets writes, property writes, deployment changes, or journal retries.
 * Install as a separate temporary editor file only with owner approval.
 * Execute kurashiInspectProductionV2ReadOnly; share only its summary log.
 */
const KURASHI_PROD_DIAG_SOURCE = {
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
const KURASHI_PROD_DIAG_TIMESTAMPS = ['created_at','updated_at','deleted_at','occurred_at','processed_at'];
const kurashiProdDiagEq_=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function kurashiProdDiagDate_(table,key,value,calendarDay){
  if(value==='')return value;
  const purchase=table==='records'&&key==='record_date';
  if(!purchase&&!KURASHI_PROD_DIAG_TIMESTAMPS.includes(key))return value;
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
function kurashiProdDiagCompare_(source,calendarDay){
  const rows={};
  for(const [table,t] of Object.entries(source)){
    if(!KURASHI_PROD_DIAG_SOURCE[table])continue;
    const head=t.values[0],expected=KURASHI_PROD_DIAG_SOURCE[table];
    if(!kurashiProdDiagEq_(head,expected)&&!(table==='record_items'&&kurashiProdDiagEq_(head,expected.slice(0,14))))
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
          try{return String(kurashiProdDiagDate_(table,key,a,calendarDay))!==String(kurashiProdDiagDate_(table,key,b,calendarDay));}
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

function kurashiInspectProductionV2ReadOnly(){
  if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
    if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('WRONG_PRODUCTION_WORKBOOK');
    const book=SpreadsheetApp.openById(id);
    // Read active tables only. Archived sheets are counted, never loaded.
    const source={};
    for(const [name,head] of Object.entries(KURASHI_PROD_DIAG_SOURCE)){
      const sheet=book.getSheetByName(name);
      if(!sheet)throw Error('MISSING_ACTIVE_TABLE:'+name);
      const range=sheet.getDataRange();
      source[name]={values:range.getValues(),formulas:range.getFormulas()};
      if(source[name].formulas.some(row=>row.some(Boolean)))throw Error('FORMULAS_REQUIRE_REVIEW:'+name);
    }
    const result=kurashiProdDiagCompare_(source,d=>Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
    const dates=source.records.values.slice(1).map(row=>row[source.records.values[0].indexOf('record_date')]);
    const dateStorage={calendar:0,dateObject:0,isoTimestamp:0,invalid:0};
    for(const d of dates){
      try{
        if(!d)throw Error('EMPTY_DATE');
        kurashiProdDiagDate_('records','record_date',d,t=>Utilities.formatDate(t,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'));
        if(Object.prototype.toString.call(d)==='[object Date]')dateStorage.dateObject++;
        else if(/^\d{4}-\d{2}-\d{2}$/.test(d))dateStorage.calendar++;
        else dateStorage.isoTimestamp++;
      }catch(_){dateStorage.invalid++}
    }
    const labelCounts=new Map(),headers=source.household_items.values[0];
    for(const row of source.household_items.values.slice(1)){
      if(row[headers.indexOf('deleted_at')])continue;
      const name=String(row[headers.indexOf('name')]),sub=row[headers.indexOf('sub_name')];
      const key=(name+(sub?' ／ '+sub:'')).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
      labelCounts.set(key,(labelCounts.get(key)||0)+1);
    }
    const report={mode:'READ_ONLY',activeTables:Object.keys(source).length,activeColumns:Object.values(source).reduce((n,t)=>n+t.values[0].length,0),
      otherSheets:book.getSheets().length-Object.keys(source).length,dateStorage,
      duplicateGroups:[...labelCounts.values()].filter(n=>n>1).length,...result};
    console.log('PRODUCTION_V2_READONLY '+JSON.stringify(report));return report;
  }finally{lock.releaseLock()}
}
