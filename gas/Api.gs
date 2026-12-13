/**
 * くらしストック - 新しい家庭データ用の最小API（初期段階）
 * 新規GASの Setup.gs と同じプロジェクトに配置する。
 * 対応: bootstrap / item.* / product.* / product.reorder / store.create
 *       record.create / record.update / record.delete / record.item.link / alias.upsert
 *       store.alias.upsert (existing retail_chains.aliases), optional product.household_item_id
 * レシート親・明細の複数行更新と商品別名は既存操作ジャーナルで保存・再送復旧する。
 * 商品の並び替えは、関連商品の更新前に全行を処理履歴へ記録してから実行する。
 */
// Existing shared-household access model; no unused Google-auth table.
let kurashiMigrationSchema_ = null;
let kurashiPricingMigrationLayout_ = null;
function kurashiSchemaVersion_(){return kurashiMigrationSchema_||String(PropertiesService.getScriptProperties().getProperty('KURASHI_SCHEMA_VERSION')||'')}
function kurashiSchemaForVersion_(version){
  if(String(version)==='2')return KURASHI_NEW_SCHEMA;
  if(String(version)==='2-sync')return KURASHI_SYNC_SCHEMA;
  if(String(version)==='2-sync-owner')return KURASHI_OWNER_SCHEMA;
  if(String(version)==='2-sync-owner-pricing')return KURASHI_PRICING_SCHEMA;
  if(String(version)==='2-sync-owner-pricing-migrating'&&kurashiMigrationSchema_===version&&kurashiPricingMigrationLayout_)return kurashiPricingMigrationLayout_;
  kurashiFail_('SCHEMA_CUTOVER_REQUIRED','データ構造の切替中です');
}
function kurashiSchema_(){
 if(kurashiBundle_?.schema)return kurashiBundle_.schema;
 const schema=kurashiSchemaForVersion_(kurashiSchemaVersion_());
 if(kurashiBundle_)kurashiBundle_.schema=schema;
 return schema;
}
// Old completed journal results may contain retired columns. Preserve the
// original journal and request digest, projecting only the response.
function kurashiReplay_(table,plan){
  const result={...plan};
  const convert=row=>{
    const value=table==='household_items'?{...row,name:String(row.name)+(row.sub_name?' ／ '+row.sub_name:'')}:row;
    return Object.fromEntries(kurashiSchema_()[table].filter(k=>k!=='cleanup_after'&&Object.prototype.hasOwnProperty.call(value,k)).map(k=>[k,value[k]]));
  };
  if(result.entity)result.entity=convert(result.entity);
  if(Array.isArray(result.entities))result.entities=result.entities.map(convert);
  delete result.before;delete result.category_id;
  return kurashiPublic_(result);
}

function doGet() {
  return kurashiReply_({ok:false,error:{code:'POST_ONLY',message:'POSTのみ利用できます'}});
}

function doPost(e) {
  try {
    const input = JSON.parse(String(e && e.postData && e.postData.contents || ''));
    if (!input || typeof input !== 'object' || Array.isArray(input))
      kurashiFail_('BAD_REQUEST','入力形式が不正です');
    if(Number(input.client_schema_version)!==2||
       (input.action!=='bootstrap'&&Number(input.schema_version)!==2))
      kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','アプリを更新してください。未反映の操作は保持されています');
    const user=kurashiTemporaryHousehold_();
    const action = String(input.action || '');
    const payload = input.payload === undefined ? {} : input.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      kurashiFail_('BAD_REQUEST','入力内容が不正です');
    // Cursor is an envelope field, never part of the immutable operation
    // payload/hash. Validate it before dispatching any mutation.
    const cursor=input.sync_cursor;
    if(cursor!==undefined){
      if(action==='bootstrap'||action.startsWith('sync.')||!kurashiValidDeltaCursor_(cursor))
        kurashiFail_('BAD_REQUEST','同期の形式が不正です');
    }
    if (action === 'bootstrap'){
      if(Object.keys(payload).some(k=>k!=='cleanup_unused_products')||
         ('cleanup_unused_products'in payload&&typeof payload.cleanup_unused_products!=='boolean'))
        kurashiFail_('BAD_REQUEST','同期の形式が不正です');
      if(input.snapshot_protocol===1&&input.compact_snapshot===true)
       return kurashiReply_({ok:true,data:kurashiBootstrap_(user,payload.cleanup_unused_products===true,true)});
      if(input.snapshot_protocol===1){
       const manifest=kurashiSnapshotManifest_(user,payload.cleanup_unused_products===true);
       if(manifest)return kurashiReply_({ok:true,data:manifest});
      }
      return kurashiReply_({ok:true,data:kurashiBootstrap_(user,payload.cleanup_unused_products===true)});
    }
    if(action==='sync.snapshot.page'||action==='sync.delta.page'){
      if(input.operation_id)kurashiFail_('BAD_REQUEST','同期の形式が不正です');
      return kurashiReply_({ok:true,data:action==='sync.snapshot.page'?kurashiSnapshotPage_(user,payload):kurashiDeltaPage_(user,payload)});
    }
    if(action==='sync.delta'){
      if(input.operation_id)kurashiFail_('BAD_REQUEST','同期の形式が不正です');
      const {cleanup_unused_products:cleanup,...cursor}=payload;
      if(cleanup!==undefined&&typeof cleanup!=='boolean')kurashiFail_('BAD_REQUEST','同期の形式が不正です');
      return kurashiReply_({ok:true,data:kurashiDelta_(user,cursor,cleanup===true)});
    }
    if(action==='sync.recover'){
      if(Object.keys(payload).length||input.operation_id)kurashiFail_('BAD_REQUEST','復旧要求が不正です');
      return kurashiReply_({ok:true,data:kurashiRecoverPrepared_(user)});
    }
    if(cursor===undefined)return kurashiReply_({ok:true,data:kurashiDispatchOperation_(user,action,payload,input.operation_id,input.product_validation_version===1)});
    return kurashiReply_({ok:true,data:kurashiBundledWrite_(user,action,payload,input.operation_id,cursor,input.product_validation_version===1)});

  } catch (err) {
    return kurashiReply_({ok:false,error:{
      code:err && err.kurashiCode || 'SERVER_ERROR',
      message:err && err.kurashiCode ? err.message : '処理できませんでした'
    }});
  }
}
// Request-local only. Do not cache sheet data or lock ownership across requests.
let kurashiBundle_=null;
function kurashiBundledWrite_(user,action,payload,id,cursor,strictProduct=false){
 const lock=LockService.getScriptLock(),start=Date.now();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 const acquired=Date.now(),ctx={depth:0,book:null,sheets:new Map(),schema:null,lastCommit:null};
 kurashiBundle_=ctx;
 let saved=null,deltaEnd=null,syncStatus='not_started';
 try{
  const result=kurashiDispatchOperation_(user,action,payload,id,strictProduct);
  saved=Date.now();
  // The durable commit is already complete. Read failure is not a write rejection.
  let sync;
  try{sync=kurashiDelta_(user,cursor)}catch(_){sync={status:'retry_required'}}
  deltaEnd=Date.now();
  let data={...result,sync};
  if(kurashiUtf8Size_(JSON.stringify({ok:true,data}))>800000)
   data={...result,sync:{status:'range_too_large'}};
  syncStatus=data.sync.status;
  return data;
 }finally{
  kurashiBundle_=null;
  kurashiReleaseLock_(lock);
  // No IDs, product names, request bodies, or other household data.
  try{console.log('SYNC_WRITE_TIMING '+JSON.stringify({
   action,lock_ms:acquired-start,save_ms:saved===null?null:saved-acquired,
   delta_ms:deltaEnd===null?null:deltaEnd-saved,total_ms:Date.now()-start,sync_status:syncStatus
  }))}catch(_){}
 }
}
function kurashiDispatchOperation_(user,action,payload,operationId,strictProduct=false){
    if (action === 'item.create' || action === 'item.update')
      return kurashiSaveItem_(user,action,payload,operationId);
    if (action === 'item.reorder')
      return kurashiReorderItems_(user,payload,operationId);
    if (action === 'item.stock.bulk')
      return kurashiStockBulk_(user,payload,operationId);
    if (action === 'product.create' || action === 'product.update')
      return kurashiSaveProduct_(user,action,payload,operationId,strictProduct);
    // Accept durable requests from older clients; new clients send only
    // an idle bootstrap flag. Batch operations are created inside GAS.
    if (action === 'product.delete_unused')
      return kurashiDeleteUnusedProduct_(user,payload,operationId);
    if (action === 'product.cleanup_unused')
      return kurashiRecoverUnusedProductCleanup_(user,payload,operationId);
    if (action === 'product.reorder')
      return kurashiReorderProducts_(user,payload,operationId);
    if (action === 'store.delete')
      return kurashiDeleteStore_(user,payload,operationId);
    if (action === 'store.rename')
      return kurashiRenameStore_(user,payload,operationId);
    if (action === 'store.create')
      return kurashiCreateStore_(user,payload,operationId);
    if (action === 'record.create'||action==='record.create.compound')
      return kurashiCreateRecord_(user,payload,operationId,action==='record.create.compound');
    if (action === 'record.product.register')
      return kurashiRegisterRecordProduct_(user,payload,operationId);
    if (action === 'record.item.link')
      return kurashiLinkRecordItem_(user,payload,operationId);
    if (action === 'record.products.bulk')
      return kurashiRecordBulk_(user,payload,operationId);
    if (action === 'record.update' || action === 'record.delete')
      return kurashiMutateRecord_(user,action,payload,operationId);
    if (action === 'alias.upsert')
      return kurashiUpsertAlias_(user,payload,operationId);
    if (action === 'alias.link')
      return kurashiLinkAlias_(user,payload,operationId);
    if (action === 'store.alias.upsert')
      return kurashiUpsertStoreAlias_(user,payload,operationId);
    kurashiFail_('UNSUPPORTED','未対応の操作です');
}
function kurashiReply_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
function kurashiFail_(code,message) {
  const error = new Error(message);
  error.kurashiCode = code;
  throw error;
}

function kurashiTemporaryHousehold_() {
  const book = kurashiBook_();
  const homes = kurashiRows_('households',book);
  if (homes.length !== 1 || !homes[0].value.household_id)
    kurashiFail_('CONFIG_REQUIRED','家庭の初期設定を確認してください');
  return {book:book,householdId:String(homes[0].value.household_id),
    userId:'temporary-household'};
}

function kurashiBook_() {
  if(kurashiBundle_?.book)return kurashiBundle_.book;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  if (!id || id !== props.getProperty('KURASHI_NEW_WORKBOOK_ID'))
    kurashiFail_('CONFIG_REQUIRED','新しいSheetの初期設定が未完了です');
  kurashiSchema_();
  const book=SpreadsheetApp.openById(id);
  if(book.getSheetByName('users')||book.getSheetByName('categories'))
    kurashiFail_('SCHEMA_ERROR','旧シートが残っています');
  if(kurashiBundle_)kurashiBundle_.book=book;
  return book;
}
function kurashiSheet_(name,book,schema=kurashiSchema_()) {
  const cached=kurashiBundle_?.sheets.get(name);
  if(cached&&cached.book===book&&cached.schema===schema)return cached.sheet;
  const headers=schema[name],sheet=book.getSheetByName(name);
  if(!headers||!sheet)kurashiFail_('SCHEMA_ERROR','保存先のシート構成が不正です');
  // A schema change is an explicit owner-run migration, never an API side effect.
  if(sheet.getMaxColumns()<headers.length||sheet.getLastColumn()!==headers.length||
     JSON.stringify(sheet.getRange(1,1,1,headers.length).getValues()[0])!==JSON.stringify(headers))
    kurashiFail_('SCHEMA_ERROR','保存先の列構成が不正です');
  if(kurashiBundle_)kurashiBundle_.sheets.set(name,{book,schema,sheet});
  return sheet;
}
// Sheets can coerce ISO date strings into Date cells. Normalize at the storage
// boundary, not by altering existing rows or by dropping the recovery journal.
// A purchase date is a calendar day in the workbook timezone; audit timestamps
// are instants. Keep arbitrary text fields untouched.
function kurashiCellValue_(table,key,value,book){
 const isDate=Object.prototype.toString.call(value)==='[object Date]';
 const iso=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
 if(table==='records'&&key==='record_date'&&(isDate||iso)){
  const date=isDate?value:new Date(value);
  if(Number.isFinite(date.getTime()))
   return Utilities.formatDate(date,book?.getSpreadsheetTimeZone?.()||'Asia/Tokyo','yyyy-MM-dd');
 }
 if(['created_at','updated_at','deleted_at','occurred_at','processed_at'].includes(key)&&(isDate||iso)){
  const date=isDate?value:new Date(value);
  if(Number.isFinite(date.getTime()))return date.toISOString();
 }
 return value;
}
// A row snapshot lives only within one acquired script lock. Never carry it
// across recovery's unlock/relock or across separate HTTP requests.
let kurashiLockedRows_=null;
function kurashiAcquireLock_(lock){
  if(kurashiBundle_){kurashiBundle_.depth++;return true}
  if(!lock.tryLock(20000))return false;
  kurashiLockedRows_=new WeakMap();
  kurashiSyncStateCache_=undefined;
  return true;
}
function kurashiReleaseLock_(lock){
  if(kurashiBundle_){if(kurashiBundle_.depth<1)kurashiSyncConflict_();kurashiBundle_.depth--;return}
  kurashiLockedRows_=null;
  try{if(kurashiSyncStateCache_)SpreadsheetApp.flush()}
  finally{kurashiSyncStateCache_=undefined;lock.releaseLock()}
}
function kurashiRowCache_(book){
  if(!kurashiLockedRows_)return null;
  if(!kurashiLockedRows_.has(book))kurashiLockedRows_.set(book,new Map());
  return kurashiLockedRows_.get(book);
}
function kurashiCopyRows_(rows){
  return rows.map(({row,value})=>({row,value:{...value}}));
}
// Update the snapshot only after the physical write returns successfully.
// If a write is ambiguous, discard that table's snapshot and propagate.
function kurashiWriteRows_(name,book,sheet,row,headers,values){
  const cache=kurashiRowCache_(book);
  try{sheet.getRange(row,1,values.length,headers.length).setValues(values)}
  catch(err){if(cache)cache.delete(name);throw err}
  if(!cache||!cache.has(name))return;
  const rows=cache.get(name),offset=row-2;
  if(offset<0||offset>rows.length){cache.delete(name);return}
  for(let i=0;i<values.length;i++){
    rows[offset+i]={row:row+i,value:Object.fromEntries(headers.map((key,j)=>
      [key,kurashiCellValue_(name,key,values[i][j],book)]))};
  }
}
function kurashiRows_(name,book) {
  const cache=kurashiRowCache_(book);
  if(cache&&cache.has(name))return kurashiCopyRows_(cache.get(name));
  const schema=kurashiSchema_(),sheet=kurashiSheet_(name,book,schema),headers=schema[name];
  return kurashiReadRows_(name,book,sheet,headers);
}
function kurashiReadRows_(name,book,sheet,headers) {
  const cache=kurashiRowCache_(book);
  if(cache&&cache.has(name))return kurashiCopyRows_(cache.get(name));
  const n=sheet.getLastRow()-1;
  const rows=n<=0?[]:sheet.getRange(2,1,n,headers.length).getValues()
    .map((values,i)=>({row:i+2,value:Object.fromEntries(
      headers.map((key,j)=>[key,kurashiCellValue_(name,key,values[j],book)]))}));
  if(cache){cache.set(name,rows);return kurashiCopyRows_(rows)}
  return rows;
}
// Prevent Sheets from coercing calendar days or timestamps on every write.
function kurashiTextDateColumns_(name,sheet,row,count,headers=kurashiSchema_()[name]){
  // Combine adjacent date columns only. Never change a non-date column format.
  let first=-1;
  for(let i=0;i<=headers.length;i++){
    const key=headers[i];
    const date=(name==='records'&&key==='record_date')||
      ['created_at','updated_at','deleted_at','occurred_at','processed_at','cleanup_after'].includes(key);
    if(date){if(first<0)first=i;}
    else if(first>=0){
      sheet.getRange(row,first+1,count,i-first).setNumberFormat('@');
      first=-1;
    }
  }
}
function kurashiAppend_(name,entry,book) {
  const schema=kurashiSchema_(),sheet=kurashiSheet_(name,book,schema),headers=schema[name];
  const row=sheet.getLastRow()+1;
  kurashiTextDateColumns_(name,sheet,row,1,headers);
  kurashiWriteRows_(name,book,sheet,row,headers,
    [headers.map(k=>entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book))]);
}
function kurashiReplace_(name,row,entry,book) {
  const schema=kurashiSchema_(),sheet=kurashiSheet_(name,book,schema),headers=schema[name];
  kurashiTextDateColumns_(name,sheet,row,1,headers);
  kurashiWriteRows_(name,book,sheet,row,headers,
    [headers.map(k=>entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book))]);
}
function kurashiPublic_(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Owner-enabled write-ahead synchronization control. One property holds the
// entire logical state, and only a flushed Sheets journal can advance it.
const KURASHI_SYNC_FLAG_='KURASHI_SYNC_MANAGED';
const KURASHI_SYNC_STATE_='KURASHI_SYNC_CONTROL';
let kurashiSyncStateCache_;
function kurashiSyncConflict_(){kurashiFail_('RECOVERY_CONFLICT','同期管理情報と保存履歴が一致しません')}
function kurashiSyncReadRow_(book,table,row){
 const schema=kurashiSchema_(),sheet=kurashiSheet_(table,book,schema),headers=schema[table];
 if(row<2||row>sheet.getLastRow())kurashiSyncConflict_();
 const values=sheet.getRange(row,1,1,headers.length).getValues()[0];
 return {row,value:Object.fromEntries(headers.map((key,i)=>[key,kurashiCellValue_(table,key,values[i],book)]))};
}
function kurashiSyncLastRow_(book,table){return kurashiSheet_(table,book).getLastRow()}
function kurashiSyncWriteState_(state){
 PropertiesService.getScriptProperties().setProperty(KURASHI_SYNC_STATE_,JSON.stringify(state));
 kurashiSyncStateCache_=state;
}

function kurashiJournalDigest_(text){
 return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text).map(x=>(x&255).toString(16).padStart(2,'0')).join('');
}
function kurashiJournalPartId_(id,status,i){return '~'+id+'~'+status+'~'+i}
function kurashiJournalPack_(json,partStart){
 if(json.length<=45000)return {root:json,parts:[]};
 const plan=JSON.parse(json);
 let data=json,codec='json';
 // Compress first; use raw fragments if compression is not beneficial.
 const compressed=Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json,'application/json')).getBytes());
 if(compressed.length<data.length){data=compressed;codec='gzip'}
 const meta={journal_format:1,status:plan.status,action:plan.action,sequence_no:plan.sequence_no,codec,length:data.length,digest:kurashiJournalDigest_(data)};
 const single=JSON.stringify({...meta,data});
 if(single.length<=45000)return {root:single,parts:[]};
 const parts=[];
 for(let pos=0;pos<data.length;){
  let end=Math.min(pos+20000,data.length);
  if(end<data.length&&/[\uD800-\uDBFF]/.test(data[end-1]))end--;
  parts.push(data.slice(pos,end));pos=end;
 }
 return {root:JSON.stringify({...meta,part_start:partStart,part_count:parts.length}),parts};
}
function kurashiJournalWriteParts_(book,hid,id,hash,status,at,parts,start){
 if(!parts.length)return;
 const schema=kurashiSchema_(),headers=schema.processed_operations,sheet=kurashiSheet_('processed_operations',book,schema);
 const values=parts.map((part,i)=>[hid,kurashiJournalPartId_(id,status,i),hash,JSON.stringify({part}),at]);
 kurashiTextDateColumns_('processed_operations',sheet,start,values.length,headers);
 kurashiWriteRows_('processed_operations',book,sheet,start,headers,values);
}
function kurashiJournalRetire_(book,hid,p,start,end){
 if(start>end)return;
 const schema=kurashiSchema_(),headers=schema.processed_operations,sheet=kurashiSheet_('processed_operations',book,schema);
 const old=sheet.getRange(start,1,end-start+1,headers.length).getValues();
 const values=old.map((row,i)=>{
  const r=start+i,key=String(row[1]||'');
  if(row[0]&&String(row[0])!==hid||row[2]&&String(row[2])!==p.hash||
     key&&key!==p.id&&!key.startsWith('~'+p.id+'~')&&key!=='~retired~'+p.id+'~'+r)kurashiSyncConflict_();
  return [hid,'~retired~'+p.id+'~'+r,p.hash,'{"status":"retired"}',row[4]||''];
 });
 kurashiTextDateColumns_('processed_operations',sheet,start,values.length,headers);
 kurashiWriteRows_('processed_operations',book,sheet,start,headers,values);
 SpreadsheetApp.flush();
}
function kurashiSyncParseJournal_(j,book){
 let root;try{root=JSON.parse(String(j.result))}catch(_){kurashiSyncConflict_()}
 if(!root||!['prepared','completed'].includes(root.status))kurashiSyncConflict_();
 if(root.journal_format!==1)return root;
 let data=root.data;
 if(data===undefined){
  const count=root.part_count,start=root.part_start;
  if(!book||!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(start)||start<2)kurashiSyncConflict_();
  const schema=kurashiSchema_(),sheet=kurashiSheet_('processed_operations',book,schema);
  if(start+count-1>sheet.getLastRow())kurashiSyncConflict_();
  const rows=sheet.getRange(start,1,count,schema.processed_operations.length).getValues();
  data=rows.map((r,i)=>{
   if(String(r[0])!==String(j.household_id)||String(r[1])!==kurashiJournalPartId_(String(j.operation_id),root.status,i)||String(r[2])!==String(j.request_hash))kurashiSyncConflict_();
   let v;try{v=JSON.parse(String(r[3]))}catch(_){kurashiSyncConflict_()}
   if(typeof v?.part!=='string')kurashiSyncConflict_();return v.part;
  }).join('');
 }
 if(typeof data!=='string'||data.length!==root.length||kurashiJournalDigest_(data)!==root.digest)kurashiSyncConflict_();
 let plan;
 try{
  const json=root.codec==='gzip'?Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(data))).getDataAsString('UTF-8'):root.codec==='json'?data:null;
  plan=JSON.parse(json);
 }catch(_){kurashiSyncConflict_()}
 if(!plan||plan.status!==root.status||plan.action!==root.action||plan.sequence_no!==root.sequence_no)kurashiSyncConflict_();
 return plan;
}
function kurashiSyncState_(book,hid){
 if(kurashiSyncStateCache_!==undefined)return kurashiSyncStateCache_;
 const props=PropertiesService.getScriptProperties();
 if(props.getProperty(KURASHI_SYNC_FLAG_)!=='yes'){
  kurashiSyncStateCache_=null;return null
 }
 let state;try{state=JSON.parse(props.getProperty(KURASHI_SYNC_STATE_))}catch(_){kurashiSyncConflict_()}
 if(!state||state.household_id!==hid||state.workbook_id!==props.getProperty('SPREADSHEET_ID')||
    typeof state.generation_id!=='string'||!state.generation_id||
    !Number.isSafeInteger(state.committed_sequence)||state.committed_sequence<0||
    !Number.isSafeInteger(state.journal_last_row)||state.journal_last_row<1||
    !Object.hasOwn(state,'pending'))kurashiSyncConflict_();
 const seq=state.committed_sequence,p=state.pending;
 const logLast=kurashiSyncLastRow_(book,'change_log'),journalLast=kurashiSyncLastRow_(book,'processed_operations');
 if(seq>0){
  const log=kurashiSyncReadRow_(book,'change_log',seq+1).value;
  if(Number(log.sequence_no)!==seq||String(log.household_id)!==hid||String(log.change_id)!==state.committed_operation_id)kurashiSyncConflict_();
 }
 if(!p){
  if(logLast!==seq+1||journalLast!==state.journal_last_row)kurashiSyncConflict_();
  kurashiSyncStateCache_=state;return state;
 }
 if(typeof p.id!=='string'||!p.id||typeof p.hash!=='string'||p.sequence!==seq+1||
    p.row!==state.journal_last_row+1||
    ![seq+1,seq+2].includes(logLast)||
    journalLast<p.row-1||journalLast>Math.max(p.prepare_end||p.row,p.completion_end||p.row))kurashiSyncConflict_();
 if(p.ready===false){
  if(logLast!==seq+1)kurashiSyncConflict_();
  kurashiJournalRetire_(book,hid,p,p.row,journalLast);
  const clean={...state,journal_last_row:journalLast,pending:null};kurashiSyncWriteState_(clean);return clean;
 }
 if(journalLast===p.row-1){
  if(logLast!==seq+1)kurashiSyncConflict_();
  const clean={...state,pending:null};kurashiSyncWriteState_(clean);return clean;
 }
 const j=kurashiSyncReadRow_(book,'processed_operations',p.row).value,plan=kurashiSyncParseJournal_(j,book);
 if(journalLast<(p.prepare_end||p.row))kurashiSyncConflict_();
 if(String(j.household_id)!==hid||String(j.operation_id)!==p.id||String(j.request_hash)!==p.hash||
    Number(plan.sequence_no)!==p.sequence||plan.action!==p.action)kurashiSyncConflict_();
 if(logLast===seq+2){
  const log=kurashiSyncReadRow_(book,'change_log',seq+2).value;
  if(Number(log.sequence_no)!==p.sequence||String(log.household_id)!==hid||
     String(log.change_id)!==p.id||log.action!==p.action)kurashiSyncConflict_();
 }
 if(plan.status==='completed'){
  if(logLast!==seq+2)kurashiSyncConflict_();
  if(journalLast!==Math.max(p.prepare_end||p.row,p.completion_end||p.row))kurashiSyncConflict_();
  kurashiJournalRetire_(book,hid,p,p.row+1,p.prepare_end||p.row);
  const clean={...state,committed_sequence:p.sequence,committed_operation_id:p.id,journal_last_row:journalLast,pending:null};
  kurashiSyncWriteState_(clean);return clean;
 }
 kurashiSyncStateCache_=state;return state;
}
function kurashiSyncFindOperation_(book,id){
 const sheet=kurashiSheet_('processed_operations',book),n=sheet.getLastRow()-1;
 if(n<=0)return [];
 const hits=sheet.getRange(2,2,n,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll();
 return hits.map(hit=>kurashiSyncReadRow_(book,'processed_operations',hit.getRow()));
}
function kurashiSyncPendingLogs_(book,state){
 const p=state.pending;if(!p)kurashiSyncConflict_();
 const last=kurashiSyncLastRow_(book,'change_log');
 if(last===p.sequence)return [];
 if(last!==p.sequence+1)kurashiSyncConflict_();
 return [kurashiSyncReadRow_(book,'change_log',last)];
}
// Run only after backup and completion of legacy prepared operations.
function kurashiValidateLegacyJournal_(book,hid){
 const logs=kurashiRows_('change_log',book),journals=kurashiRows_('processed_operations',book),byId=new Map();
 for(const {value:j} of journals){
  const id=String(j.operation_id),plan=kurashiSyncParseJournal_(j,book);
  if(!id||id.startsWith('~')||byId.has(id)||String(j.household_id)!==hid||plan.status!=='completed')kurashiSyncConflict_();
  byId.set(id,plan);
 }
 const used=new Set();
 for(let i=0;i<logs.length;i++){
  const log=logs[i].value,id=String(log.change_id),plan=byId.get(id);
  if(!id||used.has(id)||String(log.household_id)!==hid||Number(log.sequence_no)!==i+1||
     !plan||Number(plan.sequence_no)!==i+1||plan.action!==log.action)kurashiSyncConflict_();
  used.add(id);
 }
 if(used.size!==byId.size)kurashiSyncConflict_();
 return {committed_sequence:logs.length,committed_operation_id:logs.length?String(logs[logs.length-1].value.change_id):'',journal_last_row:journals.length+1};
}
function kurashiInitializeSyncLocked_(book,hid,props){
 if(props.getProperty(KURASHI_SYNC_FLAG_)==='yes'){
  const state=kurashiSyncState_(book,hid);
  if(state.pending)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  return {status:'ALREADY_INITIALIZED',sequence_no:state.committed_sequence,generation_id:state.generation_id};
 }
 const journal=kurashiValidateLegacyJournal_(book,hid);
 const state={household_id:hid,workbook_id:props.getProperty('SPREADSHEET_ID'),generation_id:Utilities.getUuid(),
   ...journal,pending:null,...(kurashiSchemaVersion_()==='2-sync'?{delta_floor:journal.committed_sequence}:{})};
 if(Number.isSafeInteger(state.delta_floor))kurashiSeedCleanup_(book,hid);
 SpreadsheetApp.flush();
 kurashiSyncWriteState_(state);
 props.setProperty(KURASHI_SYNC_FLAG_,'yes');
 return {status:'SYNC_CONTROL_READY',sequence_no:state.committed_sequence,generation_id:state.generation_id};
}
function kurashiInitializeSyncControl(){
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','同期管理の初期化が混み合っています');
 try{
  const user=kurashiTemporaryHousehold_();
  return kurashiInitializeSyncLocked_(user.book,user.householdId,PropertiesService.getScriptProperties());
 }finally{kurashiReleaseLock_(lock)}
}
// Explicit owner invocation, after backing up the workbook and draining
// old queues. Never runs as part of an API request.
function kurashiSyncMigrationBook_(props){
 const id=props.getProperty('SPREADSHEET_ID');
 if(!id||id!==props.getProperty('KURASHI_NEW_WORKBOOK_ID')||props.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')!=='yes')
  kurashiFail_('CONFIG_REQUIRED','家庭の初期設定を確認してください');
 const book=SpreadsheetApp.openById(id);
 if(book.getSheetByName('users')||book.getSheetByName('categories'))kurashiSyncConflict_();
 return book;
}
function kurashiSyncMigrationLayout_(book,allowExtended){
 const layout={},counts={};
 for(const [table,old] of Object.entries(KURASHI_NEW_SCHEMA)){
  const sheet=book.getSheetByName(table),next=KURASHI_SYNC_SCHEMA[table];
  if(!sheet)kurashiSyncConflict_();
  const cols=sheet.getLastColumn(),header=sheet.getRange(1,1,1,cols).getValues()[0];
  const same=expected=>JSON.stringify(header)===JSON.stringify(expected);
  if(same(old))layout[table]='legacy';
  else if(allowExtended&&same(next))layout[table]='extended';
  else kurashiSyncConflict_();
  counts[table]=sheet.getLastRow()-1;
 }
 return {layout,counts};
}
function kurashiSyncMigrationVerifyRows_(book,hid){
 const ids={};
 for(const [table,key] of Object.entries(KURASHI_DELTA_TABLES_)){
  const rows=kurashiRows_(table,book);
  const set=new Set();
  for(const {value:r} of rows){
   const id=String(r[key]||'');
   if(!id||set.has(id)||('household_id'in r&&String(r.household_id)!==hid))kurashiSyncConflict_();
   set.add(id);
  }
  ids[table]=set;
 }
 for(const {value:r} of kurashiRows_('record_items',book))if(!ids.records.has(String(r.record_id)))kurashiSyncConflict_();
 for(const {value:r} of kurashiRows_('receipt_name_mappings',book))if(!ids.retail_chains.has(String(r.chain_id)))kurashiSyncConflict_();
}
function kurashiInspectSyncMigration(){
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','移行確認が混み合っています');
 try{
  const props=PropertiesService.getScriptProperties(),book=kurashiSyncMigrationBook_(props),version=kurashiSchemaVersion_();
  if(version!=='2'||props.getProperty(KURASHI_SYNC_FLAG_)==='yes')kurashiSyncConflict_();
  const {counts}=kurashiSyncMigrationLayout_(book,false);
  const homes=kurashiRows_('households',book);
  if(homes.length!==1||!homes[0].value.household_id)kurashiSyncConflict_();
  const hid=String(homes[0].value.household_id);
  kurashiSyncMigrationVerifyRows_(book,hid);
  const journal=kurashiValidateLegacyJournal_(book,hid);
  const result={status:'SYNC_MIGRATION_READY',rows:counts,sequence_no:journal.committed_sequence,added_columns:2};
  console.log(JSON.stringify(result));return result;
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiMigrateSyncSchema(){
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','移行処理が混み合っています');
 try{
  const props=PropertiesService.getScriptProperties(),book=kurashiSyncMigrationBook_(props),version=kurashiSchemaVersion_();
  if(!['2','2-sync-migrating','2-sync'].includes(version))kurashiSyncConflict_();
  const {layout,counts}=kurashiSyncMigrationLayout_(book,version!=='2');
  if(version==='2-sync'){
   if(props.getProperty(KURASHI_SYNC_FLAG_)!=='yes')kurashiSyncConflict_();
   for(const table of Object.keys(layout))kurashiSheet_(table,book,KURASHI_SYNC_SCHEMA);
   const homes=kurashiRows_('households',book);
   if(homes.length!==1)kurashiSyncConflict_();
   const state=kurashiSyncState_(book,String(homes[0].value.household_id));
   if(state.pending||!Number.isSafeInteger(state.delta_floor))kurashiSyncConflict_();
   const result={status:'SYNC_MIGRATION_ALREADY_COMPLETE',rows:counts,sequence_no:state.committed_sequence};
   console.log(JSON.stringify(result));return result;
  }
  if(version==='2'){
   if(props.getProperty(KURASHI_SYNC_FLAG_)==='yes')kurashiSyncConflict_();
   const homes=kurashiRows_('households',book);
   if(homes.length!==1||!homes[0].value.household_id)kurashiSyncConflict_();
   const hid=String(homes[0].value.household_id);
   kurashiSyncMigrationVerifyRows_(book,hid);kurashiValidateLegacyJournal_(book,hid);
   props.setProperty('KURASHI_SCHEMA_VERSION','2-sync-migrating');
  }
  for(const table of ['products','change_log']){
   const sheet=book.getSheetByName(table),headers=KURASHI_SYNC_SCHEMA[table],col=headers.length;
   if(layout[table]==='legacy'){
    if(sheet.getMaxColumns()<col)sheet.insertColumnsAfter(sheet.getMaxColumns(),col-sheet.getMaxColumns());
    sheet.getRange(1,col,1,1).setValues([[headers[col-1]]]);
   }
  }
  SpreadsheetApp.flush();
  // Override only in this locked execution. External requests still see
  // the fail-closed migration version until all data and properties are ready.
  kurashiMigrationSchema_='2-sync';
  kurashiLockedRows_=new WeakMap();
  kurashiSyncStateCache_=undefined;
  for(const table of Object.keys(KURASHI_SYNC_SCHEMA))kurashiSheet_(table,book,KURASHI_SYNC_SCHEMA);
  const homes=kurashiRows_('households',book);
  if(homes.length!==1||!homes[0].value.household_id)kurashiSyncConflict_();
  const hid=String(homes[0].value.household_id);
  kurashiSyncMigrationVerifyRows_(book,hid);
  const initialized=kurashiInitializeSyncLocked_(book,hid,props);
  const state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor)||state.pending)kurashiSyncConflict_();
  SpreadsheetApp.flush();
  props.setProperty('KURASHI_SCHEMA_VERSION','2-sync');
  const result={status:'SYNC_MIGRATION_COMPLETE',rows:counts,sequence_no:initialized.sequence_no,generation_id:state.generation_id,added_columns:2};
  console.log(JSON.stringify(result));return result;
 }finally{kurashiMigrationSchema_=null;kurashiReleaseLock_(lock)}
}
// Owner migration is explicit; blank historical owner cells mean shared. Keep
// all existing journal payloads, IDs, versions and sequence numbers unchanged.
function kurashiMigrateOwnerSchema(){
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','移行処理が混み合っています');
 try{
  const props=PropertiesService.getScriptProperties(),book=kurashiSyncMigrationBook_(props),version=kurashiSchemaVersion_();
  if(!['2-sync','2-sync-owner-migrating','2-sync-owner'].includes(version)||props.getProperty(KURASHI_SYNC_FLAG_)!=='yes')kurashiSyncConflict_();
  const sheet=book.getSheetByName('household_items'),old=KURASHI_SYNC_SCHEMA.household_items,next=KURASHI_OWNER_SCHEMA.household_items;
  if(!sheet)kurashiSyncConflict_();
  const cols=sheet.getLastColumn(),header=JSON.stringify(sheet.getRange(1,1,1,cols).getValues()[0]);
  const extended=header===JSON.stringify(next);
  if(!extended&&header!==JSON.stringify(old)||version==='2-sync'&&extended||version==='2-sync-owner'&&!extended)kurashiSyncConflict_();
  kurashiMigrationSchema_=extended?'2-sync-owner':'2-sync';
  for(const table of Object.keys(KURASHI_SYNC_SCHEMA))kurashiSheet_(table,book);
  const homes=kurashiRows_('households',book);
  if(homes.length!==1||!homes[0].value.household_id)kurashiSyncConflict_();
  const hid=String(homes[0].value.household_id),state=kurashiSyncState_(book,hid);
  if(!state||state.pending||!Number.isSafeInteger(state.delta_floor))kurashiSyncConflict_();
  kurashiSyncMigrationVerifyRows_(book,hid);
  if(version==='2-sync-owner'){
   const result={status:'OWNER_MIGRATION_ALREADY_COMPLETE',sequence_no:state.committed_sequence,generation_id:state.generation_id};
   console.log(JSON.stringify(result));return result;
  }
  props.setProperty('KURASHI_SCHEMA_VERSION','2-sync-owner-migrating');
  if(!extended){
   if(sheet.getMaxColumns()<next.length)sheet.insertColumnsAfter(sheet.getMaxColumns(),next.length-sheet.getMaxColumns());
   sheet.getRange(1,next.length,1,1).setValues([['owner']]);
  }
  SpreadsheetApp.flush();
  kurashiMigrationSchema_='2-sync-owner';kurashiLockedRows_=new WeakMap();kurashiSyncStateCache_=undefined;
  for(const table of Object.keys(KURASHI_OWNER_SCHEMA))kurashiSheet_(table,book);
  kurashiSyncMigrationVerifyRows_(book,hid);
  if(kurashiRows_('household_items',book).some(x=>!['','shared','kazumasa','miyuu'].includes(x.value.owner)))kurashiSyncConflict_();
  // A new generation forces every cached client to fetch the new column.
  const updated={...state,generation_id:Utilities.getUuid(),delta_floor:state.committed_sequence};
  kurashiSyncWriteState_(updated);
  SpreadsheetApp.flush();props.setProperty('KURASHI_SCHEMA_VERSION','2-sync-owner');
  const result={status:'OWNER_MIGRATION_COMPLETE',sequence_no:updated.committed_sequence,generation_id:updated.generation_id,added_columns:1};
  console.log(JSON.stringify(result));return result;
 }finally{kurashiMigrationSchema_=null;kurashiReleaseLock_(lock)}
}
// Read-only inspection and explicitly invoked migration. Never routed through
// doPost. Back up the trial workbook and properties; drain every device queue
// before running. A partially extended sheet is not served by the API.
function kurashiPricingMigration_(write,verifyBackup=null){
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','移行確認が混み合っています');
 try{
  const props=PropertiesService.getScriptProperties(),book=kurashiSyncMigrationBook_(props);
  const version=String(props.getProperty('KURASHI_SCHEMA_VERSION')||'');
  const oldVersion='2-sync-owner',newVersion='2-sync-owner-pricing',moving='2-sync-owner-pricing-migrating';
  if(![oldVersion,newVersion,moving].includes(version)||props.getProperty(KURASHI_SYNC_FLAG_)!=='yes')kurashiSyncConflict_();
  // Check raw pending status first: kurashiSyncState_ can repair a pending
  // journal, which is not allowed during read-only migration inspection.
  let rawState;try{rawState=JSON.parse(props.getProperty(KURASHI_SYNC_STATE_))}catch(_){kurashiSyncConflict_()}
  if(!rawState||rawState.pending!==null||!Number.isSafeInteger(rawState.delta_floor))kurashiSyncConflict_();
  const layout={},counts={},extended=[];
  for(const [table,old] of Object.entries(KURASHI_OWNER_SCHEMA)){
   const next=KURASHI_PRICING_SCHEMA[table],sheet=book.getSheetByName(table);
   if(!sheet)kurashiSyncConflict_();
   const cols=sheet.getLastColumn(),head=JSON.stringify(sheet.getRange(1,1,1,cols).getValues()[0]);
   const isOld=head===JSON.stringify(old),isNew=head===JSON.stringify(next);
   if(!isOld&&!isNew||version===oldVersion&&!isOld||version===newVersion&&!isNew)kurashiSyncConflict_();
   layout[table]=isNew?next:old;counts[table]=sheet.getLastRow()-1;
   if(isNew&&next.length>old.length){
    extended.push(table);
    if(version!==newVersion&&counts[table]>0&&sheet.getRange(2,old.length+1,counts[table],next.length-old.length).getValues().some(row=>row.some(v=>v!==''&&v!==null)))kurashiSyncConflict_();
   }
  }
  kurashiPricingMigrationLayout_=layout;kurashiMigrationSchema_=moving;
  kurashiLockedRows_=new WeakMap();kurashiSyncStateCache_=undefined;
  for(const table of Object.keys(layout))kurashiSheet_(table,book,layout);
  const homes=kurashiRows_('households',book);
  if(homes.length!==1||!homes[0].value.household_id)kurashiSyncConflict_();
  const hid=String(homes[0].value.household_id),state=kurashiSyncState_(book,hid);
  if(!state||state.pending||!Number.isSafeInteger(state.delta_floor))kurashiSyncConflict_();
  kurashiSyncMigrationVerifyRows_(book,hid);
  const info={rows:counts,sequence_no:state.committed_sequence,generation_id:state.generation_id,added_columns:3};
  if(version===newVersion||!write){
   const result={status:version===newVersion?'PRICING_MIGRATION_ALREADY_COMPLETE':'PRICING_MIGRATION_READY',...info,extended_tables:extended};
   console.log(JSON.stringify(result));return result;
  }
  const backupVerified=verifyBackup?verifyBackup(book,props,version,state):false;
  if(verifyBackup&&backupVerified!==true)kurashiSyncConflict_();
  props.setProperty('KURASHI_SCHEMA_VERSION',moving);
  for(const table of ['records','record_items']){
   if(extended.includes(table))continue;
   const sheet=book.getSheetByName(table),old=KURASHI_OWNER_SCHEMA[table],next=KURASHI_PRICING_SCHEMA[table];
   if(sheet.getMaxColumns()<next.length)sheet.insertColumnsAfter(sheet.getMaxColumns(),next.length-sheet.getMaxColumns());
   sheet.getRange(1,old.length+1,1,next.length-old.length).setValues([next.slice(old.length)]);
  }
  SpreadsheetApp.flush();
  kurashiMigrationSchema_=newVersion;kurashiPricingMigrationLayout_=null;
  kurashiLockedRows_=new WeakMap();kurashiSyncStateCache_=undefined;
  for(const table of Object.keys(KURASHI_PRICING_SCHEMA)){
   const sheet=kurashiSheet_(table,book,KURASHI_PRICING_SCHEMA);
   if(sheet.getLastRow()-1!==counts[table])kurashiSyncConflict_();
  }
  kurashiSyncMigrationVerifyRows_(book,hid);
  const updated={...state,generation_id:Utilities.getUuid(),delta_floor:state.committed_sequence};
  kurashiSyncWriteState_(updated);
  SpreadsheetApp.flush();props.setProperty('KURASHI_SCHEMA_VERSION',newVersion);
  const result={status:'PRICING_MIGRATION_COMPLETE',...info,generation_id:updated.generation_id,...(backupVerified?{workbookBackupVerified:true,propertiesBackupVerified:true}:{})};
  console.log(JSON.stringify(result));return result;
 }finally{
  kurashiMigrationSchema_=null;kurashiPricingMigrationLayout_=null;kurashiSyncStateCache_=undefined;
  kurashiLockedRows_=new WeakMap();kurashiReleaseLock_(lock);
 }
}
function kurashiInspectPricingMigration(){return kurashiPricingMigration_(false)}
function kurashiMigratePricingSchema(){return kurashiPricingMigration_(true)}

function kurashiSequence_(hid,book,rows) {
  const state=kurashiSyncState_(book,hid);
  if(state)return state.committed_sequence;
  return (rows||kurashiRows_('change_log',book))
    .filter(x=>String(x.value.household_id)===hid)
    .reduce((n,x)=>Math.max(n,Number(x.value.sequence_no)||0),0);
}
function kurashiBootstrap_(user,cleanupUnused=false,compact=false) {
  const book=user.book,hid=user.householdId;
  const lock=LockService.getScriptLock();
  if (!kurashiAcquireLock_(lock)) kurashiFail_('BUSY','読み込みが混み合っています');
  try {
    // Only reuse validated sheets and read snapshots within this locked bootstrap.
    const schema=kurashiSchema_(),sheets=new Map();
    const sheetFor=name=>{
      if(!sheets.has(name))sheets.set(name,kurashiSheet_(name,book,schema));
      return sheets.get(name);
    };
    const read=name=>kurashiReadRows_(name,book,sheetFor(name),schema[name]);
    const syncState=kurashiSyncState_(book,hid);
    const pending=syncState?!!syncState.pending:read('processed_operations')
      .filter(x=>String(x.value.household_id)===hid)
      .some(x=>{
        let state;
        try {state=JSON.parse(String(x.value.result));}
        catch (_) {kurashiFail_('RECOVERY_CONFLICT','保存履歴を確認できません');}
        return state.status==='prepared';
      });
    if (pending) kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    if(cleanupUnused&&syncState&&Number.isSafeInteger(syncState.delta_floor))kurashiCleanupDue_(book,hid);
    Object.keys(schema).forEach(sheetFor);
    // Opt-in compact snapshot: bound physical reads and encoded response size.
    // A large sheet still uses the existing consistent paged protocol.
    const manifest=compact&&syncState&&Number.isSafeInteger(syncState.delta_floor)?kurashiSnapshotManifestData_(book,hid,syncState):null;
    if(manifest&&Object.values(manifest.bounds).reduce((n,end)=>n+Math.max(0,end-1),0)>1000)return manifest;
    let products=read('products').filter(x=>String(x.value.household_id)===hid&&!x.value.deleted_at);
    const chains=read('retail_chains').filter(x=>String(x.value.household_id)===hid);
    const records=read('records').filter(x=>String(x.value.household_id)===hid&&!x.value.deleted_at);
    const chainIds=new Set(chains.map(x=>String(x.value.chain_id)));
    const ownedIds=new Set(records.map(x=>String(x.value.record_id)));
    const mappings=read('receipt_name_mappings');
    const lines=read('record_items').filter(x=>ownedIds.has(String(x.value.record_id))&&!x.value.deleted_at);
    let sequence=kurashiSequence_(hid,book,syncState?undefined:read('change_log'));
    if(cleanupUnused&&!(syncState&&Number.isSafeInteger(syncState.delta_floor))){
      // All three reference sources and product rows were read under the
      // same script lock. The returned snapshot is the committed result.
      const unused=kurashiUnusedProductRows_(products,mappings,lines);
      if(unused.length){
        sequence=kurashiSweepUnusedProducts_(book,hid,products,unused,sequence);
        products=products.filter(x=>!x.value.deleted_at);
      }
    }
    const own=new Set(products.map(x=>String(x.value.product_id)));
    const data={
      household_id:hid,
      household_flat_ready:PropertiesService.getScriptProperties().getProperty('KURASHI_HOUSEHOLD_FLAT_READY')==='yes',
      schema_version:2,
      supported_schema_versions:[2],
      ...(schema.household_items.includes('owner')?{owner_enabled:true}:{}),
      ...(schema.records.includes('receipt_pricing')?{receipt_pricing_enabled:true}:{}),
      household_items:read('household_items')
        .filter(x=>String(x.value.household_id)===hid)
        .map(x=>kurashiPublic_(x.value)),
      products:products.map(x=>kurashiProductPublic_(x.value)),
      retail_chains:chains.map(x=>kurashiPublic_(x.value)),
      receipt_name_mappings:mappings.filter(x=>
        chainIds.has(String(x.value.chain_id))&&
        (!x.value.auto_match_product_id||own.has(String(x.value.auto_match_product_id))))
        .map(x=>kurashiPublic_(x.value)),
      records:records.map(x=>kurashiPublic_(x.value)),
      record_items:lines.map(x=>kurashiPublic_(x.value)),
      sequence_no:sequence,
      ...(syncState&&Number.isSafeInteger(syncState.delta_floor)?{generation_id:syncState.generation_id,delta_floor:syncState.delta_floor,bulk_enabled:true,stock_bulk_enabled:true,compound_enabled:true}:{} )
    };
    return manifest&&kurashiUtf8Size_(JSON.stringify({ok:true,data}))>800000?manifest:data;
  } finally {
    kurashiReleaseLock_(lock);
  }
}
function kurashiNormalize_(name) {
  return String(name).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ja');
}
function kurashiName_(name) {
  if (typeof name !== 'string') kurashiFail_('BAD_REQUEST','日用品名が不正です');
  const trimmed=name.trim();
  if (!trimmed || trimmed.length>80 || /^[=+@\-]/.test(trimmed) ||
      /[\x00-\x1f\x7f<>]/.test(trimmed))
    kurashiFail_('BAD_REQUEST','日用品名を確認してください');
  return trimmed;
}
function kurashiOwner_(owner){
 if(!['shared','kazumasa','miyuu'].includes(owner))kurashiFail_('BAD_REQUEST','所有者を確認してください');
 return owner;
}
function kurashiSameItemLabel_(item,name,owner='shared'){
  return (item.owner||'shared')===owner&&kurashiNormalize_(item.name)===kurashiNormalize_(name);
}
function kurashiSame_(a,b) {
  return kurashiSameSchemaRow_('household_items',a,b);
}
function kurashiDigest_(action,payload) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify({action:action,payload:payload}))
      .map(x=>(x&255).toString(16).padStart(2,'0')).join('');
}
function kurashiSaveItem_(user,action,payload,operationId) {
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{16,110}$/.test(operationId))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const isCreate=action==='item.create';
  const keys=Object.keys(payload).sort().join(',');
  // Legacy payload shapes are accepted only for exact completed journal replay.
  if (isCreate && !['name','name,owner','category_id,name','category_id,name,sub_name'].includes(keys))
    kurashiFail_('BAD_REQUEST','登録する日用品を確認してください');
  if (!isCreate && !['household_item_id,in_stock,version',
      'household_item_id,is_hidden,version','category_id,household_item_id,name,version',
      'category_id,household_item_id,name,sub_name,version','household_item_id,name,version','household_item_id,name,owner,version'].includes(keys))
    kurashiFail_('BAD_REQUEST','更新する日用品を確認してください');
  const hash=kurashiDigest_(action,payload), hid=user.householdId;
  const lock=LockService.getScriptLock();
  if (!kurashiAcquireLock_(lock)) kurashiFail_('BUSY','保存が混み合っています');
  try {
    // Reopen under the lock so write operations never rely on an earlier read.
    const book=kurashiBook_();
    const {found}=kurashiCheckOperation_(book,hid,operationId,action,payload);
    const allItems=kurashiRows_('household_items',book);
    const scoped=allItems.filter(x=>String(x.value.household_id)===hid);
    const now=new Date().toISOString();
    let plan, oldRow=null;
    if (found) {
      plan=found;
      if (!plan || !['prepared','completed'].includes(plan.status) ||
          plan.action!==action || !plan.entity)
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      if (plan.status==='completed') return kurashiReplay_('household_items',plan);
    } else {
      if(keys.includes('category_id'))kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','旧形式の操作を保留しました');
      const ownerEnabled=scoped.length?Object.hasOwn(scoped[0].value,'owner'):kurashiSchema_().household_items.includes('owner');
      if(Object.hasOwn(payload,'owner')&&!ownerEnabled)kurashiFail_('SCHEMA_CUTOVER_REQUIRED','所有者のデータ移行が必要です');
      if(Object.hasOwn(payload,'owner'))kurashiOwner_(payload.owner);
      let entity,before=null;
      if (isCreate) {
        const name=kurashiName_(payload.name),owner=payload.owner??'shared';
        if (scoped.some(x=>!x.value.deleted_at &&
            kurashiSameItemLabel_(x.value,name,owner)))
          kurashiFail_('DUPLICATE','同じ日用品が登録済みです');
        const orders=scoped
          .map(x=>Number(x.value.sort_order)||0);
        entity={
          household_item_id:'item-'+Utilities.getUuid(),household_id:hid,
          name:name,in_stock:false,
          ...(ownerEnabled?{owner}:{}),
          sort_order:Math.max(0,...orders)+1,is_hidden:false,
          version:1,created_at:now,updated_at:now,deleted_at:''
        };
      } else {
        const itemId=String(payload.household_item_id||'');
        const matching=allItems.filter(x=>String(x.value.household_item_id)===itemId);
        if (matching.length!==1 || String(matching[0].value.household_id)!==hid ||
            matching[0].value.deleted_at)
          kurashiFail_('NOT_FOUND','日用品が見つかりません');
        const record=matching[0].value;
        if (Number(record.version)!==Number(payload.version))
          kurashiFail_('VERSION_CONFLICT','別の端末で変更されています');
        before=kurashiPublic_(record);
        entity=Object.assign({},record);
        if (keys==='household_item_id,in_stock,version' ||
            keys==='household_item_id,is_hidden,version') {
          const field=Object.prototype.hasOwnProperty.call(payload,'in_stock')?'in_stock':'is_hidden';
          if (typeof payload[field]!=='boolean')
            kurashiFail_('BAD_REQUEST','在庫・表示状態が不正です');
          entity[field]=payload[field];
        } else {
          entity.name=kurashiName_(payload.name);
          if(Object.hasOwn(payload,'owner'))entity.owner=payload.owner;
        }
        const owner=entity.owner||'shared';
        if (!kurashiSameItemLabel_(record,entity.name,owner) && scoped.some(x=>String(x.value.household_item_id)!==itemId &&
            !x.value.deleted_at && kurashiSameItemLabel_(x.value,entity.name,owner)))
          kurashiFail_('DUPLICATE','同じ日用品が登録済みです');
        entity.version=Number(record.version)+1;
        entity.updated_at=now;
        oldRow=matching[0].row;
      }
      plan={status:'prepared',action:action,entity:entity,before:before,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,operationId,hash,plan,payload);
    }
    // A timed-out request can safely continue only with the same operation ID.
    const entity=plan.entity,itemId=String(entity.household_item_id);
    if (String(entity.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','別家庭の保存履歴です');
    const target=kurashiRows_('household_items',book)
      .filter(x=>String(x.value.household_item_id)===itemId);
    if (target.length>1 || target.some(x=>String(x.value.household_id)!==hid))
      kurashiFail_('RECOVERY_CONFLICT','日用品IDが重複しています');
    if (!target.length) {
      if (!isCreate) kurashiFail_('RECOVERY_CONFLICT','更新対象がありません');
      kurashiAppend_('household_items',entity,book);
    } else if (!kurashiSame_(target[0].value,entity)) {
      if (isCreate || !plan.before || !kurashiSame_(target[0].value,plan.before))
        kurashiFail_('RECOVERY_CONFLICT','保存途中に日用品が変更されました');
      kurashiReplace_('household_items',target[0].row,entity,book);
    }
    return kurashiCompleteOperation_(book,hid,operationId,hash,plan,{status:'completed',action,
      entity:kurashiPublic_(entity),sequence_no:plan.sequence_no},'household_items',itemId);
  } finally {
    kurashiReleaseLock_(lock);
  }
}

/* Atomic-logical reorder of all visible household items.
 * GAS Sheets have no multi-row database transactions. Each before/after row
 * image is journaled FIRST and replay verified by exact row equality. */
function kurashiReorderItems_(user,payload,operationId){
  if(typeof operationId!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(operationId))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const keys=Object.keys(payload).sort().join(',');
  if(!['category_id,household_item_ids,versions','household_item_ids,versions'].includes(keys))
    kurashiFail_('BAD_REQUEST','並び順の形式が不正です');
  const ids=payload.household_item_ids,versions=payload.versions;
  if(
     !Array.isArray(ids)||!Array.isArray(versions)||ids.length<2||
     ids.length>500||versions.length!==ids.length||
     ids.some(id=>typeof id!=='string'||!/^item-[A-Za-z0-9_-]{1,110}$/.test(id))||
     versions.some(v=>!Number.isSafeInteger(v)||v<1)||
     new Set(ids).size!==ids.length)
    kurashiFail_('BAD_REQUEST','並び順を確認してください');
  const action='item.reorder',hid=user.householdId,hash=kurashiDigest_(action,payload);
  const lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_();
    const {found}=kurashiCheckOperation_(book,hid,operationId,action,payload);
    let plan;
    if(found){
      plan=found;
      if(!plan||plan.action!==action||!['prepared','completed'].includes(plan.status)||
         !Array.isArray(plan.entities)||plan.entities.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの保存履歴が不正です');
      if(plan.status==='completed')return kurashiReplay_('household_items',plan);
      if(!Array.isArray(plan.before)||plan.before.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの準備履歴が不正です');
    }else{
      if(keys.includes('category_id'))kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','旧形式の並び替えを保留しました');
      const visible=kurashiRows_('household_items',book).filter(x=>
        String(x.value.household_id)===hid&&
        !x.value.is_hidden&&!x.value.deleted_at);
      if(visible.length!==ids.length)
        kurashiFail_('VERSION_CONFLICT','別の端末で一覧が変更されています');
      const byId=new Map(visible.map(x=>[String(x.value.household_item_id),x.value]));
      if(ids.some((id,i)=>!byId.has(id)||Number(byId.get(id).version)!==versions[i]))
        kurashiFail_('VERSION_CONFLICT','別の端末で一覧が変更されています');
      const now=new Date().toISOString();
      const before=ids.map(id=>kurashiPublic_(byId.get(id)));
      const entities=before.map((base,i)=>{
        const next=Object.assign({},base);
        if(Number(next.sort_order)!==i+1){
          next.sort_order=i+1;next.version=Number(next.version)+1;
          next.updated_at=now;
        }
        return next;
      });
      plan={status:'prepared',action,before,entities,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,operationId,hash,plan,payload);
    }
    const rows=kurashiRows_('household_items',book);
    const byRowId=new Map(rows.map(x=>[String(x.value.household_item_id),x]));
    for(let i=0;i<ids.length;i++){
      const foundRow=byRowId.get(ids[i]);
      if(!foundRow||String(foundRow.value.household_id)!==hid||
         foundRow.value.is_hidden||foundRow.value.deleted_at)
        kurashiFail_('RECOVERY_CONFLICT','並び替え対象が変更されています');
      const prior=plan.before[i],next=plan.entities[i];
      if(!prior||!next||String(prior.household_item_id)!==ids[i]||
         String(next.household_item_id)!==ids[i])
        kurashiFail_('RECOVERY_CONFLICT','並び替え履歴が不正です');
      if(kurashiSame_(foundRow.value,next))continue;
      if(!kurashiSame_(foundRow.value,prior))
        kurashiFail_('RECOVERY_CONFLICT','保存途中に日用品が変更されました');
      kurashiReplace_('household_items',foundRow.row,next,book);
    }
    return kurashiCompleteOperation_(book,hid,operationId,hash,plan,{status:'completed',action,
      entities:plan.entities,sequence_no:plan.sequence_no},'household_items','household_items');
  }finally{kurashiReleaseLock_(lock)}
}

/* A product is a globally searchable household master, optionally linked to
 * exactly one item group. A link change updates only the product row; gaps in
 * old group's household_item_order are harmless and existing relative order stays.
 * Prepared journal + before/after row enable exact-operation crash recovery. */
function kurashiSameProduct_(a,b){
  return kurashiSameSchemaRow_('products',a,b);
}
function kurashiProductFields_(payload,strictProduct=false){
  const name=kurashiName_(payload.name);
  const qty=payload.package_quantity,unit=payload.package_unit;
  if((qty===null)!==(unit===null)||
    (qty!==null&&(!Number.isFinite(qty)||typeof qty!=='number'||qty<=0))||
    (unit!==null&&!['個','本','枚','g','kg','mL','L'].includes(unit))||
    (strictProduct&&qty!==null&&(qty>100000||Math.round(qty*1000)!==qty*1000)))
    kurashiFail_('BAD_REQUEST','内容量と単位を確認してください');
  return {name,
    package_quantity:qty===null?'':qty,package_unit:unit===null?'':unit};
}
function kurashiProductGroup_(groupId,hid,book){
  if(groupId===null)return null;
  if(typeof groupId!=='string'||!/^item-[A-Za-z0-9_-]{1,110}$/.test(groupId))
    kurashiFail_('BAD_REQUEST','登録先の日用品を確認してください');
  const matching=kurashiRows_('household_items',book).filter(x=>
    String(x.value.household_item_id)===groupId);
  if(matching.length!==1||String(matching[0].value.household_id)!==hid||
     matching[0].value.deleted_at)
    kurashiFail_('NOT_FOUND','登録先の日用品が見つかりません');
  return groupId;
}
// Only newly created operations opt into the stricter product rules. Old queued
// requests, prepared journals and their hashes are never rewritten.
function kurashiDuplicateProductFields_(a,b,strictProduct=false){
 if(kurashiNormalize_(a.name)!==kurashiNormalize_(b.name))return false;
 if(!strictProduct)return String(a.package_quantity||'')===String(b.package_quantity||'')&&
  String(a.package_unit||'')===String(b.package_unit||'');
 const missing=x=>(x.package_quantity==null||x.package_quantity==='')&&(x.package_unit==null||x.package_unit==='');
 if(missing(a)||missing(b))return missing(a)&&missing(b);
 const units={'個':['個',1],'本':['本',1],'枚':['枚',1],g:['g',1],kg:['g',1000],mL:['mL',1],L:['mL',1000]};
 const x=units[a.package_unit],y=units[b.package_unit],q=Number(a.package_quantity),v=Number(b.package_quantity);
 return Object.prototype.hasOwnProperty.call(units,a.package_unit)&&Object.prototype.hasOwnProperty.call(units,b.package_unit)&&
  x[0]===y[0]&&Number.isFinite(q)&&q>0&&Number.isFinite(v)&&v>0&&Math.abs(q*x[1]-v*y[1])<1e-8;
}
function kurashiSaveProduct_(user,action,payload,operationId,strictProduct=false){
  if(typeof operationId!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(operationId))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const creating=action==='product.create',keys=Object.keys(payload).sort().join(',');
  const createKeys='household_item_id,name,package_quantity,package_unit';
  const editKeys='name,package_quantity,package_unit,product_id,version';
  const linkKeys='household_item_id,product_id,version';
  if(creating?keys!==createKeys:keys!==editKeys&&keys!==linkKeys)
    kurashiFail_('BAD_REQUEST','商品の保存内容を確認してください');
  const hid=user.householdId,hash=kurashiDigest_(action,payload);
  const lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),{found}=kurashiCheckOperation_(book,hid,operationId,action,payload);
    let plan;
    if(found){
      plan=found;
      if(!plan||plan.action!==action||!plan.entity||
         !['prepared','completed'].includes(plan.status))
        kurashiFail_('RECOVERY_CONFLICT','商品の保存履歴が不正です');
      if(plan.status==='completed')return kurashiReplay_('products',plan);
    }else{
      const records=kurashiRows_('products',book),scoped=records.filter(x=>
        String(x.value.household_id)===hid&&!x.value.deleted_at);
      const now=new Date().toISOString();
      let entity,before=null;
      if(creating){
        const fields=kurashiProductFields_(payload,strictProduct);
        const group=kurashiProductGroup_(payload.household_item_id,hid,book);
        if(scoped.some(x=>kurashiDuplicateProductFields_(x.value,fields,strictProduct)))
          kurashiFail_('DUPLICATE','同じ商品・内容量が既にあります');
        const order=Math.max(0,...scoped.filter(x=>
          String(x.value.household_item_id)===group)
          .map(x=>Number(x.value.household_item_order)||0))+1;
        entity={product_id:'product-'+Utilities.getUuid(),household_id:hid,
          household_item_id:group||'',...fields,household_item_order:group?order:'',version:1,
          created_at:now,updated_at:now,deleted_at:''};
      }else{
        const productId=String(payload.product_id||'');
        const match=records.filter(x=>String(x.value.product_id)===productId);
        if(match.length!==1||String(match[0].value.household_id)!==hid||
           match[0].value.deleted_at)
          kurashiFail_('NOT_FOUND','商品が見つかりません');
        if(!Number.isSafeInteger(payload.version)||payload.version<1||
           Number(match[0].value.version)!==payload.version)
          kurashiFail_('VERSION_CONFLICT','別の端末で商品が更新されました');
        before=kurashiPublic_(match[0].value);
        entity={...before};
        if(keys===editKeys){
          const fields=kurashiProductFields_(payload,strictProduct);
          if(scoped.some(x=>String(x.value.product_id)!==productId&&
             kurashiDuplicateProductFields_(x.value,fields,strictProduct)))
            kurashiFail_('DUPLICATE','同じ商品・内容量が既にあります');
          Object.assign(entity,fields);
        }else{
          const group=kurashiProductGroup_(payload.household_item_id,hid,book);
          if(String(entity.household_item_id||'')!==String(group||'')){
            entity.household_item_id=group||'';
            entity.household_item_order=group?
              Math.max(0,...scoped.filter(x=>String(x.value.household_item_id)===group)
                .map(x=>Number(x.value.household_item_order)||0))+1:'';
          }
        }
        entity.version=Number(entity.version)+1;entity.updated_at=now;
      }
      plan={status:'prepared',action,entity,before,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,operationId,hash,plan,payload);
    }
    const entity=plan.entity,productId=String(entity.product_id);
    if(String(entity.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','別家庭の商品履歴です');
    const current=kurashiRows_('products',book).filter(x=>
      String(x.value.product_id)===productId);
    if(current.length>1||current.some(x=>String(x.value.household_id)!==hid))
      kurashiFail_('RECOVERY_CONFLICT','商品IDが重複しています');
    if(!current.length){
      if(!creating)kurashiFail_('RECOVERY_CONFLICT','更新対象の商品がありません');
      kurashiAppend_('products',entity,book);
    }else if(!kurashiSameProduct_(current[0].value,entity)){
      if(creating||!plan.before||!kurashiSameProduct_(current[0].value,plan.before))
        kurashiFail_('RECOVERY_CONFLICT','保存途中に商品が変更されました');
      kurashiReplace_('products',current[0].row,entity,book);
    }
    return kurashiCompleteOperation_(book,hid,operationId,hash,plan,{status:'completed',action,
      entity:kurashiProductPublic_(entity),sequence_no:plan.sequence_no},'products',productId);
  }finally{kurashiReleaseLock_(lock)}
}

/* One logical product reorder for every active product linked to a single item.
 * Each row's before/after image is prepared before any product write. Replays
 * of the SAME operation_id resume a partly written group without double-saving.
 */
function kurashiReorderProducts_(user,payload,operationId){
  if(typeof operationId!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(operationId))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  if(Object.keys(payload).sort().join(',')!=='household_item_id,product_ids,versions')
    kurashiFail_('BAD_REQUEST','商品の並び順の形式が不正です');
  const groupId=payload.household_item_id,ids=payload.product_ids,versions=payload.versions;
  if(typeof groupId!=='string'||!/^item-[A-Za-z0-9_-]{1,110}$/.test(groupId)||
     !Array.isArray(ids)||!Array.isArray(versions)||ids.length<2||
     ids.length>500||versions.length!==ids.length||
     ids.some(id=>typeof id!=='string'||!/^product-[A-Za-z0-9_-]{1,110}$/.test(id))||
     versions.some(v=>!Number.isSafeInteger(v)||v<1)||
     new Set(ids).size!==ids.length)
    kurashiFail_('BAD_REQUEST','商品の並び順を確認してください');
  const action='product.reorder',hid=user.householdId;
  const hash=kurashiDigest_(action,payload);
  const lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_();
    const {found}=kurashiCheckOperation_(book,hid,operationId,action,payload);
    let plan;
    if(found){
      plan=found;
      if(!plan||plan.action!==action||plan.household_item_id!==groupId||
         !['prepared','completed'].includes(plan.status)||
         !Array.isArray(plan.entities)||plan.entities.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの保存履歴が不正です');
      if(plan.status==='completed')return kurashiReplay_('products',plan);
      if(!Array.isArray(plan.before)||plan.before.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの準備履歴が不正です');
    }else{
      kurashiProductGroup_(groupId,hid,book);
      const visible=kurashiRows_('products',book).filter(x=>
        String(x.value.household_id)===hid&&
        String(x.value.household_item_id)===groupId&&!x.value.deleted_at);
      if(visible.length!==ids.length)
        kurashiFail_('VERSION_CONFLICT','別の端末で登録商品が変更されています');
      const byId=new Map(visible.map(x=>[String(x.value.product_id),x.value]));
      if(ids.some((id,i)=>!byId.has(id)||Number(byId.get(id).version)!==versions[i]))
        kurashiFail_('VERSION_CONFLICT','別の端末で登録商品が変更されています');
      const now=new Date().toISOString();
      const before=ids.map(id=>kurashiPublic_(byId.get(id)));
      const entities=before.map((base,i)=>{
        const next=Object.assign({},base);
        if(Number(next.household_item_order)!==i+1){
          next.household_item_order=i+1;
          next.version=Number(next.version)+1;
          next.updated_at=now;
        }
        return next;
      });
      plan={status:'prepared',action,household_item_id:groupId,before,entities,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,operationId,hash,plan,payload);
    }
    const rows=kurashiRows_('products',book);
    const byRowId=new Map(rows.map(x=>[String(x.value.product_id),x]));
    for(let i=0;i<ids.length;i++){
      const record=byRowId.get(ids[i]);
      if(!record||String(record.value.household_id)!==hid||
         String(record.value.household_item_id)!==groupId||record.value.deleted_at)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの対象商品が変更されています');
      const before=plan.before[i],next=plan.entities[i];
      if(!before||!next||String(before.product_id)!==ids[i]||
         String(next.product_id)!==ids[i])
        kurashiFail_('RECOVERY_CONFLICT','商品並び替えの記録が不正です');
      if(kurashiSameProduct_(record.value,next))continue;
      if(!kurashiSameProduct_(record.value,before))
        kurashiFail_('RECOVERY_CONFLICT','保存途中に商品が変更されました');
      kurashiReplace_('products',record.row,next,book);
    }
    return kurashiCompleteOperation_(book,hid,operationId,hash,plan,{status:'completed',action,
      entities:plan.entities.map(kurashiProductPublic_),household_item_id:groupId,sequence_no:plan.sequence_no},'products','itemgroup:'+groupId);
  }finally{kurashiReleaseLock_(lock)}
}

/* Record transactions use a single prepared journal before writing the parent
 * and any child rows. A lost response or partial Sheets write is resumed only
 * by the same operation ID and request hash. No sample data is ever inserted. */
function kurashiCheckOperation_(book,hid,id,action,payload){
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(id))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const hash=kurashiDigest_(action,payload);
  const state=kurashiSyncState_(book,hid);
  if(state){
   if(state.pending&&state.pending.id!==id)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
   const matched=kurashiSyncFindOperation_(book,id);
   if(matched.length>1||matched[0]&&String(matched[0].value.household_id)!==hid)kurashiSyncConflict_();
   if(!matched.length){if(state.pending)kurashiSyncConflict_();return {hash,found:null}}
   const j=matched[0].value;
   if(String(j.request_hash)!==hash)kurashiFail_('OPERATION_REUSED','異なる内容で同じ操作IDを使用できません');
   const found=kurashiSyncParseJournal_(j,book);
   if(found.action!==action||!Number.isSafeInteger(Number(found.sequence_no))||
      (found.status==='prepared'&&(!state.pending||state.pending.row!==matched[0].row))||
      (found.status==='completed'&&Number(found.sequence_no)>state.committed_sequence))kurashiSyncConflict_();
   return {hash,found};
  }
  const rows=kurashiRows_('processed_operations',book);
  const ids=new Set();
  for(const {value:row} of rows){
    const key=String(row.operation_id);
    if(!key||ids.has(key))kurashiFail_('RECOVERY_CONFLICT','保存履歴が重複しています');
    ids.add(key);
  }
  const matched=rows.filter(x=>String(x.value.operation_id)===id);
  if(matched.length>1||matched[0]&&String(matched[0].value.household_id)!==hid)
    kurashiFail_('RECOVERY_CONFLICT','保存操作IDが重複しています');
  if(matched[0]&&String(matched[0].value.request_hash)!==hash)
    kurashiFail_('OPERATION_REUSED','異なる内容で同じ操作IDを使用できません');
  for(const row of rows.filter(x=>String(x.value.household_id)===hid)){
    let state;
    try{state=JSON.parse(String(row.value.result));}catch(_){
      kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
    }
    if(state.status==='prepared'&&String(row.value.operation_id)!==id)
      kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  }
  let found=null;
  if(matched[0]){
    try{found=JSON.parse(String(matched[0].value.result));}catch(_){
      kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
    }
    if(!found||found.action!==action||!['prepared','completed'].includes(found.status))
      kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
  }
  return {hash,found};
}
// Store the exact request only while an operation is prepared. Completed
// responses and the existing request digest remain unchanged.
function kurashiPreparedJson_(plan,payload,hash,managed=false){
 if(!payload||kurashiDigest_(plan.action,payload)!==hash)
   kurashiFail_('RECOVERY_CONFLICT','保存操作の内容が一致しません');
 const result=JSON.stringify({...plan,recovery_payload:payload});
 if(!managed&&result.length>50000)kurashiFail_('BAD_REQUEST','一度に保存する内容が多すぎます');
 return result;
}
// Check every affected row and the journal before allowing recovery writes.
// A row must be exactly its before or after image, or an unwritten insert.
function kurashiVerifyPreparedRows_(book,hid,id,plan){
 const conflict=()=>kurashiFail_('RECOVERY_CONFLICT','保存途中のデータが一致しません。操作は保持されています');
 const cache={},seen=new Set();
 const schema=kurashiSchema_();
 const get=table=>cache[table]||(cache[table]=kurashiRows_(table,book).map(x=>x.value));
 const equal=(table,a,b)=>kurashiSameSchemaRow_(table,a,b,book,schema);
 const keyOf=(table,row)=>String(row?.[schema[table][0]]||'');
 const owned=(table,row)=>{
  if(Object.hasOwn(row,'household_id'))return String(row.household_id)===hid;
  if(table==='record_items')return get('records').some(r=>String(r.record_id)===String(row.record_id)&&String(r.household_id)===hid)||
   (plan.record&&String(plan.record.record_id)===String(row.record_id)&&String(plan.record.household_id)===hid);
  if(table==='receipt_name_mappings')return get('retail_chains').some(r=>String(r.chain_id)===String(row.chain_id)&&String(r.household_id)===hid)||
   (plan.new_chain?.entity?.chain_id===row.chain_id&&plan.new_chain.entity.household_id===hid);
  return false;
 };
 function check(table,before,after){
  if(!after||!owned(table,after)||before&&!owned(table,before))conflict();
  const key=keyOf(table,after),tag=table+':'+key;
  if(!key||seen.has(tag)||before&&keyOf(table,before)!==key)conflict();
  seen.add(tag);
  const rows=get(table).filter(r=>keyOf(table,r)===key);
  if(rows.length>1||!rows.length&&before)conflict();
  if(rows.length&&(!owned(table,rows[0])||!equal(table,rows[0],after)&&(!before||!equal(table,rows[0],before))))conflict();
 }
 const action=plan.action;
 const one={'item.create':'household_items','item.update':'household_items','product.create':'products','product.update':'products','product.delete_unused':'products',
  'store.create':'retail_chains','store.rename':'retail_chains','store.delete':'retail_chains','store.alias.upsert':'retail_chains',
  'alias.upsert':'receipt_name_mappings','alias.link':'receipt_name_mappings','record.item.link':'record_items'};
 let table,entityId;
 if(one[action]){
  table=one[action];
  const requireBefore=!['item.create','product.create','store.create','alias.upsert'].includes(action);
  if(requireBefore&&!plan.before)conflict();
  check(table,plan.before,plan.entity);
  entityId=keyOf(table,plan.entity);
 }else if(action==='product.cleanup_unused'){
  table='products';entityId='unused-products';
  if(!Array.isArray(plan.before)||!Array.isArray(plan.entities)||
     !plan.before.length||plan.before.length!==plan.entities.length||
     plan.entities.some((row,i)=>!row.deleted_at||plan.before[i].deleted_at||plan.before[i].household_item_id))conflict();
  plan.entities.forEach((row,i)=>check(table,plan.before[i],row));
 }else if(action==='item.stock.bulk'){
  table='household_items';entityId='stock-bulk';
  if(!Array.isArray(plan.before)||!Array.isArray(plan.entities)||plan.before.length!==plan.entities.length||!plan.entities.length||plan.entities.length>100)conflict();
  plan.entities.forEach((row,i)=>check(table,plan.before[i],row));
 }else if(action==='item.reorder'||action==='product.reorder'){
  table=action==='item.reorder'?'household_items':'products';
  if(!Array.isArray(plan.before)||!Array.isArray(plan.entities)||plan.before.length!==plan.entities.length||plan.entities.length<2)conflict();
  plan.entities.forEach((row,i)=>check(table,plan.before[i],row));
  entityId=table==='household_items'?'household_items':'itemgroup:'+plan.household_item_id;
 }else if(action==='record.products.bulk'||action==='record.product.register'){
  table='records';entityId=plan.record_id;
  if(!get('records').some(r=>String(r.record_id)===entityId&&String(r.household_id)===hid&&!r.deleted_at)||!Array.isArray(plan.new_products)||!Array.isArray(plan.beforeItems)||!Array.isArray(plan.items)||plan.beforeItems.length!==plan.items.length||!plan.items.length)conflict();
  for(const p of plan.new_products)check('products',null,p.entity);
  plan.items.forEach((row,i)=>{if(row.record_id!==entityId||plan.beforeItems[i].record_id!==entityId)conflict();check('record_items',plan.beforeItems[i],row)});
  for(const c of plan.aliasUpdates||[])check('receipt_name_mappings',c.before,c.after);
 }else if(['record.create','record.create.compound','record.update','record.delete'].includes(action)){
  table='records';
  if(!['record.create','record.create.compound'].includes(action)&&!plan.beforeRecord)conflict();
  if(action==='record.create.compound'){
   if(!Array.isArray(plan.new_products))conflict();
   if(plan.new_chain)check('retail_chains',null,plan.new_chain.entity);
   for(const p of plan.new_products)check('products',null,p.entity);
  }
  check(table,plan.beforeRecord,plan.record);
  entityId=keyOf(table,plan.record);
  const before=plan.beforeItems||[],expired=plan.expiredItems||[];
  if(!Array.isArray(before)||!Array.isArray(expired)||before.length!==expired.length||!Array.isArray(plan.items))conflict();
  if(action==='record.delete'&&plan.items.length)conflict();
  before.forEach((row,i)=>{
   if(String(row.record_id)!==entityId||String(expired[i]?.record_id)!==entityId)conflict();
   check('record_items',row,expired[i]);
  });
  for(const row of plan.aliases||[])check('receipt_name_mappings',null,row);
  for(const row of plan.aliasUpdates||[])check('receipt_name_mappings',row.before,row.after);
  for(const row of plan.items){
   if(String(row.record_id)!==entityId)conflict();
   check('record_items',null,row);
  }
 }else conflict();
 const state=kurashiSyncState_(book,hid);
 const seq=Number(plan.sequence_no),logs=state?kurashiSyncPendingLogs_(book,state).map(x=>x.value):get('change_log'),match=logs.filter(r=>String(r.change_id)===id);
 if(state&&(!state.pending||state.pending.id!==id||state.pending.sequence!==seq))conflict();
 if(!Number.isSafeInteger(seq)||seq<1||match.length>1||match.some(r=>String(r.household_id)!==hid||
  r.entity_type!==table||String(r.entity_id)!==entityId||r.action!==action||Number(r.sequence_no)!==seq)||
  logs.some(r=>String(r.household_id)===hid&&String(r.change_id)!==id&&Number(r.sequence_no)>=seq))conflict();
}
// Recovery is intentionally scoped to a previously prepared operation. No
// caller-supplied row images, operation IDs or replacement payloads are accepted.
function kurashiRecoverPrepared_(user){
 const hid=String(user.householdId),lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 let pending;
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  const rows=state?(state.pending?[kurashiSyncReadRow_(book,'processed_operations',state.pending.row)]:[]):kurashiRows_('processed_operations',book),ids=new Set(),prepared=[];
  for(const {value:j} of rows){
   const id=String(j.operation_id);
   if(!id||ids.has(id))kurashiFail_('RECOVERY_CONFLICT','保存操作IDが重複しています');
   ids.add(id);
   if(String(j.household_id)!==hid)continue;
   let plan;try{plan=state?kurashiSyncParseJournal_(j,book):JSON.parse(String(j.result))}catch(_){kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です')}
   if(!plan||!['prepared','completed'].includes(plan.status))kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
   if(plan.status==='prepared')prepared.push({id,j,plan});
  }
  if(!prepared.length)return {status:'ready',recovered:0};
  if(prepared.length!==1)kurashiFail_('RECOVERY_CONFLICT','複数の保存途中操作が見つかりました');
  pending=prepared[0];
  const {id,j,plan}=pending,payload=plan.recovery_payload;
  if(!payload||typeof payload!=='object'||Array.isArray(payload))
   kurashiFail_('RECOVERY_REQUIRED','元の端末から保存操作を再試行してください');
  if(kurashiDigest_(plan.action,payload)!==String(j.request_hash))
   kurashiFail_('RECOVERY_CONFLICT','保存操作の内容が一致しません');
  kurashiVerifyPreparedRows_(book,hid,id,plan);
 }finally{kurashiReleaseLock_(lock)}
 // The normal handler reacquires the lock and rechecks the ID/hash and row
 // transitions. A concurrent successful replay is simply acknowledged.
 const result=kurashiDispatchOperation_(user,pending.plan.action,pending.plan.recovery_payload,pending.id);
 if(result?.status!=='completed')kurashiFail_('RECOVERY_CONFLICT','保存操作を完了できませんでした');
 return {status:'ready',recovered:1};
}
function kurashiPrepareOperation_(book,hid,id,hash,plan,payload){
  const state=kurashiSyncState_(book,hid),managed=state&&Number.isSafeInteger(state.delta_floor);
  const result=kurashiPreparedJson_(plan,payload,hash,managed);
  if(kurashiSchema_().change_log.includes('affected_targets')&&!managed)kurashiFail_('SCHEMA_CUTOVER_REQUIRED','差分同期の初期化が必要です');
  if(managed)kurashiEncodeTargets_(plan);
  const row=state?state.journal_last_row+1:0,packed=managed?kurashiJournalPack_(result,row+1):{root:result,parts:[]};
  if(state){
   if(state.pending||Number(plan.sequence_no)!==state.committed_sequence+1)kurashiSyncConflict_();
   const pending={id,hash,action:plan.action,sequence:Number(plan.sequence_no),row,
    ...(packed.parts.length?{prepare_end:row+packed.parts.length,ready:false}:{})};
   kurashiSyncWriteState_({...state,pending});
  }
  kurashiAppend_('processed_operations',{
    household_id:hid,operation_id:id,request_hash:hash,result:packed.root,processed_at:plan.updated_at
  },book);
  if(packed.parts.length)kurashiJournalWriteParts_(book,hid,id,hash,'prepared',plan.updated_at,packed.parts,row+1);
  if(state)SpreadsheetApp.flush();
  if(managed&&packed.root!==result){
   kurashiSyncParseJournal_(kurashiSyncReadRow_(book,'processed_operations',row).value,book);
   if(packed.parts.length)kurashiSyncWriteState_({...state,pending:{...kurashiSyncStateCache_.pending,ready:true}});
  }
}
function kurashiCompleteOperation_(book,hid,id,hash,plan,result,entityType,entityId){
  const state=kurashiSyncState_(book,hid);
  if(state&&(!state.pending||state.pending.id!==id||state.pending.hash!==hash||
     state.pending.sequence!==Number(plan.sequence_no)))kurashiSyncConflict_();
  if(state&&Number.isSafeInteger(state.delta_floor)){
   if(kurashiCleanupCandidateIds_(plan).size)SpreadsheetApp.flush();
   kurashiTrackCleanup_(book,hid,plan);
  }
  if(state)SpreadsheetApp.flush();
  const logs=state?kurashiSyncPendingLogs_(book,state):kurashiRows_('change_log',book);
  const affected=state&&Number.isSafeInteger(state.delta_floor)?kurashiEncodeTargets_(plan):null;
  const matching=logs.filter(x=>String(x.value.change_id)===id);
  if(matching.length>1||matching.some(x=>
    String(x.value.household_id)!==hid||
    String(x.value.entity_type)!==entityType||
    String(x.value.entity_id)!==entityId||
    String(x.value.action)!==plan.action||
    (affected!==null&&String(x.value.affected_targets)!==affected)||
    Number(x.value.sequence_no)!==Number(plan.sequence_no)))
    kurashiFail_('RECOVERY_CONFLICT','変更履歴が不正です');
  if(!matching.length){
    if(logs.some(x=>String(x.value.household_id)===hid&&
      Number(x.value.sequence_no)>=Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','変更履歴が競合しています');
    kurashiAppend_('change_log',{
      change_id:id,sequence_no:plan.sequence_no,household_id:hid,
      entity_type:entityType,entity_id:entityId,
      action:plan.action,occurred_at:plan.updated_at,
      ...(affected!==null?{affected_targets:affected}:{})
    },book);
  }
  if(state)SpreadsheetApp.flush();
  const journal=(state?[kurashiSyncReadRow_(book,'processed_operations',state.pending.row)]:kurashiRows_('processed_operations',book)).filter(x=>
    String(x.value.household_id)===hid&&String(x.value.operation_id)===id&&String(x.value.request_hash)===hash);
  if(journal.length!==1)kurashiFail_('RECOVERY_CONFLICT','保存履歴が見つかりません');
  const managed=state&&Number.isSafeInteger(state.delta_floor),p=state?.pending;
  const json=JSON.stringify(result),start=p?(p.prepare_end||p.row)+1:0;
  const packed=managed?kurashiJournalPack_(json,start):{root:json,parts:[]};
  let pending=p;
  if(packed.parts.length){
   pending={...p,completion_end:start+packed.parts.length-1};
   kurashiSyncWriteState_({...state,pending});
   kurashiJournalWriteParts_(book,hid,id,hash,'completed',plan.updated_at,packed.parts,start);
   SpreadsheetApp.flush();
   kurashiSyncParseJournal_({household_id:hid,operation_id:id,request_hash:hash,result:packed.root},book);
  }else if(p?.completion_end)kurashiSyncConflict_();
  kurashiReplace_('processed_operations',journal[0].row,{
    household_id:hid,operation_id:id,request_hash:hash,
    result:packed.root,processed_at:plan.updated_at
  },book);
  if(state){
   SpreadsheetApp.flush();
   kurashiJournalRetire_(book,hid,pending,pending.row+1,pending.prepare_end||pending.row);
   kurashiSyncWriteState_({...state,committed_sequence:pending.sequence,committed_operation_id:id,
      journal_last_row:Math.max(pending.prepare_end||pending.row,pending.completion_end||pending.row),pending:null});
   if(kurashiBundle_&&affected!==null)kurashiBundle_.lastCommit={sequence:pending.sequence,targets:affected,id};
  }
  return result;
}
function kurashiSameSchemaRow_(name,a,b,book,schema=kurashiSchema_()){
  return schema[name].filter(k=>k!=='cleanup_after').every(k=>String(kurashiCellValue_(name,k,a[k],book)??'')===
   String(kurashiCellValue_(name,k,b[k],book)??''));
}
// Write adjacent new rows as one Sheets call. Verify already-written rows
// before retrying a partially completed journaled operation; never duplicate
// a receipt line or replace a row belonging to a different operation.
function kurashiEnsureNewRows_(name,idField,entries,hid,book){
 if(!entries.length)return;
 const rows=kurashiSyncStateCache_&&Number.isSafeInteger(kurashiSyncStateCache_.delta_floor)?kurashiFindWriteRows_(book,name,idField,entries.map(e=>e[idField])):kurashiRows_(name,book),byId=new Map(),schema=kurashiSchema_();
 for(const row of rows){
  const key=String(row.value[idField]);
  if(byId.has(key))kurashiFail_('RECOVERY_CONFLICT','保存行IDが重複しています');
  byId.set(key,row);
 }
 const seen=new Set(),missing=[];
 for(const entity of entries){
  const key=String(entity[idField]);
  if(!key||seen.has(key))kurashiFail_('RECOVERY_CONFLICT','保存行IDが重複しています');
  seen.add(key);
  const existing=byId.get(key);
  if(existing){
   if(name!=='record_items'&&name!=='receipt_name_mappings'&&
      String(existing.value.household_id)!==hid)
    kurashiFail_('RECOVERY_CONFLICT','保存先が一致しません');
   if(!kurashiSameSchemaRow_(name,existing.value,entity,book,schema))
    kurashiFail_('RECOVERY_CONFLICT','保存途中の行内容が一致しません');
  }else missing.push(entity);
 }
 if(!missing.length)return;
 const sheet=kurashiSheet_(name,book,schema),headers=schema[name];
 const values=missing.map(entry=>headers.map(k=>
  entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book)));
 const row=sheet.getLastRow()+1;
 kurashiTextDateColumns_(name,sheet,row,values.length,headers);
 kurashiWriteRows_(name,book,sheet,row,headers,values);
}
function kurashiEnsureNewRow_(name,idField,entity,hid,book){
  const id=String(entity[idField]);
  const matches=kurashiFindWriteRows_(book,name,idField,[id]);
  if(matches.length>1||matches.some(x=>
    name!=='record_items'&&name!=='receipt_name_mappings'&&String(x.value.household_id)!==hid))
    kurashiFail_('RECOVERY_CONFLICT','保存行IDが重複しています');
  if(matches.length){
    if(!kurashiSameSchemaRow_(name,matches[0].value,entity,book))
      kurashiFail_('RECOVERY_CONFLICT','保存途中の行内容が一致しません');
  }else kurashiAppend_(name,entity,book);
}
function kurashiCreateStore_(user,payload,id){
  if(Object.keys(payload).sort().join(',')!=='name')
    kurashiFail_('BAD_REQUEST','店舗登録の形式が不正です');
  const hid=user.householdId,action='store.create';
  const lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiReplay_('retail_chains',plan);
    if(!plan){
      const name=kurashiName_(payload.name);
      const normalized=kurashiNormalize_(name);
      if(kurashiRows_('retail_chains',book).some(x=>String(x.value.household_id)===hid&&
        !x.value.deleted_at&&(kurashiNormalize_(x.value.canonical_name)===normalized||kurashiStoreAliasList_(x.value.aliases).some(a=>kurashiNormalize_(a)===normalized))))
        kurashiFail_('DUPLICATE','同じチェーンが登録されています。選択して使用してください');
      const now=new Date().toISOString();
      plan={status:'prepared',action,
        entity:{chain_id:'chain-'+Utilities.getUuid(),household_id:hid,
          canonical_name:name,aliases:'',version:1,updated_at:now,deleted_at:''},
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
    }
    if(!plan.entity||String(plan.entity.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','チェーン登録履歴が不正です');
    kurashiEnsureNewRow_('retail_chains','chain_id',plan.entity,hid,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
    },'retail_chains',plan.entity.chain_id);
  }finally{kurashiReleaseLock_(lock)}
}
function kurashiRecordDate_(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))
    kurashiFail_('BAD_REQUEST','記録日を確認してください');
  const y=Number(date.slice(0,4)),m=Number(date.slice(5,7)),d=Number(date.slice(8,10));
  const utc=new Date(Date.UTC(y,m-1,d));
  if(y<2000||y>2100||utc.getUTCFullYear()!==y||
     utc.getUTCMonth()+1!==m||utc.getUTCDate()!==d)
    kurashiFail_('BAD_REQUEST','記録日を確認してください');
  return date;
}
function kurashiRawName_(raw){
  if(typeof raw!=='string'||raw.length>120||/^[=+@\-]/.test(raw.trim())||
     /[\x00-\x1f\x7f<>]/.test(raw))
    kurashiFail_('BAD_REQUEST','明細名を確認してください');
  return raw.trim();
}
/* OCR names are immutable. Prepare new aliases before journaling a record. */
function kurashiAliasIndex_(book,chainId,lines){
 const index=new Map();
 const managed=kurashiSyncStateCache_&&Number.isSafeInteger(kurashiSyncStateCache_.delta_floor);
 const keys=managed?[...new Set(lines.map(line=>kurashiNormalize_(kurashiRawName_(line?.raw_name))).filter(Boolean))]:[];
 const rows=managed?
  kurashiFindWriteRows_(book,'receipt_name_mappings','normalized_receipt_name',keys).filter(x=>String(x.value.chain_id)===chainId):
  kurashiRows_('receipt_name_mappings',book);
 for(const {value} of rows){
  const key=String(value.chain_id)+'|'+String(value.normalized_receipt_name);
  if(index.has(key))kurashiFail_('RECOVERY_CONFLICT','同じチェーンのOCR名が重複しています');
  index.set(key,{...value});
 }
 return index;
}
function kurashiPlanAlias_(raw,chainId,productId,index,newRows,updates,now){
 const original=kurashiRawName_(raw);
 if(!original)return '';
 const normalized=kurashiNormalize_(original),key=chainId+'|'+normalized;
 if(index.has(key)){
  const alias=index.get(key),id=String(alias.receipt_name_id);
  // An explicitly linked receipt item can teach the OCR dictionary in the
  // same journaled record operation. A second line with the same OCR name
  // must not overwrite the first mapping in this receipt.
  if(productId&&String(alias.auto_match_product_id||'')!==String(productId)){
   const fresh=newRows.find(x=>x.receipt_name_id===id);
   const planned=updates.find(x=>x.before.receipt_name_id===id);
   if(fresh){
    if(!fresh.auto_match_product_id)fresh.auto_match_product_id=productId;
   }else if(!planned){
    const before=kurashiPublic_(alias);
    const after={...before,auto_match_product_id:productId,
     version:Number(before.version)+1,updated_at:now};
    updates.push({before,after});
   }
  }
  return id;
 }
 const entity={receipt_name_id:'alias-'+Utilities.getUuid(),auto_match_product_id:productId||'',
  chain_id:chainId,normalized_receipt_name:normalized,ocr_name:original,
  version:1,updated_at:now};
 index.set(key,entity);newRows.push(entity);
 return entity.receipt_name_id;
}
/* Suggestions are metadata only; an undecided suggestion has an empty kind. */
function kurashiRecordLineFields_(line) {
 if(!line||typeof line!=='object'||Array.isArray(line))kurashiFail_('BAD_REQUEST','明細の形式が不正です');
 const allowed=new Set(['raw_name','non_ocr_name','linked_product_id','quantity',
  'line_total_tax_included','product_name_candidate','candidate_match_type','package_quantity_candidate','package_unit_candidate',
  'line_pricing','line_total_before_discount_tax_included']);
 if(Object.keys(line).some(k=>!allowed.has(k))||
    !['raw_name','linked_product_id','quantity','line_total_tax_included']
      .every(k=>Object.prototype.hasOwnProperty.call(line,k)))
  kurashiFail_('BAD_REQUEST','明細の形式が不正です');
 const name=line.product_name_candidate===undefined?'':kurashiRawName_(line.product_name_candidate);
 const kind=line.candidate_match_type===undefined?'':line.candidate_match_type;
 if(typeof kind!=='string'||(name&&!['','existing','new'].includes(kind))||(!name&&kind!==''))
  kurashiFail_('BAD_REQUEST','商品名候補の形式が不正です');
 const quantity=line.package_quantity_candidate??null,unit=line.package_unit_candidate??null;
 if((quantity===null)!==(unit===null)||quantity!==null&&
    (!name||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0||quantity>100000||
     Math.round(quantity*1000)!==quantity*1000||!['個','本','枚','g','kg','mL','L'].includes(unit)))
  kurashiFail_('BAD_REQUEST','内容量候補の形式が不正です');
 return {name,kind,quantity:quantity??'',unit:unit??''};
}

function kurashiCompoundKey_(key){
 if(typeof key!=='string'||!/^local-[A-Za-z0-9_-]{1,100}$/.test(key))kurashiFail_('BAD_REQUEST','一時IDを確認してください');
 return key;
}
function kurashiCompoundProduct_(spec,active,hid,book,now,loose=false){
 if(!spec||Object.keys(spec).sort().join(',')!=='household_item_id,key,name,package_quantity,package_unit')kurashiFail_('BAD_REQUEST','商品登録の形式が不正です');
 const key=kurashiCompoundKey_(spec.key),fields=kurashiProductFields_(spec,true),group=kurashiProductGroup_(spec.household_item_id,hid,book);
 const normalize=n=>kurashiNormalize_(n).replace(/[\s\p{P}\p{S}]/gu,'');
 if(active.some(p=>kurashiDuplicateProductFields_(p,fields,true)||loose&&normalize(p.name)===normalize(fields.name)&&kurashiDuplicateProductFields_({...p,name:fields.name},fields,true)))
  kurashiFail_('DUPLICATE','同じ商品・内容量が既にあります');
 const order=group?Math.max(0,...active.filter(p=>String(p.household_item_id)===group).map(p=>Number(p.household_item_order)||0))+1:'';
 return {key,entity:{product_id:'product-'+Utilities.getUuid(),household_id:hid,household_item_id:group||'',...fields,household_item_order:order,version:1,created_at:now,updated_at:now,deleted_at:''}};
}
// Validate only new operations. Completed/prepared journal replays keep their
// original payload hash and result. Persist canonical JSON strings, not objects.
function kurashiRecordPricing_(payload,recordType,original=null){
 const provided=Object.prototype.hasOwnProperty.call(payload,'receipt_pricing');
 const lineHasPricing=(payload.items||[]).some(line=>line&&
  (Object.prototype.hasOwnProperty.call(line,'line_pricing')||Object.prototype.hasOwnProperty.call(line,'line_total_before_discount_tax_included')));
 if(!provided){
  if(original?.receipt_pricing)kurashiFail_('RECEIPT_PRICING_UPDATE_REQUIRED','価格情報のあるレシートは新版で編集してください');
  if(lineHasPricing)kurashiFail_('BAD_REQUEST','レシート価格情報を確認してください');
  return null;
 }
 if(recordType!=='receipt'||!kurashiSchema_().records.includes('receipt_pricing'))
  kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','価格情報に対応するデータ構造が必要です');
 const result=globalThis.KurashiReceiptPricing.storage(payload.receipt_pricing,payload.items);
 if(result.status!=='calculated')kurashiFail_('BAD_REQUEST','レシート価格情報が一致しません: '+result.reason);
 return result;
}
function kurashiCreateRecord_(user,payload,id,compound=false){
  const fields=Object.keys(payload).filter(k=>k!=='receipt_pricing').sort().join(',');
  if(fields!==(compound?'chain_id,items,new_chain,new_products,record_date,record_type':'chain_id,items,record_date,record_type'))
    kurashiFail_('BAD_REQUEST','記録保存の形式が不正です');
  const hid=user.householdId,action=compound?'record.create.compound':'record.create';
  const lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiPublic_(plan);
    if(!plan){
      if(!['receipt','price_tag'].includes(payload.record_type))
        kurashiFail_('BAD_REQUEST','記録の種類を確認してください');
      const date=kurashiRecordDate_(payload.record_date);
      if(!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)
        kurashiFail_('BAD_REQUEST','記録明細を確認してください');
      const pricing=kurashiRecordPricing_(payload,payload.record_type);
      const now=new Date().toISOString(),recordId='record-'+Utilities.getUuid(),new_products=[],productMap=new Map();
      let chainId=payload.chain_id,new_chain=null;
      const chains=kurashiRows_('retail_chains',book);
      if(compound){
       const state=kurashiSyncState_(book,hid);
       if(!state||!Number.isSafeInteger(state.delta_floor))kurashiFail_('UNSUPPORTED','差分同期が必要です');
       if(!Array.isArray(payload.new_products)||payload.new_products.length>payload.items.length||(!payload.new_chain&&!payload.new_products.length))kurashiFail_('BAD_REQUEST','一括登録の形式が不正です');
       if(payload.new_chain!==null){
        const c=payload.new_chain;
        if(!c||Object.keys(c).sort().join(',')!=='key,name'||c.key!==chainId)kurashiFail_('BAD_REQUEST','チェーン登録の形式が不正です');
        const key=kurashiCompoundKey_(c.key),name=kurashiName_(c.name),normalized=kurashiNormalize_(name);
        if(chains.some(x=>String(x.value.household_id)===hid&&!x.value.deleted_at&&(kurashiNormalize_(x.value.canonical_name)===normalized||kurashiStoreAliasList_(x.value.aliases).some(a=>kurashiNormalize_(a)===normalized))))kurashiFail_('DUPLICATE','同じチェーンが登録されています');
        chainId='chain-'+Utilities.getUuid();
        new_chain={key,entity:{chain_id:chainId,household_id:hid,canonical_name:name,aliases:'',version:1,updated_at:now,deleted_at:''}};
       }
      }
      if(!new_chain&&chains.filter(x=>String(x.value.chain_id)===chainId&&String(x.value.household_id)===hid&&!x.value.deleted_at).length!==1)kurashiFail_('NOT_FOUND','チェーンが見つかりません');
      const active=kurashiRows_('products',book).map(x=>x.value).filter(x=>String(x.household_id)===hid&&!x.deleted_at);
      const productIds=new Set(active.map(x=>String(x.product_id)));
      if(compound)for(const p of payload.new_products){
       if(!p||p.household_item_id!==null||productMap.has(p.key)||!payload.items.some(line=>line?.linked_product_id===p.key))kurashiFail_('BAD_REQUEST','新規商品を確認してください');
       const entry=kurashiCompoundProduct_(p,active,hid,book,now);
       new_products.push(entry);productMap.set(entry.key,entry.entity.product_id);active.push(entry.entity);productIds.add(entry.entity.product_id);
      }
      const aliasIndex=new_chain?new Map():kurashiAliasIndex_(book,chainId,payload.items),newAliases=[],aliasUpdates=[];
      const lineItems=payload.items.map((line,n)=>{
        const suggestion=kurashiRecordLineFields_(line);
        const prod=productMap.get(line.linked_product_id)||line.linked_product_id;
        if(prod!==null&&(typeof prod!=='string'||!productIds.has(prod)))
          kurashiFail_('NOT_FOUND','商品が見つかりません');
        const qty=line.quantity,amount=line.line_total_tax_included;
        if(!Number.isSafeInteger(qty)||qty<=0||!Number.isSafeInteger(amount)||amount<0)
          kurashiFail_('BAD_REQUEST','数量・税込金額を確認してください');
        const confirmed=line.non_ocr_name===undefined?'':kurashiRawName_(line.non_ocr_name);
        if(line.non_ocr_name!==undefined&&(!confirmed||String(line.raw_name||'').trim()))
          kurashiFail_('BAD_REQUEST','写真確認名はOCR名と同時登録できません');
        const receiptNameId=confirmed?'':kurashiPlanAlias_(line.raw_name,chainId,prod,
          aliasIndex,newAliases,aliasUpdates,now);
        return {record_item_id:'recorditem-'+Utilities.getUuid(),
          record_id:recordId,line_order:n+1,receipt_name_id:receiptNameId,non_ocr_name:confirmed,
          linked_product_id:prod||'',quantity:qty,line_total_tax_included:amount,
          ...(pricing?pricing.lineFields[n]:{}),
          product_name_candidate:suggestion.name,candidate_match_type:suggestion.kind,
          package_quantity_candidate:suggestion.quantity,package_unit_candidate:suggestion.unit,
          created_at:now,updated_at:now,version:1,deleted_at:''};
      });
      plan={status:'prepared',action,
        record:{record_id:recordId,household_id:hid,
          record_type:payload.record_type,chain_id:chainId,
          record_date:date,...(pricing?{receipt_pricing:pricing.receipt_pricing}:{}),
          created_at:now,updated_at:now,version:1,deleted_at:''},
        items:lineItems,aliases:newAliases,aliasUpdates,...(compound?{new_chain,new_products}:{}),
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
    }else if(compound)kurashiVerifyPreparedRows_(book,hid,id,plan);
    if(!plan.record||String(plan.record.household_id)!==hid||
       !Array.isArray(plan.items)||!plan.items.length||
       plan.items.some(x=>String(x.record_id)!==String(plan.record.record_id)))
      kurashiFail_('RECOVERY_CONFLICT','記録保存の履歴が不正です');
    if(plan.new_chain)kurashiEnsureNewRow_('retail_chains','chain_id',plan.new_chain.entity,hid,book);
    if(compound)kurashiEnsureNewRows_('products','product_id',plan.new_products.map(p=>p.entity),hid,book);
    kurashiEnsureNewRows_('receipt_name_mappings','receipt_name_id',plan.aliases||[],hid,book);
    for(const change of plan.aliasUpdates||[])
      kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',
        change.before,change.after,book);
    kurashiEnsureNewRow_('records','record_id',plan.record,hid,book);
    kurashiEnsureNewRows_('record_items','record_item_id',plan.items,hid,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,record:plan.record,...(compound?{new_chain:plan.new_chain,new_products:plan.new_products.map(p=>({key:p.key,entity:kurashiProductPublic_(p.entity)}))}:{}),
      items:plan.items,aliases:[...(plan.aliases||[]),...(plan.aliasUpdates||[]).map(x=>x.after)],sequence_no:plan.sequence_no
    },'records',plan.record.record_id);
  }finally{kurashiReleaseLock_(lock)}
}

/**
 * Record updates and soft deletes are one journaled transaction:
 * record parent + tombstones for old lines + replacement lines. Replays
 * after a partial Sheets write must re-use the exact operation ID.
 */
function kurashiFindWriteRows_(book,table,column,keys){
 const wanted=new Set(keys.map(String)),cache=kurashiRowCache_(book);
 if(cache?.has(table)||!kurashiSyncStateCache_||!Number.isSafeInteger(kurashiSyncStateCache_.delta_floor))
  return kurashiRows_(table,book).filter(x=>wanted.has(String(x.value[column])));
 return kurashiDeltaLookup_(book,table,column,wanted,false,true);
}
function kurashiRecordTransition_(name,idField,before,after,book){
 const found=kurashiFindWriteRows_(book,name,idField,[after[idField]]);
 if(found.length!==1)kurashiFail_('RECOVERY_CONFLICT','更新対象の行が見つかりません');
 if(kurashiSameSchemaRow_(name,found[0].value,after,book))return;
 if(!kurashiSameSchemaRow_(name,found[0].value,before,book))
   kurashiFail_('RECOVERY_CONFLICT','更新途中の行内容が一致しません');
 kurashiReplace_(name,found[0].row,after,book);
}
function kurashiMutateRecord_(user,action,payload,id){
 const deleting=action==='record.delete';
 const fields=Object.keys(payload).filter(k=>deleting||k!=='receipt_pricing').sort().join(',');
 if(!deleting&&fields!=='chain_id,items,record_date,record_id,version'||
    deleting&&fields!=='record_id,version')
  kurashiFail_('BAD_REQUEST','レシート更新の形式が不正です');
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const recordId=String(payload.record_id||'');
   const matches=kurashiFindWriteRows_(book,'records','record_id',[recordId]);
   if(matches.length!==1||String(matches[0].value.household_id)!==hid||
      matches[0].value.deleted_at)
     kurashiFail_('NOT_FOUND','更新対象の記録がありません');
   const original=kurashiPublic_(matches[0].value);
   if(!Number.isInteger(payload.version)||payload.version!==Number(original.version))
     kurashiFail_('VERSION_CONFLICT','レシートが他の端末で更新されています');
   const oldRows=kurashiFindWriteRows_(book,'record_items','record_id',[recordId]).filter(x=>!x.value.deleted_at);
   const now=new Date().toISOString(),next={...original,version:Number(original.version)+1,
    updated_at:now};
   let fresh=[],aliasUpdates=[];
   if(deleting){
    next.deleted_at=now;
   }else{
    const chain=kurashiRows_('retail_chains',book).filter(x=>
     String(x.value.chain_id)===payload.chain_id&&
     String(x.value.household_id)===hid&&(!x.value.deleted_at||String(original.chain_id)===String(payload.chain_id)));
    if(chain.length!==1)kurashiFail_('NOT_FOUND','チェーンがありません');
    const date=kurashiRecordDate_(payload.record_date);
    if(!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)
     kurashiFail_('BAD_REQUEST','明細を確認してください');
    const pricing=kurashiRecordPricing_(payload,original.record_type,original);
    if(pricing)next.receipt_pricing=pricing.receipt_pricing;
    const known=new Set(kurashiRows_('products',book).filter(x=>
     String(x.value.household_id)===hid&&!x.value.deleted_at)
     .map(x=>String(x.value.product_id)));
    const aliasIndex=kurashiAliasIndex_(book,payload.chain_id,payload.items),newAliases=[];
    fresh=payload.items.map((line,n)=>{
     const suggestion=kurashiRecordLineFields_(line);
     const prod=line.linked_product_id;
     if(prod!==null&&(!known.has(prod)||typeof prod!=='string'))
       kurashiFail_('NOT_FOUND','商品がありません');
     if(!Number.isSafeInteger(line.quantity)||line.quantity<=0||
        !Number.isSafeInteger(line.line_total_tax_included)||line.line_total_tax_included<0)
       kurashiFail_('BAD_REQUEST','数量・税込金額を確認してください');
     const confirmed=line.non_ocr_name===undefined?'':kurashiRawName_(line.non_ocr_name);
     if(line.non_ocr_name!==undefined&&(!confirmed||String(line.raw_name||'').trim()))
       kurashiFail_('BAD_REQUEST','写真確認名はOCR名と同時登録できません');
     const receiptNameId=confirmed?'':kurashiPlanAlias_(line.raw_name,payload.chain_id,prod,
       aliasIndex,newAliases,aliasUpdates,now);
     return {record_item_id:'recorditem-'+Utilities.getUuid(),
      record_id:recordId,line_order:n+1,receipt_name_id:receiptNameId,non_ocr_name:confirmed,
      linked_product_id:prod||'',quantity:line.quantity,
      line_total_tax_included:line.line_total_tax_included,
      ...(pricing?pricing.lineFields[n]:{}),
      product_name_candidate:suggestion.name,candidate_match_type:suggestion.kind,
          package_quantity_candidate:suggestion.quantity,package_unit_candidate:suggestion.unit,
      created_at:now,updated_at:now,version:1,deleted_at:''};
    });
    next.chain_id=payload.chain_id;next.record_date=date;
    next.aliasesToCreate=newAliases;
   }
   const originals=oldRows.map(x=>kurashiPublic_(x.value));
   const expired=originals.map(x=>({...x,deleted_at:now,updated_at:now,version:Number(x.version)+1}));
   const aliases=next.aliasesToCreate||[];
   delete next.aliasesToCreate;
   plan={status:'prepared',action,beforeRecord:original,record:next,
    beforeItems:originals,expiredItems:expired,items:fresh,aliases,aliasUpdates,
    sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  if(!plan.beforeRecord||!plan.record||
     String(plan.record.record_id)!==String(payload.record_id)||
     String(plan.record.household_id)!==hid||
     !Array.isArray(plan.beforeItems)||!Array.isArray(plan.expiredItems)||
     plan.beforeItems.length!==plan.expiredItems.length||
     !Array.isArray(plan.items))
    kurashiFail_('RECOVERY_CONFLICT','レシート変更履歴が不正です');
  kurashiRecordTransition_('records','record_id',plan.beforeRecord,plan.record,book);
  for(let i=0;i<plan.beforeItems.length;i++)
   kurashiRecordTransition_('record_items','record_item_id',
    plan.beforeItems[i],plan.expiredItems[i],book);
  kurashiEnsureNewRows_('receipt_name_mappings','receipt_name_id',plan.aliases||[],hid,book);
  for(const change of plan.aliasUpdates||[])
   kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',
    change.before,change.after,book);
  kurashiEnsureNewRows_('record_items','record_item_id',plan.items,hid,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,record:plan.record,items:plan.items,
   aliases:[...(plan.aliases||[]),...(plan.aliasUpdates||[]).map(x=>x.after)],
   sequence_no:plan.sequence_no
  },'records',plan.record.record_id);
 }finally{kurashiReleaseLock_(lock)}
}



/* Journaled update of one saved receipt line; other lines and OCR aliases
 * are immutable. The parent record is checked for ownership and deletion. */
// One durable journal and sequence for an entire confirmed AI candidate set.
// Validate all candidates before writing any business row.
// Shared replay-safe transition writer: validate every target before writing
// any row, then write contiguous physical ranges without changing other rows.
function kurashiApplyRowTransitions_(book,table,idField,before,after){
 if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length)kurashiSyncConflict_();
 if(!after.length)return;
 const rows=kurashiFindWriteRows_(book,table,idField,after.map(i=>i[idField])),byId=new Map(rows.map(x=>[String(x.value[idField]),x])),updates=[];
 if(rows.length!==after.length||byId.size!==after.length)kurashiSyncConflict_();
 const schema=kurashiSchema_(),headers=schema[table],sheet=kurashiSheet_(table,book,schema),seen=new Set();
 after.forEach((next,i)=>{
  const key=String(next[idField]),row=byId.get(key);
  if(!row||seen.has(key)||String(before[i]?.[idField])!==key)kurashiSyncConflict_();
  seen.add(key);
  if(kurashiSameSchemaRow_(table,row.value,next,book,schema))return;
  if(!kurashiSameSchemaRow_(table,row.value,before[i],book,schema))kurashiSyncConflict_();
  updates.push({row:row.row,values:headers.map(k=>next[k]==null?'':kurashiCellValue_(table,k,next[k],book))});
 });
 updates.sort((a,b)=>a.row-b.row);
 for(let i=0;i<updates.length;){
  let j=i+1;while(j<updates.length&&updates[j].row===updates[j-1].row+1)j++;
  kurashiTextDateColumns_(table,sheet,updates[i].row,j-i,headers);
  kurashiWriteRows_(table,book,sheet,updates[i].row,headers,updates.slice(i,j).map(x=>x.values));i=j;
 }
}
function kurashiStockBulk_(user,payload,id){
 const action='item.stock.bulk',hid=user.householdId,lock=LockService.getScriptLock();
 const bad=()=>kurashiFail_('BAD_REQUEST','在庫の一括更新形式が不正です');
 if(Object.keys(payload).sort().join(',')!=='items'||!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)bad();
 const ids=new Set();
 for(const e of payload.items){
  if(!e||Object.keys(e).sort().join(',')!=='household_item_id,in_stock,version'||typeof e.household_item_id!=='string'||!e.household_item_id||e.household_item_id.length>120||ids.has(e.household_item_id)||typeof e.in_stock!=='boolean'||!Number.isSafeInteger(e.version)||e.version<1)bad();
  ids.add(e.household_item_id);
 }
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor))kurashiFail_('UNSUPPORTED','差分同期が必要です');
  const check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiReplay_('household_items',plan);
  if(!plan){
   const rows=kurashiFindWriteRows_(book,'household_items','household_item_id',[...ids]),byId=new Map(rows.map(x=>[String(x.value.household_item_id),x.value]));
   if(rows.length!==ids.size||byId.size!==ids.size||payload.items.some(e=>!byId.has(e.household_item_id)||String(byId.get(e.household_item_id).household_id)!==hid||byId.get(e.household_item_id).deleted_at))
    kurashiFail_('NOT_FOUND','在庫更新対象が見つかりません');
   if(payload.items.some(e=>Number(byId.get(e.household_item_id).version)!==e.version))kurashiFail_('VERSION_CONFLICT','別の端末で変更されています');
   const now=new Date().toISOString(),before=payload.items.map(e=>kurashiPublic_(byId.get(e.household_item_id)));
   const entities=before.map((row,i)=>({...row,in_stock:payload.items[i].in_stock,version:Number(row.version)+1,updated_at:now}));
   plan={status:'prepared',action,before,entities,sequence_no:state.committed_sequence+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }else kurashiVerifyPreparedRows_(book,hid,id,plan);
  kurashiApplyRowTransitions_(book,'household_items','household_item_id',plan.before,plan.entities);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,entities:plan.entities,sequence_no:plan.sequence_no},'household_items','stock-bulk');
 }finally{kurashiReleaseLock_(lock)}
}
// User-confirmed product registration: preserve the same OCR sibling group
// and optional dictionary learning, but commit all affected rows once.
function kurashiRegisterRecordProduct_(user,payload,id){
 const action='record.product.register',hid=user.householdId,lock=LockService.getScriptLock();
 const bad=()=>kurashiFail_('BAD_REQUEST','商品登録の形式が不正です'),conflict=()=>kurashiFail_('VERSION_CONFLICT','明細または読み取り名が変更されました');
 if(Object.keys(payload).sort().join(',')!=='alias,items,product,record_id,source_item_id'||typeof payload.record_id!=='string'||typeof payload.source_item_id!=='string'||!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)bad();
 const ids=new Set();
 for(const e of payload.items){
  if(!e||Object.keys(e).sort().join(',')!=='record_item_id,version'||typeof e.record_item_id!=='string'||ids.has(e.record_item_id)||!Number.isSafeInteger(e.version)||e.version<1)bad();
  ids.add(e.record_item_id);
 }
 if(!ids.has(payload.source_item_id))bad();
 if(payload.alias!==null&&(!payload.alias||Object.keys(payload.alias).sort().join(',')!=='receipt_name_id,version'||typeof payload.alias.receipt_name_id!=='string'||!Number.isSafeInteger(payload.alias.version)||payload.alias.version<1))bad();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor))kurashiFail_('UNSUPPORTED','差分同期が必要です');
  const check=kurashiCheckOperation_(book,hid,id,action,payload);let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const records=kurashiFindWriteRows_(book,'records','record_id',[payload.record_id]);
   if(records.length!==1||String(records[0].value.household_id)!==hid||records[0].value.deleted_at)conflict();
   const record=records[0].value;
   const lines=kurashiFindWriteRows_(book,'record_items','record_id',[payload.record_id]).map(x=>x.value).filter(x=>!x.deleted_at);
   const source=lines.find(x=>x.record_item_id===payload.source_item_id);
   if(!source)conflict();
   const aliasId=source.receipt_name_id&&!source.non_ocr_name?source.receipt_name_id:null;
   const siblings=lines.filter(x=>x.record_item_id===source.record_item_id||aliasId&&x.receipt_name_id===aliasId&&!x.non_ocr_name);
   if(siblings.length!==ids.size||siblings.some(x=>!ids.has(x.record_item_id)))conflict();
   const byId=new Map(siblings.map(x=>[x.record_item_id,x]));
   if(byId.size!==ids.size||payload.items.some(e=>Number(byId.get(e.record_item_id)?.version)!==e.version))conflict();
   const active=kurashiRows_('products',book).map(x=>x.value).filter(x=>String(x.household_id)===hid&&!x.deleted_at);
   const now=new Date().toISOString(),p=kurashiCompoundProduct_(payload.product,active,hid,book,now,true),productId=p.entity.product_id;
   const beforeItems=payload.items.map(e=>kurashiPublic_(byId.get(e.record_item_id)));
   const items=beforeItems.map(row=>({...row,linked_product_id:productId,product_name_candidate:'',candidate_match_type:'',package_quantity_candidate:'',package_unit_candidate:'',version:Number(row.version)+1,updated_at:now}));
   const aliasUpdates=[];
   if(aliasId){
    const matches=kurashiFindWriteRows_(book,'receipt_name_mappings','receipt_name_id',[aliasId]);
    if(matches.length!==1||matches[0].value.chain_id!==record.chain_id)conflict();
    const before=kurashiPublic_(matches[0].value);
    if(payload.alias!==null){
     if(payload.alias.receipt_name_id!==aliasId||payload.alias.version!==Number(before.version)||before.auto_match_product_id)conflict();
     aliasUpdates.push({before,after:{...before,auto_match_product_id:productId,version:Number(before.version)+1,updated_at:now}});
    }else if(!before.auto_match_product_id)conflict();
   }else if(payload.alias!==null)conflict();
   plan={status:'prepared',action,record_id:payload.record_id,new_products:[p],beforeItems,items,aliasUpdates,sequence_no:state.committed_sequence+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }else kurashiVerifyPreparedRows_(book,hid,id,plan);
  kurashiEnsureNewRows_('products','product_id',plan.new_products.map(p=>p.entity),hid,book);
  kurashiApplyRowTransitions_(book,'record_items','record_item_id',plan.beforeItems,plan.items);
  kurashiApplyRowTransitions_(book,'receipt_name_mappings','receipt_name_id',(plan.aliasUpdates||[]).map(c=>c.before),(plan.aliasUpdates||[]).map(c=>c.after));
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,record_id:plan.record_id,new_products:plan.new_products.map(p=>({key:p.key,entity:kurashiProductPublic_(p.entity)})),items:plan.items,aliases:(plan.aliasUpdates||[]).map(c=>c.after),sequence_no:plan.sequence_no},'records',plan.record_id);
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiRecordBulk_(user,payload,id){
 const action='record.products.bulk',hid=user.householdId,lock=LockService.getScriptLock();
 const bad=()=>kurashiFail_('BAD_REQUEST','一括登録の形式が不正です');
 const conflict=()=>kurashiFail_('VERSION_CONFLICT','商品候補または明細が変更されました');
 if(!payload||Object.keys(payload).sort().join(',')!=='items,products,record_id'||typeof payload.record_id!=='string'||!Array.isArray(payload.products)||!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100||payload.products.length>payload.items.length)bad();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor))kurashiFail_('UNSUPPORTED','差分同期が必要です');
  const check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const record=kurashiFindWriteRows_(book,'records','record_id',[payload.record_id]).find(x=>String(x.value.household_id)===hid&&!x.value.deleted_at&&x.value.record_type==='receipt');
   if(!record)conflict();
   const active=kurashiRows_('products',book).map(x=>x.value).filter(p=>String(p.household_id)===hid&&!p.deleted_at),byId=new Map(active.map(p=>[p.product_id,p])),newMap=new Map(),new_products=[],now=new Date().toISOString();
   const loose=name=>kurashiNormalize_(name).replace(/[\s\p{P}\p{S}]/gu,'');
   for(const p of payload.products){
    if(!p||Object.keys(p).sort().join(',')!=='key,name,package_quantity,package_unit'||typeof p.key!=='string'||!/^local-[A-Za-z0-9_-]{1,100}$/.test(p.key)||newMap.has(p.key)||byId.has(p.key))bad();
    const fields=kurashiProductFields_(p,true);
    if(active.some(x=>loose(x.name)===loose(fields.name))||new_products.some(x=>loose(x.entity.name)===loose(fields.name)))conflict();
    const entity={product_id:'product-'+Utilities.getUuid(),household_id:hid,household_item_id:'',...fields,household_item_order:'',version:1,created_at:now,updated_at:now,deleted_at:''};
    newMap.set(p.key,entity);new_products.push({key:p.key,entity});
   }
   const ids=new Set(),used=new Set(),beforeItems=[],items=[];
   for(const e of payload.items){
    if(!e||Object.keys(e).sort().join(',')!=='candidate_kind,candidate_name,candidate_quantity,candidate_unit,product_ref,record_item_id,version'||typeof e.record_item_id!=='string'||ids.has(e.record_item_id)||typeof e.product_ref!=='string'||!Number.isSafeInteger(e.version)||e.version<1||!['existing','new'].includes(e.candidate_kind)||typeof e.candidate_name!=='string'||typeof e.candidate_quantity!=='string'||typeof e.candidate_unit!=='string')bad();
    ids.add(e.record_item_id);
   }
   const rows=kurashiFindWriteRows_(book,'record_items','record_item_id',[...ids]),byLine=new Map(rows.map(x=>[String(x.value.record_item_id),x.value]));
   if(rows.length!==ids.size||byLine.size!==ids.size)conflict();
   for(const e of payload.items){
    const line=byLine.get(e.record_item_id),fresh=newMap.has(e.product_ref),product=newMap.get(e.product_ref)||byId.get(e.product_ref);
    if(!line||line.record_id!==payload.record_id||line.deleted_at||line.linked_product_id||Number(line.version)!==e.version||String(line.product_name_candidate||'')!==e.candidate_name||line.candidate_match_type!==e.candidate_kind||String(line.package_quantity_candidate??'')!==e.candidate_quantity||String(line.package_unit_candidate??'')!==e.candidate_unit||!product||kurashiNormalize_(product.name)!==kurashiNormalize_(e.candidate_name)||fresh&&e.candidate_kind!=='new'||!fresh&&active.filter(p=>kurashiNormalize_(p.name)===kurashiNormalize_(product.name)).length!==1)conflict();
    if(e.candidate_quantity!==''&&(fresh||product.package_quantity!=='')&&!kurashiDuplicateProductFields_(product,{name:product.name,package_quantity:Number(e.candidate_quantity),package_unit:e.candidate_unit},true))conflict();
    if(fresh)used.add(e.product_ref);
    beforeItems.push(kurashiPublic_(line));items.push({...line,linked_product_id:product.product_id,product_name_candidate:'',candidate_match_type:'',package_quantity_candidate:'',package_unit_candidate:'',version:e.version+1,updated_at:now});
   }
   if(used.size!==newMap.size)bad();
   plan={status:'prepared',action,record_id:payload.record_id,new_products,beforeItems,items,sequence_no:state.committed_sequence+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }else kurashiVerifyPreparedRows_(book,hid,id,plan);
  kurashiEnsureNewRows_('products','product_id',plan.new_products.map(p=>p.entity),hid,book);
  kurashiApplyRowTransitions_(book,'record_items','record_item_id',plan.beforeItems,plan.items);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,record_id:plan.record_id,new_products:plan.new_products.map(p=>({key:p.key,entity:kurashiProductPublic_(p.entity)})),items:plan.items,sequence_no:plan.sequence_no},'records',plan.record_id);
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiLinkRecordItem_(user,payload,id){
 const action='record.item.link',hid=user.householdId;
 if(Object.keys(payload).sort().join(',')!=='linked_product_id,record_item_id,version')
  kurashiFail_('BAD_REQUEST','明細の紐付け形式が不正です');
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const rows=kurashiFindWriteRows_(book,'record_items','record_item_id',[payload.record_item_id]);
   if(rows.length!==1||rows[0].value.deleted_at)
    kurashiFail_('NOT_FOUND','購入明細が見つかりません');
   const before=kurashiPublic_(rows[0].value);
   const record=kurashiFindWriteRows_(book,'records','record_id',[before.record_id]).find(x=>
    String(x.value.household_id)===hid&&!x.value.deleted_at);
   if(!record)kurashiFail_('NOT_FOUND','対象のレシートが見つかりません');
   if(!Number.isSafeInteger(payload.version)||payload.version<1||
      Number(before.version)!==payload.version)
    kurashiFail_('VERSION_CONFLICT','別の端末で明細が更新されました');
   const productId=payload.linked_product_id===null?'':String(payload.linked_product_id||'');
   if(payload.linked_product_id!==null&&
      (typeof payload.linked_product_id!=='string'||!productId))
    kurashiFail_('BAD_REQUEST','登録商品を確認してください');
   if(productId&&!kurashiRows_('products',book).some(x=>
     String(x.value.product_id)===productId&&
     String(x.value.household_id)===hid&&!x.value.deleted_at))
    kurashiFail_('NOT_FOUND','登録商品が見つかりません');
   if(String(before.linked_product_id||'')===productId)
    return {status:'completed',action,entity:before,
     sequence_no:kurashiSequence_(hid,book)};
   const now=new Date().toISOString();
   const entity={...before,linked_product_id:productId,
    ...(productId?{product_name_candidate:'',candidate_match_type:'',package_quantity_candidate:'',package_unit_candidate:''}:{}),
    version:Number(before.version)+1,updated_at:now};
   plan={status:'prepared',action,before,entity,
    sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  if(!plan.before||!plan.entity||
     String(plan.entity.record_item_id)!==String(payload.record_item_id))
   kurashiFail_('RECOVERY_CONFLICT','明細の保存履歴が不正です');
  kurashiRecordTransition_('record_items','record_item_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
  },'record_items',plan.entity.record_item_id);
 }finally{kurashiReleaseLock_(lock)}
}

/* OCR names are immutable, and may exist without a linked product. */
function kurashiUpsertAlias_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='auto_match_product_id,chain_id,raw_alias')
  kurashiFail_('BAD_REQUEST','商品別名の形式が不正です');
 const hid=user.householdId,action='alias.upsert',lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const productId=payload.auto_match_product_id===null?'':String(payload.auto_match_product_id||'');
   const validChain=kurashiRows_('retail_chains',book).some(x=>
     String(x.value.chain_id)===payload.chain_id&&
     String(x.value.household_id)===hid);
   const validProduct=!productId||kurashiRows_('products',book).some(x=>
     String(x.value.product_id)===productId&&
     String(x.value.household_id)===hid&&!x.value.deleted_at);
   if(!validChain||!validProduct)
     kurashiFail_('NOT_FOUND','照合対象の商品またはチェーンがありません');
   const original=kurashiRawName_(payload.raw_alias);
   if(!original)kurashiFail_('BAD_REQUEST','OCR名を確認してください');
   const normalized=kurashiNormalize_(original);
   const found=kurashiFindWriteRows_(book,'receipt_name_mappings','normalized_receipt_name',[normalized]).filter(x=>
     String(x.value.chain_id)===payload.chain_id&&
     String(x.value.normalized_receipt_name)===normalized);
   if(found.length>1)kurashiFail_('RECOVERY_CONFLICT','商品別名が重複しています');
   const now=new Date().toISOString();
   let entity,before=null;
   if(found.length){
     before=kurashiPublic_(found[0].value);
     if(!productId||String(before.auto_match_product_id)===productId)
       return {status:'completed',action,entity:before,
         sequence_no:kurashiSequence_(hid,book)};
     if(before.auto_match_product_id)
       kurashiFail_('DUPLICATE','別の商品に紐付いています。OCR名管理から訂正してください');
     entity={...before,auto_match_product_id:productId,
       version:Number(before.version)+1,updated_at:now};
   }else{
     entity={receipt_name_id:'alias-'+Utilities.getUuid(),auto_match_product_id:productId,
       chain_id:payload.chain_id,normalized_receipt_name:normalized,
       ocr_name:original,version:1,updated_at:now};
   }
   plan={status:'prepared',action,entity,before,
     sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  const allowed=kurashiRows_('retail_chains',book).some(x=>
    String(x.value.household_id)===hid&&
    String(x.value.chain_id)===String(plan.entity.chain_id));
  if(!allowed)kurashiFail_('RECOVERY_CONFLICT','OCR名のチェーンが見つかりません');
  if(plan.before)
    kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',plan.before,plan.entity,book);
  else
    kurashiEnsureNewRow_('receipt_name_mappings','receipt_name_id',plan.entity,hid,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
  },'receipt_name_mappings',plan.entity.receipt_name_id);
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiLinkAlias_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='auto_match_product_id,receipt_name_id,version')
   kurashiFail_('BAD_REQUEST','OCR名紐付けの形式が不正です');
 const hid=user.householdId,action='alias.link',lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const rows=kurashiFindWriteRows_(book,'receipt_name_mappings','receipt_name_id',[payload.receipt_name_id]);
   const retail_chains=new Set(kurashiRows_('retail_chains',book).filter(x=>
     String(x.value.household_id)===hid).map(x=>String(x.value.chain_id)));
   if(rows.length!==1||!retail_chains.has(String(rows[0].value.chain_id)))
     kurashiFail_('NOT_FOUND','OCR名がありません');
   const productId=payload.auto_match_product_id===null?'':String(payload.auto_match_product_id||'');
   if(productId&&!kurashiRows_('products',book).some(x=>
     String(x.value.product_id)===productId&&
     String(x.value.household_id)===hid&&!x.value.deleted_at))
     kurashiFail_('NOT_FOUND','商品がありません');
   const before=kurashiPublic_(rows[0].value);
   if(!Number.isSafeInteger(payload.version)||Number(before.version)!==payload.version)
     kurashiFail_('VERSION_CONFLICT','別の端末でOCR名が更新されています');
   if(String(before.auto_match_product_id||'')===productId)
     return {status:'completed',action,entity:before,
       sequence_no:kurashiSequence_(hid,book)};
   const now=new Date().toISOString();
   const entity={...before,auto_match_product_id:productId,
     version:Number(before.version)+1,updated_at:now};
   plan={status:'prepared',action,before,entity,
     sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
  },'receipt_name_mappings',plan.entity.receipt_name_id);
 }finally{kurashiReleaseLock_(lock)}
}

/**
 * A manually selected chain confirms an alias for a retailer name printed by
 * OCR/ChatGPT. This uses the existing retail_chains.aliases JSON column and the same
 * durable, retryable operation journal; no new sheet or migration is needed.
 */
function kurashiStoreAliasList_(value){
  const raw=String(value||'').trim();
  if(!raw)return [];
  try{
    const parsed=JSON.parse(raw);
    if(Array.isArray(parsed))return parsed.filter(x=>typeof x==='string'&&x.trim());
  }catch(_){}
  return raw.split(/[,、\n]/).map(x=>x.trim()).filter(Boolean);
}
function kurashiUpsertStoreAlias_(user,payload,id){
  if(Object.keys(payload).sort().join(',')!=='chain_id,raw_alias')
    kurashiFail_('BAD_REQUEST','チェーン別名の形式が不正です');
  const hid=user.householdId,action='store.alias.upsert',lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiReplay_('retail_chains',plan);
    if(!plan){
      const chainId=String(payload.chain_id||'');
      const alias=kurashiName_(payload.raw_alias),normalized=kurashiNormalize_(alias);
      const chainRows=kurashiRows_('retail_chains',book).filter(x=>
        String(x.value.household_id)===hid);
      const chosen=chainRows.filter(x=>String(x.value.chain_id)===chainId&&!x.value.deleted_at);
      if(chosen.length!==1)
        kurashiFail_('NOT_FOUND','チェーンが見つかりません');
      if(chainRows.some(row=>String(row.value.chain_id)!==chainId&&!row.value.deleted_at&&(
        kurashiNormalize_(row.value.canonical_name)===normalized||
        kurashiStoreAliasList_(row.value.aliases).some(x=>kurashiNormalize_(x)===normalized))))
        kurashiFail_('DUPLICATE','この店舗表記は別チェーンに登録されています');
      const before=kurashiPublic_(chosen[0].value);
      const aliases=kurashiStoreAliasList_(before.aliases);
      if(kurashiNormalize_(before.canonical_name)===normalized||
         aliases.some(x=>kurashiNormalize_(x)===normalized))
        return {status:'completed',action,entity:before,
          sequence_no:kurashiSequence_(hid,book)};
      const now=new Date().toISOString();
      aliases.push(alias);
      const next={...before,aliases:JSON.stringify(aliases),
        version:Number(before.version)+1,updated_at:now};
      plan={status:'prepared',action,before,entity:next,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
    }
    if(!plan.before||!plan.entity||
       String(plan.entity.household_id)!==hid||
       String(plan.entity.chain_id)!==String(payload.chain_id))
      kurashiFail_('RECOVERY_CONFLICT','チェーン別名の履歴が不正です');
    kurashiRecordTransition_('retail_chains','chain_id',plan.before,plan.entity,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,entity:plan.entity,
      sequence_no:plan.sequence_no
    },'retail_chains',plan.entity.chain_id);
  }finally{kurashiReleaseLock_(lock)}
}

// Rename a store without changing its ID; preserve previous receipt names as aliases.
function kurashiRenameStore_(user,payload,id){
  if(Object.keys(payload).sort().join(',')!=='chain_id,name,previous_name')
    kurashiFail_('BAD_REQUEST','店舗名変更の形式が不正です');
  const hid=user.householdId,action='store.rename',lock=LockService.getScriptLock();
  if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiReplay_('retail_chains',plan);
    if(!plan){
      const chainId=String(payload.chain_id||'');
      const name=kurashiName_(payload.name),normalized=kurashiNormalize_(name);
      const chainRows=kurashiRows_('retail_chains',book).filter(x=>
        String(x.value.household_id)===hid);
      const chosen=chainRows.filter(x=>String(x.value.chain_id)===chainId&&!x.value.deleted_at);
      if(chosen.length!==1)
        kurashiFail_('NOT_FOUND','チェーンが見つかりません');
      if(chainRows.some(row=>String(row.value.chain_id)!==chainId&&!row.value.deleted_at&&(
        kurashiNormalize_(row.value.canonical_name)===normalized||
        kurashiStoreAliasList_(row.value.aliases).some(x=>kurashiNormalize_(x)===normalized))))
        kurashiFail_('DUPLICATE','この店舗表記は別チェーンに登録されています');
      const before=kurashiPublic_(chosen[0].value);
      if(String(before.canonical_name)!==String(payload.previous_name))
        kurashiFail_('VERSION_CONFLICT','店舗名が他の端末で変更されています');
      const aliases=kurashiStoreAliasList_(before.aliases).filter(x=>kurashiNormalize_(x)!==normalized);
      if(String(before.canonical_name)===name)
        return {status:'completed',action,entity:before,sequence_no:kurashiSequence_(hid,book)};
      if(kurashiNormalize_(before.canonical_name)!==normalized&&!aliases.some(x=>kurashiNormalize_(x)===kurashiNormalize_(before.canonical_name)))
        aliases.push(before.canonical_name);
      const now=new Date().toISOString();
      const next={...before,canonical_name:name,aliases:JSON.stringify(aliases),
        version:Number(before.version)+1,updated_at:now};
      plan={status:'prepared',action,before,entity:next,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
    }
    if(!plan.before||!plan.entity||
       String(plan.entity.household_id)!==hid||
       String(plan.entity.chain_id)!==String(payload.chain_id))
      kurashiFail_('RECOVERY_CONFLICT','チェーン別名の履歴が不正です');
    kurashiRecordTransition_('retail_chains','chain_id',plan.before,plan.entity,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,entity:plan.entity,
      sequence_no:plan.sequence_no
    },'retail_chains',plan.entity.chain_id);
  }finally{kurashiReleaseLock_(lock)}
}

// Logical deletion keeps all receipt references valid, including historical edits.
function kurashiDeleteStore_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='chain_id')kurashiFail_('BAD_REQUEST','店舗削除の形式が不正です');
 const hid=user.householdId,action='store.delete',lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiReplay_('retail_chains',plan);
  if(!plan){
   const rows=kurashiRows_('retail_chains',book).filter(x=>String(x.value.household_id)===hid&&String(x.value.chain_id)===String(payload.chain_id));
   if(rows.length!==1)kurashiFail_('NOT_FOUND','店舗が見つかりません');
   const before=kurashiPublic_(rows[0].value);
   if(before.deleted_at)return {status:'completed',action,entity:before,sequence_no:kurashiSequence_(hid,book)};
   const now=new Date().toISOString(),next={...before,deleted_at:now,updated_at:now,version:Number(before.version)+1};
   plan={status:'prepared',action,before,entity:next,sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  if(!plan.before||!plan.entity||String(plan.entity.household_id)!==hid||String(plan.entity.chain_id)!==String(payload.chain_id))
   kurashiFail_('RECOVERY_CONFLICT','店舗削除履歴が不正です');
  kurashiRecordTransition_('retail_chains','chain_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no},'retail_chains',plan.entity.chain_id);
 }finally{kurashiReleaseLock_(lock)}
}


// Conditional, journaled soft deletion. A stale client may propose a product;
// authoritative references are rechecked under the same lock as the write.
function kurashiDeleteUnusedProduct_(user,payload,id){
 const action='product.delete_unused',hid=String(user.householdId);
 if(Object.keys(payload).sort().join(',')!=='product_id,version'||
    typeof payload.product_id!=='string'||!payload.product_id||
    !Number.isSafeInteger(payload.version)||payload.version<1)
  kurashiFail_('BAD_REQUEST','商品整理の形式が不正です');
 const lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const matches=kurashiRows_('products',book).filter(x=>String(x.value.product_id)===payload.product_id);
   if(matches.length!==1||String(matches[0].value.household_id)!==hid)
    kurashiFail_('NOT_FOUND','商品が見つかりません');
   const before=kurashiPublic_(matches[0].value);
   // Do not delete changed, grouped, or referenced products. A no-op is not
   // a user-facing error; the subsequent bootstrap obtains current state.
   const skip=()=>({status:'completed',action,entity:kurashiProductPublic_(before),sequence_no:kurashiSequence_(hid,book)});
   if(before.deleted_at||before.household_item_id||Number(before.version)!==payload.version)return skip();
   const state=kurashiSyncState_(book,hid);
   if(state&&Number.isSafeInteger(state.delta_floor)&&!kurashiCleanupIsDue_(before,new Date().getTime()))return skip();
   if(state&&Number.isSafeInteger(state.delta_floor)){
    if(kurashiCleanupReferenced_(book,hid,new Set([payload.product_id])).has(payload.product_id))return skip();
   }else{
    const activeRecords=new Set(kurashiRows_('records',book).filter(x=>String(x.value.household_id)===hid&&!x.value.deleted_at).map(x=>String(x.value.record_id)));
    const lines=kurashiRows_('record_items',book).filter(x=>!x.value.deleted_at&&activeRecords.has(String(x.value.record_id)));
    if(!kurashiUnusedProductRows_(matches,kurashiRows_('receipt_name_mappings',book),lines).length)return skip();
   }
   const now=new Date().toISOString();
   plan={status:'prepared',action,before,entity:{...before,deleted_at:now,updated_at:now,version:Number(before.version)+1},sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload);
  }
  if(!plan.before||!plan.entity||String(plan.entity.household_id)!==hid||
     String(plan.entity.product_id)!==payload.product_id||!plan.entity.deleted_at)
   kurashiFail_('RECOVERY_CONFLICT','商品整理の保存履歴が不正です');
  kurashiRecordTransition_('products','product_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,entity:kurashiProductPublic_(plan.entity),sequence_no:plan.sequence_no},'products',payload.product_id);
 }finally{kurashiReleaseLock_(lock)}
}

// Single authoritative reference predicate for both the new sweep and legacy
// replay. Inputs are locked snapshots; lines are active household records.
function kurashiUnusedProductRows_(products,mappings,lines){
 const used=new Set(mappings.map(x=>String(x.value.auto_match_product_id||'')).filter(Boolean));
 for(const {value:line} of lines)if(line.linked_product_id)used.add(String(line.linked_product_id));
 return products.filter(({value:p})=>!p.deleted_at&&!p.household_item_id&&
   !used.has(String(p.product_id))&&Number.isSafeInteger(Number(p.version))&&Number(p.version)>=1);
}
// All candidates are determined once, under the bootstrap lock. Keep each
// journal cell safely below Sheets' 50k-character limit. One batch journal
// entry covers multiple products; no per-product network request.
function kurashiSweepUnusedProducts_(book,hid,products,unused,sequence){
 const action='product.cleanup_unused',payload={},hash=kurashiDigest_(action,payload);
 for(let start=0;start<unused.length;start+=20){
  const before=unused.slice(start,start+20).map(x=>kurashiPublic_(x.value));
  const now=new Date().toISOString(),id='cleanup-batch-'+Utilities.getUuid();
  const plan={status:'prepared',action,before,
   entities:before.map(row=>({...row,version:Number(row.version)+1,deleted_at:now,updated_at:now})),
   sequence_no:++sequence,updated_at:now};
  kurashiPrepareOperation_(book,hid,id,hash,plan,payload);
  kurashiApplyUnusedProductCleanup_(book,hid,id,hash,plan,products);
 }
 return sequence;
}
function kurashiApplyUnusedProductCleanup_(book,hid,id,hash,plan,rows){
 const fail=()=>kurashiFail_('RECOVERY_CONFLICT','商品整理の保存履歴が不正です');
 if(!Array.isArray(plan.before)||!Array.isArray(plan.entities)||
    !plan.before.length||plan.before.length!==plan.entities.length||plan.before.length>20)fail();
 const byId=new Map(),seen=new Set(),writes=[];
 for(const row of rows){
  const key=String(row.value.product_id);
  if(byId.has(key))fail();
  byId.set(key,row);
 }
 // Validate every before/after image before writing any product.
 for(let i=0;i<plan.before.length;i++){
  const before=plan.before[i],after=plan.entities[i],key=String(before.product_id),row=byId.get(key);
  if(!row||seen.has(key)||String(before.household_id)!==hid||String(after.household_id)!==hid||
     before.deleted_at||before.household_item_id||!after.deleted_at||
     String(after.product_id)!==key||
     !kurashiSameSchemaRow_('products',{...before,version:Number(before.version)+1,deleted_at:plan.updated_at,updated_at:plan.updated_at},after,book))fail();
  seen.add(key);
  if(kurashiSameSchemaRow_('products',row.value,after,book))continue;
  if(!kurashiSameSchemaRow_('products',row.value,before,book))fail();
  writes.push({row,after});
 }
 for(const {row,after} of writes){
  kurashiReplace_('products',row.row,after,book);
  row.value=after;
 }
 return kurashiCompleteOperation_(book,hid,id,hash,plan,{
   status:'completed',action:plan.action,deleted_count:plan.entities.length,sequence_no:plan.sequence_no
 },'products','unused-products');
}
// Recovery is the only direct dispatch path for a server-created sweep.
function kurashiRecoverUnusedProductCleanup_(user,payload,id){
 if(Object.keys(payload).length)kurashiFail_('BAD_REQUEST','商品整理の形式が不正です');
 const hid=String(user.householdId),action='product.cleanup_unused',lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload),plan=check.found;
  if(!plan)kurashiFail_('BAD_REQUEST','商品整理の保存履歴がありません');
  if(plan.status==='completed')return kurashiPublic_(plan);
  return kurashiApplyUnusedProductCleanup_(book,hid,id,check.hash,plan,kurashiRows_('products',book));
 }finally{kurashiReleaseLock_(lock)}
}


const KURASHI_DELTA_TABLES_={
 household_items:'household_item_id',products:'product_id',retail_chains:'chain_id',
 receipt_name_mappings:'receipt_name_id',records:'record_id',record_items:'record_item_id'
};
// Target tuples are [table, scope, id]. Groups are explicit; never infer
// deleted rows from absence in a product-order group.
function kurashiEncodeTargets_(plan){
 const out=[],add=(table,scope,id)=>{if(typeof id!=='string'||!id)kurashiSyncConflict_();out.push([table,scope,id])};
 const action=plan.action,one={
  'item.create':'household_items','item.update':'household_items',
  'product.create':'products','product.update':'products','product.delete_unused':'products',
  'store.create':'retail_chains','store.rename':'retail_chains','store.delete':'retail_chains','store.alias.upsert':'retail_chains',
  'alias.upsert':'receipt_name_mappings','alias.link':'receipt_name_mappings','record.item.link':'record_items'
 };
 if(one[action]){
  const t=one[action];add(t,'id',plan.entity?.[KURASHI_DELTA_TABLES_[t]]);
 }else if(action==='item.stock.bulk'){
  for(const row of plan.entities)add('household_items','id',row.household_item_id);
 }else if(action==='item.reorder')add('household_items','order','all');
 else if(action==='product.reorder')add('products','order',plan.household_item_id);
 else if(action==='product.cleanup_unused'){
  for(const row of plan.entities||[])add('products','id',row.product_id);
 }else if(action==='record.products.bulk'||action==='record.product.register'){
  for(const p of plan.new_products)add('products','id',p.entity.product_id);
  for(const line of plan.items)add('record_items','id',line.record_item_id);
  for(const c of plan.aliasUpdates||[])add('receipt_name_mappings','id',c.after.receipt_name_id);
 }else if(['record.create','record.create.compound','record.update','record.delete'].includes(action)){
  if(plan.new_chain)add('retail_chains','id',plan.new_chain.entity.chain_id);
  for(const p of plan.new_products||[])add('products','id',p.entity.product_id);
  add('records','id',plan.record?.record_id);
  add('record_items','record',plan.record?.record_id);
  for(const row of plan.aliases||[])add('receipt_name_mappings','id',row.receipt_name_id);
  for(const row of plan.aliasUpdates||[])add('receipt_name_mappings','id',row.after?.receipt_name_id);
 }else kurashiSyncConflict_();
 const encoded=JSON.stringify([...new Map(out.map(t=>[JSON.stringify(t),t])).values()]);
 if(!out.length||encoded.length>50000)kurashiSyncConflict_();
 return encoded;
}
function kurashiDecodeTargets_(value){
 let targets;try{targets=JSON.parse(String(value))}catch(_){kurashiSyncConflict_()}
 if(!Array.isArray(targets)||!targets.length)kurashiSyncConflict_();
 for(const t of targets){
  if(!Array.isArray(t)||t.length!==3||!Object.hasOwn(KURASHI_DELTA_TABLES_,t[0])||
     typeof t[2]!=='string'||!t[2]||
     !(t[1]==='id'||t[1]==='order'&&((t[0]==='household_items'&&t[2]==='all')||t[0]==='products')||
       t[1]==='record'&&t[0]==='record_items'))kurashiSyncConflict_();
 }
 return targets;
}
// Sparse IDs use exact column search; larger sets scan only the relevant
// column once. Materialize just the matching physical rows in contiguous runs.
function kurashiDeltaLookup_(book,table,column,keys,required=false,withPosition=false){
 const wanted=new Set(keys);
 if(!wanted.size)return [];
 const cached=kurashiBundle_?kurashiRowCache_(book)?.get(table):null;
 if(cached){
  const rows=cached.filter(x=>wanted.has(String(x.value[column]))),seen=new Set();
  for(const x of rows){
   const key=String(x.value[column]);
   if(required&&seen.has(key))kurashiSyncConflict_();
   seen.add(key);
  }
  if(required&&seen.size!==wanted.size)kurashiSyncConflict_();
  return rows.map(x=>withPosition?{row:x.row,value:{...x.value}}:{...x.value});
 }
 const schema=kurashiSchema_(),headers=schema[table],col=headers.indexOf(column)+1;
 if(!col)kurashiSyncConflict_();
 const sheet=kurashiSheet_(table,book,schema),n=sheet.getLastRow()-1;
 if(n<=0){if(required)kurashiSyncConflict_();return []}
 const range=sheet.getRange(2,col,n,1),positions=new Set();
 if(wanted.size<=8){
  for(const key of wanted)for(const hit of range.createTextFinder(key).matchEntireCell(true).matchCase(true).findAll())positions.add(hit.getRow());
 }else{
  range.getValues().forEach((v,i)=>{if(wanted.has(String(v[0])))positions.add(i+2)});
 }
 const numbers=[...positions].sort((a,b)=>a-b),rows=[],seen=new Set();
 for(let i=0;i<numbers.length;){
  const start=numbers[i];let end=i+1;
  while(end<numbers.length&&numbers[end]===numbers[end-1]+1)end++;
  const values=sheet.getRange(start,1,end-i,headers.length).getValues();
  let physical=start;
  for(const v of values){
   const row=Object.fromEntries(headers.map((k,j)=>[k,kurashiCellValue_(table,k,v[j],book)]));
   const key=String(row[column]);
   if(!wanted.has(key)||required&&seen.has(key))kurashiSyncConflict_();
   seen.add(key);rows.push(withPosition?{row:physical,value:row}:row);physical++;
  }
  i=end;
 }
 if(required&&seen.size!==wanted.size)kurashiSyncConflict_();
 return rows;
}
function kurashiDeltaMaterialize_(book,hid,targets){
 const ids={},orders=new Set(),recordGroups=new Set();let itemOrder=false;
 for(const [table,scope,id] of targets){
  if(scope==='id')(ids[table]||(ids[table]=new Set())).add(id);
  else if(scope==='record')recordGroups.add(id);
  else if(table==='household_items')itemOrder=true;
  else orders.add(id);
 }
 const changes={},deleted={},rows={};
 const merge=(table,values)=>{
  const map=rows[table]||(rows[table]=new Map()),key=KURASHI_DELTA_TABLES_[table];
  for(const row of values){
   const id=String(row[key]||'');if(!id)kurashiSyncConflict_();
   if(map.has(id)&&!kurashiSameSchemaRow_(table,map.get(id),row,book))kurashiSyncConflict_();
   map.set(id,row);
  }
 };
 for(const [table,keys] of Object.entries(ids))merge(table,kurashiDeltaLookup_(book,table,KURASHI_DELTA_TABLES_[table],keys,true));
 if(itemOrder)merge('household_items',kurashiRows_('household_items',book).map(x=>x.value).filter(r=>String(r.household_id)===hid));
 if(orders.size)merge('products',kurashiDeltaLookup_(book,'products','household_item_id',orders).filter(r=>!r.deleted_at));
 if(recordGroups.size)merge('record_items',kurashiDeltaLookup_(book,'record_items','record_id',recordGroups).filter(r=>!r.deleted_at));
 // Scope children via the authoritative parent, including a deleted parent.
 const parentIds=new Set([...recordGroups,...[...(rows.record_items?.values()||[])].map(r=>String(r.record_id))]);
 const parents=new Map(kurashiDeltaLookup_(book,'records','record_id',parentIds,true).map(r=>[String(r.record_id),r]));
 const aliasRows=[...(rows.receipt_name_mappings?.values()||[])];
 const chains=new Map(kurashiDeltaLookup_(book,'retail_chains','chain_id',new Set(aliasRows.map(r=>String(r.chain_id))),true).map(r=>[String(r.chain_id),r]));
 const aliasProducts=new Map(kurashiDeltaLookup_(book,'products','product_id',new Set(aliasRows.map(r=>String(r.auto_match_product_id||'')).filter(Boolean)),true).map(r=>[String(r.product_id),r]));
 for(const [table,map] of Object.entries(rows)){
  for(const [id,row] of map){
   const parent=table==='record_items'?parents.get(String(row.record_id)):table==='receipt_name_mappings'?chains.get(String(row.chain_id)):row;
   if(!parent||String(parent.household_id)!==hid)kurashiSyncConflict_();
   const product=table==='receipt_name_mappings'&&row.auto_match_product_id?aliasProducts.get(String(row.auto_match_product_id)):null;
   if(product&&String(product.household_id)!==hid)kurashiSyncConflict_();
   const removed=(['products','records','record_items'].includes(table)&&row.deleted_at)||
     (table==='record_items'&&parent.deleted_at)||(product&&product.deleted_at);
   if(removed)(deleted[table]||(deleted[table]=[])).push(id);
   else (changes[table]||(changes[table]=[])).push(table==='products'?kurashiProductPublic_(row):row);
  }
 }
 // Replacement is explicit, including an empty or deleted record. Client
 // first removes the old children for these parents, then applies live rows.
 return {changes,deleted,replace_record_items:[...recordGroups]};
}
function kurashiValidDeltaCursor_(payload){
 return !!payload&&typeof payload==='object'&&!Array.isArray(payload)&&
   Object.keys(payload).sort().join(',')==='generation_id,sequence_no'&&
   typeof payload.generation_id==='string'&&!!payload.generation_id&&
   Number.isSafeInteger(payload.sequence_no)&&payload.sequence_no>=0;
}
function kurashiUtf8Size_(json){
 let bytes=0;for(const c of json){const n=c.codePointAt(0);bytes+=n<128?1:n<2048?2:n<65536?3:4}
 return bytes;
}
function kurashiDelta_(user,payload,cleanup=false){
 if(!kurashiValidDeltaCursor_(payload))
  kurashiFail_('BAD_REQUEST','差分同期の形式が不正です');
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','同期が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor))return {status:'unsupported'};
  if(state.pending)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  if(cleanup)kurashiCleanupDue_(book,hid);
  const head=kurashiSyncState_(book,hid).committed_sequence,from=payload.sequence_no,meta={household_id:hid,generation_id:state.generation_id,sequence_no:head,bulk_enabled:true,stock_bulk_enabled:true,compound_enabled:true};
  if(payload.generation_id!==state.generation_id||from<state.delta_floor||from>head)return {status:'reset_required',...meta};
  if(head===from)return {status:'delta',...meta,from_sequence:from,changes:{},deleted:{},replace_record_items:[]};
  // A later phase introduces staged paging. Never return an incomplete prefix
  // as if its cursor were committed.
  if(head-from>500)return {status:'range_too_large',...meta,from_sequence:from};
  const data={status:'delta',...meta,from_sequence:from,...kurashiDeltaMaterialize_(book,hid,kurashiDeltaTargets_(book,hid,from,head))};
  const json=JSON.stringify({ok:true,data});
  // Conservative UTF-8 bound; BMP Japanese and supplementary characters.
   return kurashiUtf8Size_(json)>800000?{status:'range_too_large',...meta,from_sequence:from}:data;
 }finally{kurashiReleaseLock_(lock)}
}

function kurashiDeltaTargets_(book,hid,from,to){
 const last=kurashiBundle_?.lastCommit,state=kurashiSyncStateCache_;
 if(last&&to===last.sequence&&from===to-1&&state?.committed_sequence===to&&state.committed_operation_id===last.id&&!state.pending)
  return kurashiDecodeTargets_(last.targets);
 const schema=kurashiSchema_(),headers=schema.change_log,sheet=kurashiSheet_('change_log',book,schema);
 const logs=sheet.getRange(from+2,1,to-from,headers.length).getValues(),targets=[];
 logs.forEach((v,i)=>{
  const log=Object.fromEntries(headers.map((k,j)=>[k,v[j]]));
  if(Number(log.sequence_no)!==from+i+1||String(log.household_id)!==hid)kurashiSyncConflict_();
  targets.push(...kurashiDecodeTargets_(log.affected_targets));
 });
 return targets;
}
// Actual UTF-8 response budget, with room for changing offset metadata.
function kurashiBoundPage_(meta,entries,offset,moreAfter){
 const result={...meta,entries:[],next_offset:offset,done:false};
 let bytes=kurashiUtf8Size_(JSON.stringify({ok:true,data:result}))+64;
 for(const entry of entries){
  const size=kurashiUtf8Size_(JSON.stringify(entry))+1;
  if(bytes+size>800000)break;
  result.entries.push(entry);bytes+=size;result.next_offset++;
 }
 if(entries.length&&!result.entries.length)kurashiFail_('SYNC_ROW_TOO_LARGE','同期データ1件が上限を超えています');
 result.done=result.entries.length===entries.length&&!moreAfter;
 return result;
}
function kurashiSnapshotManifestData_(book,hid,state){
 const bounds={};
 for(const table of Object.keys(KURASHI_DELTA_TABLES_))bounds[table]=kurashiSyncLastRow_(book,table);
 return {status:'snapshot_manifest',household_id:hid,generation_id:state.generation_id,
  sequence_no:kurashiSyncState_(book,hid).committed_sequence,delta_floor:state.delta_floor,bounds,schema_version:2,supported_schema_versions:[2],bulk_enabled:true,stock_bulk_enabled:true,compound_enabled:true,
  ...(kurashiSchema_().household_items.includes('owner')?{owner_enabled:true}:{}),
  ...(kurashiSchema_().records.includes('receipt_pricing')?{receipt_pricing_enabled:true}:{}),
  household_flat_ready:PropertiesService.getScriptProperties().getProperty('KURASHI_HOUSEHOLD_FLAT_READY')==='yes'};
}
function kurashiSnapshotManifest_(user,cleanup=false){
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','同期が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||!Number.isSafeInteger(state.delta_floor))return null;
  if(state.pending)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  if(cleanup)kurashiCleanupDue_(book,hid);
  return kurashiSnapshotManifestData_(book,hid,state);
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiSnapshotPage_(user,p){
 if(Object.keys(p).sort().join(',')!=='end_row,generation_id,next_row,sequence_no,table'||
    !Object.hasOwn(KURASHI_DELTA_TABLES_,p.table)||typeof p.generation_id!=='string'||
    !Number.isSafeInteger(p.sequence_no)||p.sequence_no<0||
    !Number.isSafeInteger(p.next_row)||p.next_row<2||!Number.isSafeInteger(p.end_row)||p.end_row<p.next_row)
  kurashiFail_('BAD_REQUEST','全取得の形式が不正です');
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','同期が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||state.generation_id!==p.generation_id||p.sequence_no<state.delta_floor||p.sequence_no>state.committed_sequence)
   return {status:'reset_required'};
  if(state.pending)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  const schema=kurashiSchema_(),headers=schema[p.table],sheet=kurashiSheet_(p.table,book,schema);
  if(p.end_row>sheet.getLastRow())kurashiSyncConflict_();
  const n=Math.min(500,p.end_row-p.next_row+1);
  const entries=sheet.getRange(p.next_row,1,n,headers.length).getValues().map(v=>
   Object.fromEntries(headers.map((k,i)=>[k,kurashiCellValue_(p.table,k,v[i],book)])));
  const parentTable=p.table==='record_items'?'records':p.table==='receipt_name_mappings'?'retail_chains':null;
  const parentKey=parentTable?KURASHI_DELTA_TABLES_[parentTable]:null;
  const owned=parentTable?new Map(kurashiDeltaLookup_(book,parentTable,parentKey,new Set(entries.map(r=>String(r[parentKey]))),true).map(r=>[String(r[parentKey]),r])):null;
  for(const row of entries){
   const parent=owned?owned.get(String(row[parentKey])):row;
   if(!parent||String(parent.household_id)!==hid)kurashiSyncConflict_();
  }
  return kurashiBoundPage_({status:'snapshot_page',household_id:hid,generation_id:state.generation_id,
   sequence_no:p.sequence_no,table:p.table,end_row:p.end_row,offset:p.next_row},p.table==='products'?entries.map(kurashiProductPublic_):entries,p.next_row,p.next_row+n<=p.end_row);
 }finally{kurashiReleaseLock_(lock)}
}
function kurashiDeltaPage_(user,p){
 if(Object.keys(p).sort().join(',')!=='generation_id,head,offset,sequence_no,window_from'||
    typeof p.generation_id!=='string'||!Number.isSafeInteger(p.sequence_no)||p.sequence_no<0||
    !(p.head===null||Number.isSafeInteger(p.head)&&p.head>=p.sequence_no)||
    !Number.isSafeInteger(p.window_from)||p.window_from<p.sequence_no||
    !Number.isSafeInteger(p.offset)||p.offset<0)
  kurashiFail_('BAD_REQUEST','差分分割の形式が不正です');
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!kurashiAcquireLock_(lock))kurashiFail_('BUSY','同期が混み合っています');
 try{
  const book=kurashiBook_(),state=kurashiSyncState_(book,hid);
  if(!state||state.generation_id!==p.generation_id||p.sequence_no<state.delta_floor||p.sequence_no>state.committed_sequence)
   return {status:'reset_required'};
  if(state.pending)kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
  const head=state.committed_sequence;
  if(p.head!==null&&p.head!==head)return {status:'restart_required'};
  if(p.window_from>head)kurashiSyncConflict_();
  const to=Math.min(head,p.window_from+100),entries=[];
  if(to>p.window_from){
   const d=kurashiDeltaMaterialize_(book,hid,kurashiDeltaTargets_(book,hid,p.window_from,to));
   for(const id of d.replace_record_items)entries.push(['replace','record_items',id]);
   for(const [table,rows] of Object.entries(d.changes))for(const row of rows)entries.push(['upsert',table,row]);
   for(const [table,ids] of Object.entries(d.deleted))for(const id of ids)entries.push(['delete',table,id]);
   entries.sort((a,b)=>{const key=x=>x[0]+'|'+x[1]+'|'+(typeof x[2]==='object'?x[2][KURASHI_DELTA_TABLES_[x[1]]]:x[2]);return key(a)<key(b)?-1:key(a)>key(b)?1:0});
  }
  if(p.offset>entries.length)kurashiSyncConflict_();
  return kurashiBoundPage_({status:'delta_page',household_id:hid,generation_id:state.generation_id,
   sequence_no:head,from_sequence:p.sequence_no,window_from:p.window_from,window_to:to,offset:p.offset},entries.slice(p.offset),p.offset,false);
 }finally{kurashiReleaseLock_(lock)}
}

const KURASHI_CLEANUP_GRACE_MS_=24*60*60*1000;
function kurashiProductPublic_(row){
 const {cleanup_after,...publicRow}=row;return kurashiPublic_(publicRow);
}
function kurashiCleanupIsDue_(row,now){
 const due=Date.parse(row.cleanup_after||'');
 return !!row.cleanup_after&&Number.isFinite(due)&&due<=now;
}
// Derived internal metadata, not a business version. Recomputed idempotently
// before the enclosing operation commits, including after interrupted writes.
function kurashiCleanupWrite_(book,entry,value){
 const schema=kurashiSchema_(),headers=schema.products,col=headers.indexOf('cleanup_after')+1;
 if(!col)kurashiSyncConflict_();
 const sheet=kurashiSheet_('products',book,schema),row=entry.row;
 if(String(sheet.getRange(row,1,1,1).getValues()[0][0])!==String(entry.value.product_id))kurashiSyncConflict_();
 const range=sheet.getRange(row,col,1,1);
 range.setNumberFormat('@');
 try{range.setValues([[value]])}finally{const cache=kurashiRowCache_(book);if(cache)cache.delete('products')}
}
function kurashiCleanupReferenced_(book,hid,ids){
 const used=new Set();
 if(!ids.size)return used;
 for(const a of kurashiDeltaLookup_(book,'receipt_name_mappings','auto_match_product_id',ids))used.add(String(a.auto_match_product_id));
 const remaining=new Set([...ids].filter(id=>!used.has(id)));
 const lines=kurashiDeltaLookup_(book,'record_items','linked_product_id',remaining).filter(r=>!r.deleted_at);
 const parents=new Map(kurashiDeltaLookup_(book,'records','record_id',new Set(lines.map(r=>String(r.record_id))),true).map(r=>[String(r.record_id),r]));
 for(const line of lines){
  const parent=parents.get(String(line.record_id));
  if(!parent||String(parent.household_id)!==hid)kurashiSyncConflict_();
  if(!parent.deleted_at)used.add(String(line.linked_product_id));
 }
 return used;
}
function kurashiCleanupCandidateIds_(plan){
 const ids=new Set(),add=v=>{if(typeof v==='string'&&v)ids.add(v)};
 const alias=r=>add(r?.auto_match_product_id),line=r=>add(r?.linked_product_id);
 if(plan.action==='product.create'||plan.action==='product.update'&&
    String(plan.before?.household_item_id||'')!==String(plan.entity?.household_item_id||''))add(plan.entity?.product_id);
 else if(plan.action==='product.delete_unused')add(plan.entity?.product_id);
 else if(plan.action==='product.cleanup_unused')for(const r of plan.entities||[])add(r.product_id);
 else if(['alias.upsert','alias.link'].includes(plan.action)){alias(plan.before);alias(plan.entity)}
 else if(plan.action==='record.item.link'){line(plan.before);line(plan.entity)}
 else if(['record.products.bulk','record.product.register'].includes(plan.action)){
  for(const r of [...plan.beforeItems,...plan.items])line(r);
  for(const c of plan.aliasUpdates||[]){alias(c.before);alias(c.after)}
 }
 else if(['record.create','record.create.compound','record.update','record.delete'].includes(plan.action)){
  for(const r of [...(plan.beforeItems||[]),...(plan.items||[])])line(r);
  for(const r of plan.aliases||[])alias(r);
  for(const change of plan.aliasUpdates||[]){alias(change.before);alias(change.after)}
 }
 return ids;
}
function kurashiCleanupApplyMetadata_(book,hid,rows,referenced){
 const due=new Date(new Date().getTime()+KURASHI_CLEANUP_GRACE_MS_).toISOString();
 for(const entry of rows){
  const p=entry.value,id=String(p.product_id);
  if(String(p.household_id)!==hid)kurashiSyncConflict_();
  const next=p.deleted_at||p.household_item_id||referenced.has(id)?'':
    (p.cleanup_after&&Number.isFinite(Date.parse(p.cleanup_after))?p.cleanup_after:due);
  if(String(p.cleanup_after||'')!==next)kurashiCleanupWrite_(book,entry,next);
 }
}
// The journal's after-images have already been validated and written under
// the lock. Only a positive reference can be reused; absence is never inferred.
function kurashiCleanupKnownReferences_(plan){
 const used=new Set(),add=id=>{if(typeof id==='string'&&id)used.add(id)};
 const alias=r=>add(r?.auto_match_product_id),line=r=>{if(r&&!r.deleted_at)add(r.linked_product_id)};
 if(['alias.upsert','alias.link'].includes(plan.action))alias(plan.entity);
 else if(plan.action==='record.item.link')line(plan.entity);
 else if(['record.products.bulk','record.product.register'].includes(plan.action)){
  for(const r of plan.items||[])line(r);
  for(const c of plan.aliasUpdates||[])alias(c.after);
 }
 else if(['record.create','record.create.compound','record.update','record.delete'].includes(plan.action)){
  if(plan.record&&!plan.record.deleted_at)for(const r of plan.items||[])line(r);
  for(const r of plan.aliases||[])alias(r);
  for(const c of plan.aliasUpdates||[])alias(c.after);
 }
 return used;
}
function kurashiTrackCleanup_(book,hid,plan){
 const ids=kurashiCleanupCandidateIds_(plan);
 if(!ids.size)return;
 const rows=kurashiFindWriteRows_(book,'products','product_id',[...ids]),seen=new Set();
 for(const {value:p} of rows){if(seen.has(String(p.product_id)))kurashiSyncConflict_();seen.add(String(p.product_id))}
 const known=kurashiCleanupKnownReferences_(plan);
 const active=new Set(rows.filter(x=>!x.value.deleted_at&&!x.value.household_item_id&&!known.has(String(x.value.product_id))).map(x=>String(x.value.product_id)));
 for(const id of kurashiCleanupReferenced_(book,hid,active))known.add(id);
 kurashiCleanupApplyMetadata_(book,hid,rows,known);
}
function kurashiSeedCleanup_(book,hid){
 const products=kurashiRows_('products',book).filter(x=>String(x.value.household_id)===hid);
 const records=new Set(kurashiRows_('records',book).filter(x=>String(x.value.household_id)===hid&&!x.value.deleted_at).map(x=>String(x.value.record_id)));
 const lines=kurashiRows_('record_items',book).filter(x=>!x.value.deleted_at&&records.has(String(x.value.record_id)));
 const mappings=kurashiRows_('receipt_name_mappings',book),used=new Set(mappings.map(x=>String(x.value.auto_match_product_id||'')).filter(Boolean));
 for(const {value:r} of lines)if(r.linked_product_id)used.add(String(r.linked_product_id));
 kurashiCleanupApplyMetadata_(book,hid,products,used);
}
function kurashiCleanupDue_(book,hid){
 const state=kurashiSyncState_(book,hid);
 if(!state||!Number.isSafeInteger(state.delta_floor)||state.pending)kurashiSyncConflict_();
 const schema=kurashiSchema_(),sheet=kurashiSheet_('products',book,schema),n=sheet.getLastRow()-1;
 if(n<=0)return;
 const col=schema.products.indexOf('cleanup_after')+1,now=new Date().getTime(),due=[];
 const dates=sheet.getRange(2,col,n,1).getValues();
 for(let i=0;i<dates.length&&due.length<20;i++){
  if(kurashiCleanupIsDue_({cleanup_after:dates[i][0]},now))due.push(kurashiSyncReadRow_(book,'products',i+2));
 }
 if(!due.length)return;
 const ids=new Set(due.filter(x=>!x.value.deleted_at&&!x.value.household_item_id).map(x=>String(x.value.product_id)));
 const used=kurashiCleanupReferenced_(book,hid,ids);
 const unused=due.filter(x=>!x.value.deleted_at&&!x.value.household_item_id&&!used.has(String(x.value.product_id))&&kurashiCleanupIsDue_(x.value,now)&&Number.isSafeInteger(Number(x.value.version))&&Number(x.value.version)>=1);
 const selected=new Set(unused.map(x=>String(x.value.product_id)));
 kurashiCleanupApplyMetadata_(book,hid,due.filter(x=>!selected.has(String(x.value.product_id))),used);
 if(unused.length)kurashiSweepUnusedProducts_(book,hid,due,unused,state.committed_sequence);
}

// BEGIN GENERATED RECEIPT PRICING (canonical receipt-pricing.js)
/* Receipt pricing contract v1: pure, deterministic, no DOM, storage, OCR or I/O.
 * Ordered input lines include excluded rows. All money is integer JPY per line.
 * Inputs are structured evidence, not OCR text. Never treat a calculated result
 * as proof of photographic correctness. API/schema adapters are separate.
 */
(function(root){
 'use strict';
 const VERSION=1, MAX_LINES=100, MAX_ADJUSTMENTS=100;
 const money=n=>Number.isSafeInteger(n)&&n>=0;
 const quantity=n=>Number.isSafeInteger(n)&&n>0;
 const nullableMoney=n=>n===null||money(n);
 const key=n=>typeof n==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(n);
 const object=n=>n!==null&&typeof n==='object'&&!Array.isArray(n);
 const require=(ok,code,detail=null)=>{if(!ok)throw {pricingError:true,code,detail};};
 const add=(a,b)=>{const n=a+b;require(money(n),'unsafe_arithmetic');return n;};
 const multiply=(a,b)=>{const n=a*b;require(money(n),'unsafe_arithmetic');return n;};
 const sum=xs=>xs.reduce(add,0);
 const rounded=(a,b)=>add(Math.floor(a/b),a%b>=Math.ceil(b/2)?1:0);
 const rateOk=r=>r===8||r===10;
 const taxCategoryOk=c=>['taxable','exempt','non-taxable'].includes(c);
 const basisOk=b=>b==='included'||b==='excluded';
 const list=(v,max)=>Array.isArray(v)&&v.length<=max;
 const taxKey=(basis,rate,category)=>basis+':'+String(rate)+':'+category;

 // The original printed order is the tie-breaker. A tax can exceed a row's
 // base for other rate systems, so only discount callers enforce amount<=base.
 function allocate(amount,weights){
  require(money(amount)&&list(weights,MAX_LINES)&&weights.length>0&&weights.every(money),'invalid_allocation');
  const base=sum(weights);
  if(base===0){require(amount===0,'allocation_without_base');return weights.map(()=>0);}
  const parts=weights.map((w,index)=>{
   const n=multiply(w,amount);
   return {index,amount:Math.floor(n/base),remainder:n%base};
  });
  const left=amount-sum(parts.map(p=>p.amount));
  require(left>=0&&left<=parts.length,'allocation_failed');
  const ranked=[...parts].sort((a,b)=>b.remainder-a.remainder||a.index-b.index);
  for(let i=0;i<left;i++)ranked[i].amount++;
  return parts.map(p=>p.amount);
 }

 function line(input,index){
  require(object(input)&&key(input.lineKey)&&quantity(input.quantity)&&
   basisOk(input.taxBasis)&&taxCategoryOk(input.taxCategory)&&
   nullableMoney(input.printedAmount)&&nullableMoney(input.printedUnitPrice)&&
   nullableMoney(input.grossAmount)&&nullableMoney(input.individualDiscount)&&
   ['gross','net','unknown'].includes(input.printedAmountRole)&&
   typeof input.excluded==='boolean','invalid_line',index+1);
  const {lineKey,quantity:q,taxBasis:basis,taxCategory:category,taxRate:rate,
   printedAmount,printedUnitPrice,printedAmountRole:role,individualDiscount:discount}=input;
  require(category==='taxable'?(rateOk(rate)||basis==='included'&&rate===null):rate===0,
   'uncertain_item_tax_rate',lineKey);
  require(printedAmount!==null&&role!=='unknown','unknown_line_amount',lineKey);
  let gross=input.grossAmount,display;
  if(role==='gross'){
   require(gross===null||gross===printedAmount,'gross_amount_mismatch',lineKey);
   gross=printedAmount;
   require(discount!==null&&discount<=gross,'unknown_or_invalid_individual_discount',lineKey);
   display=gross-discount;
  }else{
   display=printedAmount;
   // Do not reverse-engineer a missing original price. If a known gross
   // amount is supplied, require a known individual discount and equality.
   if(gross!==null){
    require(discount!==null&&discount<=gross&&gross-discount===display,'individual_discount_mismatch',lineKey);
   }else if(discount===0){
    // Explicit evidence of no individual discount makes net equal gross.
    gross=display;
   }
  }
  if(printedUnitPrice!==null){
   const expected=multiply(q,printedUnitPrice);
   // Contract v1: the printed unit price is in the same tax basis as the
   // line, and is before individual discounts. Unknown scope is not inferred.
   require(gross!==null&&expected===gross,'unit_quantity_mismatch',lineKey);
  }
  return {lineKey,index,quantity:q,taxBasis:basis,taxCategory:category,taxRate:rate,
   printedAmount,printedUnitPrice,printedAmountRole:role,individualDiscount:discount,
   grossAmount:gross,displayAmount:display,netAmount:display,excluded:input.excluded,
   groupAllocations:[],allocatedTax:0};
 }
 const groupKey=r=>taxKey(r.taxBasis,r.taxRate,r.taxCategory);

 function subtotalMatches(rows,s){
  require(object(s)&&basisOk(s.taxBasis)&&nullableMoney(s.amount)&&
   (s.count===null||quantity(s.count)||s.count===0)&&
   ['gross','before-group','after-group'].includes(s.phase)&&
   (s.taxRate===null||s.taxRate===0||rateOk(s.taxRate))&&
   (s.taxCategory===null||taxCategoryOk(s.taxCategory)),'invalid_subtotal');
  const matching=rows.filter(r=>r.taxBasis===s.taxBasis&&
   (s.taxRate===null||s.taxRate===r.taxRate)&&
   (s.taxCategory===null||s.taxCategory===r.taxCategory));
  require(matching.length>0,'subtotal_without_lines');
  const field={gross:'grossAmount','before-group':'displayAmount','after-group':'netAmount'}[s.phase];
  if(s.amount!==null){
   require(matching.every(r=>r[field]!==null),'unknown_subtotal_base');
   require(sum(matching.map(r=>r[field]))===s.amount,'subtotal_mismatch',s.phase);
  }
  if(s.count!==null)require(sum(matching.map(r=>r.quantity))===s.count,'subtotal_count_mismatch');
 }

 function calculate(input){
  try{
   require(object(input)&&input.version===VERSION&&list(input.lines,MAX_LINES)&&input.lines.length>0&&
    nullableMoney(input.printedTotal)&&(input.printedCount===null||money(input.printedCount))&&
    list(input.groupDiscounts,MAX_ADJUSTMENTS)&&list(input.printedSubtotals,MAX_ADJUSTMENTS)&&
    list(input.printedTaxes,MAX_ADJUSTMENTS),'invalid_receipt');
   const rows=input.lines.map(line),byKey=new Map(rows.map(r=>[r.lineKey,r]));
   require(byKey.size===rows.length,'duplicate_line_key');
   const bases=new Set(rows.map(r=>r.taxBasis));
   const receiptBasis=bases.size===1?[...bases][0]:'mixed';
   require(input.taxBasis===receiptBasis,'receipt_tax_basis_mismatch');
   const discounts=new Set();
   let unsplitCrossRate=0;
   function applyDiscount(g){
    require(object(g)&&key(g.key)&&!discounts.has(g.key)&&money(g.amount)&&basisOk(g.taxBasis)&&
     list(g.lineKeys,MAX_LINES)&&g.lineKeys.length>0&&g.lineKeys.every(key)&&
     new Set(g.lineKeys).size===g.lineKeys.length,'invalid_or_unknown_discount_scope');
    discounts.add(g.key);
    require(g.lineKeys.every(k=>byKey.has(k)),'unknown_discount_line',g.key);
    const keys=new Set(g.lineKeys),selected=rows.filter(r=>keys.has(r.lineKey));
    require(selected.every(r=>r.taxBasis===g.taxBasis),'discount_tax_basis_mismatch',g.key);
    require(g.amount<=sum(selected.map(r=>r.netAmount)),'discount_exceeds_base',g.key);
    const taxGroups=new Map();
    for(const r of selected){
     const k=groupKey(r);
     if(!taxGroups.has(k))taxGroups.set(k,[]);
     taxGroups.get(k).push(r);
    }
    function apply(part,amount){
     require(amount<=sum(part.map(r=>r.netAmount)),'discount_exceeds_base',g.key);
     const allocations=allocate(amount,part.map(r=>r.netAmount));
     part.forEach((r,i)=>{r.netAmount-=allocations[i];r.groupAllocations.push({key:g.key,amount:allocations[i]});});
    }
    if(g.taxAmounts!==null){
     require(list(g.taxAmounts,MAX_LINES)&&g.taxAmounts.length===taxGroups.size,'invalid_discount_tax_split',g.key);
     const shares=new Map();
     for(const t of g.taxAmounts){
      require(object(t)&&money(t.amount)&&basisOk(t.taxBasis)&&taxCategoryOk(t.taxCategory)&&
       (t.taxCategory==='taxable'?(rateOk(t.taxRate)||t.taxBasis==='included'&&t.taxRate===null):t.taxRate===0),
       'invalid_discount_tax_split',g.key);
      const k=taxKey(t.taxBasis,t.taxRate,t.taxCategory);
      require(taxGroups.has(k)&&!shares.has(k),'invalid_discount_tax_split',g.key);
      shares.set(k,t.amount);
     }
     require(sum([...shares.values()])===g.amount,'discount_tax_split_mismatch',g.key);
     for(const [k,part] of taxGroups)apply(part,shares.get(k));
    }else{
     if(taxGroups.size>1&&g.amount>0){
      // With no explicit rate split, accept proportional allocation only
      // when every affected tax group's final printed subtotal corroborates it.
      // Multiple unpartitioned cross-rate discounts are ambiguous.
      unsplitCrossRate++;
      require(unsplitCrossRate===1&&selected.every(r=>r.taxRate!==null)&&
       [...taxGroups.keys()].every(k=>input.printedSubtotals.some(s=>object(s)&&s.phase==='after-group'&&
        money(s.amount)&&s.taxRate!==null&&s.taxCategory!==null&&
        taxKey(s.taxBasis,s.taxRate,s.taxCategory)===k)),
       'uncertain_discount_tax_split',g.key);
     }
     apply(selected,g.amount);
    }
   }
   for(const g of input.groupDiscounts)applyDiscount(g);
   for(const s of input.printedSubtotals)subtotalMatches(rows,s);
   const taxGroups=new Map(),taxes=new Map();
   for(const r of rows){
    const k=groupKey(r);
    if(!taxGroups.has(k))taxGroups.set(k,[]);
    taxGroups.get(k).push(r);
   }
   for(const t of input.printedTaxes){
    require(object(t)&&basisOk(t.taxBasis)&&rateOk(t.taxRate)&&money(t.amount),'invalid_printed_tax');
    const k=taxKey(t.taxBasis,t.taxRate,'taxable');
    require(taxGroups.has(k)&&!taxes.has(k),'duplicate_or_unmatched_tax',k);
    taxes.set(k,t.amount);
   }
   const external=[...taxGroups].filter(([,rs])=>rs[0].taxBasis==='excluded'&&rs[0].taxCategory==='taxable');
   const taxEvidence=[];
   for(const [k,rs] of taxGroups){
    const first=rs[0],base=sum(rs.map(r=>r.netAmount));
    if(first.taxCategory!=='taxable')continue;
    if(first.taxBasis==='included'){
     if(taxes.has(k)){
      const tax=taxes.get(k),numerator=multiply(base,first.taxRate),denominator=100+first.taxRate;
      require(tax===Math.floor(numerator/denominator)||tax===Math.ceil(numerator/denominator),
       'printed_tax_rate_mismatch',k);
      taxEvidence.push({taxBasis:'included',taxRate:first.taxRate,amount:tax,origin:'printed'});
     }
     continue; // included tax is never added to the price
    }
    let tax=taxes.get(k),origin='printed';
    if(tax===undefined){
     // Narrow fallback: known single external tax rate, no other basis,
     // and an independently printed total. No guess of a missing rate.
     require(receiptBasis==='excluded'&&external.length===1&&input.printedTotal!==null,
      'missing_printed_tax',k);
     tax=input.printedTotal-sum(rows.map(r=>r.netAmount));
     require(money(tax),'receipt_total_mismatch');
     origin='derived-from-total';
    }
    const numerator=multiply(base,first.taxRate);
    require(tax===Math.floor(numerator/100)||tax===Math.ceil(numerator/100),'printed_tax_rate_mismatch',k);
    const allocated=allocate(tax,rs.map(r=>r.netAmount));
    rs.forEach((r,i)=>r.allocatedTax=allocated[i]);
    taxEvidence.push({taxBasis:'excluded',taxRate:first.taxRate,amount:tax,origin});
   }
   const calculated=rows.map(r=>{
    const after=add(r.netAmount,r.allocatedTax);
    const totalGroupDiscount=sum(r.groupAllocations.map(x=>x.amount));
    const noDiscount=r.individualDiscount===0&&totalGroupDiscount===0;
    let before=null,beforeOrigin=null;
    if(noDiscount){before=after;beforeOrigin='same-as-after';}
    else if(r.grossAmount!==null){
     before=r.taxBasis==='excluded'&&r.taxCategory==='taxable'?
      rounded(multiply(r.grossAmount,100+r.taxRate),100):r.grossAmount;
     beforeOrigin=r.taxBasis==='excluded'&&r.taxCategory==='taxable'?'hypothetical-tax-rounded':'known-gross';
    }
    const {index,...fields}=r;
    return {...fields,line_total_tax_included:after,
     line_total_before_discount_tax_included:before,beforeDiscountOrigin:beforeOrigin};
   });
   const total=sum(calculated.map(r=>r.line_total_tax_included));
   const count=sum(calculated.map(r=>r.quantity));
   require(input.printedTotal===null||input.printedTotal===total,'receipt_total_mismatch');
   require(input.printedCount===null||input.printedCount===count,'receipt_count_mismatch');
   const registered=calculated.filter(r=>!r.excluded);
   const registeredTotal=sum(registered.map(r=>r.line_total_tax_included));
   const registeredCount=sum(registered.map(r=>r.quantity));
   return {status:'calculated',version:VERSION,lines:calculated,taxEvidence,
    printedTotal:input.printedTotal,printedCount:input.printedCount,total,count,
    registeredTotal,registeredCount,excludedTotal:total-registeredTotal,
    excludedCount:count-registeredCount,
    checks:{total:input.printedTotal===null?'unknown':'match',
     count:input.printedCount===null?'unknown':'match'},photoConfirmed:false};
  }catch(error){
   if(!error?.pricingError)throw error;
   return {status:'unresolved',reason:error.code,detail:error.detail,photoConfirmed:false};
  }
 }

 // Shared persistence boundary. The parent supplies ordered logical keys,
 // active lines supply evidence, excluded lines remain in the parent.
 // Reject unrecognized properties rather than carrying raw OCR or arbitrary
 // metadata into a public snapshot. All allowed strings are ASCII enums/keys.
 function exact(value,keys){
  require(object(value)&&Object.keys(value).length===keys.length&&
   keys.every(k=>Object.prototype.hasOwnProperty.call(value,k)),'invalid_pricing_fields');
 }
 const lineKeys=['version','lineKey','quantity','taxBasis','taxCategory','taxRate','printedAmount',
  'printedAmountRole','printedUnitPrice','grossAmount','individualDiscount','excluded'];
 const parentKeys=['version','taxBasis','printedTotal','printedCount','printedSubtotals',
  'printedTaxes','groupDiscounts','lineKeys','excludedLines'];
 function canonical(value,keys){return Object.fromEntries(keys.map(k=>[k,value[k]]));}
 function storage(receipt,items){
  try{
   exact(receipt,parentKeys);
   require(receipt.version===VERSION&&list(items,MAX_LINES)&&items.length>0&&
    list(receipt.lineKeys,MAX_LINES)&&receipt.lineKeys.length>0&&receipt.lineKeys.every(key)&&
    new Set(receipt.lineKeys).size===receipt.lineKeys.length&&list(receipt.excludedLines,MAX_LINES)&&
    list(receipt.groupDiscounts,MAX_ADJUSTMENTS)&&list(receipt.printedTaxes,MAX_ADJUSTMENTS)&&
    list(receipt.printedSubtotals,MAX_ADJUSTMENTS),'invalid_pricing_contract');
   const evidence=new Map();
   const readLine=(l,excluded)=>{
    exact(l,lineKeys);
    require(l.version===VERSION&&key(l.lineKey)&&l.excluded===excluded&&!evidence.has(l.lineKey),
     'invalid_or_duplicate_pricing_line');
    const row=canonical(l,lineKeys);evidence.set(row.lineKey,row);return row;
   };
   const active=items.map(item=>{
    require(object(item)&&quantity(item.quantity)&&money(item.line_total_tax_included)&&
     nullableMoney(item.line_total_before_discount_tax_included),'invalid_pricing_item');
    const l=readLine(item.line_pricing,false);
    require(l.quantity===item.quantity,'pricing_quantity_mismatch',l.lineKey);
    return l;
   });
   const excluded=receipt.excludedLines.map(entry=>{
    exact(entry,['reason','linePricing']);
    require(['checkout-bag','user-excluded'].includes(entry.reason),'invalid_exclusion_reason');
    return {reason:entry.reason,linePricing:readLine(entry.linePricing,true)};
   });
   require(evidence.size===receipt.lineKeys.length&&receipt.lineKeys.every(k=>evidence.has(k))&&
    receipt.lineKeys.filter(k=>!evidence.get(k).excluded).every((k,i)=>k===active[i]?.lineKey),
    'pricing_line_order_mismatch');
   const groups=receipt.groupDiscounts.map(g=>{
    const fields=['key','amount','taxBasis','lineKeys','taxAmounts'];
    exact(g,fields);
    require(g.taxAmounts===null||list(g.taxAmounts,MAX_LINES),'invalid_discount_tax_split');
    const amounts=g.taxAmounts===null?null:g.taxAmounts.map(t=>{
     const k=['taxBasis','taxRate','taxCategory','amount'];exact(t,k);return canonical(t,k);
    });
    return {...canonical(g,fields),taxAmounts:amounts};
   });
   const subtotals=receipt.printedSubtotals.map(t=>{
    const k=['taxBasis','taxRate','taxCategory','phase','amount','count'];exact(t,k);return canonical(t,k);
   });
   const taxes=receipt.printedTaxes.map(t=>{
    const k=['taxBasis','taxRate','amount'];exact(t,k);return canonical(t,k);
   });
   const input={version:VERSION,taxBasis:receipt.taxBasis,printedTotal:receipt.printedTotal,
    printedCount:receipt.printedCount,printedSubtotals:subtotals,printedTaxes:taxes,groupDiscounts:groups,
    lines:receipt.lineKeys.map(k=>evidence.get(k))};
   const result=calculate(input);
   if(result.status!=='calculated')return result;
   const byKey=new Map(result.lines.map(l=>[l.lineKey,l]));
   const derived=l=>({displayAmount:l.displayAmount,netAmount:l.netAmount,
    groupAllocations:l.groupAllocations,allocatedTax:l.allocatedTax,
    beforeDiscountOrigin:l.beforeDiscountOrigin});
   const lineFields=active.map((e,i)=>{
    const l=byKey.get(e.lineKey),item=items[i];
    require(l.line_total_tax_included===item.line_total_tax_included&&
     l.line_total_before_discount_tax_included===item.line_total_before_discount_tax_included,
     'pricing_calculation_mismatch',l.lineKey);
    const json=JSON.stringify({...e,calculated:derived(l)});
    require(json.length<=2000,'pricing_line_too_large',l.lineKey);
    return {line_pricing:json,line_total_before_discount_tax_included:l.line_total_before_discount_tax_included};
   });
   const parent={version:VERSION,taxBasis:input.taxBasis,printedTotal:input.printedTotal,
    printedCount:input.printedCount,printedSubtotals:subtotals,printedTaxes:taxes,groupDiscounts:groups,
    lineKeys:[...receipt.lineKeys],excludedLines:excluded.map(e=>{
     const l=byKey.get(e.linePricing.lineKey);
     return {...e,calculated:{...derived(l),line_total_tax_included:l.line_total_tax_included,
      line_total_before_discount_tax_included:l.line_total_before_discount_tax_included}};
    }),calculationVersion:VERSION,total:result.total,count:result.count,
    registeredTotal:result.registeredTotal,registeredCount:result.registeredCount,
    excludedTotal:result.excludedTotal,excludedCount:result.excludedCount,taxEvidence:result.taxEvidence};
   const json=JSON.stringify(parent);
   require(json.length<=30000,'pricing_receipt_too_large');
   // Canonicalize wire evidence separately from calculated storage fields.
   const wireReceipt={...canonical(parent,parentKeys),excludedLines:excluded};
   return {status:'calculated',receipt_pricing:json,lineFields,wireReceipt,
    wireLines:active,result};
  }catch(error){
   if(!error?.pricingError)throw error;
   return {status:'unresolved',reason:error.code,detail:error.detail,photoConfirmed:false};
  }
 }

 root.KurashiReceiptPricing=Object.freeze({VERSION,calculate,storage});
})(typeof globalThis==='undefined'?this:globalThis);
// END GENERATED RECEIPT PRICING
