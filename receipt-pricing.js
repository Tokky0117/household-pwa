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
