/** Offline-only builder: v1 production recovery compatibility, no deployment. */
import {buildProductionV1Recovery} from './build-production-v1-recovery.mjs';
function once(s,a,b){if(s.split(a).length!==2)throw Error('UNEXPECTED_SOURCE: '+a.slice(0,80));return s.replace(a,b)}
function section(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+a.length);if(i<0||j<i||s.indexOf(a,i+a.length)>=0)throw Error('UNEXPECTED_SECTION: '+a);return s.slice(i,j)}
export function buildV1SyncApi(v1,v2){
 let s=buildProductionV1Recovery(v1);
 const dispatch=section(v2,'function kurashiDispatchOperation_(','function kurashiReply_(');
 const last="    kurashiFail_('UNSUPPORTED','未対応の操作です');\n";
 s=once(s,section(s,"    if (action === 'item.create'",last)+last,
 "    if(action==='sync.recover'){\n      if(Object.keys(payload).length||input.operation_id)kurashiFail_('BAD_REQUEST','復旧要求が不正です');\n      return kurashiReply_({ok:true,data:kurashiRecoverPrepared_(user)});\n    }\n    return kurashiReply_({ok:true,data:kurashiDispatchOperation_(user,action,payload,input.operation_id)});\n");
 s=once(s,'function kurashiReply_(data) {',dispatch+'function kurashiReply_(data) {');
 let h=section(v2,'function kurashiPreparedJson_(','function kurashiPrepareOperation_(');
 h=once(h,'const schema=kurashiSchema_();','const schema=KURASHI_NEW_SCHEMA;');
 h=once(h,"entityId=table==='household_items'?'household_items':'itemgroup:'+plan.household_item_id;","entityId=table==='household_items'?'category:'+plan.category_id:'itemgroup:'+plan.household_item_id;");
 // Reconstruct only legacy delete requests whose original digest matches.
 // Other old requests still require the original device; never guess.
 h=once(h,'const {id,j,plan}=pending,payload=plan.recovery_payload;',[
  'const {id,j,plan}=pending;let payload=plan.recovery_payload;',
  "  if(!payload&&plan.action==='record.delete'&&plan.beforeRecord){",
  "   const record_id=String(plan.beforeRecord.record_id||''),version=Number(plan.beforeRecord.version);",
  '   if(record_id&&Number.isSafeInteger(version)&&version>0){',
  '    const candidate={record_id,version};',
  '    if(kurashiDigest_(plan.action,candidate)===String(j.request_hash))payload=candidate;',
  '   }','  }'].join('\n'));
 h=once(h,'kurashiVerifyPreparedRows_(book,hid,id,plan);','kurashiVerifyPreparedRows_(book,hid,id,plan);\n  pending.payload=payload;');
 h=once(h,'pending.plan.recovery_payload,pending.id','pending.payload,pending.id');
 // Disallow v1 accessor's legacy header extensions during recovery.
 h=once(h,"const book=kurashiBook_(),rows=kurashiRows_('processed_operations',book),ids=new Set(),prepared=[];",[
 'const book=kurashiBook_();',
 '  for(const [name,headers] of Object.entries(KURASHI_NEW_SCHEMA)){',
 '   const sheet=book.getSheetByName(name);',
 '   if(!sheet||sheet.getLastColumn()!==headers.length||JSON.stringify(sheet.getRange(1,1,1,headers.length).getValues()[0])!==JSON.stringify(headers))',
 "    kurashiFail_('SCHEMA_ERROR','保存先の列構成が不正です');",
 '  }',"  const rows=kurashiRows_('processed_operations',book),ids=new Set(),prepared=[];"].join('\n'));
 s=once(s,'function kurashiPrepareOperation_(book,hid,id,hash,plan){',h+'function kurashiPrepareOperation_(book,hid,id,hash,plan,payload){');
 if((s.match(/result:JSON.stringify\(plan\),processed_at:now/g)||[]).length!==4)throw Error('UNEXPECTED_PREPARE_COUNT');
 s=s.replaceAll('result:JSON.stringify(plan),processed_at:now','result:kurashiPreparedJson_(plan,payload,hash),processed_at:now');
 s=once(s,'result:JSON.stringify(plan),processed_at:plan.updated_at','result:kurashiPreparedJson_(plan,payload,hash),processed_at:plan.updated_at');
 if((s.match(/kurashiPrepareOperation_\(book,hid,id,check.hash,plan\)/g)||[]).length!==9)throw Error('UNEXPECTED_PREPARE_CALLS');
 s=s.replaceAll('kurashiPrepareOperation_(book,hid,id,check.hash,plan)','kurashiPrepareOperation_(book,hid,id,check.hash,plan,payload)');
 s=once(s,"function kurashiSameProduct_(a,b){\n  return KURASHI_NEW_SCHEMA.products.every(k=>String(a[k]??'')===String(b[k]??''));\n}","function kurashiSameProduct_(a,b,book){\n  return kurashiSameSchemaRow_('products',a,b,book);\n}");
 for(const call of ['kurashiSameProduct_(current[0].value,entity)','kurashiSameProduct_(current[0].value,plan.before)','kurashiSameProduct_(record.value,next)','kurashiSameProduct_(record.value,before)'])s=once(s,call,call.slice(0,-1)+',book)');
 // The old prepared plan may itself contain a serialized date. Normalize
 // the resulting record, not the original hash or the before image.
 for(const line of ["    kurashiEnsureNewRow_('records','record_id',plan.record,hid,book);","  kurashiRecordTransition_('records','record_id',plan.beforeRecord,plan.record,book);"])
  s=once(s,line,line.match(/^\s*/)[0]+"plan.record={...plan.record,record_date:kurashiV1DateCell_('records','record_date',plan.record.record_date,book)};\n"+line);
 // Keep calendar values textual on future writes, not just during reads.
 s=once(s,"  sheet.getRange(sheet.getLastRow()+1,1,1,headers.length)\n    .setValues([headers.map(k=>entry[k]===undefined||entry[k]===null?'':entry[k])]);",
 "  const row=sheet.getLastRow()+1;\n  if(name==='records')sheet.getRange(row,headers.indexOf('record_date')+1,1,1).setNumberFormat('@');\n  sheet.getRange(row,1,1,headers.length).setValues([headers.map(k=>kurashiV1DateCell_(name,k,entry[k]??'',book))]);");
 s=once(s,"  sheet.getRange(row,1,1,headers.length)\n    .setValues([headers.map(k=>entry[k]===undefined||entry[k]===null?'':entry[k])]);",
 "  if(name==='records')sheet.getRange(row,headers.indexOf('record_date')+1,1,1).setNumberFormat('@');\n  sheet.getRange(row,1,1,headers.length).setValues([headers.map(k=>kurashiV1DateCell_(name,k,entry[k]??'',book))]);");
 return s;
}
export function buildV1SyncClient(v1,v2){
 let s=v1;
 s=once(s,' const state=()=>({',section(v2,' const retryableBlock=',' const state=()=>')+' const state=()=>({');
 s=once(s,'  blocked:!!workspace.blocked,','  blocked:!!workspace.blocked,canRetry:retryableBlock(workspace.blocked),');
 s=once(s,' async function remoteBootstrap(){',section(v2,' async function requestWithRecovery(',' async function remoteBootstrap(){')+' async function remoteBootstrap(){');
 s=once(s,"  const raw=await request('bootstrap');","  const raw=await requestWithRecovery('bootstrap');");
 s=once(s,'     const result=await request(plan.action,plan.payload,plan.operationId);','     const result=await requestWithRecovery(plan.action,plan.payload,plan.operationId);');
 s=once(s,"'OPERATION_REUSED','RECOVERY_CONFLICT','VERSION_CONFLICT_RETRY_LIMIT',","'OPERATION_REUSED','RECOVERY_CONFLICT','RECOVERY_REQUIRED','VERSION_CONFLICT_RETRY_LIMIT',");
 s=once(s,'      await modify(ws=>{ws.blocked={id:op.id,message:e.message||e.code};return ws});','      await modify(ws=>{if(ws.queue[0]?.id===op.id)ws.blocked={id:op.id,reason:e.code||e.message,message:e.message||e.code};return ws});');
 s=once(s,section(s,' async function retry(){',' function itemsOf('),section(v2,' async function retry(){',' function itemsOf('));
 return s;
}
export function buildV1SyncUi({app,index,sw}){
 const from="    ${s.error&&s.queued&&!s.blocked?";
 app=once(app,from,"    ${s.error&&s.canRetry&&!s.busy?'<div class=\"formactions\">'+UI.button({label:'同期を再試行',variant:'tertiary',action:'retryLive'})+'</div>':''}\n"+from);
 app=once(app,"const APP_VERSION='0.99.41';","const APP_VERSION='0.99.42';");
 if((index.match(/99\.41-manual-record/g)||[]).length!==4)throw Error('UNEXPECTED_ASSET_VERSIONS');
 index=index.replaceAll('99.41-manual-record','99.42-sync-recovery');
 sw=once(sw,"const CACHE='household-ui-v99-manual-record-41';","const CACHE='household-ui-v99-sync-recovery-42';");
 return {app,index,sw};
}
