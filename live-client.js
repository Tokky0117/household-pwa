/* くらしストック_試作 — durable, offline-first household operations.
 * Sheets is authoritative. UI projects a durable IndexedDB operation queue over
 * the last confirmed snapshot. GAS writes are sent serially with stable operation IDs.
 * v2 is the only writable schema; old cached values remain readable for recovery.
 */
(function(){
 'use strict';
 const householdFlatPreview=window.location?.pathname?.includes('/previews/preview-v99-household-first/')===true;
 const ENDPOINT='https://script.google.com/macros/s/AKfycbwn-SfXqRBIjJWVUUIKEsJuaUR6DLAEWbMVR-_rEB3iVZy2zi0ZNSA7JjNmyykvKjvdoQ/exec';
 const DB_NAME='kurashi-stock-operations-v1',STORE='workspace',KEY='primary';
 const WORKSPACE_DB=householdFlatPreview?'kurashi-stock-operations-v99-flat':DB_NAME;
 const RECEIPT_DRAFT_KEY='receipt-draft-1',OCR_CORRECTIONS_KEY='ocr-corrections-1',SCAN_PHOTOS_KEY='receipt-scan-photos-1';
 const OLD_SNAPSHOT='kurashi-new-confirmed-snapshot-v1';
 const OLD_OPERATION='kurashi-new-write-v1-temporary-household';
 const listeners=new Set();
 const blank=()=>({base:null,queue:[],blocked:null,productIdMap:{},householdItemIdMap:{},recordIdMap:{},recordItemIdMap:{}});
 let dbPromise=null,bootPromise=null,workspace=blank();
 let refreshPromise=null,flushPromise=null,retryTimer=null,retryMs=3000,stockFlushTimer=null;
 let error='',lastSync=0;
 // Pause new sends while the user reviews the pending queue.
 let pendingDiscardReviewActive=false;
 const uid=()=>crypto.randomUUID();
 const operationId=()=> 'op-'+uid();
 const toBoolean=v=>v===true||String(v).toLowerCase()==='true';
 // A receipt can still contain a temporary product ID after the product
 // creation was acknowledged. Keep the mapping alongside the durable queue.
 const confirmedProductId=id=>id&&Object.prototype.hasOwnProperty.call(workspace.productIdMap||{},id)?workspace.productIdMap[id]:id;
 function canonicalReceiptDraft(draft){
  if(!draft||!Array.isArray(draft.items))return draft;
  return {...draft,date:canonicalPurchaseDate(draft.date),items:draft.items.map(line=>{
   const id=confirmedProductId(line.productId);
   return id===line.productId?line:{...line,productId:id};
  })};
 }

 // Compatibility for pre-fix cached snapshots and completed legacy responses.
 // Japan is UTC+09:00 throughout the supported purchase-date range (2000-2100).
 // Never change the immutable queued request or its operation ID/hash.
 function canonicalPurchaseDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return value;
  const ms=Date.parse(value);
  return Number.isFinite(ms)?new Date(ms+9*3600000).toISOString().slice(0,10):value;
 }
 const isV2=base=>Number(base?.schema_version)===2;
 const itemName=(name,subName)=>String(name||'')+(subName?' ／ '+subName:'');
 const cleanV2Row=row=>{
  const next={...row};
  if(next.household_item_id&&Object.prototype.hasOwnProperty.call(next,'in_stock')){
   next.name=itemName(next.name,next.sub_name);delete next.category_id;delete next.sub_name;
  }
  delete next.normalized_name;return next;
 };
 const positiveVersion=v=>Number.isInteger(Number(v))&&Number(v)>=1;
 let notificationProjection=null;
 function notificationSnapshot(doc){
  if(!doc.base){notificationProjection=null;return null}
  const queueKey=JSON.stringify(doc.queue);
  const prior=notificationProjection;
  if(prior&&prior.base===doc.base&&prior.queueKey===queueKey)return prior.snap;
  const stockOnly=doc.queue.every(q=>['toggle','set-stock','stock-bulk','reorder','hide','edit','create'].includes(q.kind));
  const stable=stockOnly&&prior?.stockOnly;
  let snap;
  if(!doc.queue.length){
   snap={...doc.base};
   for(const table of Object.keys(deltaTables))
    snap[table]=stable&&prior.base[table]===doc.base[table]&&table!=='household_items'?prior.snap[table]:
     (doc.base[table]||[]).map(row=>({...row}));
   if(stable&&prior.queueKey==='[]'&&prior.base.household_items===doc.base.household_items)
    snap.household_items=prior.snap.household_items;
  }else if(stockOnly){
   // Stock/item operations cannot mutate catalogue or receipt tables.
   const small={...doc.base,products:[],retail_chains:[],receipt_name_mappings:[],records:[],record_items:[]};
   snap=project({...doc,base:small});
   for(const table of Object.keys(deltaTables))if(table!=='household_items')
    snap[table]=stable&&prior.base[table]===doc.base[table]?prior.snap[table]:(doc.base[table]||[]).map(row=>({...row}));
  }else snap=project(doc);
  notificationProjection={base:doc.base,queueKey,stockOnly,snap};
  return snap;
 }
 const notify=()=>{const snap=notificationSnapshot(workspace);for(const cb of listeners){
  try{cb(state(),snap)}catch(e){console.error('Kurashi listener error',e)}
 }};
 // Only a retryable server failure may release an existing queue hold.
 const retryableBlock=block=>!block||['RECOVERY_CONFLICT','RECOVERY_REQUIRED','SCHEMA_CLIENT_UPDATE_REQUIRED','SCHEMA_CUTOVER_REQUIRED'].includes(block.reason)||
  (!block.reason&&['RECOVERY_CONFLICT','RECOVERY_REQUIRED','更新途中の行内容が一致しません','保存途中の行内容が一致しません','前回の保存を先に確認してください','保存途中に日用品が変更されました','保存途中に商品が変更されました'].includes(block.message));
 const state=()=>({
  loaded:!!workspace.base,cached:!!workspace.base&&!lastSync,
  householdId:workspace.base?.household_id||null,schemaVersion:workspace.base?Number(workspace.base.schema_version??1):null,
  ...(workspace.base?.owner_enabled===true?{ownerEnabled:true}:{}),
  ...(workspace.base?.receipt_pricing_enabled===true?{receiptPricingEnabled:true}:{}),
  busy:!!refreshPromise||!!flushPromise,
  syncing:!!flushPromise,queued:workspace.queue.length,
  blocked:!!workspace.blocked,canRetry:retryableBlock(workspace.blocked),
  pending:workspace.queue.length?{count:workspace.queue.length}:null,
  error:error||workspace.blocked?.message||'',
  needsAttention:!!workspace.blocked||!!error&&(!workspace.base||
   !/^(送信を再試行します:|通信が(?:中断|タイムアウト)|HTTP_(?:429|5\d\d)|SIMULATED_OFFLINE|Load failed|Failed to fetch|NetworkError|Network request failed)/i.test(error))&&
   navigator.onLine!==false,lastSync
 });
 // Identify the affected section without exposing household values in error text.
 function invalidSnapshot(section,source='local'){
  throw Error((source==='server'?'SERVER_DATA_INVALID:':'LOCAL_DATA_INVALID:')+section);
 }
 function validateSnapshot(data,source='local'){
  if(source==='server'&&legacyV46Snapshot(data))
   throw Error('GASの公開版が旧データ形式です。v94用のWebアプリデプロイを確認してください。');
  if(!data||typeof data.household_id!=='string'||!data.household_id)
   invalidSnapshot('household_id',source);
  if(![1,2].includes(Number(data.schema_version??1)))invalidSnapshot('schema_version',source);
  const v2=isV2(data);
  if(source==='server'&&!v2)invalidSnapshot('schema_version',source);
  if(v2&&Object.prototype.hasOwnProperty.call(data,'categories'))invalidSnapshot('retired_categories',source);
  if(!v2&&!Array.isArray(data.categories))
   invalidSnapshot('categories',source);
  if(!Array.isArray(data.household_items))
   invalidSnapshot('household_items',source);
  if(!Array.isArray(data.products))
   invalidSnapshot('products',source);
  if(!Array.isArray(data.retail_chains))
   invalidSnapshot('retail_chains',source);
  if(!Number.isSafeInteger(Number(data.sequence_no)))
   invalidSnapshot('sequence_no',source);
  // Older local and server snapshots may legitimately omit these arrays.
  if(data.records===undefined)data.records=[];
  if(data.record_items===undefined)data.record_items=[];
  if(data.receipt_name_mappings===undefined)data.receipt_name_mappings=[];
  if(!Array.isArray(data.receipt_name_mappings))
   invalidSnapshot('receipt_name_mappings',source);
  if(!Array.isArray(data.records))
   invalidSnapshot('records',source);
  if(!Array.isArray(data.record_items))
   invalidSnapshot('record_items',source);
  if(!v2){
  const oldCats=['飲食','キッチン','洗面・風呂','洗濯・掃除','その他'];
  const cats=['食品・飲料','キッチン','洗面・風呂','洗濯・掃除','その他','調味料'];
  const expected=data.categories.length===5?oldCats:cats;
  if(![5,6].includes(data.categories.length)||data.categories.some((c,i)=>
    Number(c.category_id)!==i||c.name!==expected[i]))
   throw Error((source==='server'?'SERVER_':'LOCAL_')+'CATEGORY_MISMATCH');
  }
  const seen=new Set(),productIds=new Set();
  for(const p of data.products){
   if(typeof p.product_id!=='string'||!p.product_id||
      p.household_id!==data.household_id||productIds.has(p.product_id)||
      typeof p.name!=='string'||!positiveVersion(p.version))
    invalidSnapshot('products.rows',source);
   productIds.add(p.product_id);
  }
  const recordIds=new Set();
  for(const r of data.records){
   if(typeof r.record_id!=='string'||!r.record_id||
      r.household_id!==data.household_id||recordIds.has(r.record_id)||
      !positiveVersion(r.version))
    invalidSnapshot('records.rows',source);
   r.record_date=canonicalPurchaseDate(r.record_date);
   recordIds.add(r.record_id);
  }
  const detailIds=new Set();
  for(const line of data.record_items){
   if(typeof line.record_item_id!=='string'||!line.record_item_id||
      !recordIds.has(line.record_id)||detailIds.has(line.record_item_id)||
      !positiveVersion(line.version))
    invalidSnapshot('record_items.rows',source);
   detailIds.add(line.record_item_id);
  }
  for(const i of data.household_items){
   if(typeof i.household_item_id!=='string'||!i.household_item_id||
      i.household_id!==data.household_id||seen.has(i.household_item_id)||
      (!v2&&(!Number.isInteger(Number(i.category_id))||Number(i.category_id)<0||Number(i.category_id)>5))||
      typeof i.name!=='string'||!positiveVersion(i.version)||data.owner_enabled===true&&!['','shared','kazumasa','miyuu'].includes(i.owner))
    invalidSnapshot('household_items.rows',source);
   seen.add(i.household_item_id);
  }
  if(v2){
   for(const table of ['household_items','products','retail_chains']){
    if(data[table].some(row=>['category_id','sub_name','normalized_name'].some(k=>Object.prototype.hasOwnProperty.call(row,k))))invalidSnapshot('retired_fields:'+table,source);
   }
  }
  return data;
 }
 // v46 and v94 are served from the same origin and share IndexedDB.
 // Keep all historical values while changing only the field names read by v94.
 // A separate byte-for-byte v46 workspace copy is saved in the same transaction.
 function legacyV46Snapshot(base){
  return !!base&&!Array.isArray(base.household_items)&&
   !Array.isArray(base.retail_chains)&&Array.isArray(base.item_groups)&&
   Array.isArray(base.stores)&&Array.isArray(base.products);
 }
 function upgradeV46Snapshot(base){
  if(!legacyV46Snapshot(base))return validateSnapshot(base);
  const rename=(row,oldName,newName)=>{
   const next={...row};
   if(Object.prototype.hasOwnProperty.call(next,oldName)){
    next[newName]=next[oldName];delete next[oldName];
   }
   return next;
  };
  const items=base.item_groups.map(x=>rename(x,'item_group_id','household_item_id'));
  const products=base.products.map(x=>{
   let next=rename(x,'item_group_id','household_item_id');
   return rename(next,'item_group_order','household_item_order');
  });
  const mappings=(base.product_aliases||[]).map(x=>{
   let next=rename(x,'alias_id','receipt_name_id');
   next=rename(next,'product_id','auto_match_product_id');
   return rename(next,'normalized_alias','normalized_receipt_name');
  });
  const records=(base.records||[]).map(x=>{
   const next={...x};delete next.branch_name;return next;
  });
  const details=(base.record_items||[]).map(x=>{
   let next={...x};
   for(const [oldName,newName] of [
    ['product_id','linked_product_id'],['amount_tax_included','line_total_tax_included'],
    ['alias_id','receipt_name_id'],['confirmed_name','non_ocr_name'],
    ['suggested_product_name','product_name_candidate'],
    ['suggestion_kind','candidate_match_type']
   ])next=rename(next,oldName,newName);
   return next;
  });
  const upgraded={...base,household_items:items,retail_chains:base.stores.map(x=>({...x})),
   receipt_name_mappings:mappings,products,records,record_items:details};
  delete upgraded.item_groups;delete upgraded.stores;delete upgraded.product_aliases;
  return validateSnapshot(upgraded);
 }
 const normalizeWorkspace=(doc,trustedBase=undefined)=>{
  if(!doc||!Array.isArray(doc.queue))return blank();
  if(doc.base&&legacyV46Snapshot(doc.base)&&doc.queue.length)
   throw Error('旧試作版の未送信操作が残っています。操作データを削除せず、移行を停止しました。');
  const base=trustedBase!==undefined?trustedBase:doc.base?upgradeV46Snapshot(doc.base):null;
  return {base,queue:doc.queue,blocked:doc.blocked||null,
   productIdMap:doc.productIdMap&&typeof doc.productIdMap==='object'?doc.productIdMap:{},
   householdItemIdMap:doc.householdItemIdMap&&typeof doc.householdItemIdMap==='object'?doc.householdItemIdMap:{},
   recordIdMap:doc.recordIdMap&&typeof doc.recordIdMap==='object'?doc.recordIdMap:{},
   recordItemIdMap:doc.recordItemIdMap&&typeof doc.recordItemIdMap==='object'?doc.recordItemIdMap:{}};
 };
 function storeAliases(value){
  try{const a=JSON.parse(value||'[]');if(Array.isArray(a))return a;}catch(_){}
  return String(value||'').split(/[,、\n]/).filter(Boolean);
 }
 const storeNameKey=window.KurashiInputValidation.nameKey;
 function project(doc=workspace){
  if(!doc.base)return null;
  const snap={...doc.base,household_items:doc.base.household_items.map(i=>({...i})),
   products:doc.base.products.map(p=>({...p})),
   retail_chains:doc.base.retail_chains.map(s=>({...s})),
   receipt_name_mappings:(doc.base.receipt_name_mappings||[]).map(a=>({...a})),
   records:(doc.base.records||[]).map(r=>({...r,record_date:canonicalPurchaseDate(r.record_date)})),
   record_items:(doc.base.record_items||[]).map(i=>({...i}))};
  // Pending OCR evidence stays in the queue; projected rows reference an alias.
  const receiptAlias=(chainId,raw,itemId)=>{
   const name=String(raw||'').trim();
   if(!name)return '';
   const normalized=storeNameKey(name);
   const existing=snap.receipt_name_mappings.find(a=>a.chain_id===chainId&&a.normalized_receipt_name===normalized);
   if(existing)return existing.receipt_name_id;
   const receiptNameId='local-receipt-alias-'+itemId;
   snap.receipt_name_mappings.push({receipt_name_id:receiptNameId,chain_id:chainId,auto_match_product_id:'',
    normalized_receipt_name:normalized,ocr_name:name,version:1});
   return receiptNameId;
  };
  // Project bundled commands exactly like their former ordered operations.
  const expanded=doc.queue.flatMap(op=>op.kind==='record-create'&&op.newProducts?
   [...(op.newStore?[op.newStore]:[]),...op.newProducts,op]:
   op.kind==='record-product-register'?[op.create,...op.entries.map(e=>({kind:'record-item-link',targetId:e.targetId,productId:op.create.clientId})),...(op.alias?[op.alias]:[])]:[op]);
  for(const op of expanded){
   if(op.kind==='store-create'){
    snap.retail_chains.push({chain_id:op.clientId,household_id:snap.household_id,
     canonical_name:op.name,...(!isV2(snap)?{normalized_name:op.name.normalize('NFKC').toLocaleLowerCase('ja')}:{ }),
     aliases:'',version:1});
    continue;
   }
   if(op.kind==='store-delete'){const store=snap.retail_chains.find(x=>x.chain_id===op.chainId);if(store)store.deleted_at=op.deletedAt;continue;}
   if(op.kind==='store-rename'){
    const store=snap.retail_chains.find(x=>x.chain_id===op.chainId);
    if(store){
     const aliases=storeAliases(store.aliases).filter(x=>storeNameKey(x)!==storeNameKey(op.name));
     if(storeNameKey(store.canonical_name)!==storeNameKey(op.name)&&!aliases.some(x=>storeNameKey(x)===storeNameKey(store.canonical_name)))aliases.push(store.canonical_name);
     store.aliases=JSON.stringify(aliases);store.canonical_name=op.name;if(!isV2(snap))store.normalized_name=storeNameKey(op.name);
    }
    continue;
   }
   if(op.kind==='store-alias'){
    const store=snap.retail_chains.find(x=>x.chain_id===op.chainId);
    if(store){
     let names=[];
     try{
      const parsed=JSON.parse(store.aliases||'[]');
      if(Array.isArray(parsed))names=parsed;
     }catch(_){names=String(store.aliases||'').split(/[,、\n]/).filter(Boolean)}
     if(!names.includes(op.alias))names.push(op.alias);
     store.aliases=JSON.stringify(names);
    }
    continue;
   }
   if(op.kind==='alias-create'){
    snap.receipt_name_mappings.push({receipt_name_id:op.clientId,auto_match_product_id:op.productId||'',
     chain_id:op.chainId,normalized_receipt_name:op.alias.normalize('NFKC')
      .trim().replace(/\s+/g,' ').toLocaleLowerCase('ja'),
     ocr_name:op.alias,version:1});
    continue;
   }
   if(op.kind==='alias-link'){
    const alias=snap.receipt_name_mappings.find(a=>a.receipt_name_id===op.receiptNameId);
    if(alias){alias.auto_match_product_id=op.productId||'';alias.version=Number(alias.version)+1}
    continue;
   }
   if(op.kind==='record-create'){
    snap.records.push({record_id:op.clientId,household_id:snap.household_id,
     record_type:op.recordType,chain_id:op.chainId,record_date:op.date,
     ...(op.pricingStorage?{receipt_pricing:op.pricingStorage.receipt_pricing}:{}),
     version:1,deleted_at:''});
    op.items.forEach((line,i)=>snap.record_items.push({
     record_item_id:op.itemIds[i],record_id:op.clientId,line_order:i+1,
     receipt_name_id:receiptAlias(op.chainId,line.raw_name,op.itemIds[i]),non_ocr_name:line.non_ocr_name||'',
     product_name_candidate:line.product_name_candidate||'',candidate_match_type:line.candidate_match_type||'',package_quantity_candidate:line.package_quantity_candidate??'',package_unit_candidate:line.package_unit_candidate||'',linked_product_id:line.linked_product_id||'',
     quantity:line.quantity,line_total_tax_included:line.line_total_tax_included,
     ...(op.pricingStorage?op.pricingStorage.lineFields[i]:{}),
     version:1,deleted_at:''
    }));
    continue;
   }
   if(op.kind==='record-update'){
    const record=snap.records.find(r=>r.record_id===op.targetId);
    if(!record||record.receipt_pricing&&!op.pricingStorage)continue;
    if(op.pricingStorage)record.receipt_pricing=op.pricingStorage.receipt_pricing;
    record.chain_id=op.chainId;record.record_date=op.date;
    record.version=Number(record.version)+1;
    snap.record_items=snap.record_items.filter(i=>i.record_id!==op.targetId);
    op.items.forEach((line,i)=>snap.record_items.push({
     record_item_id:op.itemIds[i],record_id:op.targetId,line_order:i+1,
     receipt_name_id:receiptAlias(op.chainId,line.raw_name,op.itemIds[i]),non_ocr_name:line.non_ocr_name||'',
     product_name_candidate:line.product_name_candidate||'',candidate_match_type:line.candidate_match_type||'',package_quantity_candidate:line.package_quantity_candidate??'',package_unit_candidate:line.package_unit_candidate||'',linked_product_id:line.linked_product_id||'',
     quantity:line.quantity,line_total_tax_included:line.line_total_tax_included,
     ...(op.pricingStorage?op.pricingStorage.lineFields[i]:{}),
     version:1,deleted_at:''
    }));
    continue;
   }
   if(op.kind==='record-products-bulk'){
    for(const p of op.products)snap.products.push({product_id:p.key,household_id:snap.household_id,household_item_id:'',name:p.name,package_quantity:p.quantity??'',package_unit:p.unit??'',household_item_order:'',version:1,deleted_at:''});
    for(const e of op.entries){const line=snap.record_items.find(x=>x.record_item_id===e.targetId&&!x.deleted_at);
     if(line){line.linked_product_id=e.productRef;line.product_name_candidate='';line.candidate_match_type='';line.package_quantity_candidate='';line.package_unit_candidate='';line.version=Number(line.version)+1;}}
    continue;
   }
   if(op.kind==='record-item-link'){
    const line=snap.record_items.find(x=>x.record_item_id===op.targetId&&!x.deleted_at);
    if(line){line.linked_product_id=op.productId||'';
     if(op.productId){line.product_name_candidate='';line.candidate_match_type='';line.package_quantity_candidate='';line.package_unit_candidate=''}
     line.version=Number(line.version)+1}
    continue;
   }
   if(op.kind==='record-delete'){
    snap.records=snap.records.filter(r=>r.record_id!==op.targetId);
    snap.record_items=snap.record_items.filter(i=>i.record_id!==op.targetId);
    continue;
   }
   // A persisted pre-v0.99.53 cleanup request may still need replay.
   // Never hide a product before a server response.
   if(op.kind==='product-cleanup')continue;
   if(op.kind==='product-reorder'){
    const active=snap.products.filter(p=>p.household_item_id===op.groupId&&!p.deleted_at);
    const byId=new Map(active.map(p=>[p.product_id,p]));
    const ids=op.product_ids.filter(id=>byId.has(id));
    const extras=active.filter(p=>!ids.includes(p.product_id))
     .sort((a,b)=>(Number(a.household_item_order)||0)-(Number(b.household_item_order)||0))
     .map(p=>p.product_id);
    [...ids,...extras].forEach((id,n)=>{byId.get(id).household_item_order=n+1});
    continue;
   }
   if(op.kind==='product-create'){
    const order=op.groupId?Math.max(0,...snap.products.filter(p=>
     p.household_item_id===op.groupId).map(p=>Number(p.household_item_order)||0))+1:'';
    snap.products.push({product_id:op.clientId,household_id:snap.household_id,
     household_item_id:op.groupId||'',name:op.name,
     ...(!isV2(snap)?{normalized_name:op.name.normalize('NFKC').toLocaleLowerCase('ja')}:{ }),
     package_quantity:op.quantity??'',package_unit:op.unit||'',
     household_item_order:order,version:1,deleted_at:''});
    continue;
   }
   if(op.kind==='product-edit'||op.kind==='product-link'){
    const p=snap.products.find(x=>x.product_id===op.targetId);
    if(!p)continue;
    if(op.kind==='product-edit'){
     p.name=op.name;p.package_quantity=op.quantity??'';
     p.package_unit=op.unit||'';
    }else if(p.household_item_id!==op.groupId){
     p.household_item_id=op.groupId||'';
     p.household_item_order=op.groupId?
      Math.max(0,...snap.products.filter(x=>x.product_id!==p.product_id&&
       x.household_item_id===op.groupId).map(x=>Number(x.household_item_order)||0))+1:'';
    }
    continue;
   }
   if(op.kind==='reorder'){
    const list=snap.household_items.filter(i=>
     (isV2(snap)?(op.category_id===undefined||op.category_id===-1):(op.category_id===-1||Number(i.category_id)===op.category_id))&&!i.deleted_at&&!toBoolean(i.is_hidden));
    const byId=new Map(list.map(i=>[i.household_item_id,i]));
    const ids=op.household_item_ids.filter(id=>byId.has(id));
    const extras=list.filter(i=>!ids.includes(i.household_item_id))
     .sort((a,b)=>(Number(a.sort_order)||0)-(Number(b.sort_order)||0))
     .map(i=>i.household_item_id);
    [...ids,...extras].forEach((id,n)=>{byId.get(id).sort_order=n+1});
    continue;
   }
   if(op.kind==='create'){
    snap.household_items.push({household_item_id:op.clientId,
      household_id:snap.household_id,
       name:isV2(snap)?itemName(op.name,op.subName):op.name,...(!isV2(snap)?{category_id:op.category_id,sub_name:op.subName||''}:{}),...(op.owner!==undefined?{owner:op.owner}:{}),in_stock:false,is_hidden:false,
      sort_order:Math.max(0,...snap.household_items
       .map(i=>Number(i.sort_order)||0))+1,version:1,deleted_at:''});
    continue;
   }
   if(op.kind==='stock-bulk'){
    const byId=new Map(snap.household_items.map(i=>[i.household_item_id,i]));
    for(const entry of op.entries){const row=byId.get(entry.targetId);if(row)row.in_stock=entry.stock;}
    continue;
   }
   const target=snap.household_items.find(i=>i.household_item_id===op.targetId);
   if(!target)continue;
   if(op.kind==='toggle')target.in_stock=op.stock;
   else if(op.kind==='set-stock')target.in_stock=op.stock;
   else if(op.kind==='edit'){
    target.name=isV2(snap)?itemName(op.name,op.subName):op.name;if(op.owner!==undefined)target.owner=op.owner;if(!isV2(snap)){target.sub_name=op.subName??target.sub_name??'';target.category_id=op.category_id;}
   }else if(op.kind==='hide')target.is_hidden=op.hidden;
   else if(op.kind==='legacy'){
    const p=op.request?.payload||{};
    if(typeof p.in_stock==='boolean')target.in_stock=p.in_stock;
    if(typeof p.is_hidden==='boolean')target.is_hidden=p.is_hidden;
    if(typeof p.name==='string')target.name=isV2(snap)?itemName(p.name,p.sub_name):p.name;
    if(!isV2(snap)){if(typeof p.sub_name==='string')target.sub_name=p.sub_name;
    if(Number.isInteger(p.category_id))target.category_id=p.category_id;}
   }
  }
  return snap;
 }
 function openDatabase(){
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
   if(!window.indexedDB){reject(Error('INDEXEDDB_UNAVAILABLE'));return}
   const req=window.indexedDB.open(WORKSPACE_DB,1);
   req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))
    req.result.createObjectStore(STORE)};
   req.onerror=()=>reject(req.error||Error('INDEXEDDB_UNAVAILABLE'));
   req.onsuccess=()=>resolve(req.result);
  });
  return dbPromise;
 }
 // Text-only receipt draft: separate key in the EXISTING IndexedDB object store.
 // Structured draft has no image or full transcript. Recovery photos use a separate key.
 async function saveReceiptDraft(draft){
  await boot();
  const db=await openDatabase(),hid=workspace.base?.household_id||'';
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE);
   if(draft){
    const serialized=JSON.stringify(canonicalReceiptDraft(draft));
    if(serialized.length>150000){reject(Error('下書きが大きすぎます'));return;}
    st.put({household_id:hid,draft:JSON.parse(serialized)},RECEIPT_DRAFT_KEY);
   }else{st.delete(RECEIPT_DRAFT_KEY);st.delete(SCAN_PHOTOS_KEY);}
   tx.oncomplete=()=>resolve(true);
   tx.onerror=()=>reject(tx.error||Error('下書きを保存できません'));
   tx.onabort=()=>reject(tx.error||Error('下書きを保存できません'));
  });
 }
 async function loadReceiptDraft(){
  await boot();
  // A new session may read the draft before its first bootstrap completes.
  // Never interpret an unknown household as an empty or foreign draft.
  if(!workspace.base)await load();
  if(!workspace.base)return null;
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(RECEIPT_DRAFT_KEY);
   req.onsuccess=()=>{
    const row=req.result;
    resolve(row&&row.household_id===(workspace.base?.household_id||'')?
     canonicalReceiptDraft(row.draft||null):null);
   };
   req.onerror=()=>reject(req.error||Error('下書きを読み込めません'));
  });
 }
// Separate, device-only recovery data. Never included in a snapshot or queue.
 async function saveReceiptScanPhotos(files){
  await boot();
  const db=await openDatabase(),hid=workspace.base?.household_id||'';
  if(files.length&&!hid)throw Error('写真の一時保存ができません');
  if(files.length>3||files.some(f=>!f.type.startsWith('image/')||f.size>12*1024*1024))throw Error('写真の一時保存ができません');
  const photos=await Promise.all(files.map(async f=>{
   const bytes=typeof f.arrayBuffer==='function'?await f.arrayBuffer():await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsArrayBuffer(f);
   });
   return {name:f.name||'receipt',type:f.type,bytes};
  }));
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE);
   if(photos.length)st.put({household_id:hid,photos},SCAN_PHOTOS_KEY);else st.delete(SCAN_PHOTOS_KEY);
   tx.oncomplete=()=>resolve(true);tx.onerror=tx.onabort=()=>reject(tx.error||Error('写真の一時保存に失敗しました'));
  });
 }
 async function loadReceiptScanPhotos(){
  await boot();
  if(!workspace.base)await load();
  if(!workspace.base)return [];
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(SCAN_PHOTOS_KEY);
   req.onsuccess=()=>{
    const row=req.result;
    if(!row||row.household_id!==workspace.base?.household_id||!Array.isArray(row.photos)){resolve([]);return;}
    try{resolve(row.photos.slice(0,3).filter(p=>p.type?.startsWith('image/')&&p.bytes?.byteLength<=12*1024*1024).map(p=>new File([p.bytes],p.name,{type:p.type})));}
    catch(e){reject(e);}
   };
   req.onerror=()=>reject(req.error||Error('写真の一時保存を読み込めません'));
  });
 }
// Local verified OCR corrections; product aliases are separately synced to Sheets.
 // Images and full OCR transcripts are never stored in this dictionary.
 async function loadOcrCorrections(){
  await boot();
  if(!workspace.base)await load();
  if(!workspace.base)return [];
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).get(OCR_CORRECTIONS_KEY);
   r.onsuccess=()=>{
    const saved=r.result;
    resolve(saved?.household_id===workspace.base?.household_id&&
      Array.isArray(saved.rows)?saved.rows:[]);
   };
   r.onerror=()=>reject(r.error||Error('読み取り補正候補を読み込めません'));
  });
 }
 async function saveOcrCorrections(corrections){
  await boot();if(!workspace.base)await load();
  if(!workspace.base)throw Error('読み取り補正の保存には同期が必要です');
  const household=workspace.base.household_id;
  const norm=storeNameKey;
  const clean=[];
  for(const c of corrections||[]){
   if(!c||typeof c.chainId!=='string'||!c.chainId||
      c.chainId.startsWith('local-')||typeof c.ocrName!=='string'||
      typeof c.correctedName!=='string')continue;
   const ocrName=c.ocrName.trim(),correctedName=c.correctedName.trim();
   if(!ocrName||!correctedName||ocrName.length>120||correctedName.length>120||
      /^[=+@\-]/.test(ocrName)||/^[=+@\-]/.test(correctedName)||
      /[\x00-\x1f\x7f<>]/.test(ocrName+correctedName)||
      norm(ocrName)===norm(correctedName))continue;
   clean.push({chainId:c.chainId,ocrName,correctedName,
    productId:typeof c.productId==='string'?c.productId:'',confirmedAt:Date.now()});
  }
  if(!clean.length)return true;
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE),
    req=st.get(OCR_CORRECTIONS_KEY);
   req.onsuccess=()=>{
    const prior=req.result?.household_id===household&&Array.isArray(req.result?.rows)?
      req.result.rows:[];
    const rows=prior.slice();
    for(const correction of clean){
     const ix=rows.findIndex(x=>x.chainId===correction.chainId&&
      norm(x.ocrName)===norm(correction.ocrName));
     // Last explicit confirmed correction overrides an older candidate.
     if(ix>=0)rows.splice(ix,1);
     rows.push(correction);
    }
    st.put({household_id:household,rows:rows.slice(-400)},OCR_CORRECTIONS_KEY);
   };
   tx.oncomplete=()=>resolve(true);
   tx.onerror=()=>reject(tx.error||Error('読み取り補正候補を保存できません'));
   tx.onabort=()=>reject(tx.error||Error('読み取り補正候補を保存できません'));
  });
 }
 // Managed snapshots: each authoritative entity is a separate key. Queue,
 // temporary IDs, base metadata and the entity changes share one transaction.
 // No second permanent copy of the confirmed snapshot is retained.
 const ENTITY_PREFIX='entity-v2:';
 let cachedEntityRevision=null,cachedEntityBase=null;
 function entityKey(table,id){return ENTITY_PREFIX+table+':'+id}
 function entityRange(){return window.IDBKeyRange.bound(ENTITY_PREFIX,ENTITY_PREFIX+'\uffff')}
 function entityMetadata(base){
  const meta={...base};for(const table of Object.keys(deltaTables))delete meta[table];
  return meta;
 }
 function assembleEntities(meta,entries){
  const base={...meta};
  for(const table of Object.keys(deltaTables))base[table]=[];
  for(const entry of entries){
   if(!entry||!Object.hasOwn(deltaTables,entry.table)||!entry.row)throw Error('LOCAL_ENTITY_INVALID');
   base[entry.table].push(entry.row);
  }
  return validateSnapshot(base);
 }
 function entityDiff(before,after){
  const puts=[],deletes=[];
  for(const [table,key] of Object.entries(deltaTables)){
   const old=before?.[table]||[],next=after[table]||[];
   if(old===next)continue;
   const previous=new Map(old.map(row=>[row[key],row])),seen=new Set();
   for(const row of next){
    const id=row[key];if(typeof id!=='string'||!id||seen.has(id))throw Error('LOCAL_ENTITY_INVALID');
    seen.add(id);
    const prior=previous.get(id);
    if(prior!==row&&(!prior||JSON.stringify(prior)!==JSON.stringify(row)))
     puts.push({key:entityKey(table,id),value:{table,row}});
   }
   for(const id of previous.keys())if(!seen.has(id))deletes.push(entityKey(table,id));
  }
  return {puts,deletes};
 }
 // One atomic IndexedDB transaction per change. No UI update before disk commit.
 async function modify(change,allowLegacyImport=false){
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   let next,done=false,reason=null,nextRevision=null;
   const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
   const read=store.get(KEY);
   const fail=e=>{reason=e;tx.abort()};
   const run=(prior,base,split)=>{
    try{
     if(legacyV46Snapshot(prior?.base)){
      if(prior.queue?.length)throw Error('旧試作版の未送信操作が残っています。データを削除せず、移行を停止しました。');
      store.put(prior,'workspace-v46-backup-before-v94');
     }
     const priorSerialized=split?JSON.stringify(prior):null;
     const priorQueue=(prior?.queue||[]).map(q=>JSON.stringify(q));
     next=change(normalizeWorkspace(prior,split?base:undefined));
     if(!next||!Array.isArray(next.queue))throw Error('QUEUE_STATE_INVALID');
     if(!allowLegacyImport&&!isV2(next.base)&&next.queue.some(q=>!priorQueue.includes(JSON.stringify(q))))
      throw Error('最新のデータ構造で同期してから保存してください。既存の操作は保持しています。');
     if(prior?.base&&!isV2(prior.base)&&isV2(next.base))
      store.put(prior,'workspace-v1-backup-before-v2');
     if(split||syncCursor(next.base)){
      if(!syncCursor(next.base))throw Error('同期方式が変更されています。最新のアプリで同期してください');
      const diff=entityDiff(split?base:null,next.base);
      for(const entry of diff.puts)store.put(entry.value,entry.key);
      for(const key of diff.deletes)store.delete(key);
      const meta=entityMetadata(next.base);
      const changed=!split||diff.puts.length||diff.deletes.length||
       JSON.stringify(meta)!==JSON.stringify(prior.base);
      nextRevision=changed?uid():prior.entity_revision;
      const persisted={...next,base:meta,storage_format:2,entity_revision:nextRevision};
      // An unchanged sync needs neither a row write nor a metadata write.
      if(!split||changed||JSON.stringify(persisted)!==priorSerialized)
       store.put(persisted,KEY);
     }else store.put(next,KEY);
    }catch(e){fail(e)}
   };
   read.onsuccess=()=>{
    const prior=read.result;
    if(prior?.storage_format!==2){run(prior,null,false);return}
    if(typeof prior.entity_revision!=='string'||!prior.entity_revision||!syncCursor(prior.base)){
     fail(Error('LOCAL_ENTITY_INVALID'));return;
    }
    if(cachedEntityBase&&cachedEntityRevision===prior.entity_revision){
     run(prior,cachedEntityBase,true);return;
    }
    try{
     const req=store.getAll(entityRange());
     req.onsuccess=()=>{try{run(prior,assembleEntities(prior.base,req.result),true)}catch(e){fail(e)}};
    }catch(e){fail(e)}
   };
   tx.oncomplete=()=>{
    done=true;cachedEntityRevision=nextRevision;cachedEntityBase=nextRevision?next.base:null;
    workspace=next;notify();resolve(next)
   };
   tx.onabort=()=>{if(!done)reject(reason||tx.error||Error('LOCAL_SAVE_FAILED'))};
   tx.onerror=()=>{};
  });
 }
 async function boot(){
  if(bootPromise)return bootPromise;
  bootPromise=(async()=>{
   await modify(ws=>{
    // Repair the v0.99.79 false hold only for a self-contained, already
    // serialized compound request. Do not modify its ID, payload or queue.
    const first=ws.queue[0];
    if(first?.kind==='record-create'&&first.newProducts&&first.request?.action==='record.create.compound'&&
       ws.blocked?.id===first.id&&ws.blocked.reason==='PRODUCT_REFERENCE'&&first.newProducts.some(p=>p.clientId===ws.blocked.productId))ws.blocked=null;
    if(!ws.base){
     try{
      const cached=householdFlatPreview?null:localStorage.getItem(OLD_SNAPSHOT);
      if(cached)ws.base=upgradeV46Snapshot(JSON.parse(cached));
     }catch(_){}
    }
    // Existing one-operation journal: copy the unchanged ID and payload to
    // IndexedDB BEFORE removing the old copy, so an ambiguous GAS write is safe.
    try{
     const text=householdFlatPreview?null:localStorage.getItem(OLD_OPERATION);
     if(text){
      const old=JSON.parse(text);
      if(old&&old.operationId&&old.action&&old.payload&&
         !ws.queue.some(q=>q.id===old.operationId)){
       const kind=old.action==='item.create'?'create':'legacy';
       const op={
        id:old.operationId,kind,
        targetId:old.payload.household_item_id||null,
        clientId:kind==='create'?'local-'+uid():null,
        name:old.payload.name,category_id:old.payload.category_id,
        request:{action:old.action,payload:old.payload,operationId:old.operationId},
        retries:0,migrated:true
       };
       ws.queue.unshift(op);
      }
     }
    }catch(_){}
    return ws;
   },true);
   // The old key is only cleared after the IndexedDB transaction completed.
   try{
    const old=householdFlatPreview?null:localStorage.getItem(OLD_OPERATION);
    if(old){
     const id=JSON.parse(old).operationId;
     if(workspace.queue.some(q=>q.id===id))localStorage.removeItem(OLD_OPERATION);
    }
   }catch(_){}
   return true;
  })().catch(e=>{error=e.message||'端末保存領域を開けません';notify();throw e});
  return bootPromise;
 }
 async function request(action,payload={},id=null,cursor=null,validationVersion=null){
  const body=JSON.stringify({action,payload,client_schema_version:2,schema_version:2,
      ...(id?{operation_id:id}:{}),...(validationVersion===1?{product_validation_version:1}:{}),...(cursor?{sync_cursor:cursor}:{}),...(action==='bootstrap'?{snapshot_protocol:1,compact_snapshot:true}:{})});
  try{return await postRequest(ENDPOINT,body)}
  catch(e){
   const readOnly=!id&&['bootstrap','sync.delta','sync.snapshot.page','sync.delta.page'].includes(action);
   const networkFailure=!e.code&&/^(Load failed|Failed to fetch|NetworkError(?: when attempting to fetch resource\.)?|通信がタイムアウトしました。同期を再試行してください。)$/i.test(String(e.message||''));
   if(e.code!=='POST_ONLY'&&!(readOnly&&networkFailure))throw e;
   // Retry a transport failure once for reads, or explicit POST_ONLY for
   // immutable writes. Keep the request envelope and operation ID unchanged.
   // A fresh URL bypasses stale redirects; do not retry business errors here.
   const retryUrl=ENDPOINT+(ENDPOINT.includes('?')?'&':'?')+'kurashi_retry='+encodeURIComponent(uid());
   return postRequest(retryUrl,body);
  }
 }
 async function postRequest(endpoint,body){
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),20000);
  try{
   const response=await fetch(endpoint,{
    method:'POST',mode:'cors',redirect:'follow',credentials:'omit',cache:'no-store',
    headers:{'Content-Type':'text/plain;charset=utf-8'},body,signal:abort.signal
   });
   if(!response.ok)throw Error('HTTP_'+response.status);
   const raw=await response.text();
   if(raw.length>1024*1024)throw Error('RESPONSE_TOO_LARGE');
   const parsed=JSON.parse(raw);
   if(!parsed||typeof parsed.ok!=='boolean')throw Error('RESPONSE_INVALID');
   if(!parsed.ok){
    const e=Error(parsed.error?.message||'サーバーで処理できませんでした');
    e.code=parsed.error?.code;throw e;
   }
   return parsed.data;
  }catch(e){
   // DOMException.code=20 is a browser AbortError, not a GAS error code.
   if(abort.signal.aborted)throw Error('通信がタイムアウトしました。同期を再試行してください。');
   if(e?.name==='AbortError'||e?.code===20)throw Error('通信が中断されました。同期を再試行してください。');
   throw e;
  }finally{clearTimeout(timer)}
 }
 // If another device has left a prepared operation, ask the server to
 // complete that exact journal entry, then repeat the original request once.
 // Never discard a queued operation because the recovery endpoint failed.
 async function requestWithRecovery(action,payload={},id=null,cursor=null,validationVersion=null){
  try{return await request(action,payload,id,cursor,validationVersion)}
  catch(e){
   if(e.code!=='RECOVERY_REQUIRED')throw e;
   try{
    const recovered=await request('sync.recover');
    if(recovered?.status!=='ready')throw Error('RECOVERY_RESPONSE_INVALID');
   }catch(cause){
    const failure=Error(cause.message||'保存途中の操作を確認できません');
    failure.code=cause.code==='RECOVERY_CONFLICT'?'RECOVERY_CONFLICT':'RECOVERY_REQUIRED';
    throw failure;
   }
   return request(action,payload,id,cursor,validationVersion);
  }
 }
 const deltaTables={household_items:'household_item_id',products:'product_id',retail_chains:'chain_id',
  receipt_name_mappings:'receipt_name_id',records:'record_id',record_items:'record_item_id'};
 function syncCursor(base){
  return base&&typeof base.generation_id==='string'&&base.generation_id&&
   Number.isSafeInteger(Number(base.sequence_no))&&Number(base.sequence_no)>=0?
   {generation_id:base.generation_id,sequence_no:Number(base.sequence_no)}:null;
 }
 function sameCursor(a,b){
  if(!a||!b)return a===b;
  return a.generation_id===b.generation_id&&Number(a.sequence_no)===Number(b.sequence_no);
 }
 function applyDelta(base,delta){
  const bad=()=>{throw Error('DELTA_RESPONSE_INVALID')};
  const cursor=syncCursor(base);
  if(!cursor||delta?.status!=='delta'||delta.household_id!==base.household_id||
     delta.generation_id!==cursor.generation_id||delta.from_sequence!==cursor.sequence_no||
     !Number.isSafeInteger(delta.sequence_no)||delta.sequence_no<cursor.sequence_no)bad();
  const changes=delta.changes,deleted=delta.deleted,replace=delta.replace_record_items;
  if(!changes||typeof changes!=='object'||Array.isArray(changes)||
     !deleted||typeof deleted!=='object'||Array.isArray(deleted)||
     !Array.isArray(replace)||replace.some(id=>typeof id!=='string'||!id)||
     new Set(replace).size!==replace.length||
     [...Object.keys(changes),...Object.keys(deleted)].some(t=>!Object.hasOwn(deltaTables,t)))bad();
  const parents=new Set(replace),next={...base,sequence_no:delta.sequence_no,...(delta.bulk_enabled===true?{bulk_enabled:true}:{}),...(delta.stock_bulk_enabled===true?{stock_bulk_enabled:true}:{}),...(delta.compound_enabled===true?{compound_enabled:true}:{})};
  for(const [table,key] of Object.entries(deltaTables)){
   const incoming=changes[table]??[],removed=deleted[table]??[];
   if(!Array.isArray(incoming)||!Array.isArray(removed)||
      removed.some(id=>typeof id!=='string'||!id)||new Set(removed).size!==removed.length)bad();
   if(!incoming.length&&!removed.length&&!(table==='record_items'&&parents.size))continue;
   const gone=new Set(removed),map=new Map((base[table]||[]).filter(r=>
     !gone.has(r[key])&&!(table==='record_items'&&parents.has(r.record_id))).map(r=>[r[key],r]));
   const seen=new Set();
   for(const row of incoming){
    if(!row||typeof row[key]!=='string'||!row[key]||seen.has(row[key])||gone.has(row[key])||
       !positiveVersion(row.version)||row.household_id!==undefined&&row.household_id!==base.household_id)bad();
    const old=map.get(row[key]);if(old&&Number(row.version)<Number(old.version))bad();
    seen.add(row[key]);map.set(row[key],{...row});
   }
   next[table]=[...map.values()];
  }
  if(delta.sequence_no===cursor.sequence_no){
   if(parents.size||Object.keys(changes).length||Object.keys(deleted).length)bad();
   return next.bulk_enabled!==base.bulk_enabled||next.stock_bulk_enabled!==base.stock_bulk_enabled||next.compound_enabled!==base.compound_enabled?next:base;
  }
  // validateSnapshot normalizes dates in place; use copied record rows so
  // a rejected response cannot mutate the confirmed cache.
  if(next.records!==base.records)next.records=next.records.map(r=>({...r}));
  return validateSnapshot(next,'server');
 }
 async function pagedDelta(base){
  const cursor=syncCursor(base),bad=()=>{throw Error('DELTA_PAGE_INVALID')};
  for(let attempt=0;attempt<3;attempt++){
   let head=null,windowFrom=cursor.sequence_no,offset=0;
   const merged={},replaced=new Set();
   for(;;){
    const p=await requestWithRecovery('sync.delta.page',{...cursor,head,window_from:windowFrom,offset});
    if(p?.status==='restart_required')break;
    if(p?.status==='reset_required')return null;
    if(p?.status!=='delta_page'||p.household_id!==base.household_id||p.generation_id!==cursor.generation_id||
       p.from_sequence!==cursor.sequence_no||p.window_from!==windowFrom||p.offset!==offset||
       !Number.isSafeInteger(p.sequence_no)||p.sequence_no<windowFrom||
       head!==null&&head!==p.sequence_no||p.window_to!==Math.min(p.sequence_no,windowFrom+100)||
       !Array.isArray(p.entries)||p.next_offset!==offset+p.entries.length||
       typeof p.done!=='boolean'||!p.done&&!p.entries.length)bad();
    head=p.sequence_no;
    for(const e of p.entries){
     if(!Array.isArray(e)||e.length!==3||!Object.hasOwn(deltaTables,e[1]))bad();
     const [kind,table,value]=e;
     if(kind==='replace'){if(table!=='record_items'||typeof value!=='string'||!value)bad();replaced.add(value);continue}
     const id=kind==='upsert'?value?.[deltaTables[table]]:value;
     if(!['upsert','delete'].includes(kind)||typeof id!=='string'||!id)bad();
     const map=merged[table]||(merged[table]=new Map()),prior=map.get(id);
     if(prior&&JSON.stringify(prior)!==JSON.stringify(e))bad();
     map.set(id,e);
    }
    if(!p.done){offset=p.next_offset;continue}
    if(p.window_to===head){
     const changes={},deleted={};
     for(const [table,map] of Object.entries(merged))for(const [kind,,value] of map.values()){
      const dest=kind==='upsert'?changes:deleted;
      (dest[table]||(dest[table]=[])).push(value);
     }
     return applyDelta(base,{status:'delta',household_id:base.household_id,generation_id:cursor.generation_id,
      from_sequence:cursor.sequence_no,sequence_no:head,changes,deleted,replace_record_items:[...replaced]});
    }
    windowFrom=p.window_to;offset=0;
   }
  }
  throw Error('同期中に別の端末で更新されました。再試行してください。');
 }
 function assembleSnapshot(manifest,rows){
  const {bounds,status,...meta}=manifest,base={...meta,...rows};
  for(const table of ['products','records'])base[table]=base[table].filter(r=>!r.deleted_at);
  const products=new Set(base.products.map(r=>r.product_id)),records=new Set(base.records.map(r=>r.record_id)),
    chains=new Set(base.retail_chains.map(r=>r.chain_id));
  base.record_items=base.record_items.filter(r=>!r.deleted_at&&records.has(r.record_id));
  base.receipt_name_mappings=base.receipt_name_mappings.filter(r=>chains.has(r.chain_id)&&
    (!r.auto_match_product_id||products.has(r.auto_match_product_id)));
  return validateSnapshot(base,'server');
 }
 async function fullSnapshot(cleanup=false){
  for(let attempt=0;attempt<3;attempt++){
   const raw=await requestWithRecovery('bootstrap',cleanup?{cleanup_unused_products:true}:{});
   if(householdFlatPreview&&raw?.household_flat_ready!==true)throw Error('試作サーバーの切替が必要です');
   if(raw?.status!=='snapshot_manifest')return validateSnapshot(raw,'server');
   const cursor=syncCursor(raw),rows={},bad=()=>{throw Error('SNAPSHOT_PAGE_INVALID')};
   if(!cursor||!raw.bounds||typeof raw.household_id!=='string')bad();
   let reset=false;
   for(const table of Object.keys(deltaTables)){
    const end=raw.bounds[table];if(!Number.isSafeInteger(end)||end<1)bad();
    rows[table]=[];
    for(let pos=2;pos<=end;){
     const p=await requestWithRecovery('sync.snapshot.page',{...cursor,table,next_row:pos,end_row:end});
     if(p?.status==='reset_required'){reset=true;break}
     if(p?.status!=='snapshot_page'||p.household_id!==raw.household_id||p.generation_id!==cursor.generation_id||
        p.sequence_no!==cursor.sequence_no||p.table!==table||p.end_row!==end||p.offset!==pos||
        !Array.isArray(p.entries)||!p.entries.length||p.next_offset!==pos+p.entries.length||
        p.next_offset>end+1||p.done!==(p.next_offset===end+1))bad();
     rows[table].push(...p.entries);pos=p.next_offset;
    }
    if(reset)break;
   }
   if(reset)continue;
   // Fixed physical bounds followed by catch-up from the manifest cursor.
   const base=assembleSnapshot(raw,rows);
   const delta=await requestWithRecovery('sync.delta',cursor);
   if(delta?.status==='delta')return applyDelta(base,delta);
   if(delta?.status==='range_too_large'){const latest=await pagedDelta(base);if(latest)return latest}
   else if(delta?.status!=='reset_required')bad();
  }
  throw Error('全取得中にデータが変更されました。再試行してください。');
 }
 async function currentSnapshot(base,bundled=null,cleanup=false){
  const cursor=syncCursor(base);
  if(!cursor)return fullSnapshot(cleanup);
  let delta=bundled;
  if(!delta||delta.status==='retry_required')delta=await requestWithRecovery('sync.delta',cleanup?{...cursor,cleanup_unused_products:true}:cursor);
  if(delta?.status==='delta')return applyDelta(base,delta);
  if(delta?.status==='range_too_large'){
   const latest=await pagedDelta(base);if(latest)return latest;
   return fullSnapshot(false);
  }
  if(['reset_required','unsupported'].includes(delta?.status))return fullSnapshot(false);
  throw Error('DELTA_RESPONSE_INVALID');
 }
 function installConfirmed(ws,prior,next){
  if(ws.base&&ws.base.household_id!==next.household_id)throw Error('HOUSEHOLD_CHANGED');
  const now=syncCursor(ws.base),expected=syncCursor(prior),target=syncCursor(next);
  if(now&&target&&now.generation_id===target.generation_id&&now.sequence_no>=target.sequence_no){
   if(next.bulk_enabled===true&&ws.base.bulk_enabled!==true)ws.base={...ws.base,bulk_enabled:true};
   if(next.stock_bulk_enabled===true&&ws.base.stock_bulk_enabled!==true)ws.base={...ws.base,stock_bulk_enabled:true};
   if(next.compound_enabled===true&&ws.base.compound_enabled!==true)ws.base={...ws.base,compound_enabled:true};
   return;
  }
  if(!sameCursor(now,expected))throw Error('QUEUE_CHANGED');
  ws.base=next;
 }
 async function remoteBootstrap(allowCleanup=false){
  // Keep the read-only bootstrap available for recovery and deployment
  // verification. Idle UI synchronization uses the same round trip.
  const cleanup=allowCleanup&&await mayRequestCleanup();
  const prior=workspace.base,data=await currentSnapshot(prior,null,cleanup);
  await modify(ws=>{installConfirmed(ws,prior,data);return ws});
  lastSync=Date.now();error='';retryMs=3000;notify();
  return data;
 }
 async function load(){
  await boot();
  if(workspace.queue.length){
   void flush();return false; // Pending operations overlay the confirmed base.
  }
  if(refreshPromise)return refreshPromise;
  const task=remoteBootstrap(true).then(()=>true).catch(e=>{
   error=(typeof e.code==='string'&&e.code)||e.message||'データを読み込めませんでした';notify();return false;
  });
  refreshPromise=task;
  notify();
  try{return await task}
  finally{if(refreshPromise===task)refreshPromise=null;notify()}
 }
 function productFields(payload){
  const name=typeof payload.name==='string'?payload.name.trim():'',qty=payload.package_quantity,unit=payload.package_unit;
  if(!window.KurashiInputValidation.validName(name)||
     !((qty===null&&unit===null)||window.KurashiProductPackage.valid(qty,unit)))
   throw Error('商品名・内容量・単位を確認してください');
  return {name,quantity:qty,unit};
 }
 function duplicateProductFields(product,fields){
  return !product.deleted_at&&storeNameKey(product.name)===storeNameKey(fields.name)&&
   window.KurashiProductPackage.sameCapacity({quantity:product.package_quantity,unit:product.package_unit},fields);
 }
 function makeProductOperation(action,payload,doc){
  const snap=project(doc),products=snap?.products||[];
  // Resolve temporary household IDs against the same durable transaction
  // that validates the target. A sync acknowledgement may arrive after the
  // caller reads its selected ID but before the IndexedDB write begins.
  const resolveGroupId=value=>{
   if(value===null)return null;
   const id=String(value||'');
   return doc.householdItemIdMap?.[id]||id;
  };
  if(action==='product.create'){
   const fields=productFields(payload),
    groupId=resolveGroupId(payload.household_item_id);
   if(groupId!==null&&!snap.household_items.some(i=>i.household_item_id===groupId&&!i.deleted_at))
    throw Error('登録先の日用品が見つかりません');
   if(products.some(p=>duplicateProductFields(p,fields)))
    throw Error('同じ商品・内容量が既にあります');
   return {id:operationId(),kind:'product-create',clientId:'local-'+uid(),
    groupId,...fields,validationVersion:1,retries:0};
  }
  if(action!=='product.update')throw Error('UNSUPPORTED');
  const targetId=String(payload.product_id||''),
   product=products.find(p=>p.product_id===targetId);
  if(!product)throw Error('商品が見つかりません');
  if(Object.prototype.hasOwnProperty.call(payload,'household_item_id')){
   const groupId=resolveGroupId(payload.household_item_id);
   if(groupId!==null&&!snap.household_items.some(i=>i.household_item_id===groupId&&!i.deleted_at))
    throw Error('登録先の日用品が見つかりません');
   return {id:operationId(),kind:'product-link',targetId,groupId,retries:0};
  }
  const fields=productFields(payload);
  if(products.some(p=>p.product_id!==targetId&&
    duplicateProductFields(p,fields)))
   throw Error('同じ商品・内容量が既にあります');
  return {id:operationId(),kind:'product-edit',targetId,...fields,validationVersion:1,retries:0};
 }
 function makeOperation(action,payload,doc){
  if(action==='store.delete'){
   const chainId=String(payload.chain_id||''),store=project(doc)?.retail_chains.find(c=>c.chain_id===chainId);
   if(!store)throw Error('店舗が見つかりません');if(store.deleted_at)return null;
   return {id:operationId(),kind:'store-delete',chainId,deletedAt:new Date().toISOString(),retries:0};
  }
  if(action==='store.rename'){
   const name=String(payload.name||'').trim(),chainId=String(payload.chain_id||'');
   if(!window.KurashiInputValidation.validName(name))throw Error('店舗名を確認してください');
   const chains=project(doc)?.retail_chains||[],store=chains.find(c=>c.chain_id===chainId);
   if(!store||store.deleted_at)throw Error('店舗が見つかりません');
   if(store.canonical_name!==payload.previous_name)throw Error('店舗名が変更されています');
   if(store.canonical_name===name)return null;
   if(chains.some(c=>!c.deleted_at&&c.chain_id!==chainId&&[c.canonical_name,...storeAliases(c.aliases)].some(x=>storeNameKey(x)===storeNameKey(name))))throw Error('別の店舗が同じ名称を使っています');
   return {id:operationId(),kind:'store-rename',chainId,name,previousName:store.canonical_name,retries:0};
  }
  if(action==='item.create'){
    const name=String(payload.name||'').trim(),owner=payload.owner??'shared';
    if(!['shared','kazumasa','miyuu'].includes(owner)||payload.owner!==undefined&&doc.base?.owner_enabled!==true)throw Error('所有者を確認してください');
    if(!window.KurashiInputValidation.validName(name))throw Error('日用品名を確認してください');
    if(project(doc)?.household_items.some(i=>!i.deleted_at&&(i.owner||'shared')===owner&&storeNameKey(i.name)===storeNameKey(name)))throw Error('同じ日用品が登録済みです');
    return {id:operationId(),kind:'create',clientId:'local-'+uid(),name,...(payload.owner!==undefined?{owner}:{}),retries:0};
   }
  if(action!=='item.update')throw Error('UNSUPPORTED');
  const targetId=String(payload.household_item_id||'');
  const target=project(doc)?.household_items.find(i=>i.household_item_id===targetId&&!i.deleted_at);
  if(!target)throw Error('日用品が見つかりません');
  if(Object.prototype.hasOwnProperty.call(payload,'in_stock')){
   // Callers use toggleStock() to preserve each tap as one semantic operation.
   return {id:operationId(),kind:'set-stock',targetId,stock:!!payload.in_stock,retries:0};
  }
  if(Object.prototype.hasOwnProperty.call(payload,'is_hidden'))
   return {id:operationId(),kind:'hide',targetId,hidden:!!payload.is_hidden,retries:0};
  if(typeof payload.name==='string'){
    const name=payload.name.trim(),owner=payload.owner??(target.owner||'shared');
    if(!['shared','kazumasa','miyuu'].includes(owner)||payload.owner!==undefined&&doc.base?.owner_enabled!==true)throw Error('所有者を確認してください');
    if(!window.KurashiInputValidation.validName(name))throw Error('日用品名を確認してください');
    if(project(doc)?.household_items.some(i=>!i.deleted_at&&i.household_item_id!==targetId&&(i.owner||'shared')===owner&&storeNameKey(i.name)===storeNameKey(name)))throw Error('同じ日用品が登録済みです');
    return {id:operationId(),kind:'edit',targetId,name,...(payload.owner!==undefined?{owner}:{}),retries:0};
   }
  throw Error('UNSUPPORTED');
 }
 async function enqueue(build){
  await boot();
  if(!isV2(workspace.base)&&!workspace.queue.length)await load();
  let operation=null;
  const ws=await modify(doc=>{
   if(!doc.base)throw Error('最初の同期が必要です。通信を確認してください');
   const op=build(doc);
   if(!op)return doc; // Idempotent no-op: never persist a null queue entry.
   operation=op;
   doc.queue.push(op);
   return doc;
  });
  if(!operation)return null;
  const current=operation;
  const snap=project(),visible=current.kind.startsWith('product-')
   ?snap?.products.find(p=>p.product_id===(current.clientId||current.targetId))
   :snap?.household_items.find(i=>i.household_item_id===(current.clientId||current.targetId));
  void flush();
  return visible||null;
 }
 async function save(action,payload){
  return enqueue(doc=>action.startsWith('product.')?
   makeProductOperation(action,payload,doc):makeOperation(action,payload,doc));
 }
 // A new chain and its record share one atomic IndexedDB transaction.
 function prepareManualRecordProducts(input,doc){
  if(!input.manual_products)return input;
  if(Object.prototype.hasOwnProperty.call(input,'receipt_pricing')||(input.items||[]).some(line=>line&&('line_pricing'in line||'line_total_before_discount_tax_included'in line)))throw Error('価格情報付きの手入力は未対応です');
  if(input.record_type!=='receipt'||!Array.isArray(input.items)||!input.items.length||input.items.length>100)
   throw Error('明細を確認してください');
  const key=storeNameKey;
  const lines=input.items.map(line=>{
   let id=confirmedProductId(line.linked_product_id??null);
   if(!id){
    const name=String(line.product_name||'').trim();
    if(!window.KurashiInputValidation.validName(name))
     throw Error('商品名を確認してください');
    const exact=project(doc).products.filter(p=>!p.deleted_at&&key(p.name)===key(name));
    if(exact.length>1)throw Error('同じ名前の商品があります。候補から選択してください。');
    if(exact.length===1)id=exact[0].product_id;
    else{
     const capacity=window.KurashiProductPackage?.infer(name);
     const op=makeProductOperation('product.create',{name,household_item_id:null,
      package_quantity:capacity?.quantity??null,package_unit:capacity?.unit??null},doc);
     doc.queue.push(op);id=op.clientId;
    }
   }
   return {raw_name:'',linked_product_id:id,quantity:line.quantity,line_total_tax_included:line.line_total_tax_included};
  });
  return {...input,items:lines};
 }
 function makeRecordDraft(input,doc,chainId,retainedChainId=null){
  const snap=project(doc),kind=input.record_type,date=input.record_date;
  if(!['receipt','price_tag'].includes(kind)||!window.KurashiInputValidation.validDate(date))
   throw Error('記録の種類と日付を確認してください');
  if(!snap.retail_chains.some(x=>x.chain_id===chainId&&(!x.deleted_at||chainId===retainedChainId)))
   throw Error('チェーンを確認してください');
  const raw=input.items;
  if(!Array.isArray(raw)||!raw.length||raw.length>100)
   throw Error('明細を確認してください');
  const supplied=Object.prototype.hasOwnProperty.call(input,'receipt_pricing');
  const hasLines=raw.some(line=>line&&('line_pricing'in line||'line_total_before_discount_tax_included'in line));
  let pricing=null;
  if(supplied){
   if(kind!=='receipt'||doc.base?.receipt_pricing_enabled!==true)throw Error('価格情報に対応する同期が必要です');
   pricing=globalThis.KurashiReceiptPricing.storage(input.receipt_pricing,raw);
   if(pricing.status!=='calculated')throw Error('レシート価格情報が一致しません: '+pricing.reason);
  }else if(hasLines)throw Error('レシート価格情報を確認してください');
  const lines=raw.map((line,n)=>{
   const productId=confirmedProductId(line.linked_product_id??null);
   const rawName=String(line.raw_name||'').trim();
   const confirmed=line.non_ocr_name===undefined?'':String(line.non_ocr_name||'').trim();
   const suggested=String(line.product_name_candidate||'').trim();
   const suggestionKind=String(line.candidate_match_type||'');
   const packageQuantity=line.package_quantity_candidate??null,packageUnit=line.package_unit_candidate??null;
   if((packageQuantity===null)!==(packageUnit===null)||packageQuantity!==null&&
      (!suggested||!window.KurashiProductPackage?.valid(packageQuantity,packageUnit)))
    throw Error('内容量候補を確認してください');
   if(!window.KurashiInputValidation.validText(suggested,{max:120,allowEmpty:true})||
      (suggested&&!['','existing','new'].includes(suggestionKind))||
      (!suggested&&suggestionKind))throw Error('商品名候補を確認してください');
   if(line.non_ocr_name!==undefined&&(!confirmed||rawName))throw Error('写真確認名と読み取り名を同時に保存できません');
   if(!window.KurashiInputValidation.validText(confirmed,{max:120,allowEmpty:true}))throw Error('写真で確認した明細名を確認してください');
   if(!window.KurashiInputValidation.validText(rawName,{max:120,allowEmpty:true}))
    throw Error('明細の商品名を確認してください');
   if(productId!==null&&!snap.products.some(p=>p.product_id===productId&&!p.deleted_at))
    throw Error('商品が見つかりません');
   if(!Number.isSafeInteger(line.quantity)||line.quantity<=0||
      !Number.isSafeInteger(line.line_total_tax_included)||line.line_total_tax_included<0)
    throw Error('数量・税込金額を確認してください');
   return {raw_name:rawName,...(confirmed?{non_ocr_name:confirmed}:{}),linked_product_id:productId,
    quantity:line.quantity,line_total_tax_included:line.line_total_tax_included,
    ...(pricing?{line_pricing:pricing.wireLines[n],line_total_before_discount_tax_included:pricing.lineFields[n].line_total_before_discount_tax_included}:{}),
    ...(suggested?{product_name_candidate:suggested,candidate_match_type:suggestionKind}:{}),
    ...(packageQuantity!==null?{package_quantity_candidate:packageQuantity,package_unit_candidate:packageUnit}:{})};
  });
  return {id:operationId(),kind:'record-create',clientId:'local-'+uid(),
   chainId,recordType:kind,date,items:lines,
   ...(pricing?{receiptPricing:pricing.wireReceipt,pricingStorage:{receipt_pricing:pricing.receipt_pricing,lineFields:pricing.lineFields}}:{}),
   itemIds:lines.map(()=> 'local-'+uid()),retries:0};
 }
 async function learnStoreAlias({chain_id,raw_alias}){
  await boot();if(!workspace.base)await load();
  const alias=String(raw_alias||'').trim(),chainId=String(chain_id||'');
  if(!window.KurashiInputValidation.validName(alias)||!chainId)return false;
  const normalize=storeNameKey;
  let changed=false;
  await modify(doc=>{
   const snap=project(doc),store=snap?.retail_chains.find(x=>x.chain_id===chainId);
   if(!store)throw Error('登録先のチェーンが見つかりません');
   if(store.deleted_at)return doc;
   if(normalize(store.canonical_name)===normalize(alias))return doc;
   const getAliases=storeAliases;
   const current=getAliases(store.aliases);
   if(current.some(x=>normalize(x)===normalize(alias)))return doc;
   if(snap.retail_chains.some(x=>!x.deleted_at&&x.chain_id!==chainId&&(
      normalize(x.canonical_name)===normalize(alias)||
      getAliases(x.aliases).some(v=>normalize(v)===normalize(alias)))))
    throw Error('別のチェーンが同じ店舗名を使っています');
   doc.queue.push({id:operationId(),kind:'store-alias',
    chainId,alias,retries:0});
   changed=true;return doc;
  });
  if(changed)void flush();
  return changed;
 }
 async function learnAliases({chain_id,items}){
  await boot();if(!workspace.base)await load();
  await modify(doc=>{
   const snap=project(doc);
   if(!snap?.retail_chains.some(c=>c.chain_id===chain_id))
    throw Error('別名のチェーンがありません');
   const normal=storeNameKey;
   const queued=new Set();
   for(const line of items||[]){
    if(!line.raw_name)continue;
    const productId=confirmedProductId(
     line.auto_match_product_id??line.linked_product_id??null);
    if(productId&&!snap.products.some(x=>x.product_id===productId&&!x.deleted_at))continue;
    const alias=String(line.raw_name).trim();
    if(!window.KurashiInputValidation.validText(alias,{max:120}))continue;
    const key=chain_id+'|'+normal(alias);
    if(queued.has(key))continue;
    queued.add(key);
    const existing=snap.receipt_name_mappings.find(a=>a.chain_id===chain_id&&
      a.normalized_receipt_name===normal(alias));
    if(existing){
     if(!productId||String(existing.auto_match_product_id||'')===productId)continue;
     if(!String(existing.receipt_name_id).startsWith('local-'))
      doc.queue.push({id:operationId(),kind:'alias-link',receiptNameId:existing.receipt_name_id,
       productId,version:Number(existing.version),retries:0});
     continue;
    }
    doc.queue.push({id:operationId(),kind:'alias-create',clientId:'local-'+uid(),
     chainId:chain_id,productId,alias,retries:0});
   }
   return doc;
  });
  void flush();
 }
 async function linkAlias(receiptNameId,productId){
  await boot();if(!workspace.base)await load();
  let changed=false;
  await modify(doc=>{
   const snap=project(doc),alias=snap?.receipt_name_mappings.find(x=>x.receipt_name_id===receiptNameId);
   if(!alias)throw Error('読み取り名が見つかりません');
   productId=confirmedProductId(productId);
   if(productId&&!snap.products.some(x=>x.product_id===productId))
    throw Error('登録商品が見つかりません');
   if(String(alias.auto_match_product_id||'')===String(productId||''))return doc;
   if(String(receiptNameId).startsWith('local-'))throw Error('読み取り名の同期後に変更してください');
   doc.queue.push({id:operationId(),kind:'alias-link',receiptNameId,
     productId:productId||null,version:Number(alias.version),retries:0});
   changed=true;
   return doc; // modify() requires a complete durable workspace, never a boolean.
  });
  if(changed)void flush();
  return changed;
 }
 async function updateRecord(input){
  return enqueue(doc=>{
   const snap=project(doc);
   const record=snap?.records.find(r=>r.record_id===input.record_id);
   if(!record||record.deleted_at)throw Error('レシートが見つかりません');
   if(String(record.record_id).startsWith('local-'))
    throw Error('保存処理が完了してから編集してください');
   if(!doc.base.records.some(r=>r.record_id===record.record_id))
    throw Error('同期中の記録はまだ編集できません');
   if(record.receipt_pricing&&!Object.prototype.hasOwnProperty.call(input,'receipt_pricing'))
    throw Error('価格情報のあるレシートは新版で編集してください');
   if(input.chain_id==='__new__')
    throw Error('編集時は既存チェーンを選択してください');
   const prepared=prepareManualRecordProducts({...input,record_type:record.record_type},doc);
   const create=makeRecordDraft(prepared,doc,input.chain_id,record.chain_id);
   return {...create,kind:'record-update',targetId:record.record_id};
  });
 }
 async function linkRecordItem(recordItemId,productId){
  // One local transaction queues changes for all occurrences of the same
  // printed OCR name on THIS receipt. Historical receipts are immutable.
  await boot();if(!workspace.base)await load();
  let touched=0;
  await modify(doc=>{
   const snap=project(doc),mapped=doc.recordItemIdMap?.[recordItemId]||recordItemId;
   const line=snap?.record_items.find(x=>x.record_item_id===mapped&&!x.deleted_at);
   const receipt=snap?.records.find(r=>r.record_id===line?.record_id&&!r.deleted_at);
   if(!line||!receipt)throw Error('購入明細が見つかりません');
   const chosen=confirmedProductId(productId||null);
   if(chosen&&!snap.products.some(p=>p.product_id===chosen&&!p.deleted_at))
    throw Error('登録商品が見つかりません');
   const nameId=line.receipt_name_id&&!line.non_ocr_name?line.receipt_name_id:null;
   const siblings=snap.record_items.filter(x=>!x.deleted_at&&x.record_id===line.record_id&&
    (x.record_item_id===mapped||nameId&&x.receipt_name_id===nameId&&!x.non_ocr_name));
   for(const item of siblings){
    if(String(item.linked_product_id||'')===String(chosen||''))continue;
    doc.queue.push({id:operationId(),kind:'record-item-link',
     targetId:item.record_item_id,productId:chosen,retries:0});
    touched++;
   }
   if(nameId){
    const alias=snap.receipt_name_mappings.find(a=>a.receipt_name_id===nameId&&
     a.chain_id===receipt.chain_id);
    if(alias&&String(alias.auto_match_product_id||'')!==String(chosen||'')&&
       !String(alias.receipt_name_id).startsWith('local-')){
     doc.queue.push({id:operationId(),kind:'alias-link',receiptNameId:alias.receipt_name_id,
      productId:chosen,version:Number(alias.version),retries:0});
     touched++;
    }
   }
   return doc;
  });
  if(touched)void flush();
  return touched>0;
 }
 // Never use an AI name as evidence for linking without a user's explicit
 // confirmation. This pure preflight is reused by the confirmation UI and queue.
 const receiptProductKey=storeNameKey;
 const validReceiptProductName=name=>window.KurashiInputValidation.validName(name);
 const receiptLooseKey=name=>receiptProductKey(name).replace(/[\s\p{P}\p{S}]/gu,'');
 function planBulkReceipt(doc,receiptId){
  const snap=project(doc);
  const id=doc.recordIdMap?.[receiptId]||receiptId;
  const receipt=snap?.records.find(r=>r.record_id===id&&!r.deleted_at&&r.record_type==='receipt');
  if(!receipt)return [];
  const products=snap.products.filter(p=>!p.deleted_at),candidates=[];
  const created=new Set();
  for(const line of snap.record_items.filter(x=>x.record_id===id&&!x.deleted_at)
     .sort((a,b)=>Number(a.line_order)-Number(b.line_order))){
   if(line.linked_product_id||!['existing','new'].includes(line.candidate_match_type))continue;
   const name=String(line.product_name_candidate||'').trim(),key=receiptProductKey(name);
   if(!validReceiptProductName(name))continue;
   const exact=products.filter(p=>receiptProductKey(p.name)===key);
   if(exact.length>1||line.candidate_match_type==='existing'&&exact.length!==1)continue;
   // Similar but non-identical punctuation must be manually resolved, not created.
   if(!exact.length&&products.some(p=>receiptLooseKey(p.name)===receiptLooseKey(name)))continue;
   const model=window.KurashiProductPackage;
   const assessed=model?.assess(name,{packageQuantity:line.package_quantity_candidate,packageUnit:line.package_unit_candidate})||{capacity:null,conflict:false};
   if(assessed.conflict)continue;
   const capacity=assessed.capacity;
   const existingCapacity=exact.length&&model?.valid(Number(exact[0].package_quantity),exact[0].package_unit)?
    {quantity:Number(exact[0].package_quantity),unit:exact[0].package_unit}:null;
   if(existingCapacity&&capacity&&!model.equivalent(existingCapacity,capacity))continue;
   const kind=exact.length?'existing':created.has(key)?'reuse':'new';
   if(!exact.length)created.add(key);
   candidates.push({record_item_id:line.record_item_id,raw_name:line.non_ocr_name||
    snap.receipt_name_mappings.find(a=>a.receipt_name_id===line.receipt_name_id)?.ocr_name||'',
    proposed_name:name,candidate_match_type:line.candidate_match_type,action:kind,
    product_id:exact[0]?.product_id||null,package_quantity:exact.length?existingCapacity?.quantity??null:capacity?.quantity??null,package_unit:exact.length?existingCapacity?.unit??null:capacity?.unit??null});
  }
  // Never reuse a same-name new master across different or unknown capacities.
  const conflicts=new Set(),byName=new Map();
  for(const row of candidates.filter(x=>!x.product_id)){
   const key=receiptProductKey(row.proposed_name);
   if(byName.has(key)){
    const prior=byName.get(key),first={quantity:prior.package_quantity,unit:prior.package_unit},next={quantity:row.package_quantity,unit:row.package_unit};
    if((first.quantity===null)!==(next.quantity===null)||first.quantity!==null&&
       !window.KurashiProductPackage?.equivalent(first,next))conflicts.add(key);
   }else byName.set(key,row);
  }
  return candidates.filter(row=>row.product_id||!conflicts.has(receiptProductKey(row.proposed_name)));
 }
 function previewBulkReceiptProducts(receiptId){
  return planBulkReceipt(workspace,receiptId);
 }
 // A single user tap durably enqueues BOTH master creation and line linking.
 // Never leave an orphan master if the app closes between separate transactions.
 async function registerReceiptItemProduct(recordItemId,name,packageValue={quantity:null,unit:null},householdItemId=null){
  await boot();
  if(!workspace.base)await load();
  let createdId=null;
  await modify(doc=>{
   const bundle=doc.queue.length===0&&doc.base?.compound_enabled===true&&!!syncCursor(doc.base);
   const snap=project(doc);
   const mappedId=doc.recordItemIdMap?.[recordItemId]||recordItemId;
   const line=snap?.record_items.find(x=>x.record_item_id===mappedId&&!x.deleted_at);
   if(!line||!snap.records.some(r=>r.record_id===line.record_id&&
      !r.deleted_at))
    throw Error('保存済みの明細が見つかりません');
   if(!validReceiptProductName(name))throw Error('商品名を確認してください');
   const key=receiptProductKey(name);
   const existing=snap.products.filter(p=>!p.deleted_at);
   if(existing.some(p=>(receiptProductKey(p.name)===key||
      receiptLooseKey(p.name)===receiptLooseKey(name))&&window.KurashiProductPackage.sameCapacity({quantity:p.package_quantity,unit:p.package_unit},packageValue)))
    throw Error('同じ名前または類似した商品があります。登録済みの商品から選択してください');
   const amount=packageValue?.quantity??null,unit=packageValue?.unit??null;
   const create=makeProductOperation('product.create',{
    household_item_id:householdItemId?doc.householdItemIdMap?.[householdItemId]||householdItemId:null,name,package_quantity:amount,package_unit:unit
   },doc);
   const start=doc.queue.length;
   doc.queue.push(create);
   const sameOcrId=line.receipt_name_id&&!line.non_ocr_name?line.receipt_name_id:null;
   const siblings=snap.record_items.filter(x=>!x.deleted_at&&x.record_id===line.record_id&&
    (x.record_item_id===mappedId||sameOcrId&&x.receipt_name_id===sameOcrId&&!x.non_ocr_name));
   for(const target of siblings)doc.queue.push({id:operationId(),kind:'record-item-link',
    targetId:target.record_item_id,productId:create.clientId,retries:0});
   // Queue OCR-name learning with product creation instead of racing sync.
   const receipt=snap.records.find(r=>r.record_id===line.record_id);
   const mapping=sameOcrId&&snap.receipt_name_mappings.find(a=>
    a.receipt_name_id===sameOcrId&&a.chain_id===receipt?.chain_id);
   const alias=mapping&&!mapping.auto_match_product_id&&!String(mapping.receipt_name_id).startsWith('local-')?
    {id:operationId(),kind:'alias-link',receiptNameId:mapping.receipt_name_id,productId:create.clientId,version:Number(mapping.version),retries:0}:null;
   if(alias)doc.queue.push(alias);
   if(bundle&&siblings.length<=100&&(!create.groupId||doc.base.household_items.some(i=>i.household_item_id===create.groupId&&!i.deleted_at))){
    doc.queue.splice(start,doc.queue.length-start,{id:operationId(),kind:'record-product-register',recordId:line.record_id,sourceItemId:mappedId,create,entries:siblings.map(x=>({targetId:x.record_item_id,version:Number(x.version)})),alias,retries:0});
   }
   createdId=create.clientId;
   return doc;
  });
  void flush();
  return {product_id:createdId};
 }
 async function bulkRegisterReceiptProducts(receiptId,expectedItemIds){
  await boot();
  if(!workspace.base)await load();
  let selected=[];
  await modify(doc=>{
   const plan=planBulkReceipt(doc,receiptId);
   const expected=Array.isArray(expectedItemIds)?expectedItemIds:[];
   if(!plan.length||plan.length!==expected.length||
      plan.some((line,i)=>line.record_item_id!==expected[i]))
    throw Error('候補が変更されました。内容を確認し直してください');
   const names=new Map();
   // Only a confirmed receipt and confirmed external product IDs are eligible.
   // Existing pending local-ID dependencies retain the compatible serial path.
   const recordId=doc.recordIdMap?.[receiptId]||receiptId;
   const eligible=doc.base.bulk_enabled===true&&syncCursor(doc.base)&&plan.length<=100&&
    doc.base.records.some(r=>r.record_id===recordId&&!r.deleted_at)&&
    plan.every(row=>doc.base.record_items.some(i=>i.record_item_id===row.record_item_id&&!i.deleted_at)&&
     (!row.product_id||doc.base.products.some(p=>p.product_id===row.product_id&&!p.deleted_at)));
   if(eligible){
    const snap=project(doc),products=[],entries=[];
    for(const row of plan){
     let productRef=row.product_id;
     if(!productRef){
      const key=receiptProductKey(row.proposed_name);
      if(!names.has(key)){
       const fields=productFields({name:row.proposed_name,package_quantity:row.package_quantity,package_unit:row.package_unit});
       const ref='local-'+uid();names.set(key,ref);products.push({key:ref,...fields});
      }
      productRef=names.get(key);
     }
     const line=snap.record_items.find(i=>i.record_item_id===row.record_item_id);
     entries.push({targetId:line.record_item_id,productRef,version:Number(line.version),name:String(line.product_name_candidate||''),kind:line.candidate_match_type,qty:String(line.package_quantity_candidate??''),unit:String(line.package_unit_candidate??'')});
    }
    doc.queue.push({id:operationId(),kind:'record-products-bulk',recordId,products,entries,retries:0});
    selected=plan;return doc;
   }
   for(const row of plan){
    let productId=row.product_id;
    if(!productId){
     const key=receiptProductKey(row.proposed_name);
     if(!names.has(key)){
      const capacity={quantity:row.package_quantity,unit:row.package_unit};
      const create=makeProductOperation('product.create',{
       name:row.proposed_name,household_item_id:null,
       package_quantity:capacity?.quantity??null,package_unit:capacity?.unit??null
      },doc);
      doc.queue.push(create);
      names.set(key,create.clientId);
     }
     productId=names.get(key);
    }
    doc.queue.push({id:operationId(),kind:'record-item-link',
     targetId:row.record_item_id,productId,retries:0});
   }
   selected=plan;
   return doc;
  });
  void flush();
  return selected;
 }
 async function deleteRecord(recordId){
  return enqueue(doc=>{
   const record=project(doc)?.records.find(r=>r.record_id===recordId);
   if(!record||record.deleted_at)throw Error('レシートが見つかりません');
   if(record.record_id.startsWith('local-')||
      !doc.base?.records.some(r=>r.record_id===recordId))
    throw Error('保存処理が完了してから削除してください');
   return {id:operationId(),kind:'record-delete',targetId:recordId,retries:0};
  });
 }
 async function saveRecord(input){
  await boot();
  if(!workspace.base)await load();
  let recordId;
  await modify(doc=>{
   if(!doc.base)throw Error('最初の同期が必要です');
   const bundle=doc.queue.length===0&&doc.base.compound_enabled===true&&!!syncCursor(doc.base);
   const start=doc.queue.length;
   const chainName=String(input.chain_name||'').trim();
   const adding=input.chain_id==='__new__';
   let chainId=input.chain_id;
   if(adding){
    if(!window.KurashiInputValidation.validName(chainName))
     throw Error('新しいチェーン名を確認してください');
    if(project(doc).retail_chains.some(x=>!x.deleted_at&&[x.canonical_name,...storeAliases(x.aliases)].some(name=>storeNameKey(name)===storeNameKey(chainName))))
     throw Error('登録済みチェーンがあります。選択して使用してください');
    const storeOp={id:operationId(),kind:'store-create',clientId:'local-'+uid(),
     name:chainName,retries:0};
    chainId=storeOp.clientId;
    doc.queue.push(storeOp);
   }
   const prepared=prepareManualRecordProducts(input,doc);
   const op=makeRecordDraft(prepared,doc,chainId);
   recordId=op.clientId;
   if(bundle&&doc.queue.length>start){
    const created=doc.queue.slice(start);
    op.newStore=created.find(q=>q.kind==='store-create')||null;
    op.newProducts=created.filter(q=>q.kind==='product-create');
    doc.queue.splice(start,created.length);
   }
   doc.queue.push(op);
   return doc;
  });
  void flush();
  return project().records.find(r=>r.record_id===recordId)||null;
 }
 async function reorderItems(orderedIds){
  return enqueue(doc=>{
   const ids=Array.isArray(orderedIds)?[...orderedIds]:[];
   const active=project(doc)?.household_items.filter(i=>!i.deleted_at&&!toBoolean(i.is_hidden))||[];
   const available=new Set(active.map(i=>i.household_item_id));
   if(ids.length<2||ids.length!==active.length||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!available.has(id)))
    throw Error('並び順を確認できません。画面を更新してください');
   return {id:operationId(),kind:'reorder',household_item_ids:ids,retries:0};
  });
 }
 async function reorderProducts(itemId,orderedIds){
  return enqueue(doc=>{
   const groupId=String(itemId||''),
    ids=Array.isArray(orderedIds)?[...orderedIds]:[];
   const snap=project(doc);
   const group=snap?.household_items.find(x=>x.household_item_id===groupId&&!x.deleted_at);
   const active=snap?.products.filter(p=>p.household_item_id===groupId&&!p.deleted_at)||[];
   const available=new Set(active.map(p=>p.product_id));
   if(!group||active.length<2||ids.length!==active.length||
      new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!available.has(id)))
    throw Error('商品の並び順を確認できません。画面を更新してください');
   return {id:operationId(),kind:'product-reorder',
    groupId,product_ids:ids,retries:0};
  });
 }
 async function setItemsInStock(itemIds){
  await boot();if(!workspace.base)await load();
  if(!Array.isArray(itemIds))throw Error('在庫更新対象を確認してください');
  await modify(doc=>{
   const ids=new Set(itemIds.map(id=>doc.householdItemIdMap?.[id]||id));
   for(const item of project(doc).household_items){
    if(ids.has(item.household_item_id)&&!item.deleted_at&&!toBoolean(item.is_hidden)&&!toBoolean(item.in_stock))
     doc.queue.push({id:operationId(),kind:'set-stock',targetId:item.household_item_id,stock:true,retries:0});
   }
   return doc;
  });
  void flush();
 }
 async function toggleStock(itemId){
  await boot();if(!workspace.base)await load();
  await modify(doc=>{
   const item=project(doc)?.household_items.find(i=>i.household_item_id===itemId&&!i.deleted_at);
   if(!item)throw Error('日用品が見つかりません');
   const stock=!toBoolean(item.in_stock);
   // Do not mutate an operation that may already have been sent to GAS:
   // its persisted ID and request are required for recovery/idempotency.
   let candidate=-1;
   for(let i=doc.queue.length-1;i>=0;i--){
    const previous=doc.queue[i];
    if(previous.kind==='stock-bulk'&&previous.entries.some(e=>e.targetId===itemId))break;
    if(previous.targetId!==itemId)continue;
    if(!['toggle','set-stock'].includes(previous.kind)||
       previous.request||(i===0&&flushPromise))break;
    candidate=i;break;
   }
   if(candidate>=0){
    const prior=project({...doc,queue:doc.queue.slice(0,candidate)})
     ?.household_items.find(i=>i.household_item_id===itemId);
    if(prior&&toBoolean(prior.in_stock)===stock)
     doc.queue.splice(candidate,1);
    else doc.queue[candidate].stock=stock;
   }else{
    doc.queue.push({id:operationId(),kind:'toggle',targetId:itemId,
     stock,retries:0});
   }
   return doc;
  });
  // Debounce only stock taps. IndexedDB already holds every final state;
  // unrelated operations and an app restart can flush immediately.
  if(stockFlushTimer)clearTimeout(stockFlushTimer);
  stockFlushTimer=setTimeout(()=>{
   stockFlushTimer=null;
   if(workspace.queue.length)void flush();
  },500);
  return project()?.household_items.find(i=>i.household_item_id===itemId)||null;
 }
 // Only combine a contiguous prefix of unsent stock intents. Do not cross
 // another operation, a persisted request, a temporary ID, or a retry.
 function compactStockQueue(doc){
  if(doc.blocked||doc.base?.stock_bulk_enabled!==true||!syncCursor(doc.base))return doc;
  const confirmed=new Set(doc.base.household_items.filter(i=>!i.deleted_at).map(i=>i.household_item_id));
  const entries=new Map();let count=0;
  for(const op of doc.queue){
   if(count>=100||!['toggle','set-stock'].includes(op.kind)||op.request||op.migrated||op.retries||!confirmed.has(op.targetId)||typeof op.stock!=='boolean')break;
   entries.set(op.targetId,{targetId:op.targetId,stock:op.stock});count++;
  }
  if(entries.size<2)return doc;
  // New ID invalidates any other window's stale, not-yet-persisted plan.
  doc.queue.splice(0,count,{id:operationId(),kind:'stock-bulk',entries:[...entries.values()],retries:0});
  return doc;
 }
 function compoundProductPayload(p){return {key:p.clientId,household_item_id:p.groupId,name:p.name,package_quantity:p.quantity,package_unit:p.unit};}
 function resolveOperation(op,base){
  if(op.request)return op.request; // preserve exact payload for interrupted requests.
  if(op.kind==='record-product-register'){
   if(!base?.records.some(r=>r.record_id===op.recordId&&!r.deleted_at)||op.entries.some(e=>!base.record_items.some(i=>i.record_item_id===e.targetId&&!i.deleted_at&&Number(i.version)===e.version)))throw Error('COMPOUND_CONFLICT');
   return {operationId:op.id,action:'record.product.register',payload:{record_id:op.recordId,source_item_id:op.sourceItemId,product:compoundProductPayload(op.create),items:op.entries.map(e=>({record_item_id:e.targetId,version:e.version})),alias:op.alias?{receipt_name_id:op.alias.receiptNameId,version:op.alias.version}:null}};
  }
  if(op.kind==='stock-bulk'){
   const byId=new Map((base?.household_items||[]).filter(i=>!i.deleted_at).map(i=>[i.household_item_id,i]));
   if(op.entries.some(e=>!byId.has(e.targetId)))throw Error('STOCK_BULK_TARGET_MISSING');
   return {operationId:op.id,action:'item.stock.bulk',payload:{items:op.entries.map(e=>({household_item_id:e.targetId,version:Number(byId.get(e.targetId).version),in_stock:e.stock}))}};
  }
  if(op.kind==='record-products-bulk'){
   if(!base?.records.some(r=>r.record_id===op.recordId&&!r.deleted_at)||op.entries.some(e=>!base.record_items.some(i=>i.record_item_id===e.targetId&&!i.deleted_at&&!i.linked_product_id&&Number(i.version)===e.version)))throw Error('BULK_CONFLICT');
   return {operationId:op.id,action:'record.products.bulk',payload:{record_id:op.recordId,products:op.products.map(p=>({key:p.key,name:p.name,package_quantity:p.quantity,package_unit:p.unit})),items:op.entries.map(e=>({record_item_id:e.targetId,version:e.version,product_ref:e.productRef,candidate_name:e.name,candidate_kind:e.kind,candidate_quantity:e.qty,candidate_unit:e.unit}))}};
  }
  if(op.kind==='product-cleanup')
   return {operationId:op.id,action:'product.delete_unused',payload:{product_id:op.targetId,version:op.version}};
  if(op.kind==='store-create')
   return {operationId:op.id,action:'store.create',payload:{name:op.name}};
  if(op.kind==='store-delete'){
   if(!base?.retail_chains.some(x=>x.chain_id===op.chainId))throw Error('店舗が見つかりません');
   return {operationId:op.id,action:'store.delete',payload:{chain_id:op.chainId}};
  }
  if(op.kind==='store-rename'){
   if(!base?.retail_chains.some(x=>x.chain_id===op.chainId))throw Error('店舗が見つかりません');
   return {operationId:op.id,action:'store.rename',payload:{chain_id:op.chainId,name:op.name,previous_name:op.previousName}};
  }
  if(op.kind==='store-alias'){
   if(!base?.retail_chains.some(x=>x.chain_id===op.chainId))
    throw Error('別名のチェーンが見つかりません');
   return {operationId:op.id,action:'store.alias.upsert',payload:{
    chain_id:op.chainId,raw_alias:op.alias}};
  }
  if(op.kind==='record-create'){
   if(op.receiptPricing&&base?.receipt_pricing_enabled!==true)throw Error('価格情報に対応する同期が必要です');
   if(op.newProducts){
    return {operationId:op.id,action:'record.create.compound',payload:{record_type:op.recordType,chain_id:op.chainId,record_date:op.date,items:op.items,...(op.receiptPricing?{receipt_pricing:op.receiptPricing}:{}),new_chain:op.newStore?{key:op.newStore.clientId,name:op.newStore.name}:null,new_products:op.newProducts.map(compoundProductPayload)}};
   }
   if(!base?.retail_chains.some(s=>s.chain_id===op.chainId))
    throw Error('記録のチェーンが見つかりません');
   if(op.items.some(line=>line.linked_product_id&&!base?.products.some(p=>
       p.product_id===line.linked_product_id&&!p.deleted_at)))
    throw Error('記録の商品が見つかりません');
   return {operationId:op.id,action:'record.create',payload:{
    record_type:op.recordType,chain_id:op.chainId,
    record_date:op.date,
    items:op.items,...(op.receiptPricing?{receipt_pricing:op.receiptPricing}:{})
   }};
  }
  if(op.kind==='alias-create'){
   if(!base?.retail_chains.some(x=>x.chain_id===op.chainId)||
      (op.productId&&!base?.products.some(x=>
        x.product_id===op.productId&&!x.deleted_at)))
    throw Error('読み取り名のチェーンまたは商品がありません');
   return {operationId:op.id,action:'alias.upsert',payload:{
    chain_id:op.chainId,auto_match_product_id:op.productId||null,raw_alias:op.alias}};
  }
  if(op.kind==='alias-link'){
   const alias=base?.receipt_name_mappings.find(x=>x.receipt_name_id===op.receiptNameId);
   if(!alias)throw Error('読み取り名がありません');
   if(op.productId&&!base?.products.some(x=>
     x.product_id===op.productId&&!x.deleted_at))
    throw Error('商品が見つかりません');
   return {operationId:op.id,action:'alias.link',payload:{
    receipt_name_id:op.receiptNameId,auto_match_product_id:op.productId||null,
    version:Number(alias.version)}};
  }
  if(op.kind==='record-item-link'){
   const line=base?.record_items.find(x=>x.record_item_id===op.targetId&&!x.deleted_at);
   if(!line)throw Error('同期済みの購入明細が見つかりません');
   if(op.productId&&!base?.products.some(p=>p.product_id===op.productId&&!p.deleted_at))
    throw Error('登録商品が見つかりません');
   return {operationId:op.id,action:'record.item.link',payload:{
    record_item_id:op.targetId,linked_product_id:op.productId||null,
    version:Number(line.version)}};
  }
  if(op.kind==='record-update'||op.kind==='record-delete'){
   const record=base?.records.find(r=>r.record_id===op.targetId);
   if(!record)throw Error('更新するレシートが見つかりません');
   if(op.kind==='record-delete')
    return {operationId:op.id,action:'record.delete',
     payload:{record_id:op.targetId,version:Number(record.version)}};
   if(record.receipt_pricing&&!op.receiptPricing)throw Error('価格情報のあるレシートは新版で編集してください');
   if(op.receiptPricing&&base?.receipt_pricing_enabled!==true)throw Error('価格情報に対応する同期が必要です');
   if(!base?.retail_chains.some(s=>s.chain_id===op.chainId))
    throw Error('チェーンが見つかりません');
   if(op.items.some(line=>line.linked_product_id&&!base?.products.some(p=>
       p.product_id===line.linked_product_id&&!p.deleted_at)))
    throw Error('商品が見つかりません');
   return {operationId:op.id,action:'record.update',payload:{
    record_id:op.targetId,version:Number(record.version),chain_id:op.chainId,
    record_date:op.date,items:op.items,...(op.receiptPricing?{receipt_pricing:op.receiptPricing}:{})
   }};
  }
  if(op.kind==='product-reorder'){
   const active=(base?.products||[]).filter(p=>
    p.household_item_id===op.groupId&&!p.deleted_at);
   const byId=new Map(active.map(p=>[p.product_id,p]));
   const ids=op.product_ids.filter(id=>byId.has(id));
   const extras=active.filter(p=>!ids.includes(p.product_id))
    .sort((a,b)=>(Number(a.household_item_order)||0)-(Number(b.household_item_order)||0))
    .map(p=>p.product_id);
   const merged=[...ids,...extras];
   if(merged.length<2||new Set(merged).size!==merged.length){
    const e=Error('並び替え対象の商品が足りません');
    e.code='NOT_FOUND';throw e;
   }
   return {operationId:op.id,action:'product.reorder',payload:{
    household_item_id:op.groupId,product_ids:merged,
    versions:merged.map(id=>Number(byId.get(id).version))
   }};
  }
  if(op.kind==='product-create'){
   if(op.groupId!==null&&!base?.household_items.some(i=>
       i.household_item_id===op.groupId&&!i.deleted_at))
    throw Error('登録先の日用品が見つかりません');
   return {operationId:op.id,action:'product.create',payload:{
    name:op.name,package_quantity:op.quantity,package_unit:op.unit,
    household_item_id:op.groupId}};
  }
  if(op.kind==='product-edit'||op.kind==='product-link'){
   const p=base?.products.find(x=>x.product_id===op.targetId);
   if(!p||p.deleted_at)throw Error('商品が見つかりません');
   const payload={product_id:p.product_id,version:Number(p.version)};
   if(op.kind==='product-edit'){
    payload.name=op.name;payload.package_quantity=op.quantity;
    payload.package_unit=op.unit;
   }else payload.household_item_id=op.groupId;
   return {operationId:op.id,action:'product.update',payload};
  }
  if(op.kind==='create')return {operationId:op.id,action:'item.create',
   payload:{name:itemName(op.name,op.subName),...(op.owner!==undefined?{owner:op.owner}:{})}};
  if(op.kind==='reorder'){
   if(op.category_id!==undefined&&op.category_id!==-1)throw Error('SCHEMA_CLIENT_UPDATE_REQUIRED');
   const active=(base?.household_items||[]).filter(i=>
    !i.deleted_at&&!toBoolean(i.is_hidden));
   const byId=new Map(active.map(i=>[i.household_item_id,i]));
   const ids=op.household_item_ids.filter(id=>byId.has(id));
   const extras=active.filter(i=>!ids.includes(i.household_item_id))
    .sort((a,b)=>(Number(a.sort_order)||0)-(Number(b.sort_order)||0))
    .map(i=>i.household_item_id);
   const merged=[...ids,...extras];
   if(merged.length<2||new Set(merged).size!==merged.length)
    throw Error('並び替え対象を確認できません');
   return {operationId:op.id,action:'item.reorder',payload:{
    household_item_ids:merged,
    versions:merged.map(id=>Number(byId.get(id).version))
   }};
  }
  const item=base?.household_items.find(x=>x.household_item_id===op.targetId);
  if(!item||item.deleted_at)throw Error('保存対象の日用品が見つかりません');
  const payload={household_item_id:item.household_item_id,version:Number(item.version)};
  if(op.kind==='toggle')payload.in_stock=op.stock;
  else if(op.kind==='set-stock')payload.in_stock=op.stock;
  else if(op.kind==='hide')payload.is_hidden=op.hidden;
  else if(op.kind==='edit'){payload.name=itemName(op.name,op.subName);if(op.owner!==undefined)payload.owner=op.owner;}
  else throw Error('UNSUPPORTED');
  return {operationId:op.id,action:'item.update',payload};
 }
 function planEquals(a,b){
  return a?.operationId===b?.operationId&&a?.action===b?.action&&
   JSON.stringify(a?.payload)===JSON.stringify(b?.payload);
 }
 async function persistRequest(op,plan){
  await modify(ws=>{
   const first=ws.queue[0];
   if(!first||first.id!==op.id)throw Error('QUEUE_CHANGED');
   if(!first.request)first.request=plan;
   else if(!planEquals(first.request,plan))throw Error('QUEUE_CHANGED');
   return ws;
  });
 }
 async function acknowledge(op,plan,result,prior=workspace.base){
  if(!result||result.status!=='completed'||result.action!==plan.action||
     !Number.isSafeInteger(Number(result.sequence_no)))
   throw Error('RESPONSE_INVALID');
  const bulkAction=plan.action==='record.products.bulk',registerAction=plan.action==='record.product.register',createCompound=plan.action==='record.create.compound';
  const compoundAction=registerAction||createCompound;
  if(compoundAction){
   const expected=registerAction?[plan.payload.product]:plan.payload.new_products;
   if(!Array.isArray(result.new_products)||result.new_products.length!==expected.length||!Array.isArray(result.items)||result.items.length!==plan.payload.items.length)throw Error('RESPONSE_INVALID');
   const map=new Map(),realIds=new Set();
   for(let i=0;i<expected.length;i++){
    const p=result.new_products[i],e=expected[i];
    if(p?.key!==e.key||typeof p.entity?.product_id!=='string'||!p.entity.product_id||realIds.has(p.entity.product_id)||p.entity.name!==e.name||String(p.entity.household_item_id||'')!==String(e.household_item_id||'')||String(p.entity.package_quantity??'')!==String(e.package_quantity??'')||String(p.entity.package_unit??'')!==String(e.package_unit??'')||Number(p.entity.version)!==1)throw Error('RESPONSE_INVALID');
    map.set(p.key,p.entity.product_id);realIds.add(p.entity.product_id);
   }
   if(registerAction){
    if(result.record_id!==plan.payload.record_id||result.items.some((row,i)=>row.record_item_id!==plan.payload.items[i].record_item_id||row.record_id!==result.record_id||row.linked_product_id!==map.get(expected[0].key)||Number(row.version)!==plan.payload.items[i].version+1)||!Array.isArray(result.aliases)||result.aliases.length!==(plan.payload.alias?1:0)||result.aliases.some(a=>a.receipt_name_id!==plan.payload.alias.receipt_name_id||a.auto_match_product_id!==map.get(expected[0].key)||Number(a.version)!==plan.payload.alias.version+1))throw Error('RESPONSE_INVALID');
   }else{
    const c=plan.payload.new_chain,actual=result.new_chain;
    if(c?actual?.key!==c.key||actual.entity?.canonical_name!==c.name||typeof actual.entity?.chain_id!=='string'||!actual.entity.chain_id||Number(actual.entity.version)!==1:actual!==null)throw Error('RESPONSE_INVALID');
    if(typeof result.record?.record_id!=='string'||!result.record.record_id||result.record.record_type!==plan.payload.record_type||result.record.chain_id!==(actual?.entity.chain_id||plan.payload.chain_id)||result.items.some((row,i)=>typeof row.record_item_id!=='string'||row.record_id!==result.record.record_id||String(row.linked_product_id||'')!==String(map.get(plan.payload.items[i].linked_product_id)||plan.payload.items[i].linked_product_id||'')))throw Error('RESPONSE_INVALID');
   }
  }else if(bulkAction){
   if(result.record_id!==plan.payload.record_id||!Array.isArray(result.new_products)||result.new_products.length!==plan.payload.products.length||!Array.isArray(result.items)||result.items.length!==plan.payload.items.length)throw Error('RESPONSE_INVALID');
   const map=new Map();
   for(let i=0;i<result.new_products.length;i++){const p=result.new_products[i],expected=plan.payload.products[i];if(p.key!==expected.key||typeof p.entity?.product_id!=='string'||!p.entity.product_id||p.entity.name!==expected.name||!positiveVersion(p.entity.version))throw Error('RESPONSE_INVALID');map.set(p.key,p.entity.product_id);}
   if(result.items.some((line,i)=>line.record_item_id!==plan.payload.items[i].record_item_id||line.record_id!==plan.payload.record_id||line.linked_product_id!==(map.get(plan.payload.items[i].product_ref)||plan.payload.items[i].product_ref)||!positiveVersion(line.version)))throw Error('RESPONSE_INVALID');
  }else if(['record.create','record.update','record.delete'].includes(plan.action)){
   if(!result.record||!Array.isArray(result.items)||
      typeof result.record.record_id!=='string'||
      (plan.action==='record.create'&&
       (result.items.length!==plan.payload.items.length||
        result.record.record_type!==plan.payload.record_type))||
      (plan.action==='record.update'&&
       (result.items.length!==plan.payload.items.length||
        result.record.record_id!==plan.payload.record_id))||
      (plan.action==='record.delete'&&
       (result.items.length!==0||!result.record.deleted_at||
        result.record.record_id!==plan.payload.record_id)))
    throw Error('RESPONSE_INVALID');
  }else if(plan.action==='record.item.link'){
   if(!result.entity||result.entity.record_item_id!==plan.payload.record_item_id||
      String(result.entity.linked_product_id||'')!==String(plan.payload.linked_product_id||'')||
      !positiveVersion(result.entity.version))throw Error('RESPONSE_INVALID');
  }else if(['alias.upsert','alias.link'].includes(plan.action)){
   if(!result.entity||typeof result.entity.receipt_name_id!=='string'||
      String(result.entity.auto_match_product_id||'')!==String(plan.payload.auto_match_product_id||'')||
      (plan.action==='alias.upsert'&&result.entity.chain_id!==plan.payload.chain_id)||
      (plan.action==='alias.link'&&result.entity.receipt_name_id!==plan.payload.receipt_name_id))
    throw Error('RESPONSE_INVALID');
  }else if(plan.action==='store.delete'){
   if(!result.entity||result.entity.chain_id!==plan.payload.chain_id||!result.entity.deleted_at||!positiveVersion(result.entity.version))throw Error('RESPONSE_INVALID');
  }else if(plan.action==='store.rename'){
   if(!result.entity||result.entity.chain_id!==plan.payload.chain_id||result.entity.canonical_name!==plan.payload.name||!positiveVersion(result.entity.version))throw Error('RESPONSE_INVALID');
  }else if(plan.action==='store.alias.upsert'){
   if(!result.entity||typeof result.entity.chain_id!=='string'||
      result.entity.chain_id!==plan.payload.chain_id)
    throw Error('RESPONSE_INVALID');
  }else if(plan.action==='product.delete_unused'){
   if(!result.entity||result.entity.product_id!==plan.payload.product_id||!positiveVersion(result.entity.version))throw Error('RESPONSE_INVALID');
  }else if(plan.action==='product.reorder'){
   if(!Array.isArray(result.entities)||
      result.entities.length!==plan.payload.product_ids.length||
      result.entities.some((p,i)=>p?.product_id!==plan.payload.product_ids[i]||
       p.household_item_id!==plan.payload.household_item_id||
       Number(p.household_item_order)!==i+1||!positiveVersion(p.version)))
    throw Error('RESPONSE_INVALID');
  }else if(plan.action==='item.stock.bulk'){
   if(!Array.isArray(result.entities)||result.entities.length!==plan.payload.items.length||result.entities.some((e,i)=>e?.household_item_id!==plan.payload.items[i].household_item_id||e.in_stock!==plan.payload.items[i].in_stock||Number(e.version)!==plan.payload.items[i].version+1))throw Error('RESPONSE_INVALID');
  }else if(plan.action==='item.reorder'){
   if(!Array.isArray(result.entities)||
      result.entities.length!==plan.payload.household_item_ids.length||
      result.entities.some((e,i)=>e?.household_item_id!==plan.payload.household_item_ids[i]||
       Number(e.sort_order)!==i+1||!positiveVersion(e.version)))
    throw Error('RESPONSE_INVALID');
  }else if(!result.entity||typeof (plan.action==='store.create'?
      result.entity.chain_id:plan.action.startsWith('product.')?
      result.entity.product_id:result.entity.household_item_id)!=='string'){
   throw Error('RESPONSE_INVALID');
  }
  let confirmed=null;
  if(syncCursor(prior)){
   try{
    confirmed=await currentSnapshot(prior,result.sync);
    if(confirmed.household_id!==prior.household_id||
       confirmed.generation_id===prior.generation_id&&Number(confirmed.sequence_no)<Number(result.sequence_no))
      throw Error('DELTA_RESPONSE_INVALID');
   }catch(e){
    // The operation has already committed. Treat any subsequent read failure
    // as retryable; never let a sync error discard the durable operation.
    throw Error('確定データの取得に失敗しました: '+(e.message||'同期エラー'));
   }
  }
  await modify(ws=>{
   const front=ws.queue[0];
   if(!front||front.id!==op.id||!planEquals(front.request,plan))
    throw Error('QUEUE_CHANGED');
   if(!ws.base)throw Error('HOUSEHOLD_CHANGED');
   const recordAction=['record.create','record.create.compound','record.update','record.delete'].includes(plan.action);
   if(recordAction)result.record={...result.record,record_date:canonicalPurchaseDate(result.record.record_date)};
   if((bulkAction||compoundAction||plan.action==='item.stock.bulk')&&!confirmed)throw Error('確定データの取得に失敗しました');
   const entities=compoundAction?[...result.new_products.map(p=>p.entity),...(result.new_chain?[result.new_chain.entity]:[]),...(createCompound?[result.record]:[]),...result.items]:bulkAction?[...result.new_products.map(p=>p.entity),...result.items]:recordAction?[result.record,...result.items]:
    ['item.reorder','product.reorder','item.stock.bulk'].includes(plan.action)?
     result.entities:[result.entity];
   if(entities.some(e=>e.household_id!==undefined&&
       e.household_id!==ws.base.household_id))
    throw Error('HOUSEHOLD_CHANGED');
   if(recordAction&&result.items.some(i=>i.record_id!==result.record.record_id))
    throw Error('RESPONSE_INVALID');
   const productAction=plan.action.startsWith('product.');
   const ids=new Set(entities.map(e=>productAction?e.product_id:e.household_item_id));
   if(confirmed)installConfirmed(ws,prior,confirmed);
   else {
   if(syncCursor(ws.base))throw Error('QUEUE_CHANGED');
   ws.base={...ws.base,
    ...(['alias.upsert','alias.link'].includes(plan.action)?{receipt_name_mappings:[
      ...(ws.base.receipt_name_mappings||[]).filter(a=>a.receipt_name_id!==result.entity.receipt_name_id),result.entity]}
     :['store.create','store.alias.upsert','store.rename','store.delete'].includes(plan.action)?{retail_chains:[
      ...ws.base.retail_chains.filter(x=>x.chain_id!==result.entity.chain_id),result.entity]}
     :plan.action==='record.create'?{
       records:[...(ws.base.records||[]),result.record],
       record_items:[...(ws.base.record_items||[]),...result.items],
       receipt_name_mappings:[...(ws.base.receipt_name_mappings||[]).filter(a=>
        !(result.aliases||[]).some(newAlias=>newAlias.receipt_name_id===a.receipt_name_id)),
        ...(result.aliases||[])]}
     :plan.action==='record.update'?{
       records:[...(ws.base.records||[]).filter(r=>r.record_id!==result.record.record_id),result.record],
       record_items:[...(ws.base.record_items||[]).filter(i=>i.record_id!==result.record.record_id),...result.items],
       receipt_name_mappings:[...(ws.base.receipt_name_mappings||[]).filter(a=>
        !(result.aliases||[]).some(newAlias=>newAlias.receipt_name_id===a.receipt_name_id)),
        ...(result.aliases||[])]}
     :plan.action==='record.item.link'?{record_items:[
       ...(ws.base.record_items||[]).filter(i=>i.record_item_id!==result.entity.record_item_id),
       result.entity]}
     :plan.action==='record.delete'?{
       records:(ws.base.records||[]).filter(r=>r.record_id!==result.record.record_id),
       record_items:(ws.base.record_items||[]).filter(i=>i.record_id!==result.record.record_id)}
     :productAction?{products:[
      ...ws.base.products.filter(p=>!ids.has(p.product_id)),...entities.filter(p=>!p.deleted_at)]}
     :{household_items:[
      ...ws.base.household_items.filter(i=>!ids.has(i.household_item_id)),...entities]}),
    sequence_no:Number(ws.base.sequence_no)};
   if(isV2(ws.base))for(const table of ['household_items','products','retail_chains'])ws.base[table]=ws.base[table].map(cleanV2Row);
   }
   ws.queue.shift();
   if(op.kind==='record-create'||op.kind==='record-update'){
    if(op.kind==='record-create'){
     ws.recordIdMap={...(ws.recordIdMap||{}),[op.clientId]:result.record.record_id};
     ws.recordItemIdMap={...(ws.recordItemIdMap||{})};
     for(let i=0;i<op.itemIds.length;i++)
      ws.recordItemIdMap[op.itemIds[i]]=result.items[i].record_item_id;
    }
    for(const rest of ws.queue){
     if(op.kind==='record-create'&&rest.targetId===op.clientId)
      rest.targetId=result.record.record_id;
     for(let i=0;i<op.itemIds.length;i++)
      if(rest.kind==='record-item-link'&&rest.targetId===op.itemIds[i])
       rest.targetId=result.items[i].record_item_id;
    }
   }
   if(op.kind==='create'){
    ws.householdItemIdMap={...(ws.householdItemIdMap||{}),[op.clientId]:result.entity.household_item_id};
    for(const rest of ws.queue){
     if(rest.targetId===op.clientId)rest.targetId=result.entity.household_item_id;
     if(rest.groupId===op.clientId)rest.groupId=result.entity.household_item_id;
     if(rest.kind==='reorder')rest.household_item_ids=rest.household_item_ids.map(id=>
      id===op.clientId?result.entity.household_item_id:id);
    }
   }
   if(op.kind==='store-create'||createCompound&&result.new_chain){
    const local=createCompound?result.new_chain.key:op.clientId,real=createCompound?result.new_chain.entity.chain_id:result.entity.chain_id;
    for(const rest of ws.queue)if(rest.chainId===local)rest.chainId=real;
   }
   if(op.kind==='product-create'||bulkAction||compoundAction){
    const pairs=bulkAction||compoundAction?result.new_products.map(p=>[p.key,p.entity.product_id]):[[op.clientId,result.entity.product_id]];
    for(const [local,real] of pairs){
     ws.productIdMap={...(ws.productIdMap||{}),[local]:real};
     for(const rest of ws.queue){
      if(['alias-create','alias-link','record-item-link'].includes(rest.kind)&&rest.productId===local&&!rest.request)rest.productId=real;
      if(rest.kind==='record-create'||rest.kind==='record-update')rest.items=rest.items.map(i=>i.linked_product_id===local?{...i,linked_product_id:real}:i);
      if(rest.targetId===local)rest.targetId=real;
      if(rest.kind==='product-reorder')rest.product_ids=rest.product_ids.map(id=>id===local?real:id);
     }
    }
   }
   ws.blocked=null;return ws;
  });
  return !!confirmed;
 }

 // An old optimistic operation may refer to a product whose creation was
 // rejected, or to a formerly confirmed product deleted on another device.
 // Do not spin retry timers for these; keep the complete queue in IndexedDB.
 function missingProductIssue(op,base,e){
  // Compound commands intentionally refer to products created by their own
  // immutable request. Their definitive rejections are handled separately;
  // a lost response must never be converted to a missing-product hold.
  if(op.kind==='record-product-register'||op.kind==='record-create'&&op.newProducts)return null;
  const message=String(e?.message||'');
  if(op.kind==='product-create'){
   if(['DUPLICATE','NOT_FOUND'].includes(e?.code))
    return {reason:'PRODUCT_CREATE_CONFLICT',productId:op.clientId,
     message:'登録できなかった商品を確認してください。未反映の操作は保留しています。'};
   return null;
  }
  const productIds=(op.kind==='record-create'||op.kind==='record-update')?
   (op.items||[]).map(line=>line.linked_product_id).filter(Boolean):
   ['alias-create','alias-link','record-item-link'].includes(op.kind)?[op.productId].filter(Boolean):
   ['product-edit','product-link'].includes(op.kind)?[op.targetId].filter(Boolean):[];
  if(!productIds.length)return null;
  const missing=productIds.find(id=>!base?.products.some(p=>p.product_id===id&&!p.deleted_at));
  const fromServer=e?.code==='NOT_FOUND'&&/商品/.test(message);
  if(!missing&&!fromServer)return null;
  if(!missing&&!/商品/.test(message))return null;
  return {reason:'PRODUCT_REFERENCE',productId:missing||productIds[0],
   message:'未反映の操作に見つからない商品が含まれています。商品を確認してください。'};
 }
 function blockedProductChange(){
  const front=workspace.queue[0],blocked=workspace.blocked;
  if(!front||blocked?.id!==front.id||
    !['PRODUCT_CREATE_CONFLICT','PRODUCT_REFERENCE'].includes(blocked.reason))return null;
  const ids=(front.items||[]).map(line=>line.linked_product_id||'');
  const lines=['くらしストック｜未反映の操作','操作：'+front.kind,
   '対象商品：'+(front.name||blocked.productId||''),
   '操作ID：'+front.id];
  (front.items||[]).forEach((line,i)=>lines.push(
   (i+1)+'. '+(line.non_ocr_name||line.raw_name||'名称未設定')+
   '／数量 '+line.quantity+'／税込金額 '+line.line_total_tax_included+
   '円／商品ID '+(ids[i]||'なし')));
  if(front.alias)lines.push('読み取り名：'+front.alias);
  lines.push('未反映の操作：'+workspace.queue.length+'件');
  return {kind:front.kind,reason:blocked.reason,productId:blocked.productId,
   title:front.name||'商品との紐付け',text:lines.join('\n'),
   canReassign:['record-create','record-update','alias-create','alias-link'].includes(front.kind)||
    front.kind==='product-create',canUnlink:front.kind!=='product-create'&&
    !['product-edit','product-link'].includes(front.kind)};
 }
 async function refreshBlockedProducts(){
  await boot();
  if(!blockedProductChange())throw Error('要確認の操作がありません');
  const latest=await fullSnapshot();
  await modify(ws=>{
   if(ws.base&&ws.base.household_id!==latest.household_id)throw Error('HOUSEHOLD_CHANGED');
   ws.base=latest;return ws;
  });
  lastSync=Date.now();notify();return true;
 }
 async function resolveBlockedProduct(productId){
  await boot();
  const held=blockedProductChange();
  if(!held||!held.canReassign)throw Error('商品を変更できる操作ではありません');
  const chosen=productId?String(productId):null;
  if(!chosen&&!held.canUnlink)throw Error('登録済みの商品を選んでください');
  // Always verify the authoritative product list before changing a queued ID.
  const latest=await fullSnapshot();
  if(chosen&&!latest.products.some(p=>p.product_id===chosen&&!p.deleted_at))
   throw Error('選択した商品が見つかりません');
  const oldId=workspace.queue[0].id;
  await modify(ws=>{
   const front=ws.queue[0];
   if(front?.id!==oldId||ws.blocked?.id!==oldId||
     ws.blocked.productId!==held.productId)throw Error('QUEUE_CHANGED');
   if(ws.base&&ws.base.household_id!==latest.household_id)throw Error('HOUSEHOLD_CHANGED');
   if(front.kind==='record-update'){
    const oldRecord=ws.base?.records.find(r=>r.record_id===front.targetId);
    const newRecord=latest.records.find(r=>r.record_id===front.targetId);
    if(!oldRecord||!newRecord||Number(oldRecord.version)!==Number(newRecord.version))
     throw Error('レシートが別の端末で変更されています。内容を確認してください');
   }
   ws.base=latest;
   const unresolvedId=held.productId;
   const replaceAcrossQueue=()=>{
    for(const [index,remaining] of ws.queue.entries()){
     let changed=false;
     if(remaining.productId===unresolvedId){
      remaining.productId=chosen;changed=true;
     }
     if(remaining.targetId===unresolvedId&&chosen){
      remaining.targetId=chosen;changed=true;
     }
     if(['record-create','record-update'].includes(remaining.kind)&&
      remaining.items?.some(i=>i.linked_product_id===unresolvedId)){
      remaining.items=remaining.items.map(i=>i.linked_product_id===unresolvedId?
       {...i,linked_product_id:chosen}:i);
      changed=true;
     }
     if(chosen&&remaining.kind==='product-reorder'&&
       remaining.product_ids?.includes(unresolvedId)){
      remaining.product_ids=remaining.product_ids.map(id=>id===unresolvedId?chosen:id);
      changed=true;
     }
     if(changed&&remaining.request){
      // Only the rejected head is known to be safely retryable with a new
      // operation ID. An already-serialized later request is unexpected.
      if(index!==0)throw Error('送信済みの後続操作があるため修復を保留しました');
      remaining.id=operationId();remaining.request=null;remaining.retries=0;
     }
    }
    if(String(unresolvedId).startsWith('local-'))
     ws.productIdMap={...(ws.productIdMap||{}),[unresolvedId]:chosen};
   };
   if(front.kind==='product-create')ws.queue.shift();
   replaceAcrossQueue();
   if(front.kind!=='product-create'){
    // Rebuild even an unsent request with a new operation ID, so a previously
    // rejected server request can never be replayed with modified contents.
    if(front.id===oldId){front.id=operationId();front.request=null;front.retries=0;}
   }
   ws.blocked=null;return ws;
  });
  error='';lastSync=Date.now();notify();void flush();return true;
 }

 // Recover older, persisted queues when product.create was acknowledged
 // but a subsequent alias-link retained the temporary local product ID.
 // A request already serialized for transmission must never be mutated.
 async function recoverQueuedAliasProductIds(){
  const map=workspace.productIdMap||{};
  if(!workspace.queue.length||!Object.keys(map).length)return false;
  const needed=workspace.queue.some(op=>
   ['alias-create','alias-link'].includes(op.kind)&&!op.request&&
   typeof op.productId==='string'&&op.productId.startsWith('local-')&&
   map[op.productId]&&workspace.base?.products.some(p=>
    p.product_id===map[op.productId]&&!p.deleted_at));
  if(!needed)return false;
  let unlocked=false;
  await modify(ws=>{
   const confirmed=new Set((ws.base?.products||[]).filter(p=>!p.deleted_at)
    .map(p=>p.product_id));
   for(const op of ws.queue){
    if(!['alias-create','alias-link'].includes(op.kind)||op.request||
       typeof op.productId!=='string'||!op.productId.startsWith('local-'))continue;
    const mapped=ws.productIdMap?.[op.productId];
    if(mapped&&confirmed.has(mapped))op.productId=mapped;
   }
   const blocked=ws.blocked,head=ws.queue[0];
   const resolved=blocked?.productId&&ws.productIdMap?.[blocked.productId];
   if(blocked?.reason==='PRODUCT_REFERENCE'&&resolved&&confirmed.has(resolved)&&
      head&&['alias-create','alias-link'].includes(head.kind)&&
      head.productId===resolved&&!head.request){
    ws.blocked=null;unlocked=true;
   }
   return ws;
  });
  if(unlocked)error='';
  return unlocked;
 }

 let failureCount=0;
 function scheduleRetry(){
  if(retryTimer)return;
  retryTimer=setTimeout(()=>{
   retryTimer=null;void flush();
  },Math.min(120000,retryMs));
  retryMs=Math.min(120000,retryMs*2);
 }
 async function rebaseRejected(op){
  // VERSION_CONFLICT is a definite rejection (no GAS operation journal).
  // Obtain fresh server versions, keep the user intent, assign a new operation ID.
  if((op.retries||0)>=3)throw Error('VERSION_CONFLICT_RETRY_LIMIT');
  const base=await fullSnapshot();
  await modify(ws=>{
   if(ws.base&&ws.base.household_id!==base.household_id)throw Error('HOUSEHOLD_CHANGED');
   const first=ws.queue[0];if(!first||first.id!==op.id)throw Error('QUEUE_CHANGED');
   ws.base=base;first.id=operationId();first.request=null;
   first.retries=(first.retries||0)+1;
   return ws;
  });
  lastSync=Date.now();
 }
 function flush(){
  if(pendingDiscardReviewActive)return Promise.resolve(false);
  if(flushPromise)return flushPromise;
  let reconciled=false;
  const task=(async()=>{
   await boot();
   // A save started during bootstrap must not send against a snapshot that
   // the server is still replacing (including its cleanup result).
   if(refreshPromise)await refreshPromise;
   if(workspace.queue.length&&!isV2(workspace.base)){
    await modify(ws=>{
     if(ws.queue.length&&!isV2(ws.base)&&!ws.blocked)
      ws.blocked={id:ws.queue[0].id,reason:'LEGACY_SCHEMA_QUEUE',message:'旧データ構造の未反映操作があります。内容を確認してください。操作は端末に保持しています。'};
     return ws;
    });
    if(!isV2(workspace.base))return;
   }
   await recoverQueuedAliasProductIds();
   if(workspace.blocked||!workspace.queue.length)return;
   while(workspace.queue.length){
    if(pendingDiscardReviewActive)return;
    // Compact atomically before persisting a sendable request. This also
    // reloads the latest shared queue if another PWA window changed it.
    if(workspace.base?.stock_bulk_enabled===true&&['toggle','set-stock'].includes(workspace.queue[0]?.kind)&&!workspace.queue[0]?.request&&workspace.queue.length>1){
     await modify(compactStockQueue);
     if(workspace.blocked||!workspace.queue.length||pendingDiscardReviewActive)return;
    }
    const op=workspace.queue[0];
    let plan;
    try{
     if(!workspace.base&&!op.request)await remoteBootstrap();
     plan=resolveOperation(op,workspace.base);
     await persistRequest(op,plan);
     // Pause even if the review began while the request was being serialized.
     if(pendingDiscardReviewActive)return;
     const prior=workspace.base;
     reconciled=false;
     const result=await requestWithRecovery(plan.action,plan.payload,plan.operationId,syncCursor(prior),op.validationVersion);
     reconciled=await acknowledge(op,plan,result,prior);
     error='';failureCount=0;retryMs=3000;
    }catch(e){
     if(e.message==='QUEUE_CHANGED'){
      // Another open PWA instance completed this durable command first.
      // Reload the atomic IndexedDB state and continue from its latest head.
      // This is NOT a terminal save failure.
      await modify(ws=>ws);
      continue;
     }
     if((op.kind==='record-product-register'||op.kind==='record-create'&&op.newProducts)&&['COMPOUND_CONFLICT','VERSION_CONFLICT','BAD_REQUEST','DUPLICATE','NOT_FOUND','FORBIDDEN','UNSUPPORTED','OPERATION_REUSED'].includes(e.code||e.message)){
      const message='一括登録の内容が変更されています。未反映の操作を保持しています。内容を確認してください。';
      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:'COMPOUND_CONFLICT',message};return ws});error=message;notify();return;
     }
     if(op.kind==='stock-bulk'&&['STOCK_BULK_TARGET_MISSING','BAD_REQUEST','NOT_FOUND','FORBIDDEN','UNSUPPORTED','OPERATION_REUSED'].includes(e.code||e.message)){
      const message='在庫の一括更新を保留しました。未反映の内容を確認してください。';
      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:'STOCK_BULK_CONFLICT',message};return ws});error=message;notify();return;
     }
     if(op.kind==='record-products-bulk'&&['BULK_CONFLICT','VERSION_CONFLICT','BAD_REQUEST','DUPLICATE','NOT_FOUND','FORBIDDEN','UNSUPPORTED','OPERATION_REUSED'].includes(e.code||e.message)){
      const message='一括登録の候補が変更されています。未反映の操作を保持しています。内容を確認してください。';
      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:'BULK_CONFLICT',message};return ws});error=message;notify();return;
     }
     if(e.code==='VERSION_CONFLICT'&&
       (op.kind==='record-update'||op.kind==='record-delete')){
      // A record update replaces every line. Rebasing it onto another
      // device's newer version would silently erase that device's edit.
      // Preserve the entire durable operation and stop until reviewed.
      const message='レシートが別の端末で変更されています。自動上書きを避けるため、この端末の未反映操作を保留しました。';
      await modify(ws=>{
       if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:'RECORD_CONFLICT',message};
       return ws;
      });
      error=message;notify();return;
     }
     if(e.code==='VERSION_CONFLICT'&&op.kind==='store-rename'){
      const message='店舗名が別の端末で変更されています。自動上書きを避けるため未反映の操作を保留しました。';
      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,message};return ws});error=message;notify();return;
     }
     if(e.code==='VERSION_CONFLICT'&&!op.migrated){
      try{await rebaseRejected(op);continue}
      catch(rebaseError){e=rebaseError}
     }
     const issue=missingProductIssue(op,workspace.base,e);
     if(issue){
      await modify(ws=>{
       if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,...issue};
       return ws;
      });
      error=issue.message;notify();return;
     }
     const permanent=new Set(['BAD_REQUEST','DUPLICATE','NOT_FOUND','FORBIDDEN',
      'OPERATION_REUSED','RECOVERY_CONFLICT','RECOVERY_REQUIRED','VERSION_CONFLICT_RETRY_LIMIT',
      'HOUSEHOLD_CHANGED','UNSUPPORTED','SCHEMA_CLIENT_UPDATE_REQUIRED','SCHEMA_CUTOVER_REQUIRED']);
     if(permanent.has(e.code||e.message)){
      if(['BAD_REQUEST','DUPLICATE','NOT_FOUND','FORBIDDEN',
          'OPERATION_REUSED','UNSUPPORTED'].includes(e.code)){
       // Definite server rejection: the operation cannot commit. Roll back its
       // optimistic projection, drop any dependent local-ID actions, then keep
       // processing unrelated queued operations.
       await modify(ws=>{
        const rejected=ws.queue[0];
        if(rejected?.id===op.id){
         ws.queue.shift();
         if(rejected.kind==='create')ws.queue=ws.queue.filter(q=>
          q.targetId!==rejected.clientId&&q.groupId!==rejected.clientId);
         if(rejected.kind==='product-create')ws.queue=ws.queue.filter(q=>
          q.targetId!==rejected.clientId&&
          !(q.kind==='record-create'&&q.items.some(i=>i.linked_product_id===rejected.clientId)));
         if(rejected.kind==='store-create')ws.queue=ws.queue.filter(q=>
          q.chainId!==rejected.clientId);
        }
        return ws;
       });
       error=e.message||e.code;notify();
       continue;
      }
      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:e.code||e.message,message:e.message||e.code};return ws});
      error=e.message||e.code;return;
     }
     error='送信を再試行します: '+(e.message||'通信エラー');notify();
     failureCount++;scheduleRetry();return;
    }
   }
   lastSync=Date.now();
   // One reconciliation after the entire queue is drained, never after each tap.
   return true;
  })();
  flushPromise=task;notify();
  task.finally(()=>{
   if(flushPromise===task)flushPromise=null;
   notify();
   if(!workspace.queue.length&&failureCount===0&&!reconciled)void load();
  }).catch(e=>{error=e.message||'同期に失敗しました';notify()});
  return task;
 }
 // Keep rejected whole-receipt edits/deletes in IndexedDB until the
 // user has copied the intent and explicitly chosen to discard it.
 function blockedReceiptChange(){
  const op=workspace.queue[0],blocked=workspace.blocked;
  if(!op||blocked?.id!==op.id||blocked.reason!=='RECORD_CONFLICT'||
     !['record-update','record-delete'].includes(op.kind))return null;
  const original=workspace.base?.records.find(r=>r.record_id===op.targetId);
  const store=workspace.base?.retail_chains.find(s=>s.chain_id===op.chainId);
  const kind=op.kind==='record-update'?'edit':'delete';
  const lines=[
   'くらしストック｜他の端末と競合した未反映の記録',
   '操作：'+(kind==='edit'?'レシートの編集':'レシートの削除'),
   'レシートID：'+op.targetId,
   '購入日：'+(op.date||original?.record_date||''),
   '店舗：'+(store?.canonical_name||op.chainId||'')
  ];
  if(kind==='edit'){
   lines.push('明細（この端末に保存されていた内容）：');
   (op.items||[]).forEach((line,i)=>lines.push(
    String(i+1)+'. '+(line.non_ocr_name||line.raw_name||'明細名なし')+
    '／数量 '+line.quantity+'／税込明細合計 '+line.line_total_tax_included+'円'+
    (line.linked_product_id?'／商品ID '+line.linked_product_id:'')+
    (line.product_name_candidate?'／商品名候補 '+line.product_name_candidate:'')
   ));
  }
  return {kind,recordId:op.targetId,text:lines.join('\n')};
 }
 async function discardBlockedReceipt(){
  await boot();
  const held=blockedReceiptChange();
  if(!held)throw Error('取り消せる競合レシートがありません');
  const oldId=workspace.queue[0].id;
  // Fetch first. If offline, leave both the original draft and queue intact.
  const latest=await fullSnapshot();
  await modify(ws=>{
   if(ws.queue[0]?.id!==oldId||ws.blocked?.id!==oldId||
      ws.blocked.reason!=='RECORD_CONFLICT'||
      ws.queue[0].targetId!==held.recordId)throw Error('QUEUE_CHANGED');
   if(ws.base&&ws.base.household_id!==latest.household_id)
    throw Error('HOUSEHOLD_CHANGED');
   ws.queue.shift();
   ws.blocked=null;
   ws.base=latest;
   return ws;
  });
  error='';lastSync=Date.now();notify();
  if(workspace.queue.length)void flush();
  return true;
 }

 // Review the ENTIRE queue as one unit: OCR aliases and receipts may
 // depend on a temporarily registered product, so a partial purge is unsafe.
 // A request persisted locally may already have been applied by Sheets.
 function pendingOperationReview(){
  if(!workspace.queue.length)return null;
  const snap=project();
  const itemLabel=id=>{
   const item=snap?.household_items.find(x=>x.household_item_id===id);
   return item?(item.name+(item.sub_name?'／'+item.sub_name:'')+(item.owner?'（'+({shared:'共通',kazumasa:'かずまさ',miyuu:'みゆう'}[item.owner]||'共通')+'）':'')):id||'未設定';
  };
  const productLabel=id=>snap?.products.find(x=>x.product_id===id)?.name||id||'紐付けなし';
  const storeLabel=id=>snap?.retail_chains.find(x=>x.chain_id===id)?.canonical_name||id||'不明';
  const lines=[];
  workspace.queue.forEach((op,i)=>{
   let title='',detail=[];
   const target=itemLabel(op.targetId);
   switch(op.kind){
    case 'create':title='日用品の追加：'+itemLabel(op.clientId);break;
    case 'edit':title='日用品の編集：'+target+' → '+op.name+(op.subName?'／'+op.subName:'');break;
    case 'toggle':case 'set-stock':title='在庫変更：'+target+' → '+(op.stock?'あり':'なし');break;
    case 'stock-bulk':title='在庫の一括更新';detail=op.entries.map(e=>itemLabel(e.targetId)+' → '+(e.stock?'あり':'なし'));break;
    case 'hide':title='日用品の'+(op.hidden?'非表示':'再表示')+'：'+target;break;
    case 'reorder':title='日用品の並び替え';detail=(op.household_item_ids||[]).map(itemLabel);break;
    case 'record-products-bulk':title='商品候補の一括登録';detail=op.entries.map(e=>e.name);break;
    case 'record-product-register':{
     title='商品・明細の一括登録：'+op.create.name;
     detail=['対象明細：'+op.entries.length+'件','日用品：'+itemLabel(op.create.groupId),'内容量：'+(op.create.quantity==null?'未設定':op.create.quantity+(op.create.unit||'')),...(op.alias?['読み取り名：'+(snap?.receipt_name_mappings.find(x=>x.receipt_name_id===op.alias.receiptNameId)?.ocr_name||op.alias.receiptNameId)]:[])];break;
    }
    case 'product-create':title='商品の追加：'+op.name;detail=[
     '紐付け先：'+itemLabel(op.groupId),
     '内容量：'+(op.quantity==null?'未設定':op.quantity+(op.unit||''))];break;
    case 'product-edit':title='商品の編集：'+productLabel(op.targetId)+' → '+op.name;break;
    case 'product-link':title='商品の紐付け変更：'+productLabel(op.targetId)+' → '+itemLabel(op.groupId);break;
    case 'product-reorder':title='登録商品の並び替え：'+itemLabel(op.groupId);
     detail=(op.product_ids||[]).map(productLabel);break;
    case 'store-create':title='店舗の追加：'+op.name;break;
    case 'store-delete':title='店舗の削除：'+storeLabel(op.chainId);break;
    case 'store-rename':title='店舗名の変更：'+op.previousName+' → '+op.name;break;
    case 'store-alias':title='店舗名の追加：'+storeLabel(op.chainId)+'／'+op.alias;break;
    case 'alias-create':title='読み取り名の追加：'+op.alias;
     detail=['店舗：'+storeLabel(op.chainId),'商品：'+productLabel(op.productId)];break;
    case 'alias-link':title='読み取り名の紐付け変更：'+(snap?.receipt_name_mappings.find(x=>x.receipt_name_id===op.receiptNameId)?.ocr_name||op.receiptNameId);
     detail=['商品：'+productLabel(op.productId)];break;
    case 'record-create':case 'record-update':case 'record-delete':{
     const r=workspace.base?.records.find(x=>x.record_id===(op.targetId||op.clientId))||
      snap?.records.find(x=>x.record_id===(op.targetId||op.clientId));
     title=(op.kind==='record-create'?'レシート・値札の登録':
      op.kind==='record-update'?'レシート・値札の編集':'レシート・値札の削除')+
      '：'+(op.date||r?.record_date||'日付不明')+'／'+storeLabel(op.chainId||r?.chain_id);
     const rows=op.items||((op.kind==='record-delete')?
      (workspace.base?.record_items||[]).filter(x=>x.record_id===op.targetId):[]);
     detail=rows.map(line=>(line.non_ocr_name||line.raw_name||line.product_name_candidate||
       snap?.receipt_name_mappings.find(a=>a.receipt_name_id===line.receipt_name_id)?.ocr_name||'商品名なし')+
      '／'+(line.quantity??'?')+'点／'+(line.line_total_tax_included??'?')+'円');
     if(op.newProducts){detail=[...(op.newStore?['新規店舗：'+op.newStore.name]:[]),...op.newProducts.map(p=>'新規商品：'+p.name),...detail];}
     if(!detail.length)detail=['明細なし'];break;
    }
    case 'legacy':title='以前の保存操作：'+(op.request?.action||'種類不明');break;
    default:title='操作：'+op.kind;
   }
   lines.push((i+1)+'. '+title);
   detail.forEach(d=>lines.push('　'+d));
  });
  const mayHaveReachedServer=workspace.queue.some(op=>!!op.request);
  return {count:workspace.queue.length,
   signature:JSON.stringify({queue:workspace.queue,blocked:workspace.blocked}),
   text:lines.join('\n'),
   warning:mayHaveReachedServer?
    '送信済みの可能性がある操作を含みます。Google Sheetsに反映済みの変更は、この操作では取り消せません。':
    'Google Sheetsへの送信前の操作です。',
   mayHaveReachedServer};
 }
 function beginPendingOperationReview(){
  pendingDiscardReviewActive=true;
  return pendingOperationReview();
 }
 function endPendingOperationReview(){
  pendingDiscardReviewActive=false;
  if(workspace.queue.length&&!workspace.blocked)void flush();
 }
 async function discardPendingOperations(signature){
  await boot();
  if(!pendingDiscardReviewActive)throw Error('破棄内容を確認し直してください');
  // An active local request cannot be cancelled safely.
  if(flushPromise)throw Error('同期処理中です。完了後にもう一度確認してください');
  await modify(ws=>{
   if(!ws.queue.length||!signature||
      JSON.stringify({queue:ws.queue,blocked:ws.blocked})!==signature)
    throw Error('未反映の操作が変わりました。内容を確認し直してください');
   ws.queue=[];ws.blocked=null;
   return ws;
  });
  clearTimeout(retryTimer);retryTimer=null;retryMs=3000;
  error='';failureCount=0;
  pendingDiscardReviewActive=false;
  // Refresh independently; failure/offline state cannot revive the local queue.
  void load();
  return true;
 }

 async function retry(){
  await boot();
  if(pendingDiscardReviewActive||!retryableBlock(workspace.blocked))return false;
  if(workspace.blocked){
   await modify(ws=>{
    if(retryableBlock(ws.blocked)&&ws.queue[0]?.id===ws.blocked?.id)ws.blocked=null;
    return ws;
   });
   if(workspace.blocked)return false;
  }
  clearTimeout(retryTimer);retryTimer=null;retryMs=3000;failureCount=0;
  error='';notify();
  return workspace.queue.length?flush():load();
 }
 function itemsOf(data){
  return (data?.household_items||[]).filter(x=>!x.deleted_at).map(x=>({
   id:x.household_item_id,name:itemName(x.name,x.sub_name),...(data.owner_enabled===true?{owner:x.owner||'shared'}:{}),
   inStock:toBoolean(x.in_stock),hidden:toBoolean(x.is_hidden),
   order:Number(x.sort_order)||0,version:Number(x.version)
  }));
 }
 // The normal bootstrap may ask GAS to maintain unused products. No
 // product/reference analysis, product IDs or deletion operations originate
 // here. Read the workspace and persisted draft together to defer cleanup
 // if this device has work in progress.
 let cleanupGuard=()=>false;
 function setCleanupGuard(guard){cleanupGuard=typeof guard==='function'?guard:()=>false;}
 async function mayRequestCleanup(){
  if(!cleanupGuard()||workspace.queue.length||workspace.blocked||flushPromise||pendingDiscardReviewActive)return false;
  const db=await openDatabase();
  return new Promise(resolve=>{
   const tx=db.transaction(STORE,'readonly'),st=tx.objectStore(STORE);
   const ws=st.get(KEY),draft=st.get(RECEIPT_DRAFT_KEY);
   tx.oncomplete=()=>resolve(!!window.document&&cleanupGuard()&&
    !workspace.queue.length&&!workspace.blocked&&!flushPromise&&!pendingDiscardReviewActive&&
    Array.isArray(ws.result?.queue)&&!ws.result.queue.length&&!ws.result.blocked&&!draft.result?.draft);
   tx.onabort=()=>resolve(false);
   tx.onerror=()=>resolve(false);
  });
 }
 function catalogueOf(data){
  const receiptNameMappings=(data?.receipt_name_mappings||[]).map(a=>({
   receiptNameId:a.receipt_name_id,productId:a.auto_match_product_id||'',chainId:a.chain_id,
   normalizedReceiptName:a.normalized_receipt_name,ocrName:a.ocr_name||a.normalized_receipt_name,
   version:Number(a.version)
  }));
  const aliases=value=>{
   if(Array.isArray(value))return value.filter(x=>typeof x==='string');
   try{const parsed=JSON.parse(value||'[]');
     if(Array.isArray(parsed))return parsed.filter(x=>typeof x==='string')}
   catch(_){}
   return String(value||'').split(/[,、\n]/).map(x=>x.trim()).filter(Boolean);
  };
  return {receiptNameMappings,products:(data?.products||[]).map(p=>({
   id:p.product_id,name:p.name,packageQuantity:p.package_quantity===''?null:p.package_quantity,
   packageUnit:p.package_unit||null,householdItemId:p.household_item_id||null,
   householdItemOrder:p.household_item_order===''?null:Number(p.household_item_order),
   version:Number(p.version),aliases:receiptNameMappings.filter(a=>a.productId===p.product_id)
    .map(a=>a.normalizedReceiptName)
  })),chains:(data?.retail_chains||[]).map(s=>({id:s.chain_id,name:s.canonical_name,
   aliases:aliases(s.aliases),deletedAt:s.deleted_at||''}))};
 }
 const kick=()=>{
  boot().then(()=>{
   if(workspace.queue.length)void flush();
   else void load();
  }).catch(e=>{error=e.message||'端末内の保存領域を開けません';notify()});
 };
 window.KurashiLive={state,load,save,saveRecord,updateRecord,deleteRecord,linkRecordItem,registerReceiptItemProduct,
  previewBulkReceiptProducts,bulkRegisterReceiptProducts,receiptProductKey,setCleanupGuard,
  resolveHouseholdItemId:id=>workspace.householdItemIdMap?.[id]||id,
  resolveRecordId:id=>workspace.recordIdMap?.[id]||id,
  resolveRecordItemId:id=>workspace.recordItemIdMap?.[id]||id,blockedReceiptChange,discardBlockedReceipt,blockedProductChange,resolveBlockedProduct,refreshBlockedProducts,pendingOperationReview,beginPendingOperationReview,endPendingOperationReview,discardPendingOperations,confirmedProductId,learnAliases,linkAlias,learnStoreAlias,
  saveReceiptDraft,loadReceiptDraft,saveReceiptScanPhotos,loadReceiptScanPhotos,saveOcrCorrections,loadOcrCorrections,toggleStock,setItemsInStock,reorderItems,reorderProducts,retry,
  subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},itemsOf,catalogueOf};
 window.addEventListener('online',kick);
 window.addEventListener('pageshow',kick);
 document.addEventListener('DOMContentLoaded',kick);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)kick()});
 if(document.readyState==='complete')kick();
})();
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
