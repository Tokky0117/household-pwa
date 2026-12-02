function kurashiAuditSchema() {
  const p=PropertiesService.getScriptProperties();
  const b=SpreadsheetApp.openById(p.getProperty('SPREADSHEET_ID'));
  const lines=[];
  const tabName='_schema_audit';
  lines.push('SCHEMA_AUDIT_META '+JSON.stringify({timezone:b.getSpreadsheetTimeZone(),scriptTimezone:Session.getScriptTimeZone(),version:p.getProperty('KURASHI_SCHEMA_VERSION')}));
  const names=new Set([...Object.keys(KURASHI_NEW_SCHEMA),...b.getSheets().map(s=>s.getName()).filter(n=>n!==tabName)]);
  for(const name of names){
    const s=b.getSheetByName(name), expected=KURASHI_NEW_SCHEMA[name]||[];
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
