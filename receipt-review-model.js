/* Common review-only receipt adapter for PaddleOCR and ChatGPT.
 * Internal ReviewModel V1 is derived, never a Sheets/GAS payload.
 * Photos/OCR full text stay out of reviewEvidence. No implicit confirmation.
 */
(function(root){
 'use strict';
 const validation=root.KurashiReceiptValidation;
 const VERSION='kurashi-review-1';
 const validAmount=value=>Number.isSafeInteger(value)&&value>=0;
 const validQuantity=value=>Number.isSafeInteger(value)&&value>0;
 function ocrRows(draft){
  if(!draft||draft.source!=='ocr')return [];
  return (draft.items||[]).map((item,i)=>({item,i}))
   .filter(({item})=>!['manual','photo'].includes(item.inputOrigin)&&item.ocrRawName!==undefined);
 }
 // OCR reference is a candidate, not a photo-verified record or Sheets payload.
function ocrReference(draft,chainLabel){
 const rows=ocrRows(draft);
 const sources=new Map((draft?.reviewEvidence?.itemSources||[])
  .filter(x=>x?.rowId).map(x=>[x.rowId,x]));
 const nameLinkDiagnostics=rows.map(({item,i})=>{
  const rowId=item.ocrRowId||'row-'+(i+1);
  if(!/^\d{13}$/.test(String(item.ocrRawName||'').trim()))return null;
  const e=sources.get(rowId)?.nameLinkEvidence;
  return {rowId,status:e?.status||'not-recorded',
   nearbyTextRows:e?.nearbyTextRows??null,
   eligibleNameRows:e?.eligibleNameRows??null};
 }).filter(Boolean);
 const numeric=value=>(value===null||value===undefined||value===''||
  !Number.isSafeInteger(Number(value)))?null:Number(value);
 return JSON.stringify({
  receiptDate:draft?.date||null,
  store:draft?.chainId?chainLabel(draft.chainId):draft?.chainName||null,
  receiptTotal:numeric(draft?.total),
  printedCount:numeric(draft?.printedCount),
  quantitySignals:draft?.reviewEvidence?.quantitySignals?{
   recognizedRows:numeric(draft.reviewEvidence.quantitySignals.recognizedRows),
   linkedRows:numeric(draft.reviewEvidence.quantitySignals.linkedRows),
   unresolvedRows:numeric(draft.reviewEvidence.quantitySignals.unresolvedRows),
   fragmentRows:numeric(draft.reviewEvidence.quantitySignals.fragmentRows),
   ...(Array.isArray(draft.reviewEvidence.quantitySignals.linkedItemNumbers)?{
    linkedItemNumbers:draft.reviewEvidence.quantitySignals.linkedItemNumbers
     .filter(x=>Number.isSafeInteger(x)&&x>=1&&x<=rows.length).slice(0,100)
   }:{})
  }:null,
  storeMatchDiagnostics:draft?.reviewEvidence?.storeHeader?{
   status:['matched','ambiguous','no-registered-match','no-header']
    .includes(draft.reviewEvidence.storeHeader.status)?
     draft.reviewEvidence.storeHeader.status:'unknown',
   headerLatinCandidates:numeric(draft.reviewEvidence.storeHeader.headerLatinCandidates)
  }:null,
  taxBasis:draft?.taxBasis||'unknown',
  taxAllocationStatus:draft?.taxAllocationStatus||'unknown',
  taxDiagnostics:draft?.taxDiagnostics?{
   netSum:numeric(draft.taxDiagnostics.netSum),
   subtotal:numeric(draft.taxDiagnostics.subtotal),
   taxTotal:numeric(draft.taxDiagnostics.taxTotal)
  }:null,
  items:rows.map(({item,i})=>({
   rowId:item.ocrRowId||'row-'+(i+1),
   ocrName:String(item.ocrRawName||''),
   quantity:numeric(item.quantity),
   quantityUncertain:!!item.quantityUncertain,
   taxIncludedAmount:numeric(item.amount),
   amountOrigin:item.amountOrigin||'unknown',
   taxExcludedAmount:numeric(item.taxExcludedAmount),
   allocatedTax:numeric(item.allocatedTax)
  })),
  ...(nameLinkDiagnostics.length?{nameLinkDiagnostics}:{})
 },null,2);
}
// Retain bags for full receipt arithmetic and AI reference, omit from save.
 function isCheckoutBag(value){
  const label=String(value||'').normalize('NFKC').replace(/[\s*※]/g,'');
  return /^(?:有料)?レジ袋(?:(?:[1-9]\d*(?:L|リットル|号|枚))|SS|S|M|L|LL|XL|特大|大|中|小|ミニ|有料|料金|代)*$/i.test(label);
 }
 function excludeCheckoutBags(draft){
  for(const item of draft.items||[]){
   if(isCheckoutBag(item.ocrRawName??item.name)){
    item.autoExcluded='checkout-bag';item.pendingDeletion=true;
   }
  }
  return draft;
 }
 function excludedBags(draft){
  return (draft?.items||[]).filter(item=>item.autoExcluded==='checkout-bag'&&item.pendingDeletion);
 }
 function fromOcrItem(item,{rowId,taxBasis}={}){
  const printedName=String(item.name||'').trim();
  const price=validAmount(item.taxIncludedAmount)?item.taxIncludedAmount:'';
  const issues=[...(item.issues||[])];
  if(price==='')issues.push('税込金額を原本で確認');
  const uncertain=item.quantity==null||item.quantitySource==='default'||
   item.quantitySource==='inferred_candidate';
  const excluded=taxBasis==='excluded'&&validAmount(item.netAmount)?item.netAmount:null;
  return {
   name:printedName,ocrRawName:printedName,ocrRowId:rowId,
   // Keep a mathematically supported OCR quantity candidate visible, but
   // never promote an ambiguous glyph to a verified printed quantity.
   // Replacing every uncertain quantity with 1 hid the candidate in R04.
   quantity:validQuantity(item.quantity)?item.quantity:1,quantityUncertain:uncertain,
   amount:price,taxExcludedAmount:excluded,ocrDiscount:item.discount||0,
   allocatedTax:item.allocatedTax??null,taxRate:item.taxRate??null,
   taxCalculation:item.taxCalculation||null,
   productId:'',autoLinked:false,issues,
   // These are unconfirmed calculation/recognition origins, not printed facts.
   amountOrigin:price===''?'unknown':item.taxCalculation?'allocated':'ocr-parsed',
   quantityOrigin:item.quantitySource==='printed'?'ocr-printed':'ocr-candidate'
  };
 }
 function applyAssistance(draft,result,{findProduct,findChain,isUnconfirmedBarcodeLine}={}){
  if(!draft||draft.source!=='ocr')throw Error('先に写真を読み取ってください');
  const rows=ocrRows(draft);
  if(!rows.length)throw Error('対応する読み取り明細がありません');
  const known=new Map(rows.map(({item,i})=>[item.ocrRowId||'row-'+(i+1),item]));
  if(known.size!==rows.length||result.items.length!==rows.length)
   throw Error('読み取り明細の行数またはIDが一致しません');
  const proposed=new Map();
  for(const entry of result.items){
   const original=known.get(entry.rowId);
   if(!original||proposed.has(entry.rowId)||
    String(original.ocrRawName||'')!==entry.ocrName)
    throw Error('読み取り行IDまたは原表記が一致しません');
   proposed.set(entry.rowId,entry);
  }
  const next={...draft,items:draft.items.map(x=>({...x})),
   matchedCount:0,unmatchedCount:0};
  // Store identity must come from app OCR or explicit user choice,
  // never from AI's interpretation of a photographic retailer logo.
  for(const {i} of rows){
   const item=next.items[i],rowId=item.ocrRowId||'row-'+(i+1);
   if(!proposed.has(rowId))throw Error('読み取り行IDが不足しています');
   if(isUnconfirmedBarcodeLine(item)){
    item.productId='';item.autoLinked=false;item.nameCandidate='';
    next.unmatchedCount++;continue;
   }
   const storeChanged=next.chainId!==draft.chainId;
   const productId=item.manuallyLinked||(!storeChanged&&item.productId)?
    item.productId:findProduct(item.ocrRawName||'',next.chainId);
   const proposedLine=proposed.get(rowId);
   // OCR correction and product registration suggestions are distinct draft inputs.
   // Only productSuggestion can become saved product_name_candidate in app.js.
   item.nameCandidate=proposedLine.nameCandidate||'';
   item.productSuggestion=proposedLine.productSuggestion||null;
   if(productId){
    item.productId=productId;item.autoLinked=!item.manuallyLinked;next.matchedCount++;
   }else{
    item.productId='';next.unmatchedCount++;
   }
   if(validAmount(proposedLine.amount)){
    // Re-confirming the same allocated total must not turn a calculated
    // tax-inclusive value into a supposedly photo-printed item amount.
    // A changed figure is a new photo candidate, not the old allocation.
    const unchangedAllocation=item.amountOrigin==='allocated'&&
     validAmount(Number(item.amount))&&Number(item.amount)===proposedLine.amount;
    item.amount=proposedLine.amount;
    item.amountOrigin=unchangedAllocation?'allocated':'chatgpt-photo-candidate';
    item.issues=(item.issues||[]).filter(x=>x!=='税込金額を原本で確認');
   }
   if(validQuantity(proposedLine.quantity)){
    item.quantity=proposedLine.quantity;item.quantityUncertain=false;
    item.quantityOrigin='chatgpt-photo-candidate';
   }
  }
  return next;
 }
 function fromChatGptRebuild(previous,result,findChain){
  if(!previous||previous.source!=='ocr'||
     result?.version!=='kurashi-receipt-rebuild-1'||
     !Array.isArray(result.items)||!result.items.length)
   throw Error('写真からの明細再解析データを確認してください');
  return excludeCheckoutBags({source:'chatgpt-rebuild',date:result.receiptDate||previous.date||'',dateFallback:!result.receiptDate&&!!previous.dateFallback,
   chainId:previous.chainId||null,chainName:previous.chainName||'',
   total:result.receiptTotal??null,
   printedCount:result.printedCount??null,ocrReplacedCount:previous.items.length,
   // Do not carry old row IDs, OCR names, product associations or
   // OCR-specific unresolved observations into a fresh photo reconstruction.
   items:result.items.map(line=>({
    name:line.name||'',inferredName:line.name||'',inputOrigin:'photo',
    productSuggestion:line.productSuggestion||null,
    quantity:line.quantity??1,quantityUncertain:line.quantity===null,
    amount:line.amount===null?'':line.amount,
    productId:'',manuallyLinked:false,autoLinked:false,
    quantityOrigin:'chatgpt-photo-candidate',amountOrigin:'chatgpt-photo-candidate',
    issues:[]
   }))});
 }
 // ReviewModel is derived from the old draft. It never marks any item
 // photo-confirmed, even if quantity/total arithmetic matches exactly.
 function evaluateDraft(draft,formItems=null){
  const items=formItems??(draft?.items||[]).filter(item=>!item.pendingDeletion);
  const excluded=draft?.pricing?(draft.items||[]).filter(i=>i.pendingDeletion):excludedBags(draft);
  const adjust=(printed,key,valid)=> {
   if(!Number.isSafeInteger(printed))return null;
   if(excluded.some(x=>x[key]===''||x[key]==null||!valid(Number(x[key]))))return null;
   const adjusted=printed-excluded.reduce((sum,x)=>sum+Number(x[key]),0);
   return adjusted>=0?adjusted:null;
  };
  return validation.evaluateDraft({items,
   printedCount:adjust(draft?.printedCount,'quantity',validQuantity),
   total:adjust(draft?.total,'amount',validAmount)
  });
 }
 function buildReviewModel(draft,{formItems=null}={}){
  if(!draft||!Array.isArray(draft.items))return null;
  const ids=draft.reviewEvidence?.itemSources||[];
  const evidence=new Map(ids.map(x=>[x.rowId,x]));
  const items=draft.items.map((item,i)=>{
   const ocr=typeof item.ocrRawName==='string'&&!['manual','photo'].includes(item.inputOrigin);
   const value=String(item.amount??'').trim();
   const amount=value!==''&&validAmount(Number(value))?Number(value):null;
   const quantity=validQuantity(Number(item.quantity))?Number(item.quantity):null;
   return {
    rowId:ocr?item.ocrRowId||'row-'+(i+1):null,
    lineOrder:i+1,
    originalOcrName:ocr?item.ocrRawName:null,
    photoName:item.inputOrigin==='photo'?item.name||null:null,
    proposedName:item.inferredName||item.nameCandidate||null,
    displayName:item.name||'',
    productId:item.productId||null,
    quantity:{value:quantity,origin:item.quantityOrigin||(
     ocr?'ocr-candidate':item.inputOrigin==='photo'?'chatgpt-photo-candidate':'manual'),
     uncertain:!!item.quantityUncertain},
    amount:{value:amount,origin:item.amountOrigin||(
     ocr?'ocr-parsed':item.inputOrigin==='photo'?'chatgpt-photo-candidate':'manual'),
     basis:'included',printedBasis:item.linePricing?.taxBasis??null,printedAmount:item.linePricing?.printedAmount??null,discount:item.linePricing?.individualDiscount??item.ocrDiscount??null,
     excludedAmount:item.taxExcludedAmount??null,allocatedTax:item.allocatedTax??null},
    // A successful calculation is never the same as confirming a photo.
    photoConfirmed:false,
    sourceEvidence:ocr?evidence.get(item.ocrRowId)||null:null,
    issues:[...(item.issues||[])]
   };
  });
  return {version:VERSION,source:draft.source,items,
   printedTotal:draft.total??null,printedCount:draft.printedCount??null,
   unresolvedRows:[...(draft.reviewEvidence?.unresolvedRows||[])],
   validation:evaluateDraft(draft,formItems),
   individuallyConfirmed:false};
 }

 // The draft's item.amount remains a gross comparison amount for legacy
 // name/stock logic. New pricing forms bind to printedAmount instead.
 const pricing=()=>root.KurashiReceiptPricing??globalThis.KurashiReceiptPricing;
 const intOrNull=v=>v==null||v===''||!/^\d+$/.test(String(v))||!Number.isSafeInteger(Number(v))?null:Number(v);
 function readJson(v){try{return typeof v==='string'?JSON.parse(v):null}catch(_){return null}}
 function attachPricing(draft,input){
  if(!draft||!input||!Array.isArray(input.lines)||input.lines.length!==draft.items.length)
   throw Error('明細と価格情報が一致しません');
  const {lines,...receipt}=input;
  draft.pricing={...receipt};
  draft.pricingRequired=true;
  draft.taxBasis=receipt.taxBasis||'unknown';
  draft.total=receipt.printedTotal;
  draft.printedCount=receipt.printedCount;
  draft.items.forEach((item,i)=>{item.linePricing={...lines[i]};item.quantity=lines[i].quantity??'';});
  refreshPricing(draft);
  return draft;
 }
 function calculatePricing(draft){
  if(!draft?.pricing||!pricing())return {status:'unresolved',reason:'missing_pricing_evidence'};
  const lines=draft.items.map(item=>item.linePricing?{...item.linePricing,
   quantity:intOrNull(item.quantity),excluded:!!item.pendingDeletion}:null);
  if(lines.some(l=>!l))return {status:'unresolved',reason:'missing_line_evidence'};
  return pricing().calculate({...draft.pricing,lines});
 }
 function refreshPricing(draft){
  const result=calculatePricing(draft);
  draft.taxAllocationStatus=result.status==='calculated'?'allocated':'unresolved';
  if(!draft.pricing)return result;
  const byKey=new Map((result.lines||[]).map(l=>[l.lineKey,l]));
  draft.items.forEach(item=>{
   const l=byKey.get(item.linePricing?.lineKey);
   item.amount=l?l.line_total_tax_included:'';
   if(l){item.taxExcludedAmount=l.taxBasis==='excluded'?l.netAmount:null;item.allocatedTax=l.allocatedTax;
    item.amountOrigin='allocated';}
   else {item.amountOrigin='unknown';item.taxExcludedAmount=null;item.allocatedTax=null;}
  });
  return result;
 }
 function pricingPayload(draft){
  const result=calculatePricing(draft);
  if(result.status!=='calculated')return result;
  const byKey=new Map(result.lines.map(l=>[l.lineKey,l]));
  const active=draft.items.filter(i=>!i.pendingDeletion);
  const excluded=draft.items.filter(i=>i.pendingDeletion);
  const evidence=(i,excluded)=>({...i.linePricing,version:1,quantity:intOrNull(i.quantity),excluded});
  const receipt={...draft.pricing,lineKeys:draft.items.map(i=>i.linePricing.lineKey),
   excludedLines:excluded.map(i=>({reason:i.autoExcluded==='checkout-bag'?'checkout-bag':'user-excluded',linePricing:evidence(i,true)}))};
  const items=active.map(i=>{
   const line=byKey.get(i.linePricing.lineKey);
   return {quantity:line.quantity,line_pricing:evidence(i,false),
    line_total_tax_included:line.line_total_tax_included,
    line_total_before_discount_tax_included:line.line_total_before_discount_tax_included};
  });
  const stored=pricing().storage(receipt,items);
  return stored.status==='calculated'?{status:'calculated',receipt:stored.wireReceipt,items,result}:stored;
 }
 function loadSavedPricing(draft,record,rows){
  if(!record?.receipt_pricing)return draft;
  const parent=readJson(record.receipt_pricing);
  if(!parent||!Array.isArray(parent.lineKeys)||!Array.isArray(parent.excludedLines))throw Error('保存済み価格情報を確認できません');
  const map=new Map();
  rows.forEach((row,i)=>{
   const evidence=readJson(row.line_pricing);
   if(!evidence)throw Error('保存済み明細の価格情報を確認できません');
   const {calculated,...linePricing}=evidence;
   map.set(linePricing.lineKey,{item:draft.items[i],linePricing});
  });
  for(const e of parent.excludedLines){
   const l=e.linePricing;
   if(!l||map.has(l.lineKey))throw Error('登録対象外明細を確認できません');
   map.set(l.lineKey,{linePricing:l,item:{name:e.reason==='checkout-bag'?'レジ袋':'',
    inputOrigin:'manual',quantity:l.quantity,amount:'',productId:'',pendingDeletion:true,
    ...(e.reason==='checkout-bag'?{autoExcluded:'checkout-bag'}:{}),issues:[]}});
  }
  if(map.size!==parent.lineKeys.length||parent.lineKeys.some(k=>!map.has(k)))throw Error('保存済み価格情報の明細が一致しません');
  draft.items=parent.lineKeys.map(k=>map.get(k).item);
  return attachPricing(draft,{version:1,taxBasis:parent.taxBasis,printedTotal:parent.printedTotal,
   printedCount:parent.printedCount,printedSubtotals:parent.printedSubtotals,
   printedTaxes:parent.printedTaxes,groupDiscounts:parent.groupDiscounts,
   lines:parent.lineKeys.map(k=>map.get(k).linePricing)});
 }
 function applyPricingResponse(previous,response,opts){
  if(!response?.pricingInput)throw Error('価格情報を確認してください');
  const rebuilding=response.version==='kurashi-receipt-rebuild-2';
  const legacy={...response,version:rebuilding?'kurashi-receipt-rebuild-1':'kurashi-receipt-assist-1',
   receiptTotal:response.pricingInput.printedTotal,printedCount:response.pricingInput.printedCount,
   items:response.items.map(i=>({...i,quantity:i.linePricing.quantity,amount:null}))};
  let next;
  if(rebuilding)next=fromChatGptRebuild(previous,legacy,opts.findChain);
  else{
   next=applyAssistance(previous,legacy,opts);
   // Pricing A cannot silently retain a manually inserted row that has no
   // corresponding photographic evidence. Ask for B instead.
   if(next.items.length!==response.items.length)throw Error('写真から再解析する形式で取り込んでください');
  }
  next.recordType='receipt';
  next.date=response.receiptDate||next.date;
  next.dateFallback=!response.receiptDate&&!!next.dateFallback;
  if(!next.chainId&&response.storeName&&opts.findChain){
   const chain=opts.findChain(response.storeName);
   if(chain)next.chainId=chain.id;
   else next.chainName=response.storeName;
  }
  return attachPricing(next,response.pricingInput);
 }

 root.KurashiReceiptReview={VERSION,ocrRows,ocrReference,fromOcrItem,
  attachPricing,calculatePricing,refreshPricing,pricingPayload,loadSavedPricing,applyPricingResponse,readJson,
  applyAssistance,fromChatGptRebuild,evaluateDraft,buildReviewModel,isCheckoutBag,excludeCheckoutBags,excludedBags};
})(typeof window==='undefined'?globalThis:window);
