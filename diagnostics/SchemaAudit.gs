function kurashiAuditSchema() {
  const p=PropertiesService.getScriptProperties();
  const b=SpreadsheetApp.openById(p.getProperty('SPREADSHEET_ID'));
  const lines=[];
  const tabName='_schema_audit';
  lines.push('SCHEMA_AUDIT_META '+JSON.stringify({timezone:b.getSpreadsheetTimeZone(),scriptTimezone:Session.getScriptTimeZone(),version:p.getProperty('KURASHI_SCHEMA_VERSION')}));
  const active=p.getProperty('KURASHI_SCHEMA_VERSION')==='2'?KURASHI_SCHEMA_V2:KURASHI_NEW_SCHEMA;
  const names=new Set([...Object.keys(active),...b.getSheets().map(s=>s.getName()).filter(n=>n!==tabName)]);
  for(const name of names){
    const s=b.getSheetByName(name), expected=active[name]||[];
    if(!s){lines.push('SCHEMA_AUDIT_TABLE '+JSON.stringify({name,missing:true}));continue;}
    const rows=s.getLastRow(),cols=s.getLastColumn(),width=Math.min(s.getMaxColumns(),Math.max(cols,expected.length));
    const out={name,rows:Math.max(0,rows-1),cols,expected,maxColumns:s.getMaxColumns(),columns:[]};
    if(width){
      const range=s.getRange(1,1,Math.max(1,rows),width),v=range.getValues(),f=range.getFormulas(),n=range.getNumberFormats();
      for(let c=0;c<width;c++){
        const header=String(v[0][c]||''),types={},formats={};let formulas=0;
        for(let r=1;r<rows;r++){
          const x=v[r][c],t=x instanceof Date?'Date':x===''?'empty':typeof x;
          types[t]=(types[t]||0)+1;
          if(x!=='')formats[n[r][c]]=(formats[n[r][c]]||0)+1;
          if(f[r][c])formulas++;
        }
        out.columns.push({column:c+1,header,types,formats,formulas});
      }
      if(name==='processed_operations'){
        const c=v[0].indexOf('result'),statuses={};
        if(c>=0)for(let r=1;r<rows;r++){
          let status='invalid';
          try{const x=JSON.parse(String(v[r][c]));status=['prepared','completed','committed'].includes(x.status)?x.status:'other';}catch(e){}
          statuses[status]=(statuses[status]||0)+1;
        }
        out.statuses=statuses;
      }
    }
    lines.push('SCHEMA_AUDIT_TABLE '+JSON.stringify(out));
  }
  const output=lines.join('\n');
  if(output.length>49000)throw Error('Audit exceeds single cell limit');
  let tab=b.getSheetByName(tabName);
  if(tab && tab.getRange('A2').getValue()!=='KURASHI_SCHEMA_AUDIT_V1')throw Error('Unexpected existing audit tab');
  if(!tab){tab=b.insertSheet(tabName);tab.getRange('A2').setValue('KURASHI_SCHEMA_AUDIT_V1');}
  tab.getRange('A1').setValue(output);
  console.log('Audit saved to '+tabName+'!A1');
}

function kurashiAuditLegacyStock(){
 const b=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'));
 const read=name=>{const v=b.getSheetByName(name).getDataRange().getValues();return v.slice(1).map(r=>Object.fromEntries(v[0].map((k,i)=>[k,r[i]])));};
 const items=read('household_items'), products=read('products'), byId=new Map(items.map(x=>[x.household_item_id,x]));
 const out={products:products.length,legacyRows:0,missingLegacyTarget:0,missingCurrentTarget:0,differentTargets:0,comparisons:{},unmappedNonempty:{},orphanReferences:{}};
 const compare={category_id:'category_id',in_stock:'in_stock',memo:'sub_name',display_group:'name',sort_order:'sort_order',is_hidden:'is_hidden'};
 for(const p of products){
  if(p.household_item_id&&!byId.has(p.household_item_id))out.missingCurrentTarget++;
  if(p.stock_enabled===undefined||p.stock_enabled==='')continue;
  out.legacyRows++;
  const old=p.migrated_from_household_item_id, current=p.household_item_id;
  if(old&&!byId.has(old))out.missingLegacyTarget++;
  if(old&&current&&old!==current)out.differentTargets++;
  const target=byId.get(current||old);
  for(const [k,d] of Object.entries(compare)){
   if(p[k]===''||p[k]===undefined)continue;
   const counts=out.comparisons[k]||(out.comparisons[k]={same:0,different:0,noTarget:0});
   counts[!target?'noTarget':String(p[k])===String(target[d])?'same':'different']++;
  }
  for(const k of ['stock_enabled','list_mode','merged_into_product_id'])if(p[k]!==''&&p[k]!==undefined){
   const key=k+':'+(k==='stock_enabled'?String(p[k]):'present');out.unmappedNonempty[key]=(out.unmappedNonempty[key]||0)+1;
  }
 }
 const refs=[['products','household_item_id','household_items','household_item_id'],['record_items','linked_product_id','products','product_id'],['record_items','record_id','records','record_id'],['record_items','receipt_name_id','receipt_name_mappings','receipt_name_id'],['receipt_name_mappings','auto_match_product_id','products','product_id'],['receipt_name_mappings','chain_id','retail_chains','chain_id'],['records','chain_id','retail_chains','chain_id']];
 for(const [a,k,t,id] of refs){const ids=new Set(read(t).map(x=>x[id]));out.orphanReferences[a+'.'+k]=read(a).filter(x=>x[k]!==''&&!ids.has(x[k])).length;}
 const tab=b.getSheetByName('_schema_audit');
 if(!tab||tab.getRange('A2').getValue()!=='KURASHI_SCHEMA_AUDIT_V1')throw Error('Run schema audit first');
 tab.getRange('A3').setValue(JSON.stringify(out));console.log('Legacy audit saved to A3');
}

function kurashiRepairTrialSchema(){
 if(ScriptApp.getScriptId()!=='1I0l8OgHv2Mi9LhgAKpL-VGrpG2VJiTLhZMwuFDUtz6urddO2Gg3Ud0ci')throw Error('WRONG_TRIAL');
 const lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
 const p=PropertiesService.getScriptProperties(),id=p.getProperty('SPREADSHEET_ID');
 if(p.getProperty('KURASHI_SCHEMA_VERSION')!=='1')throw Error('LEGACY_REPAIR_DISABLED');
 if(!id||id!==p.getProperty('KURASHI_NEW_WORKBOOK_ID')||p.getProperty('KURASHI_HOUSEHOLD_FLAT_READY')!=='yes')throw Error('WRONG_WORKBOOK');
 const b=SpreadsheetApp.openById(id),eq=(a,c)=>JSON.stringify(a)===JSON.stringify(c);
 const capture=book=>Object.fromEntries(book.getSheets().map(s=>[s.getName(),{v:s.getDataRange().getValues(),f:s.getDataRange().getFormulas()}]));
 const before=capture(b),extras={household_items:['stock_management_enabled'],products:['merged_into_product_id','category_id','stock_enabled','in_stock','memo','display_group','sort_order','is_hidden','migrated_from_household_item_id','list_mode'],record_items:['purchase_package_quantity','purchase_package_unit','price_eligible','purchase_size_quantity','purchase_size_unit']};
 const jobs=[];
 for(const [name,expected] of Object.entries(KURASHI_NEW_SCHEMA)){
 const t=before[name];if(!t)throw Error('MISSING '+name);
 if(t.f.some(row=>row.some(Boolean)))throw Error('FORMULA '+name);
 if(eq(t.v[0],expected))continue;
 const prefix=name==='record_items'?expected.slice(0,14):expected;
 if(!extras[name]||!eq(t.v[0],[...prefix,...extras[name]]))throw Error('UNEXPECTED_HEADERS '+name);
 if(name!=='products'&&t.v.slice(1).some(row=>row.slice(prefix.length).some(x=>x!=='')))throw Error('UNEXPECTED_DATA '+name);
 jobs.push({name,prefix,expected});
 }
 if(!jobs.length)return console.log('TRIAL_SCHEMA_ALREADY_READY');
 for(const row of before.processed_operations.v.slice(1)){if(JSON.parse(String(row[3])).status!=='completed')throw Error('JOURNAL_NOT_COMPLETED');}
 const backup=b.copy('くらしストック_試作_旧列整理前_'+new Date().toISOString());
 if(backup.getId()===id||!eq(capture(backup),before))throw Error('BACKUP_FAILED');
 p.setProperty('KURASHI_TRIAL_SCHEMA_CLEANUP_BACKUP_ID',backup.getId());
 for(const {name,prefix,expected} of jobs){
 const s=b.getSheetByName(name),old=before[name].v;
 s.getRange(1,prefix.length+1,old.length,old[0].length-prefix.length).clearContent();
 if(expected.length>prefix.length)s.getRange(1,prefix.length+1,1,expected.length-prefix.length).setValues([expected.slice(prefix.length)]);
 }
 SpreadsheetApp.flush();
 const after=capture(b);
 for(const [name,t] of Object.entries(before)){
 const job=jobs.find(j=>j.name===name);
 if(!job){if(!eq(t,after[name]))throw Error('UNEXPECTED_CHANGE '+name);continue;}
 const target=t.v.map((row,i)=>i===0?job.expected:[...row.slice(0,job.prefix.length),...Array(job.expected.length-job.prefix.length).fill('')]);
 if(!eq(target,after[name].v))throw Error('VERIFY_FAILED '+name);
 }
 console.log('TRIAL_SCHEMA_REPAIRED '+JSON.stringify({tables:jobs.map(j=>j.name),backupVerified:true}));
 }finally{lock.releaseLock();}
}
