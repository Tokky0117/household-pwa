/* Shared versioned, local-only ChatGPT receipt import contract.
 * Root file is loaded by the PWA and the OCR laboratory. Never transmits
 * uploaded text or permits server-confirmed saves.
 */
(function(root){
'use strict';
/* Strict, read-only adapter from manually pasted ChatGPT JSON to the
 * same shape as KurashiReceiptStructure.parse(). No image/network/storage.
 * This is a candidate draft, never an authorized purchase record.
 */
const IMPORT_VERSION='kurashi-receipt-import-1';
const rootFields=['version','purchaseDate','storeName','taxBasis','taxTotal','receiptTotal','printedCount','items'];
const itemFields=['name','code','quantity','unitPrice','grossAmount','discount','netAmount','nameCandidate'];
const privatePattern=/(?:会員(?:番号|ID)?|カード(?:番号|会社|会員)|クレジット(?:売上|カード)|取引(?:ID|番号|ICD)|承認番号|受付番号|レシート(?:No|番号)|電話番号|有効期限|決済(?:番号|ID)|支払(?:方法|番号)|トークン|PayPay|楽天ペイ)/i;
const cardPattern=/(?:\d{4}[- ]?){3}\d{4}/;
const longDigits=/\d{10,}/;
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const exactKeys=(object,fields)=>Object.keys(object).every(k=>fields.includes(k));
const optionalInteger=(v,max=100000000)=>{
 if(v===null)return true;
 return Number.isSafeInteger(v)&&v>=0&&v<=max;
};
function cleanText(value,max,{optional=false}={}){
 if(value===null&&optional)return null;
 if(typeof value!=='string'||!value.trim()||value.length>max||
    /[\r\n\t<>]/.test(value)||privatePattern.test(value)||
    cardPattern.test(value)||longDigits.test(value))
  throw Error('NAME_OR_STORE_UNSAFE');
 return value.trim();
}
function validate(raw){
 if(!isObject(raw)||!exactKeys(raw,rootFields)||raw.version!==IMPORT_VERSION||
    !Array.isArray(raw.items)||raw.items.length<1||raw.items.length>100)
  throw Error('INVALID_RECEIPT_FORMAT');
 for(const key of rootFields)if(!(key in raw))throw Error('REQUIRED_FIELD_MISSING');
 if(raw.purchaseDate!==null&&!root.KurashiInputValidation.validDate(raw.purchaseDate))throw Error('DATE_INVALID');
 const storeName=cleanText(raw.storeName,80,{optional:true});
 if(!['included','excluded','unknown'].includes(raw.taxBasis)||
    !optionalInteger(raw.taxTotal)||!optionalInteger(raw.receiptTotal)||
    !optionalInteger(raw.printedCount,10000))
  throw Error('RECEIPT_TOTAL_INVALID');
 if(raw.taxBasis==='unknown'&&raw.taxTotal!==null)throw Error('TAX_BASIS_REQUIRED');
 const rows=raw.items.map((item,index)=>{
  if(!isObject(item)||!exactKeys(item,itemFields)||
     !itemFields.every(k=>k in item))throw Error('INVALID_ITEM_FIELDS');
  const name=item.name===null?null:cleanText(item.name,120);
  const nameCandidate=item.nameCandidate===null?null:cleanText(item.nameCandidate,80,{optional:true});
  if(item.code!==null&&(typeof item.code!=='string'||!/^(?:\d{4,8}|\d{13})$/.test(item.code)))
   throw Error('INVALID_PRODUCT_CODE');
  if(!name&&!item.code&&item.grossAmount===null&&item.netAmount===null)throw Error('ITEM_NOT_IDENTIFIABLE');
  if(!optionalInteger(item.quantity,999)||item.quantity===0||
     !optionalInteger(item.unitPrice)||!optionalInteger(item.grossAmount)||
     !optionalInteger(item.discount)||!optionalInteger(item.netAmount))
   throw Error('INVALID_ITEM_AMOUNT');
  if(item.discount!==null&&item.grossAmount!==null&&item.discount>item.grossAmount)
   throw Error('DISCOUNT_GREATER_THAN_AMOUNT');
  return {name:name||'',nameCandidate,productCode:item.code,quantity:item.quantity,
   unitPrice:item.unitPrice,grossAmount:item.grossAmount,
   discount:item.discount,netAmount:item.netAmount,order:index+1};
 });
 return {purchaseDate:raw.purchaseDate,storeName,taxBasis:raw.taxBasis,
  taxTotal:raw.taxTotal,receiptTotal:raw.receiptTotal,printedCount:raw.printedCount,rows};
}
function makeReceipt(raw){
 const data=validate(raw),items=data.rows.map((row,index)=>{
  const issues=[];
  if(row.quantity===null)issues.push('quantity_missing');
  else issues.push('import_quantity_unverified');
  if(row.grossAmount===null||row.discount===null||row.netAmount===null)
   issues.push('amount_incomplete');
  else if(row.grossAmount-row.discount!==row.netAmount)
   issues.push('line_amount_mismatch');
  if(row.quantity!==null&&row.unitPrice!==null&&row.grossAmount!==null&&
     row.quantity*row.unitPrice!==row.grossAmount)
   issues.push('unit_quantity_mismatch');
  if(!row.name)issues.push('missing_product_name');
  return {
   name:row.name,rawName:row.name,nameCandidate:row.nameCandidate,productCode:row.productCode,
   quantity:row.quantity,quantitySource:'inferred_candidate',
   quantityCandidate:row.quantity,unitPrice:row.unitPrice,
   grossAmount:row.grossAmount,discount:row.discount,
   netAmount:row.netAmount,taxBasis:data.taxBasis,
   taxIncludedAmount:data.taxBasis==='included'?row.netAmount:null,
   sourceLines:[],rawLines:[],ocrQuantityToken:null,issues
  };
 });
 const netSum=items.every(i=>i.netAmount!==null)?
  items.reduce((sum,i)=>sum+i.netAmount,0):null;
 const grossSum=items.every(i=>i.grossAmount!==null)?
  items.reduce((sum,i)=>sum+i.grossAmount,0):null;
 const discountSum=items.every(i=>i.discount!==null)?
  items.reduce((sum,i)=>sum+i.discount,0):null;
 const quantity=items.every(i=>i.quantity!==null)?
  items.reduce((sum,i)=>sum+i.quantity,0):null;
 const expectedTotal=netSum===null?null:
  data.taxBasis==='included'?netSum:
  data.taxBasis==='excluded'&&data.taxTotal!==null?netSum+data.taxTotal:null;
 const consistency=items.every(i=>
  !i.issues.includes('line_amount_mismatch')&&!i.issues.includes('unit_quantity_mismatch'));
 return {
  importSource:'chatgpt_paste',rawText:'',purchaseDate:data.purchaseDate,
  storeName:data.storeName,items,adjustments:[],warnings:[],
  receiptTotal:data.receiptTotal,subtotal:null,taxTotal:data.taxTotal,
  taxBreakdown:[],taxBasis:data.taxBasis,printedCount:data.printedCount,
  reconciliation:{
   itemCount:items.length,quantity,quantityVerified:false,
   candidateCountMatches:quantity!==null&&data.printedCount!==null?
    quantity===data.printedCount:null,
   printedCountMatches:null,grossSum,discountSum,netSum,expectedTotal,
   // An arithmetic match can hold without implying the AI extraction is correct.
   totalMatches:expectedTotal===null||data.receiptTotal===null?null:
    consistency&&expectedTotal===data.receiptTotal,
   subtotalMatches:null,individualItemsVerified:false
  }
 };
}
/**
 * Normalize only presentation glitches seen in pasted ChatGPT output. Never
 * infer missing prices/quantities and never use eval or executable repair.
 * The sample "items": {row},{row} is repaired only when its braces are
 * balanced and JSON.parse of the single changed shape succeeds.
 */
function extractJson(source){
 let text=source.trim().replace(/^\`\`\`(?:json)?\s*/i,'').replace(/\s*\`\`\`$/,'');
 const begin=text.indexOf('{'),end=text.lastIndexOf('}');
 if(begin<0||end<=begin)throw Error('JSON_OBJECT_MISSING');
 text=text.slice(begin,end+1).replace(/[“”]/g,'"');
 try{return JSON.parse(text)}catch(_){}
 // Repair only the specific missing-array-brackets pattern:
 // "items": {row1}, {row2}, ... {rowN} }
 const marker=/"items"\s*:\s*\{/g,found=[...text.matchAll(marker)];
 if(found.length!==1)throw Error('INVALID_JSON_SYNTAX');
 const i=found[0].index+found[0][0].length-1;
 const left=text.slice(0,i),right=text.slice(i);
 // The final brace closes the root object; the preceding one closes last row.
 if(!/\}\s*\}\s*$/.test(right))throw Error('INVALID_JSON_SYNTAX');
 const fixed=left+'['+right.replace(/\}(\s*\})\s*$/,'}]$1');
 try{
  const result=JSON.parse(fixed);
  if(!Array.isArray(result.items)||result.items.length<2)
   throw Error('INVALID_JSON_SYNTAX');
  return result;
 }catch(_){throw Error('INVALID_JSON_SYNTAX')}
}
function normalizeImport(raw){
 if(!isObject(raw))throw Error('INVALID_RECEIPT_FORMAT');
 const fields=['version','purchaseDate','storeName','taxBasis','taxTotal','receiptTotal','printedCount','items'];
 const result=Object.fromEntries(fields.map(k=>[k,raw[k]??null]));
 result.version=IMPORT_VERSION;
 result.taxBasis=result.taxBasis??'unknown';
 if(!Array.isArray(result.items)){
  if(isObject(result.items))result.items=[result.items];
  else throw Error('ITEMS_ARRAY_REQUIRED');
 }
 const keys=['name','code','quantity','unitPrice','grossAmount','discount','netAmount','nameCandidate'];
 result.items=result.items.map((line,index)=>{
  if(!isObject(line))throw Error('ITEM_INVALID_'+(index+1));
  return Object.fromEntries(keys.map(k=>[k,line[k]??null]));
 });
 return result;
}
function parseChatGptReceiptJson(source){
 if(typeof source!=='string'||source.length>30000||!source.trim())throw Error('JSON_SIZE_OR_EMPTY');
 return makeReceipt(normalizeImport(extractJson(source)));
}
// Adjustments are local only. Every change is revalidated and recomputed;
// no actor can mutate source IDs or inject unlisted fields.
function editChatGptReceiptDraft(receipt,index,patch){
 if(receipt?.importSource!=='chatgpt_paste'||!Array.isArray(receipt.items)||
    !Number.isInteger(index)||index<0||index>=receipt.items.length||
    !isObject(patch)||!exactKeys(patch,itemFields)||Object.keys(patch).length===0)
  throw Error('DRAFT_EDIT_INVALID');
 const raw={
  version:IMPORT_VERSION,purchaseDate:receipt.purchaseDate,
  storeName:receipt.storeName,taxBasis:receipt.taxBasis,
  taxTotal:receipt.taxTotal,receiptTotal:receipt.receiptTotal,
  printedCount:receipt.printedCount,
  items:receipt.items.map(i=>({
   name:i.name||null,nameCandidate:i.nameCandidate||null,code:i.productCode,quantity:i.quantity,
   unitPrice:i.unitPrice,grossAmount:i.grossAmount,discount:i.discount,
   netAmount:i.netAmount
  }))
 };
 raw.items[index]={...raw.items[index],...patch};
 return makeReceipt(raw);
}
function draftQuality(receipt){
 if(receipt?.importSource!=='chatgpt_paste')throw Error('DRAFT_INVALID');
 return {
  items:receipt.items.length,
  uncertainQuantities:receipt.items.filter(i=>i.issues.some(s=>s==='quantity_missing'||s==='import_quantity_unverified')).length,
  incompleteAmounts:receipt.items.filter(i=>i.issues.includes('amount_incomplete')).length,
  mismatchedAmounts:receipt.items.filter(i=>i.issues.includes('line_amount_mismatch')).length,
  totalMatches:receipt.reconciliation.totalMatches,
  countMatches:receipt.reconciliation.candidateCountMatches
 };
}


function makeChatGptReceiptPrompt(ocrReference=''){
 return [
  '添付レシート画像を最優先に、印字された購入明細だけを読み取ってください。',
  '下に「参考読み取り結果」がある場合は位置・文字の手掛かりとして利用してください。ただし読み取り結果が誤っている可能性があるため、画像と矛盾すれば画像を優先してください。',
  '読み取り結果に記載のない商品を推測で作ったり、対応が不明な読み取り行を勝手に他商品へ統合しないでください。',
  '出力は標準JSONオブジェクトのみ。キー・文字列は半角ダブルクォーテーション(")で囲み、説明文やMarkdownのコードフェンスは付けないでください。',
  'itemsは必ず[ と ]で囲んだ配列にし、各商品を{ と }で囲んでカンマで区切ってください。',
  '会員・決済・取引・カード・電話番号などの個人情報を出力しないでください。',
  '画像から確認できない商品名・数量・税率・商品コード・値引きやメーカーを推測で補わず、nullにしてください。',
  'nameはレシートの読み取り表記をそのまま記載し、誤字に見えても勝手に正式商品名へ置き換えないでください。nameCandidateは参考用の自然な商品名候補で、確信がなければnullとします。商品名中の「20個入」は購入数量ではありません。quantityは購入数量です。',
  'grossAmountは値引前の明細合計、discountは値引額の正の整数、netAmountは値引後の明細合計です。',
  '明確に値引きがないと読み取れる場合だけdiscountを0にし、不明なら不明にします。',
  '金額と数量は円・個の整数で、¥や桁区切り記号を含めません。数字が読み取れない場合はnull。',
  '税が合計の外に加算される場合taxBasisはexcluded、既に含まれる場合included、不明ならunknown。unknownならtaxTotalはnull。',
  'レシート全体の値引きを根拠なく個々の商品に配分しないでください。',
  '各明細には以下のキーをすべて含めてください。追加キーは使用しないでください。',
  JSON.stringify({
   version:IMPORT_VERSION,purchaseDate:null,storeName:null,taxBasis:'unknown',
   taxTotal:null,receiptTotal:null,printedCount:null,items:[{
    name:null,nameCandidate:null,code:null,quantity:null,unitPrice:null,
    grossAmount:null,discount:null,netAmount:null
   }]
  },null,2)
 ].concat(ocrReference?['','参考読み取り結果（原本より優先しない）:',String(ocrReference).slice(0,18000)]:[]).join('\n');
}


// OCR-assist and full-photo reconstruction are separate, versioned contracts.
// Reconstructed items never acquire fake OCR IDs or OCR aliases.
const REBUILD_VERSION='kurashi-receipt-rebuild-1';
// A product suggestion is only a proposal for the UI. No product is linked or
// created when the ChatGPT response is imported.
function parseProductSuggestion(value){
 if(value===undefined||value===null)return null; // old JSON remains valid
 if(!isObject(value)||!Object.prototype.hasOwnProperty.call(value,'existingName')||
    !Object.prototype.hasOwnProperty.call(value,'newName')||
    Object.keys(value).some(k=>!['existingName','newName','packageQuantity','packageUnit'].includes(k)))
  throw Error('INVALID_PRODUCT_SUGGESTION');
 const existingName=value.existingName===null?null:cleanText(value.existingName,80,{optional:true});
 const newName=value.newName===null?null:cleanText(value.newName,80,{optional:true});
 if(existingName&&newName)throw Error('INVALID_PRODUCT_SUGGESTION');
 const qty=value.packageQuantity??null,unit=value.packageUnit??null;
 if((qty===null)!==(unit===null)||(qty!==null&&
    (!Number.isFinite(qty)||typeof qty!=='number'||qty<=0||qty>100000||
     !['個','本','枚','g','kg','mL','L'].includes(unit))))
  throw Error('INVALID_PRODUCT_PACKAGE');
 return existingName||newName||qty!==null?
   {existingName,newName,packageQuantity:qty,packageUnit:unit}:null;
}
function parseChatGptOcrRebuildJson(source){
 if(typeof source!=='string'||source.length>30000||!source.trim())
  throw Error('JSON_SIZE_OR_EMPTY');
 const raw=extractOcrAssistJson(source);
 if(!isObject(raw)||!['items,printedCount,receiptDate,receiptTotal,version',
       'items,printedCount,receiptDate,receiptTotal,storeName,version']
     .includes(Object.keys(raw).sort().join(','))||
    raw.version!==REBUILD_VERSION||!Array.isArray(raw.items)||
    raw.items.length<1||raw.items.length>100)
  throw Error('INVALID_REBUILD_FORMAT');
 let date=null;
 if(raw.receiptDate!==null){
  if(!root.KurashiInputValidation.validDate(raw.receiptDate))throw Error('REBUILD_DATE_INVALID');
  date=raw.receiptDate;
 }
 const storeName=raw.storeName===undefined?null:cleanText(raw.storeName,80,{optional:true});
 if(!optionalInteger(raw.receiptTotal)||!optionalInteger(raw.printedCount,10000))
  throw Error('REBUILD_TOTAL_INVALID');
 const items=raw.items.map(line=>{
  if(!isObject(line)||!['amount,name,quantity','amount,name,productSuggestion,quantity']
   .includes(Object.keys(line).sort().join(',')))
   throw Error('INVALID_REBUILD_ITEM');
  const name=line.name===null?null:cleanText(line.name,120);
  if(!optionalInteger(line.quantity,999)||line.quantity===0||
     !optionalInteger(line.amount)||(!name&&line.amount===null))
   throw Error('INVALID_REBUILD_ITEM');
  return {name,quantity:line.quantity,amount:line.amount,
   productSuggestion:parseProductSuggestion(line.productSuggestion)};
 });
 return {version:REBUILD_VERSION,receiptDate:date,storeName,
  receiptTotal:raw.receiptTotal,printedCount:raw.printedCount,items};
}
function parseChatGptOcrResponse(source){
 if(typeof source!=='string'||source.length>30000||!source.trim())
  throw Error('JSON_SIZE_OR_EMPTY');
 const raw=extractOcrAssistJson(source);
 if(raw?.version===REBUILD_VERSION)
  return parseChatGptOcrRebuildJson(source);
 if(raw?.version===ASSIST_VERSION)
  return parseChatGptOcrAssistJson(source);
 throw Error('INVALID_OCR_RESPONSE_VERSION');
}
// Receipt assistant v2: candidate names only, bound to existing PWA OCR IDs.
const ASSIST_VERSION='kurashi-receipt-assist-1';
// Parse only the first structured JSON; explanatory OCR diagnosis stays outside.
function parseReadableReceipt(source){
 let t=String(source).trim().replace(/^以下をコピーしてアプリに貼り付けてください。\s*/u,'');
 const fence=/^\x60\x60\x60(?:text)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60(?=\s|$)/u.exec(t);
 if(fence)t=fence[1];
 const lines=t.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const header=Object.create(null),rows=[];let row=null,ended=false;
 for(const line of lines){
  if(line==='取込終了'){ended=true;break;}
  const start=/^明細(\d+)$/u.exec(line);
  if(start){if(Number(start[1])!==rows.length+1)throw Error('INVALID_READABLE_RECEIPT');row=Object.create(null);rows.push(row);continue;}
  const field=/^([^：:]+)[：:]\s*(.*)$/u.exec(line);
  if(!field)throw Error('INVALID_READABLE_RECEIPT');
  const key=field[1],value=field[2],dest=row||header;
  if(Object.prototype.hasOwnProperty.call(dest,key))throw Error('INVALID_READABLE_RECEIPT');
  dest[key]=value;
 }
 if(!ended||!rows.length||rows.length>100)throw Error('INVALID_READABLE_RECEIPT');
 const rebuild=header['解析形式']==='写真から再解析';
 if(!rebuild&&header['解析形式']!=='読み取り結果の修正')throw Error('INVALID_READABLE_RECEIPT');
 const text=x=>x===undefined||x==='不明'||x==='なし'?null:x;
 const number=x=>{if(x==='不明')return null;if(!/^\d+$/u.test(x||''))throw Error('INVALID_READABLE_RECEIPT');return Number(x);};
 const exact=(obj,keys)=>{if(Object.keys(obj).sort().join('|')!==keys.slice().sort().join('|'))throw Error('INVALID_READABLE_RECEIPT');};
 exact(header,rebuild?['解析形式','店舗','購入日','合計金額','購入点数']:['解析形式']);
 const items=rows.map(x=>{
  const neutral=Object.prototype.hasOwnProperty.call(x,'商品名候補');
  exact(x,[...(rebuild?['商品名']:['行ID','読み取り名']), '数量','税込金額',...(neutral?['商品名候補']:['既存商品候補','新規商品候補']),'内容量']);
  let qty=null,unit=null;
  if(x['内容量']!=='不明'){const m=/^(\d+(?:\.\d+)?)\s*(個|本|枚|g|kg|mL|L)$/u.exec(x['内容量']);if(!m)throw Error('INVALID_READABLE_RECEIPT');qty=Number(m[1]);unit=m[2];}
  const productSuggestion={existingName:neutral?null:text(x['既存商品候補']),newName:text(x[neutral?'商品名候補':'新規商品候補']),packageQuantity:qty,packageUnit:unit};
  const fields={quantity:number(x['数量']),amount:number(x['税込金額']),productSuggestion};
  return rebuild?{name:text(x['商品名']),...fields}:{rowId:x['行ID'],ocrName:x['読み取り名'],...fields};
 });
 return rebuild?{version:REBUILD_VERSION,receiptDate:text(header['購入日'])?.replaceAll('/','-')??null,storeName:text(header['店舗']),receiptTotal:number(header['合計金額']),printedCount:number(header['購入点数']),items}:{version:ASSIST_VERSION,items};
}
function extractOcrAssistJson(source){
 const trimmed=source.trim();
 if(/^(?:以下をコピーしてアプリに貼り付けてください。\s*)?(?:\x60\x60\x60(?:text)?\s*)?解析形式[：:]/u.test(trimmed))return parseReadableReceipt(trimmed);
 if(trimmed.startsWith('```')){
  const fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```(?=\s|$)/i.exec(trimmed);
  if(!fence)throw Error('ASSIST_JSON_BLOCK_REQUIRED');
  try{return JSON.parse(fence[1].replace(/[“”]/g,'"'))}
  catch(_){throw Error('INVALID_OCR_ASSIST_JSON')}
 }
 if(!trimmed.startsWith('{'))throw Error('ASSIST_JSON_FIRST_REQUIRED');
 const plain=trimmed.replace(/[“”]/g,'"');
 let level=0,inQuote=false,escaped=false,end=-1;
 for(let i=0;i<plain.length;i++){
  const c=plain[i];
  if(inQuote){
   if(escaped)escaped=false;
   else if(c==='\\')escaped=true;
   else if(c==='"')inQuote=false;
  }else if(c==='"')inQuote=true;
  else if(c==='{')level++;
  else if(c==='}'){
   level--;
   if(level===0){end=i+1;break;}
   if(level<0)throw Error('INVALID_OCR_ASSIST_JSON');
  }
 }
 if(end<0||level!==0||inQuote)throw Error('INVALID_OCR_ASSIST_JSON');
 try{return JSON.parse(plain.slice(0,end))}
 catch(_){throw Error('INVALID_OCR_ASSIST_JSON')}
}

function parseChatGptOcrAssistJson(source){
 if(typeof source!=='string'||source.length>30000||!source.trim())
  throw Error('JSON_SIZE_OR_EMPTY');
 const raw=extractOcrAssistJson(source);
 if(!isObject(raw)||!['items,version','items,storeName,version']
  .includes(Object.keys(raw).sort().join(','))||
  raw.version!==ASSIST_VERSION||!Array.isArray(raw.items)||
  !raw.items.length||raw.items.length>100)
  throw Error('INVALID_OCR_ASSIST_FORMAT');
 const seen=new Set();
 const items=raw.items.map(entry=>{
  if(!isObject(entry)||!['ocrName,rowId','amount,ocrName,quantity,rowId',
   'nameCandidate,ocrName,rowId','amount,nameCandidate,ocrName,quantity,rowId']
   .includes(Object.keys(entry).filter(k=>k!=='productSuggestion').sort().join(','))||
   (Object.prototype.hasOwnProperty.call(entry,'productSuggestion')&&
    !isObject(entry.productSuggestion)&&entry.productSuggestion!==null)||
   typeof entry.rowId!=='string'||!(/^[A-Za-z0-9_-]{1,80}$/).test(entry.rowId)||
   typeof entry.ocrName!=='string'||entry.ocrName.length>120||
   /[\r\n\t<>]/.test(entry.ocrName)||privatePattern.test(entry.ocrName)||
   cardPattern.test(entry.ocrName)||
   (entry.nameCandidate!==undefined&&entry.nameCandidate!==null&&
    typeof entry.nameCandidate!=='string')||
   (entry.amount!==undefined&&!optionalInteger(entry.amount))||
   (entry.quantity!==undefined&&(!optionalInteger(entry.quantity,999)||entry.quantity===0)))
   throw Error('INVALID_OCR_ASSIST_ITEM');
  if(seen.has(entry.rowId))throw Error('OCR_ROW_DUPLICATE');
  seen.add(entry.rowId);
  return {
   rowId:entry.rowId,
   ocrName:entry.ocrName,
   nameCandidate:entry.nameCandidate==null?null:
    cleanText(entry.nameCandidate,80,{optional:true}),
   quantity:entry.quantity??null,amount:entry.amount??null,
   productSuggestion:parseProductSuggestion(entry.productSuggestion)
  };
 });
 return {version:ASSIST_VERSION,
  storeName:raw.storeName===undefined?null:cleanText(raw.storeName,80,{optional:true}),
  items};
}
// Compact photo-first instruction, with exact OCR row identity for the importer.
function makeChatGptOcrAssistPrompt(ocrReference){
 if(typeof ocrReference!=='string'||ocrReference.length>18000)
  throw Error('OCR_REFERENCE_REQUIRED');
 let r;
 try{r=JSON.parse(ocrReference)}catch(_){throw Error('OCR_REFERENCE_INVALID')}
 if(!isObject(r)||!Array.isArray(r.items)||!r.items.length||r.items.length>100||
  r.items.some(x=>!isObject(x)||typeof x.rowId!=='string'||
   typeof x.ocrName!=='string'))throw Error('OCR_REFERENCE_INVALID');
 const show=x=>x===null||x===undefined||x===''?'不明':String(x);
 const moneyOrigin={allocated:'税額配賦による計算値',
  'ocr-parsed':'読み取り明細額','chatgpt-photo-candidate':'写真解析候補',unknown:'不明'};
 const lines=r.items.map((x,i)=>{
  const qty=show(x.quantity)+(x.quantityUncertain?'（仮値・要確認）':'（読み取り候補）');
  const amount='税込='+show(x.taxIncludedAmount)+'円（'+
   (moneyOrigin[x.amountOrigin]||show(x.amountOrigin))+'）'+
   (x.taxExcludedAmount!=null?'、税抜='+x.taxExcludedAmount+'円':'')+
   (x.allocatedTax!=null?'、配賦税='+x.allocatedTax+'円':'');
  return (i+1)+'. 行ID='+x.rowId+' / 読み取り名='+JSON.stringify(x.ocrName)+
   ' / 数量='+qty+' / '+amount;
 });
 const quantityCandidates=r.items.every(x=>Number.isSafeInteger(x.quantity)&&x.quantity>0)?
  r.items.reduce((sum,x)=>sum+x.quantity,0):null;
 const countMismatch=Number.isSafeInteger(r.printedCount)&&quantityCandidates!==null&&
  r.printedCount!==quantityCandidates;
 const storeStatus={matched:'登録店舗1件と一致',ambiguous:'複数の登録店舗と一致（自動選択せず）',
  'no-registered-match':'登録済み店舗名・別名と一致せず',
  'no-header':'読み取り上部に店舗名を特定できる根拠なし'};
 const diagnostics=(r.nameLinkDiagnostics||[]).map(x=>x.rowId+'：'+
  show(x.status)+'（近傍文字行'+show(x.nearbyTextRows)+
  '、名前候補'+show(x.eligibleNameRows)+'）');
 const assist={version:ASSIST_VERSION,items:[{rowId:'読み取り行IDをそのまま',
  ocrName:'読み取り名をそのまま',quantity:null,amount:null,
  productSuggestion:{existingName:null,newName:null,packageQuantity:null,packageUnit:null}}]};
 const rebuild={version:REBUILD_VERSION,receiptDate:null,
  receiptTotal:null,printedCount:null,items:[{name:'写真に印字された商品名',quantity:null,amount:null,
  productSuggestion:{existingName:null,newName:null,packageQuantity:null,packageUnit:null}}]};
 return [
  'くらしストック｜レシート写真の確認',
  '',
  '【写真を最優先】',
  '画像がない／開けない場合は「レシート写真を添付してください。」のみ返し、取込用の定型文は作成しない。読み取り結果だけで商品を補完しない。',
  '写真そのものを目視で読み、対象レシートを背景・別レシートから分離する。商品行、商品名・コード、数量、値引き、税額、購入日、店舗、印字合計を独立して照合し、参考読み取りは後で比較する。',
  '',
  '【独立した検算】',
  '購入商品と商品コード行、値引きやクーポン、税額、ポイント、決済情報、小計・合計を区別する。同じ商品が別行なら統合せず、商品名中の内容量を購入数量と誤認しない。',
  'レジ袋も検算に必要なため、取込用の明細に含める。登録対象からの除外はアプリ側で行う。',
  '値引き後の明細金額、数量合計と印字点数、税率別の課税対象額・税額・印字合計を照合する。数量1が仮値の場合は写真の数量・単価行を調べ、数量差だけで商品や個数を推測しない。税や値引きを二重計上せず、ポイント支払は商品値引きにしない。',
  '商品別税込額が印字されない外税レシートで、値引き後税抜明細額と税率別印字税額が確定していれば、税率ごとに税抜金額比で配賦し、端数は最大剰余法（同点は印字順）で割り当てる。全額を検算した商品別税込額は計算値として使用可。印字額と偽らず、根拠が不足する額は不明。',
  '',
  '【2種類の解析形式のどちらか1つだけを選ぶ】',
  'A：写真と読み取り結果の商品行が1対1対応 → kurashi-receipt-assist-1。rowId・ocrName・行順・行数を変えない。店舗名は推定・出力しない。商品名の自然な補正・登録候補はproductSuggestionだけに記す。quantityは購入数量、amountは値引き後の税込明細合計（行の全購入数量分）。不明なら不明。数量だけの誤読は行を再構築せず、この形式で補正する。',
  'B：別レシートの混入・商品行の欠落や余分・行の分割や結合・コードだけの商品名・金額対応の破綻 → kurashi-receipt-rebuild-1。写真で確認した購入商品だけを印字順に記載し、元読み取り行IDを使わない。クルーネックとVネック等の異なる形状や、同じ商品の別印字行を統合しない。分からないname・quantity・amount・日付・店舗・合計・点数は不明。',
  '不明な文字や税込明細合計は不明と記し、アプリ確認画面に残す。対象レシートが確定できない、または重大な矛盾が未解決のときだけ取込用の定型文の出力を停止し、何番目の商品のどの値を確認する必要があるか質問する。ユーザー確認後は確定内容を維持して再検算。',
  '',
  '【商品名・内容量の推定】',
  '登録済みかどうかはアプリが判定する。商品一覧との照合・新規登録の判定は行わず、写真から商品の正式名称を推定し、商品名候補を1件だけ記す。可能ならウェブ検索で確認し、根拠なくメーカーや規格を補わない。特定できない場合はなし。読み取り原文・行ID・数量を商品候補のために書き換えない。候補は未確認で、登録と紐付けは利用者が選ぶ。',
  '商品名候補の内容量はproductSuggestion.packageQuantity（数値）とpackageUnit（個・本・枚・g・kg・mL・L）に記す。包装全体の内容量を示し、80g×3袋なら240g。購入数量quantityとは区別する。写真や印字から根拠がない場合や、複数容量で合計の意味が曖昧なら内容量は不明。商品名・内容量とも候補であり登録時に利用者が確認する。',
  '',
  '【出力】',
  '回答の最初に「以下をコピーしてアプリに貼り付けてください。」と書き、次にtextコードブロック1つで次の定型文を出力。その後に短い「読み取り結果の説明」（商品行数・誤読・構造問題・未確定事項・写真から確認できた店舗名）を書く。項目名・明細番号を維持し、金額は円記号やカンマなしの整数、不明値は不明、商品候補なしはなし。内容量は120gのように数値と単位を記す。最後に取込終了と記す。カード・決済・会員番号・電話番号・住所は禁止。',
  '形式A：\n解析形式：読み取り結果の修正\n明細1\n行ID：元の行ID\n読み取り名：元の読み取り名\n数量：1\n税込金額：298\n商品名候補：なし\n内容量：不明\n取込終了',
  '形式B：\n解析形式：写真から再解析\n店舗：不明\n購入日：不明\n合計金額：298\n購入点数：1\n明細1\n商品名：写真に印字された商品名\n数量：1\n税込金額：298\n商品名候補：なし\n内容量：不明\n取込終了',
  '上記の明細ブロックを全商品分繰り返し、取込終了は最後に1回だけ記載。内部項目のrowIdは行ID、ocrNameは読み取り名、quantityは数量、amountは税込金額、商品名候補は推定した名称、packageQuantity/packageUnitは内容量に対応する。JSONは出力しない。',
  '',
  '【参考読み取り結果（写真より優先しない候補）】',
  '購入日候補：'+show(r.receiptDate)+' / 店舗候補：'+show(r.store),
  '印字合計候補：'+show(r.receiptTotal)+'円 / 印字購入点数候補：'+show(r.printedCount)+'点',
  '読み取り数量候補合計：'+show(quantityCandidates)+'点'+
   (r.items.some(x=>x.quantityUncertain)?'（仮値を含む）':''),
  ...(countMismatch?['数量不一致：印字点数と読み取り数量候補が異なる。写真の数量・単価行を確認し、差の分だけ推測で変更しない。']:[]),
  ...(r.quantitySignals?['読み取り数量行診断：数量行分類='+show(r.quantitySignals.recognizedRows)+
   '行 / 明細への対応='+show(r.quantitySignals.linkedRows)+
   '行 / 未対応='+show(r.quantitySignals.unresolvedRows)+
   '行 / 数量×単価の文字候補='+show(r.quantitySignals.fragmentRows)+
   '行（いずれも読み取り候補で、写真の確認ではない）',
   ...(Array.isArray(r.quantitySignals.linkedItemNumbers)?
    ['数量行を結合した読み取り明細番号：'+
     (r.quantitySignals.linkedItemNumbers.length?
      r.quantitySignals.linkedItemNumbers.join('、'):'なし')+
     '（番号は上記読み取り明細の順番。数量が正しいことを意味しない）']:[])]:[]),
  ...(r.storeMatchDiagnostics?['読み取り店舗照合診断：'+
   (storeStatus[r.storeMatchDiagnostics.status]||'状態不明')+
   ' / 上部の英字候補='+show(r.storeMatchDiagnostics.headerLatinCandidates)+
   '行（店舗名とは限らない）']:[]),
  '税区分：'+({included:'内税',excluded:'外税'}[r.taxBasis]||'不明')+
   ' / 税額配賦：'+(r.taxBasis==='included'?'対象外（内税）':show(r.taxAllocationStatus)),
  '値引後'+({included:'税込',excluded:'税抜'}[r.taxBasis]||'税区分不明')+'明細合計：'+
   show(r.taxDiagnostics?.netSum)+'円 / 印字小計：'+
   show(r.taxDiagnostics?.subtotal)+'円 / 税額：'+show(r.taxDiagnostics?.taxTotal)+'円',
  '',
  '読み取り明細（行ID・読み取り名は取込用の定型文にも完全一致させる）：',
  ...lines,
  ...(diagnostics.length?['','商品コードの行対応診断：',...diagnostics]:[])
 ].join('\n');
}

// Price-evidence contract v2. Kept separate from the active legacy importer
// until the review screen can edit and persist the complete evidence model.
// User-facing output remains a copyable Japanese text block, not JSON.
const PRICING_ASSIST_VERSION='kurashi-receipt-assist-2';
const PRICING_REBUILD_VERSION='kurashi-receipt-rebuild-2';
function parseChatGptPricingResponse(source,reference=null){
 if(typeof source!=='string'||!source.trim()||source.length>30000)throw Error('PRICING_TEXT_SIZE');
 let t=source.trim().replace(/^以下をコピーしてアプリに貼り付けてください。\s*/u,'');
 const fence=/^\x60\x60\x60(?:text)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60\x60\x60(?=\s|$)/u.exec(t);
 if(fence)t=fence[1];
 const header=Object.create(null),rows=[];let row=null,ended=false;
 for(const line of t.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)){
  if(line==='取込終了'){ended=true;break;}
  const start=/^明細(\d+)$/u.exec(line);
  if(start){
   if(Number(start[1])!==rows.length+1)throw Error('PRICING_LINE_ORDER');
   row=Object.create(null);rows.push(row);continue;
  }
  const field=/^([^：:]+)[：:]\s*(.*)$/u.exec(line);
  if(!field)throw Error('PRICING_TEXT_FORMAT');
  const dest=row||header;
  if(Object.prototype.hasOwnProperty.call(dest,field[1]))throw Error('PRICING_FIELD_DUPLICATE');
  dest[field[1]]=field[2];
 }
 if(!ended||rows.length<1||rows.length>100)throw Error('PRICING_TEXT_FORMAT');
 const rebuild=header['解析形式']==='写真から再解析（価格情報）';
 if(!rebuild&&header['解析形式']!=='読み取り結果の修正（価格情報）')throw Error('PRICING_RESPONSE_VERSION');
 function exact(obj,keys){
  if(Object.keys(obj).sort().join('|')!==keys.slice().sort().join('|'))throw Error('PRICING_FIELDS');
 }
 exact(header,['解析形式','店舗','購入日','税込合計','購入点数','税区分','税額内訳','税率別小計','一括割引']);
 const text=v=>v==='不明'||v==='なし'?null:v;
 const number=(v,max=100000000)=>{
  if(v==='不明')return null;
  if(!/^\d+$/u.test(v||'')||!optionalInteger(Number(v),max))throw Error('PRICING_NUMBER');
  return Number(v);
 };
 function enumValue(v,map){
  if(v==='不明')return null;
  if(!Object.prototype.hasOwnProperty.call(map,v))throw Error('PRICING_ENUM');
  return map[v];
 }
 const basis=v=>enumValue(v,{'外税':'excluded','内税':'included','混在':'mixed'});
 const category=v=>enumValue(v,{'課税':'taxable','非課税':'exempt','不課税':'non-taxable'});
 const rate=v=>{const r=number(v,10);if(r!==null&&![0,8,10].includes(r))throw Error('PRICING_RATE');return r;};
 const phase=v=>enumValue(v,{'割引前':'gross','一括割引前':'before-group','一括割引後':'after-group'});
 const role=v=>enumValue(v,{'割引前':'gross','個別割引後':'net'})??'unknown';
 const rowKey=n=>'line-'+n;
 const date=text(header['購入日'])?.replaceAll('/','-')??null;
 if(date!==null&&!root.KurashiInputValidation.validDate(date))throw Error('DATE_INVALID');
 const storeName=cleanText(text(header['店舗']),80,{optional:true});
 const items=rows.map((r,index)=>{
  exact(r,[...(rebuild?['商品名']:['行ID','読み取り名']),'数量','税区分','課税区分','税率',
   '印字金額','金額種別','印字単価','割引前金額','個別値引き','商品名候補','内容量']);
  let qty=null,unit=null;
  if(r['内容量']!=='不明'){
   const m=/^(\d+(?:\.\d+)?)\s*(個|本|枚|g|kg|mL|L)$/u.exec(r['内容量']);
   if(!m)throw Error('INVALID_PRODUCT_PACKAGE');
   qty=Number(m[1]);unit=m[2];
  }
  const suggestion=parseProductSuggestion({existingName:null,newName:text(r['商品名候補']),
   packageQuantity:qty,packageUnit:unit});
  const evidence={version:1,lineKey:rowKey(index+1),quantity:number(r['数量'],999),
   taxBasis:basis(r['税区分']),taxCategory:category(r['課税区分']),taxRate:rate(r['税率']),
   printedAmount:number(r['印字金額']),printedAmountRole:role(r['金額種別']),
   printedUnitPrice:number(r['印字単価']),grossAmount:number(r['割引前金額']),
   individualDiscount:number(r['個別値引き']),excluded:false};
  if(evidence.quantity===0||evidence.taxBasis==='mixed')throw Error('PRICING_LINE_VALUE');
  if(rebuild){
   const name=cleanText(text(r['商品名']),120,{optional:true});
   return {name,productSuggestion:suggestion,linePricing:evidence};
  }
  if(typeof r['行ID']!=='string'||!(/^[A-Za-z0-9_-]{1,80}$/).test(r['行ID'])||
     typeof r['読み取り名']!=='string'||r['読み取り名'].length>120||
     /[\r\n\t<>]/.test(r['読み取り名'])||privatePattern.test(r['読み取り名'])||cardPattern.test(r['読み取り名']))
   throw Error('INVALID_OCR_ASSIST_ITEM');
  return {rowId:r['行ID'],ocrName:r['読み取り名'],productSuggestion:suggestion,linePricing:evidence};
 });
 if(!rebuild){
  let ref;try{ref=typeof reference==='string'?JSON.parse(reference):reference}catch(_){throw Error('OCR_REFERENCE_INVALID')}
  if(!Array.isArray(ref?.items)||ref.items.length!==items.length||
     new Set(items.map(x=>x.rowId)).size!==items.length||
     items.some((x,i)=>x.rowId!==ref.items[i]?.rowId||x.ocrName!==ref.items[i]?.ocrName))
   throw Error('PRICING_OCR_IDENTITY_MISMATCH');
 }
 function entries(value,parse){
  if(value==='なし')return [];
  if(value==='不明')return null;
  const parts=value.split(/[;；]/u);
  if(parts.length>100)throw Error('PRICING_ENTRY_LIMIT');
  return parts.map(v=>parse(v.split('/').map(x=>x.trim())));
 }
 const splitRate=v=>v==='全体'?null:rate(v);
 const splitCategory=v=>v==='全体'?null:category(v);
 const printedTaxes=entries(header['税額内訳'],p=>{
  if(p.length!==3)throw Error('PRICING_TAX_FORMAT');
  return {taxBasis:basis(p[0]),taxRate:rate(p[1]),amount:number(p[2])};
 });
 const printedSubtotals=entries(header['税率別小計'],p=>{
  if(p.length!==6)throw Error('PRICING_SUBTOTAL_FORMAT');
  if(p[1]==='不明'||p[2]==='不明'||p[3]==='不明')throw Error('PRICING_SUBTOTAL_SCOPE_UNKNOWN');
  return {taxBasis:basis(p[0]),taxRate:splitRate(p[1]),taxCategory:splitCategory(p[2]),
   phase:phase(p[3]),amount:number(p[4]),count:number(p[5],10000)};
 });
 const groupDiscounts=entries(header['一括割引'],p=>{
  if(p.length!==4)throw Error('PRICING_DISCOUNT_FORMAT');
  let lineKeys=null;
  if(p[2]!=='不明'){
   if(!/^\d+(?:,\d+)*$/u.test(p[2]))throw Error('PRICING_DISCOUNT_SCOPE');
   const indices=p[2].split(',').map(Number);
   if(indices.some(n=>n<1||n>items.length)||new Set(indices).size!==indices.length)throw Error('PRICING_DISCOUNT_SCOPE');
   lineKeys=indices.map(rowKey);
  }
  const taxBasis=basis(p[0]);
  const taxAmounts=p[3]==='不明'||p[3]==='なし'?null:p[3].split('+').map(part=>{
   const fields=part.split(':');
   if(fields.length!==3)throw Error('PRICING_DISCOUNT_TAX_SPLIT');
   return {taxBasis,taxRate:rate(fields[0]),taxCategory:category(fields[1]),amount:number(fields[2])};
  });
  return {amount:number(p[1]),taxBasis,lineKeys,taxAmounts};
 })?.map((g,i)=>({key:'discount-'+(i+1),...g}))??null;
 const pricingInput={version:1,taxBasis:basis(header['税区分']),
  printedTotal:number(header['税込合計']),printedCount:number(header['購入点数'],10000),
  printedTaxes,printedSubtotals,groupDiscounts,lines:items.map(i=>i.linePricing)};
 const calculation=root.KurashiReceiptPricing?
  root.KurashiReceiptPricing.calculate(pricingInput):{status:'unresolved',reason:'pricing_engine_unavailable'};
 return {version:rebuild?PRICING_REBUILD_VERSION:PRICING_ASSIST_VERSION,receiptDate:date,storeName,
  items,pricingInput,calculation,photoConfirmed:false};
}
function makeChatGptPricingPrompt(reference){
 let r;try{r=typeof reference==='string'?JSON.parse(reference):reference}catch(_){throw Error('OCR_REFERENCE_INVALID')}
 if(!Array.isArray(r?.items)||!r.items.length||r.items.length>100||
   r.items.some(i=>typeof i.rowId!=='string'||typeof i.ocrName!=='string'))throw Error('OCR_REFERENCE_INVALID');
 const template=[
  '店舗：不明','購入日：不明','税込合計：不明','購入点数：不明','税区分：外税',
  '税額内訳：外税/10/27','税率別小計：外税/10/課税/一括割引後/270/1',
  '一括割引：外税/30/1/なし','明細1'];
 const row=['数量：1','税区分：外税','課税区分：課税','税率：10','印字金額：300',
  '金額種別：割引前','印字単価：不明','割引前金額：300','個別値引き：0',
  '商品名候補：なし','内容量：不明'];
 return [
  'くらしストック｜レシート写真の確認（価格情報）',
  '写真がない・開けない場合は「レシート写真を添付してください。」のみ返す。写真を独立して目視し、参考読み取りは後で比較する。',
  '行数・順番・名前の対応が1対1なら読み取り結果の修正、欠落・余分・結合分割・コードのみなら写真から再解析。同じ商品の別行を統合しない。レジ袋も検算に含める。',
  '印字金額は行の全購入数量分。税抜印字なら税抜、税込印字なら税込。税抜を税込に換算しない。一括割引を印字明細に反映しない。商品固有の値引きと一括割引を分け、既に値引き後の印字額なら金額種別を個別割引後とする。支払ポイントを値引きにしない。',
  '印字単価は割引前・同じ税基準の単価のみ。割引前金額が印字又は独立した算術で確認できないときは不明。税・割引額やその対象は印字から確認し、店舗名や金額差だけで推測しない。税込明細への配賦計算はアプリが行う。',
  '一括割引の印字が商品ごとの分類一括割引なら、各割引の対象明細番号を記す。個別値引き欄に重複計上しない。複数の割引は印字順。税率・合計・数量と元値が不明なら不明。確認済みの無割引は0。',
  '商品名候補は正式名称1件だけ。可能ならJAN等で確認し、容量を推測しない。内容量は個・本・枚・g・kg・mL・L、購入数量とは区別する。登録済みかはアプリが判定。',
  '項目名を維持し、円記号・桁区切り・%を付けない整数で記入。税区分は外税/内税/混在/不明（明細は混在不可）、課税区分は課税/非課税/不課税/不明、税率は8/10/0/不明。',
  '税額内訳は税区分/税率/印字税額。税率別小計は税区分/税率または全体/課税区分または全体/割引前・一括割引前・一括割引後のいずれか/印字金額/印字点数。範囲・段階が不明なら税率別小計全体を不明とする。',
  '一括割引は税区分/印字割引額/対象明細番号（カンマ区切り、不明可）/税率別印字割引額（例 8:課税:10+10:課税:20、印字なしはなし）。内訳・小計・割引が複数ならセミコロンで区切る。印字なしはなし、確認不能は不明。税額・割引を二重計上しない。',
  '以下の数値は形式例であり、写真の値に置き換える。A/Bのいずれか一つだけ。回答冒頭に「以下をコピーしてアプリに貼り付けてください。」と書き、textコードブロック1つ、末尾に取込終了。その後に短い読み取り結果の説明。カード・会員・住所・電話・決済情報は禁止。',
  '形式A：\n'+['解析形式：読み取り結果の修正（価格情報）',...template,'行ID：元の行ID','読み取り名：元の読み取り名',...row,'取込終了'].join('\n'),
  '形式B：\n'+['解析形式：写真から再解析（価格情報）',...template,'商品名：写真の印字商品名',...row,'取込終了'].join('\n'),
  '明細ブロックを全商品分繰り返す。Aでは行ID・読み取り名・行順・行数を完全一致。Bでは元行IDを使わない。写真から確定できない値は不明。重大な矛盾が解消できない場合は確認事項を説明する。',
  '参考読み取り結果（写真より優先しない）：',
  ...r.items.map((x,i)=>(i+1)+'. 行ID='+x.rowId+' / 読み取り名='+JSON.stringify(x.ocrName)+' / 数量候補='+String(x.quantity??'不明')+
   ' / 税込計算候補='+String(x.taxIncludedAmount??'不明')+' / 税抜候補='+String(x.taxExcludedAmount??'不明'))
 ].join('\n');
}

root.KurashiReceiptImport={
 IMPORT_VERSION,ASSIST_VERSION,REBUILD_VERSION,PRICING_ASSIST_VERSION,PRICING_REBUILD_VERSION,
 parseChatGptPricingResponse,makeChatGptPricingPrompt,
 parseChatGptOcrRebuildJson,parseChatGptOcrResponse,
 parseChatGptReceiptJson,editChatGptReceiptDraft,
 draftQuality,makeChatGptReceiptPrompt,
 parseChatGptOcrAssistJson,makeChatGptOcrAssistPrompt
};
})(typeof window==='undefined'?globalThis:window);
