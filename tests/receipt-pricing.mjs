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


// Stage 3 adapters: all data is synthetic; no image or OCR of an actual receipt.
const v2Sample="解析形式：写真から再解析（価格情報）\n店舗：試験店舗\n購入日：2026-12-04\n税込合計：1089\n購入点数：3\n税区分：外税\n税額内訳：外税/10/99\n税率別小計：外税/10/課税/一括割引後/990/3\n一括割引：外税/110/1,2/なし\n明細1\n商品名：匿名商品A\n数量：1\n税区分：外税\n課税区分：課税\n税率：10\n印字金額：300\n金額種別：割引前\n印字単価：不明\n割引前金額：300\n個別値引き：0\n商品名候補：なし\n内容量：不明\n明細2\n商品名：匿名商品B\n数量：2\n税区分：外税\n課税区分：課税\n税率：10\n印字金額：800\n金額種別：割引前\n印字単価：400\n割引前金額：800\n個別値引き：0\n商品名候補：なし\n内容量：不明\n取込終了";
const adapterSource=['receipt-line-rules.js','receipt-item-assembler.js','receipt-validation.js','receipt-amounts.js','receipt-structure.js','receipt-pricing.js','input-validation.js','receipt-chatgpt-import.js'].map(file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')).join('\n');
const {structure,imports}=vm.runInNewContext(adapterSource+';({structure:KurashiReceiptStructure,imports:KurashiReceiptImport})');

check('OCR pricing separates adjacent classification discounts from printed line amounts',()=>{
 const parsed=structure.parse('※ 商品A ¥100\n分類一括割引 10% -10\n※ 商品B ¥200\n分類一括割引 10%\n-20\n小計 ¥270\n外税額 8% ¥22\n合計 ¥292');
 const evidence=structure.pricingInput(parsed);
 assert.equal(evidence.status,'candidate',JSON.stringify(evidence));
 assert.deepEqual(plain(evidence.input.groupDiscounts.map(g=>g.lineKeys)),[['line-1'],['line-2']]);
 assert.deepEqual(plain(evidence.input.lines.map(l=>l.individualDiscount)),[0,0]);
 const calculated=pricing.calculate(evidence.input);
 assert.equal(calculated.status,'calculated',JSON.stringify(calculated));
 assert.deepEqual(plain(calculated.lines.map(l=>l.displayAmount)),[100,200]);
 assert.deepEqual(plain(calculated.lines.map(l=>l.line_total_tax_included)),[97,195]);
 assert.deepEqual(plain(calculated.lines.map(l=>l.line_total_before_discount_tax_included)),[108,216]);
 assert.deepEqual(plain(parsed.items.map(l=>l.netAmount)),[90,180],'legacy path unchanged');
});
check('OCR group discount scope, per-rate printed tax and unknown scope',()=>{
 const parsed=structure.parse('匿名A ¥300\n------------\n匿名B ¥200\n匿名C ¥200\nまとめ値引 -¥40\n------------\n小計 10%対象(3点) ¥660\n消費税等外税(10%) ¥66\n合計 ¥726');
 const evidence=structure.pricingInput(parsed);
 assert.equal(evidence.status,'candidate',JSON.stringify(evidence));
 const result=pricing.calculate(evidence.input);
 assert.equal(result.status,'calculated',JSON.stringify(result));
 assert.deepEqual(plain(result.lines.map(l=>l.displayAmount)),[300,200,200]);
 assert.deepEqual(plain(result.lines.map(l=>l.netAmount)),[300,180,180]);
 for(const raw of [
  '商品A ¥100\n商品B ¥100\n一括割引 -20\n小計 ¥180\n外税額 10% ¥18\n合計 ¥198',
  '商品A ¥100\n小計 ¥100\n一括割引 -10\n外税額 10% ¥9\n合計 ¥99',
  '商品A ¥100\n商品名欠落\n分類一括割引 10% -10\n小計 ¥90\n外税額 10% ¥9\n合計 ¥99'
 ]){
  assert.equal(structure.pricingInput(structure.parse(raw)).status,'unresolved',raw);
 }
});
check('AI pricing v2 readable output, independent calculation, strict assist identity',()=>{
 const rebuilt=imports.parseChatGptPricingResponse(v2Sample);
 assert.equal(rebuilt.version,'kurashi-receipt-rebuild-2');
 assert.equal(rebuilt.calculation.status,'calculated');
 assert.equal(rebuilt.photoConfirmed,false);
 assert.deepEqual(plain(rebuilt.calculation.lines.map(l=>l.displayAmount)),[300,800]);
 assert.deepEqual(plain(rebuilt.calculation.lines.map(l=>l.line_total_tax_included)),[297,792]);
 assert.deepEqual(plain(rebuilt.calculation.lines.map(l=>l.line_total_before_discount_tax_included)),[330,880]);
 const unknown=imports.parseChatGptPricingResponse(v2Sample.replace('一括割引：外税/110/1,2/なし','一括割引：外税/110/不明/なし'));
 assert.equal(unknown.calculation.status,'unresolved');
 assert.equal(imports.parseChatGptPricingResponse(v2Sample.replace('税込合計：1089','税込合計：1088')).calculation.status,'unresolved');
 const assist=v2Sample.replace('写真から再解析（価格情報）','読み取り結果の修正（価格情報）')
  .replace('商品名：匿名商品A','行ID：a\n読み取り名：匿名商品A')
  .replace('商品名：匿名商品B','行ID：b\n読み取り名：匿名商品B');
 const reference={items:[{rowId:'a',ocrName:'匿名商品A'},{rowId:'b',ocrName:'匿名商品B'}]};
 assert.equal(imports.parseChatGptPricingResponse(assist,reference).version,'kurashi-receipt-assist-2');
 assert.throws(()=>imports.parseChatGptPricingResponse(assist,{items:[...reference.items].reverse()}),/PRICING_OCR_IDENTITY_MISMATCH/);
 assert.throws(()=>imports.parseChatGptPricingResponse(assist.replace('読み取り名：匿名商品A','読み取り名：別商品'),reference),/PRICING_OCR_IDENTITY_MISMATCH/);
 assert.match(imports.makeChatGptPricingPrompt(reference),/税込明細への配賦計算はアプリが行う/);
});


check('trial backup wrapper verifies original copy and interrupted migration',()=>{
 const diagnostic=readFileSync(new URL('../diagnostics/SchemaV2.gs',import.meta.url),'utf8');
 const wrapper=diagnostic.slice(diagnostic.indexOf('function kurashiMigrateTrialPricingAfterQueueCheck(){'));
 const owner={records:['record_id'],record_items:['record_item_id'],households:['household_id']};
 const next={...owner,records:['record_id','receipt_pricing'],
  record_items:['record_item_id','line_pricing','line_total_before_discount_tax_included']};
 const clone=v=>JSON.parse(JSON.stringify(v));
 let current=Object.fromEntries(Object.entries(owner).map(([name,h])=>[name,{values:[[...h],['row']],formulas:[[''],['']]}]));
 current.extra={values:[['retained']],formulas:[['']]};
 let backup=null,contents=null,version='2-sync-owner',wrong=false,access='PRIVATE';
 const state={committed_sequence:5,pending:null,generation_id:'old',delta_floor:3};
 const properties={SPREADSHEET_ID:'trial',KURASHI_SCHEMA_VERSION:version,KURASHI_SYNC_CONTROL:JSON.stringify(state),OTHER:'private'};
 const props={getProperties:()=>({...properties}),getProperty:k=>properties[k],setProperty:(k,v)=>{properties[k]=v}};
 const backupBook={getId:()=> 'backup'};
 const book={getId:()=> 'trial',copy:()=>{backup=clone(current);return backupBook}};
 const file={getId:()=> 'properties',getSharingAccess:()=>access,setSharing:a=>{access=a},getBlob:()=>({getDataAsString:()=>contents})};
 const drive={Access:{PRIVATE:'PRIVATE'},Permission:{NONE:'NONE'},createFile:(_n,v)=>{contents=v;return file},getFileById:()=>file};
 const run=new Function('kurashiV2TrialBook_','kurashiPricingMigration_','kurashiV2Capture_','kurashiV2Eq_','DriveApp','MimeType',
  'SpreadsheetApp','KURASHI_OWNER_SCHEMA','KURASHI_PRICING_SCHEMA','KURASHI_SYNC_STATE_',wrapper+';return kurashiMigrateTrialPricingAfterQueueCheck;')(
  ()=>({getId:()=>wrong?'not-trial':'trial'}),(_write,verify)=>verify(book,props,version,state),
  b=>clone(b===book?current:backup),(a,b)=>JSON.stringify(a)===JSON.stringify(b),drive,{PLAIN_TEXT:'text/plain'},
  {openById:()=>backupBook},owner,next,'KURASHI_SYNC_CONTROL');
 wrong=true;assert.throws(run,/WRONG_TRIAL_WORKBOOK/);wrong=false;
 assert.equal(run(),true);
 assert.equal(JSON.parse(contents).OTHER,'private');
 assert.equal(JSON.parse(properties.KURASHI_PRICING_BACKUP).sequence,5);
 version='2-sync-owner-pricing-migrating';properties.KURASHI_SCHEMA_VERSION=version;
 current.records.values[0].push('receipt_pricing');current.records.values[1].push('');
 current.records.formulas.forEach(r=>r.push(''));
 assert.equal(run(),true);
 current.records.values[1][0]='changed';
 assert.throws(run,/PRICING_ORIGINAL_BACKUP_MISMATCH/);
});


const reviewPricing=vm.runInNewContext(['receipt-validation.js','receipt-pricing.js','receipt-review-model.js'].map(file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')).join('\n')+';KurashiReceiptReview');

check('pricing review preserves exclusions, canonical payload and saved edit',()=>{
 const line=(key,amount)=>({version:1,lineKey:key,quantity:1,taxBasis:'excluded',taxRate:10,taxCategory:'taxable',
  printedAmount:amount,printedAmountRole:'gross',printedUnitPrice:null,grossAmount:amount,individualDiscount:0,excluded:false});
 const input={version:1,taxBasis:'excluded',printedTotal:105,printedCount:2,printedSubtotals:[],
  printedTaxes:[{taxBasis:'excluded',taxRate:10,amount:10}],
  groupDiscounts:[{key:'g',amount:10,taxBasis:'excluded',lineKeys:['a'],taxAmounts:null}],lines:[line('a',100),line('b',5)]};
 const draft=reviewPricing.attachPricing({source:'ocr',recordType:'receipt',items:[
  {name:'商品A',quantity:1,issues:[]},{name:'レジ袋',quantity:1,issues:[],autoExcluded:'checkout-bag',pendingDeletion:true}
 ]},input);
 assert.equal(draft.items[0].amount,99);
 assert.equal(draft.items[0].linePricing.printedAmount,100);
 const wire=reviewPricing.pricingPayload(draft);
 assert.equal(wire.status,'calculated',JSON.stringify(wire));
 assert.equal(wire.result.total,105);
 assert.equal(wire.result.registeredTotal,99);
 assert.equal(wire.receipt.excludedLines.length,1);
 const saved=pricing.storage(wire.receipt,wire.items);
 assert.equal(saved.status,'calculated');
 const restored=reviewPricing.loadSavedPricing({source:'edit',recordType:'receipt',items:[{name:'商品A',quantity:1}]},
  {receipt_pricing:saved.receipt_pricing},saved.lineFields);
 assert.equal(restored.items.length,2);
 assert.equal(restored.items[1].pendingDeletion,true);
 assert.equal(restored.items[1].name,'レジ袋');
 assert.deepEqual(plain(reviewPricing.pricingPayload(restored).receipt),plain(wire.receipt));
 delete restored.items[1].pendingDeletion;
 assert.equal(reviewPricing.pricingPayload(restored).result.registeredTotal,105);
 restored.items[0].linePricing.printedAmount=101;restored.items[0].linePricing.grossAmount=101;
 assert.equal(reviewPricing.pricingPayload(restored).status,'unresolved');
});
check('AI v2 review retains printed prices and never invents OCR aliases on rebuild',()=>{
 const response=imports.parseChatGptPricingResponse(v2Sample);
 const previous={source:'ocr',recordType:'receipt',date:'2026-12-04',items:[{ocrRowId:'old',ocrRawName:'旧明細',quantity:1,amount:1}]};
 const opts={findChain:()=>null,findProduct:()=>'',isUnconfirmedBarcodeLine:()=>false};
 const draft=reviewPricing.applyPricingResponse(previous,response,opts);
 assert.equal(draft.source,'chatgpt-rebuild');
 assert.equal(draft.items[0].ocrRawName,undefined);
 assert.equal(draft.items[0].linePricing.printedAmount,300);
 assert.equal(draft.items[0].amount,297);
 assert.equal(reviewPricing.pricingPayload(draft).items[1].line_total_before_discount_tax_included,880);
 const unknown=imports.parseChatGptPricingResponse(v2Sample.replace('一括割引：外税/110/1,2/なし','一括割引：不明'));
 const unresolved=reviewPricing.applyPricingResponse(previous,unknown,opts);
 assert.equal(unresolved.items[0].amount,'');
 assert.equal(reviewPricing.pricingPayload(unresolved).status,'unresolved');
});

console.log('Receipt pricing: '+passed+' scenario groups passed');
