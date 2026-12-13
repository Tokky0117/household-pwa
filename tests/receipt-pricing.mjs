// Synthetic numbers only; never include household receipts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../receipt-pricing.js',import.meta.url),'utf8');
const pricing=vm.runInNewContext(source+';KurashiReceiptPricing');
let passed=0;
function check(label,fn){fn();passed++;console.log('PASS pricing: '+label);}
const plain=value=>JSON.parse(JSON.stringify(value));
const line=(lineKey,printedAmount,options={})=>({lineKey,printedAmount,quantity:1,
 taxBasis:'excluded',taxRate:10,taxCategory:'taxable',printedUnitPrice:null,
 grossAmount:printedAmount,printedAmountRole:'gross',individualDiscount:0,excluded:false,...options});
const receipt=(lines,options={})=>({version:1,taxBasis:'excluded',lines,
 printedTotal:null,printedCount:null,printedTaxes:[],printedSubtotals:[],groupDiscounts:[],...options});
const discount=(key,amount,lineKeys,options={})=>({key,amount,lineKeys,taxBasis:'excluded',taxAmounts:null,...options});
const tax=(taxRate,amount,taxBasis='excluded')=>({taxRate,amount,taxBasis});
const subtotal=(taxRate,amount,phase='after-group',count=null,taxCategory='taxable',taxBasis='excluded')=>
 ({taxRate,amount,phase,count,taxCategory,taxBasis});
function calc(input){
 const snapshot=JSON.stringify(input);
 const result=pricing.calculate(input);
 assert.equal(JSON.stringify(input),snapshot,'must not mutate receipt evidence');
 assert.equal(result.status,'calculated',JSON.stringify(result));
 assert.equal(result.photoConfirmed,false);
 assert.equal(result.total,result.registeredTotal+result.excludedTotal);
 assert.equal(result.count,result.registeredCount+result.excludedCount);
 assert.equal(result.total,result.lines.reduce((sum,r)=>sum+r.line_total_tax_included,0));
 return plain(result);
}
function fail(input,reason){
 const result=pricing.calculate(input);
 assert.equal(result.status,'unresolved',JSON.stringify(result));
 assert.equal(result.reason,reason);
 assert.equal(result.lines,undefined,'no authoritative price on unresolved result');
}
check('external tax and whole-receipt discount',()=>{
 const input=receipt([line('a',300),line('b',800,{quantity:2,printedUnitPrice:400})],{
  printedTotal:1089,printedCount:3,groupDiscounts:[discount('g',110,['a','b'])],
  printedTaxes:[tax(10,99)],printedSubtotals:[subtotal(10,1100,'before-group'),subtotal(10,990)]});
 const result=calc(input);
 assert.deepEqual(result.lines.map(r=>r.displayAmount),[300,800]);
 assert.deepEqual(result.lines.map(r=>r.netAmount),[270,720]);
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[297,792]);
 assert.deepEqual(result.lines.map(r=>r.line_total_before_discount_tax_included),[330,880]);
 assert.equal(result.lines[1].line_total_tax_included/result.lines[1].quantity,396);
 assert.deepEqual(plain(pricing.calculate(input)),result,'deterministic');
});
check('individual discount and already net printed amount',()=>{
 const result=calc(receipt([line('a',100,{individualDiscount:20}),
  line('b',80,{printedAmountRole:'net',grossAmount:100,individualDiscount:20})],
  {printedTotal:176,printedTaxes:[tax(10,16)]}));
 assert.deepEqual(result.lines.map(r=>r.displayAmount),[80,80]);
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[88,88]);
 assert.deepEqual(result.lines.map(r=>r.line_total_before_discount_tax_included),[110,110]);
});
check('unknown original price stays unknown',()=>{
 const result=calc(receipt([line('a',80,{printedAmountRole:'net',grossAmount:null,individualDiscount:20})],
  {printedTotal:88,printedTaxes:[tax(10,8)]}));
 assert.equal(result.lines[0].line_total_before_discount_tax_included,null);
});
check('limited scope, multiple discounts, printed-order tie',()=>{
 const result=calc(receipt([line('a',100),line('b',100),line('c',100)],{
  printedTotal:303,groupDiscounts:[discount('g1',1,['b','a']),discount('g2',24,['a','b'])],
  printedTaxes:[tax(10,28)]}));
 assert.deepEqual(result.lines.map(r=>r.groupAllocations.map(a=>a.amount)),[[1,12],[0,12],[]]);
 assert.deepEqual(result.lines.map(r=>r.netAmount),[87,88,100]);
 assert.equal(result.lines[2].line_total_tax_included,110);
});
check('reduced and standard tax; independent printed tax',()=>{
 const result=calc(receipt([line('a',100,{taxRate:8}),line('b',100)],{
  printedTaxes:[tax(8,8),tax(10,10)],printedTotal:218,
  printedSubtotals:[subtotal(8,100,'after-group',1),subtotal(10,100,'after-group',1)]}));
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[108,110]);
});
check('cross-rate explicit discount split takes priority',()=>{
 const result=calc(receipt([line('a',100,{taxRate:8}),line('b',100)],{
  groupDiscounts:[discount('g',30,['a','b'],{taxAmounts:[
   {taxBasis:'excluded',taxRate:8,taxCategory:'taxable',amount:10},
   {taxBasis:'excluded',taxRate:10,taxCategory:'taxable',amount:20}]})],
  printedTaxes:[tax(8,7),tax(10,8)],printedTotal:185,
  printedSubtotals:[subtotal(8,90),subtotal(10,80)]}));
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[97,88]);
});
check('cross-rate proportional split needs matching per-rate subtotal evidence',()=>{
 const input=receipt([line('a',100,{taxRate:8}),line('b',100)],{
  groupDiscounts:[discount('g',20,['a','b'])],printedTaxes:[tax(8,7),tax(10,9)],printedTotal:196});
 fail(input,'uncertain_discount_tax_split');
 assert.equal(calc({...input,printedSubtotals:[subtotal(8,90),subtotal(10,90)]}).total,196);
 fail({...input,printedSubtotals:[subtotal(8,89),subtotal(10,91)]},'subtotal_mismatch');
});
check('inclusive tax not added, before discount preserved',()=>{
 const result=calc(receipt([line('a',110,{taxBasis:'included'})],{taxBasis:'included',
  printedTotal:99,groupDiscounts:[discount('g',11,['a'],{taxBasis:'included'})],
  printedTaxes:[tax(10,9,'included')]}));
 assert.equal(result.lines[0].line_total_tax_included,99);
 assert.equal(result.lines[0].line_total_before_discount_tax_included,110);
 assert.equal(result.lines[0].allocatedTax,0);
});
check('mixed basis, exempt line, inclusive unknown rate',()=>{
 const result=calc(receipt([line('a',100),line('b',108,{taxBasis:'included',taxRate:null}),
  line('c',50,{taxCategory:'exempt',taxRate:0})],{taxBasis:'mixed',printedTotal:268,
  printedTaxes:[tax(10,10)]}));
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[110,108,50]);
});
check('single known rate missing tax inferred from total, not printed',()=>{
 const result=calc(receipt([line('a',100)],{printedTotal:110}));
 assert.equal(result.taxEvidence[0].origin,'derived-from-total');
 fail(receipt([line('a',100)],{printedTotal:111}),'printed_tax_rate_mismatch');
 fail(receipt([line('a',100,{taxRate:8}),line('b',100)],{printedTotal:218}),'missing_printed_tax');
});
check('largest remainder tax and zero-price line',()=>{
 const result=calc(receipt([line('a',5),line('b',5),line('z',0)],
  {printedTotal:11,printedTaxes:[tax(10,1)]}));
 assert.deepEqual(result.lines.map(r=>r.line_total_tax_included),[6,5,0]);
 assert.deepEqual(result.lines.map(r=>r.line_total_before_discount_tax_included),[6,5,0]);
});
check('excluded bag included in tax and receipt, restore preserves allocations',()=>{
 const input=receipt([line('bag',5,{excluded:true}),line('a',100)],
  {printedTotal:116,printedCount:2,printedTaxes:[tax(10,11)]});
 const result=calc(input);
 assert.equal(result.excludedTotal,6);
 assert.equal(result.registeredTotal,110);
 assert.equal(result.registeredCount,1);
 const restored=calc({...input,lines:input.lines.map(r=>({...r,excluded:false}))});
 assert.equal(restored.registeredTotal,116);
 assert.deepEqual(restored.lines.map(r=>r.allocatedTax),result.lines.map(r=>r.allocatedTax));
});
check('point payment is not a merchandise discount; absent total remains unknown',()=>{
 const result=calc(receipt([line('a',100)],{printedTaxes:[tax(10,10)]}));
 assert.equal(result.printedTotal,null);
 assert.equal(result.checks.total,'unknown');
 assert.equal(result.total,110);
 fail(receipt([line('a',100)],{printedTotal:90,printedTaxes:[tax(10,10)]}),'receipt_total_mismatch');
});
check('unresolved and conflicting evidence fail closed',()=>{
 const a=line('a',100),base=receipt([a],{printedTotal:110,printedTaxes:[tax(10,10)]});
 fail({...base,lines:[{...a,taxRate:null}]},'uncertain_item_tax_rate');
 fail({...base,lines:[{...a,printedAmount:null}]},'unknown_line_amount');
 fail({...base,lines:[{...a,individualDiscount:null}]},'unknown_or_invalid_individual_discount');
 fail({...base,lines:[{...a,printedUnitPrice:99}]},'unit_quantity_mismatch');
 fail({...base,lines:[a,a]},'duplicate_line_key');
 fail({...base,printedCount:2},'receipt_count_mismatch');
 fail({...base,printedTotal:111},'receipt_total_mismatch');
 fail({...base,printedTaxes:[tax(10,10),tax(10,10)]},'duplicate_or_unmatched_tax');
 fail({...base,printedSubtotals:[subtotal(10,99)]},'subtotal_mismatch');
 fail({...base,groupDiscounts:[discount('g',10,null)]},'invalid_or_unknown_discount_scope');
 fail({...base,groupDiscounts:[discount('g',10,['b'])]},'unknown_discount_line');
 fail({...base,groupDiscounts:[discount('g',101,['a'])]},'discount_exceeds_base');
 fail({...base,groupDiscounts:[discount('g',10,['a'],{taxBasis:'included'})]},'discount_tax_basis_mismatch');
});
check('unsafe integer and product overflow',()=>{
 fail(receipt([line('a',Number.MAX_SAFE_INTEGER)],{printedTaxes:[tax(10,1)]}),'unsafe_arithmetic');
 fail(receipt([line('a',100,{quantity:1.5})]),'invalid_line');
 fail(receipt([line('a',-1)]),'invalid_line');
});
check('half-yen hypothetical before price, no second tax on it',()=>{
 const result=calc(receipt([line('a',15,{individualDiscount:5})],{printedTotal:11,printedTaxes:[tax(10,1)]}));
 assert.equal(result.lines[0].line_total_before_discount_tax_included,17);
 assert.equal(result.lines[0].beforeDiscountOrigin,'hypothetical-tax-rounded');
});

check('canonical persistence contract rejects tampering and extra metadata',()=>{
 const a={version:1,...line('a',100)};
 const b={version:1,...line('b',5,{excluded:true})};
 const parent={version:1,taxBasis:'excluded',printedTotal:116,printedCount:2,
  printedSubtotals:[],printedTaxes:[tax(10,11)],groupDiscounts:[],
  lineKeys:['a','b'],excludedLines:[{reason:'checkout-bag',linePricing:b}]};
 const item={quantity:1,line_total_tax_included:110,line_total_before_discount_tax_included:110,line_pricing:a};
 const stored=pricing.storage(parent,[item]);
 assert.equal(stored.status,'calculated',JSON.stringify(stored));
 assert.equal(JSON.parse(stored.receipt_pricing).excludedTotal,6);
 assert.equal(JSON.parse(stored.lineFields[0].line_pricing).calculated.displayAmount,100);
 assert.deepEqual(plain(stored.wireReceipt),parent);
 assert.deepEqual(plain(stored.wireLines),[a]);
 for(const [record,lines,reason] of [
  [{...parent,rawText:'private'},[item],'invalid_pricing_fields'],
  [parent,[{...item,line_pricing:{...a,rawText:'private'}}],'invalid_pricing_fields'],
  [parent,[{...item,line_total_tax_included:111}],'pricing_calculation_mismatch'],
  [parent,[{...item,line_total_before_discount_tax_included:111}],'pricing_calculation_mismatch'],
  [parent,[{...item,quantity:2}],'pricing_quantity_mismatch'],
  [{...parent,lineKeys:['a','a']},[item],'invalid_pricing_contract'],
  [{...parent,excludedLines:[]},[item],'pricing_line_order_mismatch']
 ]){
  const r=pricing.storage(record,lines);assert.equal(r.status,'unresolved');assert.equal(r.reason,reason);
 }
 const prefix='// BEGIN GENERATED RECEIPT PRICING (canonical receipt-pricing.js)\n';
 const suffix='// END GENERATED RECEIPT PRICING';
 for(const file of ['gas/Api.gs','live-client.js']){
  const text=readFileSync(new URL('../'+file,import.meta.url),'utf8');
  assert.equal(text.split(prefix).length,2,'one canonical copy: '+file);
  assert.equal(text.split(prefix)[1].split(suffix)[0],source,'embedded calculator identical: '+file);
 }
});

console.log('Receipt pricing: '+passed+' scenario groups passed');
