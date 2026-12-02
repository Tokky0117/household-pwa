/**
 * くらしストック - 新しい家庭データ用の最小API（初期段階）
 * 新規GASの Setup.gs と同じプロジェクトに配置する。
 * 対応: bootstrap / item.* / product.* / product.reorder / store.create
 *       record.create / record.update / record.delete / record.item.link / alias.upsert
 *       store.alias.upsert (existing retail_chains.aliases), optional product.household_item_id
 * レシート親・明細の複数行更新と商品別名は既存操作ジャーナルで保存・再送復旧する。
 * 商品の並び替えは、関連商品の更新前に全行を処理履歴へ記録してから実行する。
 */
// Temporary shared household mode. To restore sign-in, change to 'google'.
// This temporarily allows anyone with the endpoint URL to read/write.
const KURASHI_AUTH_MODE = 'temporary-household';
let kurashiRequestVersion_=null;
function kurashiSchemaVersion_(){return String(PropertiesService.getScriptProperties().getProperty('KURASHI_SCHEMA_VERSION')||'')}
function kurashiSchemaForVersion_(version){
  if(String(version)==='1')return KURASHI_NEW_SCHEMA;
  if(String(version)==='2')return KURASHI_SCHEMA_V2;
  kurashiFail_('SCHEMA_CUTOVER_REQUIRED','データ構造の切替中です');
}
function kurashiSchema_(){return kurashiSchemaForVersion_(kurashiSchemaVersion_())}
function kurashiIsV2_(){return kurashiSchemaVersion_()==='2'}
function kurashiReplay_(table,plan){
  if(!kurashiIsV2_())return kurashiPublic_(plan);
  const result={...plan};
  const convert=row=>{
    const value=table==='household_items'?{...row,name:String(row.name)+(row.sub_name?' ／ '+row.sub_name:'')}:row;
    return Object.fromEntries(kurashiSchema_()[table].filter(k=>Object.prototype.hasOwnProperty.call(value,k)).map(k=>[k,value[k]]));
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
    if(input.action!=='bootstrap')kurashiRequestVersion_=String(input.schema_version??'1');
    if(kurashiIsV2_()&&Number(input.client_schema_version)!==2)
      kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','アプリを更新してください。未反映の操作は保持されています');
    const token = String(input.id_token || '');
    if(kurashiIsV2_()&&KURASHI_AUTH_MODE!=='temporary-household')kurashiFail_('CONFIG_REQUIRED','v2の認証方式を確認してください');
    const user = KURASHI_AUTH_MODE === 'temporary-household'
      ? kurashiTemporaryHousehold_()
      : KURASHI_AUTH_MODE === 'google'
        ? kurashiAuthenticate_(token)
        : kurashiFail_('CONFIG_REQUIRED','認証設定が不正です');
    const action = String(input.action || '');
    const payload = input.payload === undefined ? {} : input.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      kurashiFail_('BAD_REQUEST','入力内容が不正です');
    if (action === 'bootstrap')
      return kurashiReply_({ok:true,data:kurashiBootstrap_(user)});
    if (action === 'item.create' || action === 'item.update')
      return kurashiReply_({ok:true,data:kurashiSaveItem_(user,action,payload,input.operation_id)});
    if (action === 'item.reorder')
      return kurashiReply_({ok:true,data:kurashiReorderItems_(user,payload,input.operation_id)});
    if (action === 'product.create' || action === 'product.update')
      return kurashiReply_({ok:true,data:kurashiSaveProduct_(user,action,payload,input.operation_id)});
    if (action === 'product.reorder')
      return kurashiReply_({ok:true,data:kurashiReorderProducts_(user,payload,input.operation_id)});
    if (action === 'store.delete')
      return kurashiReply_({ok:true,data:kurashiDeleteStore_(user,payload,input.operation_id)});
    if (action === 'store.rename')
      return kurashiReply_({ok:true,data:kurashiRenameStore_(user,payload,input.operation_id)});
    if (action === 'store.create')
      return kurashiReply_({ok:true,data:kurashiCreateStore_(user,payload,input.operation_id)});
    if (action === 'record.create')
      return kurashiReply_({ok:true,data:kurashiCreateRecord_(user,payload,input.operation_id)});
    if (action === 'record.item.link')
      return kurashiReply_({ok:true,data:kurashiLinkRecordItem_(user,payload,input.operation_id)});
    if (action === 'record.update' || action === 'record.delete')
      return kurashiReply_({ok:true,data:kurashiMutateRecord_(user,action,payload,input.operation_id)});
    if (action === 'alias.upsert')
      return kurashiReply_({ok:true,data:kurashiUpsertAlias_(user,payload,input.operation_id)});
    if (action === 'alias.link')
      return kurashiReply_({ok:true,data:kurashiLinkAlias_(user,payload,input.operation_id)});
    if (action === 'store.alias.upsert')
      return kurashiReply_({ok:true,data:kurashiUpsertStoreAlias_(user,payload,input.operation_id)});
    kurashiFail_('UNSUPPORTED','未対応の操作です');
  } catch (err) {
    return kurashiReply_({ok:false,error:{
      code:err && err.kurashiCode || 'SERVER_ERROR',
      message:err && err.kurashiCode ? err.message : '処理できませんでした'
    }});
  }finally{kurashiRequestVersion_=null}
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

function kurashiAuthenticate_(idToken) {
  if (!idToken || idToken.length > 8192 || idToken.split('.').length !== 3)
    kurashiFail_('UNAUTHORIZED','Googleログインが必要です');
  const clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (!clientId) kurashiFail_('CONFIG_REQUIRED','Google認証の設定が未完了です');
  // Server-to-Google verification: never send this token to a third-party server,
  // log it, or attach it to a client-facing URL.
  let response;
  try {
    response = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
      {muteHttpExceptions:true,followRedirects:false});
  } catch (_) {
    kurashiFail_('AUTH_UNAVAILABLE','Google認証を確認できません');
  }
  if (response.getResponseCode() !== 200)
    kurashiFail_('UNAUTHORIZED','Googleログインを確認できません');
  let claims;
  try { claims = JSON.parse(response.getContentText()); }
  catch (_) { kurashiFail_('UNAUTHORIZED','Googleログインを確認できません'); }
  if (claims.aud !== clientId ||
      !['accounts.google.com','https://accounts.google.com'].includes(claims.iss) ||
      !/^[0-9]+$/.test(String(claims.sub || '')) ||
      Number(claims.exp) <= Math.floor(Date.now() / 1000))
    kurashiFail_('UNAUTHORIZED','Googleログインを確認できません');
  const book = kurashiBook_();
  let matches = kurashiRows_('users',book).filter(x=>
    String(x.value.auth_subject) === String(claims.sub));
  // The two household accounts are approved by the owner using a script
  // property; their Google-verified emails are used ONLY for initial binding.
  // Subsequent requests authenticate using immutable Google "sub".
  if (matches.length === 0) {
    const email=String(claims.email||'').toLowerCase();
    const approved=String(PropertiesService.getScriptProperties()
      .getProperty('HOUSEHOLD_MEMBER_EMAILS')||'').split(',')
      .map(s=>s.trim().toLowerCase()).filter(Boolean);
    if (approved.length<1 || approved.length>2 || new Set(approved).size!==approved.length ||
        !email || !approved.includes(email) ||
        (claims.email_verified!==true && claims.email_verified!=='true'))
      kurashiFail_('FORBIDDEN','この家庭にはアクセスできません');
    const lock=LockService.getScriptLock();
    if (!lock.tryLock(20000)) kurashiFail_('BUSY','ログインが混み合っています');
    try {
      const users=kurashiRows_('users',book);
      if (users.some(x=>String(x.value.auth_subject)===String(claims.sub))) {
        matches=users.filter(x=>String(x.value.auth_subject)===String(claims.sub));
      } else {
        if (users.length>=approved.length || users.some(x=>String(x.value.user_id)==='')) 
          kurashiFail_('FORBIDDEN','利用者の登録を確認できません');
        const homes=kurashiRows_('households',book);
        if (homes.length!==1 || !homes[0].value.household_id)
          kurashiFail_('FORBIDDEN','家庭の設定が不正です');
        const value={user_id:'user-'+Utilities.getUuid(),
          household_id:String(homes[0].value.household_id),
          display_name:'利用者',auth_subject:String(claims.sub)};
        kurashiAppend_('users',value,book);
        matches=[{value:value}];
      }
    } finally { lock.releaseLock(); }
  }
  if (matches.length !== 1)
    kurashiFail_('FORBIDDEN','この家庭にはアクセスできません');
  const member = matches[0].value;
  if (!member.user_id || !member.household_id)
    kurashiFail_('FORBIDDEN','家庭の設定が不正です');
  const households = kurashiRows_('households',book).filter(x=>
    String(x.value.household_id) === String(member.household_id));
  if (households.length !== 1)
    kurashiFail_('FORBIDDEN','家庭の設定が不正です');
  return {book:book, householdId:String(member.household_id),userId:String(member.user_id)};
}

// Idempotent trial-only transition from the validated 11-sheet v0.93 schema.
// No rows are cleared. The old branch_name column is dropped only when empty.
const KURASHI_PRENAME_SCHEMA={
 retail_chains:{old:'stores',headers:['chain_id','household_id','canonical_name','normalized_name','aliases','version','updated_at']},
 household_items:{old:'item_groups',headers:['item_group_id','household_id','category_id','name','normalized_name','in_stock','sort_order','is_hidden','version','created_at','updated_at','deleted_at','sub_name']},
 products:{old:'products',headers:['product_id','household_id','item_group_id','name','normalized_name','package_quantity','package_unit','item_group_order','version','created_at','updated_at','deleted_at']},
 receipt_name_mappings:{old:'product_aliases',headers:['alias_id','product_id','chain_id','normalized_alias','version','updated_at','ocr_name']},
 records:{old:'records',headers:['record_id','household_id','record_type','chain_id','branch_name','record_date','created_at','updated_at','version','deleted_at']},
 record_items:{old:'record_items',headers:['record_item_id','record_id','line_order','product_id','quantity','amount_tax_included','created_at','updated_at','version','deleted_at','alias_id','confirmed_name','suggested_product_name','suggestion_kind']}
};
// Earlier trial workbooks still have 12 sheets / obsolete receipt columns.
// This stage must finish before the v94 naming transition. Never called by doPost.
const KURASHI_PRE_SIMPLIFICATION_SCHEMA={
 records:['record_id','household_id','record_type','chain_id','branch_name','raw_store_name','record_date','created_at','updated_at','version','deleted_at'],
 record_items:['record_item_id','record_id','line_order','raw_name','product_id','quantity','amount_tax_included','category_id','price_eligible','created_at','updated_at','version','deleted_at','alias_id','confirmed_name','inferred_name','suggested_product_name','suggestion_kind'],
 receipt_rules:['rule_id','chain_id','pattern','priority','enabled','version','updated_at']
};
const KURASHI_TRIAL_REMOVE_COLUMNS={
 records:['raw_store_name'],
 record_items:['raw_name','category_id','price_eligible','inferred_name']
};
function kurashiTrialLegacyReceiptCutover_(book,options={}){
 const oldTables=['households','users','categories','stores','item_groups',
  'products','product_aliases','records','record_items','change_log','processed_operations'];
 const actual=book.getSheets().map(x=>x.getName()).sort();
 const expected=oldTables.slice().sort();
 const withRules=oldTables.concat('receipt_rules').sort();
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 // A fully/partially renamed 11-sheet workbook is checked by the next phase.
 if(!same(actual,expected)&&!same(actual,withRules)){
  if(!book.getSheetByName('receipt_rules')&&actual.length===11)return options.dryRun?[]:false;
  kurashiFail_('SCHEMA_ERROR','試作の12→11整理対象とシート構成が一致しません');
 }
 const jobs=[];
 for(const name of ['records','record_items']){
  const sheet=book.getSheetByName(name);
  const heads=sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
  const original=KURASHI_PRE_SIMPLIFICATION_SCHEMA[name];
  const removable=KURASHI_TRIAL_REMOVE_COLUMNS[name];
  const missing=removable.filter(k=>!heads.includes(k));
  const expectedHeads=original.filter(k=>!missing.includes(k));
  if(!same(heads,expectedHeads))
   kurashiFail_('SCHEMA_ERROR',name+'に予期しない列・見出しがあります');
  const pending=removable.filter(k=>heads.includes(k));
  if(pending.length)jobs.push({name,columns:pending});
 }
 const rules=book.getSheetByName('receipt_rules');
 if(rules){
  const heads=rules.getRange(1,1,1,rules.getLastColumn()).getValues()[0];
  if(!same(heads,KURASHI_PRE_SIMPLIFICATION_SCHEMA.receipt_rules)||rules.getLastRow()>1)
   kurashiFail_('SCHEMA_ERROR','削除前のreceipt_rulesには予期しない見出しまたはデータがあります');
  jobs.push({name:'receipt_rules',deleteSheet:true});
 }
 if(jobs.length){
  const journal=book.getSheetByName('processed_operations');
  const head=journal.getRange(1,1,1,journal.getLastColumn()).getValues()[0];
  if(!same(head,KURASHI_NEW_SCHEMA.processed_operations))
   kurashiFail_('SCHEMA_ERROR','操作履歴の見出しが一致しません');
  const count=journal.getLastRow()-1;
  if(count>0)for(const row of journal.getRange(2,4,count,1).getValues()){
   let state;
   try{state=JSON.parse(String(row[0]||''))}
   catch(_){kurashiFail_('RECOVERY_CONFLICT','操作履歴を確認できません')}
   if(state?.status==='prepared')kurashiFail_('RECOVERY_REQUIRED','保存途中の操作があります');
  }
  const masters=['households','users','categories','stores','item_groups','products','product_aliases','change_log'];
  for(const name of masters){
   const sheet=book.getSheetByName(name);
   const expected=KURASHI_PRENAME_SCHEMA[name==='stores'?'retail_chains':
    name==='item_groups'?'household_items':name==='product_aliases'?'receipt_name_mappings':name]?.headers||
    KURASHI_NEW_SCHEMA[name];
   const heads=sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
   if(!same(heads,expected))kurashiFail_('SCHEMA_ERROR',name+'の見出しを確認できません');
  }
  const recordSheet=book.getSheetByName('records');
  const branchCol=recordSheet.getRange(1,1,1,recordSheet.getLastColumn()).getValues()[0].indexOf('branch_name')+1;
  const rows=recordSheet.getLastRow()-1;
  if(rows>0&&recordSheet.getRange(2,branchCol,rows,1).getValues().some(x=>String(x[0]||'').trim()))
   kurashiFail_('SCHEMA_ERROR','保存済み支店名があるため削除を保留しました');
 }
 if(options.dryRun)return jobs.map(job=>({table:job.name,columns:job.columns||[],deleteSheet:!!job.deleteSheet}));
 for(const job of jobs){
  if(job.deleteSheet){book.deleteSheet(book.getSheetByName(job.name));continue}
  const sheet=book.getSheetByName(job.name);
  const heads=sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
  const indexes=job.columns.map(x=>heads.indexOf(x)+1).sort((a,b)=>b-a);
  for(const c of indexes)sheet.deleteColumn(c);
 }
 return !!jobs.length;
}

function kurashiEnsureTrialNaming_(book,options={}){
 // Fail closed before any write unless the entire workbook has exactly the
 // expected eleven v46/v94 tables. The legacy 12-table cleanup is separate.
 const expectedNames=Object.keys(KURASHI_NEW_SCHEMA).map(name=>{
  const old=KURASHI_PRENAME_SCHEMA[name];
  return old&&old.old!==name&&book.getSheetByName(old.old)?old.old:name;
 }).sort();
 const actualNames=book.getSheets().map(sheet=>sheet.getName()).sort();
 if(JSON.stringify(actualNames)!==JSON.stringify(expectedNames))
  kurashiFail_('SCHEMA_ERROR','11シート構成が一致しません。先に旧スキーマ整理を確認してください');
 for(const name of Object.keys(KURASHI_NEW_SCHEMA)){
  const spec=KURASHI_PRENAME_SCHEMA[name];
  const sheet=book.getSheetByName(spec&&book.getSheetByName(spec.old)?spec.old:name);
  if(!sheet)kurashiFail_('SCHEMA_ERROR',name+'がありません');
  const expected=KURASHI_NEW_SCHEMA[name],old=spec?.headers;
  const last=sheet.getLastColumn();
  const allowedLengths=old?[old.length,expected.length]:[expected.length];
  if(!allowedLengths.includes(last))
   kurashiFail_('SCHEMA_ERROR',name+'に予期しない追加列があります');
  if(!spec){
   const actual=sheet.getRange(1,1,1,last).getValues()[0];
   if(JSON.stringify(actual)!==JSON.stringify(expected))
    kurashiFail_('SCHEMA_ERROR',name+'の見出しが一致しません');
  }
 }
 const keys=Object.keys(KURASHI_PRENAME_SCHEMA),jobs=[];
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 for(const name of keys){
  const old=KURASHI_PRENAME_SCHEMA[name],oldSheet=old.old!==name?book.getSheetByName(old.old):null;
  const newSheet=book.getSheetByName(name);
  if(oldSheet&&newSheet||!oldSheet&&!newSheet)
   kurashiFail_('SCHEMA_ERROR','名前変更前のシート構成を特定できません');
  const sheet=oldSheet||newSheet,target=KURASHI_NEW_SCHEMA[name];
  const current=sheet.getRange(1,1,1,Math.max(old.headers.length,target.length)).getValues()[0];
  const oldHeaders=current.slice(0,old.headers.length);
  const newHeaders=current.slice(0,target.length);
  if(same(newHeaders,target)&&current.slice(target.length).every(x=>x==='')){
   if(oldSheet)jobs.push({sheet,name,renameOnly:true});
   continue;
  }
  if(!same(oldHeaders,old.headers)||current.slice(old.headers.length).some(x=>x!==''))
   kurashiFail_('SCHEMA_ERROR',name+'に未知の列構成があります');
  if(name==='records'){
   const count=sheet.getLastRow()-1;
   if(count>0&&sheet.getRange(2,5,count,1).getValues().some(row=>String(row[0]||'').trim()))
    kurashiFail_('SCHEMA_ERROR','保存済み支店名があるため削除せず停止しました');
  }
  jobs.push({sheet,name,renameOnly:false});
 }
 if(!jobs.length)return options.dryRun?[]:false;
 // Never alter a workbook with a half-prepared durable operation.
 const journal=book.getSheetByName('processed_operations');
 if(!journal)kurashiFail_('SCHEMA_ERROR','操作履歴シートがありません');
 const count=journal.getLastRow()-1;
 if(count>0){
  for(const row of journal.getRange(2,4,count,1).getValues()){
   let state;
   try{state=JSON.parse(String(row[0]||''))}
   catch(_){kurashiFail_('RECOVERY_CONFLICT','操作履歴を確認できません')}
   if(state?.status==='prepared')
    kurashiFail_('RECOVERY_REQUIRED','保存途中の操作があるため移行を保留しました');
  }
 }
 if(options.dryRun)return jobs.map(job=>({table:job.name,rename:KURASHI_PRENAME_SCHEMA[job.name].old!==job.name,headers:!job.renameOnly}));
 for(const job of jobs){
  const old=KURASHI_PRENAME_SCHEMA[job.name];
  if(old.old!==job.name)job.sheet.setName(job.name);
  if(job.renameOnly)continue;
  if(job.name==='records')job.sheet.deleteColumn(5);
  const target=KURASHI_NEW_SCHEMA[job.name];
  job.sheet.getRange(1,1,1,target.length).setValues([target]);
 }
 return true;
}
// Trial migration functions are callable only by an authenticated Apps
// Script API execution or by the owner in the script editor. Never via doPost.
// The dedicated GitHub Action verifies the exact trial script before executing.
function kurashiTrialNamingBook_(){
 const props=PropertiesService.getScriptProperties();
 const id=props.getProperty('SPREADSHEET_ID');
 if(!id||id!==props.getProperty('KURASHI_NEW_WORKBOOK_ID')||
    props.getProperty('KURASHI_SCHEMA_VERSION')!=='1')
   throw Error('試作シートIDを確認してください。命名切替は実行しません');
 return SpreadsheetApp.openById(id);
}
function kurashiTrialNamingPreflight(){
 const book=kurashiTrialNamingBook_();
 const legacy=kurashiTrialLegacyReceiptCutover_(book,{dryRun:true});
 const plan=legacy.length?[]:kurashiEnsureTrialNaming_(book,{dryRun:true});
 const report={status:legacy.length?'READY_AFTER_USER_CHECK':plan.length?'READY_AFTER_USER_CHECK':'ALREADY_COMPLETE',
  stage:legacy.length?'legacy_12_to_11':plan.length?'v94_names':'complete',
  changes:legacy.length?legacy:plan};
 console.log(JSON.stringify(report));
 return report;
}
function kurashiApplyTrialNamingCutover(){
 const props=PropertiesService.getScriptProperties();
 if(props.getProperty('KURASHI_TRIAL_NAMING_APPROVAL')!=='APPLY_TRIAL_SCHEMA')
  throw Error('明示的な試作スキーマ切替承認がありません。変更しません');
 return kurashiTrialNamingCutoverCore_();
}
// Only an authenticated Apps Script API execution in the verified NEW script
// may run these CI entrypoints. The public web-app dispatch never exposes them.
function kurashiTrialNamingPreflightForCi(){
 return JSON.stringify(kurashiTrialNamingPreflight());
}
function kurashiApplyTrialNamingCutoverForCi(approval){
 if(approval!=='APPLY_TRIAL_SCHEMA')
  throw Error('明示的な移行承認がありません');
 return JSON.stringify(kurashiTrialNamingCutoverCore_());
}
function kurashiTrialNamingCutoverCore_(){
 const lock=LockService.getScriptLock();
 lock.waitLock(30000);
 try{
  const book=kurashiTrialNamingBook_();
  const legacy=kurashiTrialLegacyReceiptCutover_(book,{dryRun:true});
  const plan=legacy.length?[]:kurashiEnsureTrialNaming_(book,{dryRun:true});
  if(!legacy.length&&!plan.length)return {status:'ALREADY_COMPLETE'};
  const backupName='くらしストック_試作_スキーマ変更前_'+Utilities.formatDate(new Date(),'Asia/Tokyo','yyyyMMdd_HHmmss');
  // SpreadsheetApp uses the existing Sheets authorization; no Drive API
  // connector or expanded Drive scope is needed to copy all worksheet data.
  const backup=SpreadsheetApp.create(backupName);
  if(!backup||!backup.getId())throw Error('バックアップ用Sheetsを作成できません');
  const placeholder=backup.getSheets()[0];
  for(const source of book.getSheets()){
   const copy=source.copyTo(backup);
   copy.setName(source.getName());
   if(copy.getLastRow()!==source.getLastRow()||
      copy.getLastColumn()!==source.getLastColumn())
    throw Error('バックアップの行数・列数が一致しません。変更しません');
   const last=source.getLastRow(),width=source.getLastColumn();
   if(last>0&&width>0){
    const a=source.getRange(1,1,last,width).getValues();
    const b=copy.getRange(1,1,last,width).getValues();
    if(JSON.stringify(a)!==JSON.stringify(b))
     throw Error('バックアップのデータが一致しません。変更しません');
   }
  }
  if(placeholder)backup.deleteSheet(placeholder);
  if(backup.getSheets().length!==book.getSheets().length)
   throw Error('バックアップのシート数が一致しません。変更しません');
  // Every stage revalidates the sheet headers before writing.
  if(legacy.length)kurashiTrialLegacyReceiptCutover_(book);
  kurashiEnsureTrialNaming_(book);
  if(kurashiTrialLegacyReceiptCutover_(book,{dryRun:true}).length||
     kurashiEnsureTrialNaming_(book,{dryRun:true}).length)
   throw Error('スキーマ移行が未完了です。バックアップを確認してください');
  const result={status:'SCHEMA_NAMING_UPDATED_11_TABLES',backupCreated:true};
  console.log(JSON.stringify(result));
  return result;
 }finally{lock.releaseLock()}
}
function kurashiBook_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  if (!id || id !== props.getProperty('KURASHI_NEW_WORKBOOK_ID'))
    kurashiFail_('CONFIG_REQUIRED','新しいSheetの初期設定が未完了です');
  const version=kurashiSchemaVersion_();
  kurashiSchemaForVersion_(version);
  if(kurashiRequestVersion_!==null&&kurashiRequestVersion_!==version)
    kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','データ構造が変更されました。未反映の操作を保持したまま停止しました');
  const book=SpreadsheetApp.openById(id);
  if(version==='2'&&(book.getSheetByName('users')||book.getSheetByName('categories')))
    kurashiFail_('SCHEMA_ERROR','旧シートが残っています');
  // Never alter persistent Sheets as a side effect of an API read or save.
  if(['retail_chains','household_items','receipt_name_mappings'].some(name=>!book.getSheetByName(name)))
    kurashiFail_('SCHEMA_CUTOVER_REQUIRED','試作Sheetsの命名切替が未完了です。切替中は利用を停止してください');
  return book;
}
function kurashiSheet_(name,book) {
  const headers=kurashiSchema_()[name],sheet=book.getSheetByName(name);
  if(!headers||!sheet)kurashiFail_('SCHEMA_ERROR','保存先のシート構成が不正です');
  // A schema change is an explicit owner-run migration, never an API side effect.
  if(sheet.getMaxColumns()<headers.length||sheet.getLastColumn()!==headers.length||
     JSON.stringify(sheet.getRange(1,1,1,headers.length).getValues()[0])!==JSON.stringify(headers))
    kurashiFail_('SCHEMA_ERROR','保存先の列構成が不正です');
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
function kurashiRows_(name,book) {
  const sheet=kurashiSheet_(name,book),headers=kurashiSchema_()[name];
  const n=sheet.getLastRow()-1;
  if (n<=0) return [];
  return sheet.getRange(2,1,n,headers.length).getValues()
    .map((values,i)=>({row:i+2,value:Object.fromEntries(
      headers.map((key,j)=>[key,kurashiCellValue_(name,key,values[j],book)]))}));
}
// Prevent Sheets from coercing calendar days or timestamps on every write.
function kurashiTextDateColumns_(name,sheet,row,count){
  kurashiSchema_()[name].forEach((key,i)=>{
    if((name==='records'&&key==='record_date')||
       ['created_at','updated_at','deleted_at','occurred_at','processed_at'].includes(key))
      sheet.getRange(row,i+1,count,1).setNumberFormat('@');
  });
}
function kurashiAppend_(name,entry,book) {
  const sheet=kurashiSheet_(name,book),headers=kurashiSchema_()[name];
  const row=sheet.getLastRow()+1;
  kurashiTextDateColumns_(name,sheet,row,1);
  sheet.getRange(row,1,1,headers.length)
    .setValues([headers.map(k=>entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book))]);
}
function kurashiReplace_(name,row,entry,book) {
  const sheet=kurashiSheet_(name,book),headers=kurashiSchema_()[name];
  kurashiTextDateColumns_(name,sheet,row,1);
  sheet.getRange(row,1,1,headers.length)
    .setValues([headers.map(k=>entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book))]);
}
function kurashiPublic_(obj) {
  return JSON.parse(JSON.stringify(obj));
}
function kurashiSequence_(hid,book) {
  return kurashiRows_('change_log',book)
    .filter(x=>String(x.value.household_id)===hid)
    .reduce((n,x)=>Math.max(n,Number(x.value.sequence_no)||0),0);
}
function kurashiBootstrap_(user) {
  const book=user.book,hid=user.householdId;
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(20000)) kurashiFail_('BUSY','読み込みが混み合っています');
  try {
    const pending=kurashiRows_('processed_operations',book)
      .filter(x=>String(x.value.household_id)===hid)
      .some(x=>{
        let state;
        try {state=JSON.parse(String(x.value.result));}
        catch (_) {kurashiFail_('RECOVERY_CONFLICT','保存履歴を確認できません');}
        return state.status==='prepared';
      });
    if (pending) kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    Object.keys(kurashiSchema_()).forEach(name=>kurashiSheet_(name,book));
    if(!kurashiIsV2_())kurashiEnsureCategories_(book);
    // Workbook title is owner-managed. Bootstrap must never
    // relabel an existing production workbook as a trial workbook.
    return {
      household_id:hid,
      household_flat_ready:PropertiesService.getScriptProperties().getProperty('KURASHI_HOUSEHOLD_FLAT_READY')==='yes',
      schema_version:Number(kurashiSchemaVersion_()),
      supported_schema_versions:[1,2],
      ...(!kurashiIsV2_()?{categories:kurashiRows_('categories',book).map(x=>kurashiPublic_(x.value))}:{}),
      household_items:kurashiRows_('household_items',book)
        .filter(x=>String(x.value.household_id)===hid)
        .map(x=>kurashiPublic_(x.value)),
      products:kurashiRows_('products',book)
        .filter(x=>String(x.value.household_id)===hid && !x.value.deleted_at)
        .map(x=>kurashiPublic_(x.value)),
      retail_chains:kurashiRows_('retail_chains',book)
        .filter(x=>String(x.value.household_id)===hid)
        .map(x=>kurashiPublic_(x.value)),
      receipt_name_mappings:(function(){
        const own=new Set(kurashiRows_('products',book).filter(x=>
          String(x.value.household_id)===hid&&!x.value.deleted_at)
          .map(x=>String(x.value.product_id)));
        const chainIds=new Set(kurashiRows_('retail_chains',book).filter(x=>
          String(x.value.household_id)===hid).map(x=>String(x.value.chain_id)));
        return kurashiRows_('receipt_name_mappings',book).filter(x=>
          chainIds.has(String(x.value.chain_id))&&
          (!x.value.auto_match_product_id||own.has(String(x.value.auto_match_product_id))))
          .map(x=>kurashiPublic_(x.value));
      })(),
      records:kurashiRows_('records',book)
        .filter(x=>String(x.value.household_id)===hid&&!x.value.deleted_at)
        .map(x=>kurashiPublic_(x.value)),
      record_items:(function(){
        const ownedIds=new Set(kurashiRows_('records',book).filter(x=>
          String(x.value.household_id)===hid&&!x.value.deleted_at)
          .map(x=>String(x.value.record_id)));
        return kurashiRows_('record_items',book).filter(x=>
          ownedIds.has(String(x.value.record_id))&&!x.value.deleted_at)
          .map(x=>kurashiPublic_(x.value));
      })(),
      sequence_no:kurashiSequence_(hid,book)
    };
  } finally {
    lock.releaseLock();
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
function kurashiSubName_(value) {
  if(value===undefined||value===null||value==='')return '';
  if(typeof value!=='string')kurashiFail_('BAD_REQUEST','サブ情報を確認してください');
  const name=value.trim();
  if(name.length>80||/^[=+@\-]/.test(name)||/[\x00-\x1f\x7f<>]/.test(name))
    kurashiFail_('BAD_REQUEST','サブ情報を確認してください');
  return name;
}
function kurashiSameItemLabel_(item,name,cat,subName) {
  const label=(n,s)=>kurashiNormalize_(String(n)+(s?' ／ '+s:''));
  return label(item.name,item.sub_name)===label(name,subName);
}
function kurashiEnsureCategories_(book) {
  const rows=kurashiRows_('categories',book).map(x=>x.value);
  if(rows.length!==5&&rows.length!==6)
    kurashiFail_('SCHEMA_ERROR','カテゴリ構成を確認してください');
  const old=['飲食','キッチン','洗面・風呂','洗濯・掃除','その他'];
  const names=['食品・飲料','キッチン','洗面・風呂','洗濯・掃除','その他','調味料'];
  const orders=[1,3,4,5,6,2];
  if(rows.some((x,i)=>Number(x.category_id)!==i||
     ![old[i],names[i]].includes(String(x.name))||
     ![i+1,orders[i]].includes(Number(x.fixed_order))))
    kurashiFail_('SCHEMA_ERROR','既存カテゴリの内容が想定外です');
  const target=names.map((name,i)=>[i,name,orders[i]]);
  const actual=rows.map(x=>[Number(x.category_id),x.name,Number(x.fixed_order)]);
  if(JSON.stringify(actual)!==JSON.stringify(target))
    kurashiFail_('SCHEMA_ERROR','カテゴリの明示的な移行が必要です');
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
  const v2=kurashiIsV2_();
  if (isCreate && !(v2?['name','category_id,name','category_id,name,sub_name']:['category_id,name','category_id,name,sub_name']).includes(keys))
    kurashiFail_('BAD_REQUEST','登録する日用品を確認してください');
  if (!isCreate && !['household_item_id,in_stock,version',
      'household_item_id,is_hidden,version','category_id,household_item_id,name,version',
      'category_id,household_item_id,name,sub_name,version',...(v2?['household_item_id,name,version']:[])].includes(keys))
    kurashiFail_('BAD_REQUEST','更新する日用品を確認してください');
  const hash=kurashiDigest_(action,payload), hid=user.householdId;
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(20000)) kurashiFail_('BUSY','保存が混み合っています');
  try {
    // Reopen under the lock so write operations never rely on an earlier read.
    const book=kurashiBook_();
    const entries=kurashiRows_('processed_operations',book);
    const allIds=new Set();
    for (const entry of entries) {
      const key=String(entry.value.operation_id);
      if (allIds.has(key)) kurashiFail_('RECOVERY_CONFLICT','保存履歴が重複しています');
      allIds.add(key);
    }
    const found=entries.find(x=>String(x.value.operation_id)===operationId);
    if (found && String(found.value.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','保存操作IDが重複しています');
    if (found && String(found.value.request_hash)!==hash)
      kurashiFail_('OPERATION_REUSED','異なる内容で同じ保存IDを使用できません');
    const householdOps=entries.filter(x=>String(x.value.household_id)===hid);
    for (const op of householdOps) {
      let state;
      try {state=JSON.parse(String(op.value.result));}
      catch (_) {kurashiFail_('RECOVERY_CONFLICT','保存履歴を確認できません');}
      if (state.status==='prepared' && String(op.value.operation_id)!==operationId)
        kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    }
    const allItems=kurashiRows_('household_items',book);
    const scoped=allItems.filter(x=>String(x.value.household_id)===hid);
    const now=new Date().toISOString();
    let plan, oldRow=null;
    if (found) {
      try {plan=JSON.parse(String(found.value.result));}
      catch (_) {kurashiFail_('RECOVERY_CONFLICT','保存履歴を確認できません');}
      if (!plan || !['prepared','completed'].includes(plan.status) ||
          plan.action!==action || !plan.entity)
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      if (plan.status==='completed') return kurashiReplay_('household_items',plan);
    } else {
      if(v2&&keys.includes('category_id'))kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','旧形式の操作を保留しました');
      let entity,before=null;
      if (isCreate) {
        const name=kurashiName_(payload.name);
        const cat=Number(payload.category_id);
        if (!v2&&(!Number.isInteger(cat) || cat<0 || cat>5))
          kurashiFail_('BAD_REQUEST','カテゴリを確認してください');
        if (scoped.some(x=>!x.value.deleted_at &&
            kurashiSameItemLabel_(x.value,name,cat,kurashiSubName_(payload.sub_name))))
          kurashiFail_('DUPLICATE','同じ日用品が登録済みです');
        const orders=scoped
          .map(x=>Number(x.value.sort_order)||0);
        entity={
          household_item_id:'item-'+Utilities.getUuid(),household_id:hid,
          name:name,...(!v2?{category_id:cat,normalized_name:kurashiNormalize_(name),sub_name:kurashiSubName_(payload.sub_name)}:{}),in_stock:false,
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
          if(!v2){
          entity.sub_name=kurashiSubName_(payload.sub_name===undefined?record.sub_name:payload.sub_name);
          const cat=Number(payload.category_id);
          if (!Number.isInteger(cat)||cat<0||cat>5)
            kurashiFail_('BAD_REQUEST','カテゴリを確認してください');
          entity.category_id=cat;
          entity.normalized_name=kurashiNormalize_(entity.name);
          }
        }
        if (!kurashiSameItemLabel_(record,entity.name,Number(entity.category_id),entity.sub_name) && scoped.some(x=>String(x.value.household_item_id)!==itemId &&
            !x.value.deleted_at && kurashiSameItemLabel_(x.value,entity.name,Number(entity.category_id),entity.sub_name)))
          kurashiFail_('DUPLICATE','同じ日用品が登録済みです');
        entity.version=Number(record.version)+1;
        entity.updated_at=now;
        oldRow=matching[0].row;
      }
      plan={status:'prepared',action:action,entity:entity,before:before,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiAppend_('processed_operations',{
        household_id:hid,operation_id:operationId,request_hash:hash,
        result:JSON.stringify(plan),processed_at:now
      },book);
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
    const changes=kurashiRows_('change_log',book);
    const logs=changes.filter(x=>String(x.value.change_id)===operationId);
    if (logs.length>1 || logs.some(x=>
      String(x.value.household_id)!==hid ||
      String(x.value.entity_id)!==itemId ||
      String(x.value.action)!==action ||
      Number(x.value.sequence_no)!==Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','変更履歴が不正です');
    if (!logs.length) {
      if (changes.some(x=>String(x.value.household_id)===hid &&
          Number(x.value.sequence_no)>=Number(plan.sequence_no)))
        kurashiFail_('RECOVERY_CONFLICT','変更履歴が競合しています');
      kurashiAppend_('change_log',{
        change_id:operationId,sequence_no:plan.sequence_no,
        household_id:hid,entity_type:'household_items',entity_id:itemId,
        action:action,occurred_at:entity.updated_at
      },book);
    }
    const complete={status:'completed',action:action,
      entity:kurashiPublic_(entity),sequence_no:plan.sequence_no};
    const journals=kurashiRows_('processed_operations',book)
      .filter(x=>String(x.value.operation_id)===operationId &&
        String(x.value.household_id)===hid);
    if (journals.length!==1)
      kurashiFail_('RECOVERY_CONFLICT','保存履歴の確定を確認できません');
    kurashiReplace_('processed_operations',journals[0].row,{
      household_id:hid,operation_id:operationId,request_hash:hash,
      result:JSON.stringify(complete),processed_at:entity.updated_at
    },book);
    return complete;
  } finally {
    lock.releaseLock();
  }
}

/* Atomic-logical reorder of visible item groups in a single category.
 * GAS Sheets have no multi-row database transactions. Each before/after row
 * image is journaled FIRST and replay verified by exact row equality. */
function kurashiReorderItems_(user,payload,operationId){
  if(typeof operationId!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(operationId))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const v2=kurashiIsV2_(),keys=Object.keys(payload).sort().join(',');
  if(keys!=='category_id,household_item_ids,versions'&&!(v2&&keys==='household_item_ids,versions'))
    kurashiFail_('BAD_REQUEST','並び順の形式が不正です');
  const cat=payload.category_id===undefined?-1:Number(payload.category_id),ids=payload.household_item_ids,versions=payload.versions;
  if(!Number.isInteger(cat)||cat< -1||cat>5||
     !Array.isArray(ids)||!Array.isArray(versions)||ids.length<2||
     ids.length>500||versions.length!==ids.length||
     ids.some(id=>typeof id!=='string'||!/^item-[A-Za-z0-9_-]{1,110}$/.test(id))||
     versions.some(v=>!Number.isSafeInteger(v)||v<1)||
     new Set(ids).size!==ids.length)
    kurashiFail_('BAD_REQUEST','並び順を確認してください');
  const action='item.reorder',hid=user.householdId,hash=kurashiDigest_(action,payload);
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_();
    const history=kurashiRows_('processed_operations',book);
    const found=history.filter(x=>String(x.value.operation_id)===operationId);
    if(found.length>1)kurashiFail_('RECOVERY_CONFLICT','保存操作IDが重複しています');
    if(found[0]&&String(found[0].value.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','保存操作IDが別家庭で使用されています');
    if(found[0]&&String(found[0].value.request_hash)!==hash)
      kurashiFail_('OPERATION_REUSED','異なる内容で同じ操作IDを使用できません');
    for(const row of history.filter(x=>String(x.value.household_id)===hid)){
      let state;
      try{state=JSON.parse(String(row.value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      }
      if(state.status==='prepared'&&String(row.value.operation_id)!==operationId)
        kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    }
    let plan;
    if(found[0]){
      try{plan=JSON.parse(String(found[0].value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      }
      if(!plan||plan.action!==action||!['prepared','completed'].includes(plan.status)||
         !Array.isArray(plan.entities)||plan.entities.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの保存履歴が不正です');
      if(plan.status==='completed')return kurashiReplay_('household_items',plan);
      if(!Array.isArray(plan.before)||plan.before.length!==ids.length)
        kurashiFail_('RECOVERY_CONFLICT','並び替えの準備履歴が不正です');
    }else{
      if(v2&&keys.includes('category_id'))kurashiFail_('SCHEMA_CLIENT_UPDATE_REQUIRED','旧形式の並び替えを保留しました');
      const visible=kurashiRows_('household_items',book).filter(x=>
        String(x.value.household_id)===hid&&(cat===-1||Number(x.value.category_id)===cat)&&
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
      plan={status:'prepared',action,...(!v2?{category_id:cat}:{}),before,entities,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiAppend_('processed_operations',{
        household_id:hid,operation_id:operationId,request_hash:hash,
        result:JSON.stringify(plan),processed_at:now
      },book);
    }
    const rows=kurashiRows_('household_items',book);
    const byRowId=new Map(rows.map(x=>[String(x.value.household_item_id),x]));
    for(let i=0;i<ids.length;i++){
      const foundRow=byRowId.get(ids[i]);
      if(!foundRow||String(foundRow.value.household_id)!==hid||
         (cat!==-1&&Number(foundRow.value.category_id)!==cat)||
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
    const changes=kurashiRows_('change_log',book);
    const logs=changes.filter(x=>String(x.value.change_id)===operationId);
    const entityId=v2?'household_items':'category:'+cat;
    if(logs.length>1||logs.some(x=>String(x.value.household_id)!==hid||
       String(x.value.entity_id)!==entityId||String(x.value.action)!==action||
       Number(x.value.sequence_no)!==Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','並び替え履歴が不正です');
    if(!logs.length){
      if(changes.some(x=>String(x.value.household_id)===hid&&
         Number(x.value.sequence_no)>=Number(plan.sequence_no)))
        kurashiFail_('RECOVERY_CONFLICT','変更履歴が競合しています');
      kurashiAppend_('change_log',{
        change_id:operationId,sequence_no:plan.sequence_no,household_id:hid,
        entity_type:'household_items',entity_id:entityId,action,occurred_at:plan.updated_at
      },book);
    }
    const complete={status:'completed',action,entities:plan.entities,
      ...(!v2?{category_id:cat}:{}),sequence_no:plan.sequence_no};
    const journal=kurashiRows_('processed_operations',book).filter(x=>
      String(x.value.household_id)===hid&&String(x.value.operation_id)===operationId);
    if(journal.length!==1)kurashiFail_('RECOVERY_CONFLICT','保存履歴が見つかりません');
    kurashiReplace_('processed_operations',journal[0].row,{
      household_id:hid,operation_id:operationId,request_hash:hash,
      result:JSON.stringify(complete),processed_at:plan.updated_at
    },book);
    return complete;
  }finally{lock.releaseLock()}
}

/* A product is a globally searchable household master, optionally linked to
 * exactly one item group. A link change updates only the product row; gaps in
 * old group's household_item_order are harmless and existing relative order stays.
 * Prepared journal + before/after row enable exact-operation crash recovery. */
function kurashiSameProduct_(a,b){
  return kurashiSameSchemaRow_('products',a,b);
}
function kurashiProductFields_(payload){
  const name=kurashiName_(payload.name);
  const qty=payload.package_quantity,unit=payload.package_unit;
  if((qty===null)!==(unit===null)||
    (qty!==null&&(!Number.isFinite(qty)||typeof qty!=='number'||qty<=0))||
    (unit!==null&&!['個','本','枚','g','kg','mL','L'].includes(unit)))
    kurashiFail_('BAD_REQUEST','内容量と単位を確認してください');
  return {name,...(!kurashiIsV2_()?{normalized_name:kurashiNormalize_(name)}:{}),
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
function kurashiSaveProduct_(user,action,payload,operationId){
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
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),history=kurashiRows_('processed_operations',book);
    const found=history.filter(x=>String(x.value.operation_id)===operationId);
    if(found.length>1)kurashiFail_('RECOVERY_CONFLICT','保存操作IDが重複しています');
    if(found[0]&&String(found[0].value.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','別家庭の保存操作IDです');
    if(found[0]&&String(found[0].value.request_hash)!==hash)
      kurashiFail_('OPERATION_REUSED','異なる内容で同じ保存IDを使用できません');
    for(const row of history.filter(x=>String(x.value.household_id)===hid)){
      let state;
      try{state=JSON.parse(String(row.value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      }
      if(state.status==='prepared'&&String(row.value.operation_id)!==operationId)
        kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    }
    let plan;
    if(found[0]){
      try{plan=JSON.parse(String(found[0].value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      }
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
        const fields=kurashiProductFields_(payload);
        const group=kurashiProductGroup_(payload.household_item_id,hid,book);
        if(scoped.some(x=>kurashiNormalize_(x.value.name)===kurashiNormalize_(fields.name)&&
           String(x.value.package_quantity||'')===String(fields.package_quantity||'')&&
           String(x.value.package_unit||'')===String(fields.package_unit||'')))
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
          const fields=kurashiProductFields_(payload);
          if(scoped.some(x=>String(x.value.product_id)!==productId&&
             kurashiNormalize_(x.value.name)===kurashiNormalize_(fields.name)&&
             String(x.value.package_quantity||'')===String(fields.package_quantity||'')&&
             String(x.value.package_unit||'')===String(fields.package_unit||'')))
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
      kurashiAppend_('processed_operations',{household_id:hid,
        operation_id:operationId,request_hash:hash,
        result:JSON.stringify(plan),processed_at:now},book);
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
    const logs=kurashiRows_('change_log',book);
    const matching=logs.filter(x=>String(x.value.change_id)===operationId);
    if(matching.length>1||matching.some(x=>
      String(x.value.household_id)!==hid||
      String(x.value.entity_id)!==productId||String(x.value.action)!==action||
      Number(x.value.sequence_no)!==Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','商品の変更履歴が不正です');
    if(!matching.length){
      if(logs.some(x=>String(x.value.household_id)===hid&&
          Number(x.value.sequence_no)>=Number(plan.sequence_no)))
        kurashiFail_('RECOVERY_CONFLICT','商品の変更履歴が競合しています');
      kurashiAppend_('change_log',{change_id:operationId,
        sequence_no:plan.sequence_no,household_id:hid,
        entity_type:'products',entity_id:productId,action,
        occurred_at:plan.updated_at},book);
    }
    const complete={status:'completed',action,entity:kurashiPublic_(entity),
      sequence_no:plan.sequence_no};
    const journal=kurashiRows_('processed_operations',book).filter(x=>
      String(x.value.household_id)===hid&&String(x.value.operation_id)===operationId);
    if(journal.length!==1)kurashiFail_('RECOVERY_CONFLICT','商品履歴の確定を確認できません');
    kurashiReplace_('processed_operations',journal[0].row,{
      household_id:hid,operation_id:operationId,request_hash:hash,
      result:JSON.stringify(complete),processed_at:plan.updated_at},book);
    return complete;
  }finally{lock.releaseLock()}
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
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_();
    const history=kurashiRows_('processed_operations',book);
    const found=history.filter(x=>String(x.value.operation_id)===operationId);
    if(found.length>1)kurashiFail_('RECOVERY_CONFLICT','商品並び替えの操作IDが重複しています');
    if(found[0]&&String(found[0].value.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','操作IDが別家庭で使用されています');
    if(found[0]&&String(found[0].value.request_hash)!==hash)
      kurashiFail_('OPERATION_REUSED','異なる内容で同じ操作IDを使用できません');
    for(const row of history.filter(x=>String(x.value.household_id)===hid)){
      let state;
      try{state=JSON.parse(String(row.value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','保存履歴が不正です');
      }
      if(state.status==='prepared'&&String(row.value.operation_id)!==operationId)
        kurashiFail_('RECOVERY_REQUIRED','前回の保存を先に確認してください');
    }
    let plan;
    if(found[0]){
      try{plan=JSON.parse(String(found[0].value.result))}catch(_){
        kurashiFail_('RECOVERY_CONFLICT','商品並び替えの保存履歴が不正です');
      }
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
      kurashiAppend_('processed_operations',{
        household_id:hid,operation_id:operationId,request_hash:hash,
        result:JSON.stringify(plan),processed_at:now
      },book);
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
    const changes=kurashiRows_('change_log',book);
    const logs=changes.filter(x=>String(x.value.change_id)===operationId);
    const entityId='itemgroup:'+groupId;
    if(logs.length>1||logs.some(x=>
      String(x.value.household_id)!==hid||
      String(x.value.entity_id)!==entityId||
      String(x.value.action)!==action||
      Number(x.value.sequence_no)!==Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','商品の並び替え履歴が不正です');
    if(!logs.length){
      if(changes.some(x=>String(x.value.household_id)===hid&&
          Number(x.value.sequence_no)>=Number(plan.sequence_no)))
        kurashiFail_('RECOVERY_CONFLICT','商品の並び替え履歴が競合しています');
      kurashiAppend_('change_log',{
        change_id:operationId,sequence_no:plan.sequence_no,
        household_id:hid,entity_type:'products',entity_id:entityId,
        action,occurred_at:plan.updated_at
      },book);
    }
    const complete={status:'completed',action,entities:plan.entities,
      household_item_id:groupId,sequence_no:plan.sequence_no};
    const journal=kurashiRows_('processed_operations',book).filter(x=>
      String(x.value.household_id)===hid&&String(x.value.operation_id)===operationId);
    if(journal.length!==1)
      kurashiFail_('RECOVERY_CONFLICT','商品並び替えの保存履歴が見つかりません');
    kurashiReplace_('processed_operations',journal[0].row,{
      household_id:hid,operation_id:operationId,request_hash:hash,
      result:JSON.stringify(complete),processed_at:plan.updated_at
    },book);
    return complete;
  }finally{lock.releaseLock()}
}

/* Record transactions use a single prepared journal before writing the parent
 * and any child rows. A lost response or partial Sheets write is resumed only
 * by the same operation ID and request hash. No sample data is ever inserted. */
function kurashiCheckOperation_(book,hid,id,action,payload){
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{16,110}$/.test(id))
    kurashiFail_('BAD_REQUEST','保存操作IDが不正です');
  const hash=kurashiDigest_(action,payload);
  const rows=kurashiRows_('processed_operations',book);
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
function kurashiPrepareOperation_(book,hid,id,hash,plan){
  kurashiAppend_('processed_operations',{
    household_id:hid,operation_id:id,request_hash:hash,
    result:JSON.stringify(plan),processed_at:plan.updated_at
  },book);
}
function kurashiCompleteOperation_(book,hid,id,hash,plan,result,entityType,entityId){
  const logs=kurashiRows_('change_log',book);
  const matching=logs.filter(x=>String(x.value.change_id)===id);
  if(matching.length>1||matching.some(x=>
    String(x.value.household_id)!==hid||
    String(x.value.entity_type)!==entityType||
    String(x.value.entity_id)!==entityId||
    String(x.value.action)!==plan.action||
    Number(x.value.sequence_no)!==Number(plan.sequence_no)))
    kurashiFail_('RECOVERY_CONFLICT','変更履歴が不正です');
  if(!matching.length){
    if(logs.some(x=>String(x.value.household_id)===hid&&
      Number(x.value.sequence_no)>=Number(plan.sequence_no)))
      kurashiFail_('RECOVERY_CONFLICT','変更履歴が競合しています');
    kurashiAppend_('change_log',{
      change_id:id,sequence_no:plan.sequence_no,household_id:hid,
      entity_type:entityType,entity_id:entityId,
      action:plan.action,occurred_at:plan.updated_at
    },book);
  }
  const journal=kurashiRows_('processed_operations',book).filter(x=>
    String(x.value.household_id)===hid&&String(x.value.operation_id)===id);
  if(journal.length!==1)kurashiFail_('RECOVERY_CONFLICT','保存履歴が見つかりません');
  kurashiReplace_('processed_operations',journal[0].row,{
    household_id:hid,operation_id:id,request_hash:hash,
    result:JSON.stringify(result),processed_at:plan.updated_at
  },book);
  return result;
}
function kurashiSameSchemaRow_(name,a,b,book){
  return kurashiSchema_()[name].every(k=>String(kurashiCellValue_(name,k,a[k],book)??'')===
   String(kurashiCellValue_(name,k,b[k],book)??''));
}
// Write adjacent new rows as one Sheets call. Verify already-written rows
// before retrying a partially completed journaled operation; never duplicate
// a receipt line or replace a row belonging to a different operation.
function kurashiEnsureNewRows_(name,idField,entries,hid,book){
 if(!entries.length)return;
 const rows=kurashiRows_(name,book),byId=new Map();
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
   if(!kurashiSameSchemaRow_(name,existing.value,entity,book))
    kurashiFail_('RECOVERY_CONFLICT','保存途中の行内容が一致しません');
  }else missing.push(entity);
 }
 if(!missing.length)return;
 const sheet=kurashiSheet_(name,book),headers=kurashiSchema_()[name];
 const values=missing.map(entry=>headers.map(k=>
  entry[k]===undefined||entry[k]===null?'':kurashiCellValue_(name,k,entry[k],book)));
 const row=sheet.getLastRow()+1;
 kurashiTextDateColumns_(name,sheet,row,values.length);
 sheet.getRange(row,1,values.length,headers.length).setValues(values);
}
function kurashiEnsureNewRow_(name,idField,entity,hid,book){
  const id=String(entity[idField]);
  const matches=kurashiRows_(name,book).filter(x=>String(x.value[idField])===id);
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
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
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
          canonical_name:name,...(!kurashiIsV2_()?{normalized_name:normalized}:{}),aliases:'',version:1,updated_at:now,deleted_at:''},
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan);
    }
    if(!plan.entity||String(plan.entity.household_id)!==hid)
      kurashiFail_('RECOVERY_CONFLICT','チェーン登録履歴が不正です');
    kurashiEnsureNewRow_('retail_chains','chain_id',plan.entity,hid,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
    },'retail_chains',plan.entity.chain_id);
  }finally{lock.releaseLock()}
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
function kurashiAliasIndex_(book){
 const index=new Map();
 for(const {value} of kurashiRows_('receipt_name_mappings',book)){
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
  'line_total_tax_included','product_name_candidate','candidate_match_type','package_quantity_candidate','package_unit_candidate']);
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

function kurashiCreateRecord_(user,payload,id){
  if(!['chain_id,items,record_date,record_type'].includes(
     Object.keys(payload).sort().join(',')))
    kurashiFail_('BAD_REQUEST','記録保存の形式が不正です');
  const hid=user.householdId,action='record.create';
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiPublic_(plan);
    if(!plan){
      if(!['receipt','price_tag'].includes(payload.record_type))
        kurashiFail_('BAD_REQUEST','記録の種類を確認してください');
      const chain=kurashiRows_('retail_chains',book).filter(x=>
        String(x.value.chain_id)===payload.chain_id&&
        String(x.value.household_id)===hid&&!x.value.deleted_at);
      if(chain.length!==1)kurashiFail_('NOT_FOUND','チェーンが見つかりません');
      const date=kurashiRecordDate_(payload.record_date);
      if(!Array.isArray(payload.items)||!payload.items.length||payload.items.length>100)
        kurashiFail_('BAD_REQUEST','記録明細を確認してください');
      const productIds=new Set(kurashiRows_('products',book).filter(x=>
        String(x.value.household_id)===hid&&!x.value.deleted_at)
        .map(x=>String(x.value.product_id)));
      const now=new Date().toISOString(),recordId='record-'+Utilities.getUuid();
      const aliasIndex=kurashiAliasIndex_(book),newAliases=[],aliasUpdates=[];
      const lineItems=payload.items.map((line,n)=>{
        const suggestion=kurashiRecordLineFields_(line);
        const prod=line.linked_product_id;
        if(prod!==null&&(typeof prod!=='string'||!productIds.has(prod)))
          kurashiFail_('NOT_FOUND','商品が見つかりません');
        const qty=line.quantity,amount=line.line_total_tax_included;
        if(!Number.isSafeInteger(qty)||qty<=0||!Number.isSafeInteger(amount)||amount<0)
          kurashiFail_('BAD_REQUEST','数量・税込金額を確認してください');
        const confirmed=line.non_ocr_name===undefined?'':kurashiRawName_(line.non_ocr_name);
        if(line.non_ocr_name!==undefined&&(!confirmed||String(line.raw_name||'').trim()))
          kurashiFail_('BAD_REQUEST','写真確認名はOCR名と同時登録できません');
        const receiptNameId=confirmed?'':kurashiPlanAlias_(line.raw_name,payload.chain_id,prod,
          aliasIndex,newAliases,aliasUpdates,now);
        return {record_item_id:'recorditem-'+Utilities.getUuid(),
          record_id:recordId,line_order:n+1,receipt_name_id:receiptNameId,non_ocr_name:confirmed,
          linked_product_id:prod||'',quantity:qty,line_total_tax_included:amount,
          product_name_candidate:suggestion.name,candidate_match_type:suggestion.kind,
          package_quantity_candidate:suggestion.quantity,package_unit_candidate:suggestion.unit,
          created_at:now,updated_at:now,version:1,deleted_at:''};
      });
      plan={status:'prepared',action,
        record:{record_id:recordId,household_id:hid,
          record_type:payload.record_type,chain_id:payload.chain_id,
          record_date:date,
          created_at:now,updated_at:now,version:1,deleted_at:''},
        items:lineItems,aliases:newAliases,aliasUpdates,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan);
    }
    if(!plan.record||String(plan.record.household_id)!==hid||
       !Array.isArray(plan.items)||!plan.items.length||
       plan.items.some(x=>String(x.record_id)!==String(plan.record.record_id)))
      kurashiFail_('RECOVERY_CONFLICT','記録保存の履歴が不正です');
    kurashiEnsureNewRows_('receipt_name_mappings','receipt_name_id',plan.aliases||[],hid,book);
    for(const change of plan.aliasUpdates||[])
      kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',
        change.before,change.after,book);
    kurashiEnsureNewRow_('records','record_id',plan.record,hid,book);
    kurashiEnsureNewRows_('record_items','record_item_id',plan.items,hid,book);
    return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
      status:'completed',action,record:plan.record,
      items:plan.items,aliases:[...(plan.aliases||[]),...(plan.aliasUpdates||[]).map(x=>x.after)],sequence_no:plan.sequence_no
    },'records',plan.record.record_id);
  }finally{lock.releaseLock()}
}

/**
 * Record updates and soft deletes are one journaled transaction:
 * record parent + tombstones for old lines + replacement lines. Replays
 * after a partial Sheets write must re-use the exact operation ID.
 */
function kurashiRecordTransition_(name,idField,before,after,book){
 const found=kurashiRows_(name,book).filter(x=>String(x.value[idField])===String(after[idField]));
 if(found.length!==1)kurashiFail_('RECOVERY_CONFLICT','更新対象の行が見つかりません');
 if(kurashiSameSchemaRow_(name,found[0].value,after,book))return;
 if(!kurashiSameSchemaRow_(name,found[0].value,before,book))
   kurashiFail_('RECOVERY_CONFLICT','更新途中の行内容が一致しません');
 kurashiReplace_(name,found[0].row,after,book);
}
function kurashiMutateRecord_(user,action,payload,id){
 const deleting=action==='record.delete';
 const fields=Object.keys(payload).sort().join(',');
 if(!deleting&&fields!=='chain_id,items,record_date,record_id,version'||
    deleting&&fields!=='record_id,version')
  kurashiFail_('BAD_REQUEST','レシート更新の形式が不正です');
 const hid=user.householdId,lock=LockService.getScriptLock();
 if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const recordId=String(payload.record_id||'');
   const matches=kurashiRows_('records',book).filter(x=>
    String(x.value.record_id)===recordId);
   if(matches.length!==1||String(matches[0].value.household_id)!==hid||
      matches[0].value.deleted_at)
     kurashiFail_('NOT_FOUND','更新対象の記録がありません');
   const original=kurashiPublic_(matches[0].value);
   if(!Number.isInteger(payload.version)||payload.version!==Number(original.version))
     kurashiFail_('VERSION_CONFLICT','レシートが他の端末で更新されています');
   const oldRows=kurashiRows_('record_items',book).filter(x=>
    String(x.value.record_id)===recordId&&!x.value.deleted_at);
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
    const known=new Set(kurashiRows_('products',book).filter(x=>
     String(x.value.household_id)===hid&&!x.value.deleted_at)
     .map(x=>String(x.value.product_id)));
    const aliasIndex=kurashiAliasIndex_(book),newAliases=[];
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
   kurashiPrepareOperation_(book,hid,id,check.hash,plan);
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
 }finally{lock.releaseLock()}
}



/* Journaled update of one saved receipt line; other lines and OCR aliases
 * are immutable. The parent record is checked for ownership and deletion. */
function kurashiLinkRecordItem_(user,payload,id){
 const action='record.item.link',hid=user.householdId;
 if(Object.keys(payload).sort().join(',')!=='linked_product_id,record_item_id,version')
  kurashiFail_('BAD_REQUEST','明細の紐付け形式が不正です');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const rows=kurashiRows_('record_items',book).filter(x=>
    String(x.value.record_item_id)===String(payload.record_item_id));
   if(rows.length!==1||rows[0].value.deleted_at)
    kurashiFail_('NOT_FOUND','購入明細が見つかりません');
   const before=kurashiPublic_(rows[0].value);
   const record=kurashiRows_('records',book).find(x=>
    String(x.value.record_id)===String(before.record_id)&&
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
   kurashiPrepareOperation_(book,hid,id,check.hash,plan);
  }
  if(!plan.before||!plan.entity||
     String(plan.entity.record_item_id)!==String(payload.record_item_id))
   kurashiFail_('RECOVERY_CONFLICT','明細の保存履歴が不正です');
  kurashiRecordTransition_('record_items','record_item_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
  },'record_items',plan.entity.record_item_id);
 }finally{lock.releaseLock()}
}

/* OCR names are immutable, and may exist without a linked product. */
function kurashiUpsertAlias_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='auto_match_product_id,chain_id,raw_alias')
  kurashiFail_('BAD_REQUEST','商品別名の形式が不正です');
 const hid=user.householdId,action='alias.upsert',lock=LockService.getScriptLock();
 if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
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
   const found=kurashiRows_('receipt_name_mappings',book).filter(x=>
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
   kurashiPrepareOperation_(book,hid,id,check.hash,plan);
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
 }finally{lock.releaseLock()}
}
function kurashiLinkAlias_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='auto_match_product_id,receipt_name_id,version')
   kurashiFail_('BAD_REQUEST','OCR名紐付けの形式が不正です');
 const hid=user.householdId,action='alias.link',lock=LockService.getScriptLock();
 if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const rows=kurashiRows_('receipt_name_mappings',book).filter(x=>
     String(x.value.receipt_name_id)===String(payload.receipt_name_id));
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
   kurashiPrepareOperation_(book,hid,id,check.hash,plan);
  }
  kurashiRecordTransition_('receipt_name_mappings','receipt_name_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{
   status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no
  },'receipt_name_mappings',plan.entity.receipt_name_id);
 }finally{lock.releaseLock()}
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
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
  try{
    const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
    let plan=check.found;
    if(plan?.status==='completed')return kurashiPublic_(plan);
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
      kurashiPrepareOperation_(book,hid,id,check.hash,plan);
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
  }finally{lock.releaseLock()}
}

// Rename a store without changing its ID; preserve previous receipt names as aliases.
function kurashiRenameStore_(user,payload,id){
  if(Object.keys(payload).sort().join(',')!=='chain_id,name,previous_name')
    kurashiFail_('BAD_REQUEST','店舗名変更の形式が不正です');
  const hid=user.householdId,action='store.rename',lock=LockService.getScriptLock();
  if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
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
      const next={...before,canonical_name:name,...(!kurashiIsV2_()?{normalized_name:normalized}:{}),aliases:JSON.stringify(aliases),
        version:Number(before.version)+1,updated_at:now};
      plan={status:'prepared',action,before,entity:next,
        sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
      kurashiPrepareOperation_(book,hid,id,check.hash,plan);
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
  }finally{lock.releaseLock()}
}

// Logical deletion keeps all receipt references valid, including historical edits.
function kurashiDeleteStore_(user,payload,id){
 if(Object.keys(payload).sort().join(',')!=='chain_id')kurashiFail_('BAD_REQUEST','店舗削除の形式が不正です');
 const hid=user.householdId,action='store.delete',lock=LockService.getScriptLock();
 if(!lock.tryLock(20000))kurashiFail_('BUSY','保存が混み合っています');
 try{
  const book=kurashiBook_(),check=kurashiCheckOperation_(book,hid,id,action,payload);
  let plan=check.found;
  if(plan?.status==='completed')return kurashiPublic_(plan);
  if(!plan){
   const rows=kurashiRows_('retail_chains',book).filter(x=>String(x.value.household_id)===hid&&String(x.value.chain_id)===String(payload.chain_id));
   if(rows.length!==1)kurashiFail_('NOT_FOUND','店舗が見つかりません');
   const before=kurashiPublic_(rows[0].value);
   if(before.deleted_at)return {status:'completed',action,entity:before,sequence_no:kurashiSequence_(hid,book)};
   const now=new Date().toISOString(),next={...before,deleted_at:now,updated_at:now,version:Number(before.version)+1};
   plan={status:'prepared',action,before,entity:next,sequence_no:kurashiSequence_(hid,book)+1,updated_at:now};
   kurashiPrepareOperation_(book,hid,id,check.hash,plan);
  }
  if(!plan.before||!plan.entity||String(plan.entity.household_id)!==hid||String(plan.entity.chain_id)!==String(payload.chain_id))
   kurashiFail_('RECOVERY_CONFLICT','店舗削除履歴が不正です');
  kurashiRecordTransition_('retail_chains','chain_id',plan.before,plan.entity,book);
  return kurashiCompleteOperation_(book,hid,id,check.hash,plan,{status:'completed',action,entity:plan.entity,sequence_no:plan.sequence_no},'retail_chains',plan.entity.chain_id);
 }finally{lock.releaseLock()}
}

/** Owner-run trial cutover. Refuses any workbook not explicitly marked v98 trial.
 * Preserve all v98 rows and extra columns; backup first, then restore flat order.
 * Stop use of older previews and clear pending operations before running.
 */
function kurashiTrialHouseholdFlatMigrate(){
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const props=PropertiesService.getScriptProperties();
  if(props.getProperty('KURASHI_PRODUCT_STOCK_VERSION')!=='2'||
     props.getProperty('KURASHI_STOCK_BACKUP_VERIFIED')!=='yes')
    throw Error('v98試作環境でのみ実行できます');
  const book=kurashiTrialNamingBook_();
  if(props.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')==='yes')return {status:'ALREADY_READY'};
  const pending=kurashiRows_('processed_operations',book).some(x=>JSON.parse(String(x.value.result)).status==='prepared');
  if(pending)throw Error('未完了のサーバー操作があります');
  Object.keys(KURASHI_NEW_SCHEMA).forEach(name=>kurashiSheet_(name,book));
  const oldBackup=SpreadsheetApp.openById(props.getProperty('KURASHI_STOCK_BACKUP_ID'));
  if(oldBackup.getId()===book.getId())throw Error('移行前バックアップが不正です');
  const backup=SpreadsheetApp.create('くらしストック_試作_v99移行前_'+new Date().toISOString());
  const empty=backup.getSheets()[0];empty.setName('__v99_tmp__');
  for(const sheet of book.getSheets())sheet.copyTo(backup).setName(sheet.getName());
  backup.deleteSheet(empty);
  for(const sheet of book.getSheets()){
   const copied=backup.getSheetByName(sheet.getName());
   if(!copied||JSON.stringify(sheet.getDataRange().getValues())!==JSON.stringify(copied.getDataRange().getValues()))
    throw Error('バックアップ検証失敗');
  }
  props.setProperty('KURASHI_HOUSEHOLD_FLAT_BACKUP_ID',backup.getId());
  const rows=kurashiRows_('household_items',book).filter(x=>!x.value.deleted_at);
  const rank=[0,5,1,2,3,4];
  rows.sort((a,b)=>rank.indexOf(Number(a.value.category_id))-rank.indexOf(Number(b.value.category_id))||
   Number(a.value.sort_order)-Number(b.value.sort_order)||a.row-b.row);
  rows.forEach((x,n)=>{if(Number(x.value.sort_order)!==n+1){
   kurashiReplace_('household_items',x.row,{...x.value,sort_order:n+1,version:Number(x.value.version)+1,updated_at:new Date().toISOString()},book);
  }});
  props.setProperty('KURASHI_HOUSEHOLD_FLAT_READY','yes');
  const result={status:'HOUSEHOLD_FLAT_READY',household_items:rows.length,backup_created:true,receipt_history_preserved:true};
  console.log(JSON.stringify(result));return result;
 }finally{lock.releaseLock()}
}


/** Owner-only diagnostic: no workbook writes, no row data or IDs in logs. */
function kurashiTrialInspectPackageColumns(){
 if(ScriptApp.getScriptId()!=='1I0l8OgHv2Mi9LhgAKpL-VGrpG2VJiTLhZMwuFDUtz6urddO2Gg3Ud0ci')
  throw Error('WRONG_TRIAL_GAS_PROJECT');
 const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
 if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')!=='yes')
  throw Error('WRONG_TRIAL_WORKBOOK');
 const book=SpreadsheetApp.openById(id),result={};
 for(const [name,expected] of Object.entries(KURASHI_NEW_SCHEMA)){
  const sheet=book.getSheetByName(name);
  if(!sheet){result[name]={missing:true};continue}
  const width=Math.min(sheet.getMaxColumns(),expected.length);
  const heads=sheet.getRange(1,1,1,width).getValues()[0];
  const wrong=expected.map((h,i)=>heads[i]===h?null:i+1).filter(i=>i!==null);
  if(!wrong.length&&name!=='record_items')continue;
  const info={maxColumns:sheet.getMaxColumns(),lastColumn:sheet.getLastColumn(),mismatchedColumns:wrong};
  if(name==='record_items'){
   info.legacyPrefixMatches=expected.slice(0,14).every((h,i)=>heads[i]===h);
   info.candidateHeaders=expected.slice(14).map((h,i)=>heads[14+i]===h?'expected':heads[14+i]===undefined?'outside-grid':heads[14+i]===''?'blank':'unexpected');
   if(width>14){
    const range=sheet.getRange(1,15,sheet.getLastRow(),width-14);
    info.nonemptyTailCells=range.getValues().flat().filter(v=>v!=='').length;
    info.tailFormulaCells=range.getFormulas().flat().filter(v=>v!=='').length;
   }
  }
  result[name]=info;
 }
 console.log('TRIAL_SCHEMA_DIAGNOSTIC '+JSON.stringify(result));
 return result;
}


/** Owner-run additive repair for v99.43 trial workbooks with old trailing
 * columns. Keep those columns and their data; never infer their meaning.
 * This function and its helpers are excluded from the production bundle.
 */
function kurashiTrialPackageColumnPlan_(values,formulas,expected){
 const head=values[0],prefix=expected.slice(0,14),candidate=expected.slice(14);
 if(!head||candidate.length!==2||!prefix.every((key,i)=>head[i]===key))
  throw Error('RECORD_ITEMS_PREFIX_MISMATCH');
 const positions=candidate.map(key=>head.map((x,i)=>x===key?i+1:null).filter(x=>x!==null));
 if(positions.every((pos,i)=>pos.length===1&&pos[0]===15+i))
  return {mode:'ready',extraHeaders:head.slice(16)};
 if(positions.some(pos=>pos.length))
  throw Error('CANDIDATE_COLUMN_ALREADY_PRESENT: '+JSON.stringify(positions));
 if(formulas.some(row=>row.some(x=>x!=='')))
  throw Error('FORMULAS_REQUIRE_REVIEW');
 const empty=values.every(row=>(row[14]??'')===''&&(row[15]??'')==='');
 return {mode:empty?'fill':'insert',extraHeaders:head.slice(empty?16:14)};
}
function kurashiTrialMigratePackageColumns(){
 if(ScriptApp.getScriptId()!=='1I0l8OgHv2Mi9LhgAKpL-VGrpG2VJiTLhZMwuFDUtz6urddO2Gg3Ud0ci')
  throw Error('WRONG_TRIAL_GAS_PROJECT');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
  if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_SCHEMA_VERSION')!=='1'||
    p.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')!=='yes')throw Error('WRONG_TRIAL_WORKBOOK');
  const book=SpreadsheetApp.openById(id),expected=KURASHI_NEW_SCHEMA.record_items;
  const capture=b=>Object.fromEntries(b.getSheets().map(s=>{
   const range=s.getDataRange();return [s.getName(),{values:range.getValues(),formulas:range.getFormulas()}];
  }));
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const before=capture(book);
  for(const [name,cols] of Object.entries(KURASHI_NEW_SCHEMA)){
   const required=name==='record_items'?cols.slice(0,14):cols;
   if(!before[name]||!required.every((key,i)=>before[name].values[0][i]===key))
    throw Error('SCHEMA_MISMATCH:'+name);
  }
  const sheet=book.getSheetByName('record_items'),original=before.record_items;
  const plan=kurashiTrialPackageColumnPlan_(original.values,original.formulas,expected);
  if(plan.mode==='ready'){
   console.log('TRIAL_PACKAGE_COLUMNS_READY '+JSON.stringify({alreadyReady:true,extraHeaders:plan.extraHeaders}));
   return 'TRIAL_PACKAGE_COLUMNS_READY';
  }
  // Do not alter a workbook with a pending durable operation or formulas whose
  // references could shift on column insertion.
  for(const row of before.processed_operations.values.slice(1)){
   if(row.every(x=>x===''))continue;
   let journal;try{journal=JSON.parse(String(row[3]));}catch(_){throw Error('INVALID_OPERATION_JOURNAL')}
   if(!journal||journal.status==='prepared')throw Error('SERVER_OPERATION_RECOVERY_REQUIRED');
  }
  if(Object.values(before).some(t=>t.formulas.some(row=>row.some(v=>v!==''))))
   throw Error('WORKBOOK_FORMULAS_REQUIRE_REVIEW');
  const backup=book.copy('くらしストック_試作_内容量候補移行前_'+new Date().toISOString());
  if(backup.getId()===id||!equal(capture(backup),before))throw Error('BACKUP_VERIFICATION_FAILED');
  p.setProperty('KURASHI_TRIAL_PACKAGE_BACKUP_ID',backup.getId());
  const width=Math.max(16,original.values[0].length+(plan.mode==='insert'?2:0));
  const padded=r=>Array.from({length:width},(_,i)=>r[i]??'');
  const target=original.values.map(r=>padded(plan.mode==='insert'?
    [...r.slice(0,14),'','',...r.slice(14)]:r));
  target[0][14]=expected[14];target[0][15]=expected[15];
  if(plan.mode==='insert')sheet.insertColumnsBefore(15,2);
  else if(sheet.getMaxColumns()<16)sheet.insertColumnsAfter(sheet.getMaxColumns(),16-sheet.getMaxColumns());
  sheet.getRange(1,15,1,2).setValues([expected.slice(14)]);
  SpreadsheetApp.flush();
  const after=capture(book);
  if(!equal(Object.keys(before).sort(),Object.keys(after).sort())||
    Object.keys(before).some(name=>name!=='record_items'&&!equal(before[name],after[name]))||
    !equal(after.record_items.values.map(padded),target)||
    after.record_items.formulas.some(row=>row.some(x=>x!=='')))
   throw Error('POST_MIGRATION_VERIFY_FAILED: backup retained');
  const result={mode:plan.mode,backupVerified:true,existingRowsPreserved:true,extraHeaders:plan.extraHeaders};
  console.log('TRIAL_PACKAGE_COLUMNS_READY '+JSON.stringify(result));
  return 'TRIAL_PACKAGE_COLUMNS_READY';
 }finally{lock.releaseLock()}
}
