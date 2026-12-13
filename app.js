const APP_VERSION='0.99.83';
const liveMode=!!window.KurashiLive; // Data source only; original Preview v46 UI components remain.
const SEED=[['牛乳',true],['麦茶',false],['コーヒー',true],['卵',false],['キッチンペーパー',false],['ラップ',true],['食器用洗剤',true],['シャンプー',false],['歯磨き粉',true],['ハンドソープ',false],['洗濯洗剤',false],['柔軟剤',true],['トイレットペーパー',false],['乾電池',true],['ティッシュ',true]];
const makeSeed=()=>SEED.map(([name,inStock],i)=>({id:`demo-${i+1}`,name,inStock,hidden:false,order:i,version:1}));
const key='household_pwa_v99_household_items';
const householdFirstPreview=window.location?.pathname?.includes('/previews/preview-v99-household-first/')===true;
// 商品・チェーンは仮データ。今後はproducts / retail_chainsへの照会に置き換える。

const UNIT_OPTIONS=window.KurashiProductPackage.UNITS;

/* Local-only product and chain sample catalogue; no product disable field. */
const catalogueKey='household_pwa_v99_products';
const sampleCatalogue=()=>({
 products:[
  {id:'p-milk-1',name:'おいしい牛乳',packageQuantity:900,packageUnit:'mL',householdItemId:'demo-1',householdItemOrder:1,aliases:['ｵｲｼｲｷﾞｭｳﾆｭｳ']},
  {id:'p-milk-2',name:'北海道牛乳',packageQuantity:1,packageUnit:'L',householdItemId:'demo-1',householdItemOrder:2,aliases:[]},
  {id:'p-milk-3',name:'低脂肪乳',packageQuantity:1,packageUnit:'L',householdItemId:null,householdItemOrder:null,aliases:['低脂肪牛乳']},
  {id:'p-tea-1',name:'麦茶ティーバッグ',packageQuantity:54,packageUnit:'個',householdItemId:'demo-2',householdItemOrder:1,aliases:[]},
  {id:'p-wash-1',name:'液体洗濯洗剤',packageQuantity:900,packageUnit:'mL',householdItemId:'demo-11',householdItemOrder:1,aliases:[]}
 ],
 chains:[{id:'c-a',name:'スーパー青空'},{id:'c-b',name:'ドラッグひかり'},{id:'c-c',name:'スーパーみどり'},{id:'c-life',name:'ライフ'},{id:'c-konomiya',name:'コノミヤ'},{id:'c-mandai',name:'万代'},{id:'c-aeon',name:'イオン'},{id:'c-sugi',name:'スギ薬局'}]
});
function loadCatalogue(){if(liveMode)return {products:[],chains:[]};try{const o=JSON.parse(localStorage.getItem(catalogueKey));if(o&&Array.isArray(o.products)&&Array.isArray(o.chains)){for(const c of sampleCatalogue().chains)if(!o.chains.some(x=>x.id===c.id))o.chains.push(c);return o}}catch{}return householdFirstPreview?{...sampleCatalogue(),products:[]}:sampleCatalogue()}
let catalogue=loadCatalogue(),pickQuery='',editingProductId=null;
const persistCatalogue=()=>{if(!liveMode)localStorage.setItem(catalogueKey,JSON.stringify(catalogue))};
const productTitle=p=>{
 const size=p.packageQuantity&&p.packageUnit?p.packageQuantity+p.packageUnit:'';
 if(!size)return p.name;
 const expressed=window.KurashiProductPackage?.infer(p.name);
 // Do not show "80g×3袋 240g" or "牛乳1000mL 1000mL" twice.
 if(expressed&&expressed.quantity===Number(p.packageQuantity)&&
    expressed.unit===p.packageUnit)return p.name;
 return p.name+' '+size;
};
const linkedItemName=p=>itemQualifiedLabel(items.find(i=>i.id===p.householdItemId))||'日用品未設定';
const linkedItemLabel=p=>itemQualifiedLabel(items.find(i=>i.id===p.householdItemId));
const registeredProducts=itemId=>catalogue.products.filter(p=>p.householdItemId===itemId).sort((a,b)=>(a.householdItemOrder??9999)-(b.householdItemOrder??9999));
function reorderProducts(itemId,ids){
 const currentProducts=registeredProducts(itemId);
 if(currentProducts.length!==ids.length||new Set(ids).size!==ids.length||currentProducts.some(p=>!ids.includes(p.id)))return false;
 ids.forEach((productId,index)=>{catalogue.products.find(p=>p.id===productId).householdItemOrder=index+1});
 persistCatalogue();return true;
}
// Persist only the product's household assignment; callers retain their
// own confirmation, local-preview behavior, error handling and navigation.
function saveProductHouseholdAssignment(product,householdItemId){
 return window.KurashiLive.save('product.update',{
  product_id:product.id,version:product.version,household_item_id:householdItemId
 });
}
function setProductGroup(p,toId){
 const from=p.householdItemId;
 if(from===toId)return;
 p.householdItemId=null;p.householdItemOrder=null;
 if(from)registeredProducts(from).forEach((row,index)=>row.householdItemOrder=index+1);
 if(toId){const nextOrder=registeredProducts(toId).length+1;p.householdItemId=toId;p.householdItemOrder=nextOrder}
 persistCatalogue();
}
// v1.8 preview fixtures: receipt / shelf share records + record_items; NEVER user data.
const daysAgo=n=>{const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-n);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const priceFixtures=[
 ['p-milk-1','c-konomiya',298,1,'price_tag',6,0],
 ['p-milk-1','c-life',640,2,'receipt',15,0],
 ['p-milk-1','c-life',710,2,'receipt',180,0],
 ['p-milk-2','c-mandai',278,1,'price_tag',8,0],
 ['p-milk-2','c-aeon',338,1,'receipt',12,0],
 ['p-tea-1','c-sugi',198,1,'price_tag',10,0],
 ['p-tea-1','c-life',238,1,'receipt',21,0],
 ['p-wash-1','c-konomiya',458,1,'price_tag',13,3],
 ['p-wash-1','c-mandai',498,1,'receipt',23,3]
];
const demoRecords=priceFixtures.map((r,n)=>({
 record_id:'preview-r'+(n+1),household_id:'preview-only',record_type:r[4],
 chain_id:r[1],record_date:daysAgo(r[5]),
 created_at:null,updated_at:null,version:1,deleted_at:null
}));
const demoRecordItems=priceFixtures.map((r,n)=>({
 record_item_id:'preview-i'+(n+1),record_id:'preview-r'+(n+1),line_order:1,
 receipt_name_id:'',non_ocr_name:'',linked_product_id:r[0],quantity:r[3],line_total_tax_included:r[2],
 created_at:null,updated_at:null,version:1,deleted_at:null
}));
// Manual preview records remain only on this browser; never sent to a server.
const previewRecordsKey=householdFirstPreview?'household_pwa_v99_preview_records':'household_pwa_records_preview_v1';
function loadPreviewRecords(){
 try{const v=JSON.parse(localStorage.getItem(previewRecordsKey));
 if(v&&Array.isArray(v.records)&&Array.isArray(v.record_items))return v;
 }catch{}
 return {records:[],record_items:[]};
}
let previewRecords=loadPreviewRecords();
let liveRecords={records:[],record_items:[]};
const allPreviewRecords=()=>liveMode?liveRecords.records:
 (householdFirstPreview?[]:demoRecords).concat(previewRecords.records);
const allPreviewItems=()=>liveMode?liveRecords.record_items:
 (householdFirstPreview?[]:demoRecordItems).concat(previewRecords.record_items);
const recordJoin=(records,detail)=>{
 const byId=new Map(records.map(record=>[record.record_id,record]));
 return detail.flatMap(line=>{
  const record=byId.get(line.record_id);
  return record?[{...line,record}]:[];
 });
};
const periodStart=(periodValue,today=new Date())=>{
 const monthOffset=periodValue==='3m'?3:periodValue==='3y'?36:12;
 const first=new Date(today.getFullYear(),today.getMonth()-monthOffset,1);
 const lastDay=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
 const d=new Date(first.getFullYear(),first.getMonth(),Math.min(today.getDate(),lastDay));
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
function validPriceHistoryRow(r){
 return !r.deleted_at&&!r.record.deleted_at &&
  ['receipt','price_tag'].includes(r.record.record_type) &&
  !!r.linked_product_id && !!r.record.chain_id &&
  typeof r.line_total_tax_included==='number'&&Number.isFinite(r.line_total_tax_included)&&r.line_total_tax_included>=0 &&
  typeof r.quantity==='number'&&Number.isFinite(r.quantity)&&r.quantity>0 &&
  /^\d{4}-\d{2}-\d{2}$/.test(r.record.record_date);
}
function priceCandidates(records,details,periodValue,today=new Date()){
 const start=periodStart(periodValue,today),end=daysFromDate(today);
 return recordJoin(records,details).filter(r=>validPriceHistoryRow(r)&&r.record.record_date>=start&&r.record.record_date<=end);
}
const daysFromDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
// Local display preference; never a shared household write.
const validPricePeriod=value=>['3m','1y','3y'].includes(value)?value:'1y';
const pricePeriodKey=itemId=>'kurashi-price-period:'+String(window.KurashiLive?.state().householdId||'preview')+':'+itemId;
function savedPricePeriod(itemId){try{return validPricePeriod(localStorage.getItem(pricePeriodKey(itemId)));}catch{return '1y';}}
function savePricePeriod(itemId,value){if(!itemId)return;try{localStorage.setItem(pricePeriodKey(itemId),validPricePeriod(value));}catch{}}
let priceHistoryGroups=null;
let liveCatalogueSignature=null,livePriceDisplaySignature=null,liveInventoryPriceDirty=true;
let liveSourceTables=null;
const pricePeriodCache=new Map();
function refreshPriceHistoryCache(records,details){
 // Group once, and invalidate only products whose price evidence changed.
 // Ignore candidate names, stock, alias metadata and other non-price fields.
 const grouped=new Map();
 for(const row of recordJoin(records,details)){
  if(!validPriceHistoryRow(row))continue;
  const id=row.linked_product_id;
  if(!grouped.has(id))grouped.set(id,{rows:[],signature:''});
  grouped.get(id).rows.push(row);
 }
 const prior=priceHistoryGroups,changed=new Set(prior?.keys()||[]);
 for(const [id,group] of grouped){
  group.signature=JSON.stringify(group.rows.map(r=>[r.record_item_id,r.record_id,r.record.chain_id,r.record.record_type,r.record.record_date,r.quantity,r.line_total_tax_included,r.line_total_before_discount_tax_included??null]));
  if(prior?.get(id)?.signature===group.signature){
   grouped.set(id,prior.get(id));changed.delete(id);
  }else changed.add(id);
 }
 priceHistoryGroups=grouped;
 for(const cache of pricePeriodCache.values())for(const id of changed)cache.delete(id);
 return !prior||changed.size>0;
}
function chainMinima(productId,periodValue,records=allPreviewRecords(),details=allPreviewItems(),today=new Date()){
 const shared=liveMode&&records===liveRecords.records&&details===liveRecords.record_items;
 const key=periodValue+':'+daysFromDate(today);
 if(shared){
  let cache=pricePeriodCache.get(key);
  if(!cache){
   if(pricePeriodCache.size>=6)pricePeriodCache.clear();
   cache=new Map();
   pricePeriodCache.set(key,cache);
  }
  if(!priceHistoryGroups)refreshPriceHistoryCache(records,details);
  if(!cache.has(productId)){
   const start=periodStart(periodValue,today),end=daysFromDate(today);
   const rows=priceHistoryGroups.get(productId)?.rows||[];
   cache.set(productId,chainMinimaFromRows(rows.filter(r=>r.record.record_date>=start&&r.record.record_date<=end)));
  }
  return cache.get(productId);
 }
 return chainMinimaFromRows(priceCandidates(records,details,periodValue,today).filter(r=>r.linked_product_id===productId));
}
function knownBeforeDiscount(row){
 const v=row.line_total_before_discount_tax_included;
 return v!==null&&v!==undefined&&v!==''&&Number.isSafeInteger(Number(v))&&Number(v)>=0;
}
function chainMinimaFromRows(candidates){
 const winners=new Map();
 for(const r of candidates){
  const prev=winners.get(r.record.chain_id);
  // Cross multiplication avoids prematurely rounding a per-sale unit price.
  const cheaper=!prev || r.line_total_tax_included*prev.quantity<prev.line_total_tax_included*r.quantity;
  const tied=!!prev&&r.line_total_tax_included*prev.quantity===prev.line_total_tax_included*r.quantity;
  if(cheaper||(tied&&(r.record.record_date>prev.record.record_date||
    (r.record.record_date===prev.record.record_date&&r.record_item_id<prev.record_item_id))))winners.set(r.record.chain_id,r);
 }
 return [...winners.entries()].map(([chainId,r])=>({
   chainId,price:r.line_total_tax_included/r.quantity,
   ...(knownBeforeDiscount(r)?{beforePrice:Number(r.line_total_before_discount_tax_included)/r.quantity}:{}),
   amount:r.line_total_tax_included,quantity:r.quantity,recordId:r.record_id,
   date:r.record.record_date,source:r.record.record_type
 })).sort((a,b)=>a.price-b.price||a.chainId.localeCompare(b.chainId));
}
// A saved OCR name is referenced only through its receipt_name_mappings row.
const rawReceiptName=line=>catalogue.receiptNameMappings?.find(a=>a.receiptNameId===line?.receipt_name_id)?.ocrName||'';
const aliasNameFor=line=>line?.non_ocr_name||rawReceiptName(line);
// Canonical store names are user-editable; receipt aliases are separate evidence.
function storeDisplayName(name){return String(name||'').trim();}
const chainLabel=id=>storeDisplayName(catalogue.chains.find(c=>c.id===id)?.name)||'店舗未設定';
const listPriceText=item=>{
 const first=registeredProducts(item.id)[0];
 if(!first)return ['商品未登録'];
 const name=norm(first.name)===norm(itemLabel(item))?'':first.name;
 const best=chainMinima(first.id,savedPricePeriod(item.id))[0];
 const parts=[name,best?yen(best.price):'価格記録なし',best?chainLabel(best.chainId):''].filter(Boolean);
 return parts.length?parts:['価格記録なし'];
};
function listPriceHtml(item){
 const parts=listPriceText(item);
 return parts.map((value,index)=>'<span class="list-price-part'+(index===0?' list-price-first':'')+'">'+esc(value)+'</span>').join('');
}
// Reopen comparison after product changes, using the same comparison defaults.
function returnToComparison(){page='compare';initializeCompare();render()}
function initializeCompare(){
 const first=registeredProducts(selected).find(p=>p.packageQuantity>0&&p.packageUnit);
 compareQuantity=null;
 compareUnit=first?.packageUnit||'';
 shopExpanded=false;
}

const yen=v=>v===null?'—':Number(v).toLocaleString('ja-JP',{maximumFractionDigits:2})+'円';
function convertQuantity(amount,from,to){
 return window.KurashiProductPackage.convert(amount,from,to);
}
function convertedUnitPrice(price,quantity,capacity){return price*quantity/capacity;}
function load(){if(liveMode)return [];
 try{const d=JSON.parse(localStorage.getItem(key));
  return Array.isArray(d)?d.map(({subName,category,...row})=>({...row,name:row.name+(subName?' ／ '+subName:'')})):(householdFirstPreview?[]:makeSeed());}
 catch{return householdFirstPreview?[]:makeSeed();}
}
let items=load(),tab='items',page='list',selected=null,query='',onlyOut=false,menu=false,dialog=null,toast='',period='1y';
let productCreateOrigin='productPick';
let pendingDrag=null,activeDrag=null,suppressClick=false,dragScrollFrame=null,syncRenderDeferred=false;
const app=document.getElementById('app');
// Native chooser: photos are temporarily recoverable in device-only storage.
let scanPhotos=[],scanIndex=0,scanBusy=false,scanDraft=null,scanStatus='',scanAiChanges=[],scanAssistMessage='',scanToken=0,scanError='',scanReadFailed=false,scanNewStoreMode=false,scanReturnScrollY=null;
const scanPhotoUrls=new Map(); // Memory-only thumbnails; never persisted.
function scanThumbnail(file){if(scanPhotoUrls.has(file))return scanPhotoUrls.get(file);const create=window.URL?.createObjectURL;if(typeof create!=='function')return '';const url=create.call(window.URL,file);scanPhotoUrls.set(file,url);return url;}
function releaseScanThumbnail(file){const url=scanPhotoUrls.get(file);if(!url)return;scanPhotoUrls.delete(file);window.URL?.revokeObjectURL?.(url);}
function clearScanThumbnails(){for(const f of scanPhotoUrls.keys())releaseScanThumbnail(f)}
let scanPhotoRecoveryAvailable=false,scanRecoverySaved=false,scanWasHidden=false,scanResumeTimer=null,scanResumeStalled=false;
let scanRuntime=null,scanDraftAvailable=false,scanDraftKind='receipt',scanDraftWrites=Promise.resolve(),recordStartPending=false,chatGptError='',recordDetailId=null,scanProductRow=null;
let scanExistingQuery='',recordDetailOrigin='list';
let storePickerTarget=null,storePickerQuery='';
let recordProductItemId=null,recordProductQuery='',recordProductInitialQuery='',recordProductSelectedId=null,recordProductSaving=false,recordBulkSaving=false;
function saveScanDraft(){
 if(!liveMode||!window.KurashiLive?.saveReceiptDraft)return;
 const snapshot=scanDraft?JSON.parse(JSON.stringify(scanDraft)):null;
 scanDraftAvailable=!!snapshot;
 if(snapshot)scanDraftKind=snapshot.recordType||'receipt';
 scanDraftWrites=scanDraftWrites.catch(()=>{}).then(()=>window.KurashiLive.saveReceiptDraft(snapshot));
 scanDraftWrites.catch(err=>console.warn('レシート下書き保存失敗',err));
 return scanDraftWrites;
}
function saveScanPhotos(files=scanPhotos){
 if(!liveMode||!window.KurashiLive?.saveReceiptScanPhotos)return Promise.resolve(false);
 const snapshot=[...files];
 scanPhotoRecoveryAvailable=snapshot.length>0;
 const job=scanDraftWrites.catch(()=>{}).then(()=>window.KurashiLive.saveReceiptScanPhotos(snapshot));
 scanDraftWrites=job;
 job.catch(err=>console.warn('写真の一時保存失敗',err));
 return job;
}
function resumeScanVisibility(){
 if(document.hidden){if(scanBusy)scanWasHidden=true;return;}
 if(!scanBusy||!scanWasHidden)return;
 scanWasHidden=false;
 clearTimeout(scanResumeTimer);
 const token=scanToken;
 scanResumeTimer=setTimeout(()=>{
  if(!document.hidden&&scanBusy&&scanToken===token&&page==='recordScan'){
   scanResumeStalled=true;
   render();
  }
 },15000);
}
document.addEventListener('visibilitychange',resumeScanVisibility);
window.addEventListener('pageshow',resumeScanVisibility);
// New OCR merchandise names only. Normalize malformed glyphs with positional
// rules (not a product dictionary); never alter the underlying OCR evidence,
// quantity, price, line geometry, historical aliases or manually entered names.
function normalizeOcrProductName(value){
 const voiced='かきくけこさしすせそたちつてとはひふへほうカキクケコサシスセソタチツテトハヒフヘホウ';
 const semiVoiced='はひふへほハヒフヘホ';
 let text=String(value??'').replace(/([^\s])([・°゛ﾞ゙゜ﾟ゚])/gu,(original,kana,mark)=>{
  if(['・','゛','ﾞ','゙'].includes(mark))
   return voiced.includes(kana)?(kana+'\u3099').normalize('NFC'):original;
  if(semiVoiced.includes(kana))return (kana+'\u309A').normalize('NFC');
  // A residual semi-voicing sign after any other kana cannot form a syllable.
  // Do not strip legitimate degree signs after numbers (e.g. "30°").
  if(/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(kana))return kana;
  return original;
 });
 // The long-vowel mark is permitted after kana even at the end of a name.
 // If a long-vowel mark already precedes a hyphen, remove the extra hyphen.
 text=text.replace(/ー[-－]/gu,'ー')
  .replace(/([\p{Script=Hiragana}\p{Script=Katakana}])[-－]/gu,'$1ー');
 // No dictionary/phonological guesses: only the FIRST kana of a kana run.
 // Kanji and preceding kana (including "ー") never create a new run.
 text=text.replace(/(^|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])ッ(?=\p{Script=Katakana})/gu,'$1ツ')
  .replace(/(^|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])っ(?=\p{Script=Hiragana})/gu,'$1つ');
 // Correct ONLY single ambiguous glyphs flanked by letters or digits.
 // Mixed alphanumeric boundaries, product codes and prices are not parsed here.
 return text.replace(/(?<=[A-Za-z])0(?=[A-Za-z])/gu,'O')
  .replace(/(?<=[A-Za-z])1(?=[A-Za-z])/gu,'I')
  .replace(/(?<=[0-9])[Oo](?=[0-9])/gu,'0')
  .replace(/(?<=[0-9])[Ii](?=[0-9])/gu,'1');
}
// A barcode-only OCR row is not a merchandise name. Preserve its printed
// evidence even when a digit was misread as O/I.
function normalizedOcrItemName(item){
 const name=String(item?.name??'');
 if((item?.issues||[]).includes('商品コードのみ（商品名を確認）')||
    /^[0-9OoIi]{13}$/.test(name)&&/\d/.test(name))return name;
 return normalizeOcrProductName(name);
}
function resetScan({keepDraft=false}={}){
 scanToken++;clearTimeout(scanResumeTimer);scanWasHidden=false;scanResumeStalled=false;scanRecoverySaved=false;closeScanViewer();clearScanThumbnails();scanPhotos=[];scanIndex=0;scanBusy=false;scanStatus='';scanAiChanges=[];scanAssistMessage='';scanError='';scanReadFailed=false;
 
 if(!keepDraft){scanDraft=null;scanNewStoreMode=false;scanReturnScrollY=null;scanPhotoRecoveryAvailable=false;return saveScanDraft();}
 return Promise.resolve();
}

function createManualRecord(type){
 return {recordType:type,source:'manual',productEntry:type==='receipt',date:daysFromDate(new Date()),
  chainId:catalogue.chains.find(c=>!c.deletedAt)?.id||null,chainName:'',total:null,printedCount:null,
  items:[{name:'',inputOrigin:'manual',quantity:1,amount:'',productId:'',issues:[]}]};
}
function openRecordEntry(kind,recordId=null){
 if(kind==='photo'){openReceiptPhotoPicker(document.getElementById('receipt-source-picker'));return;}
 resetScan();
 if(kind==='edit'){
  const r=allPreviewRecords().find(x=>x.record_id===recordId&&!x.deleted_at);
  if(!r){say('明細が見つかりません');return;}
  scanDraft={recordId:r.record_id,recordType:r.record_type,source:'edit',
   date:r.record_date,chainId:r.chain_id,chainName:'',
   total:null,
   items:allPreviewItems().filter(x=>x.record_id===r.record_id&&!x.deleted_at)
    .sort((a,b)=>Number(a.line_order)-Number(b.line_order))
    .map(x=>({name:aliasNameFor(x),inferredName:'',
     savedUnknownSuggestion:!x.candidate_match_type?x.product_name_candidate||'':'',
     ...(r.record_type==='price_tag'||!aliasNameFor(x)||x.non_ocr_name?
      {inputOrigin:'manual'}:{ocrRawName:aliasNameFor(x),savedOcrName:true}),
     quantity:r.record_type==='price_tag'?1:x.quantity,amount:x.line_total_tax_included,
     productId:x.linked_product_id||'',manuallyLinked:!!x.linked_product_id,issues:[],
     ...(x.product_name_candidate?{productSuggestion:{
      existingName:x.candidate_match_type==='existing'?x.product_name_candidate:null,
      newName:x.candidate_match_type==='new'?x.product_name_candidate:null,
      packageQuantity:x.package_quantity_candidate===''?null:x.package_quantity_candidate??null,
      packageUnit:x.package_unit_candidate||null
     }}:{})}))};
   if(r.receipt_pricing){
    try{window.KurashiReceiptReview.loadSavedPricing(scanDraft,r,allPreviewItems().filter(x=>x.record_id===r.record_id&&!x.deleted_at).sort((a,b)=>Number(a.line_order)-Number(b.line_order)));}
    catch(e){scanDraft=null;say(e.message||'価格情報を読み込めません');return;}
   }
   if(!scanDraft.pricingRequired&&r.record_type==='receipt'&&scanDraft.items.length&&scanDraft.items.every(it=>it.productId&&!it.name&&!it.ocrRawName&&!it.productSuggestion&&!it.savedUnknownSuggestion)){
    scanDraft.productEntry=true;
    scanDraft.items.forEach(it=>{it.name=manualProductInputValue(it)});
   }
 }else scanDraft=createManualRecord(kind);
 scanNewStoreMode=false;scanStatus='';
 saveScanDraft();page='recordScan';render();
}
function confirmPreviousDraft(kind,recordId=null){
 dialog={title:'下書きがあります',message:'以前の下書きは破棄されます。',
  buttons:[{id:'cancel',label:'キャンセル'},
   {id:'confirmReplaceDraft',label:'破棄して進む',critical:true}],
  pending:{kind,recordId}};
 renderDialogOnly();
}
function beginRecordEntry(kind,recordId=null){
 if(recordStartPending||!liveMode)return;
 if(kind==='photo'){
  // Native iOS file chooser must be opened synchronously from a tap.
  if(scanDraftAvailable||scanPhotoRecoveryAvailable)confirmPreviousDraft(kind,recordId);
  else openRecordEntry(kind,recordId);
  return;
 }
 recordStartPending=true;
 scanDraftWrites.catch(()=>{}).then(()=>window.KurashiLive.loadReceiptDraft())
 .then(existing=>{
  if(existing||scanPhotoRecoveryAvailable)confirmPreviousDraft(kind,recordId);
  else openRecordEntry(kind,recordId);
 }).catch(err=>say(err.message||'下書きを確認できませんでした'))
  .finally(()=>{recordStartPending=false;});
}
// A missing button does not block a save. The callers retain their existing
// asynchronous guards and choose whether a detached button may be restored.
function beginSaveButton(button){
 if(button?.disabled)return false;
 if(button)button.disabled=true;
 return true;
}
function restoreSaveButton(button,{connectedOnly=false}={}){
 if(button&&(!connectedOnly||button.isConnected))button.disabled=false;
}
async function leaveScanAsDraft(){
 if(page!=='recordScan'||!scanDraft||scanBusy)return;
 syncScanReview();
 const form=document.getElementById('scanConfirmForm');
 const button=app.querySelector('[data-act="scanSaveDraft"]');
 if(!beginSaveButton(button))return;
 try{
  await saveScanDraft();
  resetScan({keepDraft:true});
  scanDraft=null;page='list';tab='receipt';dialog=null;render();
 }catch(err){
  restoreSaveButton(button,{connectedOnly:true});
  if(form)formSaveFeedback(form,err.message||'下書きを保存できませんでした');
  else say(err.message||'下書きを保存できませんでした');
 }
}
// OCR row IDs and printed names are authoritative; AI may only suggest a product name.
function isUnconfirmedBarcodeLine(item){
 return !!item&&item.ocrRawName!==undefined&&
  !['manual','photo'].includes(item.inputOrigin)&&!item.savedOcrName&&
  /^\d{13}$/.test(String(item.ocrRawName||'').trim());
}
function receiptOcrRows(draft){
 return window.KurashiReceiptReview.ocrRows(draft);
}
function receiptOcrReference(draft){
 return window.KurashiReceiptReview.ocrReference(draft,chainLabel);
}
function applyChatGptOcrAssistance(draft,result){
 return window.KurashiReceiptReview.applyAssistance(draft,result,{
  findProduct:scanMatchProduct,findChain:scanChainForStore,isUnconfirmedBarcodeLine
 });
}
// Photo-rebuilt rows cannot inherit OCR row IDs or OCR dictionary names.
function makeChatGptReceiptRebuildDraft(previous,result){
 if(result.pricingInput)return makePricingAiDraft(previous,result);
 return window.KurashiReceiptReview.fromChatGptRebuild(previous,result,scanChainForStore);
}
function makePricingAiDraft(previous,result){
 // Repeated B reconstruction uses the old OCR reference only for prompting,
 // not for dictionary learning or linking reconstructed rows.
 const ref=pricingAiReference(previous);
 const next=window.KurashiReceiptReview.applyPricingResponse(previous.source==='chatgpt-rebuild'?{...previous,source:'ocr'}:previous,result,{
  findProduct:scanMatchProduct,findChain:scanChainForStore,isUnconfirmedBarcodeLine});
 if(next.source==='chatgpt-rebuild')next.pricingAiReference=ref;
 return next;
}
// The same product picker serves every saved receipt line, regardless of ChatGPT.
function recordProductLine(){
 const resolved=window.KurashiLive?.resolveRecordItemId?.(recordProductItemId)||recordProductItemId;
 return allPreviewItems().find(x=>x.record_item_id===resolved&&!x.deleted_at &&
  allPreviewRecords().some(r=>r.record_id===x.record_id&&!r.deleted_at))||null;
}
function recordProductChoices(){
 const line=recordProductLine();if(!line)return '';
 const initial=recordProductQuery===recordProductInitialQuery;
 return candidateRows(recordProductQuery,'recordProductChoose',{all:true,minRate:SEARCH_LIMITS.recordProduct,
  partial:!initial,immediate:true,exclude:line.linked_product_id||null});
}
function recordProductView(){
 const line=recordProductLine();if(!line)return '';
 const linked=catalogue.products.find(p=>p.id===line.linked_product_id);
 const product=selectedRecordProduct();
 const proposed=recordProductQuery;
 const current=linked?'<section class="current-product-setting">'+UI.button({label:'商品設定を解除',action:'recordProductUnlink',variant:'tertiary',className:'ui-text-action'})+'</section>':'';
 const setting=linked?'<div class="saved-product-current"><span>現在の設定</span><strong>'+esc(productTitle(linked))+'</strong></div>':'';
 const fields=setting+productRegistrationFields({name:proposed,nameId:'record-product-name',quantityId:'record-product-quantity',unitId:'record-product-unit',product,
  candidates:candidateSection('record-product-results',recordProductChoices())+
   '<h3 class="saved-product-entry-heading" id="record-product-entry-heading">'+'新しい商品として登録'+'</h3>',suggestion:product?null:{packageQuantity:line.package_quantity_candidate,packageUnit:line.package_unit_candidate}});
 return productFullEditor({title:linked?'商品を変更':'商品を設定',subtitle:aliasNameFor(line)||'明細名なし',formId:'recordProductCreateForm',fields,submitLabel:'新規登録する',extra:current,variant:'saved-product-editor',disabled:recordProductSaving||!!product||!!linked||!proposed.trim()});
}
function selectedRecordProduct(){
 const id=window.KurashiLive?.confirmedProductId?.(recordProductSelectedId)||recordProductSelectedId;
 return catalogue.products.find(p=>p.id===id);
}
function openRecordProductPicker(id){
 if(recordProductItemId||page!=='recordDetail'||!liveMode)return;
 const found=allPreviewItems().find(x=>x.record_item_id===id&&!x.deleted_at);
 const record=found&&allPreviewRecords().find(r=>r.record_id===found.record_id&&!r.deleted_at);
 if(!found||!record)return;
 const state=savedReceiptProductState(found,record.chain_id);
 const product=catalogue.products.find(p=>p.id===state.productId);
 recordProductItemId=id;recordProductSelectedId=product?.id||null;
 recordProductQuery=product?.name||state.name||aliasNameFor(found)||'';
 recordProductInitialQuery=recordProductQuery;
 page='recordProduct';render();
}
function closeRecordProductPicker(){
 recordProductItemId=null;recordProductQuery='';recordProductInitialQuery='';recordProductSelectedId=null;recordProductSaving=false;
 page='recordDetail';render();flushDeferredRender();
}
function learnSavedReceiptAlias(line,productId){
 const resolvedItemId=window.KurashiLive?.resolveRecordItemId?.(line?.record_item_id)||line?.record_item_id;
 line=allPreviewItems().find(x=>x.record_item_id===resolvedItemId&&!x.deleted_at)||line;
 // Only a real OCR alias can be trained; photo/manual names are not OCR evidence.
 const ocrName=String(!line?.non_ocr_name&&line?.receipt_name_id?rawReceiptName(line):'').trim();
 if(!ocrName||!productId)return;
 const resolvedRecordId=window.KurashiLive?.resolveRecordId?.(line.record_id)||line.record_id;
 const record=allPreviewRecords().find(r=>r.record_id===resolvedRecordId&&!r.deleted_at);
 if(!record?.chain_id)return;
 void window.KurashiLive.learnAliases({
  chain_id:record.chain_id,items:[{raw_name:ocrName,auto_match_product_id:productId}]
 }).catch(err=>console.warn('確認した商品の読み取り名を記録できませんでした',err));
}
function linkSavedRecordProduct(productId){
 const line=recordProductLine();
 if(!line||recordProductSaving)return;
 const previousGroup=catalogue.products.find(p=>p.id===line.linked_product_id)?.householdItemId;
 const nextGroup=catalogue.products.find(p=>p.id===productId)?.householdItemId;
 const previousGroups=recordHouseholdIds(allPreviewItems().filter(x=>x.record_id===line.record_id&&!x.deleted_at));
 recordProductSaving=true;
 window.KurashiLive.linkRecordItem(line.record_item_id,productId||null).then(()=>{
  learnSavedReceiptAlias(line,productId);closeRecordProductPicker();if(nextGroup!==previousGroup&&!previousGroups.has(nextGroup))promptStockForSavedLine(line,nextGroup);render();if(productId&&!nextGroup)offerHouseholdSetup(productId);
 }).catch(err=>{
  recordProductSaving=false;
  const container=app.querySelector('#recordProductCreateForm');
  if(container)inlineActionNotice(container,err.message||'紐付けできませんでした');
  else console.warn('保存済み明細の商品紐付けを同期できませんでした',err);
 });
}

function receiptBasisLabel(basis){return basis==='excluded'?'税抜':basis==='included'?'税込':'税区分不明';}
function savedLinePriceHtml(line){
 const p=window.KurashiReceiptReview.readJson(line.line_pricing);
 if(!p||!Number.isSafeInteger(p.calculated?.displayAmount))return yen(Number(line.line_total_tax_included||0));
 return esc(yen(p.calculated.displayAmount))+'<small class="receipt-line-basis">'+receiptBasisLabel(p.taxBasis)+(p.individualDiscount>0?'・個別値引き後':'')+'</small>'+
  (p.individualDiscount>0?'<small class="receipt-line-basis">個別値引き −'+esc(yen(p.individualDiscount))+'</small>':'');
}
function breakdownRow(label,amount,negative=false){
 return '<div class="receipt-pricing-breakdown-row"><span>'+esc(label)+'</span><strong>'+(!Number.isSafeInteger(amount)?'—':(negative?'−':'')+esc(yen(amount)))+'</strong></div>';
}
function pricingBreakdown(p,lines){
 const out=[];
 for(const basis of ['excluded','included']){
  const rows=lines.filter(l=>l.taxBasis===basis);
  if(!rows.length)continue;
  const amount=rows.every(l=>Number.isSafeInteger(l.displayAmount))?rows.reduce((n,l)=>n+l.displayAmount,0):null;
  out.push(breakdownRow(receiptBasisLabel(basis)+'小計',amount));
 }
 for(const basis of ['excluded','included']){
  const groups=(p.groupDiscounts||[]).filter(g=>g.taxBasis===basis);
  if(groups.length)out.push(breakdownRow('一括割引（'+receiptBasisLabel(basis)+'）',groups.every(g=>Number.isSafeInteger(g.amount))?groups.reduce((n,g)=>n+g.amount,0):null,true));
 }
 for(const t of p.taxEvidence||[])out.push(breakdownRow((t.taxBasis==='included'?'内税（内数）':'消費税')+' '+t.taxRate+'%',t.amount));
 if(p.excludedCount)out.push(breakdownRow('登録対象外（'+p.excludedCount+'点）',p.excludedTotal));
 return out.join('');
}
function savedPricingBreakdown(p,detail){
 const rows=detail.map(l=>window.KurashiReceiptReview.readJson(l.line_pricing)).filter(Boolean)
  .map(l=>({taxBasis:l.taxBasis,displayAmount:l.calculated?.displayAmount}));
 for(const e of p.excludedLines||[])rows.push({taxBasis:e.linePricing?.taxBasis,displayAmount:e.calculated?.displayAmount});
 return pricingBreakdown(p,rows);
}

function recordDetailView(){
 const resolved=window.KurashiLive?.resolveRecordId?.(recordDetailId)||recordDetailId;
 if(resolved!==recordDetailId)recordDetailId=resolved;
 const record=allPreviewRecords().find(r=>r.record_id===recordDetailId);
 if(!record)return `${head('保存済み明細','',true)}<main><p class="hint">明細が見つかりません。</p></main>${nav()}`;
 const isShelf=record.record_type==='price_tag';
 const detail=allPreviewItems().filter(x=>x.record_id===recordDetailId&&!x.deleted_at)
  .sort((a,b)=>Number(a.line_order)-Number(b.line_order));
 const total=detail.reduce((sum,x)=>sum+Number(x.line_total_tax_included||0),0);
 const pricing=window.KurashiReceiptReview.readJson(record.receipt_pricing);
 const bulkCandidates=!isShelf&&liveMode?
  window.KurashiLive.previewBulkReceiptProducts?.(record.record_id)||[]:[];
 return `${head(isShelf?'値札詳細':'レシート詳細','',true)}
 <main class="preview-record-page detail-record-page">
  <section class="detail-record-info" aria-label="${isShelf?'値札情報':'購入情報'}">
   ${UI.sectionHeading({title:isShelf?'値札情報':'購入情報'})}
   <div class="detail-record-info-fields">
    ${UI.formField({id:'detail-record-store',control:'static',label:'店舗',value:chainLabel(record.chain_id)})}
    ${UI.formField({id:'detail-record-date',control:'static',label:isShelf?'値札確認日':'購入日',value:String(record.record_date||'').replaceAll('-','/')})}
   </div>
  </section>

 ${bulkCandidates.length?'<div class="record-detail-bulk">'+UI.button({label:'候補をまとめて登録（'+bulkCandidates.length+'件）',icon:'sparkles',variant:'tertiary',action:'recordBulkPreview',disabled:recordBulkSaving,className:'scan-ai-entry'})+'</div>':''}
  <section class="detail-record-lines" aria-label="${isShelf?'価格情報':'購入明細'}">
   ${UI.sectionHeading({title:isShelf?'価格情報':'購入明細',subtitle:detail.length+'件'})}
   ${!isShelf&&detail.some(line=>!line.linked_product_id)?'<p class="record-detail-benefit">商品を紐付けると、購入履歴を価格比較に活用できます。</p>':''}
   ${detail.map(line=>{
    const state=savedReceiptProductState(line,record.chain_id);
    const raw=rawReceiptName(line)||aliasNameFor(line)||'明細名なし';
    const action=liveMode?(line.linked_product_id?
      UI.button({label:'変更',variant:'tertiary',action:'recordProductOpen',recordItemId:line.record_item_id,className:'record-product-setting-button record-product-change'}):
      UI.button({label:'商品を設定',variant:'tertiary',action:'recordProductOpen',recordItemId:line.record_item_id,className:'record-product-setting-button'})):'';
    const rawLine=state.kind!=='matched'&&(state.kind==='unknown'||raw!==state.name)?
      '<div class="scan-read-name scan-raw-secondary"><span class="scan-raw-prefix">読み取り結果：</span><span class="scan-ocr-name">'+esc(raw)+'</span></div>':'';
    return '<div class="panel detail-record-line scan-review-item saved-receipt-card">'+
     '<div class="scan-item-head"><div class="saved-receipt-name"><div class="scan-card-heading">'+receiptStateStatus(state)+'</div>'+
     receiptStatePrimary(state)+(state.kind==='unknown'?rawLine:'')+'</div>'+
     (action?'<div class="scan-item-tools">'+action+'</div>':'')+'</div>'+
     (state.kind==='unknown'?'':rawLine)+
     '<div class="detail-record-product-row"><div class="detail-record-line-meta"><span>'+(isShelf?'販売個数':'数量')+' '+esc(line.quantity)+'</span>'+
     (line.linked_product_id?'<span>'+esc(productHouseholdStatus(catalogue.products.find(p=>p.id===line.linked_product_id)))+'</span>':'')+
     '</div><strong class="detail-record-line-amount">'+savedLinePriceHtml(line)+'</strong></div></div>';
   }).join('')}
  </section>
  ${pricing?'<section class="receipt-pricing-breakdown" aria-label="税・割引の内訳">'+savedPricingBreakdown(pricing,detail)+'</section>':''}
  <section class="detail-record-total" aria-label="${isShelf?'価格合計':'合計'}">
   <strong class="detail-record-total-label">${isShelf?'販売価格合計':pricing&&pricing.excludedCount?'税込合計（レシート）':'税込合計'}</strong>
   <strong class="detail-record-total-amount">${yen(pricing?.total??total)}</strong>
  </section>
  ${pricing?.excludedCount?'<p class="receipt-registered-total">登録対象合計 '+esc(yen(total))+'（'+esc(pricing.registeredCount)+'点）</p>':''}
  ${liveMode?'<div class="record-detail-actions">'+UI.button({label:'編集',variant:'tertiary',icon:'pencil',action:'recordEdit'})+UI.button({label:'削除',variant:'tertiary',icon:'trash',action:'recordDelete'})+'</div>':''}
 </main>${nav()}`;
}

// iOS standalone PWA: disable two-finger page scaling without touching
// one-finger scroll, list swipes or input focus.
const stopPagePinch=e=>{if(e.cancelable)e.preventDefault()};
if(typeof document.addEventListener==='function'){
 document.addEventListener('gesturestart',stopPagePinch,{passive:false});
 document.addEventListener('gesturechange',stopPagePinch,{passive:false});
 document.addEventListener('touchmove',e=>{
  if(e.touches?.length>1&&e.cancelable)e.preventDefault();
 },{passive:false});
}

function scanModalPhotoLinks(){
 if(!scanPhotos.length)return '';
 return '<div class="scan-modal-photo-links">'+scanPhotos.map((_,i)=>
  '<button type="button" class="tertiary" data-act="scanOpenPhoto" data-scan-row="'+i+'">写真'+(i+1)+'を拡大</button>'
 ).join('')+'</div>';
}
function scanProductView(){
 const item=scanDraft?.items[scanProductRow];
 if(!item)return `${head('新しい商品を登録','',true)}<main class="manage-main scan-product-page"><p>対象の明細が見つかりません。</p></main>`;
 const fields=[
  UI.formField({id:'scan-product-name',name:'name',label:'登録商品名',value:item.canonicalName||item.productSuggestion?.newName||item.inferredName||item.nameCandidate||item.name,maxlength:80,required:true,placeholder:'商品名を入力',fieldClass:'product-name-field'}),
  productPackageFields({name:item.canonicalName||item.productSuggestion?.newName||item.inferredName||item.nameCandidate||item.name,
   quantityId:'scan-product-quantity',unitId:'scan-product-unit',
   suggestion:item.productSuggestion})
 ].join('');
 return productFullEditor({title:'新しい商品を登録',subtitle:item.inputOrigin==='photo'?item.name:item.ocrRawName||item.name||'読み取り不可',formId:'scanProductForm',fields:fields+scanModalPhotoLinks(),submitLabel:'商品を登録'});
}
function scanExistingProductResults(){return candidateRows(scanExistingQuery,'scanChooseExisting',{all:true,choice:true,minRate:SEARCH_LIMITS.priceTagProduct});}
function scanExistingProductView(){
 const item=scanDraft?.items[scanProductRow];
 if(!item)return head('商品を設定','',true);
 const product=catalogue.products.find(p=>p.id===scanResolvedProductId(item));
 const fields=productRegistrationFields({name:scanExistingQuery,nameId:'scan-product-name',quantityId:'scan-product-quantity',unitId:'scan-product-unit',product,
  candidates:candidateSection('scan-existing-results',scanExistingProductResults()),
  suggestion:product?null:item.productSuggestion});
 return productFullEditor({title:product?'商品を変更':'商品を設定',subtitle:item.ocrRawName||item.name,formId:'scanProductForm',fields,
  submitLabel:'新規登録する',disabled:!!product,extra:product?UI.button({label:'商品設定を解除',action:'scanUnlinkProduct',variant:'tertiary',className:'ui-text-action'}):''});
}
// Only the explicitly chosen store is committed; the actual server create
// continues to occur during receipt save, using the existing saveRecord API.
function storePickerChoices(){
 const form=document.getElementById('scanConfirmForm');
 const selected=String(form?new FormData(form).get('chain')||'':'');
 const q=norm(storePickerQuery);
 const matches=catalogue.chains.filter(c=>(!c.deletedAt||c.id===selected)&&(!q||[c.name,storeDisplayName(c.name),...(c.aliases||[])].some(name=>searchName(name,q,SEARCH_LIMITS.storePicker)))).sort((a,b)=>storeDisplayName(a.name).localeCompare(storeDisplayName(b.name),'ja'));
 if(!matches.length)return '<p class="hint">該当する店舗はありません。</p>';
 return matches.map(c=>UI.choiceRow({
  title:storeDisplayName(c.name),choice:c.id,selected:c.id===selected
 })).join('');
}
function storePickerView(){
 return productFullEditor({title:'店舗を設定',formId:'storePickerNewForm',
  fields:registrationNameField({id:'store-picker-search',name:'store_name',label:'店舗名',value:storePickerQuery})+
   candidateSection('store-picker-results',storePickerChoices(),'store-picker-results'),
  submitLabel:'新しい店舗を登録',disabled:!liveMode,variant:'store-picker-modal',
  backdropClass:'store-picker-overlay',novalidate:true});
}
// Shared overlay lifecycle for pickers inserted into the existing screen.
 // Keep state reset before scroll/viewport sync and preserve each close policy.
function openPickerOverlay(renderPicker,{viewport=false}={}){
 app.insertAdjacentHTML('beforeend',renderPicker());
 syncSheetScrollLock();
 if(viewport)syncEditorViewport();
}
function closePickerOverlay(selector,reset,{viewport=false,flush=false,snackbar=false}={}){
 app.querySelector(selector)?.remove();
 reset();
 syncSheetScrollLock();
 if(viewport)syncEditorViewport();
 if(flush)flushDeferredRender();
 if(snackbar)renderActionSnackbar();
}
function openStorePicker(){
 if(storePickerTarget)return;
 storePickerTarget=page==='recordScan'?'scan':null;
 if(!storePickerTarget)return;
 if(storePickerTarget==='scan')syncScanReview();
 storePickerQuery=scanNewStoreMode?scanDraft?.chainName||'':'';
 openPickerOverlay(storePickerView,{viewport:true});
}
function closeStorePicker(){
 closePickerOverlay('.store-picker-overlay',()=>{
  storePickerTarget=null;storePickerQuery='';
 },{viewport:true,flush:true});
}
function chooseStoreFromPicker(chainId,chainName=''){
 const target=storePickerTarget;
 if(!target||(chainId==='__new__'&&!liveMode))return;
 const form=document.getElementById('scanConfirmForm');
 const chain=form?.elements.namedItem('chain'),name=form?.elements.namedItem('chain_name');
 if(!chain||!name)return;
 syncScanReview();
 
 chain.value=chainId;name.value=chainId==='__new__'?chainName:'';
 if(scanDraft)scanDraft.storeManuallySelected=true;
 const display=chainId==='__new__'?storeDisplayName(chainName):storeDisplayName(catalogue.chains.find(c=>c.id===chainId)?.name);
 const field=chain.closest('.formfield');
 const caption=field?.querySelector('.ui-picker-value');
 if(caption){caption.textContent=display||'未選択';caption.classList.toggle('is-empty',!display)}
 const label=field?.querySelector('.ui-text-action span');
 if(label)label.textContent=display?'変更':'店舗を選択';
 closeStorePicker();
 if(target==='scan')chain.dispatchEvent(new Event('change',{bubbles:true}));
 else field?.classList.remove('ui-field-error');
 
}
function pricingCapability(){return liveMode&&window.KurashiLive.state().receiptPricingEnabled===true;}
function canUseReceiptAi(draft){
 return !!draft&&(draft.source==='ocr'||draft.source==='chatgpt-rebuild'&&!!draft.pricingAiReference);
}
function pricingAiReference(draft){return draft.pricingAiReference||receiptOcrReference(draft);}
function receiptAiPrompt(){
 const parser=window.KurashiReceiptImport;
 if(!canUseReceiptAi(scanDraft)||!parser)throw Error('読み取り結果を確認してください');
 return (pricingCapability()||scanDraft.pricingRequired)?parser.makeChatGptPricingPrompt(pricingAiReference(scanDraft))+
  (scanDraft.source==='chatgpt-rebuild'?'\n今回は写真から再解析（価格情報）の形式のみ使用する。':''):
  parser.makeChatGptOcrAssistPrompt(receiptOcrReference(scanDraft));
}
async function receiptPhotoPng(file){
 if(file.type==='image/png')return file;
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();
  await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url;});
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
  canvas.getContext('2d').drawImage(image,0,0);
  try{return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('写真を変換できませんでした')),'image/png'));}
  finally{canvas.width=1;canvas.height=1;}
 }finally{URL.revokeObjectURL(url);}
}
function transferReceiptPhotos(){
 try{
  const text=receiptAiPrompt(),files=scanPhotos.slice(0,3);
  if(!files.length)throw Error('写真がありません');
  if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('この端末では写真のコピーを利用できません');
  // Invoke write during the tap; PNG conversion can complete asynchronously.
  const payload=[new ClipboardItem({'text/plain':new Blob([text],{type:'text/plain'})}),...files.map(file=>new ClipboardItem({'image/png':receiptPhotoPng(file)}))];
  navigator.clipboard.write(payload).then(()=>say('コピーしました')).catch(()=>say('一括コピーできませんでした。もう一度お試しください。'));
 }catch(err){say(err.message||'写真を受け渡せませんでした');}
}
let aiImportBusy=false;
function setAiImportLocked(locked){
 const shell=app.querySelector('.shell');
 if(!shell||page!=='recordChatGpt')return;
 shell.toggleAttribute('inert',locked);
 shell.setAttribute('aria-busy',String(locked));
 shell.querySelectorAll('button,textarea').forEach(el=>{el.disabled=locked||(el.dataset.act==='chatGptImport'&&!document.getElementById('chatgpt-input')?.value.trim());});
}
function receiptChatGptView(){
 const hasPhotos=scanPhotos.length>0;
 return head('生成AIによる確認','',true)+
 '<main class="preview-record-page receipt-chatgpt-page">'+
 '<section class="ai-step">'+UI.sectionHeading({title:'1. 生成AIで解析する'})+
 '<p class="hint">'+(hasPhotos?'コピーした内容を生成AIに貼り付けて送信してください。':'指示文を生成AIに貼り付け、レシート写真を添付して送信してください。')+'</p>'+
 UI.button({label:hasPhotos?'指示文と写真をコピー':'指示文をコピー',variant:'tertiary',icon:'copy',action:hasPhotos?'chatGptCopyPhotos':'chatGptCopyPrompt'})+'</section>'+
 '<section class="ai-step">'+UI.sectionHeading({title:'2. 解析結果を取り込む'})+
 UI.formField({id:'chatgpt-input',name:'chatgpt-json',label:'生成AIの解析結果',control:'textarea',placeholder:'生成AIの回答を貼り付け',extra:'rows="9" maxlength="30000"'})+
 '<p id="chatgpt-error" class="scan-warning" role="status">'+esc(chatGptError)+'</p>'+
 UI.button({label:'解析結果を取り込む',variant:'primary',action:'chatGptImport',disabled:true})+'</section></main>';
}
function scanStoreHeaderMatch(raw){
 // Match confirmed store masters/aliases against separate OCR header lines,
 // not the concatenated receipt body (which may mention other retail_chains).
 // Spaces/punctuation inside OCR lettering may vary; no guessed new aliases.
 const source=String(raw||'').slice(0,1200);
 if(!source.trim())return {chain:null,status:'no-header',headerLatinCandidates:0};
 const compact=value=>norm(value).replace(/[\s\p{P}\p{S}]/gu,'');
 const lines=source.split(/\r?\n/).slice(0,16).map(line=>line
  .replace(/\s+(?:TEL|FAX|電話(?:番号)?|〒|0\d{1,4}[-‐‑–ー]|20\d{2}[年/-])[\s\S]*$/i,'')
  .replace(/^(?:ご利用店舗|店舗名|店名)\s*[:：]?\s*/,'').trim()).filter(Boolean);
 // Count alphabetic header rows only. Never keep/send the raw header text.
 const headerLatinCandidates=lines.slice(0,8).filter(text=>
  /[A-Za-z]{3,}/.test(text)&&!/[¥￥0-9]/.test(text)).length;
 const keys=lines.map(compact).filter(Boolean);
 // A logo/brand may be split across consecutive OCR text rows. Accept
 // only an exact master/alias match across two lines, not a fuzzy guess.
 const paired=lines.slice(0,-1).map((line,i)=>compact(line+lines[i+1]));
 // A bilingual logo can print a registered Japanese name beside an
 // independent Latin brand word. Do not match arbitrary substrings.
 const japaneseLogoPart='[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\s]';
 const japaneseThenLatin=new RegExp('^('+japaneseLogoPart+'{2,50})\\s+([A-Z]{3,16})$','u');
 const latinThenJapanese=new RegExp('^([A-Z]{3,16})\\s+('+japaneseLogoPart+'{2,50})$','u');
 const bilingualKeys=lines.slice(0,8).map(line=>{
  const jpFirst=line.match(japaneseThenLatin);
  const jpLast=line.match(latinThenJapanese);
  return compact(jpFirst?.[1]||jpLast?.[2]||'');
 }).filter(Boolean);
 // Recognizable Latin receipt logos of already-registered chains only.
 // These are confirmed retail brand spellings, never inferred new retail_chains.
 const logoAliases=new Map([
  ['コーナン',['KOHNAN']],['コノミヤ',['KONOMIYA']]
 ]);
 const matches=new Map();
 for(const chain of catalogue.chains){
  if(!chain?.id||chain.deletedAt)continue;
  const registered=[chain.name,...(chain.aliases||[])].filter(Boolean);
  const aliases=[...registered];
  for(const [japanese,latin] of logoAliases){
   if(registered.some(name=>compact(name)===compact(japanese)))
    aliases.push(...latin);
  }
  for(const name of aliases){
   const alias=compact(name);
   if(!alias)continue;
   const match=keys.some(key=>{
    if(key===alias)return true;
    if(alias.length<3||!key.startsWith(alias))return false;
    const suffix=key.slice(alias.length);
    // A branch name follows the registered chain name. Arbitrary
    // product words or OCR text after the name are not store evidence.
    return suffix.length<=40&&
     (/^(?:.{1,35}(?:店|支店|営業所)|(?:本店|支店|営業所|店))$/u.test(suffix)||
      /^(?:商事)?(?:株式会社|㈱)$|^商事株式会社$/u.test(suffix));
   })||paired.some(key=>key===alias)||bilingualKeys.some(key=>key===alias);
   if(match){matches.set(chain.id,chain);break;}
  }
 }
 // Two independently matched store names could mean a background receipt.
 return {chain:matches.size===1?[...matches.values()][0]:null,
  status:matches.size===1?'matched':matches.size?'ambiguous':'no-registered-match',
  headerLatinCandidates};
}
function scanChainForStore(raw){return scanStoreHeaderMatch(raw).chain;}
function scanAutolinkUnmatched(){
 // Receipt product linking takes place only after the receipt is saved.
 if(!scanDraft||scanDraft.recordType==='receipt')return 0;
 let added=0;
 for(const item of scanDraft.items){
  if(item.inputOrigin==='manual'||item.manuallyLinked||isUnconfirmedBarcodeLine(item))continue;
  if(item.productId||!item.name)continue;
  const match=scanMatchProduct(item.name,scanDraft.chainId);
  if(match){item.productId=match;item.autoLinked=true;added++}
 }
 return added;
}
function learnConfirmedReceiptLine(item,chainId){
 if(['manual','photo'].includes(item?.inputOrigin)||isUnconfirmedBarcodeLine(item))return;
 if(!liveMode||!chainId||!item?.productId||!item.name||
    !window.KurashiLive?.learnAliases)return;
 const lines=[{raw_name:String(item.name).trim(),auto_match_product_id:item.productId}];
 // AI suggestions are never learned as printed-name aliases.
 void window.KurashiLive.learnAliases({chain_id:chainId,items:lines})
   .catch(err=>console.warn('確認済みのレシート商品別名を保存できません',err));
}
// Product masters and the OCR-name dictionary are the only automatic evidence.
let scanMatchCache=null;
const scanVariantKey=value=>norm(value)
 .replace(/[\u3041-\u3096]/g,c=>String.fromCharCode(c.charCodeAt(0)+96))
 .replace(/[\s\p{P}\p{S}]/gu,'');
const scanVoicingKey=value=>scanVariantKey(value).normalize('NFD')
 .replace(/[\u3099\u309a]/g,'').normalize('NFC');
// Candidate search only: OCR commonly confuses small kana and similarly
// shaped kanji/katakana. These lossy substitutions must NEVER auto-link a
// product, rewrite the printed OCR name, or teach the alias dictionary.
const scanSmallKana={ 'ァ':'ア','ィ':'イ','ゥ':'ウ','ェ':'エ','ォ':'オ',
 'ャ':'ヤ','ュ':'ユ','ョ':'ヨ','ッ':'ツ','ヮ':'ワ' };
const scanLookalikeKana={ '夕':'タ','力':'カ','口':'ロ','二':'ニ','工':'エ' };
const scanOcrCandidateKey=value=>scanVoicingKey(value)
 .replace(/[ァィゥェォャュョッヮ]/g,c=>scanSmallKana[c])
 .replace(/[夕力口二工]/g,c=>scanLookalikeKana[c]);
const scanNumericTokens=value=>(value.match(/\d+/g)||[]).join('|');
function scanNameEvidence(){
 if(scanMatchCache?.products===catalogue.products&&
    scanMatchCache?.aliases===catalogue.receiptNameMappings)return scanMatchCache;
 const exact=new Map();
 const active=new Set(catalogue.products.map(p=>p.id));
 const add=(raw,productId,chainId='')=>{
  const name=norm(raw);
  if(!name||!active.has(productId))return;
  if(!exact.has(name))exact.set(name,[]);
  const entries=exact.get(name);
  if(!entries.some(e=>e.productId===productId&&e.chainId===chainId))
   entries.push({productId,chainId});
 };
 for(const p of catalogue.products)add(p.name,p.id);
 for(const a of catalogue.receiptNameMappings||[])
  if(a.productId)add(a.ocrName||a.normalizedReceiptName,a.productId,a.chainId||'');
 if(!liveMode)for(const p of catalogue.products)
  for(const alias of p.aliases||[])add(alias,p.id);
 return scanMatchCache={exact,products:catalogue.products,
  aliases:catalogue.receiptNameMappings};
}
function scanMatchProduct(raw,chainId=null){
 const entries=scanNameEvidence().exact.get(norm(raw))||[];
 const local=new Set(entries.filter(e=>!!chainId&&e.chainId===chainId).map(e=>e.productId));
 if(local.size)return local.size===1?[...local][0]:'';
 const ids=new Set(entries.map(e=>e.productId));
 return ids.size===1?[...ids][0]:'';
}
const scanDate=text=>{
 // Only explicit printed dates are evidence; no current-date fallback.
 const source=String(text||'').normalize('NFKC');
 const formats=[
  {pattern:/(?:^|[^\p{Letter}\d])(20\d{2}|2\d)\s*[\/-年.]\s*(0?[1-9]|1[0-2])\s*[\/-月.]\s*([0-2]?\d|3[01])\s*日?(?![\p{Letter}\d])/gu,
   year:token=>token.length===4?Number(token):2000+Number(token)},
  {pattern:/(?:^|[^\p{Letter}\d])(?:令和|R\s*\.?\s*)(元|0?[1-9]|[1-9]\d)\s*[\/-年.]\s*(0?[1-9]|1[0-2])\s*[\/-月.]\s*([0-2]?\d|3[01])\s*日?(?![\p{Letter}\d])/giu,
   year:token=>2018+(token==='元'?1:Number(token))}
 ];
 const valid=new Set();
 for(const format of formats)for(const found of source.matchAll(format.pattern)){
  const y=format.year(found[1]),m=Number(found[2]),d=Number(found[3]);
  const actual=new Date(y,m-1,d);
  if(y<2000||y>2099||actual.getFullYear()!==y||
   actual.getMonth()!==m-1||actual.getDate()!==d)return '';
  valid.add([y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-'));
 }
 // Distinct dates might be another receipt. Never pick one arbitrarily.
 return valid.size===1?[...valid][0]:'';
};

function scanResolvedProductId(item){
 const current=String(item?.productId||'');
 // Never guess a new master from its name: identical names can have different sizes.
 if(!window.KurashiLive?.confirmedProductId)return current;
 const confirmed=window.KurashiLive.confirmedProductId(current);
 return confirmed==null?'':String(confirmed);
}
function scanSelectedProductLabel(item){
 const product=catalogue.products.find(p=>p.id===scanResolvedProductId(item));
 return product?productTitle(product):'未照合';
}
function scanStoreNameIssue(value){
 const name=String(value||'').trim();
 if(!name)return '店舗名を入力';
 if(!window.KurashiInputValidation.validName(name))
  return '店舗名を確認';
 const key=norm(name);
 if(catalogue.chains.some(c=>!c.deletedAt&&(norm(c.name)===key||
    (c.aliases||[]).some(alias=>norm(alias)===key))))
  return '登録済み店舗を選択';
 return '';
}
function scanValidPurchaseDate(value){return window.KurashiInputValidation.validDate(value);}
/* Use the native date picker without allowing its iOS intrinsic text width
 * to determine the layout width of the receipt confirmation screen. */
/* Shared date control. The native iOS picker is absolutely positioned so its
 * intrinsic date glyphs never increase the form's width on narrow screens. */
function uiNativeDateInput(value,{id,name='date',label,required=false}){
 const date=scanValidPurchaseDate(value)?String(value):'';
 const text=date?date.replaceAll('-','/'):'日付を選択';
 return `<span class="ui-date-control">
  <span class="ui-date-value${date?'':' is-empty'}" aria-hidden="true">${esc(text)}</span>
  <span class="ui-date-symbol" aria-hidden="true">${miniIcon('calendar')}</span>
  <input id="${esc(id)}" name="${esc(name)}" type="date"
   value="${esc(date)}" ${required?'required':''} aria-label="${esc(label)}">
 </span>`;
}
function refreshReceiptDateDisplay(input){
 const target=input?.closest('.ui-date-control')?.querySelector('.ui-date-value');
 if(!target)return;
 const date=scanValidPurchaseDate(input.value)?input.value:'';
 target.textContent=date?date.replaceAll('-','/'):'日付を選択';
 target.classList.toggle('is-empty',!date);
}
function scanAiDiff(before,after){
 const changes=[];
 const show=(v)=>v===null||v===undefined||v===''?'未設定':String(v);
 const add=(row,label,oldValue,newValue)=>{
  if(show(oldValue)!==show(newValue))changes.push({row,label,before:show(oldValue),after:show(newValue)});
 };
 const oldItems=before?.items||[],newItems=after?.items||[];
 if(before?.chainId!==after?.chainId)add(0,'店舗',before?.chainId,after?.chainId);
 if(oldItems.length!==newItems.length)add(0,'明細数',oldItems.length+'件',newItems.length+'件');
 for(let i=0;i<Math.min(oldItems.length,newItems.length);i++){
  const a=oldItems[i],b=newItems[i];
  add(i+1,'読み取り名',a.name,b.name);
  add(i+1,'数量',a.quantity,b.quantity);
  add(i+1,'金額',a.linePricing?receiptBasisLabel(a.linePricing.taxBasis)+' '+String(a.linePricing.printedAmount??'未設定'):a.amount,b.linePricing?receiptBasisLabel(b.linePricing.taxBasis)+' '+String(b.linePricing.printedAmount??'未設定'):b.amount);
  const candidate=x=>x.productSuggestion?.existingName||x.productSuggestion?.newName||
   x.nameCandidate||x.inferredName||'';
  add(i+1,'商品名候補',candidate(a),candidate(b));
 }
 return changes;
}
function scanAiChangesView(){
 const summary=scanAiChanges.filter(x=>!x.row&&x.label==='明細数');
 if(!summary.length)return '';
 return '<section class="scan-ai-changes" aria-label="生成AIの解析結果">'+
  UI.sectionHeading({title:'生成AIの解析結果'})+
  '<p class="hint">'+summary.map(x=>esc(x.label)+'：'+esc(x.before)+' → '+esc(x.after)).join('、')+'</p></section>';
}
function scanAiFieldChanged(row,label){
 return scanAiChanges.some(x=>x.row===row&&x.label===label);
}
function scanAssistView(){
 if(!scanDraft)return '';
 const canAssist=canUseReceiptAi(scanDraft)&&(receiptOcrRows(scanDraft).length>0||!!scanDraft.pricingAiReference);
 if(!canAssist&&!scanAssistMessage)return '';
 return `<div class="scan-assist-area">
  ${canAssist?'<p class="hint">生成AIで読み取り結果の修正・補完ができます。</p>'+UI.button({label:'生成AIを使用',variant:'tertiary',action:'chatGptAssist',icon:'sparkles',className:'ui-text-action scan-ai-entry'}):''}
  ${scanAssistMessage?UI.statusMessage({text:scanAssistMessage,kind:'success'}):''}
 </div>`;
}
function scanReadingStatusView(){
 if(!scanDraft||['edit','manual'].includes(scanDraft.source))return '';
 const summary=scanStatus||(['ocr','chatgpt-rebuild'].includes(scanDraft.source)?
  scanDraft.items.length+'件の明細を読み取りました。':'');
 return `<section class="scan-reading-status" aria-label="読み取り状況">
  ${UI.sectionHeading({title:'読み取り状況'})}
  <p id="scan-status" role="status" class="hint" ${summary?'':'hidden'}>${esc(summary)}</p>
  ${scanAssistView()}
 ${scanAiChangesView()}
 </section>`;
}
function manualProductEntry(){return scanDraft?.recordType==='receipt'&&!!scanDraft.productEntry;}
function manualProductInputValue(item){
 const p=catalogue.products.find(p=>p.id===scanResolvedProductId(item));
 return item.name||(p?productTitle(p):'');
}
function resolveManualProduct(item,name){
 const key=norm(name),chosen=catalogue.products.find(p=>p.id===scanResolvedProductId(item));
 if(chosen&&key&&(key===norm(chosen.name)||key===norm(productTitle(chosen))))return {id:chosen.id};
 const exact=key?catalogue.products.filter(p=>norm(p.name)===key||norm(productTitle(p))===key):[];
 return exact.length===1?{id:exact[0].id}:exact.length>1?{ambiguous:true}:{name:String(name||'').trim()};
}
function manualProductRows(name){return norm(name)?candidateRows(name,'manualChooseProduct'):'';}
// Same product state for receipt review and saved detail. Local predictions
// are computed on demand and must never become persisted AI candidates.
function receiptProductState(product,ai,raw,chainId){
 if(product)return {kind:'matched',label:'商品照合',icon:'packageCheck',name:productTitle(product),productId:product.id};
 const candidate=receiptProductCandidates(ai||raw,chainId)[0];
 if(candidate)return {kind:'candidate',label:'商品候補',icon:'packages',name:productTitle(candidate),origin:ai?'ai':'local',productId:candidate.id};
 if(ai)return {kind:'candidate',label:'商品候補',icon:'packages',name:ai,origin:'ai'};
 return {kind:'unknown',label:'商品未特定',icon:'package',name:''};
}
function receiptStateStatus(state){
 return '<span class="scan-product-state is-'+state.kind+'">'+miniIcon(state.icon)+'<span>'+esc(state.label)+'</span></span>';
}
function receiptStatePrimary(state,changed=false){
 if(state.kind==='unknown')return '';
 return '<div class="scan-review-primary '+(state.kind==='matched'?'scan-matched-product scan-match-summary':'scan-proposed-name'+(changed?' scan-ai-updated':''))+'"'+(state.kind==='matched'?' aria-label="登録商品と一致"':'')+'>'+esc(state.name)+(state.origin==='ai'?' <span class="scan-candidate-mark" role="img" aria-label="生成AIによる候補">'+miniIcon('sparkles')+'</span>':'')+'</div>';
}
function savedReceiptProductState(line,chainId){
 const product=catalogue.products.find(p=>p.id===line.linked_product_id);
 return receiptProductState(product,line.product_name_candidate||'',aliasNameFor(line),chainId);
}
function scanProductState(item,review){
 const product=catalogue.products.find(p=>p.id===scanResolvedProductId(item));
 const ai=item.productSuggestion?.existingName||item.productSuggestion?.newName||review.proposedName||item.savedUnknownSuggestion;
 return receiptProductState(product,ai,review.originalOcrName||review.photoName||item.name,scanDraft?.chainId);
}
function compactReviewNames(item,state,review,i){
 const raw=review.originalOcrName||review.photoName||'読み取り不可';
 const hasRaw=!!review.photoName||item.ocrRawName!==undefined;
 const warning=(item.issues||[]).some(reason=>/商品名|商品コード|名称|名前/.test(String(reason)))||isUnconfirmedBarcodeLine(item);
 const changed=state.origin==='ai'&&scanAiFieldChanged(i+1,'商品名候補');
 const primary=receiptStatePrimary(state,changed);
 // Known photo-derived names share the read-only OCR presentation.
 // An unknown name still needs a correction field before it can be saved.
 if(!hasRaw)return primary+UI.formField({id:'scan-name-'+i,name:'name-'+i,label:'商品名（要確認）',
  value:item.name,maxlength:120,required:true,hint:true,fieldClass:'scan-read-name'});
 const hide=!warning&&(state.kind==='matched'||state.kind==='candidate'&&raw===state.name);
 return primary+'<div class="scan-read-name scan-raw-secondary"'+(hide?' hidden':'')+'>'+
  '<span class="scan-raw-prefix">読み取り結果：</span>'+
  '<span class="scan-ocr-name" data-ocr-row="'+i+'">'+esc(raw)+'</span></div>';
}

const pricingNumber=v=>v==null||v===''||!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v))?null:Number(v);
const pricingOptions=entries=>entries.map(([value,label])=>({value,label}));
const pricingTaxOptions=pricingOptions([['','不明'],['excluded:taxable:10','税抜 10%'],['excluded:taxable:8','税抜 8%'],
 ['included:taxable:10','税込 10%'],['included:taxable:8','税込 8%'],['included:taxable:','税込・税率不明'],
 ['excluded:exempt:0','税抜・非課税'],['included:exempt:0','税込・非課税'],['excluded:non-taxable:0','税抜・不課税'],['included:non-taxable:0','税込・不課税']]);
const pricingBases=pricingOptions([['','不明'],['excluded','税抜'],['included','税込']]);
const pricingRates=pricingOptions([['','不明'],['8','8%'],['10','10%']]);
const pricingCategoryLabel={taxable:'課税',exempt:'非課税','non-taxable':'不課税'};
function pricingField(name,label,value,options=null){
 return UI.formField({id:name,name,label,value:value??'',...(options?{control:'select',options}:{type:'text',extra:'inputmode="numeric" maxlength="12"'})});
}
function pricingTaxLabel(p){
 const choice=p.taxBasis&&p.taxCategory?[p.taxBasis,p.taxCategory,p.taxRate??''].join(':'):'';
 return pricingTaxOptions.find(o=>o.value===choice)?.label||'税区分不明';
}
function pricingLineDetails(item,i){
 const p=item.linePricing;if(!p)return '';
 const choice=p.taxBasis&&p.taxCategory?[p.taxBasis,p.taxCategory,p.taxRate??''].join(':'):'';
 return '<details class="pricing-edit-detail"><summary id="pricing-line-summary-'+i+'">'+esc(pricingTaxLabel(p))+(p.individualDiscount>0?'・個別値引き −'+esc(yen(p.individualDiscount)):'')+'</summary>'+
 '<div class="pricing-edit-fields">'+pricingField('pricing-tax-'+i,'税区分',choice,pricingTaxOptions)+
 pricingField('pricing-role-'+i,'印字金額の種類',p.printedAmountRole,pricingOptions([['unknown','不明'],['gross','値引き前'],['net','個別値引き後']]))+
 '<div class="scan-input-pair">'+pricingField('pricing-discount-'+i,'個別値引き',p.individualDiscount)+
 pricingField('pricing-gross-'+i,'割引前金額',p.grossAmount)+'</div>'+
 pricingField('pricing-unit-'+i,'印字単価（任意）',p.printedUnitPrice)+
 '<p class="hint">個別値引きがない場合は0。一括割引は合計欄で確認。割引前金額の欄は「個別値引き後」のときに使用します。</p>'+(scanDraft?.source!=='edit'?UI.button({label:'誤読み取りとして明細を削除',variant:'tertiary',action:'scanPricingDropLine',data:{'data-scan-row':i}}):'')+'</div></details>';
}
function pricingScopeText(g,draft){
 if(!Array.isArray(g.lineKeys))return '';
 const indices=g.lineKeys.map(k=>draft.items.findIndex(i=>i.linePricing?.lineKey===k)+1);
 return indices.every(n=>n>0)?indices.join(','):'';
}
function pricingReceiptEditor(draft){
 const p=draft.pricing;
 if(!p)return '<p class="scan-state-note scan-state-warning">税・割引の内訳を特定できませんでした。生成AIで写真を確認するか、税・割引を入力してください。</p>'+
 UI.button({label:'税・割引を入力',variant:'tertiary',action:'scanPricingStart'});
 const edit=(kind,title,rows,renderRow)=>'<section class="pricing-edit-section"><h3>'+title+'</h3>'+
 (rows===null?'<p class="hint">未確認</p>':rows.length===0?'<p class="hint">印字なし</p>':rows.map((r,i)=>
 '<div class="pricing-adjustment">'+renderRow(r,i)+UI.button({label:'削除',variant:'tertiary',action:'scanPricingRemove',data:{'data-pricing-kind':kind,'data-pricing-index':i}})+'</div>').join(''))+
 '<div class="pricing-editor-actions">'+UI.button({label:'追加',variant:'tertiary',action:'scanPricingAdd',data:{'data-pricing-kind':kind}})+
 (rows===null?UI.button({label:'印字なし',variant:'tertiary',action:'scanPricingNone',data:{'data-pricing-kind':kind}}):'')+'</div></section>';
 return '<details class="pricing-edit-detail pricing-receipt-editor"><summary>税・割引の内訳を修正</summary><div class="pricing-edit-fields">'+
 '<div class="scan-input-pair">'+pricingField('pricing-total','レシート記載の税込合計',p.printedTotal)+pricingField('pricing-count','レシート記載の点数',p.printedCount)+'</div>'+
 pricingField('pricing-basis','レシートの税区分',p.taxBasis,pricingOptions([['','不明'],['excluded','税抜'],['included','税込'],['mixed','混在']]))+
 edit('printedTaxes','税額',p.printedTaxes,(r,i)=>'<div class="scan-input-pair">'+pricingField('pt-basis-'+i,'税区分',r.taxBasis,pricingBases)+pricingField('pt-rate-'+i,'税率',r.taxRate,pricingRates)+'</div>'+pricingField('pt-amount-'+i,'印字税額',r.amount))+
 edit('printedSubtotals','印字小計',p.printedSubtotals,(r,i)=>'<div class="scan-input-pair">'+pricingField('ps-basis-'+i,'税区分',r.taxBasis,pricingBases)+pricingField('ps-rate-'+i,'税率',r.taxRate,pricingOptions([['','全体'],['0','0%'],['8','8%'],['10','10%']]))+'</div>'+
 pricingField('ps-category-'+i,'課税区分',r.taxCategory,pricingOptions([['','全体'],['taxable','課税'],['exempt','非課税'],['non-taxable','不課税']]))+
 pricingField('ps-phase-'+i,'印字小計の種類',r.phase,pricingOptions([['','不明'],['gross','割引前'],['before-group','一括割引前'],['after-group','一括割引後']]))+
 '<div class="scan-input-pair">'+pricingField('ps-amount-'+i,'印字小計',r.amount)+pricingField('ps-count-'+i,'点数',r.count)+'</div>')+
 edit('groupDiscounts','一括割引',p.groupDiscounts,(g,i)=>'<div class="scan-input-pair">'+pricingField('pg-basis-'+i,'税区分',g.taxBasis,pricingBases)+pricingField('pg-amount-'+i,'割引額',g.amount)+'</div>'+
 UI.formField({id:'pg-scope-'+i,name:'pg-scope-'+i,label:'対象明細番号（例：1,2,3）',value:pricingScopeText(g,draft),maxlength:399,extra:'inputmode="text"'})+
 (Array.isArray(g.taxAmounts)?g.taxAmounts.map((t,j)=>pricingField('pg-tax-'+i+'-'+j,(t.taxRate??'不明')+'% '+(pricingCategoryLabel[t.taxCategory]||'')+'の印字割引額',t.amount)).join(''):'')+
 '<p class="hint">税率別の割引額が印字されている場合は写真から再解析するか、既存の内訳を修正してください。</p>')+
 '</div></details>';
}
function newPricingLine(key,quantity,basis=null){
 return {version:1,lineKey:key,quantity,taxBasis:basis,taxCategory:null,taxRate:null,printedAmount:null,printedAmountRole:'unknown',printedUnitPrice:null,grossAmount:null,individualDiscount:null,excluded:false};
}
function startManualPricing(draft){
 return window.KurashiReceiptReview.attachPricing(draft,{version:1,
 taxBasis:['excluded','included','mixed'].includes(draft.taxBasis)?draft.taxBasis:null,
 printedTotal:pricingNumber(draft.total),printedCount:pricingNumber(draft.printedCount),
 printedTaxes:null,printedSubtotals:null,groupDiscounts:null,
 lines:draft.items.map((item,i)=>newPricingLine('line-'+(i+1),pricingNumber(item.quantity),['excluded','included'].includes(draft.taxBasis)?draft.taxBasis:null))});
}
function readPricingForm(draft,d){
 if(!draft?.pricing)return;
 const p=draft.pricing,number=name=>{const v=d.get(name);return v==null||String(v).trim()===''?null:pricingNumber(v)??-1;},value=name=>String(d.get(name)||'')||null;
 draft.items.forEach((item,i)=>{
 if(item.pendingDeletion||!item.linePricing||!d.has('pricing-tax-'+i))return;
 const l=item.linePricing,choice=value('pricing-tax-'+i);
 if(choice){const [basis,category,rate]=choice.split(':');l.taxBasis=basis;l.taxCategory=category;l.taxRate=pricingNumber(rate);}
 else {l.taxBasis=null;l.taxCategory=null;l.taxRate=null;}
 l.printedAmount=number('amount-'+i);l.printedAmountRole=value('pricing-role-'+i)||'unknown';
 l.printedUnitPrice=number('pricing-unit-'+i);l.individualDiscount=number('pricing-discount-'+i);
 l.grossAmount=l.printedAmountRole==='gross'?l.printedAmount:number('pricing-gross-'+i);l.quantity=pricingNumber(item.quantity);
 });
 if(d.has('pricing-basis')){
 p.taxBasis=value('pricing-basis');draft.taxBasis=p.taxBasis||'unknown';p.printedTotal=number('pricing-total');p.printedCount=number('pricing-count');
 draft.total=p.printedTotal;draft.printedCount=p.printedCount;
 }
 p.printedTaxes?.forEach((t,i)=>{if(d.has('pt-basis-'+i)){t.taxBasis=value('pt-basis-'+i);t.taxRate=number('pt-rate-'+i);t.amount=number('pt-amount-'+i);}});
 p.printedSubtotals?.forEach((t,i)=>{if(d.has('ps-basis-'+i)){t.taxBasis=value('ps-basis-'+i);t.taxRate=number('ps-rate-'+i);t.taxCategory=value('ps-category-'+i);t.phase=value('ps-phase-'+i);t.amount=number('ps-amount-'+i);t.count=number('ps-count-'+i);}});
 p.groupDiscounts?.forEach((g,i)=>{
 if(!d.has('pg-basis-'+i))return;
 g.taxBasis=value('pg-basis-'+i);g.amount=number('pg-amount-'+i);
 const scope=String(d.get('pg-scope-'+i)||'').normalize('NFKC').trim();
 const indices=/^\d+(?:\s*,\s*\d+)*$/.test(scope)?scope.split(',').map(Number):[];
 g.lineKeys=indices.length&&new Set(indices).size===indices.length&&indices.every(n=>n>=1&&n<=draft.items.length)?indices.map(n=>draft.items[n-1].linePricing?.lineKey):null;
 g.taxAmounts?.forEach((t,j)=>{if(d.has('pg-tax-'+i+'-'+j)){t.amount=number('pg-tax-'+i+'-'+j);t.taxBasis=g.taxBasis;}});
 });
 window.KurashiReceiptReview.refreshPricing(draft);
}
function pricingProblem(result){
 if(result.status==='calculated')return '';
 const reason=result.reason||'';
 if(reason.includes('total_mismatch'))return 'レシート記載の税込合計と一致しません。';
 if(reason.includes('count_mismatch'))return 'レシート記載の点数と一致しません。';
 if(reason.includes('subtotal'))return '印字小計と明細の金額を確認してください。';
 if(reason.includes('discount'))return '値引き・一括割引の額と対象明細を確認してください。';
 if(reason.includes('tax')||reason.includes('basis'))return '税区分・税率・税額の内訳を確認してください。';
 if(reason.includes('unit_quantity'))return '数量と印字単価を確認してください。';
 return '金額・税率・割引の未確認項目を確認してください。';
}

function scanFormView(){
 if(!scanDraft)return '';
 const direct=manualProductEntry();
 const isShelf=scanDraft.recordType==='price_tag';
 const reviewModel=window.KurashiReceiptReview.buildReviewModel(scanDraft);
 const unmatchedCount=isShelf?scanDraft.items.filter(x=>!x.pendingDeletion&&!scanResolvedProductId(x)).length:0;
 const remainingCount=scanDraft.items.filter(x=>!x.pendingDeletion).length;
 return `${direct?'':'<section class="scan-review-intro" aria-label="確認方法"><h2>読み取り結果の確認</h2><p class="hint">店舗・購入日・明細を確認し、間違いがあれば修正して保存してください。</p></section>'}<form id="scanConfirmForm" class="scan-review" novalidate>
  <section class="scan-receipt-meta" aria-label="${isShelf?'値札情報':'購入情報'}">
  ${UI.sectionHeading({title:direct?'記録情報':isShelf?'値札情報':'購入情報'})}
  <div class="scan-store-picker">
   ${UI.formField({id:'scan-chain',name:'chain',label:'店舗',control:'picker',
     value:scanNewStoreMode?'__new__':scanDraft.chainId||'',
     display:scanNewStoreMode?storeDisplayName(scanDraft.chainName):storeDisplayName(catalogue.chains.find(c=>c.id===scanDraft.chainId)?.name),
     action:'storePickerOpen',hint:true,
     fieldClass:scanAiChanges.some(x=>x.label==='店舗')?'scan-ai-updated':''})}
   <input type="hidden" name="chain_name" value="${esc(scanNewStoreMode?scanDraft.chainName||'':'')}">
  </div>
  ${UI.formField({id:'scan-date',name:'date',label:direct?'日付':isShelf?'値札確認日':'購入日',control:'date',
   value:scanDraft.date,required:true,hint:true,fieldClass:'scan-date-field'})}
  </section>
  ${UI.sectionHeading({title:direct?'明細':isShelf?'価格情報':'購入明細',subtitle:remainingCount+'件'+(unmatchedCount?'・未照合'+unmatchedCount+'件':'')})}
  ${scanDraft.items.map((item,i)=>{
   const state=direct||item.inputOrigin==='manual'?{kind:'unknown',name:''}:scanProductState(item,reviewModel.items[i]);
   const summary=!direct&&!isShelf&&item.inputOrigin!=='manual';
   const status=summary?receiptStateStatus(state):'';
   const priced=item.linePricing;
   return `<div class="panel scan-review-item${item.pendingDeletion?' is-pending-delete':''}">
    <div class="scan-item-content">
    ${scanDraft.pricingRequired?'<p class="hint pricing-row-number">明細'+(i+1)+(item.pendingDeletion?'：'+(item.autoExcluded?'レジ袋を登録対象から除外':'登録対象から除外（検算には含む）'):'')+'</p>':item.autoExcluded&&item.pendingDeletion?'<p class="hint">レジ袋を登録対象から除外</p>':''}
    <div class="scan-item-head"><div class="scan-card-heading">${status}</div><div class="scan-item-tools">
     ${item.pendingDeletion?
      UI.button({label:'戻す',variant:'tertiary',action:'scanRestoreItem',icon:'undo',
       className:'scan-item-tool scan-item-restore',data:{'data-scan-row':i}}):
      UI.button({label:'',variant:'tertiary',action:'scanRemoveItem',icon:'trash',
       className:'scan-item-tool scan-icon-delete',ariaLabel:'明細'+(i+1)+(scanDraft.pricingRequired?'を登録対象から除外':'を削除'),data:{'data-scan-row':i}})}
    </div></div>
    ${direct?UI.formField({id:'scan-name-'+i,name:'name-'+i,label:'商品名',value:manualProductInputValue(item),required:true,maxlength:120,placeholder:'商品名を入力',hint:true,fieldClass:'manual-product-name'})+'<div class="registration-candidates manual-product-candidates" id="manual-product-results-'+i+'" data-manual-product-row="'+i+'">'+(!scanResolvedProductId(item)?manualProductRows(item.name):'')+'</div>':''}
    ${!direct&&isUnconfirmedBarcodeLine(item)?'<p class="scan-name-warning">商品コードだけの明細を確認</p>':''}
    ${!direct&&item.inputOrigin!=='manual'?compactReviewNames(item,state,reviewModel.items[i],i):''}
    ${!direct&&(item.issues||[]).some(reason=>/商品名|商品コード|名称|名前/.test(String(reason)))?'<p class="scan-name-warning">読み取り名を確認</p>':''}
    ${isShelf?UI.formField({id:'scan-product-'+i,name:'product-'+i,label:'登録商品',
      control:'picker',pickerLayout:'inline',value:scanResolvedProductId(item),
      display:scanSelectedProductLabel(item),valueState:scanResolvedProductId(item)?'':'unmatched',
      action:'scanPickExisting',
      actionLabel:scanResolvedProductId(item)?'変更':'商品を設定',actionRow:i,
      fieldClass:'scan-product-setting'}):''}
    <div class="${isShelf?'scan-price-single':'scan-input-pair'}">
     ${isShelf?'':UI.formField({id:'scan-qty-'+i,name:'qty-'+i,label:'数量',type:'number',
       value:item.quantity,required:true,extra:'min="1" step="1" inputmode="numeric"',
       hint:true,fieldClass:scanAiFieldChanged(i+1,'数量')?'scan-ai-updated':''})}
     ${UI.formField({id:'scan-amount-'+i,name:'amount-'+i,label:isShelf?'販売価格（税込・円）':priced?receiptBasisLabel(priced.taxBasis)+'金額（印字）':scanDraft.pricingRequired?'税込金額（参考）':'税込小計',
       type:'number',value:priced?priced.printedAmount??'':item.amount,required:true,
       placeholder:'金額を入力',extra:'min="0" step="1" inputmode="numeric"',
       hint:true,fieldClass:scanAiFieldChanged(i+1,'金額')?'scan-ai-updated':''})}
    </div>
    ${priced?pricingLineDetails(item,i):''}
    ${!direct&&item.inputOrigin==='manual'?UI.formField({
      id:'scan-name-'+i,name:'name-'+i,label:'明細名（任意）',
      placeholder:'例：みかん',value:item.name,maxlength:120,
      hint:true,fieldClass:'scan-manual-name'}):''}
    </div>
    </div>`;}).join('')}
  ${!scanDraft.pricingRequired||scanDraft.pricing?'<div class="scan-add-action">'+UI.button({label:'明細を追加',variant:'tertiary',action:'scanAddItem',icon:'plus'})+'</div>':''}
  ${UI.sectionHeading({title:isShelf?'価格の確認':'合計の確認'})}
  <div class="panel scan-review-total">
   ${scanDraft.pricingRequired?'<div id="scan-pricing-breakdown" class="receipt-pricing-breakdown"></div>':''}
   <p id="scan-sum-text" class="scan-total-figure" aria-live="polite">${isShelf?'販売価格合計':'税込合計'}：—</p>
   ${isShelf?'':'<p id="scan-count-text" class="scan-total-count">購入点数：—</p>'}
   ${scanDraft.pricingRequired?'<p id="scan-pricing-registered" class="receipt-registered-total" hidden></p><p id="scan-pricing-warning" class="scan-state-note scan-state-warning" role="status" hidden></p>'+pricingReceiptEditor(scanDraft):window.KurashiReceiptReview.excludedBags(scanDraft).length?'<p class="hint">レジ袋を除いた登録対象の合計・点数</p>':''}
   ${!scanDraft.pricingRequired&&scanDraft.taxBasis==='unknown'&&scanDraft.source==='ocr'?'<p class="scan-state-note scan-state-warning">税率を確認</p>':''}
   ${!scanDraft.pricingRequired&&scanDraft.taxBasis==='excluded'&&scanDraft.taxAllocationStatus!=='allocated'?'<p class="scan-state-note scan-state-warning">税込金額を確認</p>':''}
${['manual','edit'].includes(scanDraft.source)?'':`
   <div id="scan-total-warning" class="scan-state-note scan-state-warning scan-compare-note" role="status" hidden></div>
   <div id="scan-count-warning" class="scan-state-note scan-state-warning scan-compare-note" role="status" hidden></div>
   `}
  </div>
  ${UI.formFeedback({id:'scan-save-feedback'})}
  ${UI.button({label:scanDraft.recordId?(direct?'変更を保存':isShelf?'修正した値札を保存':'修正したレシートを保存'):'保存',variant:'primary',type:'submit'})}
  ${UI.button({label:'下書きとして保存',variant:'tertiary',action:'scanSaveDraft',className:'scan-draft-save'})}
 </form>`;
}
function scanPhotoSection(){
 if(!scanPhotos.length){
  return '<section class="scan-photo-section scan-photo-empty"><p class="hint">レシートの写真から、購入した商品と金額を読み取ります。</p></section>';
 }
 const editing=!scanBusy;
 return `<section class="scan-photo-section">
  ${UI.sectionHeading({title:'選択した写真',trailing:'<span class="scan-photo-count">'+scanPhotos.length+'枚</span>'})}
  <div class="scan-photo-grid">${scanPhotos.map((file,i)=>`
   <div class="scan-photo-tile">
    <div class="scan-photo-thumb">
     <button type="button" class="scan-photo-open" data-act="scanOpenPhoto" data-scan-row="${i}" aria-label="写真${i+1}を拡大表示">
      ${scanThumbnail(file)?`<img src="${esc(scanThumbnail(file))}" alt="写真${i+1}" loading="lazy">`:`<span>写真${i+1}</span>`}
     </button>
     ${editing?`<button type="button" class="scan-photo-remove" data-act="scanRemovePhoto" data-scan-row="${i}" aria-label="写真${i+1}を削除">${miniIcon('close')}</button>`:''}
    </div><span class="scan-photo-label">写真${i+1}</span>
   </div>`).join('')}</div>
  ${editing&&scanPhotos.length<3?UI.button({label:'写真を追加',variant:'tertiary',action:'scanAddPhotos',icon:'plus',className:'scan-photo-add'}):''}
 </section>`;
}
function receiptScanView(){
 const reviewing=!!scanDraft;
 const shelfEdit=reviewing&&scanDraft.recordType==='price_tag';
 const editTitle=reviewing&&scanDraft.source==='edit'?(manualProductEntry()?'明細を編集':shelfEdit?'値札を編集':'レシートを編集'):
  reviewing&&scanDraft.source==='manual'?(shelfEdit?'値札入力':'明細入力'):'レシート読取';
 return `${head(editTitle,'',true)}<main class="preview-record-page receipt-scan-page">
 ${reviewing?'':scanPhotoSection()}
 ${!reviewing&&scanPhotos.length?'<p class="hint scan-photo-ready">写真を確認したら、下のボタンから読み取ってください。</p>':''}
 ${!reviewing&&scanBusy&&scanStatus?UI.statusMessage({text:scanStatus,id:'scan-status',className:'scan-status-progress'}):''}
 ${!reviewing&&scanBusy&&scanResumeStalled?UI.inlineNotice({message:scanRecoverySaved?'読み取りが中断された場合は、保存した写真から再開できます。':'読み取りが中断された場合は、写真を選び直してください。',action:'scanRestartApp',label:'アプリを再読み込み'}):''}
 ${!reviewing&&scanError?UI.statusMessage({text:scanError,kind:'error',className:'scan-status-error'}):''}
 ${reviewing?scanReadingStatusView():''}
 ${scanFormView()}
 </main>
 ${!reviewing?'<div class="scan-photo-sticky-action">'+
   UI.button({label:!scanPhotos.length?'写真を選択':
    scanBusy?'読み取り中…':scanReadFailed?'もう一度読み取る':'写真を読み取る',
    variant:'primary',action:!scanPhotos.length?'scanAddPhotos':'scanStart',
    icon:!scanPhotos.length?'plus':'receiptText',disabled:scanBusy,
    className:'scan-photo-primary-action'})+'</div>':''}
 ${reviewing&&!['edit','manual'].includes(scanDraft.source)&&scanPhotos.length?UI.floatingAction({label:'写真を確認',icon:'camera',action:'scanOpenCurrentPhoto',avoidSelector:'#scanConfirmForm button[type="submit"]'}):''}`;
}
function closeScanViewer({restore=true}={}){
 const viewer=document.getElementById('scan-photo-viewer');
 if(!viewer)return;
 const origin=viewer._returnFocus,scroll=viewer._returnScrollY;
 viewer._cleanup?.();
 viewer.remove();
 if(restore){
  if(origin?.isConnected)origin.focus({preventScroll:true});
  if(Number.isFinite(scroll)&&window.scrollY!==scroll)window.scrollTo(0,scroll);
 }
}
function openScanViewer(index){
 if(!Number.isInteger(index)||index<0||index>=scanPhotos.length)return;
 const url=scanThumbnail(scanPhotos[index]);if(!url)return;
 scanIndex=index;
 const currentViewer=document.getElementById('scan-photo-viewer');
 const origin=currentViewer?currentViewer._returnFocus:document.activeElement;
 const scroll=currentViewer?currentViewer._returnScrollY:window.scrollY;
 closeScanViewer({restore:false});
 const viewer=document.createElement('div');
 viewer._returnFocus=origin;viewer._returnScrollY=scroll;
 viewer.id='scan-photo-viewer';viewer.className='scan-photo-viewer';viewer.setAttribute('role','dialog');
 viewer.setAttribute('aria-modal','true');viewer.setAttribute('aria-label','レシート写真の拡大表示');
 viewer.innerHTML=`<div class="scan-viewer-head"><span>写真 ${index+1} / ${scanPhotos.length}</span>
  ${scanPhotos.length>1?'<div class="scan-viewer-pages"><button type="button" data-photo-step="-1">前の写真</button><button type="button" data-photo-step="1">次の写真</button></div>':''}
  <button type="button" class="scan-viewer-close" aria-label="閉じる">×</button></div>
  <div class="scan-viewer-viewport"><div class="scan-viewer-image-wrap"><img src="${esc(url)}" alt="レシート写真 ${index+1}" draggable="false"></div></div>
  <div class="scan-viewer-controls"><button type="button" data-zoom="out" aria-label="縮小">−</button><button type="button" data-zoom="actual">原寸</button><span class="scan-viewer-scale">全体表示</span><button type="button" data-zoom="in" aria-label="拡大">＋</button></div>`;
 document.body.appendChild(viewer);
 const viewport=viewer.querySelector('.scan-viewer-viewport'),image=viewer.querySelector('img'),scale=viewer.querySelector('.scan-viewer-scale');
 let fitted=1,zoom=1,ready=false,pinchBase=null,pinchZoom=null;
 function setZoom(next){
  if(!ready)return;
  const priorW=image.clientWidth,priorH=image.clientHeight;
  const centerX=viewport.scrollLeft+viewport.clientWidth/2,centerY=viewport.scrollTop+viewport.clientHeight/2;
  zoom=Math.max(fitted,Math.min(4,next));
  image.style.width=Math.round(image.naturalWidth*zoom)+'px';
  image.style.height=Math.round(image.naturalHeight*zoom)+'px';
  scale.textContent=Math.round(zoom*100)+'%';
  viewport.scrollLeft=centerX*(image.clientWidth/Math.max(priorW,1))-viewport.clientWidth/2;
  viewport.scrollTop=centerY*(image.clientHeight/Math.max(priorH,1))-viewport.clientHeight/2;
 }
 function init(){
  if(!image.naturalWidth||!image.naturalHeight)return;
  fitted=Math.min(1,viewport.clientWidth/image.naturalWidth,viewport.clientHeight/image.naturalHeight);
  ready=true;zoom=fitted;
  image.style.width=Math.round(image.naturalWidth*fitted)+'px';
  image.style.height=Math.round(image.naturalHeight*fitted)+'px';
  scale.textContent='全体表示';
 }
 if(image.complete)init();else image.addEventListener('load',init,{once:true});
 viewer.querySelector('.scan-viewer-close').addEventListener('click',()=>closeScanViewer());
 viewer.querySelectorAll('[data-photo-step]').forEach(button=>button.addEventListener('click',()=>{
  openScanViewer((index+scanPhotos.length+Number(button.dataset.photoStep))%scanPhotos.length);
 }));
 viewer.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{
  if(button.dataset.zoom==='actual')setZoom(1);
  else setZoom(zoom*(button.dataset.zoom==='in'?1.5:1/1.5));
 }));
 viewport.addEventListener('touchstart',e=>{
  if(e.touches.length===2){
   const [a,b]=e.touches;pinchBase=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);pinchZoom=zoom;
  }
 },{passive:true});
 viewport.addEventListener('touchmove',e=>{
  if(e.touches.length===2&&pinchBase&&pinchZoom){
   e.preventDefault();const [a,b]=e.touches;
   setZoom(pinchZoom*Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/pinchBase);
  }
 },{passive:false});
 viewport.addEventListener('touchend',e=>{if(e.touches.length<2){pinchBase=null;pinchZoom=null;}},{passive:true});
 let drag=null;
 viewport.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0)drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};});
 viewport.addEventListener('pointermove',e=>{if(drag){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;}});
 viewport.addEventListener('pointerup',()=>{drag=null});
 viewport.addEventListener('pointercancel',()=>{drag=null});
 const onKey=e=>{if(e.key==='Escape')closeScanViewer()};
 viewer._cleanup=()=>document.removeEventListener('keydown',onKey);
 document.addEventListener('keydown',onKey);
 viewer.querySelector('.scan-viewer-close').focus({preventScroll:true});
}
function scanReadableError(error){
 const detail=String(error?.message||error||'');
 if(/商品明細を抽出できませんでした/.test(detail))
  return '明細を読み取れませんでした。写真を確認して、もう一度お試しください。';
 if(/fetch|network|ネットワーク|通信|importing a module|module script|dynamically imported|timeout|timed out|failed to load/i.test(detail))
  return '読み取り機能を利用できませんでした。通信状態を確認して、もう一度お試しください。';
 return '読み取れませんでした。もう一度お試しください。';
}
async function runReceiptScan(){
 if(scanBusy||!scanPhotos.length)return;
 scanBusy=true;scanDraft=null;scanAssistMessage='';scanError='';scanReadFailed=false;const token=++scanToken;
 scanStatus='読み取りを準備しています…';
 render();
 try{
  scanRecoverySaved=false;
  try{scanRecoverySaved=await saveScanPhotos();}catch(_){scanStatus='写真を一時保存できませんでした。読み取りを続けます。';render();}
  if(token!==scanToken)return;
  const engine=scanRuntime||(scanRuntime=await import('./ocr-engine/engine.js'));
  const observations=[],allItems=[],receiptTotals=[],taxModes=[],allocationModes=[],allocationReasons=[],taxDiagnostics=[],taxInferredModes=[],taxRateCandidateModes=[];let total=null,printedCount=null,pricingCandidate=null;
  const scanWarnings=new Set();
  const reviewEvidence={itemSources:[],unresolvedRows:[],
   quantitySignals:{recognizedRows:0,linkedRows:0,unresolvedRows:0,fragmentRows:0,linkedItemNumbers:[]}};
  for(let i=0;i<scanPhotos.length;i++){
   if(token!==scanToken)return;
   scanStatus='写真'+(i+1)+'/'+scanPhotos.length+'を読み取り中…';
   const status=document.getElementById('scan-status');if(status)status.textContent=scanStatus;
   const out=await engine.scanReceiptImage(scanPhotos[i],{mode:'gray',crop:null});
   if(token!==scanToken)return;
   observations.push(out.text);taxModes.push(out.parsed.taxBasis);
   if(scanPhotos.length===1)pricingCandidate=out.parsed.pricingCandidate||null;
   // Aggregate numeric-only quantity evidence. No OCR line text, photo or
   // item identity enters persistent drafts or ChatGPT diagnostics.
   const qtyRoleLines=new Set((out.parsed.lineRoles||[])
    .filter(row=>row.role==='quantity').map(row=>row.line));
   const linkedQuantityLines=new Set(out.parsed.items.flatMap(item=>
    (item.sourceLines||[]).filter(line=>qtyRoleLines.has(line))));
   reviewEvidence.quantitySignals.recognizedRows+=qtyRoleLines.size;
   reviewEvidence.quantitySignals.linkedRows+=linkedQuantityLines.size;
   // Count-only item positions tell which OCR row received quantity evidence.
   // Store no source OCR text, product name or recognized numeral.
   const itemOffset=allItems.length;
   for(const [itemIndex,item] of out.parsed.items.entries()){
    if((item.sourceLines||[]).some(line=>linkedQuantityLines.has(line)))
     reviewEvidence.quantitySignals.linkedItemNumbers.push(itemOffset+itemIndex+1);
   }
   reviewEvidence.quantitySignals.unresolvedRows+=(out.parsed.unresolvedRows||[])
    .filter(row=>qtyRoleLines.has(row.line)).length;
   reviewEvidence.quantitySignals.fragmentRows+=String(out.text||'').split(/\r?\n/)
    .filter(line=>/\d{1,2}\s*(?:コ|個)\s*[x×*]\s*(?:単|@)\s*\d{1,5}/i.test(line)).length;
   allocationModes.push(out.parsed.taxAllocation?.status||'unresolved');
   allocationReasons.push(out.parsed.taxAllocation?.reason||null);
   taxInferredModes.push(out.parsed.taxBreakdown?.some(t=>t.evidence==='printed-total-minus-verified-net-items'||t.evidence==='difference-of-printed-total-and-subtotal'||t.evidence==='rate-candidate-from-printed-totals')||false);
   taxRateCandidateModes.push(out.parsed.taxBreakdown?.some(t=>t.evidence==='rate-candidate-from-printed-totals')||false);
   taxDiagnostics.push({netSum:out.parsed.reconciliation.netSum,subtotal:out.parsed.subtotal,
    taxTotal:out.parsed.taxTotal,receiptTotal:out.parsed.receiptTotal});
   for(const item of out.parsed.items){
    const rowId='ocr-'+id();
    allItems.push(window.KurashiReceiptReview.fromOcrItem({
     ...item,name:normalizedOcrItemName(item)
    },{
     rowId,taxBasis:out.parsed.taxBasis
    }));
    // Numeric-only observation references; no raw OCR text or photo bytes.
    reviewEvidence.itemSources.push({rowId,imageIndex:i,
     sourceLines:[...(item.sourceLines||[])],
     observationIndices:[...(item.layoutEvidence?.observationIndices||[])],
     priceLinks:[...(item.layoutEvidence?.priceLinks||[])],
     nameLinkEvidence:item.nameLinkEvidence?{...item.nameLinkEvidence}:null});
   }
   for(const row of out.parsed.unresolvedRows||[]){
    reviewEvidence.unresolvedRows.push({imageIndex:i,line:row.line,role:row.role,
     reasons:[...(row.reasons||[])]});
   }
   if(Number.isSafeInteger(out.parsed.receiptTotal)){total=out.parsed.receiptTotal;receiptTotals.push(total);}
   // One common validator supplies all structural and arithmetic notices.
   for(const notice of out.parsed.validation?.notices||[])scanWarnings.add(notice.code);
   if(scanPhotos.length===1&&Number.isSafeInteger(out.parsed.printedCount))printedCount=out.parsed.printedCount;
  }
  if(token!==scanToken)return;
  if(!allItems.length)throw Error('商品明細を抽出できませんでした。別の写真で読み取りを試してください。');
  const raw=observations.join('\n');
  if(new Set(receiptTotals).size>1){total=null;scanWarnings.add('conflicting_receipt_totals');}
  const printedDate=scanDate(raw),date=printedDate||daysFromDate(new Date());
  const storeMatch=scanStoreHeaderMatch(raw.slice(0,800));
  const chain=storeMatch.chain;
  reviewEvidence.storeHeader={status:storeMatch.status,
   headerLatinCandidates:storeMatch.headerLatinCandidates};
  scanDraft={items:allItems,total,printedCount,date,dateFallback:!printedDate,source:'ocr',recordType:'receipt',
   taxBasis:taxModes.every(t=>t==='excluded')?'excluded':taxModes.every(t=>t==='included')?'included':'unknown',
   taxAllocationStatus:allocationModes.every(t=>t==='allocated')?'allocated':'unresolved',
   taxDerivedFromTotals:taxInferredModes.some(Boolean),
   taxRateCalculated:taxRateCandidateModes.some(Boolean),
   taxAllocationReason:allocationReasons.find(Boolean)||null,
   taxDiagnostics:taxDiagnostics.length===1?taxDiagnostics[0]:null,
   chainId:chain?.id||null,chainName:'',reviewEvidence,warnings:[...scanWarnings]};
  window.KurashiReceiptReview.excludeCheckoutBags(scanDraft);
  if(pricingCapability()){
   scanDraft.pricingRequired=true;
   if(pricingCandidate?.status==='candidate')window.KurashiReceiptReview.attachPricing(scanDraft,pricingCandidate.input);
  }
  scanNewStoreMode=false;
  scanDraft.items.forEach(item=>{
   if(item.pendingDeletion)return;
   item.productId=isUnconfirmedBarcodeLine(item)?'':scanMatchProduct(item.ocrRawName,scanDraft.chainId);
   item.autoLinked=!!item.productId;
  });
  await saveScanDraft();
  scanIndex=0;
  scanStatus=allItems.length+'件の明細を読み取りました。';
 }catch(e){
  console.error('レシートOCR失敗',e);
  if(token===scanToken){
   scanStatus='';scanReadFailed=true;
   scanError=scanReadableError(e);
  }
 }
 finally{
  try{await scanRuntime?.disposeReceiptOCR?.();}catch(e){console.warn('読み取りメモリの解放に失敗',e);}
  if(token===scanToken){clearTimeout(scanResumeTimer);scanResumeStalled=false;scanWasHidden=false;scanBusy=false;render();}
 }
}

let previousTab='items', recordListScrollPosition=0, detailAllScrollPosition=0, scrollEpoch=0;
let previousPage='list', previousSelected=null, listScrollPosition=0, compareQuantity=null,compareUnit='',shopExpanded=false,editReturnPage='list',openSwipeId=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=window.KurashiInputValidation.nameKey;
const id=()=>crypto.randomUUID?.()||`id-${Date.now()}-${Math.random()}`;
function persist(){if(!liveMode)localStorage.setItem(key,JSON.stringify(items))}function visible(){return items.filter(i=>!i.hidden)}function current(){return items.find(i=>i.id===selected)}
const icons={items:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 11h16M10 5v16"/>',receipt:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',budget:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 10h18M16 15h3"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>'};
const chevron=(direction='right')=>`<svg class="ui-chevron ${direction}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`;
const miniIcon=k=>{const paths={packageCheck:'<path d="m3 7 9-4 9 4v5M3 7v10l9 4v-10M3 7l9 4 9-4M15 17l3 3 4-5"/>',packages:'<path d="m3 5 5-2 5 2v6l-5 2-5-2zM3 5l5 2 5-2M8 7v6M11 15l5-2 5 2v5l-5 2-5-2zM11 15l5 2 5-2M16 17v5"/>',link:'<path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01"/>',check:'<path d="m5 12 4 4L19 6"/>',refresh:'<path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5M4 16a8 8 0 0 0 14 3l3-3m0 5v-5h-5"/>',alert:'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/>',camera:'<path d="M4 7h4l2-3h4l2 3h4v13H4z"/><circle cx="12" cy="13" r="4"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/>',tag:'<path d="M3 11V4h7l11 11-7 7z"/><circle cx="7.5" cy="7.5" r="1"/>',receiptText:'<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/>',search:'<circle cx="10.8" cy="10.8" r="7"/><path d="m16 16 5 5"/>',plus:'<path d="M12 5v14M5 12h14"/>',copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',pencil:'<path d="M12 20h9"/><path d="m16 4 4 4-12 12H4v-4L16 4Z"/>',unlink:'<path d="M10 13a5 5 0 0 1-1.6-3.5M14 11a5 5 0 0 1 1.6 3.5"/><path d="m8.3 9.7-2.1 2.1a4 4 0 0 0 5.7 5.7l1.3-1.3M15.7 14.3l2.1-2.1a4 4 0 0 0-5.7-5.7l-1.3 1.3"/><path d="M3 3l18 18"/>',trash:'<path d="M4 7h16M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6"/>',undo:'<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2"/>',sparkles:'<path d="m12 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16l1 2 2 1-2 1-1 2-1-2-2-1 2-1"/>',star:'<path d="m12 2 3.1 6.4 7 .9-5.1 5 .9 7-5.9-3.2-5.9 3.2.9-7-5.1-5 7-.9z"/>',package:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',ruler:'<path d="M3 16 16 3l5 5L8 21zM13 6l3 3M10 9l3 3M7 12l3 3"/>',close:'<path d="M5 5l14 14M19 5 5 19"/>'};return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[k]||''}</svg>`};
// One menu DOM for actions and choices, with optional icons and selection.
function commonMenu(items,{label='',compact=false,hidden=false}={}){
 return `<div class="ui-menu ${compact?'ui-menu-compact':''}" role="group" aria-label="${esc(label)}" ${hidden?'hidden':''}>${items.map(item=>{
 const target=item.action!==undefined?`data-act="${esc(item.action)}"`:item.choice!==undefined?`data-ui-choice="${esc(item.choice)}"`:'';
 return `<button type="button" class="ui-menu-item ${item.selected?'selected':''}" ${target} aria-pressed="${!!item.selected}">${item.icon?`<span class="ui-menu-icon">${miniIcon(item.icon)}</span>`:''}<span class="ui-menu-label">${esc(item.label)}</span><span class="ui-menu-selected" aria-hidden="true">${item.selected?'✓':''}</span></button>`;
 }).join('')}</div>`;
}

// Shared UI components. Views supply content and behavior; these functions own markup.
// Keep identifiers escaped and preserve existing delegated data-* events.
function uiDataAttributes(data){
 return Object.entries(data).filter(([name])=>/^data-[a-z][a-z0-9-]*$/.test(name))
  .map(([name,value])=>' '+name+'="'+esc(String(value))+'"').join('');
}
const UI={
  textInput({id,name=null,label='',placeholder='',value='',extra='',maxlength=null,required=false,search=false}) {
    return `<div class="${search?'ui-search':'ui-text-input'}">${search?miniIcon('search'):''}<input id="${esc(id)}"${name===null?'':' name="'+esc(name)+'"'} type="${search?'search':'text'}" value="${esc(value)}"${placeholder?' placeholder="'+esc(placeholder)+'"':''}${search?' aria-label="'+esc(label)+'"':''}${maxlength===null?'':' maxlength="'+Number(maxlength)+'"'}${required?' required':''} ${extra}><button type="button" class="clear-search" data-search-clear="${esc(id)}" aria-label="${esc(search?'検索をクリア':label+'を消去')}" ${value==null||String(value)===''?'hidden':''}>${miniIcon('close')}</button></div>`;
  },
  searchField({id,label,placeholder=label,value='',extra=''}) {
    return UI.textInput({id,label,placeholder,value,extra,search:true});
  },
  quantityUnitFields({quantityId,unitId,quantityName='quantity',unitName='unit',quantity='',unit='mL',quantityLabel='内容量',placeholder='',extra='',units=UNIT_OPTIONS}) {
    return `<div class="ui-quantity-unit">${UI.formField({id:quantityId,name:quantityName,label:quantityLabel,value:quantity,placeholder,extra})}${UI.wheel({id:unitId,name:unitName,label:'単位',value:unit,options:units.map(x=>({label:x,value:x}))})}</div>`;
  },
  sectionHeading({title,subtitle='',trailing='',className=''}) {
    return `<div class="ui-section-heading ${esc(className)}"><div class="ui-section-heading-copy"><h2 class="sectiontitle">${esc(title)}</h2>${subtitle?`<span class="ui-section-heading-sub">${esc(subtitle)}</span>`:''}</div>${trailing}</div>`;
  },
  iconButton({label,action,iconHtml,title=''}) {
    return `<button class="iconbtn" type="button" data-act="${esc(action)}" aria-label="${esc(label)}"${title?' title="'+esc(title)+'"':''}>${iconHtml}</button>`;
  },
  // Shared action button: screen-specific delegated identifiers are data-* only.
  // Never accept arbitrary attribute names or unescaped HTML from callers.
  button({label,variant='tertiary',action='',type='button',icon='',className='',
    disabled=false,recordItemId='',data={},ariaLabel='',id='',arrow='',expanded=null,controls='',compact=false}) {
    const attrs=uiDataAttributes(data);
    return `<button type="${esc(type)}" class="${esc(variant)}${compact?' ui-action-compact':''}${className?' '+esc(className):''}" ${action?'data-act="'+esc(action)+'"':''}${recordItemId?' data-record-item-id="'+esc(recordItemId)+'"':''}${attrs}${id?' id="'+esc(id)+'"':''}${ariaLabel?' aria-label="'+esc(ariaLabel)+'"':''}${expanded!==null?' aria-expanded="'+String(!!expanded)+'"':''}${controls?' aria-controls="'+esc(controls)+'"':''}${disabled?' disabled':''}>${icon?miniIcon(icon):''}<span>${esc(label)}</span>${['right','up','down','left'].includes(arrow)?chevron(arrow):''}</button>`;
  },
  // Common navigation/management row. Different from UI.choiceRow: it opens
  // a destination and never claims to represent a selected option.
  catalogueRow({title,lines=[],action='',data={},className='',disabled=false,
    ariaLabel='',endLabel='',hideEnd=false}) {
    const attrs=uiDataAttributes(data);
    return `<button type="button" class="catalogue-candidate${className?' '+esc(className):''}"${action?' data-act="'+esc(action)+'"':''}${attrs}${ariaLabel?' aria-label="'+esc(ariaLabel)+'"':''}${disabled?' disabled':''}><span class="catalogue-row-body"><strong>${esc(title)}</strong>${lines.map(line=>'<span class="hint">'+esc(line)+'</span>').join('')}</span><span class="catalogue-candidate-end" aria-hidden="true">${hideEnd?'':endLabel?esc(endLabel):chevron('right')}</span></button>`;
  },
  recordEntryButton({label,subject,method,action='',disabled=false}){
   return '<button type="button" class="record-entry-button"'+(disabled?' disabled':' data-act="'+esc(action)+'"')+'><span class="record-entry-icons">'+miniIcon(subject)+miniIcon(method)+'</span><span>'+esc(label)+'</span>'+(disabled?'<small>準備中</small>':'')+'</button>';
  },
  floatingAction({label,action,icon='',avoidSelector=''}) {
    return `<div class="ui-floating-action" data-ui-floating-action data-ui-floating-avoid="${esc(avoidSelector)}">${UI.button({label,action,icon,variant:'tertiary',className:'ui-floating-action-button'})}</div>`;
  },
  choiceRow({title,subtitle='',choice=null,action='',productId='',selected=false,disabled=false,className=''}) {
    return `<button type="button" class="ui-choice-row ${esc(className)} ${selected?'is-selected':''}"${choice!==null?' data-ui-choice="'+esc(choice)+'" aria-pressed="'+String(!!selected)+'"':''}${action?' data-act="'+esc(action)+'"':''}${productId?' data-product-id="'+esc(productId)+'"':''}${disabled?' disabled':''}>
     <span class="ui-choice-copy"><strong>${esc(title)}</strong>${subtitle?'<span class="ui-choice-sub">'+esc(subtitle)+'</span>':''}</span>
     ${selected?'<span class="ui-choice-check" aria-hidden="true">✓</span>':''}
    </button>`;
  },
  statusMessage({text,kind='neutral',id='',className=''}){return `<p ${id?'id="'+esc(id)+'" ':''}class="ui-status-message is-${esc(kind)}${className?' '+esc(className):''}" role="${kind==='error'?'alert':'status'}">${esc(text)}</p>`;},
  formFeedback({id}){return `<p class="ui-form-feedback" id="${esc(id)}" role="alert" hidden></p>`;},
  recordRow({id,title,subtitle,amount=null,draft=false}){return `<button type="button" class="panel ui-record-row" data-act="${draft?'resumeScanDraft':'recordDetail'}" ${draft?'':`data-record-id="${esc(id)}"`}>
   <span class="ui-record-row-copy"><strong>${esc(title)}</strong><span>${esc(subtitle)}</span>${amount===null?'':`<strong class="ui-record-amount">${yen(amount)}</strong>`}</span>
   </button>`;},
  stock(item){return `<button class="stock ${item.inStock?'':'off'}" data-stock="${esc(item.id)}" aria-label="${esc(itemQualifiedLabel(item))}の在庫を切り替える" aria-pressed="${item.inStock}"><span class="stock-pill" aria-hidden="true">${item.inStock?'あり':'なし'}</span></button>`},
  wheel({id,name=null,value,options,label='',variant='unit'}){
    const index=Math.max(0,options.findIndex(o=>String(o.value)===String(value)));
    const active=options[index],step=variant==='period'?44:35,labels=options.map(o=>o.shortLabel||o.label);
    return `<div id="${esc(id)}" class="ui-wheel ui-wheel-${esc(variant)}" data-wheel="${esc(id)}" data-wheel-step="${step}" data-wheel-index="${index}" role="spinbutton" tabindex="0" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${options.length-1}" aria-valuenow="${index}" aria-valuetext="${esc(active?.label||'')}"><div class="ui-wheel-viewport"><div class="ui-wheel-track">${options.map((o,i)=>`<button type="button" tabindex="-1" aria-hidden="true" class="ui-wheel-option${i===index?' is-current':''}" style="${wheelVisualStyle(i,index,labels,step)}" data-wheel-option="${i}" data-wheel-short-label="${esc(labels[i])}" data-wheel-value="${esc(o.value)}" data-wheel-label="${esc(o.label)}">${esc(o.shortLabel||o.label)}</button>`).join('')}</div></div>${name!==null?`<input type="hidden" name="${esc(name)}" value="${esc(active?.value??'')}">`:''}</div>`;
  },
  dropdown({id,name=null,inputId='',value,options,label='',compact=false,open=false}){
    const active=options.find(x=>String(x.value)===String(value))||options[0];
    const choices=options.map(o=>({choice:String(o.value),label:o.label,selected:String(o.value)===String(active?.value)}));
    return `<div class="ui-select ${compact?'ui-select-compact':''}" data-ui-select="${esc(id)}"><button type="button" class="ui-select-trigger" id="${esc(id)}" data-ui-toggle aria-haspopup="true" aria-expanded="${!!open}" aria-label="${esc(label||id)}"><span class="ui-select-label">${esc(active?.label||'')}</span>${chevron('down')}</button>${name!==null?`<input type="hidden" ${inputId?'id="'+esc(inputId)+'"':''} name="${esc(name)}" value="${esc(active?.value??'')}">`:''}${UI.actions({items:choices,label:label||id,compact,hidden:!open})}</div>`;
  },
  formField({id,name=id,label,control='input',value='',type='text',placeholder='',
    required=false,maxlength=null,options=[],extra='',hint=false,fieldClass='',hiddenInputId='',
    display='',action='',actionLabel='',actionRow=null,pickerLayout='',valueClass='',valueVariant='',valueState=''}) {
    const attr=`id="${esc(id)}" name="${esc(name)}"`;
    let input;
    if(control==='static') input=`<div class="ui-static-field-value ${valueVariant==='supporting'?'ui-value-supporting':''} ${esc(valueClass)}" ${extra}>${esc(value)}</div>`;
    else if(control==='select') input=UI.dropdown({id,name,inputId:hiddenInputId,value,options,label});
    else if(control==='search') input=UI.searchField({id,label,placeholder,value,extra});
    else if(control==='date') input=uiNativeDateInput(value,{id,name,label,required});
    else if(control==='picker') {
     const actionButton=UI.button({label:actionLabel||(display?'変更':'店舗を選択'),
      action,variant:'tertiary',className:'ui-text-action',id:id+'-action',
      data:Number.isInteger(actionRow)?{'data-scan-row':actionRow}:{}});
     input=`<div class="ui-picker-surface">
      <strong class="ui-picker-value${display?'':' is-empty'}${valueState==='unmatched'?' is-unmatched':''}">${esc(display||'未選択')}</strong>
      ${pickerLayout==='inline'?'<span class="ui-picker-action-slot">'+actionButton+'</span>':actionButton}
     </div><input type="hidden" ${attr} value="${esc(value)}">`;
    }
    else if(control==='textarea') input=`<textarea ${attr} ${placeholder?`placeholder="${esc(placeholder)}"`:''} ${extra}>${esc(value)}</textarea>`;
    else if(type==='text') input=UI.textInput({id,name,label,value,placeholder,maxlength,required,extra});
    else input=`<input ${attr} type="${esc(type)}" value="${esc(value)}" ${placeholder?`placeholder="${esc(placeholder)}"`:''} ${maxlength!==null?`maxlength="${Number(maxlength)}"`:''} ${required?'required':''} ${extra}>`;
    const message=hint?`<span class="ui-field-hint" data-field-hint="${esc(name)}" hidden></span>`:'';
    const heading=control==='static'
     ?`<span class="ui-static-field-label">${esc(label)}</span>`
     :`<label for="${esc(control==='picker'?id+'-action':id)}">${esc(label)}</label>`;
    return `<div class="formfield ${esc(fieldClass)}${control==='picker'&&pickerLayout==='inline'?' ui-picker-inline':''}">${heading}${input}${message}</div>`;
  },
  editorSheet({title,formId,fields,submitLabel,before='',after=''}){
   return UI.sheet({title,variant:'editor-sheet',body:before+'<form id="'+esc(formId)+'">'+fields+'<div class="formactions">'+UI.button({label:submitLabel,variant:'primary',type:'submit'})+'</div></form>'+after});
  },
  sheet({title,subtitle='',body,variant='',backdropClass=''}){return `<div class="sheet-back ${esc(backdropClass)}" data-sheet-backdrop="true"><section class="half-sheet ${esc(variant)}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sheet-grip"></div><header class="sheet-head${subtitle?' has-subtitle':''}"><h2>${esc(title)}${subtitle?`<span class="sheet-subtitle" title="${esc(subtitle)}">${esc(subtitle)}</span>`:''}</h2><button class="sheet-close" type="button" data-act="back" aria-label="閉じる">${miniIcon('close')}</button></header><div class="sheet-body">${body}</div></section></div>`},
  inlineNotice({message,action,label}){return `<div class="ui-inline-notice" role="status"><p>${esc(message)}</p><button type="button" class="tertiary" data-act="${esc(action)}">${esc(label)}</button></div>`},
  actions({items,label,compact=false,hidden=false}){return commonMenu(items,{label,compact,hidden})}

};
// Shared product form helper. A package size is never the receipt purchase count.
function packageConflictMessage(name,suggestion){
 const model=window.KurashiProductPackage;
 if(!model?.assess(name,suggestion).conflict)return '';
 const named=model.infer(name);
 return '内容量の候補が異なります（商品名：'+named.quantity+named.unit+'、AI：'+suggestion.packageQuantity+suggestion.packageUnit+'）。内容量を確認して入力してください。';
}
function guessedPackage(name,suggestion=null){
 return window.KurashiProductPackage?.candidate(name,suggestion)||null;
}
function productPackageFields({name,quantityId,unitId,quantity=null,unit=null,
   suggestion=null,editing=false}){
 const suggested=editing?null:guessedPackage(name,suggestion);
 const value=quantity??suggested?.quantity??'';
 const unitValue=unit||suggested?.unit||'g';
 const origin=suggested?'auto':editing||quantity!==null?'manual':'empty';
 const conflict=editing?'':packageConflictMessage(name,suggestion);
 return `<div class="product-package-details" data-package-mode="${origin}" data-suggestion-quantity="${esc(suggestion?.packageQuantity??'')}" data-suggestion-unit="${esc(suggestion?.packageUnit||'')}">
  ${UI.quantityUnitFields({quantityId,unitId,quantity:value,unit:unitValue,quantityLabel:'内容量（任意）',
    placeholder:'例：100',extra:'inputmode="decimal"'})}
  <p class="ui-field-hint package-conflict" role="status" ${conflict?'':'hidden'}>${esc(conflict)}</p>
 </div>`;
}
// Update a shared dropdown's presentation only. Callers own hidden values,
// change events, focus, closing, and any dependent calculations.
function updateDropdownSelection(wrapper,isSelected,{labelOption,fallback=''}={}){
 const label=wrapper?.querySelector('.ui-select-label');
 if(label&&labelOption)label.textContent=labelOption.querySelector('.ui-menu-label')?.textContent||fallback;
 wrapper?.querySelectorAll('[data-ui-choice]').forEach(button=>{
  const selected=isSelected(button);
  button.classList.toggle('selected',selected);
  button.setAttribute('aria-pressed',String(selected));
  const tick=button.querySelector('.ui-menu-selected');
  if(tick)tick.textContent=selected?'✓':'';
 });
}
// Shared horizontal wheel: the value is committed immediately, the track
// moves to the selected position without replacing the surrounding form.
// Continuous cylinder-like geometry shared by the two wheels.
function wheelLabelWidth(label,size){
 // Approximate the inherited system font: full-width Japanese and narrow
 // Latin glyphs. Allow a small gap between the two outer labels.
 return Array.from(String(label||'')).reduce((sum,c)=>sum+(/[\u0000-\u007f]/.test(c)?c==='m'?.9:c==='L'?.6:.6:1),0)*size;
}
function wheelVisual(optionIndex,position,labels=[],step=35){
 const d=optionIndex-position,a=Math.abs(d),sign=Math.sign(d);
 const size=Math.max(8,16-4*a);
 const outer=labels.length?Math.min(step,(wheelLabelWidth(labels[optionIndex],8)+wheelLabelWidth(labels[optionIndex-sign],12))/2+3):step*.36;
 const offset=sign*(Math.min(a,1)+Math.min(Math.max(a-1,0),1)*outer/step+Math.max(a-2,0)*.24);
 const opacity=a<=1?1-.35*a:a<=2?.65-.20*(a-1):Math.max(0,.45*(3-a));
 return {'--wheel-offset':offset.toFixed(4),'--wheel-font':size.toFixed(2)+'px',
  '--wheel-hit-width':Math.min(step,Math.max(12,wheelLabelWidth(labels[optionIndex],size)+6)).toFixed(2)+'px',
  '--wheel-opacity':opacity.toFixed(3),'--wheel-visible':a<2.5?'auto':'none'};
}
function wheelVisualStyle(optionIndex,position,labels,step){
 return Object.entries(wheelVisual(optionIndex,position,labels,step)).map(([key,value])=>key+':'+value).join(';');
}
function wheelStep(wheel){
 return Number(wheel.dataset.wheelStep)||wheel.querySelector('[data-wheel-option]')?.offsetWidth||35;
}
function applyWheelVisual(wheel,position,options=[...wheel.querySelectorAll('[data-wheel-option]')]){
 const labels=options.map(node=>node.dataset.wheelShortLabel||node.dataset.wheelLabel),step=wheelStep(wheel);
 options.forEach((node,i)=>{
  Object.entries(wheelVisual(i,position,labels,step)).forEach(([key,value])=>node.style.setProperty(key,value));
 });
}
function setWheelIndex(wheel,index,{manual=false}={}){
 if(!wheel)return false;
 const options=[...wheel.querySelectorAll('[data-wheel-option]')];
 if(!options.length||!Number.isFinite(index))return false;
 index=Math.max(0,Math.min(options.length-1,Math.round(index)));
 const previous=Number(wheel.dataset.wheelIndex),option=options[index];
 const value=option.dataset.wheelValue;
 wheel.dataset.wheelIndex=String(index);
 applyWheelVisual(wheel,index,options);
 wheel.setAttribute('aria-valuenow',String(index));
 wheel.setAttribute('aria-valuetext',option.dataset.wheelLabel);
 options.forEach((node,i)=>node.classList.toggle('is-current',i===index));
 const hidden=wheel.querySelector('input[type="hidden"]');
 if(hidden)hidden.value=value;
 if(manual){
  const details=wheel.closest('.product-package-details');
  if(details){
   details.dataset.packageMode='manual';
  }
  if(hidden&&index!==previous)hidden.dispatchEvent(new Event('change',{bubbles:true}));
  if(wheel.dataset.wheel==='price-period'&&period!==value){period=value;savePricePeriod(selected,value);updateComparisonPrices();}
  if(wheel.dataset.wheel==='compare-unit'&&compareUnit!==value){compareUnit=value;updateComparisonPrices();}
 }
 return true;
}
function wheelDragIndex(index,dx,step,count){
 if(!Number.isFinite(step)||step<=0||Math.abs(dx)<10)return index;
 const delta=Math.max(1,Math.round(Math.abs(dx)/step))*Math.sign(-dx);
 return Math.max(0,Math.min(count-1,index+delta));
}
let wheelGesture=null,wheelClickGuard=null,wheelScroll=null;
function startWheelGesture(wheel,id,x,y,kind){
 if(!wheel)return;
 wheelClickGuard=null;
 const step=wheelStep(wheel);
 if(!step)return;
 wheelGesture={wheel,id,x,y,kind,index:Number(wheel.dataset.wheelIndex),step,count:wheel.querySelectorAll('[data-wheel-option]').length,axis:null};
}
function moveWheelGesture(id,x,y,kind,event){
 const g=wheelGesture;if(!g||g.id!==id||g.kind!==kind)return;
 const dx=x-g.x,dy=y-g.y;
 if(!g.axis&&Math.hypot(dx,dy)>=7){
  g.axis=Math.abs(dx)>Math.abs(dy)*1.2?'horizontal':'vertical';
  if(g.axis==='horizontal'){
   g.wheel.classList.add('is-dragging');
   if(kind==='pointer')try{g.wheel.setPointerCapture(id)}catch{}
  }
 }
 if(g.axis!=='horizontal')return;
 if(event.cancelable)event.preventDefault();
 const offset=Math.max(-(g.count-1-g.index)*g.step,Math.min(g.index*g.step,dx));
 applyWheelVisual(g.wheel,g.index-offset/g.step);
}
function finishWheelGesture(id,x,kind,cancelled=false){
 const g=wheelGesture;if(!g||g.id!==id||g.kind!==kind)return;
 wheelGesture=null;
 if(g.axis!=='horizontal')return;
 g.wheel.classList.remove('is-dragging');
 const next=cancelled?g.index:wheelDragIndex(g.index,x-g.x,g.step,g.count);
 setWheelIndex(g.wheel,next,{manual:!cancelled&&next!==g.index});
 wheelClickGuard=g.wheel;
 if(kind==='pointer'&&g.wheel.hasPointerCapture?.(id))g.wheel.releasePointerCapture(id);
}
// iOS Safari can cancel touch PointerEvents when the scroll gesture begins.
// Use TouchEvents directly for fingers, and PointerEvents for mouse/pen.
app.addEventListener('pointerdown',e=>{
 if(e.pointerType==='touch'||e.button!==0||e.isPrimary===false)return;
 startWheelGesture(e.target.closest?.('[data-wheel]'),e.pointerId,e.clientX,e.clientY,'pointer');
});
app.addEventListener('pointermove',e=>moveWheelGesture(e.pointerId,e.clientX,e.clientY,'pointer',e));
app.addEventListener('pointerup',e=>finishWheelGesture(e.pointerId,e.clientX,'pointer'));
app.addEventListener('pointercancel',e=>finishWheelGesture(e.pointerId,e.clientX,'pointer',true));
app.addEventListener('lostpointercapture',e=>finishWheelGesture(e.pointerId,e.clientX,'pointer',true));
app.addEventListener('touchstart',e=>{
 if(e.touches.length!==1)return;
 const t=e.touches[0];
 startWheelGesture(e.target.closest?.('[data-wheel]'),t.identifier,t.clientX,t.clientY,'touch');
},{passive:true});
app.addEventListener('touchmove',e=>{
 const g=wheelGesture;if(!g||g.kind!=='touch')return;
 const t=[...e.changedTouches].find(t=>t.identifier===g.id);
 if(t)moveWheelGesture(t.identifier,t.clientX,t.clientY,'touch',e);
},{passive:false});
app.addEventListener('touchend',e=>{
 const g=wheelGesture;if(!g||g.kind!=='touch')return;
 const t=[...e.changedTouches].find(t=>t.identifier===g.id);
 if(t)finishWheelGesture(t.identifier,t.clientX,'touch');
},{passive:true});
app.addEventListener('touchcancel',e=>{
 const g=wheelGesture;if(g?.kind==='touch')finishWheelGesture(g.id,g.x,'touch',true);
},{passive:true});
// Trackpad horizontal scrolling (or Shift+wheel) also moves the selector.
app.addEventListener('wheel',e=>{
 const wheel=e.target.closest?.('[data-wheel]');if(!wheel)return;
 const dx=e.shiftKey&&!e.deltaX?e.deltaY:e.deltaX;
 if(!dx||(!e.shiftKey&&Math.abs(dx)<=Math.abs(e.deltaY)))return;
 if(e.cancelable)e.preventDefault();
 const now=e.timeStamp,step=wheelStep(wheel);
 if(!step)return;
 const scale=e.deltaMode===1?16:e.deltaMode===2?step:1;
 if(!wheelScroll||wheelScroll.wheel!==wheel||now-wheelScroll.time>200)wheelScroll={wheel,time:now,dx:0};
 wheelScroll.time=now;wheelScroll.dx+=dx*scale;
 const delta=Math.trunc(wheelScroll.dx/step);
 if(delta){
  wheelScroll.dx-=delta*step;
  setWheelIndex(wheel,Number(wheel.dataset.wheelIndex)+delta,{manual:true});
 }
},{passive:false});
app.addEventListener('click',e=>{
 const wheel=e.target.closest?.('[data-wheel]');if(!wheel)return;
 e.stopImmediatePropagation();
 if(wheelClickGuard===wheel){wheelClickGuard=null;return;}
 const option=e.target.closest('[data-wheel-option]');
 if(option)setWheelIndex(wheel,Number(option.dataset.wheelOption),{manual:true});
},{capture:true});
app.addEventListener('keydown',e=>{
 const wheel=e.target.closest?.('[data-wheel]');if(!wheel)return;
 const index=Number(wheel.dataset.wheelIndex),last=wheel.querySelectorAll('[data-wheel-option]').length-1;
 const next={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:last}[e.key];
 if(next===undefined)return;
 e.preventDefault();setWheelIndex(wheel,next,{manual:true});
});
function refreshAutoPackage(nameInput){
 const form=nameInput.closest('form');
 const wrapper=form?.querySelector('.product-package-details');
 if(!wrapper)return;
 const suggestion={packageQuantity:Number(wrapper.dataset.suggestionQuantity),packageUnit:wrapper.dataset.suggestionUnit};
 const conflict=packageConflictMessage(nameInput.value,suggestion);
 const notice=wrapper.querySelector('.package-conflict');
 if(notice){notice.textContent=conflict;notice.hidden=!conflict;}
 if(wrapper.dataset.packageMode==='manual')return;
 const guess=guessedPackage(nameInput.value,suggestion);
 const qty=wrapper.querySelector('.ui-quantity-unit input[name="quantity"]');
 const unit=wrapper.querySelector('.ui-quantity-unit input[name="unit"]');
 if(!qty||!unit)return;
 qty.value=guess?.quantity??'';
 syncClearButton(qty);
 if(guess){
  const wheel=unit.closest('.ui-wheel');
  const index=[...(wheel?.querySelectorAll('[data-wheel-option]')||[])].findIndex(x=>x.dataset.wheelValue===guess.unit);
  if(index>=0)setWheelIndex(wheel,index);
 }
 wrapper.dataset.packageMode=guess?'auto':'empty';
}
function unresolvedPackageConflict(form,name){
 const wrapper=form.querySelector('.product-package-details');
 if(!wrapper||wrapper.dataset.packageMode==='manual')return false;
 return !!packageConflictMessage(name,{packageQuantity:Number(wrapper.dataset.suggestionQuantity),packageUnit:wrapper.dataset.suggestionUnit});
}
function productPackageValues(data){
 const raw=String(data.get('quantity')??'').trim(),unit=String(data.get('unit')||'');
 if(!raw)return {quantity:null,unit:null};
 const quantity=Number(raw.replace(',','.'));
 if(!window.KurashiProductPackage?.valid(quantity,unit))return null;
 return {quantity,unit};
}
const svg=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[k]}</svg>`;
const syncDisplayKey='kurashi-show-sync-status-v1';
function showSyncStatus(){try{return localStorage.getItem(syncDisplayKey)!=='false';}catch{return true;}}
function needsSyncAttention(s){return !!(s?.blocked||(s?.needsAttention??s?.error));}
function syncStateKind(s){
 if(needsSyncAttention(s))return 'error';
 if(!s?.loaded||s.cached||s.busy||s.syncing||s.queued||s.error)return 'pending';
 return 'done';
}
function headerSyncState(s){
 const kind=syncStateKind(s);
 return kind==='error'?{kind,label:'同期状態を確認',icon:'alert'}:
  kind==='pending'?{kind,label:'同期中・同期待ち',icon:'refresh'}:
  {kind,label:'同期済み',icon:'check'};
}
function headerSyncMarkup(s){
 const x=headerSyncState(s);
 return '<span class="header-sync is-'+x.kind+'" role="img" aria-label="'+x.label+'" title="'+x.label+'">'+miniIcon(x.icon)+'</span>';
}
function syncWarningBadge(s){
 return '<span class="tab-sync-warning" aria-hidden="true" '+(!showSyncStatus()&&needsSyncAttention(s)?'':'hidden')+'></span>';
}
function updateHeaderSync(s){
 const show=showSyncStatus(),x=headerSyncState(s);
 document.querySelectorAll('.head-title-line').forEach(el=>{
  const current=el.querySelector('.header-sync');
  if(!show){current?.remove();return;}
  if(!current)el.insertAdjacentHTML('beforeend',headerSyncMarkup(s));
  else if(current.getAttribute('aria-label')!==x.label)current.outerHTML=headerSyncMarkup(s);
 });
 document.querySelectorAll('[data-tab="settings"]').forEach(el=>{
  const warning=!show&&needsSyncAttention(s);
  const badge=el.querySelector('.tab-sync-warning');
  if(badge)badge.hidden=!warning;
  el.setAttribute('aria-label',warning?'設定：同期状態を確認':'設定');
 });
}
function syncDisplayToggle(){
 return '<label class="settings-sync-toggle"><span>同期状態を常に表示</span><input type="checkbox" role="switch" id="show-sync-status" '+(showSyncStatus()?'checked':'')+'><span class="settings-sync-switch" aria-hidden="true"></span></label>';
}
function head(title,sub='',back=false,right='',left=''){return `<header class="top"><div class="headrow"><div class="head-left">${back?`${UI.iconButton({label:'戻る',action:'back',iconHtml:chevron('left')})}`:left}</div><div class="head-title">${sub?`<p class="eyebrow">${esc(sub)}</p>`:''}<div class="head-title-line"><h1><button type="button" class="head-scroll-top" data-act="scrollTop" aria-label="${esc(title)}：最上部へ移動">${esc(title)}</button></h1>${liveMode&&showSyncStatus()?headerSyncMarkup(window.KurashiLive.state()):''}</div></div><div class="head-right">${right}</div></div></header>`}
function nav(){return `<nav class="bottom" aria-label="メインメニュー"><div class="tabs">${[['items','日用品'],['receipt','明細'],['settings','設定']].map(([k,v])=>`<button class="tab ${tab===k?'active':''}" data-tab="${k}" ${k==='settings'&&liveMode?'aria-label="'+(!showSyncStatus()&&needsSyncAttention(window.KurashiLive.state())?'設定：同期状態を確認':'設定')+'"':''} ${tab===k?'aria-current="page"':''}><span class="tab-icon-wrap">${svg(k)}${k==='settings'&&liveMode?syncWarningBadge(window.KurashiLive.state()):''}</span><span>${v}</span></button>`).join('')}</div></nav>`}
function itemLabel(i){return i?.name||'';}
const HOUSEHOLD_OWNERS={shared:{name:'共通',mark:'共'},kazumasa:{name:'かずまさ',mark:'か'},miyuu:{name:'みゆう',mark:'み'}};
function ownerEnabled(){return !liveMode||window.KurashiLive?.state()?.ownerEnabled===true;}
function itemOwner(i){return Object.hasOwn(HOUSEHOLD_OWNERS,i?.owner)?i.owner:'shared';}
function itemQualifiedLabel(i){return i?itemLabel(i)+(i.owner?'（'+HOUSEHOLD_OWNERS[itemOwner(i)].name+'）':''):'';}
function ownerField(owner='shared',legend='所有者'){
 if(!ownerEnabled())return '';
 return '<fieldset class="owner-field"><legend>'+esc(legend)+'</legend><div class="owner-choices">'+Object.entries(HOUSEHOLD_OWNERS).map(([value,o])=>
  '<label><input type="radio" name="owner" value="'+value+'" '+(owner===value?'checked':'')+'><span>'+esc(o.name)+'</span></label>').join('')+'</div></fieldset>';
}
function ownerFromForm(id){return document.getElementById(id)?.querySelector('[name="owner"]:checked')?.value||'shared';}
function ownerPayload(owner){return ownerEnabled()?{owner}:{};}
function itemCardHtml(i){
 const label=itemLabel(i),qualified=itemQualifiedLabel(i),owner=itemOwner(i);
 return `<div class="item swipe-item item-top-row ${openSwipeId===i.id?'swipe-open':''}" data-item-id="${esc(i.id)}" data-list-top="true">
   <div class="swipe-actions">
    <button type="button" class="swipe-edit" data-list-edit="${esc(i.id)}" tabindex="${openSwipeId===i.id?0:-1}" aria-label="${esc(qualified)}を編集">${miniIcon('pencil')}<span>編集</span></button>
    <button type="button" class="swipe-delete" data-list-hide="${esc(i.id)}" tabindex="${openSwipeId===i.id?0:-1}" aria-label="${esc(qualified)}を削除">${miniIcon('trash')}<span>削除</span></button>
   </div>
   <div class="swipe-front">
    <button type="button" class="itemname" data-open="${esc(i.id)}" ${ownerEnabled()?'data-owner="'+owner+'"':''} aria-label="${esc(qualified)}の価格情報を開く">
     ${ownerEnabled()?'<span class="item-owner-marker" aria-hidden="true">'+HOUSEHOLD_OWNERS[owner].mark+'</span>':''}
     <span class="item-title">${esc(label)}</span>
     <span class="list-prices">${listPriceHtml(i)}</span>
    </button>
    <div class="item-stock-area">${UI.stock(i)}</div>
    <span class="swipe-peek" aria-hidden="true"></span>
   </div>
 </div>`;
}
function receiptStockCandidates(lines,householdItems,products){
 const productIds=new Set(lines.map(line=>line.linked_product_id).filter(Boolean));
 const itemIds=new Set(products.filter(p=>productIds.has(p.id)&&p.householdItemId).map(p=>p.householdItemId));
 return householdItems.filter(i=>!i.hidden&&!i.inStock&&itemIds.has(i.id)).map(i=>i.id);
}
function recordHouseholdIds(lines){return new Set(lines.map(line=>catalogue.products.find(p=>p.id===line.linked_product_id)?.householdItemId).filter(Boolean));}
function pendingStockTargets(ids){
 return [...new Set(ids.map(id=>window.KurashiLive.resolveHouseholdItemId(id)))].filter(id=>items.some(i=>i.id===id&&!i.hidden&&!i.inStock));
}
function promptStockIds(ids){
 const targets=pendingStockTargets(ids);
 if(targets.length)enqueueActionSnackbar({kind:'stock',ids:targets});
 return !!targets.length;
}
function promptStockForSavedLine(line,groupId){
 const recordId=window.KurashiLive.resolveRecordId(line.record_id);
 if(groupId&&allPreviewRecords().some(r=>window.KurashiLive.resolveRecordId(r.record_id)===recordId&&r.record_type==='receipt'&&!r.deleted_at))promptStockIds([groupId]);
}
// One continuous similarity rate: higher is stronger. Approximate search,
// exact duplicate prevention and automatic linking are independent.
const SEARCH_THRESHOLD=.85;
const SEARCH_LIMITS=Object.freeze({
 householdList:SEARCH_THRESHOLD,householdPicker:SEARCH_THRESHOLD,householdProduct:SEARCH_THRESHOLD,recordProduct:SEARCH_THRESHOLD,
 priceTagProduct:SEARCH_THRESHOLD,masterRegistration:SEARCH_THRESHOLD,masterProduct:SEARCH_THRESHOLD,storeMaster:SEARCH_THRESHOLD,
 storePicker:SEARCH_THRESHOLD,aliasManage:SEARCH_THRESHOLD,aliasProduct:SEARCH_THRESHOLD
});
const searchCostCache=new Map();
function searchCharacterCost(a,b){
 if(a===b)return 0;
 const key=a+'\0'+b;
 if(searchCostCache.has(key))return searchCostCache.get(key);
 const voice=c=>c.normalize('NFD').replace(/[\u3099\u309a]/g,'').normalize('NFC');
 const av=voice(a),bv=voice(b),shape=c=>scanLookalikeKana[c]||c;
 const cost=(av===bv||(scanSmallKana[av]||av)===(scanSmallKana[bv]||bv)) ? .2 :
  (shape(av)===shape(bv)||a==='0'&&b==='o'||a==='o'&&b==='0') ? .3 : 1;
 if(searchCostCache.size>=4096)searchCostCache.clear();
 searchCostCache.set(key,cost);return cost;
}
function literalSearchGraph(value){
 const chars=[...value],edges=chars.map((c,i)=>[[i+1,c]]);edges.push([]);
 return {edges,end:chars.length};
}
function searchGraphs(a,b){
 const dict=typeof window!=='undefined'?window.KurashiJapaneseReading:null;
 return [a,b].map(v=>dict?.graph&&/\p{Script=Han}/u.test(v)?dict.graph(v):literalSearchGraph(v));
}
// Fractional optimization over reading paths, with the denominator belonging
// to either side. A topological edit-distance DP avoids Cartesian expansion.
function graphSearchRate(a,b,initial=0){
 let best=1-initial;
 const w=b.edges.length,count=a.edges.length*w;
 for(const side of [0,1]){
  let ratio=best;
  for(let round=0;round<12;round++){
   const costs=new Float64Array(count);costs.fill(Infinity);costs[0]=0;
   const lengths=new Uint32Array(count);
   const put=(at,c,n)=>{
    if(c<costs[at]-1e-9||Math.abs(c-costs[at])<1e-9&&n>lengths[at]){
     costs[at]=c;lengths[at]=n;
    }
   };
   for(let i=0;i<a.edges.length;i++)for(let j=0;j<b.edges.length;j++){
    const at=i*w+j,c=costs[at],n=lengths[at];if(!Number.isFinite(c))continue;
    for(const [x,ac] of a.edges[i]){
     put(x*w+j,c+1-(side===0?ratio:0),n+(side===0?1:0));
     for(const [y,bc] of b.edges[j])put(x*w+y,c+searchCharacterCost(ac,bc)-ratio,n+1);
    }
    for(const [y] of b.edges[j])put(i*w+y,c+1-(side===1?ratio:0),n+(side===1?1:0));
   }
   const at=a.end*w+b.end,n=lengths[at],distance=costs[at]+ratio*n;
   const next=Math.max(0,distance/(n+3));
   if(next>=ratio-1e-9)break;
   best=Math.min(best,next);ratio=next;
   if(best<=1e-9)return 1;
  }
 }
 return Math.max(0,Math.min(1,1-best));
}
function graphContains(target,query,partial=true){
 const w=query.edges.length,hit=new Uint8Array(target.edges.length*w);
 for(let i=0;i<(partial?target.edges.length:1);i++)hit[i*w]=1;
 for(let i=0;i<target.edges.length;i++)for(let j=0;j<w;j++){
  if(!hit[i*w+j])continue;
  if(j===query.end&&(partial||i===target.end))return true;
  for(const [x,a] of target.edges[i])for(const [y,b] of query.edges[j])
   if(a===b)hit[x*w+y]=1;
 }
 return false;
}
function searchSimilarity(a,b){
 const x=[...scanVariantKey(a)],y=[...scanVariantKey(b)];
 if(!x.length||!y.length)return 0;
 if(x.join('')===y.join(''))return 1;
 if(Math.min(x.length,y.length)<2)return 0;
 let prev=Array.from({length:y.length+1},(_,i)=>i);
 for(let i=1;i<=x.length;i++){
  const row=[i];for(let j=1;j<=y.length;j++)row[j]=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+searchCharacterCost(x[i-1],y[j-1]));
  prev=row;
 }
 return Math.max(0,1-prev[y.length]/(Math.max(x.length,y.length)+3));
}
function nameSearchMatch(name,query,{partial=false}={}){
 const a=scanVariantKey(name),b=scanVariantKey(query);
 if(!a||!b)return {rate:0,partial:false};
 let rate=searchSimilarity(a,b),contains=partial&&a.includes(b);
 if(rate===1)return {rate,partial:contains};
 if(/[\p{Script=Han}]/u.test(a+b)){
  const [x,y]=searchGraphs(a,b);
  if(Math.min([...a].length,[...b].length)>=2)rate=graphSearchRate(x,y,rate);
  else if(graphContains(x,y,false))rate=1;
  if(partial&&!contains)contains=graphContains(x,y);
 }
 return {rate,partial:contains};
}
function searchName(name,q,minRate=SEARCH_THRESHOLD){
 if(!norm(q))return true;
 const match=nameSearchMatch(name??'',q,{partial:true});
 return match.rate+1e-9>=minRate||match.partial;
}
function householdMatches(item,q,productHits=null,minRate=SEARCH_LIMITS.householdList){
 return searchName(itemLabel(item),q,minRate)||(productHits||new Set(registrationCandidates(q,Infinity,minRate).map(p=>p.householdItemId))).has(item.id);
}
function listResults(){
 const q=norm(query),productHits=new Set(q?registrationCandidates(q,Infinity,SEARCH_LIMITS.householdList).map(p=>p.householdItemId):[]);
 const matches=i=>householdMatches(i,q,productHits,SEARCH_LIMITS.householdList)&&(!onlyOut||!i.inStock);
 const all=visible().filter(matches).sort((a,b)=>a.order-b.order||String(a.id).localeCompare(String(b.id)));
 return all.length?`<section class="household-list">${all.map(itemCardHtml).join('')}</section>`:'<div class="empty">一致する日用品はありません</div>';
}
function inventorySyncNotice(s){
 if(!s)return '';
 if(needsSyncAttention(s))return '同期状態をご確認ください。';
 if(!s.loaded)return s.busy?'家庭の日用品を読み込み中…':s.error?'データを読み込めません。設定をご確認ください。':'';
 return '';
}
function listView(){
 const s=liveMode?window.KurashiLive.state():null;
 const notice=inventorySyncNotice(s);
 const add=UI.iconButton({label:'日用品を追加',action:'add',iconHtml:miniIcon('plus'),title:'日用品を追加'});
 const isEmpty=!visible().length&&(!liveMode||s?.loaded);
 const emptyView=isEmpty?`<section class="household-empty">
  <h2>買い忘れたくない日用品を登録しましょう</h2>
  <p>在庫のあり・なしを確認でき、普段買う商品を登録すると購入価格も比較できます。</p>
  ${UI.button({label:'日用品を追加する',variant:'primary',action:'add'})}
 </section>`:'';
 return `${head('日用品','',false,add)}<main>
 ${isEmpty?emptyView:`
  ${UI.searchField({id:'search',label:'日用品を検索',placeholder:'日用品・商品名を検索',value:query,extra:'autocomplete="off"'})}
  <div class="filterrow"><label class="switchlabel"><input type="checkbox" id="onlyOut" ${onlyOut?'checked':''}>在庫なしのみ表示</label></div>
  <div id="item-results">${listResults()}</div>`}
 ${liveMode?'<p id="list-sync-status" class="hint" role="status" '+(notice?'':'hidden')+'>'+esc(notice)+'</p>':''}</main>${nav()}`;
}

const STANDARD_BASES=[['g',100,'100g'],['mL',100,'100mL'],['個',1,'1個'],['枚',1,'1枚'],['本',1,'1本']];
function standardizedMinima(products,periodValue,bases=STANDARD_BASES){
 const winners=[];
 for(const [unit,qty,label] of bases){
  let winning=null;
  for(const product of products){
   const raw=product.packageQuantity;
   const size=raw==null||raw===''?null:Number(raw);
   const normalized=size===null?null:convertQuantity(size,product.packageUnit,unit);
   if(!normalized)continue;
   for(const record of chainMinima(product.id,periodValue)){
    const price=convertedUnitPrice(record.price,qty,normalized);
    if(!winning||price<winning.price||(price===winning.price&&record.date>winning.date))
     winning={label,price,...(Number.isFinite(record.beforePrice)?{beforePrice:convertedUnitPrice(record.beforePrice,qty,normalized)}:{}),productName:product.name,chainId:record.chainId,
      productId:product.id,date:record.date};
   }
  }
  if(winning)winners.push(winning);
 }
 return winners;
}
function standardBasis(product){
 return STANDARD_BASES.find(([unit])=>convertQuantity(product.packageQuantity,product.packageUnit,unit)>0)||null;
}
// All registered products must have a known, compatible capacity, even if
// an individual product has no purchase history in the selected period.
function commonComparisonBasis(products){
 const basis=products.length?standardBasis(products[0]):null;
 return basis&&products.every(p=>convertQuantity(p.packageQuantity,p.packageUnit,basis[0])>0)?basis:null;
}
function activeComparison(){
 const basis=commonComparisonBasis(registeredProducts(selected));
 return !!basis&&shopExpanded&&Number.isFinite(compareQuantity)&&compareQuantity>0&&
  UNIT_OPTIONS.includes(compareUnit)&&convertQuantity(1,compareUnit,basis[0])>0;
}
function comparisonToggle(label,className=''){
 return UI.button({label,action:'shopToggle',variant:'tertiary',compact:true,
  className:'shop-compare-toggle'+(className?' '+className:''),arrow:shopExpanded?'up':'down',
  expanded:shopExpanded,controls:'shop-compare-fields'});
}
function normalizedPriceSummary(products,periodValue){
 if(products.length<2)return '';
 let best=null;
 for(const p of products)for(const r of chainMinima(p.id,periodValue)){
  if(!best||r.price<best.price||(r.price===best.price&&r.date>best.date))
   best={...r,productName:p.name};
 }
 const basis=commonComparisonBasis(products),active=activeComparison();
 const comparison=active?[compareUnit,compareQuantity,compareQuantity+compareUnit]:basis;
 const normalized=comparison?standardizedMinima(products,periodValue,[comparison])[0]:null;
 const row=(label,w,action=false)=>'<div class="normalized-price-row">'+
  (action?comparisonToggle(label):'<span>'+esc(label)+'</span>')+
  '<strong>'+esc(w?yen(w.price):'—')+(w&&Number.isFinite(w.beforePrice)&&w.beforePrice!==w.price?'<small class="price-before-discount">割引前 '+esc(yen(w.beforePrice))+'</small>':'')+'</strong>'+(w?'<small>'+esc(w.productName+' ／ '+chainLabel(w.chainId))+'</small>':'<small>価格記録なし</small>')+'</div>';
 return row('商品価格',best)+(basis?row(comparison[2]+'あたり',normalized,true):'');
}
function comparisonPriceDisplay(p,r){
 const active=activeComparison(),capacity=convertQuantity(p.packageQuantity,p.packageUnit,compareUnit);
 const basis=standardBasis(p);
 const actual=yen(r.price);
 const discounted=Number.isFinite(r.beforePrice)&&r.beforePrice!==r.price;
 const before=price=>discounted?'<small class="price-before-discount">割引前 '+esc(yen(price))+'</small>':'';
 if(active&&capacity)return '<span class="chain-price-pair"><strong class="chain-price-value">'+esc(yen(convertedUnitPrice(r.price,compareQuantity,capacity)))+'</strong>'+before(discounted?convertedUnitPrice(r.beforePrice,compareQuantity,capacity):0)+'<small>購入価格 '+esc(actual)+(discounted?'（割引前 '+esc(yen(r.beforePrice))+'）':'')+'</small></span>';
 const secondary=active?(basis?'単位が異なるため比較不可':'内容量未設定'):'';
 return '<span class="chain-price-pair"><strong class="chain-price-value">'+esc(actual)+'</strong>'+before(r.beforePrice)+(secondary?'<small>購入価格（'+esc(secondary)+'）</small>':'')+'</span>';
}
function priceCompareView(){
 const i=current();if(!i){page='list';return listView()}
 
 const products=registeredProducts(selected);
 const active=activeComparison(),unitLabel=active?`${compareQuantity}${compareUnit}あたり`:'';
 const basis=commonComparisonBasis(products);
 const units=basis?UNIT_OPTIONS.filter(u=>convertQuantity(1,u,basis[0])>0):[];
 const unitControls=basis?`<div id="shop-compare-fields" ${shopExpanded?'':'hidden'}>${UI.quantityUnitFields({quantityId:"compare-quantity",unitId:"compare-unit",quantity:compareQuantity??"",unit:units.includes(compareUnit)?compareUnit:basis[0],units,placeholder:"例：1100",extra:'inputmode="decimal"'})}</div>`:'';
 const single=products.length===1;
 const productRows=products.map(p=>{
  const sub='<small class="comparison-capacity">'+(p.packageQuantity&&p.packageUnit?
   (single&&basis?comparisonToggle(p.packageQuantity+p.packageUnit,'single-product-compare'):esc(p.packageQuantity+p.packageUnit)):
   '内容量未設定')+'</small>';
  const chains=chainMinima(p.id,period);
  const priceRows=chains.map(r=>{
   const display=comparisonPriceDisplay(p,r);
   return `<div class="chain-price-row"><span class="chain-name">${esc(chainLabel(r.chainId))}</span>${display}<time class="chain-price-date" datetime="${esc(r.date)}">${esc(r.date.slice(2).replace(/-/g,'/'))}</time></div>`;
  }).join('')||'<div class="chain-price-empty">価格記録なし</div>';
  return `<article class="comparison-product product-sort-row" data-product-id="${esc(p.id)}"><div class="comparison-product-header swipe-item ${openSwipeId===p.id?'swipe-open':''}" data-product-id="${esc(p.id)}">
<div class="swipe-actions">
<button type="button" class="swipe-edit" data-pedit="${esc(p.id)}" tabindex="${openSwipeId===p.id?0:-1}" aria-label="${esc(p.name||'商品')}を編集">${miniIcon('pencil')}<span>編集</span></button>
<button type="button" class="swipe-unlink" data-premove="${esc(p.id)}" tabindex="${openSwipeId===p.id?0:-1}" aria-label="${esc(p.name||'商品')}の登録解除">${miniIcon('unlink')}<span>解除</span></button>
</div><div class="swipe-front comparison-product-front"><div class="comparison-product-title"><div class="comparison-name"><strong>${esc(p.name||'商品名未設定')}</strong>${sub}</div></div><span class="swipe-peek" aria-hidden="true"></span></div></div>${single?unitControls:''}<div class="chain-price-list">${priceRows}</div></article>`;
 }).join('');
 const registrationNote=products.length?'':'<p class="comparison-registration-note">普段の買い物で購入する商品を登録しましょう。</p>';
 const emptyProducts=products.length===0?'<p class="comparison-empty-note">登録すると、価格比較や在庫管理に活用できます。</p>':'';
 const registerAction=UI.button({label:'商品を登録',variant:'tertiary',action:'productPick',icon:'plus',className:'manage-add product-register-action'});
 return `${head(itemQualifiedLabel(i),'',true)}<main class="detail-main comparison-main">${products.length?`${UI.sectionHeading({title:"登録商品",subtitle:active?unitLabel+"の換算価格":"税込・店舗別最安値",className:"detail-section-heading price-heading",trailing:UI.wheel({id:"price-period",value:period,label:"集計期間",variant:"period",options:[{value:"3m",label:"直近3ヶ月",shortLabel:"3ヶ月"},{value:"1y",label:"直近1年",shortLabel:"1年"},{value:"3y",label:"直近3年",shortLabel:"3年"}]})})}${single?'':`<section class="normalized-price-summary" aria-label="最安値"><h3>最安値</h3><div class="normalized-price-slot">${normalizedPriceSummary(products,period)}</div>${unitControls}</section>`}<div class="comparison-list">${productRows}</div>
 `:emptyProducts}${registrationNote}${registerAction}</main>`;
}
function formView(){
 const editing=page==='edit',i=editing?current():null;
 const title=editing?'日用品を編集':'日用品を追加';
 const fields=UI.formField({id:'name',label:'日用品名',value:itemLabel(i),maxlength:80,required:true,placeholder:'例：野菜用の袋'});
 return UI.editorSheet({title,formId:'itemForm',fields:fields+ownerField(itemOwner(i))+'<div id="item-duplicate-notice"></div>',submitLabel:editing?'変更を保存':'登録する'});
}
// Shared registered-product row: name opens editing; long press changes display order.
function managementRow({name,sub,action,aria,details='',editId=null,productId=null}) {
 const content=`<strong>${esc(name)}</strong><span class="hint">${esc(sub)}</span>${details?`<span class="hint">${esc(details)}</span>`:''}`;
 const main=editId
   ?`<button class="catalogue-row-content catalogue-edit" type="button" data-pedit="${esc(editId)}" aria-label="${esc(name)}の商品情報を編集">${content}</button>`
   :`<div class="catalogue-row-content">${content}</div>`;
 return `<div class="panel catalogue-row ${productId?'product-sort-row':''}" ${productId?`data-product-id="${esc(productId)}"`:''}><div class="catalogue-row-body">${main}</div><button class="fav-delete catalogue-remove" type="button" ${action} aria-label="${esc(aria)}">×</button></div>`;
}
function productsView(){
 const i=current();if(!i)return listView();
 const rows=registeredProducts(selected).map(p=>managementRow({name:p.name,sub:p.packageQuantity&&p.packageUnit?`${p.packageQuantity} ${p.packageUnit}`:'内容量未設定',action:`data-premove="${esc(p.id)}"`,aria:`${productTitle(p)}の登録を解除`,editId:p.id,productId:p.id}));
 return `${head('登録商品の管理',i.name,true)}<main class="manage-main"><p class="hint">長押しで登録商品の表示順を変更できます。先頭の商品が日用品一覧に表示されます。</p><div class="catalogue-rows">${rows.join('')||'<div class="panel empty">登録商品はありません</div>'}</div>${UI.button({label:'＋ 商品を登録',variant:'primary',action:'productPick',className:'manage-add'})}</main>`;
}


// Shared ranking; never use approximate readings to automatically link.
function rankedProductCandidates(raw,{minRate=SEARCH_THRESHOLD,automatic=false,partial=!automatic,chainId=''}={}){
 const q=norm(raw),key=scanVariantKey(q);
 if(!q||!key||automatic&&(!/[\p{Letter}]/u.test(key)||/^\d+(?:ml|kg|mg|g|l|個|本|枚|袋|箱|錠|包)$/u.test(key)))return [];
 const evidence=scanNameEvidence(),matches=new Map(),scores=new Map();
 const products=new Map(catalogue.products.map(p=>[p.id,p]));
 const compare=(a,b)=>b.rate-a.rate||b.local-a.local;
 const put=(id,name,local=false)=>{
  if(!products.has(id))return;
  const normalized=norm(name);if(!normalized)return;
  if(!matches.has(normalized))matches.set(normalized,nameSearchMatch(normalized,q,{partial}));
  const result=matches.get(normalized);
  if(result.rate+1e-9<minRate&&!result.partial)return;
  const next={rate:result.rate,local:Number(local)};
  if(!scores.has(id)||compare(next,scores.get(id))<0)scores.set(id,next);
 };
 for(const [name,entries] of evidence.exact)for(const e of entries)put(e.productId,name,!!chainId&&e.chainId===chainId);
 for(const p of catalogue.products){
  for(const name of [p.name,...(p.aliases||[]),...(!automatic&&p.packageQuantity?[p.packageQuantity+p.packageUnit]:[])])put(p.id,name);
 }
 return catalogue.products.filter(p=>scores.has(p.id)).sort((a,b)=>compare(scores.get(a.id),scores.get(b.id))||a.name.localeCompare(b.name,'ja')||String(a.id).localeCompare(String(b.id)));
}
function registrationCandidates(raw,limit=Infinity,minRate=SEARCH_LIMITS.householdProduct,{partial=true}={}){
 return rankedProductCandidates(raw,{minRate,partial}).slice(0,limit);
}
let receiptCandidateCache=null;
function receiptProductCandidates(raw,chainId=''){
 const evidence=scanNameEvidence();
 if(!receiptCandidateCache||receiptCandidateCache.evidence!==evidence)receiptCandidateCache={evidence,queries:new Map()};
 const key=JSON.stringify([chainId,norm(raw)]),queries=receiptCandidateCache.queries;
 if(!queries.has(key)){
  if(queries.size>=256)queries.clear();
  queries.set(key,rankedProductCandidates(raw,{automatic:true,chainId,minRate:SEARCH_THRESHOLD,partial:false}));
 }
 return queries.get(key);
}
function pickerResults(){
 const pool=registrationCandidates(pickQuery,Infinity,SEARCH_LIMITS.householdProduct);
 if(!pool.length)return '';
 return '<h3 class="registration-candidate-heading">登録済みの商品候補</h3>'+pool.map(p=>{
  const existing=p.householdItemId===selected;
  const sub=[p.packageQuantity&&p.packageUnit?p.packageQuantity+p.packageUnit:'',
   p.householdItemId?'登録先：'+linkedItemName(p):'日用品未設定'].filter(Boolean).join('　');
  return UI.catalogueRow({title:p.name,lines:[sub],data:{'data-pick':p.id},disabled:existing,
   ariaLabel:p.name+'を選択',endLabel:existing?'登録済み':''});
 }).join('');
}
function registrationNameField({id,name='name',label,value=''}){
 return UI.formField({id,name,label,value,required:true,maxlength:80,placeholder:label+'を入力',hint:true,fieldClass:'product-name-field'});
}
function productRegistrationFields({name='',nameId,quantityId,unitId,product=null,candidates='',suggestion=null}){
 return registrationNameField({id:nameId,label:'商品名',value:name})+
 candidates+productPackageFields({name,quantityId,unitId,quantity:product?.packageQuantity??null,unit:product?.packageUnit||null,editing:!!product,suggestion});
}
function candidateRows(raw,action,{all=false,exclude=null,choice=false,minRate=SEARCH_LIMITS.masterRegistration,pool:provided=null,partial=true,selectedId=null,immediate=false}={}){
 const pool=provided|| (norm(raw)?registrationCandidates(raw,Infinity,minRate,{partial}):all?catalogue.products.slice().sort((a,b)=>a.name.localeCompare(b.name,'ja')):[]);
 const rows=pool.filter(p=>p.id!==exclude).map(p=>immediate?
  UI.catalogueRow({title:productTitle(p),lines:[productHouseholdStatus(p)],action,data:{'data-product-id':p.id}}):
  UI.choiceRow({title:productTitle(p),subtitle:productHouseholdStatus(p),action,productId:p.id,selected:p.id===selectedId&&norm(p.name)===norm(raw),className:choice?'scan-existing-option':''})).join('');
 return rows?'<h3 class="registration-candidate-heading">'+(immediate?'登録済みの商品から選ぶ':'登録済みの商品候補')+'</h3>'+rows:'';
}
function candidateSection(id,rows,className=''){
 return '<div id="'+esc(id)+'" class="registration-candidates'+(className?' '+esc(className):'')+'">'+rows+'</div>';
}
function productFullEditor({title,subtitle='',formId,fields,submitLabel='登録する',extra='',disabled=false,variant='',backdropClass='product-registration-overlay',novalidate=false,action=''}){
 return UI.sheet({title,subtitle,variant:'editor-sheet product-registration-sheet'+(variant?' '+variant:''),backdropClass,body:'<div class="product-registration-page"><form id="'+esc(formId)+'"'+(novalidate?' novalidate':'')+'>'+fields+'<div class="formactions">'+UI.button({label:submitLabel,variant:'primary',type:action?'button':'submit',action,disabled})+'</div></form>'+extra+'</div>'});
}
function pickerView(){return productCreateView(true);}
function productCreateView(registering=false){
 const editing=page==='productEdit';
 const p=editing?catalogue.products.find(x=>x.id===editingProductId&&x.householdItemId===selected):null;
 if(editing&&!p)return '';
 const fields=productRegistrationFields({name:p?.name||pickQuery||'',nameId:'new-product-name',quantityId:'new-product-quantity',unitId:'new-product-unit',product:p,
  candidates:registering?candidateSection('catalogue-results',pickerResults()):''});
 return productFullEditor({title:editing?'商品を編集':'商品を登録',subtitle:itemQualifiedLabel(current()),formId:'productCreateForm',fields,submitLabel:editing?'変更を保存':'登録する'});
}

let masterQuery='',masterProductId=null,masterGroupPickerOpen=false,masterGroupQuery='',masterGroupChanging=false,householdPickerContext=null;
function masterProductRows(){
 const q=norm(masterQuery);
 const hits=new Set(registrationCandidates(q,Infinity,SEARCH_LIMITS.masterProduct).map(p=>p.id));
 const found=catalogue.products.filter(p=>!q||hits.has(p.id)||searchName(linkedItemName(p),q,SEARCH_LIMITS.masterProduct)).sort((a,b)=>a.name.localeCompare(b.name,'ja'));
 return found.map(p=>'<div class="master-product-entry">'+UI.catalogueRow({title:productTitle(p),lines:[productHouseholdStatus(p)],action:'masterProductEdit',data:{'data-product-id':p.id},className:'panel'})+UI.button({label:p.householdItemId?'日用品を変更':'日用品に設定',variant:'tertiary',action:'receiptHouseholdLink',data:{'data-product-id':p.id}})+'</div>').join('')||'<div class="panel empty">該当する商品はありません</div>';
}
function masterGroupLabel(groupId){
 return itemQualifiedLabel(items.find(item=>item.id===groupId))||
  (groupId?'日用品が見つかりません':'設定しない');
}
function productHouseholdStatus(p){return p&&linkedItemLabel(p)?'日用品：'+linkedItemLabel(p):'日用品未設定';}
const householdPromptSeen=new Set();
let activeActionSnack=null,actionSnackQueue=[],actionSnackTimer=null,actionSnackScrollIntent=null;
function currentHouseholdProductId(id){
 const confirmed=window.KurashiLive?.confirmedProductId?.(id)||id;
 return catalogue.products.some(p=>p.id===confirmed)?confirmed:id;
}
function snackbarScope(){
 return {page,tab,recordId:page==='recordDetail'?recordDetailId:null};
}
function sameSnackbarScope(scope){
 const resolve=id=>id?window.KurashiLive?.resolveRecordId?.(id)||id:null;
 return scope.page===page&&scope.tab===tab&&resolve(scope.recordId)===resolve(page==='recordDetail'?recordDetailId:null);
}
function hideActionSnackbar(animate=true){
 const node=app.querySelector('.action-snackbar:not(.is-leaving)');
 if(!node)return;
 if(!animate){node.remove();return;}
 node.classList.add('is-leaving');node.setAttribute('aria-hidden','true');node.inert=true;
 node.querySelectorAll('button').forEach(button=>button.disabled=true);
 setTimeout(()=>node.remove(),180);
}
function dismissActionSnackbar({advance=true,animate=true}={}){
 if(actionSnackTimer!==null){clearTimeout(actionSnackTimer);actionSnackTimer=null;}
 activeActionSnack=null;actionSnackScrollIntent=null;hideActionSnackbar(animate);
 if(advance&&actionSnackQueue.length)setTimeout(renderActionSnackbar,180);
}
// A genuine user scroll dismisses the common action notification. A scroll
// event alone is not enough: adding an item deliberately scrolls it into view,
// and restoring a modal or keyboard layout can also move the viewport.
function noteActionSnackbarScroll(e){
 if(!activeActionSnack||e.target?.closest?.('.action-snackbar'))return;
 if(e.type==='pointerdown'&&e.pointerType&&e.pointerType!=='mouse')return;
 if(e.type==='keydown'&&(!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key)||
    e.target?.closest?.('input,textarea,select,button,[contenteditable]')))return;
 actionSnackScrollIntent={offer:activeActionSnack,at:Date.now()};
}
function handleActionSnackbarScroll(e){
 if(!activeActionSnack||actionSnackScrollIntent?.offer!==activeActionSnack||
    Date.now()-actionSnackScrollIntent.at>1500||e.target?.closest?.('.action-snackbar'))return;
 dismissActionSnackbar();
}
function enqueueActionSnackbar(offer){
 const next={...offer,scope:snackbarScope(),expiresAt:0};
 if(offer.kind==='stock'){
  const existing=[activeActionSnack,...actionSnackQueue].find(x=>x?.kind==='stock'&&sameSnackbarScope(x.scope));
  if(existing){existing.ids=[...new Set([...existing.ids,...offer.ids])];renderActionSnackbar();return;}
 }
 actionSnackQueue.push(next);renderActionSnackbar();
}
function renderActionSnackbar(){
 // A receipt save may finish after the PWA window/session has closed.
 if(!window.document)return;
 if(activeActionSnack&&(!sameSnackbarScope(activeActionSnack.scope)||Date.now()>=activeActionSnack.expiresAt))
  dismissActionSnackbar({advance:false,animate:false});
 actionSnackQueue=actionSnackQueue.filter(x=>sameSnackbarScope(x.scope));
 if(dialog||app.querySelector('.sheet-back'))return;
 while(activeActionSnack||actionSnackQueue.length){
  const fresh=!activeActionSnack;
  if(fresh)activeActionSnack=actionSnackQueue.shift();
  const offer=activeActionSnack;
  let title,detail,button,cssKind;
  if(offer.kind==='new-item'){
   const itemId=window.KurashiLive?.resolveHouseholdItemId?.(offer.itemId)||offer.itemId;
   const item=items.find(i=>i.id===itemId&&!i.hidden);
   if(!item||registeredProducts(itemId).length){dismissActionSnackbar({advance:false,animate:false});continue;}
   title='日用品を登録しました';detail='普段買う商品を登録して価格を比較';
   button=UI.button({label:'商品を登録',variant:'tertiary',action:'newItemProduct',data:{'data-item-id':itemId}});
   cssKind='household-setup-offer';
  }else if(offer.kind==='household'){
   const productId=currentHouseholdProductId(offer.productId);
   const product=catalogue.products.find(p=>p.id===productId);
   if(!product||product.householdItemId){dismissActionSnackbar({advance:false,animate:false});continue;}
   title='商品を設定しました';detail='日用品に設定して在庫・価格を管理';
   button=UI.button({label:'設定する',variant:'tertiary',action:'receiptHouseholdLink',data:{'data-product-id':productId}});
   cssKind='household-setup-offer';
   try{localStorage.setItem('kurashi-v99-household-offer:'+productId,'1');}catch(_){}
  }else{
   offer.ids=pendingStockTargets(offer.ids);
   if(!offer.ids.length){dismissActionSnackbar({advance:false,animate:false});continue;}
   title='在庫を更新しますか？';
   detail=offer.ids.map(id=>itemQualifiedLabel(items.find(i=>i.id===id))).join('、');
   button=UI.button({label:'更新する',variant:'tertiary',action:'confirmReceiptStock'});
   cssKind='receipt-stock-offer';
  }
  if(fresh){
   offer.expiresAt=Date.now()+10000;
   actionSnackTimer=setTimeout(()=>dismissActionSnackbar(),10000);
   clearToast();
  }
  const markup='<div class="action-snackbar-copy" role="status"><strong>'+esc(title)+'</strong><span>'+esc(detail)+'</span></div>'+button;
  const existing=app.querySelector('.action-snackbar:not(.is-leaving)');
  if(existing){
   if(existing.innerHTML!==markup)existing.innerHTML=markup;
  }else{
   app.insertAdjacentHTML('beforeend','<aside class="action-snackbar '+cssKind+(fresh?' is-entering':'')+'">'+markup+'</aside>');
  }
  return;
 }
}
function offerHouseholdSetup(productId){
 productId=currentHouseholdProductId(productId);
 if(!productId||catalogue.products.find(p=>p.id===productId)?.householdItemId||householdPromptSeen.has(productId))return;
 try{if(localStorage.getItem('kurashi-v99-household-offer:'+productId))return;}catch(_){}
 householdPromptSeen.add(productId);
 enqueueActionSnackbar({kind:'household',productId});
}
function confirmReceiptStock(){
 if(activeActionSnack?.kind!=='stock'||!sameSnackbarScope(activeActionSnack.scope))return;
 const scope=activeActionSnack.scope,ids=pendingStockTargets(activeActionSnack.ids);
 dismissActionSnackbar({advance:false});
 if(!ids.length){renderActionSnackbar();return;}
 window.KurashiLive.setItemsInStock(ids).then(()=>{render();say('在庫を更新しました');})
 .catch(err=>{say(err.message||'在庫を更新できませんでした');if(sameSnackbarScope(scope))promptStockIds(ids);})
 .finally(()=>renderActionSnackbar());
}
function householdPickerForm(){return document.getElementById(householdPickerContext?.formId||'masterProductForm');}
function masterGroupPickerRows(){
 const selected=String(householdPickerContext?.productId?catalogue.products.find(p=>p.id===currentHouseholdProductId(householdPickerContext.productId))?.householdItemId||'':householdPickerForm()?.elements.namedItem('group')?.value||'');
 const q=norm(masterGroupQuery);
 const hits=new Set(registrationCandidates(q,Infinity,SEARCH_LIMITS.householdPicker).map(p=>p.householdItemId));
 const choices=items.filter(item=>!item.hidden&&householdMatches(item,q,hits,SEARCH_LIMITS.householdPicker));
 const noLink=!q||norm('設定しない').includes(q)?
  UI.choiceRow({title:'設定しない',choice:'',selected:selected===''}):'';
 return noLink+choices.map(item=>UI.choiceRow({
  title:itemLabel(item),subtitle:ownerEnabled()?HOUSEHOLD_OWNERS[itemOwner(item)].name:'',
  choice:item.id,selected:selected===item.id
 })).join('')||'<p class="hint">該当する日用品はありません</p>';
}
function masterGroupPickerView(){
 return productFullEditor({title:'日用品に設定',formId:'householdPickerForm',
  fields:registrationNameField({id:'master-group-search',label:'日用品名',value:masterGroupQuery})+
   candidateSection('master-group-results',masterGroupPickerRows(),'master-group-picker-results')+ownerField('shared','新規登録する場合の所有者'),
  submitLabel:'新しい日用品を登録',variant:'master-group-picker-modal',
  backdropClass:'master-group-picker-overlay',action:'createHouseholdFromPicker'});
}
function openMasterGroupPicker(productId=null){
 if(productId)productId=currentHouseholdProductId(productId);
 if(masterGroupPickerOpen||masterGroupChanging)return;
 const formId=page==='masterProductEdit'||page==='masterProductNew'?'masterProductForm':['scanProduct','scanExistingProduct'].includes(page)?'scanProductForm':recordProductItemId?'recordProductCreateForm':null;
 if(productId&&!catalogue.products.some(p=>p.id===productId))return;
 if(!productId&&!formId)return;
 householdPickerContext={formId,productId};
 masterGroupQuery='';masterGroupPickerOpen=true;
 openPickerOverlay(masterGroupPickerView,{viewport:true});
}
function closeMasterGroupPicker(){
 closePickerOverlay('.master-group-picker-overlay',()=>{
  masterGroupPickerOpen=false;masterGroupQuery='';householdPickerContext=null;
 },{viewport:true,flush:true,snackbar:true});
}
function setMasterGroupField(groupId,formId='masterProductForm'){
 const field=document.getElementById(formId)?.querySelector('[name="group"]')?.closest('.formfield');
 if(!field)return;
 const input=field.querySelector('[name="group"]');
 input.value=groupId;
 const label=field.querySelector('.ui-picker-value');
 if(label){label.textContent=masterGroupLabel(groupId);label.classList.remove('is-empty');}
 field.classList.remove('ui-field-error');
}
function chooseMasterGroup(groupId){
 if(!masterGroupPickerOpen||masterGroupChanging)return;
 const context=householdPickerContext||{formId:'masterProductForm',productId:null};
 const form=householdPickerForm(),input=form?.elements.namedItem('group');
 if(!input&&!context.productId)return;
 if(groupId&&!items.some(item=>item.id===groupId&&!item.hidden))return;
 const productId=context.productId?currentHouseholdProductId(context.productId):(page==='masterProductEdit'?masterProductId:null);
 const product=productId?catalogue.products.find(p=>p.id===productId):null;
 const previous=String(product?.householdItemId||input?.value||'');
 closeMasterGroupPicker();
 if(groupId===previous)return;
 if(!productId){setMasterGroupField(groupId,context.formId);return;}
 if(!product)return;
 const next=groupId?masterGroupLabel(groupId):'設定しない';
 dialog={title:groupId?'日用品への設定を変更しますか？':'日用品への設定を解除しますか？',
  message:'「'+product.name+'」の設定先を「'+next+'」に変更します。価格情報の表示先も変わります。商品マスタと過去の購入明細は残ります。',
  buttons:[{id:'cancel',label:'キャンセル'},
   {id:'confirmMasterGroupChange',label:groupId?'変更する':'解除する',primary:true}],
  pending:{productId:product.id,groupId,receiptContext:!!context.productId}};
 renderDialogOnly();
}
let aliasQuery='',aliasVisibleLimit=100,aliasPickerId=null,aliasPickerQuery='',aliasLinkSaving=false;
function filteredAliases(){
 const q=norm(aliasQuery),key=scanVariantKey(q);
 const products=new Map(catalogue.products.map(p=>[p.id,p.name]));
 const exact=a=>key&&[a.ocrName||a.normalizedReceiptName,products.get(a.productId)].some(v=>v&&scanVariantKey(v)===key)?1:0;
 return (catalogue.receiptNameMappings||[]).filter(a=>
  !q||searchName(a.ocrName||a.normalizedReceiptName,q,SEARCH_LIMITS.aliasManage)||
  searchName(products.get(a.productId)||'',q,SEARCH_LIMITS.aliasManage))
  .sort((a,b)=>exact(b)-exact(a)||Number(!a.productId)-Number(!b.productId)||
   (a.ocrName||a.normalizedReceiptName).localeCompare(b.ocrName||b.normalizedReceiptName,'ja')||
   a.chainId.localeCompare(b.chainId,'ja')||a.receiptNameId.localeCompare(b.receiptNameId,'ja'));
}
function aliasManageRows(){
 const all=filteredAliases(),visible=all.slice(0,aliasVisibleLimit);
 const rows=visible.map(a=>{
  const name=a.ocrName||a.normalizedReceiptName,product=catalogue.products.find(p=>p.id===a.productId);
  const syncing=String(a.receiptNameId).startsWith('local-');
  return UI.catalogueRow({title:name,action:'aliasPickerOpen',
   data:{'data-alias-id':a.receiptNameId},className:'panel alias-manage-row',
   ariaLabel:name+'の登録商品を変更',disabled:syncing,
   lines:['店舗：'+chainLabel(a.chainId),
    product?'登録商品：'+productTitle(product):'商品未設定',
    ...(syncing?['同期後に変更できます']:[])],hideEnd:syncing});
 }).join('');
 const more=all.length>aliasVisibleLimit?
  '<div class="alias-more-action">'+UI.button({label:'さらに表示（残り'+(all.length-aliasVisibleLimit)+'件）',
    action:'aliasMore',variant:'tertiary'})+'</div>':'';
 return rows+more||'<div class="empty">該当する読み取り名はありません</div>';
}
function aliasManageView(){
 return head('読み取り名の管理','',true)+
  '<main class="manage-main">'+
  UI.searchField({id:'alias-query',label:'読み取り名・登録商品で検索',
   placeholder:'読み取り名を検索',value:aliasQuery,extra:'autocomplete="off"'})+
  '<div id="alias-results" class="catalogue-rows">'+aliasManageRows()+'</div></main>';
}
function aliasProductPickerRows(){
 const a=(catalogue.receiptNameMappings||[]).find(x=>x.receiptNameId===aliasPickerId);
 if(!a)return '';
 const q=norm(aliasPickerQuery),current=a.productId||'';
 const noLink=!q||norm('商品未設定').includes(q)?
  UI.choiceRow({title:'商品未設定',choice:'',selected:!current}):'';
 const hits=new Set(registrationCandidates(q,Infinity,SEARCH_LIMITS.aliasProduct).map(p=>p.id));
 const choices=catalogue.products.filter(p=>!q||hits.has(p.id)||searchName(productTitle(p),q,SEARCH_LIMITS.aliasProduct)||searchName(linkedItemName(p),q,SEARCH_LIMITS.aliasProduct))
  .sort((a,b)=>a.name.localeCompare(b.name,'ja'));
 return noLink+choices.map(p=>UI.choiceRow({
  title:productTitle(p),subtitle:productHouseholdStatus(p),
  choice:p.id,selected:current===p.id,
  disabled:String(p.id).startsWith('local-')
 })).join('')||'<p class="hint">該当する商品はありません</p>';
}
function aliasProductPickerView(){
 const a=(catalogue.receiptNameMappings||[]).find(x=>x.receiptNameId===aliasPickerId);
 if(!a)return '';
 return UI.sheet({title:'登録商品を選択',variant:'alias-product-picker-modal',
  backdropClass:'alias-product-picker-overlay',
  body:'<div class="alias-product-picker-content">'+
   '<div class="alias-product-picker-context"><strong>'+esc(a.ocrName||a.normalizedReceiptName)+'</strong>'+
   '<span class="hint">店舗：'+esc(chainLabel(a.chainId))+'</span></div>'+
   '<div class="alias-product-picker-search">'+
   UI.searchField({id:'alias-product-search',label:'登録商品を検索',
    placeholder:'商品を検索',value:aliasPickerQuery})+'</div>'+
   '<div class="alias-product-picker-results" id="alias-product-results">'+
   aliasProductPickerRows()+'</div></div>'});
}
function openAliasProductPicker(receiptNameId){
 if(aliasPickerId||aliasLinkSaving||page!=='aliasManage'||!liveMode)return;
 const a=(catalogue.receiptNameMappings||[]).find(x=>x.receiptNameId===receiptNameId);
 if(!a||String(a.receiptNameId).startsWith('local-'))return;
 aliasPickerId=a.receiptNameId;aliasPickerQuery='';
 openPickerOverlay(aliasProductPickerView);
}
function closeAliasProductPicker(){
 closePickerOverlay('.alias-product-picker-overlay',()=>{
  aliasPickerId=null;aliasPickerQuery='';
 },{flush:true});
}
function chooseAliasProduct(productId){
 const a=(catalogue.receiptNameMappings||[]).find(x=>x.receiptNameId===aliasPickerId);
 if(!a||aliasLinkSaving||String(a.receiptNameId).startsWith('local-'))return;
 const product=productId?catalogue.products.find(p=>p.id===productId):null;
 if(productId&&(!product||String(product.id).startsWith('local-')))return;
 closeAliasProductPicker();
 if((a.productId||'')===productId)return;
 const aliasName=a.ocrName||a.normalizedReceiptName,chosen=product?productTitle(product):'商品未設定';
 dialog={title:product?'読み取り名の紐付けを変更しますか？':'読み取り名の紐付けを解除しますか？',
  message:'店舗「'+chainLabel(a.chainId)+'」の読み取り名「'+aliasName+'」を「'+chosen+'」に'+
   (product?'紐付けます。':'変更します。')+'今後の自動照合に反映されます。保存済み明細の商品IDは変わりません。',
  buttons:[{id:'cancel',label:'キャンセル'},
   {id:'confirmAliasLink',label:product?'変更する':'解除する',primary:true}],
  pending:{receiptNameId:a.receiptNameId,productId:productId||null}};
 renderDialogOnly();
}

function masterProductsView(){
 return head('登録商品の管理','',true)+
  '<main class="manage-main">'+
  UI.searchField({id:'master-product-query',label:'商品名・日用品名で検索',placeholder:'商品を検索',value:masterQuery,extra:'autocomplete="off"'})+
  '<div id="master-product-results" class="catalogue-rows">'+masterProductRows()+'</div></main>';
}
function masterProductEditorView(){
 const editing=page==='masterProductEdit';
 const p=editing?catalogue.products.find(x=>x.id===masterProductId):null;
 if(editing&&!p)return masterProductsView();
 const fields=productRegistrationFields({name:p?.name||'',nameId:'master-product-name',quantityId:'master-product-quantity',unitId:'master-product-unit',product:p,
  candidates:editing?'':candidateSection('master-registration-results','')});
 return productFullEditor({title:editing?'商品を編集':'商品を登録',formId:'masterProductForm',fields,submitLabel:editing?'変更を保存':'登録する'});
}

function getRecordSummary(record){
 const details=allPreviewItems().filter(x=>x.record_id===record.record_id&&!x.deleted_at);
 return {id:record.record_id,title:chainLabel(record.chain_id),
  subtitle:`${record.record_date} · ${record.record_type==='receipt'?'レシート':'値札'} · ${details.length}明細`,
  amount:details.reduce((sum,x)=>sum+Number(x.line_total_tax_included||0),0)};
}
function detailHistoryRows(records){
 return records.map(r=>UI.recordRow(getRecordSummary(r))).join('');
}
function detailHomeView(){
 const recent=allPreviewRecords().filter(r=>!r.deleted_at).slice().reverse().slice(0,5);
 const draft=scanDraftAvailable||scanPhotoRecoveryAvailable?UI.recordRow({title:'未保存の下書き',subtitle:scanDraftAvailable?(scanDraftKind==='price_tag'?'値札':'レシート')+' · 確認を再開':'レシート · 読み取りを再開',draft:true}):'';
 const registration=[
  {label:'レシート読取',subject:'receiptText',method:'camera',action:'receiptScan',disabled:!liveMode},
  {label:'明細入力',subject:'receiptText',method:'pencil',action:'newReceipt'},
  {label:'値札読取',subject:'tag',method:'camera',disabled:true}
 ];
 return `${head('明細')}<main class="preview-record-page detail-home">
 ${UI.sectionHeading({title:'明細を登録'})}
 <div class="record-entry-actions">${registration.map(x=>UI.recordEntryButton(x)).join('')}</div>
 ${UI.sectionHeading({title:'明細一覧',trailing:UI.button({label:'すべて表示',action:'detailAll',variant:'tertiary',arrow:'right',className:'ui-text-action'}),className:'detail-list-heading'})}
 <div class="detail-history-list">${draft}${detailHistoryRows(recent)||(!draft?'<div class="empty">明細はまだありません</div>':'')}</div>
 </main>${nav()}`;
}
function detailAllView(){
 const records=allPreviewRecords().filter(r=>!r.deleted_at).slice().reverse();
 return `${head('明細一覧','',true)}<main class="preview-record-page detail-all">
 <div class="detail-history-list">${detailHistoryRows(records)||'<div class="empty">明細はまだありません</div>'}</div>
 </main>`;
}
// Sync status reflects queue and last confirmed contact, not the mere presence of cached data.
function settingsSyncSummary(s){
 const kind=syncStateKind(s),queued=Math.max(0,Number(s.queued)||0);
 const detail=s.error?String(s.error)==='20'?'通信が中断されました。同期を再試行してください。':
  /POST_ONLY|POSTのみ利用できます/.test(String(s.error))?'同期通信を開始できませんでした（POST_ONLY）。同期を再試行してください。':String(s.error):'';
 if(queued)return {label:'未反映の操作 '+queued+'件',
  note:kind==='error'?detail||'同期状態を確認してください。':s.syncing||s.busy?'同期中…':'自動で保存・再試行します。'};
 if(kind==='error'||s.error)return {label:'同期できません',note:detail||'同期状態を確認してください。'};
 if(kind==='done')return {label:'未反映の操作なし',note:''};
 if(!s.loaded)return {label:s.busy?'読み込み中…':'データを読み込めていません',note:''};
 if(s.busy||s.syncing)return {label:'同期中…',note:''};
 return {label:'前回取得したデータを表示中',note:''};
}
function settingsLastSyncText(timestamp){
 const t=Number(timestamp);
 if(!Number.isFinite(t)||t<=0)return '';
 const d=new Date(t);
 if(!Number.isFinite(d.getTime()))return '';
 return d.toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hour12:false});
}
function settingsView(){
 if(liveMode){
  const s=window.KurashiLive.state();
  const sync=settingsSyncSummary(s),lastSync=settingsLastSyncText(s.lastSync);
  const conflict=window.KurashiLive.blockedReceiptChange?.();
  const missingProduct=window.KurashiLive.blockedProductChange?.();
  return `${head('設定')}<main class="settings-main settings-overview">
   <section class="settings-overview-section" aria-label="データと同期">
    ${UI.sectionHeading({title:'データと同期'})}
    <dl class="settings-data-list">
     <div class="settings-data-row"><dt>同期状態</dt><dd id="settings-sync-status" role="status">${esc(sync.label)}</dd></div>
     ${lastSync?`<div class="settings-data-row"><dt>最終同期</dt><dd>${esc(lastSync)}</dd></div>`:''}
    </dl>
    ${syncDisplayToggle()}
    ${sync.note?`<p class="settings-sync-note hint" ${s.error?'role="alert"':''}>${esc(sync.note)}</p>`:''}

    ${missingProduct?`<div class="settings-product-recovery">
      <p class="settings-sync-note hint">商品登録または商品との紐付けに問題があり、未反映の操作を保留しています。内容を確認するまで削除しません。</p>
      <div class="formactions">
        ${UI.button({label:'保留した操作内容をコピー',variant:'tertiary',action:'blockedProductCopy'})}
        ${UI.button({label:'登録商品を最新に更新',variant:'tertiary',action:'blockedProductRefresh'})}
      </div>
      ${missingProduct.canReassign?UI.formField({id:'blocked-product-choice',name:'blockedProductId',
        label:'使用する登録商品',
        control:'select',value:'',options:[
         {value:'',label:missingProduct.canUnlink?'商品に紐付けない':'登録済み商品を選択'},
         ...catalogue.products.filter(p=>!String(p.id).startsWith('local-')).map(p=>({
          value:p.id,label:productTitle(p)+'（'+(linkedItemLabel(p)||'日用品未設定')+'）'
         }))
        ]}):''}
      ${missingProduct.canReassign?UI.button({label:'選択した商品で同期を再開',variant:'primary',action:'blockedProductResolve'}):''}
     </div>`:''}
    ${conflict?`<div class="settings-conflict-recovery">
     <p class="settings-sync-note hint">他の端末の記録を守るため、この操作を保留しています。必要なら内容をコピーしてから取り消してください。</p>
     <div class="formactions">
      ${conflict.kind==='edit'?UI.button({label:'保留した編集内容をコピー',variant:'tertiary',action:'blockedReceiptCopy'}):''}
      ${UI.button({label:'保留した操作を取り消す',variant:'tertiary',action:'blockedReceiptDiscard'})}
     </div>
    </div>`:''}
    ${s.queued?`<div class="formactions">${UI.button({label:'未反映の操作を確認・破棄',variant:'tertiary',action:'pendingOperationsReview'})}</div>`:''}
    ${s.error&&s.canRetry&&!s.busy?'<div class="formactions">'+UI.button({label:'同期を再試行',variant:'tertiary',action:'retryLive'})+'</div>':''}
    ${s.error&&s.queued&&!s.blocked?'<p class="settings-sync-note hint">通信が回復すると自動で再送します。未反映の操作は端末に残っています。</p>':''}
   </section>
   <section class="settings-overview-section" aria-label="店舗表示名の変更">
    <div class="settings-link-row">${UI.button({label:'店舗表示名の変更',action:'storeMasters',variant:'tertiary',arrow:'right',className:'ui-text-action'})}</div>
   </section>
   <section class="settings-overview-section" aria-label="登録商品の管理">
    <div class="settings-link-row">${UI.button({label:'登録商品の管理',action:'masterProducts',variant:'tertiary',arrow:'right',className:'ui-text-action'})}</div>
   </section>
   <div class="settings-version-row"><span>アプリバージョン</span><span>試作 v${esc(APP_VERSION)}</span></div>
  </main>${nav()}`;
 }
 return `${head('設定')}<main><div class="panel"><h2>データと同期</h2><div class="info-row row"><div><strong>同期状態</strong><div class="hint">Google Sheets 接続前</div></div><span class="tag">未設定</span></div><button class="tertiary" data-act="sync" style="width:100%">手動同期</button></div><div class="panel"><h2>試作版の操作</h2><p class="hint">変更内容はこの端末の localStorage のみに保存され、夫婦間では共有されません。</p><button class="tertiary" data-act="reset">仮データを初期状態に戻す</button></div><div class="panel"><h2>今後の実装</h2><p class="hint">レシート／値札のチェーン照合、Google Apps Script 接続、認証、オフライン差分同期を追加予定です。</p></div></main>${nav()}`
}
// All confirmation dialogs share one DOM and CSS. A Japanese full stop ends a paragraph line.
function dialogView(){
 if(!dialog)return '';
 const lines=String(dialog.message||'').replace(/。(?!$)/g,'。\n').split(/\n+/).filter(Boolean);
 return `<div class="dialog-back"><div role="dialog" aria-modal="true" aria-labelledby="dialogTitle" class="dialog${dialog.pending?.pendingOpsSignature?' dialog-pending-ops':''}${dialog.pending?.bulkReceiptId?' dialog-receipt-bulk':''}"><h2 id="dialogTitle">${esc(dialog.title)}</h2>${lines.length?`<p class="dialog-description">${lines.map(line=>`<span class="dialog-line">${esc(line)}</span>`).join('')}</p>`:''}<div class="dialog-actions">${dialog.buttons.map(b=>`<button type="button" class="dialog-action" data-dialog="${esc(b.id)}">${esc(b.label)}</button>`).join('')}</div></div></div>`;
}
// One DOM routing table: screens define content, shell owns navigation and overlays.
function mainTabView(){
 switch(tab){
  case 'receipt': return detailHomeView();
  case 'settings': return settingsView();
  default: return listView();
 }
}
let storeMasterQuery='',storeMasterId=null,storeMasterOriginalName='';
function storeMasterRows(){
 const q=norm(storeMasterQuery);
 return catalogue.chains.filter(c=>!c.deletedAt&&(!q||[c.name,...(c.aliases||[])].some(n=>searchName(n,q,SEARCH_LIMITS.storeMaster)))).sort((a,b)=>a.name.localeCompare(b.name,'ja')).map(c=>
  UI.catalogueRow({title:c.name,action:'storeMasterEdit',data:{'data-chain-id':c.id},className:'panel'})).join('')||'<p class="hint">該当する店舗はありません。</p>';
}
function storeMastersView(){
 return head('店舗表示名の変更','',true)+'<main class="manage-main">'+UI.searchField({id:'store-master-query',label:'店舗名を検索',placeholder:'店舗名を検索',value:storeMasterQuery})+'<div id="store-master-results" class="catalogue-rows">'+storeMasterRows()+'</div></main>';
}
function storeMasterEditorView(){
 const c=catalogue.chains.find(x=>x.id===storeMasterId);
 if(!c)return storeMastersView();
 return head('店舗名を編集','',true)+'<main class="manage-main"><form id="storeMasterForm">'+UI.formField({id:'store-master-name',name:'name',label:'登録店舗名',value:storeMasterOriginalName||c.name,required:true,maxlength:80})+
  '<p class="hint">変更前の店舗名は読み取り時の照合に引き続き使用されます。</p><div class="formactions">'+UI.button({label:'変更を保存',variant:'primary',type:'submit'})+'</div></form>'+UI.button({label:'削除',variant:'tertiary',icon:'trash',action:'storeMasterDelete'})+'</main>';
}
function pageView(){
 switch(page){
  case 'compare': return priceCompareView();
  case 'edit': return editReturnPage==='list'?listView():priceCompareView();
  case 'add': return listView();
  case 'products': return productsView();
  case 'productPick': return pickerView();
  case 'recordScan': return receiptScanView();
  case 'recordChatGpt': return receiptChatGptView();
  case 'recordDetail': return recordDetailView();
  case 'detailAll': return detailAllView();
  case 'scanProduct': return scanProductView();
  case 'scanExistingProduct': return scanExistingProductView();
  case 'recordProduct': return recordProductView();
  case 'masterProducts': return masterProductsView();
  case 'storeMasters': return storeMastersView();
  case 'storeMasterEdit': return storeMasterEditorView();
  case 'aliasManage': return aliasManageView();
  case 'masterProductEdit': case 'masterProductNew': return masterProductEditorView();
  case 'productCreate': return productCreateView();
  case 'productEdit': return productCreateView();
  default: return mainTabView();
 }
}
// iOS Safari can scroll the page behind a fixed sheet even when the sheet
// itself uses overscroll-behavior:contain. Lock the document once for all
// stacked UI.sheet overlays; restore its original scroll position on exit.
let sheetScrollLock=null,editorSheetGeometry=null;
function syncEditorViewport(){
 const sheet=[...app.querySelectorAll('.editor-sheet')].at(-1);
 if(!sheet){editorSheetGeometry=null;return;}
 const vv=window.visualViewport;
 const layout=window.innerHeight||vv?.height||720;
 const productRegistration=sheet.classList.contains('product-registration-sheet');
 const tall=productRegistration||sheet.classList.contains('master-group-picker-modal');
 if(!editorSheetGeometry||editorSheetGeometry.sheet!==sheet){
  const header=app.querySelector('.shell>.top');
  const headerHeight=Math.max(56,Math.min(100,Math.round(header?.getBoundingClientRect().height||72)));
  // Tall pickers leave only a partial view of the originating header.
  // Product registration starts high, independently of the underlying page's header.
  // The name field stays in the normal form flow; no focus-time relocation.
  const peek=productRegistration?24:Math.max(20,headerHeight-36);
  const height=productRegistration?Math.max(0,layout-peek):tall?Math.max(260,layout-peek):Math.min(540,Math.round(layout*.76));
  editorSheetGeometry={sheet,layout,height,top:layout-height};
 }
 const {height,top}=editorSheetGeometry;
 const visibleHeight=vv?.height||layout;
 const keyboard=editorSheetGeometry.layout-visibleHeight>120;
 const offset=keyboard?(vv?.offsetTop||0):0;
 // Keep product registration at its original layout position. iOS may pan
 // naturally for a lower capacity field; never chase that pan with the sheet.
 // Other editor sheets keep their existing viewport behavior.
 const stableTop=productRegistration?top:tall?top+offset:keyboard?offset+Math.min(24,Math.max(0,visibleHeight-240)):top;
 // Name entry keeps the whole sheet in layout coordinates. The keyboard
 // may cover the submit button; neither the button nor candidate list follows it.
 const reduction=Math.max(0,editorSheetGeometry.layout-visibleHeight);
 if(productRegistration){
  if(sheet.matches?.(':has(.product-name-field input:focus)'))editorSheetGeometry.inputMode='name';
  else if(sheet.matches?.(':has(.product-package-details input:focus)'))editorSheetGeometry.inputMode='capacity';
  else if(reduction<=8)editorSheetGeometry.inputMode=null;
 }
 const nameKeyboard=productRegistration&&editorSheetGeometry.inputMode==='name'&&reduction>8;
 const available=keyboard&&!nameKeyboard?Math.max(0,Math.min(height,offset+visibleHeight-stableTop)):height;
 sheet.style.setProperty('--editor-sheet-top',stableTop+'px');
 sheet.style.setProperty('--editor-sheet-height',available+'px');
 sheet.classList.toggle('editor-keyboard-open',keyboard);
 if(productRegistration)sheet.classList.toggle('editor-name-keyboard',nameKeyboard);
}
window.visualViewport?.addEventListener('resize',syncEditorViewport);
window.visualViewport?.addEventListener('scroll',syncEditorViewport);
document.addEventListener('focusin',syncEditorViewport);
function syncSheetScrollLock(){
 const active=!!app.querySelector('.sheet-back');
 if(active&&sheetScrollLock===null){
  const body=document.body;
  const y=window.scrollY||window.pageYOffset||0;
  sheetScrollLock={y,position:body.style.position,top:body.style.top,
   left:body.style.left,right:body.style.right,width:body.style.width};
  body.style.position='fixed';
  body.style.top='-'+y+'px';
  body.style.left='0';
  body.style.right='0';
  body.style.width='100%';
 }else if(!active&&sheetScrollLock!==null){
  const saved=sheetScrollLock;
  sheetScrollLock=null;
  const body=document.body;
  body.style.position=saved.position;
  body.style.top=saved.top;
  body.style.left=saved.left;
  body.style.right=saved.right;
  body.style.width=saved.width;
  window.scrollTo(0,saved.y);
 }
}
// Derive transition flags without touching the DOM or navigation state.
function getPageRenderState(page,previousPage,selected,previousSelected){
 const productModalPages=['productPick','productCreate','productEdit','recordProduct','scanProduct','scanExistingProduct','masterProductNew','masterProductEdit'];
 const productModal=productModalPages.includes(page),wasProductModal=productModalPages.includes(previousPage);
 const currentModal=page==='add'||page==='edit'||productModal;
 const wasModal=previousPage==='add'||previousPage==='edit'||previousPage==='recordSource';
 // The product-creation page replaces an open search sheet. It is a full
 // page, so it must start at the top even if the underlying comparison page
 // was scrolled. Previously wasModal suppressed the normal scroll reset.
 const enteringProductCreate=page==='productCreate'&&previousPage==='productPick';
 const enteringScanProduct=page==='scanProduct'&&previousPage==='scanExistingProduct';
 const enteringCompare=page==='compare'&&(selected!==previousSelected||!['compare','productEdit','productPick'].includes(previousPage));
 const scrollReset=enteringCompare||enteringProductCreate||enteringScanProduct||
  !currentModal&&!wasModal&&(page!==previousPage||(page==='compare'&&selected!==previousSelected));
 const focus=['add','edit','products','productPick','productCreate','productEdit','scanExistingProduct','recordProduct','scanProduct','recordScan','recordChatGpt','recordDetail'].includes(page);
 return {productModal,wasProductModal,currentModal,wasModal,enteringProductCreate,enteringScanProduct,enteringCompare,scrollReset,focus};
}

// Restore only the pickers that still belong to the rendered screen.
function restorePickerOverlays(){
 if(storePickerTarget&&((storePickerTarget==='scan'&&page==='recordScan')))
  app.insertAdjacentHTML('beforeend',storePickerView());
 else storePickerTarget=null;
 
 if(masterGroupPickerOpen&&householdPickerContext)
  app.insertAdjacentHTML('beforeend',masterGroupPickerView());
 else masterGroupPickerOpen=false;
 if(aliasPickerId&&page==='aliasManage')
  app.insertAdjacentHTML('beforeend',aliasProductPickerView());
 else aliasPickerId=null;
}
// Clear old document scroll before replacement and reset the actual scroll root.
function setPageScroll(position){
 const root=document.scrollingElement;
 const max=root?.clientHeight>0?Math.max(0,root.scrollHeight-root.clientHeight):Infinity;
 const y=Math.min(max,Math.max(0,Number(position)||0));
 if(root)root.scrollTop=y;
 window.scrollTo(0,y);
}
function cancelNavigationScroll(){scrollEpoch++;}
for(const type of ['pointerdown','touchstart','wheel','keydown'])
 app.addEventListener(type,cancelNavigationScroll,{capture:true,passive:true});
function render(){
 if(!window.document)return;
 syncRenderDeferred=false; // A closed iOS page/session must not re-render.
  closeScanViewer();
 const {productModal,wasProductModal,currentModal,wasModal,enteringProductCreate,enteringScanProduct,enteringCompare,scrollReset,focus}=getPageRenderState(page,previousPage,selected,previousSelected);
 const modal=productModal?pageView():currentModal?formView():'';
 const parent=productModal?(['productPick','productCreate','productEdit'].includes(page)?priceCompareView():page==='recordProduct'?recordDetailView():['scanProduct','scanExistingProduct'].includes(page)?receiptScanView():masterProductsView()):pageView();
 const overlay=dialogView();
 const resetPosition=(scrollReset||tab!==previousTab)&&!productModal&&!wasProductModal&&!(page==='recordScan'&&scanReturnScrollY!==null);
 const position=page==='list'&&tab==='items'&&previousPage==='compare'?listScrollPosition:
  page==='list'&&tab==='receipt'&&['recordDetail','detailAll'].includes(previousPage)?recordListScrollPosition:
  page==='detailAll'&&previousPage==='recordDetail'?detailAllScrollPosition:0;
 if(resetPosition){
  document.activeElement?.blur?.();
  setPageScroll(0);
 }
 app.innerHTML=`<div class="shell ${focus||productModal?'focus':''}${page==='compare'?' is-compare':''}"${productModal?' inert':''}>${parent}</div>${modal}${overlay}`;
 if(page==='list'&&tab==='items')liveInventoryPriceDirty=false;
 if(openSwipeId)setOpenSwipe(openSwipeId);
 restorePickerOverlays();
 syncSheetScrollLock();syncEditorViewport();
 if(resetPosition){
  const epoch=++scrollEpoch,targetPage=page,targetTab=tab,targetItem=selected;
  // Flush pending layout before assigning the new screen position.
  void document.scrollingElement?.scrollHeight;
  setPageScroll(position);
  const settle=()=>{
   if(epoch!==scrollEpoch||page!==targetPage||tab!==targetTab||selected!==targetItem||app.querySelector('.sheet-back'))return false;
   if((window.scrollY||document.scrollingElement?.scrollTop||0)!==position)setPageScroll(position);
   return true;
  };
  // Bounded post-layout verification, cancelled by the next user gesture.
  window.requestAnimationFrame?.(()=>{if(settle())window.requestAnimationFrame?.(settle);});
 }
 previousPage=page;previousSelected=selected;previousTab=tab;
 if(page==='recordScan'){
  refreshScanTotalUI();
  if((wasModal||wasProductModal)&&scanReturnScrollY!==null){
   const position=scanReturnScrollY;scanReturnScrollY=null;
   window.scrollTo(0,position);
   window.requestAnimationFrame?.(()=>{if(page==='recordScan')window.scrollTo(0,position)});
  }
 }
 renderActionSnackbar();
 setupFloatingAction();
}
// Shared floating action avoids the *actual save button area*, not merely
// any visible save button. Otherwise a short receipt hides photo review forever.
function floatingActionPlacement({anchorRect,actionRect,topInset=0,keyboardOpen=false,overlayOpen=false}){
 if(keyboardOpen||overlayOpen)return {hidden:true,lift:0};
 if(!anchorRect||!actionRect||anchorRect.bottom<=anchorRect.top||
  actionRect.bottom<=actionRect.top)return {hidden:false,lift:0};
 const gap=12;
 const intersects=anchorRect.top<actionRect.bottom+gap&&
  anchorRect.bottom>actionRect.top-gap;
 if(!intersects)return {hidden:false,lift:0};
 const lift=Math.max(0,Math.ceil(actionRect.bottom+gap-anchorRect.top));
 return actionRect.top-lift>=topInset+8?
  {hidden:false,lift}:{hidden:true,lift:0};
}
let floatingActionObserver=null,floatingActionUpdate=null;
function setupFloatingAction(){
 floatingActionObserver?.disconnect();
 floatingActionObserver=null;floatingActionUpdate=null;
 const floating=app.querySelector?.('[data-ui-floating-action]');
 if(!floating)return;
 const anchor=app.querySelector?.(floating.dataset.uiFloatingAvoid);
 if(!anchor)return;
 floatingActionUpdate=()=>{
  if(!floating.isConnected)return;
  const keyboardOpen=!!window.visualViewport?.height&&
   Number(window.innerHeight)-window.visualViewport.height>120;
  const overlayOpen=!!dialog||!!storePickerTarget||!!app.querySelector?.('.sheet-back');
  // Measure while unhidden and untransformed, so a hidden control can
  // recover after scrolling, switching viewports, or closing a sheet.
  floating.hidden=false;
  floating.style.transform='';
  const placement=floatingActionPlacement({
   anchorRect:anchor.getBoundingClientRect(),actionRect:floating.getBoundingClientRect(),
   topInset:app.querySelector('.top')?.getBoundingClientRect().bottom||0,
   keyboardOpen,overlayOpen
  });
  floating.hidden=placement.hidden;
  if(!placement.hidden&&placement.lift)floating.style.transform='translateY(-'+placement.lift+'px)';
 };
 floatingActionUpdate();
 if(typeof IntersectionObserver!=='undefined'){
  floatingActionObserver=new IntersectionObserver(()=>floatingActionUpdate?.());
  floatingActionObserver.observe(anchor);
 }
}
window.addEventListener?.('resize',()=>floatingActionUpdate?.(),{passive:true});
window.addEventListener?.('scroll',()=>floatingActionUpdate?.(),{passive:true});
window.visualViewport?.addEventListener?.('resize',()=>floatingActionUpdate?.());
document.addEventListener('focusin',()=>floatingActionUpdate?.());
document.addEventListener('focusout',()=>window.requestAnimationFrame?
 window.requestAnimationFrame(()=>floatingActionUpdate?.()):floatingActionUpdate?.());
let toastTimer=null,toastSerial=0;
function clearToast(){
 if(toastTimer!==null){clearTimeout(toastTimer);toastTimer=null}
 document.querySelectorAll('.toast').forEach(node=>node.remove());
 toast='';
}
function say(message,{anchor=null,duration=3000}={}){
 clearToast();
 const serial=++toastSerial;
 const t=document.createElement('div');t.className='toast';t.setAttribute('role','status');t.textContent=message;document.body.append(t);
 toast=message;
 const target=typeof anchor==='string'?document.querySelector(anchor):anchor;
 if(target?.isConnected){
  const rect=target.getBoundingClientRect(),width=t.getBoundingClientRect().width,height=t.getBoundingClientRect().height;
  const vw=window.innerWidth,vh=window.visualViewport?.height||window.innerHeight;
  const top=rect.bottom+10+height<=vh-12?rect.bottom+10:Math.max(12,rect.top-height-10);
  const left=Math.max(12,Math.min(rect.left+(rect.width-width)/2,vw-width-12));
  t.style.position='fixed';t.style.left=left+'px';t.style.top=top+'px';t.style.bottom='auto';t.style.transform='none';
 }
 toastTimer=setTimeout(()=>{if(serial===toastSerial)clearToast()},duration);
}
function inlineActionNotice(anchor,message){
 clearToast();
 document.querySelectorAll('.ui-action-notice').forEach(el=>el.remove());
 if(!anchor?.isConnected)return;
 const note=document.createElement('p');note.className='ui-action-notice';note.setAttribute('role','status');note.textContent=message;
 if(anchor.closest('.head-left,.head-right')){
  document.body.append(note);
  const rect=anchor.getBoundingClientRect();
  note.classList.add('ui-action-notice-floating');
  note.style.top=Math.min(window.innerHeight-72,rect.bottom+8)+'px';
  note.style.left=Math.max(10,Math.min(rect.left,window.innerWidth-240))+'px';
 }else anchor.insertAdjacentElement('afterend',note);
}
// One shared feedback path for blocked form submits.
function formSaveFeedback(form,message,{fieldName='',row=null}={}){
 const note=form.querySelector('.ui-form-feedback');
 if(note){note.textContent=message;note.hidden=false;}
 const target=(fieldName?form.elements.namedItem(fieldName)?.closest?.('.formfield'):null)||
  (Number.isInteger(row)?form.querySelectorAll('.scan-review-item')[row]:null)||
  form.querySelector('.formfield.ui-field-error')||note;
 target?.scrollIntoView?.({block:'center',behavior:'auto'});
}
function clearFormSaveFeedback(form){
 const note=form?.querySelector('.ui-form-feedback');
 if(note){note.textContent='';note.hidden=true;}
}
function fieldNotice(form,message,fieldId){
 clearToast();
 const field=form.querySelector('#'+fieldId)?.closest('.formfield')||form.querySelector('.formfield')||form;
 let note=field.querySelector('.ui-field-notice');
 if(!note){note=document.createElement('p');note.className='ui-field-notice';note.setAttribute('role','alert');field.append(note)}
 note.textContent=message;
 field.querySelector('.ui-picker-surface .ui-text-action,input:not([type="hidden"]),textarea,.ui-select-trigger')?.focus();
}
app.addEventListener('input',e=>{if(e.target.id==='chatgpt-input'){const button=app.querySelector('[data-act="chatGptImport"]');if(button)button.disabled=!e.target.value.trim();}const field=e.target.closest?.('.formfield');field?.querySelector('.ui-field-notice')?.remove();field?.classList.remove('ui-field-error')});
function hasUnsavedFormChanges(){
  if(page==='storeMasterEdit'){const c=catalogue.chains.find(x=>x.id===storeMasterId),form=document.getElementById('storeMasterForm');return !!(c&&form&&String(new FormData(form).get('name')||'').trim()!==storeMasterOriginalName);}

  const master=document.getElementById('masterProductForm');
  if(master){
   const d=new FormData(master),p=masterProductId?
    catalogue.products.find(x=>x.id===masterProductId):null;
   const name=String(d.get('name')||'').trim(),q=String(d.get('quantity')||'').trim();
   if(p)return name!==p.name||(q?Number(q.replace(',','.')):null)!==p.packageQuantity||
    (q?String(d.get('unit')||''):null)!==p.packageUnit;
   return !!(name||q||String(d.get('group')||''));
  }
  const form=document.getElementById('itemForm')||document.getElementById('productCreateForm');
  if(!form)return false;
  const data=new FormData(form);
  if(form.id==='itemForm'){
    const i=page==='edit'?current():null;
    if(page==='edit')return String(data.get('name')||'')!==itemLabel(i)||String(data.get('owner')||itemOwner(i))!==itemOwner(i);
    return String(data.get('name')||'')!=='';
  }
  if(form.id==='productCreateForm'){
    if(page==='productEdit'){const p=catalogue.products.find(x=>x.id===editingProductId);return !p||String(data.get('name')||'').trim()!==p.name||(String(data.get('quantity')||'').trim()?Number(String(data.get('quantity')).replace(',','.')):null)!==p.packageQuantity||(String(data.get('quantity')||'').trim()?String(data.get('unit')||''):null)!==p.packageUnit}
    return Boolean(String(data.get('name')||'').trim()||String(data.get('quantity')||'').trim());
  }
  return false;
}
function goBack(){
  if(aliasPickerId)closeAliasProductPicker();
  if(masterGroupPickerOpen)closeMasterGroupPicker();
  const sheet=document.querySelector('.sheet-back');
  if(['add','edit','productEdit','productPick'].includes(page)&&sheet&&!sheet.classList.contains('closing')){
    sheet.classList.add('closing');
    sheet.style.pointerEvents='none';
    const destination=page==='add'?'list':page==='productPick'||page==='productEdit'?'compare':editReturnPage;
    setTimeout(()=>{menu=false;page=destination;render()},190);
    return;
  }
  menu=false;
  if(page==='compare'){page='list';compareQuantity=null;compareUnit='';shopExpanded=false;openSwipeId=null;}
  else if(page==='productCreate')page=productCreateOrigin;
  else if(page==='productEdit'){page='compare';initializeCompare();}
  else if(page==='productPick'){page='compare';initializeCompare();}
  else if(page==='edit')page=editReturnPage;
  else if(page==='masterProductEdit'||page==='masterProductNew')page='masterProducts';
  else if(page==='masterProducts'){page='list';tab='settings';masterQuery='';}
  else if(page==='storeMasterEdit'){page='storeMasters';storeMasterId=null;}
  else if(page==='storeMasters'){page='list';tab='settings';storeMasterQuery='';}
  else if(page==='products')page='compare';
  else page='list';
  render();
}
function back(){
 if(page==='recordChatGpt'&&(aiImportBusy||dialog))return;
  if(aliasPickerId){closeAliasProductPicker();return;}
  if(masterGroupPickerOpen){closeMasterGroupPicker();return;}
  if(page==='aliasManage'){page='list';tab='settings';render();return;}
  if(page==='scanExistingProduct'){page='recordScan';scanExistingQuery='';scanProductRow=null;render();return;}
  if(page==='scanProduct'){page='scanExistingProduct';render();return;}
  if(page==='recordDetail'){page=recordDetailOrigin;tab='receipt';render();return;}
  if(page==='detailAll'){page='list';tab='receipt';render();return;}
  if(page==='recordChatGpt'){
   page=scanDraft?.source==='ocr'?'recordScan':'list';tab='receipt';render();return;
  }
  if(page==='recordScan'){
   if(scanDraft){syncScanReview();saveScanDraft();}
   if(scanBusy){say('読み取り処理中です');return;}
   if(scanDraft){
    dialog={title:'下書きに保存しますか？',message:'',
     buttons:[{id:'discardScan',label:'破棄して終了',critical:true},
      {id:'saveScanDraftAndExit',label:'下書きに保存',primary:true}]};
    renderDialogOnly();return;
   }
   // Before analysis, leaving explicitly discards the temporary photos.
   resetScan();page='list';tab='receipt';render();return;
  }
  if(!['add','edit','productEdit','productPick'].includes(page)&&hasUnsavedFormChanges()){
    dialog={title:'変更を破棄しますか？',message:'保存していない入力内容は失われます。',buttons:[{id:'discardChanges',label:'変更を破棄',danger:true},{id:'cancel',label:'編集を続ける'}]};
    renderDialogOnly();return;
  }
  goBack();
}
function renderDialogOnly(){
  document.querySelector('.dialog-back')?.remove();
  if(page==='recordChatGpt')setAiImportLocked(!!dialog);
  if(dialog)app.insertAdjacentHTML('beforeend',dialogView());
  floatingActionUpdate?.();
  if(!dialog){flushDeferredRender();renderActionSnackbar();}
}

let duplicateItemId=null;
function duplicateItemNotice(item,hidden){
 duplicateItemId=item.id;
 const target=document.getElementById('item-duplicate-notice');
 if(target)target.innerHTML=UI.inlineNotice({message:hidden?'以前登録した日用品があります':'すでに登録されています',action:hidden?'restoreItem':'showExistingItem',label:hidden?'リストに戻す':'リストで表示'});
}
function revealItem(item,{keepFilters=false,offerProduct=false}={}){
 duplicateItemId=null;selected=item.id;
 if(!keepFilters||query&&!householdMatches(item,norm(query)))query='';
 if(!keepFilters||onlyOut&&item.inStock)onlyOut=false;
 page='list';openSwipeId=null;
 persist();render();
 const row=document.querySelector('.swipe-item[data-item-id="'+item.id+'"]');
 scrollNewItemIfOffscreen(item.id);
 row?.classList.add('just-added');
 if(offerProduct)enqueueActionSnackbar({kind:'new-item',itemId:item.id});
}
// A duplicate warning is not an automatic identity decision. Check both
// directions because either name may be the shorter one.
function similarHouseholdNames(rows,name,excludeId=null,owner='shared'){
 return rows.filter(i=>!i.hidden&&i.id!==excludeId&&(i.owner||'shared')===owner)
  .map(i=>{
   const label=itemLabel(i),a=nameSearchMatch(label,name,{partial:true}),b=nameSearchMatch(name,label,{partial:true});
   return {name:label,rate:Math.max(a.rate,b.rate),partial:Math.min([...scanVariantKey(label)].length,[...scanVariantKey(name)].length)>=2&&(a.partial||b.partial)};
  })
  .filter(x=>norm(x.name)!==norm(name)&&(x.rate+1e-9>=SEARCH_THRESHOLD||x.partial))
  .sort((a,b)=>b.rate-a.rate||a.name.localeCompare(b.name,'ja')).map(x=>x.name);
}
function createHouseholdFromPicker(el,confirmed=false){
 if(!el||el.disabled||!masterGroupPickerOpen||!householdPickerContext)return;
 const name=masterGroupQuery.trim();if(!window.KurashiInputValidation.validName(name)){inlineActionNotice(el,'日用品名を入力してください');return;}
 const owner=ownerFromForm('householdPickerForm');
 const existing=items.find(i=>norm(itemLabel(i))===norm(name)&&itemOwner(i)===owner);
 if(existing&&!existing.hidden){chooseMasterGroup(existing.id);return;}
 if(!existing&&!confirmed&&warnSimilarHousehold(similarHouseholdNames(items,name,null,owner),
  {origin:'picker',context:householdPickerContext,name,page,owner}))return;
 const work=existing?window.KurashiLive.save('item.update',{household_item_id:existing.id,version:existing.version,is_hidden:false}):window.KurashiLive.save('item.create',{name,...ownerPayload(owner)});
 el.disabled=true;work.then(entity=>{const id=entity?.household_item_id||existing?.id;if(!id)throw Error('日用品を登録できませんでした');chooseMasterGroup(id);}).catch(err=>{el.disabled=false;inlineActionNotice(el,err.message||'日用品を登録できませんでした')});
}
function warnSimilarHousehold(names,pending){
 if(!names.length)return false;
 dialog={title:'似た日用品がすでに登録されていますが、よろしいですか？',
  message:names.map(name=>'・'+name).join('\n'),
  buttons:[{id:'cancel',label:'戻る'},{id:'confirmSimilarHousehold',label:'保存する',primary:true}],
  pending:{similarHousehold:pending}};
 renderDialogOnly();return true;
}
function saveItem(name,confirmed=false,owner='shared'){
 if(!window.KurashiInputValidation.validName(name)){fieldNotice(document.getElementById('itemForm'),'日用品名を確認してください','name');return}
 const normalized=norm(name);
 const same=i=>norm(itemLabel(i))===normalized&&(i.owner||'shared')===owner;
 const existing=items.find(i=>same(i)&&(page!=='edit'||i.id!==selected)&&!i.hidden);
 if(existing){duplicateItemNotice(existing,false);return}
 const hidden=items.find(i=>same(i)&&i.hidden&&i.id!==selected);
 if(page==='add'&&hidden){duplicateItemNotice(hidden,true);return}
 if(page==='edit'&&hidden){fieldNotice(document.getElementById('itemForm'),'同じ所有者の日用品が非表示で登録済みです','name');return}
 duplicateItemId=null;
 if(!confirmed&&warnSimilarHousehold(similarHouseholdNames(items,name,page==='edit'?selected:null,owner),
  {origin:'form',page,selected,name,owner}))return;
 commitItem(name,owner);
}
let scrollToId=null;
function scrollNewItemIfOffscreen(itemId){
 const row=document.querySelector('[data-item-id="'+itemId+'"]');
 if(!row)return false;
 const rect=row.getBoundingClientRect();
 const top=document.querySelector('.top')?.getBoundingClientRect().bottom||0;
 const navTop=document.querySelector('.bottom')?.getBoundingClientRect().top||0;
 const bottom=navTop>top?Math.min(window.innerHeight,navTop):window.innerHeight;
 if(rect.top<top||rect.bottom>bottom){
  row.scrollIntoView({behavior:'smooth',block:'center'});
  return true;
 }
 return false;
}
function commitItem(name,owner='shared'){
 if(liveMode){
  const editing=page==='edit',original=editing?current():null;
  const payload=editing?
   {household_item_id:original?.id,version:original?.version,name,...ownerPayload(owner)}:
   {name,...ownerPayload(owner)};
  window.KurashiLive.save(editing?'item.update':'item.create',payload).then(entity=>{
   if(!editing){
    const itemId=window.KurashiLive.resolveHouseholdItemId(entity.household_item_id);
    revealItem(items.find(i=>i.id===itemId)||{id:itemId,name,owner,inStock:false},{keepFilters:true,offerProduct:true});
    return;
   }
   page=editReturnPage;openSwipeId=null;render();
  }).catch(err=>fieldNotice(document.getElementById('itemForm'),err.message||'保存できませんでした','name'));
  return;
 }
 const sheet=document.querySelector('.sheet-back');
 if(sheet&&!sheet.classList.contains('closing')){
  sheet.classList.add('closing');sheet.style.pointerEvents='none';
  setTimeout(()=>commitItem(name,owner),190);return;
 }
 if(page==='edit'){
  const i=current();Object.assign(i,{name,owner,version:i.version+1});
 }else{
  const newId=id();
  const item={id:newId,name,owner,inStock:false,hidden:false,order:Math.max(0,...items.map(i=>i.order))+1,version:1};
  items.push(item);
  revealItem(item,{keepFilters:true,offerProduct:true});
  return;
 }
 persist();page=editReturnPage;openSwipeId=null;render();
 
}
// 入力欄自体は再作成しない。日本語IMEの変換中もフォーカスと入力状態を維持する。
let composing=false;
const productNameInputs=new Set(['new-product-name','master-product-name',
 'scan-product-name','record-product-name']);
app.addEventListener('input',e=>{
 if(productNameInputs.has(e.target.id)&&!e.isComposing&&!composing)refreshAutoPackage(e.target);
 if(!e.isComposing&&!composing)refreshRegistrationCandidates(e.target);
 if(e.target.matches?.('.product-package-details input[name="quantity"]')){
  const details=e.target.closest('.product-package-details');
  details.dataset.packageMode='manual';
 }
 if(!e.isComposing&&!composing)refreshReceiptProductSubmit(e.target.closest?.('form'));
});
app.addEventListener('change',e=>refreshReceiptProductSubmit(e.target.closest?.('form')));
// Refresh only the result region, leaving the input and its focus intact.
// Do not call the renderer or post-render hook if the region is absent.
function updateResultRegion(id,renderRows,afterRender){
 const target=document.getElementById(id);
 if(!target)return;
 target.innerHTML=renderRows();
 afterRender?.();
}
function updateSearchResults(){
 updateResultRegion('item-results',listResults,()=>{if(openSwipeId)setOpenSwipe(openSwipeId)});
}
const searchBindings={
 'store-master-query':{set:v=>{storeMasterQuery=v},update:()=>updateResultRegion('store-master-results',storeMasterRows)},
 'store-picker-search':{set:v=>{storePickerQuery=v},update:()=>updateResultRegion('store-picker-results',storePickerChoices)},
 'search':{set:v=>{query=v},update:updateSearchResults},
 'alias-query':{set:v=>{aliasQuery=v;aliasVisibleLimit=100},update:()=>updateResultRegion('alias-results',aliasManageRows)},
 'alias-product-search':{set:v=>{aliasPickerQuery=v},update:()=>updateResultRegion('alias-product-results',aliasProductPickerRows)},
 'master-group-search':{set:v=>{masterGroupQuery=v},update:()=>updateResultRegion('master-group-results',masterGroupPickerRows)},
 'master-product-query':{set:v=>{masterQuery=v},update:()=>updateResultRegion('master-product-results',masterProductRows)}
};
function syncClearButton(input){
 const control=input.closest?.('.ui-search,.ui-text-input');
 if(control&&control.querySelector('input')===input)
  control.querySelector('.clear-search')?.toggleAttribute('hidden',!input.value);
}
const composingTextInputs=new WeakSet();
app.addEventListener('compositionstart',e=>{if(e.target.closest?.('.ui-search,.ui-text-input'))composingTextInputs.add(e.target)});
app.addEventListener('compositionend',e=>{composingTextInputs.delete(e.target);syncClearButton(e.target)});
app.addEventListener('input',e=>syncClearButton(e.target));
// Keep the native input focused when the clear control is tapped. Dispatch
// the same input event as typing so suggestions, package and draft state agree.
app.addEventListener('pointerdown',e=>{if(e.target.closest?.('[data-search-clear]'))e.preventDefault()});
function clearTextInput(button){
 const input=document.getElementById(button.dataset.searchClear);
 if(!input||input.disabled||input.readOnly||composingTextInputs.has(input))return;
 input.value='';
 input.focus({preventScroll:true});
 input.dispatchEvent(new Event('input',{bubbles:true}));
}
function syncSearch(input,refresh=true){
 const binding=searchBindings[input.id];if(!binding)return;
 binding.set(input.value);syncClearButton(input);
 if(refresh){binding.update();if(input.closest?.('.product-registration-sheet'))syncEditorViewport();}
}
function refreshRegistrationCandidates(input){
 const id=input.id,v=input.value;let target,html;
 if(page==='recordScan'&&/^scan-name-\d+$/.test(id)&&manualProductEntry()){
  const i=Number(id.slice(10)),item=scanDraft.items[i];
  if(!item)return;
  if(norm(v)!==norm(manualProductInputValue(item))){item.productId='';item.manuallyLinked=false;}
  item.name=v;
  updateResultRegion('manual-product-results-'+i,()=>item.productId?'':manualProductRows(v));
  return;
 }
 if(page==='productPick'&&id==='new-product-name'){pickQuery=v;target='catalogue-results';html=pickerResults();}
 else if(page==='recordProduct'&&id==='record-product-name'){recordProductQuery=v;target='record-product-results';html=recordProductChoices();}
 else if(page==='scanExistingProduct'&&id==='scan-product-name'){scanExistingQuery=v;target='scan-existing-results';html=scanExistingProductResults();}
 else if(page==='masterProductNew'&&id==='master-product-name'){target='master-registration-results';html=candidateRows(v,'masterProductEdit');}
 if(target)updateResultRegion(target,()=>html);
 if(input.closest?.('.product-registration-sheet'))syncEditorViewport();
}
app.addEventListener('compositionstart',e=>{if(searchBindings[e.target.id]||productNameInputs.has(e.target.id)||e.target.closest?.('.manual-product-name'))composing=true});
app.addEventListener('compositionend',e=>{if(searchBindings[e.target.id]){composing=false;syncSearch(e.target)}else if(productNameInputs.has(e.target.id)){composing=false;refreshAutoPackage(e.target);refreshRegistrationCandidates(e.target);refreshReceiptProductSubmit(e.target.closest?.('form'));}else if(e.target.closest?.('.manual-product-name')){composing=false;refreshRegistrationCandidates(e.target);}});
app.addEventListener('input',e=>{if(searchBindings[e.target.id])syncSearch(e.target,!composing&&!e.isComposing);if((e.target.id==='name'||e.target.name==='owner')&&duplicateItemId){duplicateItemId=null;document.getElementById('item-duplicate-notice')?.replaceChildren()}if(e.target.id==='compare-quantity'){const raw=e.target.value.trim().replace(',','.');compareQuantity=raw!==''&&Number.isFinite(Number(raw))&&Number(raw)>0?Number(raw):null;updateComparisonPrices()}});
function updateComparisonPrices(){
 const main=document.querySelector('.comparison-list');
 if(main&&page==='compare'){
  const next=document.createElement('div');next.innerHTML=priceCompareView();
  const replacement=next.querySelector('.comparison-list');
  // For a single product, the controls live inside its card. Keep the
  // input and wheel nodes mounted so typing, IME and wheel gestures survive.
  const singleControls=main.querySelector('#shop-compare-fields');
  if(singleControls&&replacement?.querySelector('#shop-compare-fields')){
   const rows=main.querySelector('.chain-price-list'),newRows=replacement.querySelector('.chain-price-list');
   if(rows&&newRows)rows.replaceWith(newRows);
  }else if(replacement)main.replaceWith(replacement);
  const heading=document.querySelector('.ui-section-heading-sub');
  const updatedHeading=next.querySelector('.ui-section-heading-sub');
  if(heading&&updatedHeading)heading.textContent=updatedHeading.textContent;
  const summary=document.querySelector('.normalized-price-slot');
  const newSummary=next.querySelector('.normalized-price-slot');
  if(summary&&newSummary)summary.innerHTML=newSummary.innerHTML;
 }
}
// Native iOS photo pickers live outside #app to survive re-renders while
// the Photos library is active, including its first permission prompt.
// Browsers may report photo selection via 'input' before 'change'.
 // Make both signals equivalent but commit a picker result at most once per tap.
const completedPhotoPickers=new WeakSet();
function openReceiptPhotoPicker(picker){
 if(!picker)return;
 completedPhotoPickers.delete(picker);
 picker.value=''; // Forget the previous native selection before reopening.
 picker.click(); // Must remain synchronous inside the user's tap handler.
}
function acceptReceiptPhotos(picker){
 if(completedPhotoPickers.has(picker))return;
 const files=[...(picker.files||[])].filter(f=>f.type.startsWith('image/'));
 if(!files.length){picker.value='';return;} // Cancel is never a selection.
 completedPhotoPickers.add(picker);
 if(picker.id==='receipt-source-picker')resetScan();
 if(scanPhotos.length+files.length>3){
  scanError='写真は最大3枚まで選択できます。';
  picker.value='';render();return;
 }
 scanPhotos.push(...files);scanIndex=scanPhotos.length-1;
 saveScanPhotos().catch(()=>{});
 page='recordScan';
 scanDraft=null;scanAiChanges=[];scanAssistMessage='';scanToken++;
 scanStatus='';scanError='';scanReadFailed=false;
 picker.value=''; // Same photo can be selected again.
 render();
}
for(const type of ['input','change'])document.addEventListener(type,e=>{
 if(e.target.id==='receipt-source-picker'||e.target.id==='scan-add-picker')
  acceptReceiptPhotos(e.target);
});
// Safari's native Photo Library may report cancellation separately from
// 'change'. Reset only the chooser's temporary value, not committed photos.
document.addEventListener('cancel',e=>{
 if(e.target.id==='receipt-source-picker'||e.target.id==='scan-add-picker'){
  e.target.value='';
 }
},true);
app.addEventListener('change',e=>{
 if(e.target.id==='scan-chain'){
  scanNewStoreMode=e.target.value==='__new__';
  if(scanDraft){
   const previousChainId=scanDraft.chainId;
   const changedLinks=syncScanReview();
   const chainId=scanDraft.chainId;
   const learned=scanAutolinkUnmatched();
   saveScanDraft();
   if(chainId&&window.KurashiLive){
    // Explicit chain choice is user confirmation of the retailer's printed name.
    if(scanDraft.rawStoreName&&window.KurashiLive.learnStoreAlias)
     void window.KurashiLive.learnStoreAlias({
      chain_id:chainId,raw_alias:scanDraft.rawStoreName
     }).catch(err=>console.warn('チェーンの別名を保存できません',err));
    for(const item of scanDraft.items.filter(x=>x.manuallyLinked))
     learnConfirmedReceiptLine(item,chainId);
   }
   if(learned)
    scanStatus=learned+'件の登録済み商品を自動照合しました。内容を確認してください。';
   // A chain change can remove the previous link without finding another.
   if(previousChainId!==chainId||changedLinks||learned)render();
   else refreshScanTotalUI();
  }
 }
});
function syncScanReview(){
 const form=document.getElementById('scanConfirmForm');
 if(!form||!scanDraft)return;
 const d=new FormData(form),previousChainId=scanDraft.chainId;
 const nextChainId=String(d.get('chain')||'')==='__new__'?null:String(d.get('chain')||'');
 scanDraft.chainId=nextChainId;
 scanDraft.chainName=scanNewStoreMode?String(d.get('chain_name')||''):'';
 scanDraft.date=String(d.get('date')??'');
 let relinked=false;
 for(let i=0;i<scanDraft.items.length;i++){
  const it=scanDraft.items[i];
  if(it.pendingDeletion)continue;
  if(manualProductEntry()){
    const name=String(d.get('name-'+i)||'');
    if(norm(name)!==norm(manualProductInputValue(it))){it.productId='';it.manuallyLinked=false;}
    it.name=name;it.quantity=String(d.get('qty-'+i)||'');it.amount=String(d.get('amount-'+i)||'');
    continue;
   }
   const previousName=it.name,previousId=String(it.productId||'');
  const nextName=it.inputOrigin==='photo'&&!form.elements.namedItem('name-'+i)?String(it.name||''):
   ['manual','photo'].includes(it.inputOrigin)||it.ocrRawName===undefined?
   String(d.get('name-'+i)||''):String(it.ocrRawName||'');
  const wasAutomatic=!it.manuallyLinked&&!!previousId&&
   (it.autoLinked===true||scanMatchProduct(previousName,previousChainId)===previousId);
  const needsMatch=previousChainId!==nextChainId||norm(previousName)!==norm(nextName);
  it.name=nextName;
  // Retailer/printed-name corrections invalidate automatic links only;
  // explicit user choices must not be overwritten.
  if(scanDraft.recordType==='receipt'){
   // Keep unique confirmed OCR/master matches on the pre-save draft.
   // Switching retail_chains rechecks auto matches without overriding manual choice.
   if(needsMatch&&!it.manuallyLinked&&(wasAutomatic||!previousId)){
    it.productId=scanMatchProduct(nextName,nextChainId);
    it.autoLinked=!!it.productId;
    relinked=relinked||it.productId!==previousId;
   }
  }else if(needsMatch&&!it.manuallyLinked&&(wasAutomatic||!previousId)){
   it.productId=scanMatchProduct(nextName,nextChainId);
   it.autoLinked=!!it.productId;
   const hidden=form.querySelector('[name="product-'+i+'"]');
   if(hidden)hidden.value=it.productId;
   if(it.productId!==previousId){
    relinked=true;
    const association=form.querySelectorAll('.scan-review-item')[i]
     ?.querySelector('.scan-product-setting');
    if(association){
     const value=association.querySelector('.ui-picker-value');
     value.textContent=scanSelectedProductLabel(it);
     value.classList.toggle('is-unmatched',!it.productId);
     association.querySelector('.ui-text-action span').textContent=
      it.productId?'変更':'商品を設定';
    }
   }
  }else{
   it.productId=String(d.get('product-'+i)||'');
  }
  it.quantity=scanDraft.recordType==='price_tag'?1:String(d.get('qty-'+i)||'');
  if(!it.linePricing)it.amount=String(d.get('amount-'+i)||'');
 }
 readPricingForm(scanDraft,d);
 return relinked;
}
app.addEventListener('change',e=>{
 if(e.target.id==='show-sync-status'){
  try{localStorage.setItem(syncDisplayKey,String(e.target.checked));}
  catch{e.target.checked=showSyncStatus();inlineActionNotice(e.target.closest('label'),'設定を保存できませんでした');return;}
  if(liveMode)updateHeaderSync(window.KurashiLive.state());
 }
 if(e.target.id==='onlyOut'){onlyOut=e.target.checked;render()}});
// Form submission: routing is separate from each form's validation and save flow.
// Shared product registration rules. Keep the existing form-specific validation
// and legacy missing-capacity behavior until those policies are reviewed.
function validProductName(name){return window.KurashiInputValidation.validName(name);}
function hasDuplicateProduct(products,name,packageValue,{exclude=false,excludeId}={}){
 return products.some(p=>(!exclude||p.id!==excludeId)&&norm(p.name)===norm(name)&&
  window.KurashiProductPackage.sameCapacity({quantity:p.packageQuantity,unit:p.packageUnit},packageValue));
}
function productSavePayload(name,packageValue,product=null,householdItemId=null){
 const fields={name,package_quantity:packageValue.quantity,package_unit:packageValue.unit};
 return product?{product_id:product.id,version:product.version,...fields}:
  {household_item_id:householdItemId,...fields};
}
function selectedReceiptProduct(form){
 if(form?.id==='recordProductCreateForm')return selectedRecordProduct();
 if(form?.id==='scanProductForm')return catalogue.products.find(p=>p.id===scanResolvedProductId(scanDraft?.items[scanProductRow]));
 return null;
}
function sameProductFields(product,name,capacity){
 return !!product&&!!capacity&&norm(product.name)===norm(name)&&
  window.KurashiProductPackage.sameCapacity({quantity:product.packageQuantity,unit:product.packageUnit},capacity);
}
function refreshReceiptProductSubmit(form){
 if(!form||!['recordProductCreateForm','scanProductForm'].includes(form.id))return;
 const button=form.querySelector('[type="submit"]');
 if(!button)return;
 const data=new FormData(form);
 const product=selectedReceiptProduct(form),same=sameProductFields(product,data.get('name'),productPackageValues(data));
 if(form.id==='recordProductCreateForm'){
  const line=recordProductLine(),linked=catalogue.products.find(p=>p.id===line?.linked_product_id);
  const capacity=productPackageValues(data),name=String(data.get('name')||'').trim();
  button.disabled=recordProductSaving||!capacity||!name||same||sameProductFields(linked,name,capacity);
 }else button.disabled=recordProductSaving||same||!String(data.get('name')||'').trim();
}
function confirmSimilarProduct(form,name,capacity,confirmed){
 if(confirmed)return false;
 const matches=registrationCandidates(name,Infinity,SEARCH_LIMITS.recordProduct,{partial:false}).filter(p=>{
  // Different known pack sizes are legitimate products.
  const old={quantity:p.packageQuantity??null,unit:p.packageUnit??null};
  return !(old.quantity!==null&&capacity.quantity!==null&&!window.KurashiProductPackage?.equivalent(old,capacity));
 });
 if(!matches.length)return false;
 dialog={title:'似た商品が登録されています',message:matches.slice(0,3).map(productTitle).join('、')+'\n別の商品として登録しますか？',
  buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmSimilarProduct',label:'新規登録する'}],
  pending:{similarProductForm:form.id,similarProductName:name,similarProductCapacity:capacity}};
 renderDialogOnly();return true;
}
function submitScanProduct(form,d,confirmed=false){
  const name=String(d.get('name')||'').trim();
  if(unresolvedPackageConflict(form,name)){fieldNotice(form,'内容量候補を確認して入力してください','scan-product-quantity');return;}
  const packageValue=productPackageValues(d);
  if(!validProductName(name)){
   fieldNotice(form,'登録商品名を80文字以内で入力してください','scan-product-name');return;
  }
  if(!packageValue){fieldNotice(form,'内容量と単位を確認してください','scan-product-quantity');return;}
  if(hasDuplicateProduct(catalogue.products,name,packageValue)){
   fieldNotice(form,'同じ商品名・内容量の商品が登録済みです','scan-product-name');return;
  }
  if(sameProductFields(selectedReceiptProduct(form),name,packageValue)||confirmSimilarProduct(form,name,packageValue,confirmed))return;
  const btn=form.querySelector('[type="submit"]');if(!beginSaveButton(btn))return;
  window.KurashiLive.save('product.create',productSavePayload(name,packageValue)).then(product=>{
   if(!product)throw Error('商品を登録できませんでした');
   if(scanDraft?.items[scanProductRow]){
    scanDraft.items[scanProductRow].productId=product.product_id;
    scanDraft.items[scanProductRow].canonicalName=name;
    scanDraft.items[scanProductRow].canonicalGroupId=null;
    scanDraft.items[scanProductRow].productSuggestion=null;
    scanDraft.items[scanProductRow].manuallyLinked=true;scanDraft.items[scanProductRow].autoLinked=false;
    learnConfirmedReceiptLine(scanDraft.items[scanProductRow],scanDraft.chainId);
   }
   saveScanDraft();scanProductRow=null;scanExistingQuery='';page='recordScan';render();offerHouseholdSetup(product.product_id);
  }).catch(err=>{
   restoreSaveButton(btn);
   fieldNotice(form,err.message||'商品を登録できませんでした','scan-product-name');
  });
  return;
 
}

function submitRecordProduct(form,d,confirmed=false){
  const line=recordProductLine(),name=String(d.get('name')||'').trim();
  if(!line||!recordProductItemId||recordProductSaving)return;
  if(!validProductName(name)){
   fieldNotice(form,'商品名を確認してください','record-product-name');return;
  }
  if(unresolvedPackageConflict(form,name)){fieldNotice(form,'内容量候補を確認して入力してください','record-product-quantity');return;}
  const packageValue=productPackageValues(d);
  if(!packageValue){fieldNotice(form,'内容量と単位を確認してください','record-product-quantity');return;}
  const chosen=selectedReceiptProduct(form);
  const linked=catalogue.products.find(p=>p.id===line.linked_product_id);
  if(sameProductFields(chosen,name,packageValue)||sameProductFields(linked,name,packageValue))return;
  // A same-named master must be selected rather than duplicated in a receipt.
  if(hasDuplicateProduct(catalogue.products,name,packageValue)){
   fieldNotice(form,'同じ商品名があります。登録済みの商品から選択してください','record-product-name');return;
  }
  if(sameProductFields(selectedReceiptProduct(form),name,packageValue)||confirmSimilarProduct(form,name,packageValue,confirmed))return;
  recordProductSaving=true;
  const button=form.querySelector('[type="submit"]');
  if(button)button.disabled=true;
  window.KurashiLive.registerReceiptItemProduct(line.record_item_id,name,packageValue,null)
   .then(product=>{
    if(!product?.product_id)throw Error('商品を登録できませんでした');
    learnSavedReceiptAlias(line,product.product_id);
    closeRecordProductPicker();render();offerHouseholdSetup(product.product_id);
   }).catch(err=>{
    recordProductSaving=false;
    restoreSaveButton(button,{connectedOnly:true});
    if(form.isConnected)fieldNotice(form,err.message||'登録できませんでした','record-product-name');
    else say(err.message||'登録できませんでした');
   });
  return;
 
}

function submitReceiptConfirmation(form,d){
  clearFormSaveFeedback(form);
  if(!liveMode){formSaveFeedback(form,'保存機能を利用できません。接続状態を確認してください。');return;}
  if(!scanDraft||!scanDraft.items.some(item=>!item.pendingDeletion)){
    formSaveFeedback(form,'保存する明細がありません。');return;
   }
  if(scanDraft.pricingRequired)syncScanReview();
  refreshScanTotalUI();
  const pricePayload=scanDraft.pricingRequired?window.KurashiReceiptReview.pricingPayload(scanDraft):null;
  if(pricePayload&&pricePayload.status!=='calculated'){formSaveFeedback(form,pricingProblem(pricePayload));return;}
  if(pricePayload&&!pricingCapability()){formSaveFeedback(form,'価格情報に対応する同期を実行してください。');return;}
  const direct=manualProductEntry();
  const activeItems=scanDraft.items.map((item,i)=>({item,i}))
    .filter(x=>!x.item.pendingDeletion);
   const lines=activeItems.map(({item,i})=>{
   if(direct){
    const product=resolveManualProduct(item,String(d.get('name-'+i)||''));
    return {raw_name:'',linked_product_id:product.id||null,product_name:product.name||'',ambiguous:!!product.ambiguous,
     quantity:Number(d.get('qty-'+i)),line_total_tax_included:String(d.get('amount-'+i)||'').trim()===''?NaN:Number(d.get('amount-'+i))};
   }
   const verified=['manual','photo'].includes(item.inputOrigin)||item.ocrRawName===undefined;
   const confirmedName=verified?String(item.inputOrigin==='photo'&&!form.elements.namedItem('name-'+i)?item.name||'':d.get('name-'+i)||'').trim():'';
   const candidate=item.productSuggestion;
   // One product-name candidate is shown. An unclassified AI name stays
   // candidate_match_type='' and cannot be bulk-registered automatically.
   const suggestedName=String(candidate?.newName||candidate?.existingName||
    item.nameCandidate||item.inferredName||item.savedUnknownSuggestion||'').trim();
   const suggestionKind=candidate?.newName||candidate?.existingName?
    (scanMatchProduct(suggestedName,String(d.get('chain')||''))?'existing':
     receiptProductCandidates(suggestedName,String(d.get('chain')||'')).length?'':'new'):'';
   const hasCapacity=!!suggestedName&&window.KurashiProductPackage?.valid(candidate?.packageQuantity,candidate?.packageUnit);
   // Exact product matches used to trigger one record.item.link request per
   // row AFTER record.create. Commit the same match in record.create instead.
   // Preserve an explicit "商品未照合にする" choice and never use AI guesses.
   const chosenProductId=scanResolvedProductId(item);
   const matchedBeforeSave=scanDraft.recordType!=='price_tag'&&!item.manuallyLinked&&
     !chosenProductId?
     scanMatchProduct(verified?confirmedName:item.ocrRawName,
       String(d.get('chain')||'')):'';
   return {
    raw_name:verified?'':String(item.ocrRawName||'').trim(),
    ...(verified&&confirmedName?{non_ocr_name:confirmedName}:{}),
    ...(suggestedName?{product_name_candidate:suggestedName,candidate_match_type:suggestionKind}:{}),
    ...(hasCapacity?{package_quantity_candidate:candidate.packageQuantity,package_unit_candidate:candidate.packageUnit}:{}),
    linked_product_id:scanDraft.recordType!=='price_tag'?
     (chosenProductId||matchedBeforeSave||null):
     String(d.get('product-'+i)||'')||null,
    quantity:scanDraft.recordType==='price_tag'?1:Number(d.get('qty-'+i)),
    line_total_tax_included:String(d.get('amount-'+i)||'').trim()===''?NaN:Number(d.get('amount-'+i)),
   };
  });
  if(pricePayload)lines.forEach((line,i)=>Object.assign(line,pricePayload.items[i]));
  if(direct){
   const missing=lines.findIndex(x=>x.ambiguous||(!x.linked_product_id&&!validProductName(x.product_name)));
   if(missing>=0){formSaveFeedback(form,lines[missing].ambiguous?'同じ名前の商品があります。候補から選択してください。':'商品名を確認してください。',{fieldName:'name-'+activeItems[missing].i});return;}
  }
  const codeOnlyRow=scanDraft.items.findIndex(item=>!item.pendingDeletion&&isUnconfirmedBarcodeLine(item));
  if(codeOnlyRow>=0){
   formSaveFeedback(form,'商品コードだけの明細を確認するか、不要な明細を削除してください。',{row:codeOnlyRow});return;
  }
  const badRow=lines.findIndex((x,i)=>(!x.raw_name&&!x.non_ocr_name&&activeItems[i].item.inputOrigin!=='manual')||
     !Number.isSafeInteger(x.quantity)||x.quantity<1||
     !Number.isSafeInteger(x.line_total_tax_included)||x.line_total_tax_included<0);
  if(badRow>=0){
   const x=lines[badRow],item=activeItems[badRow].item;
   const badName=!x.raw_name&&!x.non_ocr_name&&item.inputOrigin!=='manual';
   const badQty=!Number.isSafeInteger(x.quantity)||x.quantity<1;
   formSaveFeedback(form,'赤い項目を修正してください。',{
    fieldName:(badName?'name-':badQty?'qty-':'amount-')+activeItems[badRow].i
   });return;
  }
  const chain_id=String(d.get('chain')||'');
  const storeName=String(d.get('chain_name')||'').trim();
  const storeError=chain_id==='__new__'?scanStoreNameIssue(storeName):
   !catalogue.chains.some(c=>c.id===chain_id&&(!c.deletedAt||!!scanDraft.recordId&&scanDraft.chainId===c.id))?'店舗を選択':'';
  if(storeError){
   formSaveFeedback(form,storeError,{fieldName:'chain'});return;
  }
  if(!scanValidPurchaseDate(String(d.get('date')||''))){
   formSaveFeedback(form,scanDraft.recordType==='price_tag'?'値札確認日を入力してください。':'購入日を入力してください。',{fieldName:'date'});return;
  }
  const submit=form.querySelector('[type="submit"]');if(!beginSaveButton(submit))return;
  const values={record_type:scanDraft.recordType==='price_tag'?'price_tag':'receipt',chain_id,chain_name:chain_id==='__new__'?storeName:'',
   record_date:String(d.get('date')||''),items:lines,...(direct?{manual_products:true}:{}),...(pricePayload?{receipt_pricing:pricePayload.receipt}:{})};
  const previousGroups=scanDraft.recordId?recordHouseholdIds(allPreviewItems().filter(x=>x.record_id===scanDraft.recordId&&!x.deleted_at)):new Set();
  const stockCandidates=values.record_type==='receipt'?receiptStockCandidates(lines,items,catalogue.products).filter(id=>!previousGroups.has(id)):[];
  const work=scanDraft.recordId?
    window.KurashiLive.updateRecord({...values,record_id:scanDraft.recordId}):
    window.KurashiLive.saveRecord(values);
  work.then(record=>{
   const learnedChain=record?.chain_id||chain_id;
   if(scanDraft?.rawStoreName&&window.KurashiLive.learnStoreAlias)
    void window.KurashiLive.learnStoreAlias({
     chain_id:learnedChain,raw_alias:scanDraft.rawStoreName
    }).catch(err=>console.warn('購入店舗の別名を保存できません',err));
   // OCR names and their product mappings are journaled by GAS together
   // with record.create/update. Do not enqueue one alias request per line.
   const savedId=record?.record_id||scanDraft?.recordId;
   // Product matches are included in record.create; do not queue a second
   // per-line record.item.link pass after saving the same receipt.
   const cleared=resetScan();
   void Promise.resolve(cleared).catch(err=>console.warn('下書きを破棄できませんでした',err)).finally(()=>{
    if(!window.document)return; // The save is complete; the closed session has no UI to update.
    recordDetailId=savedId||null;recordDetailOrigin='list';
    page=recordDetailId?'recordDetail':'list';tab='receipt';
    const hasStockPrompt=promptStockIds(stockCandidates);
    render();
    if(!hasStockPrompt&&window.document?.body) say(direct?'明細を保存しました':values.record_type==='price_tag'?'値札を保存しました':'レシートを保存しました');
   });
  }).catch(err=>{
   restoreSaveButton(submit);
   formSaveFeedback(form,err.message||'保存できませんでした。通信状態を確認してください。');
  });
  return;
 
}

function submitNewStorePicker(form,d){
 const storeName=String(d.get('store_name')||'').trim();
 const issue=scanStoreNameIssue(storeName);
 const field=form.querySelector('#store-picker-search')?.closest('.formfield');
 field?.classList.toggle('ui-field-error',!!issue);
 const hint=field?.querySelector('[data-field-hint="store_name"]');
 if(hint){hint.hidden=!issue;hint.textContent=issue}
 if(issue){form.querySelector('#store-picker-search')?.focus();return}
 chooseStoreFromPicker('__new__',storeName);return;

}

function submitHouseholdItem(form,d){const i=page==='edit'?current():null;saveItem(String(d.get('name')??itemLabel(i)??'').trim(),false,String(d.get('owner')||itemOwner(i)))
}

function submitMasterProduct(form,d){
 if(masterGroupChanging){fieldNotice(form,'日用品への設定を保存中です','master-product-group');return;}
 const name=String(d.get('name')||'').trim();
 const parsed=productPackageValues(d);
 const p=masterProductId?catalogue.products.find(x=>x.id===masterProductId):null;
 if(!p){fieldNotice(form,'商品が見つかりません','master-product-name');return}
 if(!validProductName(name)||!parsed){
  fieldNotice(form,'商品名・内容量・単位を確認してください','master-product-name');return;
 }
 if(hasDuplicateProduct(catalogue.products,name,parsed,{exclude:true,excludeId:p?.id})){
  fieldNotice(form,'同じ商品名・内容量の商品が登録済みです','master-product-name');return;
 }
 const payload=productSavePayload(name,parsed,p);
 const submit=form.querySelector('[type="submit"]');if(!beginSaveButton(submit))return;
 window.KurashiLive.save('product.update',payload).then(()=>{
  masterProductId=null;page='masterProducts';render();
 }).catch(err=>{restoreSaveButton(submit);
  fieldNotice(form,err.message||'商品マスタを保存できませんでした','master-product-name')});
 return;

}

function submitStoreMaster(form,d){
 const chain=catalogue.chains.find(x=>x.id===storeMasterId),name=String(d.get('name')||'').trim();
 if(!chain||!window.KurashiInputValidation.validName(name)){fieldNotice(form,'店舗名を確認してください','store-master-name');return;}
 const button=form.querySelector('[type="submit"]');if(!beginSaveButton(button))return;
 window.KurashiLive.save('store.rename',{chain_id:chain.id,name,previous_name:storeMasterOriginalName}).then(()=>{page='storeMasters';storeMasterId=null;render()}).catch(err=>{restoreSaveButton(button);fieldNotice(form,err.message||'店舗名を保存できませんでした','store-master-name')});return;

}

function submitHouseholdProduct(form,d){
 const name=String(d.get('name')||'').trim(),parsed=productPackageValues(d);
 const quantity=parsed?.quantity,unit=parsed?.unit;
 if(!validProductName(name)||!parsed){fieldNotice(form,'商品名・内容量・単位を確認してください',!name?'new-product-name':'new-product-quantity');return}
 if(hasDuplicateProduct(catalogue.products,name,parsed,{exclude:page==='productEdit',excludeId:editingProductId})){fieldNotice(form,'同じ名前・内容量の商品が既にあります。下の候補から選択してください','new-product-name');return}
 const productQty=quantity,productUnit=unit;
 if(liveMode){
  const p=page==='productEdit'?catalogue.products.find(x=>x.id===editingProductId&&x.householdItemId===selected):null;
  if(page==='productEdit'&&!p){fieldNotice(form,'商品が見つかりません','new-product-name');return}
  const submit=form.querySelector('[type="submit"]');
  if(!beginSaveButton(submit))return;
  const action=p?'product.update':'product.create';
  const payload=productSavePayload(name,parsed,p,selected);
  window.KurashiLive.save(action,payload).then(()=>{
   returnToComparison();
  }).catch(err=>{
   restoreSaveButton(submit);
   fieldNotice(form,err.message||'商品を保存できませんでした','new-product-name');
  });
  return;
 }
 if(page==='productEdit'){const p=catalogue.products.find(x=>x.id===editingProductId&&x.householdItemId===selected);if(!p){fieldNotice(form,'商品が見つかりません','new-product-name');return}Object.assign(p,{name,packageQuantity:productQty,packageUnit:productUnit})}else{catalogue.products.push({id:id(),name,packageQuantity:productQty,packageUnit:productUnit,householdItemId:selected,householdItemOrder:registeredProducts(selected).length+1,aliases:[]})}
 persistCatalogue();returnToComparison();

}

function handleFormSubmit(e){
 e.preventDefault();
 const form=e.target,d=new FormData(form);
 switch(form.id){
  case 'scanProductForm':return submitScanProduct(form,d);
  case 'recordProductCreateForm':return submitRecordProduct(form,d);
  case 'scanConfirmForm':return submitReceiptConfirmation(form,d);
  case 'householdPickerForm':return createHouseholdFromPicker(form.querySelector('[data-act="createHouseholdFromPicker"]'));
   case 'storePickerNewForm':return submitNewStorePicker(form,d);
  case 'itemForm':return submitHouseholdItem(form,d);
  case 'masterProductForm':return submitMasterProduct(form,d);
  case 'storeMasterForm':return submitStoreMaster(form,d);
  case 'productCreateForm':return submitHouseholdProduct(form,d);
 }
}
app.addEventListener('submit',handleFormSubmit);
// Delegated clicks: input controls, list rows, dialogs, and named actions.
function handlePickerClick(el){
if(el.hasAttribute('data-ui-toggle')){
 const wrapper=el.closest('.ui-select'),open=el.getAttribute('aria-expanded')==='true';
 closeAllDropdowns();
 if(!open&&wrapper){const popup=wrapper.querySelector('.ui-menu');if(popup)popup.hidden=false;el.setAttribute('aria-expanded','true')}
 return;
}
if(el.dataset.uiChoice!==undefined&&el.closest('.alias-product-picker-overlay')){
 chooseAliasProduct(el.dataset.uiChoice);return;
}
if(el.dataset.uiChoice!==undefined&&el.closest('.master-group-picker-overlay')){
 chooseMasterGroup(el.dataset.uiChoice);return;
}
if(el.dataset.uiChoice!==undefined&&el.closest('.store-picker-overlay')){
 chooseStoreFromPicker(el.dataset.uiChoice);return;
}
if(el.dataset.uiChoice!==undefined){
 const wrapper=el.closest('.ui-select');if(!wrapper)return;
 const choice=el.dataset.uiChoice;
 const hidden=wrapper.querySelector('input[type="hidden"]');if(hidden){hidden.value=choice;hidden.dispatchEvent(new Event('change',{bubbles:true}))}
 updateDropdownSelection(wrapper,b=>b===el,{labelOption:el});
 closeAllDropdowns();
 wrapper.querySelector('.ui-select-trigger')?.focus();return;
}
}

function handleListClick(el){
if(el.dataset.listEdit){duplicateItemId=null;selected=el.dataset.listEdit;editReturnPage='list';openSwipeId=null;page='edit';render();return}if(el.dataset.listHide){selected=el.dataset.listHide;setOpenSwipe(null);dialog={title:'日用品を削除',message:'日用品リストから削除します。',buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmHide',label:'削除',critical:true}]};render();return}
if(el.dataset.tab){document.activeElement?.blur?.();tab=el.dataset.tab;page='list';openSwipeId=null;menu=false;render();return}if(el.dataset.stock){const i=items.find(x=>x.id===el.dataset.stock);if(!i)return;
 if(liveMode){
   window.KurashiLive.toggleStock(i.id).catch(err=>{
    const cause=err.message==='RECOVERY_REQUIRED'
      ? '前回の保存結果が未確認です。設定から再確認してください。'
      : err.message||'在庫を保存できませんでした';
    inlineActionNotice(document.querySelector('[data-stock="'+i.id+'"]')||el,cause);
   });return}
  i.inStock=!i.inStock;i.version++;persist();render();return}if(el.dataset.open){if(openSwipeId){setOpenSwipe(null);return}listScrollPosition=window.scrollY;document.activeElement?.blur?.();selected=el.dataset.open;page='compare';period=savedPricePeriod(selected);initializeCompare();menu=false;openSwipeId=null;render();return}if(el.dataset.pedit){openSwipeId=null;const p=catalogue.products.find(x=>x.id===el.dataset.pedit);if(p&&p.householdItemId===selected){editingProductId=p.id;page='productEdit';render()}return}
if(el.dataset.premove){openSwipeId=null;
 const p=catalogue.products.find(x=>x.id===el.dataset.premove);
 if(p&&p.householdItemId===selected){dialog={title:'商品の登録解除',message:`「${productTitle(p)}」の登録を解除します。過去の最安値集計対象からも外れます。`,buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmProductUnlink',label:'解除する',critical:true}],pending:{productId:p.id}};renderDialogOnly()}return;
}

if(el.dataset.pick){
 const p=catalogue.products.find(x=>x.id===el.dataset.pick);if(!p)return;
 if(p.householdItemId===selected){inlineActionNotice(el,'この商品は登録済みです');return}
 if(p.householdItemId){
  dialog={title:'商品の登録先変更',message:'過去の最安値の集計先も変わります。',buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmProductMove',label:'変更する',primary:true}],pending:{productId:p.id,fromId:p.householdItemId}};
  renderDialogOnly();return;
 }
 if(liveMode){
  saveProductHouseholdAssignment(p,selected)
   .then(()=>{returnToComparison()})
   .catch(err=>inlineActionNotice(el,err.message||'登録先を保存できませんでした'));
 }else{setProductGroup(p,selected);returnToComparison()}
 return;
}
 return false; // No terminal action in this group.
}

function confirmSimilarHousehold(p){
 if(!p||page!==p.page)return;
 if(p.origin==='form'){
  if(selected!==p.selected||!['add','edit'].includes(page))return;
  const typed=document.getElementById('itemForm')?.querySelector('#name')?.value;
  if(typeof typed!=='string'||typed.trim()!==p.name||ownerFromForm('itemForm')!==p.owner)return;
  saveItem(p.name,true,p.owner);
 }else if(p.origin==='picker'){
  if(!masterGroupPickerOpen||householdPickerContext!==p.context||masterGroupQuery.trim()!==p.name||ownerFromForm('householdPickerForm')!==p.owner)return;
  createHouseholdFromPicker(app.querySelector('.master-group-picker-overlay [data-act="createHouseholdFromPicker"]'),true);
 }
}
function handleDialogClick(el){
 if(dialog?.pending?.similarProductForm&&['cancel','confirmSimilarProduct'].includes(el.dataset.dialog)){
  const pending=dialog.pending,confirmed=el.dataset.dialog==='confirmSimilarProduct';
  dialog=null;renderDialogOnly();
  const form=document.getElementById(pending.similarProductForm);
  if(confirmed&&form){
   const data=new FormData(form);
   if(String(data.get('name')||'').trim()!==pending.similarProductName||
      JSON.stringify(productPackageValues(data))!==JSON.stringify(pending.similarProductCapacity))return;
   if(form.id==='recordProductCreateForm')submitRecordProduct(form,data,true);
   else if(form.id==='scanProductForm')submitScanProduct(form,data,true);
  }
  return;
 }
 if(dialog?.pending?.similarHousehold&&['cancel','confirmSimilarHousehold'].includes(el.dataset.dialog)){
  const pending=dialog.pending.similarHousehold,confirmed=el.dataset.dialog==='confirmSimilarHousehold';
  dialog=null;renderDialogOnly();
  if(confirmed)confirmSimilarHousehold(pending);
  return;
 }
if(el.dataset.dialog==='cancel'&&dialog?.pending?.pendingOpsSignature){
  window.KurashiLive.endPendingOperationReview();dialog=null;renderDialogOnly();return;
 }if(el.dataset.dialog==='cancel'&&(dialog?.title==='店舗を削除'||dialog?.title==='商品の登録先変更'||dialog?.title==='変更を破棄しますか？'||dialog?.title==='比較単位について'||dialog?.title==='日用品への設定を変更しますか？'||dialog?.title==='日用品への設定を解除しますか？'||dialog?.title==='読み取り名の紐付けを変更しますか？'||dialog?.title==='読み取り名の紐付けを解除しますか？'||dialog?.title==='下書きに保存しますか？'||dialog?.title==='下書きがあります'||dialog?.title==='読み取り途中の内容を破棄しますか？'||dialog?.title==='読み取り結果を写真解析の結果に置き換えますか？')){dialog=null;renderDialogOnly();return}const action=el.dataset.dialog,p=dialog?.pending;dialog=null;


if(action==='confirmStoreDelete'&&p?.chainId){renderDialogOnly();window.KurashiLive.save('store.delete',{chain_id:p.chainId}).then(()=>{page='storeMasters';storeMasterId=null;render()}).catch(err=>inlineActionNotice(document.getElementById('storeMasterForm'),err.message||'店舗を削除できませんでした'));return;}

if(action==='confirmRecordBulk'&&p?.bulkReceiptId&&Array.isArray(p.itemIds)){
  renderDialogOnly();
  if(recordBulkSaving)return;
  const prior=recordHouseholdIds(allPreviewItems().filter(x=>x.record_id===p.bulkReceiptId&&!x.deleted_at));
  recordBulkSaving=true;
  window.KurashiLive.bulkRegisterReceiptProducts(p.bulkReceiptId,p.itemIds)
   .then(()=>{recordBulkSaving=false;if(page==='recordDetail'){promptStockIds([...recordHouseholdIds(allPreviewItems().filter(x=>x.record_id===p.bulkReceiptId&&!x.deleted_at))].filter(id=>!prior.has(id)));render();}})
   .catch(err=>{recordBulkSaving=false;
    inlineActionNotice(document.querySelector('.detail-record-info'),
     err.message||'商品候補を登録できませんでした');
   });
  return;
 }
 if(action==='confirmAliasLink'&&p&&Object.prototype.hasOwnProperty.call(p,'productId')){
 const alias=(catalogue.receiptNameMappings||[]).find(x=>x.receiptNameId===p.receiptNameId);
 if(!alias||String(alias.receiptNameId).startsWith('local-')||page!=='aliasManage'||aliasLinkSaving)return;
 if(p.productId&&!catalogue.products.some(x=>x.id===p.productId&&!String(x.id).startsWith('local-')))return;
 renderDialogOnly(); // Dismiss confirmation without destroying current search focus.
 aliasLinkSaving=true;
 window.KurashiLive.linkAlias(alias.receiptNameId,p.productId||null)
  .then(()=>{if(page==='aliasManage'&&!aliasPickerId)render();})
  .catch(err=>{
   if(page==='aliasManage')inlineActionNotice(document.getElementById('alias-results'),
    err.message||'読み取り名の紐付けを保存できませんでした');
  }).finally(()=>{aliasLinkSaving=false;});
 return;
}
if(action==='confirmMasterGroupChange'&&p&&Object.prototype.hasOwnProperty.call(p,'groupId')){
 const product=catalogue.products.find(x=>x.id===currentHouseholdProductId(p.productId));
 if(!product||(!p.receiptContext&&(page!=='masterProductEdit'||masterProductId!==p.productId))||(p.receiptContext&&!['recordDetail','recordProduct','recordScan','masterProducts'].includes(page)))return;
 renderDialogOnly(); // Dismiss confirmation, keeping the edited form DOM unchanged.
 if(masterGroupChanging)return;
 masterGroupChanging=true;
 const originalGroup=product.householdItemId;
 const form=document.getElementById('masterProductForm');
 const saveButton=form?.querySelector('[type="submit"]');
 if(saveButton)saveButton.disabled=true;
 saveProductHouseholdAssignment(product,p.groupId||null).then(()=>{
  if(p.receiptContext&&['recordDetail','recordProduct'].includes(page)){const line=recordProductLine()||allPreviewItems().find(x=>x.record_id===recordDetailId&&currentHouseholdProductId(x.linked_product_id)===currentHouseholdProductId(product.id)&&!x.deleted_at);if(line&&p.groupId&&originalGroup!==p.groupId)promptStockForSavedLine(line,p.groupId);render();}
  else if(p.receiptContext&&['recordScan','masterProducts'].includes(page))render();
 else if(page==='masterProductEdit'&&masterProductId===p.productId)setMasterGroupField(p.groupId);
 }).catch(err=>{
  if(p.receiptContext)say(err.message||'日用品への設定を変更できませんでした');
  else if(page==='masterProductEdit'&&masterProductId===p.productId)
   fieldNotice(document.getElementById('masterProductForm'),
    err.message||'日用品への設定を変更できませんでした','master-product-group');
 }).finally(()=>{
  masterGroupChanging=false;
  restoreSaveButton(saveButton,{connectedOnly:true});
 });
 return;
}
if(action==='confirmProductUnlink'&&p){
 const product=catalogue.products.find(x=>x.id===p.productId);
 if(product&&product.householdItemId===selected){
  if(liveMode){
   saveProductHouseholdAssignment(product,null)
    .then(()=>{openSwipeId=null;render()})
    .catch(err=>inlineActionNotice(document.querySelector('.comparison-list'),err.message||'解除できませんでした'));
   return;
  }
  setProductGroup(product,null);
 }
 openSwipeId=null;render();return;
}
if(action==='confirmProductMove'&&p){
 renderDialogOnly();
 const product=catalogue.products.find(x=>x.id===p.productId);
 if(product&&product.householdItemId===p.fromId){
  if(liveMode){
   saveProductHouseholdAssignment(product,selected)
    .then(()=>{returnToComparison()})
    .catch(err=>inlineActionNotice(document.getElementById('productCreateForm')||document.querySelector('.comparison-list'),err.message||'登録先を変更できませんでした'));
   return;
  }
  setProductGroup(product,selected);
 }
 returnToComparison();return;
}
if(action==='confirmPricingDropLine'&&p?.pricingLineKey&&scanDraft?.pricing&&scanDraft.source!=='edit'){
 const index=scanDraft.items.findIndex(i=>i.linePricing?.lineKey===p.pricingLineKey);if(index<0){renderDialogOnly();return;}
 scanDraft.items.splice(index,1);
 for(const g of scanDraft.pricing.groupDiscounts||[])if(g.lineKeys?.includes(p.pricingLineKey)){g.lineKeys=null;g.taxAmounts=null;}
 window.KurashiReceiptReview.refreshPricing(scanDraft);saveScanDraft();render();return;
}
if(action==='confirmChatGptRebuild'&&p?.rebuild){
 try{
  const previous=scanDraft;
  scanDraft=makeChatGptReceiptRebuildDraft(scanDraft,p.rebuild);
  
  scanAiChanges=scanAiDiff(previous,scanDraft);
  scanNewStoreMode=!scanDraft.chainId&&!!scanDraft.chainName;
  scanAutolinkUnmatched();
  saveScanDraft();
  scanAssistMessage=scanDraft.items.length+'件の明細に置き換えました。';
  scanStatus='';
  page='recordScan';render();
 }catch(err){renderDialogOnly();say(err.message||'再解析結果を適用できませんでした');}
 return;
}
if(action==='confirmBlockedProductResolve'&&liveMode&&p&&
 Object.prototype.hasOwnProperty.call(p,'productId')){
 renderDialogOnly();
 window.KurashiLive.resolveBlockedProduct(p.productId)
  .then(()=>{if(tab==='settings'&&page==='list')render();})
  .catch(err=>inlineActionNotice(document.querySelector('.settings-product-recovery')||
   document.querySelector('#settings-sync-status'),err.message||'修復できませんでした'));
 return;
}
if(action==='confirmDiscardPendingOperations'&&liveMode&&p?.pendingOpsSignature){
  renderDialogOnly();
  window.KurashiLive.discardPendingOperations(p.pendingOpsSignature).then(()=>{
   if(tab==='settings'&&page==='list')render();
   say('この端末の未反映操作を破棄しました');
  }).catch(err=>{
   window.KurashiLive.endPendingOperationReview();
   inlineActionNotice(document.querySelector('.settings-overview-section')||
    document.querySelector('#settings-sync-status'),err.message||'未反映操作を破棄できませんでした');
  });
  return;
 }
 if(action==='confirmDiscardBlockedReceipt'&&liveMode){
 renderDialogOnly();
 window.KurashiLive.discardBlockedReceipt().then(()=>{
  if(tab==='settings'&&page==='list')render();
  say('保留した操作を取り消しました');
 }).catch(e=>inlineActionNotice(document.querySelector('.settings-conflict-recovery')||
  document.querySelector('#settings-sync-status'),e.message||'操作を取り消せませんでした'));
 return;
}
if(action==='confirmRecordDelete'&&p?.recordId){
 window.KurashiLive.deleteRecord(p.recordId).then(()=>{
  page='list';tab='receipt';recordDetailId=null;render();
 }).catch(e=>say(e.message||'記録を削除できませんでした'));
 return;
}
if(action==='confirmReplaceDraft'&&p?.kind){
 openRecordEntry(p.kind,p.recordId||null);
 renderDialogOnly();return;
}
if(action==='saveScanDraftAndExit'){void leaveScanAsDraft();return}
if(action==='discardScan'){resetScan();page='list';tab='receipt';render();return}
if(action==='discardChanges'){goBack();return}if(action==='confirmHide'){if(liveMode){const i=current();if(i)
   window.KurashiLive.save('item.update',{household_item_id:i.id,version:i.version,is_hidden:true})
   .then(()=>{page='list';openSwipeId=null;render()})
   .catch(err=>inlineActionNotice(document.querySelector('[data-list-hide="'+i.id+'"]'),err.message||'削除できませんでした'));
   render();return}
 current().hidden=true;current().version++;persist();page='list';openSwipeId=null}if(action==='resetYes'){items=makeSeed();catalogue=sampleCatalogue();previewRecords={records:[],record_items:[]};localStorage.removeItem(previewRecordsKey);persist();persistCatalogue();page='list';tab='items'}render();return
}

function handleRecoveryClick(action,el){
if(action==='pendingOperationsReview'&&liveMode){
  const review=window.KurashiLive.beginPendingOperationReview();
  if(!review){window.KurashiLive.endPendingOperationReview();inlineActionNotice(el,'未反映の操作はありません');return;}
  const inProgress=window.KurashiLive.state().syncing;
  dialog={title:'未反映の操作を破棄しますか？',
   message:'この端末の未反映操作'+review.count+'件をすべて破棄します。\n'+
    '【破棄する内容】\n'+review.text+'\n'+review.warning+'\n'+
    '破棄した内容は元に戻せません。',
   buttons:inProgress?[{id:'cancel',label:'同期中のため戻る'}]:
    [{id:'cancel',label:'キャンセル'},{id:'confirmDiscardPendingOperations',label:'すべて破棄',critical:true}],
   pending:{pendingOpsSignature:review.signature}};
  renderDialogOnly();return;
 }
 if(action==='blockedProductCopy'&&liveMode){
 const problem=window.KurashiLive.blockedProductChange?.();
 if(!problem){inlineActionNotice(el,'保留した操作が見つかりません');return}
 navigator.clipboard.writeText(problem.text)
  .then(()=>say('保留した操作内容をコピーしました'))
  .catch(()=>inlineActionNotice(el,'コピーできませんでした'));
 return;
}
if(action==='blockedProductRefresh'&&liveMode){
 window.KurashiLive.refreshBlockedProducts().then(()=>render())
  .catch(err=>inlineActionNotice(document.querySelector('.settings-product-recovery'),
    err.message||'最新の商品一覧を取得できませんでした'));
 return;
}
if(action==='blockedProductResolve'&&liveMode){
 const problem=window.KurashiLive.blockedProductChange?.();
 if(!problem){inlineActionNotice(el,'保留した操作が見つかりません');return}
 const productId=String(document.querySelector('[name="blockedProductId"]')?.value||'');
 if(!productId&&!problem.canUnlink){
  inlineActionNotice(document.querySelector('.settings-product-recovery'),'登録済み商品を選択してください');return;
 }
 dialog={title:'保留した操作を修復しますか？',
  message:productId?'選択した登録商品へ紐付け直して、未反映の操作を順番に送信します。':
   '商品との紐付けだけを解除し、レシートの明細や金額は残して同期を再開します。',
  buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmBlockedProductResolve',label:'修復して再開',primary:true}],
  pending:{productId}};
 renderDialogOnly();return;
}
if(action==='blockedReceiptCopy'&&liveMode){
 const change=window.KurashiLive.blockedReceiptChange?.();
 if(!change||change.kind!=='edit'){inlineActionNotice(el,'保留した編集が見つかりません');return}
 navigator.clipboard.writeText(change.text)
  .then(()=>say('保留した編集内容をコピーしました'))
  .catch(()=>inlineActionNotice(el,'コピーできませんでした'));
 return;
}
if(action==='blockedReceiptDiscard'&&liveMode){
 if(!window.KurashiLive.blockedReceiptChange?.()){inlineActionNotice(el,'保留した操作が見つかりません');return}
 dialog={title:'保留した操作を取り消しますか？',
  message:'この端末の未反映の編集・削除操作は消えます。必要な編集内容は、先にコピーして保管してください。取り消した後、他の端末が保存した最新の記録を読み込みます。',
  buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmDiscardBlockedReceipt',label:'操作を取り消す',critical:true}]};
 render();return;
}
 return false; // No terminal action in this group.
}

function handleNavigationClick(action,el){
if(action==='newItemProduct'){
 if(page!=='list'||tab!=='items')return;
 const itemId=window.KurashiLive?.resolveHouseholdItemId?.(el.dataset.itemId)||el.dataset.itemId;
 if(!items.some(i=>i.id===itemId&&!i.hidden))return;
 dismissActionSnackbar({advance:false});
 handleListClick({dataset:{open:itemId}});
 return;
}
if(action==='scrollTop'){if(!dialog&&!app.querySelector('.sheet-back')){cancelNavigationScroll();setPageScroll(0);}return;}
if(action==='restoreItem'||action==='showExistingItem'){
 const item=items.find(i=>i.id===duplicateItemId);
 const form=document.getElementById('itemForm');
 const typed=form?.querySelector('#name')?.value||'';
 if(!item||norm(item.name)!==norm(typed)||itemOwner(item)!==ownerFromForm('itemForm')||(action==='restoreItem')!==Boolean(item.hidden)){duplicateItemId=null;form?.querySelector('#item-duplicate-notice')?.replaceChildren();return}
 if(action==='restoreItem'){if(liveMode){
  window.KurashiLive.save('item.update',{household_item_id:item.id,version:item.version,is_hidden:false})
   .then(()=>revealItem(items.find(i=>i.id===item.id)||item))
   .catch(err=>fieldNotice(document.getElementById('itemForm'),err.message||'戻せませんでした','name'));
  return;
 }item.hidden=false;item.version=(item.version||0)+1}
 revealItem(item);return;
}
if(action==='back'){if(page==='recordChatGpt'&&(aiImportBusy||dialog))return;if(masterGroupPickerOpen){closeMasterGroupPicker();return}if(recordProductItemId){closeRecordProductPicker();return}if(aliasPickerId){closeAliasProductPicker();return}if(masterGroupPickerOpen){closeMasterGroupPicker();return}if(storePickerTarget){closeStorePicker();return}back();return}
if(action==='aliasMore'){aliasVisibleLimit+=100;updateResultRegion('alias-results',aliasManageRows);return}
if(action==='aliasPickerOpen'){openAliasProductPicker(el.dataset.aliasId);return}
if(action==='createHouseholdFromPicker'){createHouseholdFromPicker(el);return;}
if(action==='masterGroupPickerOpen'){openMasterGroupPicker();return}
if(action==='confirmReceiptStock'){confirmReceiptStock();return;}
 if(action==='receiptHouseholdLink'){if(activeActionSnack?.kind==='household')dismissActionSnackbar({advance:false});openMasterGroupPicker(el.dataset.productId);return}
if(action==='storePickerOpen'){openStorePicker();return}
if(action==='add'){listScrollPosition=window.scrollY;duplicateItemId=null;selected=null;menu=false;openSwipeId=null;page='add'}if(action==='menu'){menu=!menu}if(['edit','products'].includes(action)){menu=false;editReturnPage=page;page=action}
if(action==='productPick'){pickQuery='';openSwipeId=null;page=action}
if(action==='productCreate'){
 productCreateOrigin=page==='productPick'?'productPick':'compare';
 document.activeElement?.blur?.(); // dismiss search keyboard before leaving picker
 page='productCreate';openSwipeId=null;
}
if(action==='shopToggle'){const basis=commonComparisonBasis(registeredProducts(selected));if(!basis)return;shopExpanded=!shopExpanded;if(!shopExpanded)compareQuantity=null;else if(!convertQuantity(1,compareUnit,basis[0]))compareUnit=basis[0];render();return}
if(action==='hide'){menu=false;dialog={title:'日用品を削除',message:'日用品リストから削除します',buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmHide',label:'削除',primary:true}]}}if(action==='receiptScan'){
 beginRecordEntry('photo');return;
}
 return false; // No terminal action in this group.
}

function handleReceiptAiClick(action,el){
if(action==='chatGptAssist'){
 if(!canUseReceiptAi(scanDraft))return;
 syncScanReview();saveScanDraft();chatGptError='';
 page='recordChatGpt';render();return;
}
if(action==='chatGptCopyPhotos'){transferReceiptPhotos();return;}
if(action==='chatGptCopyPrompt'){
 const parser=window.KurashiReceiptImport;
 try{
  if(!canUseReceiptAi(scanDraft)||!parser)throw Error('読み取り結果を確認してください');
  const prompt=receiptAiPrompt();
  navigator.clipboard.writeText(prompt)
   .then(()=>say('コピーしました'))
   .catch(()=>say('コピーできませんでした'));
 }catch(e){say(e.message||'指示文を作成できませんでした');}
 return;
}
if(action==='chatGptImport'){
 if(aiImportBusy||dialog||!document.getElementById('chatgpt-input')?.value.trim())return;
 aiImportBusy=true;setAiImportLocked(true);
 const parser=window.KurashiReceiptImport;
 try{
  if(!canUseReceiptAi(scanDraft))throw Error('先に写真を読み取ってください');
  if(!parser)throw Error('補助解析機能を読み込めません');
  const source=document.getElementById('chatgpt-input')?.value||'';
  const response=(pricingCapability()||scanDraft.pricingRequired)?parser.parseChatGptPricingResponse(source,pricingAiReference(scanDraft)):
   parser.parseChatGptOcrResponse(source);
  if(scanDraft.source==='chatgpt-rebuild'&&response.version!==parser.PRICING_REBUILD_VERSION)
   throw Error('写真から再解析する形式を使用してください');
  if(response.version===parser.REBUILD_VERSION||response.version===parser.PRICING_REBUILD_VERSION){
   const draft=makeChatGptReceiptRebuildDraft(scanDraft,response);
   const values=draft.items.map(x=>x.amount).filter(Number.isSafeInteger);
   const sum=values.length===draft.items.length?
    values.reduce((a,b)=>a+b,0):null;
   const mismatch=draft.pricingRequired?window.KurashiReceiptReview.calculatePricing(draft).status!=='calculated':draft.total!==null&&sum!==null&&draft.total!==sum;
   dialog={title:'読み取り結果を写真解析の結果に置き換えますか？',
    message:'現在の読み取り'+scanDraft.items.length+'行を採用せず、生成AIが写真から抽出した'+
     draft.items.length+'行に置き換えます。商品マスタや読み取り名の管理には自動登録しません。'+
     (mismatch?'解析した明細金額と印字合計が一致していません。':'')+
     '保存前に写真の全明細と数量・金額を確認してください。',
    buttons:[{id:'cancel',label:'元の読み取り結果を維持する'},
     {id:'confirmChatGptRebuild',label:'写真解析'+draft.items.length+'行に置き換える',primary:true}],
    pending:{rebuild:response}};
   renderDialogOnly();return;
  }
  const previous=scanDraft;
  scanDraft=response.pricingInput?makePricingAiDraft(scanDraft,response):applyChatGptOcrAssistance(scanDraft,response);
  scanAiChanges=scanAiDiff(previous,scanDraft);
  scanNewStoreMode=!scanDraft.chainId&&!!scanDraft.chainName;
  saveScanDraft();
  scanAssistMessage=scanAiChanges.length?'生成AIの解析結果を取り込みました。':'解析結果に変更はありませんでした。';
  scanStatus='';
  page='recordScan';render();
 }catch(e){
  const reason=String(e?.message||e);
  const readable=reason.startsWith('PRICING_')?'価格情報の形式を確認してください。最新の指示文で再解析してください。':reason==='INVALID_READABLE_RECEIPT'?'取込用の定型文を確認してください。':reason==='INVALID_OCR_ASSIST_ITEM'?
   '読み取り結果の形式が不正です。読み取り名や商品名候補に余分な情報がないか確認してください。':
   reason==='INVALID_OCR_ASSIST_FORMAT'||reason==='INVALID_REBUILD_FORMAT'||
    reason==='INVALID_OCR_RESPONSE_VERSION'?
   '解析結果の形式が異なります。最新の指示文をコピーして解析し直してください。':
   reason==='ASSIST_JSON_BLOCK_REQUIRED'||reason==='ASSIST_JSON_FIRST_REQUIRED'?
   '取込用の定型文を貼り付けてください。':
   reason;
  chatGptError='解析結果を取り込めません：'+readable;
  const el=document.getElementById('chatgpt-error');if(el)el.textContent=chatGptError;
 }finally{aiImportBusy=false;if(page==='recordChatGpt')setAiImportLocked(!!dialog);}
 return;
}
 return false; // No terminal action in this group.
}

function handleRecordClick(action,el){
if(action==='detailAll'){recordListScrollPosition=window.scrollY;page='detailAll';tab='receipt';render();return;}
if(action==='resumeScanDraft'){
 scanDraftWrites.catch(()=>{}).then(()=>Promise.all([window.KurashiLive.loadReceiptDraft(),window.KurashiLive.loadReceiptScanPhotos()])).then(([draft,photos])=>{
  if(!draft&&!photos.length)return;
  resetScan({keepDraft:true});scanDraft=draft;scanPhotos=photos;scanPhotoRecoveryAvailable=photos.length>0;
  scanDraftAvailable=!!draft;scanDraftKind=draft?.recordType||'receipt';
  scanNewStoreMode=!!draft&&!draft.chainId&&!!draft.chainName;
  scanStatus=draft?'下書きを再開しました。':'';
  scanReadFailed=!draft&&photos.length>0;
  scanError=scanReadFailed?'保存した写真から読み取りを再開できます。':'';
  page='recordScan';render();
 }).catch(e=>say(e?.message||'下書きを再開できません'));return;
}
if(action==='scanAddPhotos'){
 if(!scanBusy&&!scanDraft)openReceiptPhotoPicker(document.getElementById('scan-add-picker'));return;
}
if(action==='recordBulkPreview'&&page==='recordDetail'&&!recordBulkSaving){
 const receiptId=window.KurashiLive.resolveRecordId(recordDetailId);
 const candidates=window.KurashiLive.previewBulkReceiptProducts(receiptId);
 if(!candidates.length)return;
 const names=candidates.map(row=>row.proposed_name+
  '（'+(row.action==='existing'?'既存':row.action==='reuse'?'同一商品':'新規')+'・'+(row.package_quantity!=null?row.package_quantity+row.package_unit:'内容量未設定')+'）');
 dialog={title:'商品名候補をまとめて登録しますか？',
  message:names.join('\n'),
  buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmRecordBulk',label:'まとめて登録'}],
  pending:{bulkReceiptId:receiptId,itemIds:candidates.map(x=>x.record_item_id)}};
 renderDialogOnly();return;
}
if(action==='recordProductOpen'){
 openRecordProductPicker(el.dataset.recordItemId);return;
}
if(action==='recordProductChoose'){linkSavedRecordProduct(el.dataset.productId);return;}
if(action==='recordProductUnlink'){linkSavedRecordProduct(null);return;}
if(action==='recordDetail'){
 recordDetailOrigin=page==='detailAll'?'detailAll':'list';
 if(page==='detailAll')detailAllScrollPosition=window.scrollY;else recordListScrollPosition=window.scrollY;
 recordDetailId=el.dataset.recordId;
 page='recordDetail';render();return;
}
if(action==='recordEdit'){
 const r=allPreviewRecords().find(x=>x.record_id===recordDetailId);
 if(!r||!liveMode)return;
 if(r.record_id.startsWith('local-')){say('同期が完了してから編集できます');return;}
 beginRecordEntry('edit',r.record_id);return;
}
if(action==='recordDelete'){
 dialog={title:allPreviewRecords().find(r=>r.record_id===recordDetailId)?.record_type==='price_tag'?'この値札を削除しますか？':'このレシートを削除しますか？',
  message:'削除すると明細一覧と価格比較から除外されます。',
  buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmRecordDelete',label:'削除する',critical:true}],
  pending:{recordId:recordDetailId}};
 renderDialogOnly();return;
}
if(action==='scanPickExisting'){
 if(!liveMode||!scanDraft)return;
 syncScanReview();saveScanDraft();
 scanProductRow=Number(el.dataset.scanRow);
 const item=scanDraft.items[scanProductRow];
 scanExistingQuery=catalogue.products.find(p=>p.id===scanResolvedProductId(item))?.name||item?.productSuggestion?.newName||item?.productSuggestion?.existingName||item?.nameCandidate||item?.name||'';
 scanReturnScrollY=window.scrollY;
 page='scanExistingProduct';render();return;
}

if(action==='scanUnlinkProduct'){
 if(!scanDraft||page!=='scanExistingProduct')return;
 const item=scanDraft.items[scanProductRow];if(!item)return;
 
 item.productId='';item.manuallyLinked=true;item.autoLinked=false;
 saveScanDraft();page='recordScan';scanExistingQuery='';scanProductRow=null;render();return;
}
if(action==='scanExistingToNew'){
 if(!scanDraft)return;
 page='scanProduct';render();return;
}
 return false; // No terminal action in this group.
}

function handleMasterClick(action,el){
if(action==='aliasManage'){aliasQuery='';aliasVisibleLimit=100;aliasPickerId=null;tab='settings';page='aliasManage';render();return;}
if(action==='storeMasterDelete'){const c=catalogue.chains.find(x=>x.id===storeMasterId&&!x.deletedAt);if(!c)return;dialog={title:'店舗を削除',message:'店舗「'+c.name+'」を選択対象から削除します。過去の購入履歴・価格記録は残ります。',buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmStoreDelete',label:'削除'}],pending:{chainId:c.id}};renderDialogOnly();return;}
if(action==='storeMasters'){storeMasterQuery='';storeMasterId=null;tab='settings';page='storeMasters';render();return;}
if(action==='storeMasterEdit'){storeMasterId=el.dataset.chainId;storeMasterOriginalName=catalogue.chains.find(c=>c.id===storeMasterId)?.name||'';page='storeMasterEdit';render();return;}
if(action==='masterProducts'){masterQuery='';masterProductId=null;tab='settings';page='masterProducts';render();return;}
if(action==='masterProductEdit'){
 const p=catalogue.products.find(x=>x.id===el.dataset.productId);
 if(!p)return;masterProductId=p.id;page='masterProductEdit';render();return;
}
 return false; // No terminal action in this group.
}

function handleScanClick(action,el){
 if(action==='manualChooseProduct'){
  if(page!=='recordScan'||!manualProductEntry())return;
  const i=Number(el.closest('[data-manual-product-row]')?.dataset.manualProductRow),item=scanDraft.items[i];
  const product=catalogue.products.find(p=>p.id===el.dataset.productId),input=document.getElementById('scan-name-'+i);
  if(!item||!product||!input)return;
  item.name=productTitle(product);item.productId=product.id;item.manuallyLinked=true;input.value=item.name;
  updateResultRegion('manual-product-results-'+i,()=> '');
  syncScanReview();saveScanDraft();refreshScanTotalUI();return;
 }
if(action==='scanChooseExisting'){
 if(page!=='scanExistingProduct'||!scanDraft)return;
 const product=catalogue.products.find(p=>p.id===el.dataset.productId);
 if(!product)return;
 if(scanDraft.items[scanProductRow]){
  
  scanDraft.items[scanProductRow].productId=product.id;
  scanDraft.items[scanProductRow].manuallyLinked=true;scanDraft.items[scanProductRow].autoLinked=false;
  
  learnConfirmedReceiptLine(scanDraft.items[scanProductRow],scanDraft.chainId);
  saveScanDraft();page='recordScan';scanExistingQuery='';render();offerHouseholdSetup(product.id);
 }
 return;
}
if(action==='scanStart'){void runReceiptScan();return}
if(action==='scanRestartApp'&&scanBusy&&scanResumeStalled){window.location.reload();return}
if(action==='scanOpenPhoto'){openScanViewer(Number(el.dataset.scanRow));return}
if(action==='scanOpenCurrentPhoto'){
 if(page==='recordScan'&&scanDraft?.source==='ocr'&&scanPhotos.length)
  openScanViewer(Math.max(0,Math.min(scanIndex,scanPhotos.length-1)));
 return;
}
if(action==='scanRemovePhoto'){
 if(scanBusy)return;
 const index=Number(el.dataset.scanRow);
 if(!Number.isInteger(index)||index<0||index>=scanPhotos.length)return;
 const removed=scanPhotos.splice(index,1)[0];releaseScanThumbnail(removed);
 if(!scanPhotos.length){
  // Keep the OCR screen open with one empty-state message and a
  // usable picker button. Do not navigate away after clearing one photo.
  resetScan();page='recordScan';render();return;
 }
 scanIndex=Math.max(0,Math.min(scanIndex,scanPhotos.length-1));
 saveScanPhotos().catch(()=>{});
 scanDraft=null;scanToken++;scanAiChanges=[];scanAssistMessage='';scanStatus='';scanError='';scanReadFailed=false;
 render();return;
}
if(action==='scanPricingDropLine'&&scanDraft?.pricing&&scanDraft.source!=='edit'){
 syncScanReview();const index=Number(el.dataset.scanRow),row=scanDraft.items[index];if(!row||!Number.isInteger(index))return;
 dialog={title:'誤読み取りの明細を削除',message:'レシートに印字されていない明細だけを削除します。実際の購入品を登録しない場合は登録対象外にしてください。',buttons:[{id:'cancel',label:'キャンセル'},{id:'confirmPricingDropLine',label:'削除する',critical:true}],pending:{pricingLineKey:row.linePricing?.lineKey}};renderDialogOnly();return;
}
if(action==='scanPricingStart'&&scanDraft?.pricingRequired&&!scanDraft.pricing){
 syncScanReview();startManualPricing(scanDraft);saveScanDraft();render();document.querySelector('.pricing-receipt-editor')?.setAttribute('open','');return;
}
if(['scanPricingAdd','scanPricingRemove','scanPricingNone'].includes(action)&&scanDraft?.pricing){
 syncScanReview();const kind=el.dataset.pricingKind,p=scanDraft.pricing;
 if(!['printedTaxes','printedSubtotals','groupDiscounts'].includes(kind))return;
 if(action==='scanPricingNone'&&p[kind]===null)p[kind]=[];
 else if(action==='scanPricingRemove'&&Array.isArray(p[kind])){const i=Number(el.dataset.pricingIndex);if(Number.isInteger(i)&&i>=0&&i<p[kind].length)p[kind].splice(i,1);}
 else if(action==='scanPricingAdd'){
  if((p[kind]?.length||0)>=100)return;
  if(!p[kind])p[kind]=[];
  const basis=['included','excluded'].includes(p.taxBasis)?p.taxBasis:null;
  if(kind==='printedTaxes')p[kind].push({taxBasis:basis,taxRate:null,amount:null});
  else if(kind==='printedSubtotals')p[kind].push({taxBasis:basis,taxRate:null,taxCategory:null,phase:null,amount:null,count:null});
  else p[kind].push({key:'discount-'+id(),taxBasis:basis,amount:null,lineKeys:null,taxAmounts:null});
 }
 window.KurashiReceiptReview.refreshPricing(scanDraft);saveScanDraft();render();document.querySelector('.pricing-receipt-editor')?.setAttribute('open','');return;
}
if(action==='scanRemoveItem'&&scanDraft){
 syncScanReview();
 const index=Number(el.dataset.scanRow);
 if(!Number.isInteger(index)||!scanDraft.items[index]||scanDraft.items[index].pendingDeletion)return;
 scanDraft.items[index].pendingDeletion=true;
 if(scanDraft.pricing)window.KurashiReceiptReview.refreshPricing(scanDraft);
 saveScanDraft();render();return;
}
if(action==='scanRestoreItem'&&scanDraft){
 syncScanReview();
 const index=Number(el.dataset.scanRow);
 if(!Number.isInteger(index)||!scanDraft.items[index]?.pendingDeletion)return;
 delete scanDraft.items[index].pendingDeletion;
 if(scanDraft.pricing)window.KurashiReceiptReview.refreshPricing(scanDraft);
 saveScanDraft();render();return;
}
if(action==='scanSaveDraft'){void leaveScanAsDraft();return}
if(action==='scanAddItem'&&scanDraft){
 syncScanReview();
 if(scanDraft.items.length>=100){say('明細は100件までです');return;}
 scanDraft.items.push({name:'',inputOrigin:'manual',quantity:1,quantityUncertain:false,amount:'',productId:'',issues:[],...(scanDraft.pricing?{linePricing:newPricingLine('line-'+id(),1,['included','excluded'].includes(scanDraft.taxBasis)?scanDraft.taxBasis:null)}:{})});
 saveScanDraft();render();return;
}
 return false; // No terminal action in this group.
}

function handleRemainingClick(action,el){
if(action==='newReceipt'||action==='newShelf'){beginRecordEntry(action==='newReceipt'?'receipt':'price_tag');return}
if(action==='prevMonth'||action==='nextMonth'){
 const [year,month]=budgetMonth.split('-').map(Number);const d=new Date(year,month-1+(action==='prevMonth'?-1:1),1);
 budgetMonth=[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0')].join('-');render();return;
}
if(liveMode&&action==='retryLive'){window.KurashiLive.retry().catch(err=>inlineActionNotice(el,err.message||'再確認できませんでした'));return}
if(action==='sync'){inlineActionNotice(el,'同期は未接続です');return}if(action==='reset'){dialog={title:'仮データを初期化しますか？',message:'この端末で行った変更がすべて消え、最初のサンプル状態に戻ります。',buttons:[{id:'cancel',label:'キャンセル'},{id:'resetYes',label:'初期化する',primary:true,danger:true}]}}render()
}

function handleActionClick(action,el){
 // Keep the original group priority, including conditional actions that fall
 // through to the shared render when their guard is false.
 if(handleRecoveryClick(action,el)!==false)return;
 if(handleNavigationClick(action,el)!==false)return;
 if(handleReceiptAiClick(action,el)!==false)return;
 if(handleRecordClick(action,el)!==false)return;
 if(handleMasterClick(action,el)!==false)return;
 if(handleScanClick(action,el)!==false)return;
 handleRemainingClick(action,el);
}
function handleAppClick(e){
if(!e.target.closest?.('.action-snackbar')&&activeActionSnack)dismissActionSnackbar();if(e.target.classList?.contains('product-registration-overlay')){if(recordProductItemId)closeRecordProductPicker();else back();return}if(e.target.classList?.contains('record-product-overlay')){closeRecordProductPicker();return}if(e.target.classList?.contains('alias-product-picker-overlay')){closeAliasProductPicker();return}if(e.target.classList?.contains('master-group-picker-overlay')){closeMasterGroupPicker();return}if(e.target.classList?.contains('store-picker-overlay')){closeStorePicker();return}if(e.target.classList?.contains('sheet-back')&&['add','edit','productEdit','productPick','scanExistingProduct'].includes(page)){back();return}if(suppressClick){e.preventDefault();e.stopPropagation();suppressClick=false;return}
if(swipeClickGuard&&e.detail!==0){e.preventDefault();e.stopPropagation();swipeClickGuard=null;return;}
const exposedItem=e.target.closest('.swipe-item[data-item-id].swipe-open');
if(exposedItem&&!e.target.closest('.swipe-actions')){
 // The revealed front can be inert, so its row can receive the click instead.
 e.preventDefault();setOpenSwipe(null);return;
}
const clear=e.target.closest('[data-search-clear]');if(clear){clearTextInput(clear);return}const el=e.target.closest('[data-tab],[data-stock],[data-open],[data-act],[data-ui-toggle],[data-ui-choice],[data-dialog],[data-premove],[data-pedit],[data-pick],[data-product-menu],[data-list-edit],[data-list-hide]');if(!el)return;
 if(el.hasAttribute('data-ui-toggle')||el.dataset.uiChoice!==undefined){handlePickerClick(el);return;}
 if(handleListClick(el)!==false)return;
 if(el.dataset.dialog){handleDialogClick(el);return;}
 const action=el.dataset.act;if(!action)return;
 handleActionClick(action,el);
}
app.addEventListener('click',handleAppClick);
for(const type of ['touchmove','wheel','pointerdown','keydown'])
 window.addEventListener(type,noteActionSnackbarScroll,{capture:true,passive:true});
window.addEventListener('scroll',handleActionSnackbarScroll,{capture:true,passive:true});
// Shared dismissal behavior: menus close when focus moves to the rest of the page.
// Do not rerender the whole screen: that would discard form contents and search focus.
function closeAllDropdowns(){
 document.querySelectorAll('.ui-select').forEach(wrapper=>{
  const menuNode=wrapper.querySelector('.ui-menu');if(menuNode)menuNode.hidden=true;
  wrapper.querySelector('.ui-select-trigger')?.setAttribute('aria-expanded','false');
 });
}
app.addEventListener('keydown',e=>{
 if(e.key==='Escape'){
  const open=document.querySelector('.ui-select-trigger[aria-expanded="true"]');
  if(open){e.preventDefault();closeAllDropdowns();open.focus();return}
   if(openSwipeId&&!dialog&&['list','compare'].includes(page)){
    e.preventDefault();setOpenSwipe(null);
   }
 }
});
function dismissMenusOutside(target){
  if(!target.closest('.ui-select'))closeAllDropdowns();
  if(menu&&!target.closest('.head-right')){
    menu=false;
    document.querySelector('.head-right>.ui-menu')?.remove();
    document.querySelector('.head-right>[data-act="menu"]')?.setAttribute('aria-expanded','false');
  }

}
app.addEventListener('click',e=>dismissMenusOutside(e.target));
render();
// Only the server determines which products are unused. The UI supplies
// an idle-state guard for the normal bootstrap; no timer or cleanup queue.
if(liveMode)window.KurashiLive.setCleanupGuard?.(()=>
 !!window.document&&!document.hidden&&
 (householdFirstPreview||!window.location?.pathname?.includes('/previews/'))&&
 page==='list'&&!dialog&&!activeActionSnack&&!actionSnackQueue.length&&
 !scanDraft&&!scanBusy&&!recordStartPending&&!syncRenderBlocked());
if(liveMode)window.KurashiLive.subscribe((state,data)=>{
 if(!window.document)return;
 updateHeaderSync(state);
 const nextItems=data?(liveSourceTables?.household_items===data.household_items?items:window.KurashiLive.itemsOf(data)):null;
 if(!nextItems){if(syncRenderBlocked()){syncRenderDeferred=true;return;}if(tab==='settings'||page==='list'&&!items.length)render();return}
 const structureSame=items.length===nextItems.length&&items.every((old,i)=>{
  const next=nextItems[i];
  return next&&old.id===next.id&&old.name===next.name&&old.owner===next.owner&&old.hidden===next.hidden&&old.order===next.order;
 });
 // Reconcile the selected household with its permanent ID before rendering
 // or deferring a render. An open product editor must keep its form intact.
 if(selected){
  const confirmed=window.KurashiLive.resolveHouseholdItemId(selected);
  if(confirmed!==selected){
   if(previousSelected===selected)previousSelected=confirmed;
   selected=confirmed;
  }
 }
 items=nextItems;
 let catalogueChanged=false;
 if(!liveSourceTables||['products','retail_chains','receipt_name_mappings'].some(t=>liveSourceTables[t]!==data[t])){
  const catalogueSignature=JSON.stringify([data.products,data.retail_chains,data.receipt_name_mappings]);
  if(liveCatalogueSignature!==catalogueSignature){
   liveCatalogueSignature=catalogueSignature;
   catalogue=window.KurashiLive.catalogueOf(data);
   scanMatchCache=null;catalogueChanged=true;
  }
 }
 let priceChanged=false;
 if(catalogueChanged||livePriceDisplaySignature===null){
  const sig=JSON.stringify([
   catalogue.products.map(p=>[p.id,p.name,p.householdItemId,p.householdItemOrder]),
   catalogue.chains.map(c=>[c.id,c.name,c.deletedAt])
  ]);
  priceChanged=livePriceDisplaySignature!==sig;livePriceDisplaySignature=sig;
 }
 if(!liveSourceTables||liveSourceTables.records!==data.records||liveSourceTables.record_items!==data.record_items){
  const records=data.records||[],details=liveSourceTables?.record_items===data.record_items?liveRecords.record_items:(data.record_items||[]).map(line=>({
   ...line,quantity:Number(line.quantity),line_total_tax_included:Number(line.line_total_tax_included)
  }));
  priceChanged=refreshPriceHistoryCache(records,details)||priceChanged;
  liveRecords={records,record_items:details};
 }
 liveSourceTables=data;
 if(priceChanged)liveInventoryPriceDirty=true;
 if(syncRenderBlocked()){syncRenderDeferred=true;return;}
 syncRenderDeferred=false;
 // Preserve existing DOM buttons during writes. Recreating the entire DOM while
 // iOS completes a tap can eat the user's next click.
 if(page==='list'&&tab==='items'&&structureSame&&!query&&!onlyOut){
  const buttons=document.querySelectorAll('[data-stock]');
  let patched=0;
  const byId=new Map(nextItems.map(i=>[i.id,i]));
  buttons.forEach(button=>{
   const next=byId.get(button.dataset.stock);
   if(!next)return;
   const stock=String(next.inStock);
   if(button.getAttribute('aria-pressed')!==stock){
    button.classList.toggle('off',!next.inStock);
    button.setAttribute('aria-pressed',stock);
    const pill=button.querySelector('.stock-pill');
    if(pill)pill.textContent=next.inStock?'あり':'なし';
   }
   if(liveInventoryPriceDirty){
    const price=button.closest('[data-item-id]')?.querySelector('.list-prices');
    if(price)price.innerHTML=listPriceHtml(next);
   }
   patched++;
  });
  const syncLabel=document.getElementById('list-sync-status');
  if(syncLabel){
   const note=inventorySyncNotice(state);
   syncLabel.textContent=note;syncLabel.hidden=!note;
  }
  if(patched===buttons.length){liveInventoryPriceDirty=false;return;}
 }
 render();
});
// Android/Safari/PWA gesture and existing v46 interaction code continues unchanged.
// Pull down at top of inventory to refresh, including standalone iOS home-screen apps.
let pullToRefresh=null;
app.addEventListener('touchstart',e=>{
 if(!liveMode||page!=='list'||tab!=='items'||dialog||menu||
  window.scrollY>5||e.touches.length!==1||
  e.target.closest('button,input,textarea,select,a,.sheet-back,.dialog-back'))return;
 const t=e.touches[0];pullToRefresh={id:t.identifier,x:t.clientX,y:t.clientY,eligible:true};
},{passive:true});
app.addEventListener('touchmove',e=>{
 const p=pullToRefresh;if(!p)return;
 const t=[...e.changedTouches].find(t=>t.identifier===p.id);if(!t)return;
 const dy=t.clientY-p.y,dx=t.clientX-p.x;
 if(dy<0||Math.abs(dx)>Math.abs(dy)*0.8||window.scrollY>5)p.eligible=false;
},{passive:true});
app.addEventListener('touchend',e=>{
 const p=pullToRefresh;if(!p)return;
 const t=[...e.changedTouches].find(t=>t.identifier===p.id);if(!t)return;
 pullToRefresh=null;
 if(!p.eligible||t.clientY-p.y<85||page!=='list')return;
 const state=window.KurashiLive.state();
 if(state.queued){
  say('端末に保存した操作を同期中です');
  void window.KurashiLive.retry();
  return;
 }
 window.KurashiLive.load().then(ok=>
  say(ok?'最新の状態に更新しました':'更新できませんでした。接続状態をご確認ください'));
},{passive:true});
app.addEventListener('touchcancel',()=>{pullToRefresh=null},{passive:true});
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>reg.update()).catch(()=>{});

// Long-press ordering applies to item groups and registered products.
function syncRenderBlocked(){return !!(pendingDrag||activeDrag||dialog||app.querySelector('.sheet-back')||['add','edit','productEdit','productPick','productCreate','masterProductEdit','masterProductNew','storeMasterEdit','scanProduct','recordProduct','recordScan','recordChatGpt','scanExistingProduct'].includes(page));}
function flushDeferredRender(){if(syncRenderDeferred&&!syncRenderBlocked())render();}
function clearPending(){if(pendingDrag){clearTimeout(pendingDrag.timer);pendingDrag=null}}
function startDrag(p){
 if(pendingDrag!==p||!p.row.isConnected)return;
 if(listTouchSwipe){listTouchSwipe.row.classList.remove('swiping');listTouchSwipe=null}
 if(swipeGesture)swipeGesture=null;
 if(openSwipeId)setOpenSwipe(null);
 const rect=p.row.getBoundingClientRect(),ghost=p.row.cloneNode(true);
 ghost.classList.add('drag-ghost');ghost.classList.remove('drag-placeholder','dragging');
 ghost.style.width=rect.width+'px';ghost.style.left=rect.left+'px';ghost.style.top=rect.top+'px';
 ghost.style.position='fixed';
 document.body.appendChild(ghost);
 activeDrag={...p,ghost,offsetY:p.y-rect.top,offsetX:p.x-rect.left,moved:false,clientX:p.x,clientY:p.y};
 pendingDrag=null;p.row.classList.add('drag-placeholder');
 if(p.inputType!=='touch')p.row.setPointerCapture?.(p.pointerId);
 document.body.classList.add('reordering');
 if(window.requestAnimationFrame)dragScrollFrame=window.requestAnimationFrame(autoScrollDrag);
}
function startPending(row,e,inputType){
 const p={row,pointerId:e.pointerId,x:e.clientX,y:e.clientY,kind:page==='compare'||page==='products'?'product':'item',inputType};
 p.timer=setTimeout(()=>startDrag(p),420);pendingDrag=p;
}
function dragRowSelector(kind){return kind==='product'?'.comparison-product[data-product-id],.catalogue-row[data-product-id]':'[data-list-top]'}
function orderedItemIds(){
 return [...document.querySelectorAll('.household-list > [data-list-top]')].map(row=>row.dataset.itemId);
}
app.addEventListener('pointerdown',e=>{
 if(e.pointerType==='touch'||e.button!==0||dialog||!['list','products','compare'].includes(page))return;
 if(page==='list'&&(query||onlyOut))return;
 if(e.target.closest('input,textarea,select,[data-stock],[data-list-edit],[data-list-hide],[data-premove],[data-product-menu],[data-pedit]'))return;
 const row=e.target.closest(dragRowSelector(page==='compare'||page==='products'?'product':'item'));
 if(row&&(page!=='compare'||e.target.closest('.comparison-product-header')))startPending(row,{pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY},'mouse');
});
function moveDrag(e){
 if(pendingDrag&&e.pointerId===pendingDrag.pointerId&&Math.hypot(e.clientX-pendingDrag.x,e.clientY-pendingDrag.y)>9)clearPending();
 const d=activeDrag;if(!d||e.pointerId!==d.pointerId)return;
 e.preventDefault();
 d.clientX=e.clientX;d.clientY=e.clientY;
 positionDraggedRow(d);
}
function positionDraggedRow(d){
 d.ghost.style.top=(d.clientY-d.offsetY)+'px';d.ghost.style.left=(d.clientX-d.offsetX)+'px';
 const selector=dragRowSelector(d.kind);
 const target=document.elementFromPoint?.(d.clientX,d.clientY)?.closest(selector);
 if(!target||target===d.row||target.parentNode!==d.row.parentNode)return;
 const rect=target.getBoundingClientRect();
 target.parentNode.insertBefore(d.row,d.clientY<rect.top+rect.height/2?target:target.nextSibling);
 d.moved=true;
}
function dragScrollSpeed(y,top,bottom){
 const zone=64;
 if(y<top+zone)return -Math.min(18,18*Math.max(0,(top+zone-y)/zone));
 if(y>bottom-zone)return Math.min(18,18*Math.max(0,(y-bottom+zone)/zone));
 return 0;
}
function autoScrollDrag(){
 dragScrollFrame=null;const d=activeDrag;if(!d)return;
 const top=document.querySelector('.top')?.getBoundingClientRect().bottom||0;
 const bottom=document.querySelector('.bottom')?.getBoundingClientRect().top||window.innerHeight;
 const speed=dragScrollSpeed(d.clientY,top,bottom);
 if(speed&&document.scrollingElement){const scroller=document.scrollingElement;const before=scroller.scrollTop;scroller.scrollTop+=speed;if(scroller.scrollTop!==before)positionDraggedRow(d);}
 if(activeDrag&&window.requestAnimationFrame)dragScrollFrame=window.requestAnimationFrame(autoScrollDrag);
}
function endDrag(e,cancel=false){
 if(pendingDrag&&e.pointerId===pendingDrag.pointerId)clearPending();
 const d=activeDrag;if(!d||e.pointerId!==d.pointerId){if(!activeDrag&&!pendingDrag)flushDeferredRender();return;}
 if(dragScrollFrame!==null)window.cancelAnimationFrame?.(dragScrollFrame);dragScrollFrame=null;
 activeDrag=null;d.ghost.remove();d.row.classList.remove('drag-placeholder');
 document.body.classList.remove('reordering');
 suppressClick=true;setTimeout(()=>{suppressClick=false},200);
 if(cancel){render();return}
 if(!d.moved){render();return}
 if(liveMode){
  if(d.kind==='item'){
   const ids=orderedItemIds();
   window.KurashiLive.reorderItems(ids).then(()=>{flushDeferredRender()}).catch(err=>{render();inlineActionNotice(document.querySelector('.household-list'),err.message||'並び順を保存できませんでした')});
   return;
  }
  const ids=[...document.querySelectorAll(
   '.comparison-product[data-product-id]:not(.drag-ghost),.catalogue-row[data-product-id]:not(.drag-ghost)'
  )].map(row=>row.dataset.productId);
  window.KurashiLive.reorderProducts(selected,ids).catch(err=>{
   render();
   inlineActionNotice(document.querySelector('.comparison-list')||
    document.querySelector('.catalogue-rows'),
    err.message||'商品の並び順を保存できませんでした');
  });
  return;
 }
 if(d.kind==='item'){
  const ids=orderedItemIds();
  ids.forEach((id,index)=>{const i=items.find(x=>x.id===id);if(i){i.order=index+1;i.version=(i.version||0)+1}});
  persist();
 }else{
  const ids=[...document.querySelectorAll('.comparison-product[data-product-id]:not(.drag-ghost),.catalogue-row[data-product-id]:not(.drag-ghost)')].map(row=>row.dataset.productId);
  if(!reorderProducts(selected,ids)){render();const list=document.querySelector('.comparison-list');if(list){const note=document.createElement('p');note.className='ui-field-notice';note.setAttribute('role','alert');note.textContent='並び順を保存できませんでした';list.before(note);note.scrollIntoView({block:'nearest'})}return}
 }
 render();
}
app.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')moveDrag(e)});
app.addEventListener('pointerup',e=>{if(e.pointerType!=='touch')endDrag(e)});
app.addEventListener('pointercancel',e=>{if(e.pointerType!=='touch')endDrag(e,true)});
app.addEventListener('contextmenu',e=>{if(activeDrag||pendingDrag||e.target.closest('[data-list-top],.comparison-product-header'))e.preventDefault()});
app.addEventListener('touchstart',e=>{
 if(e.touches.length!==1||dialog||!['list','products','compare'].includes(page)||page==='list'&&(query||onlyOut))return;
 if(e.target.closest('input,textarea,select,[data-stock],[data-list-edit],[data-list-hide],[data-premove],[data-product-menu],[data-pedit]'))return;
 const row=e.target.closest(dragRowSelector(page==='compare'||page==='products'?'product':'item'));
 if(!row||(page==='compare'&&!e.target.closest('.comparison-product-header')))return;
 const t=e.touches[0];startPending(row,{pointerId:t.identifier,clientX:t.clientX,clientY:t.clientY},'touch');
},{passive:true});
app.addEventListener('touchmove',e=>{
 const t=e.changedTouches[0];if(!t)return;
 if(activeDrag&&activeDrag.pointerId===t.identifier){
  e.preventDefault();moveDrag({pointerId:t.identifier,clientX:t.clientX,clientY:t.clientY,preventDefault(){}});
 }else if(pendingDrag&&pendingDrag.pointerId===t.identifier&&Math.hypot(t.clientX-pendingDrag.x,t.clientY-pendingDrag.y)>9)clearPending();
},{passive:false});
app.addEventListener('touchend',e=>{for(const t of e.changedTouches)endDrag({pointerId:t.identifier})});
app.addEventListener('touchcancel',e=>{for(const t of e.changedTouches)endDrag({pointerId:t.identifier},true)});

// List row swipe, separate from long-press reordering. No one-time tutorial is required.
let swipeGesture=null,swipeClickGuard=null;
const swipeRowId=row=>row?.dataset?.itemId||row?.dataset?.productId||null;
function guardSwipeReleaseClick(){
 const guard={};swipeClickGuard=guard;
 setTimeout(()=>{if(swipeClickGuard===guard)swipeClickGuard=null;},350);
}
// Clear the old swipe's click guard when a new physical interaction begins.
app.addEventListener('pointerdown',()=>{swipeClickGuard=null;},{capture:true});
app.addEventListener('touchstart',()=>{swipeClickGuard=null;},{capture:true,passive:true});
function setOpenSwipe(id){
 openSwipeId=id??null;
 document.querySelectorAll('.swipe-item:not(.drag-ghost)').forEach(row=>{
  const opened=Boolean(openSwipeId)&&swipeRowId(row)===openSwipeId;
  row.classList.toggle('swipe-open',opened);
  row.querySelectorAll('.swipe-actions button').forEach(b=>b.tabIndex=opened?0:-1);
  if(!row.dataset.itemId)return;
  const front=row.querySelector('.swipe-front'),actions=row.querySelector('.swipe-actions');
  if(!front)return;
  if(opened&&front.contains(document.activeElement)){
   actions?.querySelector('button')?.focus({preventScroll:true});
  }
  front.toggleAttribute('inert',opened);
  if(opened)front.setAttribute('aria-hidden','true');else front.removeAttribute('aria-hidden');
  front.querySelectorAll('button').forEach(button=>{
   if(opened)button.tabIndex=-1;else button.removeAttribute('tabindex');
  });
  if(!opened&&actions?.contains(document.activeElement)){
   front.querySelector('button')?.focus({preventScroll:true});
  }
 });
}
app.addEventListener('pointerdown',e=>{
 if(!['list','compare'].includes(page)||dialog||activeDrag)return;
 if(e.pointerType!=='mouse'||e.button!==0)return;
 if(e.target.closest('[data-list-edit],[data-list-hide],[data-pedit],[data-premove]'))return;
 const row=e.target.closest('.swipe-item');
 if(!row)return;
 swipeGesture={row,id:e.pointerId,x:e.clientX,y:e.clientY,axis:null,swiped:false};
});
app.addEventListener('pointermove',e=>{
 const g=swipeGesture;if(!g||g.id!==e.pointerId||activeDrag)return;
 const dx=e.clientX-g.x,dy=e.clientY-g.y;
 if(!g.axis&&Math.hypot(dx,dy)>12)g.axis=Math.abs(dx)>Math.abs(dy)*1.25?'horizontal':'vertical';
 if(g.axis==='horizontal'){
  if(pendingDrag)clearPending();
  g.swiped=Math.abs(dx)>18;
 }
});
app.addEventListener('pointerup',e=>{
 const g=swipeGesture;if(!g||g.id!==e.pointerId)return;
 swipeGesture=null;if(activeDrag||g.axis!=='horizontal'||!g.swiped)return;
 const dx=e.clientX-g.x;
 if(dx < -48){setOpenSwipe(swipeRowId(g.row))}
 else if(dx > 45){setOpenSwipe(null)}
 else return;
 guardSwipeReleaseClick();
});
app.addEventListener('pointercancel',e=>{if(swipeGesture?.id===e.pointerId)swipeGesture=null});

// Safari touch gestures use TouchEvent, not pointerup (which may be cancelled on pan).
let listTouchSwipe=null;
app.addEventListener('touchstart',e=>{
 if(!['list','compare'].includes(page)||dialog||e.touches.length!==1||activeDrag)return;
 if(e.target.closest('[data-list-edit],[data-list-hide],[data-pedit],[data-premove]'))return;
 const row=e.target.closest('.swipe-item');if(!row)return;
 const t=e.touches[0];
 listTouchSwipe={id:t.identifier,row,x:t.clientX,y:t.clientY,lastX:t.clientX,lastY:t.clientY,axis:null};
},{passive:true});
app.addEventListener('touchmove',e=>{
 const g=listTouchSwipe;if(!g||activeDrag)return;
 const t=[...e.changedTouches].find(x=>x.identifier===g.id);if(!t)return;
 g.lastX=t.clientX;g.lastY=t.clientY;
 const dx=t.clientX-g.x,dy=t.clientY-g.y;
 if(!g.axis&&Math.hypot(dx,dy)>=12)g.axis=Math.abs(dx)>Math.abs(dy)*1.3?'horizontal':'vertical';
 if(g.axis==='horizontal'){
  clearPending();
  e.preventDefault();
  g.row.classList.add('swiping');
  const offset=Math.max(-132,Math.min(0,dx+(openSwipeId===swipeRowId(g.row)?-132:0)));
  g.row.querySelector('.swipe-front')?.style.setProperty('transform','translateX('+offset+'px)');
 }
},{passive:false});
app.addEventListener('touchend',e=>{
 const g=listTouchSwipe;if(!g)return;
 const t=[...e.changedTouches].find(x=>x.identifier===g.id);if(!t)return;
 listTouchSwipe=null;if(activeDrag)return;
 const dx=t.clientX-g.x;
 if(g.axis==='horizontal'){
  const rowId=swipeRowId(g.row);
  const next=(openSwipeId===rowId?dx<48:dx< -48)?rowId:null;
  setOpenSwipe(next);
  g.row.querySelector('.swipe-front')?.style.removeProperty('transform');
  g.row.classList.remove('swiping');
  guardSwipeReleaseClick();
 }
},{passive:true});
app.addEventListener('touchcancel',()=>{if(listTouchSwipe){listTouchSwipe.row.querySelector('.swipe-front')?.style.removeProperty('transform');listTouchSwipe.row.classList.remove('swiping');listTouchSwipe=null}});

// Comparison screen gesture: swipe right anywhere in non-interactive content.
// Do not require the leftmost 36px: Safari can take over its own edge gesture.
// A vertical-first gesture is ignored so scrolling remains natural.
let detailSwipe=null;
app.addEventListener('touchstart',e=>{
  if(page!=='compare'||menu||dialog||e.touches.length!==1)return;
  if(!e.target.closest('.detail-main')||e.target.closest('.swipe-item,button,input,textarea,select,a,[data-wheel]'))return;
  const t=e.touches[0];
  detailSwipe={identifier:t.identifier,startX:t.clientX,startY:t.clientY,
    lastX:t.clientX,lastY:t.clientY,direction:null};
},{passive:true});
app.addEventListener('touchmove',e=>{
  if(!detailSwipe||page!=='compare')return;
  const t=[...e.changedTouches].find(t=>t.identifier===detailSwipe.identifier);
  if(!t)return;
  const d=detailSwipe;
  d.lastX=t.clientX;d.lastY=t.clientY;
  const dx=t.clientX-d.startX,dy=t.clientY-d.startY;
  if(!d.direction&&Math.hypot(dx,dy)>=12)
    d.direction=Math.abs(dx)>Math.abs(dy)*1.35?'horizontal':'vertical';
},{passive:true});
app.addEventListener('touchend',e=>{
  if(!detailSwipe)return;
  const t=[...e.changedTouches].find(t=>t.identifier===detailSwipe.identifier);
  if(!t)return;
  const d=detailSwipe;
  detailSwipe=null;
  if(page!=='compare'||menu||dialog||d.direction!=='horizontal')return;
  const dx=t.clientX-d.startX,dy=t.clientY-d.startY;
  if(dx>=75&&Math.abs(dx)>=Math.abs(dy)*1.35){
    // Prevent a synthetic tap from hitting the newly displayed list.
    suppressClick=true;
    setTimeout(()=>{suppressClick=false},200);
    goBack();
  }
},{passive:true});
app.addEventListener('touchcancel',e=>{
  if(detailSwipe&&[...e.changedTouches].some(t=>t.identifier===detailSwipe.identifier))
    detailSwipe=null;
},{passive:true});


// Update receipt field validation and printed-total comparison after input changes.
function refreshScanTotalUI(){
 const form=document.getElementById('scanConfirmForm');if(!form||!scanDraft)return;
 const d=new FormData(form);
 const rows=scanDraft.items.map((item,i)=>({item,i}))
  .filter(x=>!x.item.pendingDeletion).map(({item,i})=>({
   quantity:scanDraft.recordType==='price_tag'?'1':String(d.get('qty-'+i)||'').trim(),amount:item.linePricing?item.amount:String(d.get('amount-'+i)||'').trim(),
   quantityUncertain:!!item.quantityUncertain,
   taxExcludedAmount:item.taxExcludedAmount,allocatedTax:item.allocatedTax
  }));
 const result=window.KurashiReceiptReview.evaluateDraft(scanDraft,rows);
 const priceResult=scanDraft.pricingRequired?window.KurashiReceiptReview.calculatePricing(scanDraft):null;
 function mark(name,status,message){
  const input=form.elements.namedItem(name);if(!input)return;
  const field=input.closest('.formfield');
  field?.classList.toggle('ui-field-error',status==='error');
  field?.classList.toggle('ui-field-warning',status==='warning');
  const control=input.type==='hidden'?
   input.closest('.formfield')?.querySelector('.ui-picker-surface .ui-text-action')||
   input.closest('.ui-select')?.querySelector('.ui-select-trigger')||input:input;
  control.setAttribute('aria-invalid',String(status==='error'));
  const hint=form.querySelector('[data-field-hint="'+name+'"]');
  if(hint){hint.hidden=!message;hint.textContent=message||'';}
 }
 const storeChoice=String(d.get('chain')||'');
 const newStoreName=String(d.get('chain_name')||'').trim();
 const storeIssue=scanNewStoreMode?scanStoreNameIssue(newStoreName):'';
 const existingStore=catalogue.chains.some(c=>c.id===storeChoice&&(!c.deletedAt||!!scanDraft.recordId&&scanDraft.chainId===c.id));
 const chainError=scanNewStoreMode?storeIssue:!existingStore?'店舗を選択':'';
 mark('chain',chainError?'error':'',chainError);
 const date=String(d.get('date')||'');
 const dateOk=scanValidPurchaseDate(date);
 mark('date',!dateOk?'error':scanDraft.dateFallback?'warning':'',!dateOk?(scanDraft.recordType==='price_tag'?'値札確認日を入力':'購入日を入力'):scanDraft.dateFallback?'購入日を確認':'');
 scanDraft.items.forEach((item,i)=>{
  if(item.pendingDeletion)return;
  const q=scanDraft.recordType==='price_tag'?'1':String(d.get('qty-'+i)||'').trim();
  const v=String(d.get('amount-'+i)||'').trim();
  const validQty=/^\d+$/.test(q)&&Number.isSafeInteger(Number(q))&&Number(q)>0;
  const validAmount=/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))&&Number(v)>=0;
  mark('qty-'+i,!validQty?'error':item.quantityUncertain?'warning':'',
   !validQty?'数量を確認':item.quantityUncertain?'数量を確認':'');
  const uncertain=!item.amountReviewed&&!!item.issues?.some(code=>/amount|price|tax|discount|金額|値引き|税込/i.test(code));
  mark('amount-'+i,!validAmount?'error':uncertain&&!item.linePricing?'warning':'',
   !validAmount?'金額を入力':uncertain&&!item.linePricing?'金額を確認':'');
  if(item.linePricing){
   const p=item.linePricing;
   const label=form.querySelector('label[for="scan-amount-'+i+'"]');if(label)label.textContent=receiptBasisLabel(p.taxBasis)+'金額（印字）';
   const summary=document.getElementById('pricing-line-summary-'+i);if(summary)summary.textContent=pricingTaxLabel(p)+(p.individualDiscount>0?'・個別値引き −'+yen(p.individualDiscount):'');
  }
  if(form.elements.namedItem('name-'+i)){
   const name=String(d.get('name-'+i)||'').trim();
   const direct=manualProductEntry(),optional=!direct&&scanDraft.items[i].inputOrigin==='manual';
    const product=direct?resolveManualProduct(item,name):null;
    const valid=direct?!!product.id||!product.ambiguous&&validProductName(name):!!name||optional;
    mark('name-'+i,valid?'':'error',valid?'':direct?(product.ambiguous?'候補から商品を選択':'商品名を入力'):'読み取り名を入力');
  }
 });
 const sum=document.getElementById('scan-sum-text'),count=document.getElementById('scan-count-text');
 if(sum)sum.textContent=(scanDraft.recordType==='price_tag'?'販売価格合計':'税込合計')+'：'+(result.amountSum===null?'—':yen(result.amountSum));
 if(count)count.textContent=(scanDraft.recordType==='price_tag'?'販売個数':'購入点数')+'：'+(result.quantitySum===null?'—':result.quantitySum+'点');
 const totalWarning=document.getElementById('scan-total-warning');
 const countWarning=document.getElementById('scan-count-warning');
 if(priceResult){
  const ok=priceResult.status==='calculated';
  if(sum)sum.textContent='税込合計（レシート）：'+(ok?yen(priceResult.total):'—');
  if(count)count.textContent='購入点数：'+(ok?priceResult.count+'点':'—');
  const breakdown=document.getElementById('scan-pricing-breakdown');if(breakdown)breakdown.innerHTML=ok?pricingBreakdown({...priceResult,groupDiscounts:scanDraft.pricing.groupDiscounts},priceResult.lines):'';
  const registered=document.getElementById('scan-pricing-registered');if(registered){registered.hidden=!ok||!priceResult.excludedCount;registered.textContent=ok?'登録対象合計 '+yen(priceResult.registeredTotal)+'（'+priceResult.registeredCount+'点）':'';}
  const warning=document.getElementById('scan-pricing-warning');if(warning){warning.hidden=ok;warning.textContent=pricingProblem(priceResult);}
  if(totalWarning)totalWarning.hidden=true;if(countWarning)countWarning.hidden=true;
  return;
 }
 const codes=(scanDraft.warnings||[]).map(w=>typeof w==='string'?w:w?.code);
 const tm=result.checks.total==='mismatch',cm=result.checks.count==='mismatch';
 if(totalWarning){
  const unknownTotal=result.receiptTotal==null&&['ocr','chatgpt-rebuild'].includes(scanDraft.source);
  totalWarning.hidden=!(tm||unknownTotal||codes.includes('conflicting_receipt_totals'));
  totalWarning.innerHTML=(tm?
   '<div class="scan-compare-warning-head">レシートの合計と一致しません</div>'+
   '<div class="scan-compare-data"><span>'+ (window.KurashiReceiptReview.excludedBags(scanDraft).length?'レジ袋除外後の記載額':'レシート記載額')+'</span><strong>'+yen(result.receiptTotal)+'</strong></div>':
   '<div class="scan-compare-warning-head">レシートの合計額を特定できませんでした</div>');
 }
 if(countWarning){
  countWarning.hidden=!(cm||codes.includes('conflicting_printed_counts'));
  countWarning.innerHTML=cm?
   '<div class="scan-compare-warning-head">レシートの購入点数と一致しません</div>'+
   '<div class="scan-compare-data"><span>'+ (window.KurashiReceiptReview.excludedBags(scanDraft).length?'レジ袋除外後の記載点数':'レシート記載点数')+'</span><strong>'+result.printedCount+'点</strong></div>':
   '<div class="scan-compare-warning-head">レシート記載点数を確認</div>';
 }
}
app.addEventListener('input',e=>{
 if(e.target.id==='store-picker-search'&&storePickerTarget&&!e.isComposing&&!composing){
  const issue=scanStoreNameIssue(e.target.value);
  const field=e.target.closest('.formfield');
  const message=e.target.value.trim()?issue:'';
  field?.classList.toggle('ui-field-error',!!message);
  const hint=field?.querySelector('[data-field-hint="store_name"]');
  if(hint){hint.hidden=!message;hint.textContent=message}
 }
 if(e.target.matches('input[type="date"][name="date"]')){refreshReceiptDateDisplay(e.target);if(page==='recordScan'&&scanDraft&&scanValidPurchaseDate(e.target.value))scanDraft.dateFallback=false;}
 if(page==='recordScan'&&e.target.closest('#scanConfirmForm')){
  clearFormSaveFeedback(e.target.closest('#scanConfirmForm'));
  const qty=e.target;
  if(qty.matches('input[name^="qty-"]')){
   const index=Number(qty.name.slice(4)),item=scanDraft?.items[index];
   if(item?.quantityUncertain){
    item.quantityUncertain=false;
   }
  }
  if(e.target.matches('input[name^="amount-"]')){
   const index=Number(e.target.name.slice(7)),item=scanDraft?.items[index];
   const entered=e.target.value.trim();
   if(item&&entered!==String(item.amount)&&/^\d+$/.test(entered)&&Number.isSafeInteger(Number(entered)))
    item.amountReviewed=true;
  }
  syncScanReview();saveScanDraft();refreshScanTotalUI();
 }
});
// Only structured receipt draft fields are stored, never raw OCR or photos.
app.addEventListener('change',e=>{
 if(e.target.matches('input[type="date"][name="date"]'))refreshReceiptDateDisplay(e.target);
 if(page==='recordScan'&&e.target.closest('#scanConfirmForm')){
  syncScanReview();
  saveScanDraft();refreshScanTotalUI();
 }
});
if(liveMode){
 Promise.all([window.KurashiLive.loadReceiptDraft(),window.KurashiLive.loadReceiptScanPhotos()]).then(([draft,photos])=>{
  scanDraftAvailable=!!draft;scanPhotoRecoveryAvailable=photos.length>0;
  if(draft)scanDraftKind=draft.recordType||'receipt';
  if(page==='list'&&tab==='receipt')render();
 }).catch(e=>console.warn('下書きを読み込めません',e));
}

