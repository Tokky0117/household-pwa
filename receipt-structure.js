/* Recognition-independent receipt extraction. No I/O, persistence or product matching. */
(function(root){
 'use strict';
 const lineRules=root.KurashiReceiptLineRules;
 const itemAssembler=root.KurashiReceiptItemAssembler;
 const {norm,num,skuRow,ambiguousUnitRow,registerMetadata,janHeader,janTaxPrice,
  quantityUnit,quantityUnitKo,quantityPrice,pointQuantityPrice,pointQuantityUnit,rateSubtotal,externalRateTax,pointCode,divider,janQuantityPrice,pricedWithYen,pricedPlain,name,validJan13}=lineRules;
 function parse(source){
  const rawText=String(source||''), items=[], warnings=[], adjustments=[];
  const taxBreakdown=[],rateBases=new Map(),rateCounts=new Map(),rateSubtotals=new Map(),pricingGroups=[];
  let pricingDiscountUncertain=false;
  let rateSummaryConflict=false,groupStart=null;
  const lines=rawText.split(/\r?\n/);
  const lineTokens=lines.map((raw,i)=>({...lineRules.classifyLine(raw),line:i+1}));
  let pending=null,last=null,janPending=null,coupon=false,summary=false,discountPending=null,countPending=false;
  let splitQuantity=null;
  let receiptTotal=null,subtotal=null,taxTotal=null,printedCount=null;
  const receiptTotals=[],printedCounts=[];
  const recordTotal=value=>{receiptTotals.push(value);receiptTotal=value;};
  const warn=(code,line)=>warnings.push({code,line});
  const add=(rawName,q,unit,amount,indices)=>{
   if(!Number.isSafeInteger(amount)||amount<0||amount>1000000||q<1||q>99){warn('invalid_item',indices[0]);return;}
   if(pending&&norm(pending.raw)!==norm(rawName)&&
    !indices.includes(pending.line))warn('unpriced_name',pending.line);
   last=itemAssembler.makeItem(rawName,q,unit,amount,indices,lines);
   items.push(last);pending=null;return last;
  };
  const discount=(amount,i,label='')=>{
   if(!last){adjustments.push({amount:-amount,sourceLine:i});warn('unassigned_discount',i);return;}
   const before=last.netAmount;
   const prev=last.sourceLines.at(-1);
   const adjacent=prev===i-1||prev===i-2&&lineTokens[i-2]?.text===label;
   const attributable=adjacent&&!pending;
   Object.assign(last,itemAssembler.applyDiscount(last,amount,i,lines[i-1]));
   // A classification-wide offer printed directly after a product is a
   // separate adjustment, even if the legacy net total allocates it here.
   if(/^分類一括割引/.test(label)&&before>=amount&&attributable){
    pricingGroups.push({amount,itemIndices:[items.indexOf(last)],allocations:[amount],sourceLine:i});
   }else if(/一括|まとめ|全品/.test(label)){
    pricingDiscountUncertain=true;
   }
  };
  for(let i=0;i<lines.length;i++){
   const l=lineTokens[i].text;if(!l)continue;const ix=i+1;let m;
   if(splitQuantity){
    // Accept the next stand-alone price only when the multiplication is exact.
    const standalone=l.match(/^[¥￥]?([\d,]+)$/);
    const info=splitQuantity;splitQuantity=null;
    if(standalone&&num(standalone[1])===info.quantity*info.unit){
     const item=add(info.raw,info.quantity,info.unit,num(standalone[1]),
      [info.nameLine,info.quantityLine,ix]);
     if(item)item.quantitySource='printed';
     continue;
    }
    warn('ambiguous_quantity_row',info.quantityLine);
   }
   if(countPending){
    countPending=false;
    if(m=l.match(/^(\d{1,3})\s*点?$/)){
     printedCount=+m[1];printedCounts.push(printedCount);continue;
    }
   }
   if(m=l.match(rateSubtotal)){
    const rate=+m[1],base=num(m[3]),count=m[2]===undefined?null:+m[2];
    if((rateSubtotals.has(rate)&&(rateSubtotals.get(rate)!==base||rateCounts.get(rate)!==count))||
       (rateBases.has(rate)&&rateBases.get(rate)!==base)){
     rateSummaryConflict=true;warn('conflicting_tax_rate_bases',ix);
    }
    rateSubtotals.set(rate,base);rateBases.set(rate,base);rateCounts.set(rate,count);
    summary=true;pending=null;janPending=null;continue;
   }
   if(m=l.match(externalRateTax)){
    taxTotal=(taxTotal||0)+num(m[2]);taxBreakdown.push({rate:+m[1],amount:num(m[2]),sourceLine:ix});
    summary=true;pending=null;janPending=null;continue;
   }
   const tax=l.match(/^(?:\(?(?:内|税)\s*(8|10)%(?: 対象 [¥]?[\d,]+)?\s*[¥]([\d,]+)\)?|内消費税 (8|10)\.00% ¥([\d,]+)|(?:8|10)%\s*対象\s+[¥]?[\d,]+\s*\(\s*消費税\s*[¥]?([\d,]+)\s*\))$/);
   const targetTax=l.match(/^\(\s*(8|10)%\s*対象消費税\s*[¥]?([\d,]+)\s*\)$/);
   if(tax&&!/^税\s*(?:8|10)\s*%/.test(l)){const amount=num(tax[2]||tax[4]||tax[5]);taxBreakdown.push({rate:Number(tax[1]||tax[3]||l.match(/^(8|10)/)[1]),amount,sourceLine:ix});}
   if(targetTax)taxBreakdown.push({rate:+targetTax[1],amount:num(targetTax[2]),sourceLine:ix});
   if(m=l.match(/^(?:\*+\s*)?(?:合\s*計|お買上)\s*[¥\\]?\s*([\d,]+)$/)){recordTotal(num(m[1]));summary=true;pending=null;janPending=null;continue;}
   // "合 33 ¥1,985": OCR merges summary label and count.
   // This pattern is admissible only after an actual subtotal.
   if(m=l.match(/^合\s*\d{1,2}\s*¥([\d,]+)$/)){
    // Without a genuine subtotal, an OCR-mangled "合 33" is ambiguous:
    // do not turn the total into a purchasable line item.
    if(summary)recordTotal(num(m[1]));
    else warn('ambiguous_total_label',ix);
    pending=null;janPending=null;continue;
   }
   if(m=l.match(/^小計(?:金額)?\s*[¥]?\s*([\d,]+)$/)){subtotal=num(m[1]);summary=true;pending=null;janPending=null;continue;}
   if(m=l.match(/^(?:(?:お|御)?買上(?:げ)?点数|買上品数|購入点数)\s*[:：]?\s*(\d{1,3})(?:\s*点)?(?:\s*\([A-Za-z0-9]{1,3}\))?$/)){printedCount=+m[1];printedCounts.push(printedCount);continue;}
   // A truncated footer cannot become an extra merchandise item.
   if(/^(?:(?:お|御)?買上(?:げ)?点数|買上品数|購入点数)(?:\s*[:：]?)?$/.test(l)){
    warn('unreadable_printed_count',ix);countPending=true;pending=null;continue;
   }
   if(m=l.match(/^(?:税\s*(8|10)\s*%|外税(?:額)?\s*(8|10)\s*%|消費税\s*(8|10)\s*%)\s*[¥￥]([\d,]+)$/)){
    const rate=Number(m[1]||m[2]||m[3]),amount=num(m[4]);
    taxTotal=(taxTotal||0)+amount;
    taxBreakdown.push({rate,amount,sourceLine:ix});
    continue;
   }
   // Per-rate taxable base can be printed separately from the rate's tax.
   if(m=l.match(/^\(?\s*(?:外税|内税)?\s*(8|10)\s*%\s*対象(?:額)?\s*[¥￥]([\d,]+)\s*\)?$/)){
    const rate=+m[1],base=num(m[2]);
    if(rateBases.has(rate)&&rateBases.get(rate)!==base)warn('conflicting_tax_rate_bases',ix);
    rateBases.set(rate,base);continue;
   }
   if(summary){
    // A footer-level offer without an explicit scope must never be inferred
    // from a store name or treated as a product's individual discount.
    if(!lineRules.isPaymentOrFooter(l)&&lineRules.isDiscountLabel(l))pricingDiscountUncertain=true;
    continue;
   }
   if(divider.test(l)){groupStart=items.length;pending=null;continue;}
   if(pointCode.test(l)){if(pending){warn('unpriced_name',pending.line);pending=null;}continue;}
   // Some OCR layouts split "分類一括割引 10%" and its negative amount.
   // Pair only the immediately following standalone negative number.
   if(discountPending!==null){
    const negative=lineRules.readNegativeAmount(l,true);
    if(negative!==null){
     discount(negative,ix,lineTokens[discountPending-1].text);discountPending=null;continue;
    }
    pricingDiscountUncertain=true;
    discountPending=null;
   }
   if(registerMetadata.test(l)){pending=null;continue;}
   // Barcode -> name -> tax-inclusive price. Fail closed when incomplete.
   if(m=l.match(janHeader)){
  if(janPending)warn('jan_incomplete_item',janPending.line);
    janPending={line:ix,code:m[1],nameLine:null,rawName:null};
    pending=null;last=null;continue;
   }
   if(janPending){
    if(!janPending.rawName){
     if(/^\d|^(?:小計|合計|内税|決済|クレジット|楽天ペイ)/.test(l)){
      warn('jan_missing_product_name',janPending.line);janPending=null;
     }else{
      janPending.rawName=lines[i];janPending.nameLine=ix;continue;
     }
    }else if(m=l.match(janTaxPrice)){
     const item=add(janPending.rawName,1,null,num(m[1]),
      [janPending.line,janPending.nameLine,ix]);
     if(item){
      item.productCode=janPending.code;item.taxBasis='included';
      item.janChecksumValid=validJan13(janPending.code);
      if(!item.janChecksumValid){
       item.issues.push('invalid_jan_checksum');
       warn('invalid_jan_checksum',janPending.line);
      }
     }
     janPending=null;continue;
    }else{
     warn('jan_missing_price',janPending.line);janPending=null;
    }
   }
   if(/^CPN$/i.test(l)){coupon=true;pending=null;continue;}
   if(m=l.match(skuRow)){
    const sku=lineRules.interpretWarehouseRow(m);
    if(sku.status!=='valid'){warn('invalid_sku_amount',ix);pending=null;coupon=false;continue;}
    const {unit,total,quantity:q,quantityIssue:qtyIssue,originalQtyToken}=sku;
    if(m[5]){
     discount(total,ix);
     if(last){last.discountCodes=last.discountCodes||[];last.discountCodes.push(m[1]);}
     coupon=false;pending=null;continue;
    }
    if(pending){
     const item=add(pending.raw,q,unit,total,[pending.line,ix]);
     if(item){
     item.quantitySource=qtyIssue?'inferred_candidate':'printed';
     item.productCode=m[1];item.taxBasis='included';
     // Short quantity glyph only. Never store the entire OCR row in the
     // product verification report: it may contain unrelated text.
     item.ocrQuantityToken=originalQtyToken;
     if(qtyIssue)item.issues.push(qtyIssue);
    }
    }else warn(coupon?'coupon_positive_without_item':'orphan_sku',ix);
    coupon=false;pending=null;continue;
   }
   if(coupon){continue;}
   if(lineRules.isDiscountLabel(l)){
    const inlineDiscount=lineRules.readNegativeAmount(l,false);
    if(inlineDiscount!==null&&/^まとめ\s*(?:値引|割引)/.test(l)&&groupStart!==null&&items.length>groupStart){
     const rows=items.slice(groupStart),base=rows.reduce((sum,row)=>sum+row.netAmount,0);
     if(base>0&&inlineDiscount<=base&&new Set(rows.map(row=>/^\s*[※*]/.test(norm(row.rawName)))).size===1){
      const parts=rows.map((row,index)=>({row,index,part:Math.floor(row.netAmount*inlineDiscount/base),rem:(row.netAmount*inlineDiscount)%base}));
      const left=inlineDiscount-parts.reduce((sum,x)=>sum+x.part,0);
      const ranked=[...parts].sort((a,b)=>b.rem-a.rem||a.index-b.index);
      for(let j=0;j<left;j++)ranked[j].part++;
      for(const x of parts)Object.assign(x.row,itemAssembler.applyDiscount(x.row,x.part,ix,lines[i]));
      pricingGroups.push({amount:inlineDiscount,itemIndices:rows.map(row=>items.indexOf(row)),allocations:parts.map(x=>x.part),sourceLine:ix});
      groupStart=null;
     }else {warn('unassigned_discount',ix);adjustments.push({amount:-inlineDiscount,sourceLine:ix});}
    }else if(inlineDiscount!==null)discount(inlineDiscount,ix,l);
    else if(last)discountPending=ix;
    else pricingDiscountUncertain=true;
    // Discount rows never count as products.
    pending=null;continue;
   }
   if(m=l.match(pointQuantityPrice)){
    const q=+m[1],unit=num(m[2]),amount=num(m[3]);
    if(q>0&&unit>0&&q*unit===amount){
     if(pending){
      const item=add(pending.raw,q,unit,amount,[pending.line,ix]);
      if(item)item.quantitySource=l.includes('@')?'printed':'inferred_candidate';
     }else if(last&&last.sourceLines?.at(-1)===ix-1&&last.discount===0&&last.grossAmount===amount){
      Object.assign(last,itemAssembler.applyQuantity(last,q,unit,ix,lines[i]));
      if(!l.includes('@'))last.quantitySource='inferred_candidate';
     }else warn('orphan_quantity_price',ix);
    }else warn('ambiguous_quantity_row',ix);
    pending=null;continue;
   }
   if(m=l.match(pointQuantityUnit)){
    const q=+m[1],unit=num(m[2]);
    if(q>0&&unit>0&&pending)splitQuantity={raw:pending.raw,nameLine:pending.line,quantity:q,unit,quantityLine:ix};
    else if(q>0&&unit>0&&last&&last.sourceLines?.at(-1)===ix-1&&last.discount===0&&last.grossAmount===q*unit)
     Object.assign(last,itemAssembler.applyQuantity(last,q,unit,ix,lines[i]));
    else warn('ambiguous_quantity_row',ix);
    continue;
   }
   if(m=l.match(quantityUnit)){
    if(+m[1]<1||+m[1]>99){warn('invalid_quantity',ix);continue;}
    if(last)Object.assign(last,itemAssembler.applyQuantity(last,+m[1],num(m[2]),ix,lines[i]));
    else warn('orphan_quantity',ix);continue;
   }
   if(m=l.match(ambiguousUnitRow)){
    const unit=num(m[2]),total=num(m[3]),q=total/unit;
    if(pending&&Number.isSafeInteger(q)&&q>0&&q<=99&&m[1].startsWith(String(q))){
     const item=add(pending.raw,q,unit,total,[pending.line,ix]);
     if(item){item.quantitySource='inferred_candidate';item.issues.push('quantity_ocr_ambiguous');}
    }else warn('ambiguous_quantity_row',ix);
    pending=null;continue;
   }
   if(m=l.match(quantityUnitKo)){
    const q=+m[1],unit=num(m[2]);
    if(q<1||q>99||!Number.isSafeInteger(unit)||unit<=0){
     warn('invalid_quantity',ix);continue;
    }
    if(pending){
     splitQuantity={raw:pending.raw,nameLine:pending.line,
      quantity:q,unit,quantityLine:ix};
    }else if(last&&last.sourceLines?.[last.sourceLines.length-1]===ix-1&&
     last.discount===0&&last.grossAmount===q*unit){
     Object.assign(last,itemAssembler.applyQuantity(last,q,unit,ix,lines[i]));
    }else{
     warn(last&&last.sourceLines?.[last.sourceLines.length-1]===ix-1?
      'ambiguous_quantity_row':'orphan_quantity',ix);
    }
    continue;
   }
   if(m=l.match(quantityPrice)){
    if(num(m[3])<0){if(num(m[2])*(+m[1])!==num(m[3]))warn('discount_quantity_mismatch',ix);discount(-num(m[3]),ix);}
    else if(pending){const item=add(pending.raw,+m[1],num(m[2]),num(m[3]),[pending.line,ix]);if(item)item.quantitySource='printed';}
    else {
     const quantity=+m[1],unit=num(m[2]),amount=num(m[3]);
     // OCR may attach the full amount to the preceding name before it reads
     // the adjacent quantity annotation. Require independent arithmetic and
     // immediate adjacency; a printed count alone is never sufficient.
     if(last&&last.sourceLines?.[last.sourceLines.length-1]===ix-1&&
       last.discount===0&&Number.isSafeInteger(quantity)&&quantity>0&&quantity<=99&&
       Number.isSafeInteger(unit)&&unit>0&&unit*quantity===amount&&
       last.grossAmount===amount){
      Object.assign(last,itemAssembler.applyQuantity(last,quantity,unit,ix,lines[i]));
     }else warn('orphan_quantity_price',ix);
    }
    continue;
   }
   if(m=l.match(janQuantityPrice)){
    if(pending){const item=add(pending.raw,+m[2],num(m[3])/(+m[2]),num(m[3]),[pending.line,ix]);if(item){item.quantitySource='printed';item.productCode=m[1];}}
    else warn('orphan_product_code',ix);continue;
   }
   if(lineRules.isPaymentOrFooter(l)){
    pending=null;continue;
   }
   const priced=lineRules.recognizePricedName(l,lines[i]);
   if(priced){
    const {raw,candidate,amount,firstGroup}=priced;
    if(/^(?:(?:お|御)?買上(?:げ)?点数|買上品数|購入点数)/.test(candidate)){
     warn('unreadable_printed_count',ix);pending=null;continue;
    }
    // A stand-alone OCR fragment like "! ¥98" is a price, not a product.
    // A barcode may still stand alone as a name until geometry resolves it.
    if(!/税|対象|クレジット/.test(firstGroup)&&
     (/[\p{Letter}]/u.test(candidate)||/^\d{13}$/.test(candidate)))
     add(raw,1,null,amount,[ix]);
    else {warn('unassigned_price',ix);if(pending)warn('unpriced_name',pending.line);pending=null;last=null;}
    continue;
   }
   if(/^\(特売価格\)$/.test(l))continue;
   if(lineRules.isPossibleName(l)){
    if(pending)warn('unpriced_name',pending.line);
    pending={raw:lines[i],line:ix};
   }else {pending=null;}
  }
  if(discountPending!==null)pricingDiscountUncertain=true;
  if(splitQuantity)warn('ambiguous_quantity_row',splitQuantity.quantityLine);
  if(janPending)warn('jan_incomplete_item',janPending.line);
  if(pending)warn('unpriced_name',pending.line);
  if(coupon)warn('incomplete_coupon',null);
  // Competing totals/counts often indicate a second receipt in the photo.
  // Never silently replace an earlier value with the last OCR match.
  if(new Set(receiptTotals).size>1){receiptTotal=null;warn('conflicting_receipt_totals',null);}
  if(rateSubtotals.size&&!rateSummaryConflict){
   const rates=taxBreakdown.map(t=>t.rate);
   if(rates.length===rateSubtotals.size&&rates.every(rate=>rateSubtotals.has(rate))&&new Set(rates).size===rates.length){
    const rateSubtotalSum=[...rateSubtotals.values()].reduce((sum,value)=>sum+value,0);
    if(subtotal!==null&&subtotal!==rateSubtotalSum){warn('conflicting_tax_rate_bases',null);rateSummaryConflict=true;}
    else subtotal=rateSubtotalSum;
    if(!rateSummaryConflict&&[...rateCounts.values()].every(Number.isSafeInteger)){
     const count=[...rateCounts.values()].reduce((sum,value)=>sum+value,0);
     printedCounts.push(count);printedCount=count;
    }
   }
  }
  if(new Set(printedCounts).size>1){printedCount=null;warn('conflicting_printed_counts',null);}
  if(taxTotal===null&&taxBreakdown.length)taxTotal=taxBreakdown.reduce((s,x)=>s+x.amount,0);
  const sum=items.reduce((s,x)=>s+x.netAmount,0);
  const inferred=root.KurashiReceiptAmounts.inferMissingExternalTax({
   items,netSum:sum,lines,receiptTotal,subtotal,taxTotal,
   taxBreakdown,rateBases,adjustments,warnings
  });
  if(inferred){
   taxTotal=inferred.taxTotal;
   taxBreakdown.push(inferred.taxLine);
   warn(inferred.warningCode,null);
  }
  // Receipt-wide classification requires explicit tax evidence; never infer from total equality.
  const normalizedText=lines.map(norm).join('\n');
  const external=/外税|^税(?:8|10)%/m.test(normalizedText);
  const included=/内税|内消費税|内\s*(?:8|10)%|消費税.*\)/.test(normalizedText)||items.some(x=>x.taxBasis==='included');
  const taxBasis=external?'excluded':included?'included':'unknown';
  const hasExplicitIncludedItem=items.some(x=>x.taxBasis==='included');
  for(const item of items){item.taxBasis=taxBasis;item.taxIncludedAmount=taxBasis==='included'?item.netAmount:null;}
  const taxAllocation=rateSummaryConflict?{status:'unresolved',reason:'tax_rate_base_mismatch'}:root.KurashiReceiptAmounts.allocateExternalTax(items,{taxBasis,taxBreakdown,taxTotal,subtotal,receiptTotal,rateBases,rawText:normalizedText});
  if(taxBasis==='excluded'&&taxAllocation.status!=='allocated')warn('unresolved_tax_allocation',null);
  if(taxBasis==='unknown')warn('unknown_tax_basis',null);
  const validation=root.KurashiReceiptValidation.validateReceipt({
   items,adjustments,warnings,receiptTotal,subtotal,taxTotal,
   taxBreakdown,taxBasis,taxAllocation,printedCount
  });
  // Optional, non-persistent candidate-role evidence for future review logic.
  // No unknown line is removed here and no extra save blocker is introduced.
  const usedLines=new Set(items.flatMap(item=>item.sourceLines));
  const allItemLines=[...usedLines],first=allItemLines.length?Math.min(...allItemLines):null;
  const lastLine=allItemLines.length?Math.max(...allItemLines):null;
  // Unrecognized merchandise candidates immediately before the footer were
  // previously hidden by "summary=true". Preserve the row reference.
  const firstFooter=lineTokens.find(t=>lastLine!==null&&t.line>lastLine&&
   (t.role==='subtotal'||t.role==='total'))?.line??lineTokens.length+1;
  const candidateRoles=new Set(['name_candidate','priced_candidate','discount','negative_amount','quantity','sku','jan_header','jan_price']);
  const unresolvedByLine=new Map();
  for(const t of lineTokens){
   if(first!==null&&t.line>=first&&t.line<firstFooter&&
    candidateRoles.has(t.role)&&!usedLines.has(t.line))
    unresolvedByLine.set(t.line,{line:t.line,role:t.role,reasons:[]});
  }
  // Warning-backed rows outside this interval (e.g. an orphan price before
  // the first product) also remain traceable, without promoting them to items.
  const issueCodes=new Set(['unpriced_name','unassigned_price','unassigned_discount',
   'orphan_quantity','orphan_quantity_price','orphan_product_code','orphan_sku',
   'ambiguous_quantity_row','invalid_quantity','jan_incomplete_item','jan_missing_price',
   'jan_missing_product_name','coupon_positive_without_item']);
  for(const w of warnings){
   if(!issueCodes.has(w.code)||!Number.isInteger(w.line)||w.line<1||
    w.line>lineTokens.length||usedLines.has(w.line))continue;
   const t=lineTokens[w.line-1];
   if(!unresolvedByLine.has(w.line))
    unresolvedByLine.set(w.line,{line:w.line,role:t.role,reasons:[]});
   unresolvedByLine.get(w.line).reasons.push(w.code);
  }
  const unresolvedRows=[...unresolvedByLine.values()].sort((a,b)=>a.line-b.line);
  const lineRoles=lineTokens.map(t=>({line:t.line,role:t.role}));
  // Numeric evidence for the new pricing contract; leave the legacy
  // parse fields intact until the review UI is migrated.
  const pricingEvidence={groups:pricingGroups,discountScopeUncertain:pricingDiscountUncertain,
   rateBases:[...rateBases].map(([rate,amount])=>({rate,amount,count:rateCounts.get(rate)??null})),
   basisConflict:external&&hasExplicitIncludedItem,
   taxCategoryUncertain:/非課税|不課税|免税/.test(normalizedText)};
  return {rawText,items,adjustments,warnings,receiptTotal,subtotal,taxTotal,
   taxBreakdown,taxBasis,taxAllocation,printedCount,pricingEvidence,
   reconciliation:validation.reconciliation,validation,lineRoles,unresolvedRows};
 }
 // Backward-compatible public adapter: all warning scope decisions are shared.
 function warningScopes(receipt){
  return root.KurashiReceiptValidation.warningScopes(receipt);
 }
 // Export an explicitly user-reviewed shopping excerpt instead of the
 // surrounding payment/card/account text. A source item line is preserved
 // exactly (not "corrected" using product master data); summaries contain
 // only numeric amounts already parsed. If source line mapping is unsafe,
 // do not copy a possibly sensitive footer.
 function merchandiseExcerpt(receipt){
  if(!Array.isArray(receipt?.items)||!receipt.items.length||
    typeof receipt.rawText!=='string')throw Error('NO_MERCHANDISE');
  const raw=receipt.rawText.split(/\r?\n/);
  const sources=new Set();
  for(const item of receipt.items){
   if(!Array.isArray(item.sourceLines)||!item.sourceLines.length)
    throw Error('UNSAFE_MERCHANDISE');
   for(const line of item.sourceLines){
    if(!Number.isInteger(line)||line<1||line>raw.length)
     throw Error('UNSAFE_MERCHANDISE');
    sources.add(line);
   }
  }
  const excerpt=[...sources].sort((a,b)=>a-b).map(index=>raw[index-1].trim());
  if(excerpt.some(line=>!line||line.length>200||
    /(?:トークン|会員番号|カード番号|有効期限|承認番号|カード会社|クレジット売上票|楽天(?:ペイ|Pay|ポイント)|PayPay|決済|受付番号|取引(?:ID|ICD|番号)|電話番号|レシートNo)/i.test(line)||
    /(?:\d{4}[- ]?){3}\d{4}/.test(line)))
   throw Error('UNSAFE_MERCHANDISE');
  for(const tax of receipt.taxBreakdown||[]){
   if(![8,10].includes(tax.rate)||!Number.isSafeInteger(tax.amount)||tax.amount<0)
    throw Error('UNSAFE_MERCHANDISE');
   // "税10%" means EXCLUSIVE tax to the parser. Preserve an inclusive
   // receipt's tax basis explicitly when copying to another screen.
   if(receipt.taxBasis==='included')excerpt.push('(内'+tax.rate+'% ¥'+tax.amount+')');
   else if(receipt.taxBasis==='excluded')excerpt.push('税'+tax.rate+'% ¥'+tax.amount);
  }
  if(Number.isSafeInteger(receipt.receiptTotal)&&receipt.receiptTotal>=0)
   excerpt.push('お買上 ¥'+receipt.receiptTotal);
  if(Number.isSafeInteger(receipt.printedCount)&&receipt.printedCount>=0)
   excerpt.push('お買上点数 '+receipt.printedCount+'点');
  const result=excerpt.join('\n');
  if(result.length>12000)throw Error('MERCHANDISE_TOO_LONG');
  return result;
 }

 // Convert only supported numeric evidence into the new calculator input.
 // No raw OCR text, product names or photo bytes are stored in this object.
 // A candidate is not photo confirmation, even if the arithmetic matches.
 function pricingInput(receipt){
  const e=receipt?.pricingEvidence;
  const unresolved=reason=>({status:'unresolved',reason,input:null});
  if(!e||!receipt.items?.length)return unresolved('missing_pricing_evidence');
  if(e.discountScopeUncertain||receipt.adjustments?.length)return unresolved('uncertain_discount_scope');
  if(e.basisConflict||e.taxCategoryUncertain||!['included','excluded'].includes(receipt.taxBasis))
   return unresolved('uncertain_tax_basis_or_category');
  if(receipt.warnings?.some(w=>/^(?:conflicting_|ambiguous_|unassigned_|orphan_|invalid_item|invalid_quantity|unreadable_printed_count|incomplete_coupon|discount_quantity_mismatch)/.test(w.code)))
   return unresolved('uncertain_structure');
  const used=receipt.items.flatMap(x=>x.sourceLines||[]);
  if(receipt.warnings?.some(w=>w.code==='unpriced_name'&&w.line>=Math.min(...used)&&w.line<=Math.max(...used)))return unresolved('uncertain_structure');
  if(receipt.items.some(x=>x.issues?.some(issue=>['negative_net','unit_quantity_mismatch','quantity_ocr_ambiguous'].includes(issue))))
   return unresolved('uncertain_line_amount');
  const taxBasis=receipt.taxBasis;
  // Only actual printed tax rows are evidence; the calculator may derive
  // one missing external tax amount from a known rate and printed total.
  const printedTaxes=receipt.taxBreakdown.filter(t=>!t.evidence&&Number.isSafeInteger(t.sourceLine))
   .map(t=>({taxBasis,taxRate:t.rate,amount:t.amount}));
  const knownRates=[...new Set([...printedTaxes.map(t=>t.taxRate),...e.rateBases.map(t=>t.rate),
   ...receipt.taxBreakdown.filter(t=>t.evidence==='printed-total-minus-verified-net-items').map(t=>t.rate)])];
  const reducedMark=/[※＊*].{0,14}(?:軽減税率|軽減税|8\s*%)/.test(receipt.rawText)||
   /(?:軽減税率|軽減税|8\s*%).{0,14}[※＊*]/.test(receipt.rawText);
  const rowKey=i=>'line-'+(i+1);
  const groupAmounts=receipt.items.map(()=>0);
  for(const g of e.groups)g.itemIndices.forEach((index,j)=>groupAmounts[index]+=g.allocations[j]);
  const lines=receipt.items.map((item,i)=>{
   let rate=knownRates.length===1?knownRates[0]:null;
   if(knownRates.length===2&&knownRates.includes(8)&&knownRates.includes(10)&&reducedMark)
    rate=/^\s*[※＊*]/.test(item.rawName)?8:10;
   return {version:1,lineKey:rowKey(i),quantity:item.quantity,taxBasis,taxCategory:'taxable',taxRate:rate,
    printedAmount:item.grossAmount,printedAmountRole:'gross',printedUnitPrice:Number.isSafeInteger(item.unitPrice)?item.unitPrice:null,
    grossAmount:item.grossAmount,individualDiscount:item.discount-groupAmounts[i],excluded:false};
  });
  const groupDiscounts=e.groups.map((g,i)=>({key:'discount-'+(i+1),amount:g.amount,taxBasis,
   lineKeys:g.itemIndices.map(rowKey),taxAmounts:null}));
  const printedSubtotals=e.rateBases.map(t=>({taxBasis,taxRate:t.rate,taxCategory:'taxable',
   phase:'after-group',amount:t.amount,count:t.count}));
  if(receipt.subtotal!==null)printedSubtotals.push({taxBasis,taxRate:null,taxCategory:null,
   phase:'after-group',amount:receipt.subtotal,count:null});
  const input={version:1,taxBasis,printedTotal:receipt.receiptTotal,printedCount:receipt.printedCount,
   printedTaxes,printedSubtotals,groupDiscounts,lines};
  // Actual arithmetic is performed by the same receipt-pricing module used
  // in GAS. Do not transform a failed calculation into a valid legacy amount.
  return {status:'candidate',input,photoConfirmed:false};
 }

 root.KurashiReceiptStructure={parse,warningScopes,merchandiseExcerpt,pricingInput};
})(typeof window==='undefined'?globalThis:window);
