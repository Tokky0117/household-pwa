export function buildProductionV1Recovery(source){
 const replace=(from,to)=>{
  if(source.split(from).length!==2)throw Error('UNEXPECTED_V1_SOURCE: '+from.slice(0,70));
  source=source.replace(from,to);
 };
 replace("function kurashiSameSchemaRow_(name,a,b){\n  return KURASHI_NEW_SCHEMA[name].every(k=>String(a[k]??'')===String(b[k]??''));\n}",String.raw`// The v1 recovery journal serializes Sheets Date objects as ISO strings.
function kurashiV1DateCell_(name,key,value,book){
 const dateField=name==='records'&&key==='record_date';
 const instant=['created_at','updated_at','deleted_at','occurred_at','processed_at'].includes(key);
 if(!dateField&&!instant)return value;
 if(value===''||value==null)return value;
 const isDate=Object.prototype.toString.call(value)==='[object Date]';
 const iso=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
 if(!isDate&&!iso)return value;
 const d=isDate?value:new Date(value);
 if(!Number.isFinite(d.getTime()))return value;
 return dateField?Utilities.formatDate(d,book.getSpreadsheetTimeZone(),'yyyy-MM-dd'):d.toISOString();
}
function kurashiSameSchemaRow_(name,a,b,book){
 return KURASHI_NEW_SCHEMA[name].every(k=>String(kurashiV1DateCell_(name,k,a[k]??'',book))===String(kurashiV1DateCell_(name,k,b[k]??'',book)));
}`);
 for(const call of [
  'kurashiSameSchemaRow_(name,existing.value,entity)',
  'kurashiSameSchemaRow_(name,matches[0].value,entity)',
  'kurashiSameSchemaRow_(name,found[0].value,after)',
  'kurashiSameSchemaRow_(name,found[0].value,before)'
 ])replace(call,call.slice(0,-1)+',book)');
 replace("function kurashiSame_(a,b) {\n  const keys=KURASHI_NEW_SCHEMA.household_items;\n  return keys.every(k=>String(a[k]??'')===String(b[k]??''));\n}","function kurashiSame_(a,b,book) {\n  return kurashiSameSchemaRow_('household_items',a,b,book);\n}");
 for(const call of ['kurashiSame_(target[0].value,entity)','kurashiSame_(target[0].value,plan.before)','kurashiSame_(foundRow.value,next)','kurashiSame_(foundRow.value,prior)'])replace(call,call.slice(0,-1)+',book)');
 // Normalize only at comparison and bootstrap response boundaries. No schema
 // mutation, queue changes, request hashing changes, or journal rewriting.
 replace("headers.map((name,j)=>[name,values[j]])","headers.map((key,j)=>[key,kurashiV1DateCell_(name,key,values[j],book)])");
 return source;
}
