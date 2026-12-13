import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const inputScript=readFileSync(new URL('../input-validation.js',import.meta.url),'utf8');
const packageScript=readFileSync(new URL('../product-package.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
const validatorScript=readFileSync(new URL('../receipt-validation.js',import.meta.url),'utf8');
const validator=vm.runInNewContext(validatorScript+';KurashiReceiptValidation');
const reviewScript=readFileSync(new URL('../receipt-review-model.js',import.meta.url),'utf8');
const reviewContext={window:{KurashiReceiptValidation:validator}};
vm.runInNewContext(readFileSync(new URL('../receipt-pricing.js',import.meta.url),'utf8'),reviewContext);
vm.runInNewContext(reviewScript,reviewContext);
const review=reviewContext.window.KurashiReceiptReview;
const handlers={};
const documentHandlers={};
let mockSwipeRows=[],mockTopRows=[];
const app={innerHTML:'',addEventListener(type,fn){(handlers[type]??=[]).push(fn)},insertAdjacentHTML(){}};
const storage=new Map();
const doc={
 addEventListener(type,fn){(documentHandlers[type]??=[]).push(fn)},
 getElementById:k=>k==='app'?app:null,
 querySelector(){return null},
 querySelectorAll(s){return s.includes('.household-list >')?mockTopRows:s.includes('.swipe-item:not(.drag-ghost)')?mockSwipeRows:[]},
 createElement:()=>({innerHTML:'',querySelector:()=>null}),
 body:{append(){}}
};
const ctx={document:doc,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
 navigator:{},window:{addEventListener(){},scrollTo(){},scrollY:0,KurashiReceiptValidation:validator,KurashiReceiptReview:review},crypto:{randomUUID:()=> 'test-id'},setTimeout:()=>0,clearTimeout(){} };
vm.runInNewContext(inputScript,ctx);
vm.runInNewContext(packageScript,ctx);
vm.runInNewContext(readFileSync(new URL('../japanese-reading.js',import.meta.url),'utf8'),ctx);
const packageAPI=ctx.window.KurashiProductPackage;
// Fixture-only preview records are not a production save route. Seed the same
// in-memory preview collection to exercise actual price/history rendering.
const ui=vm.runInNewContext(source+`
function seedPreviewRecord(input){
 const record_id=id(),date=input.date;
 previewRecords.records.push({record_id,household_id:'preview-only',record_type:input.type,chain_id:input.chainId,record_date:date,version:1,deleted_at:null});
 previewRecords.record_items.push({record_item_id:id(),record_id,line_order:1,receipt_name_id:input.receiptNameId||'',non_ocr_name:input.rawName||'',linked_product_id:input.productId||null,quantity:input.quantity,line_total_tax_included:input.amount,product_name_candidate:input.candidate||'',version:1,deleted_at:null});
 return record_id;
}

({UI,syncEditorViewport,listView,priceCompareView,pickerView,pickerResults,masterProductsView,masterProductRows,masterProductEditorView,masterGroupPickerView,masterGroupPickerRows,aliasManageView,aliasManageRows,aliasProductPickerView,aliasProductPickerRows,detailHomeView,detailAllView,receiptScanView,receiptChatGptView,recordDetailView,scanStoreNameIssue,scanValidPurchaseDate,scanReadableError,floatingActionPlacement,applyChatGptOcrAssistance,receiptOcrReference,receiptOcrRows,isUnconfirmedBarcodeLine,makeChatGptReceiptRebuildDraft,scanProductView,scanExistingProductView,scanExistingProductResults,scanChainForStore,scanStoreHeaderMatch,scanAutolinkUnmatched,scanMatchProduct,normalizeOcrProductName,normalizedOcrItemName,render,initializeCompare,
 setProductGroup,reorderProducts,registeredProducts,convertQuantity,setOpenSwipe,storePickerChoices,scrollNewItemIfOffscreen,
 getItems(){return items},setItems(v){items=v},orderedItemIds,
 chainMinima,priceCandidates,standardizedMinima,comparisonPriceDisplay,chainMinimaFromRows,seedPreviewRecord,periodStart,listPriceText,storeDisplayName,registrationCandidates,
 demoRecords,demoRecordItems,allPreviewRecords,allPreviewItems,
 setSelected(v){selected=v},setMasterProductId(v){masterProductId=v},setAliasPickerId(v){aliasPickerId=v},setAliasQuery(v){aliasQuery=v;aliasVisibleLimit=100},setAliasVisibleLimit(v){aliasVisibleLimit=v},setPage(v){page=v},setDock(v){shopExpanded=v},
 setPeriod(v){period=v},setQty(v){compareQuantity=v},setUnit(v){compareUnit=v},
 createManualRecord,scanDate,
  savedReceiptProductState,aliasNameFor,settingsView,settingsSyncSummary,settingsLastSyncText,setRecordDetailId(v){recordDetailId=v},
 setScanDraft(v){scanDraft=v},setScanAiChanges(v){scanAiChanges=v},setScanPhotos(v){scanPhotos=v},setScanState({busy=false,status='',error='',failed=false}){scanBusy=busy;scanStatus=status;scanError=error;scanReadFailed=failed},setScanProductRow(v){scanProductRow=v},setScanExistingQuery(v){scanExistingQuery=v},setOcrLearning(v){ocrLearning=v},getScanDraft(){return scanDraft},
 getCompare(){return [compareQuantity,compareUnit]},getSwipe(){return openSwipeId},
 getPeriod(){return period},savedPricePeriod,savePricePeriod,headerSyncState,scanProductState,showSyncStatus,needsSyncAttention,receiptProductCandidates,searchSimilarity,catalogue:()=>catalogue})
`,ctx,{filename:'app.js'});

function ruleBody(selector){
 const escaped=selector.replace(/[.*+?^${}()|[\]\\]/g, m=>'\\'+m);
 const matches=[...css.matchAll(new RegExp(escaped+'\\s*\\{([^{}]*)\\}','g'))];
 return matches.map(m=>m[1]);
}
function minPixels(body,key){
 const m=body.match(new RegExp(key+'\\s*:\\s*(\\d+)px'));
 return m?Number(m[1]):null;
}
for(const selector of ['.iconbtn','.headrow .iconbtn','.sheet-close','.ui-select-compact .ui-select-trigger','.stock,.detail-main .detail-stock-row .stock','.swipe-item .stock']){
 const declarations=ruleBody(selector);
 assert.ok(declarations.length>0,'Touch rule exists: '+selector);
 const values=declarations.map(body=>minPixels(body,'min-height')??minPixels(body,'height')).filter(x=>x!==null);
 assert.ok(values.length>0&&values.every(x=>x>=44),'Touch area min-height >= 44px: '+selector);
}
assert.ok(css.includes('.tertiary{')&&css.includes('color:var(--accent)'),'Shared tertiary button style exists');

assert.equal(packageAPI.infer('三陸カットワカメ80g×3袋')?.quantity,240);
assert.equal(packageAPI.infer('三陸カットワカメ80g×3袋')?.unit,'g');
assert.equal(packageAPI.infer('3袋×80g')?.quantity,240);
assert.equal(packageAPI.infer('牛乳1000ml')?.quantity,1000);
assert.equal(packageAPI.infer('洗濯洗剤1.2L')?.unit,'L');
assert.equal(packageAPI.infer('ティッシュ200枚')?.quantity,200);
assert.equal(packageAPI.infer('キットカット10袋'),null,
 'unknown bag unit is not mapped to purchased quantity');
assert.equal(packageAPI.infer('ワカメ80g×3袋 500g'),null,
 'conflicting package sizes must remain unconfirmed');
assert.equal(packageAPI.infer('R-1'),null);
assert.equal(packageAPI.candidate('名称だけ',{packageQuantity:240,packageUnit:'g'})?.quantity,240);
assert.equal(packageAPI.candidate('名称だけ',{packageQuantity:3,packageUnit:'袋'}),null);
assert.ok(css.includes('.scan-photo-sticky-action{')&&
 css.includes('.detail-record-product-row{'),
 'receipt photo action and inline association use dedicated layout rules');

assert.ok(!source.includes('priceCells(){'),'Obsolete normal/discount UI component removed');
// Every new action uses one shared markup builder; delegated data IDs must
// be preserved and escaped instead of hardcoding screen-specific buttons.
const sharedAction=ui.UI.button({label:'商品を削除',variant:'tertiary',
 action:'scanRemoveItem',icon:'trash',className:'scan-item-tool',
 data:{'data-scan-row':3,'data-product-id':'p-"unsafe'},
 ariaLabel:'明細3を削除'});
assert.match(sharedAction,/class="tertiary scan-item-tool"/);
assert.match(sharedAction,/data-act="scanRemoveItem"/);
assert.match(sharedAction,/data-scan-row="3"/);
assert.match(sharedAction,/data-product-id="p-&quot;unsafe"/);
assert.match(sharedAction,/aria-label="明細3を削除"/);
const navigationRow=ui.UI.catalogueRow({title:'テスト商品',lines:['日用品：日用雑貨'],
 action:'masterProductEdit',className:'panel',data:{'data-product-id':'item-1'}});
assert.match(navigationRow,/class="catalogue-candidate panel"/);
assert.match(navigationRow,/data-act="masterProductEdit"/);
assert.match(navigationRow,/data-product-id="item-1"/);
assert.ok(!navigationRow.includes('aria-pressed='),
 'navigation rows must not claim the selected-option state');
const photoPageControls=ruleBody('.scan-viewer-pages button');
assert.ok(photoPageControls.some(body=>body.includes('min-height:var(--ui-touch-size)')),
 'photo page controls use the shared 44px hit-area token');
assert.ok(css.includes('--ui-touch-size: 44px'),
 'touch token is 44px');
const deleteToolStyles=ruleBody('.scan-item-tool');
assert.ok(deleteToolStyles.every(body=>!/font-(size|weight):/.test(body))&&
 ruleBody('.tertiary').some(body=>body.includes('font-size:var(--ui-action-font-size)')),
 'receipt card edit actions inherit shared tertiary typography');

assert.ok(source.includes('class="scan-candidate-mark" role="img" aria-label="生成AIによる候補"')&&
 source.includes('receiptStatePrimary(state)')&&source.includes('receiptStatePrimary(state,changed)'),
 'Saved and draft receipt AI attribution share a single name renderer');
assert.ok(source.includes("label:'候補をまとめて登録（'")&&source.includes("icon:'sparkles'"),
 'Bulk product candidate registration uses the shared sparkle icon');
assert.ok(ruleBody('.scan-candidate-mark').some(body=>body.includes('color:var(--ui-ai-action)')),'AI candidate mark uses shared AI green');
assert.ok(ruleBody('.scan-review-item .scan-review-primary').some(body=>body.includes('font-size:var(--ui-value-font-size)')&&body.includes('font-weight:400')),'Unconfirmed candidate name uses regular weight');
assert.ok(ruleBody('.scan-review-item .scan-review-primary.scan-matched-product').some(body=>body.includes('font-weight:700')),'Confirmed product name alone uses bold weight');
assert.ok(!css.includes('grid-template-areas:"name value" "name date"'),'Obsolete two-row price CSS removed');
assert.ok(ui.listView().includes('data-stock=')&&ui.listView().includes('data-list-edit='),'Stock and swipe list preserved');
// v0.89.7: OCR-only rule-based normalization. No word/product dictionary,
// no edits to quantity/price or non-OCR merchandise names.
const nameExamples=[
 ['キ・ト・ハ°','ギドパ'],
 ['き・と・は°','ぎどぱ'],
 ['ヒ・ンク','ビンク'],
 ['か・ぱ°','がぱ'], // duplicated handakuten is now removed
 ['サコ・テスト','サゴテスト'],
 ['タグ・','タグ・'], // unvoiceable dot stays unchanged
 ['ハ°ト・ か・て・','パド がで'],
 ['100° 10・ ア・','100° 10・ ア・'], // numeric degree remains intact
 ['プルーチップ°カンソウヤサイ','プルーチップカンソウヤサイ'],
 ['グ° プ° ぷ°','グ プ ぷ'],
 ['ハﾟキﾞ は゜き゛','パギ ぱぎ'], // other OCR voicing variants
 ['フレ-ク','フレーク'],
 ['コ-ヒ-','コーヒー'],
 ['ら-めん','らーめん'],
 ['コーヒー-無糖','コーヒー無糖'],
 ['あ－','あー'], // fullwidth hyphen
 ['R-1 A-100 10-20個','R-1 A-100 10-20個'],
 ['UMI0Sッナフレ-ク80GX18','UMIOSツナフレーク80GX18'],
 ['ッナフレーク','ツナフレーク'],
 ['ABCッナ ABCっな','ABCツナ ABCつな'],
 ['白っぽい','白っぽい'], // kanji + hiragana, legitimate small tsu
 ['キットカット かっぷ','キットカット かっぷ'],
 ['コーヒーッカ','コーヒーッカ'], // the long-vowel mark continues the kana run
 ['M1LK C0FFEE','MILK COFFEE'],
 ['1O0 2I4 3o5 6i8','100 214 305 618'],
 ['P1S A0B','PIS AOB'], // agreed cost of context-only normalization
 ['ABC01D 80GX18 R-1','ABC01D 80GX18 R-1'],
 ['30°','30°'], // ordinary numerical degree signs stay
 ['', '']
];
for(const [input,expected] of nameExamples)
 assert.equal(ui.normalizeOcrProductName(input),expected,
  'OCR merchandise-name normalization: '+input);
assert.ok(source.includes('name:normalizedOcrItemName(item)'),
 'only merchandise item names are normalized after parsing, before review and matching');
assert.equal(ui.normalizedOcrItemName({name:'123456O890123',issues:['商品コードのみ（商品名を確認）']}),
 '123456O890123','barcode-only rows preserve the original OCR code');
assert.equal(ui.normalizedOcrItemName({name:'123456O890123',issues:[]}),
 '123456O890123','13-position barcode-like OCR codes are not changed');
assert.equal(ui.normalizedOcrItemName({name:'UMI0Sッナフレ-ク80GX18',issues:[]}),
 'UMIOSツナフレーク80GX18','ordinary OCR product items are corrected');
const sampleKanaReceipt={name:'UMI0Sッナフレ-ク80GX18',quantity:2,quantitySource:'printed',
 taxIncludedAmount:540,netAmount:540,issues:[]};
const normalizedKanaReceipt=review.fromOcrItem(
 {...sampleKanaReceipt,name:ui.normalizeOcrProductName(sampleKanaReceipt.name)},
 {rowId:'kana-test',taxBasis:'included'});
assert.equal(normalizedKanaReceipt.ocrRawName,'UMIOSツナフレーク80GX18');
assert.equal(sampleKanaReceipt.name,'UMI0Sッナフレ-ク80GX18',
 'the OCR parser item remains intact');
assert.equal(normalizedKanaReceipt.quantity,2);
assert.equal(normalizedKanaReceipt.amount,540);
const beforeKanaProducts=ui.catalogue().products;
ui.catalogue().products=[...beforeKanaProducts,{
 id:'kana-product-test',name:'UMIOSツナフレーク80GX18',aliases:[]}];
assert.equal(ui.scanMatchProduct(ui.normalizeOcrProductName(sampleKanaReceipt.name)),
 'kana-product-test','the corrected OCR name matches the product master');
ui.catalogue().products=beforeKanaProducts;

// KS-004: only scroll when the added item is outside the usable viewport.
const oldQuerySelector=doc.querySelector,oldViewport=ctx.window.innerHeight;
let scrolled=0,bounds={top:160,bottom:205};
const dummyRow={getBoundingClientRect:()=>bounds,scrollIntoView:()=>{scrolled++}};
const dummyHeader={getBoundingClientRect:()=>({bottom:64})};
const dummyTabbar={getBoundingClientRect:()=>({top:560})};
doc.querySelector=s=>s.includes('[data-item-id="scroll-test"]')?dummyRow:
 s==='.top'?dummyHeader:s==='.bottom'?dummyTabbar:null;
ctx.window.innerHeight=600;
assert.equal(ui.scrollNewItemIfOffscreen('scroll-test'),false);
assert.equal(scrolled,0,'visible item does not auto-scroll');
bounds={top:520,bottom:580};
assert.equal(ui.scrollNewItemIfOffscreen('scroll-test'),true);
assert.equal(scrolled,1,'item behind the bottom navigation scrolls into view');
bounds={top:30,bottom:80};
assert.equal(ui.scrollNewItemIfOffscreen('scroll-test'),true);
assert.equal(scrolled,2,'item above the header scrolls into view');
doc.querySelector=oldQuerySelector;ctx.window.innerHeight=oldViewport;

const preservedItems=ui.getItems();
ui.setItems([...preservedItems,
 {id:'bag-vegetable',name:'袋 ／ 野菜用',inStock:true,hidden:false,order:100,version:1},
 {id:'bag-garbage',name:'袋 ／ 生ごみ用',inStock:false,hidden:false,order:101,version:1}]);
const flat=ui.listView();
assert.ok(flat.includes('data-item-id="bag-vegetable"')&&flat.includes('data-item-id="bag-garbage"'));
assert.ok(!flat.includes('data-group-toggle=')&&!flat.includes('class="cathead"'));
mockTopRows=[{dataset:{itemId:'demo-6'}},{dataset:{itemId:'bag-vegetable'}},{dataset:{itemId:'bag-garbage'}}];
assert.deepEqual(Array.from(ui.orderedItemIds(-1)),['demo-6','bag-vegetable','bag-garbage']);
mockTopRows=[];
ui.setItems(preservedItems);

assert.ok(ui.listView().includes('class="ui-search"')&&ui.listView().includes('id="search"'),'Daily list uses shared search component');
assert.ok(source.includes('iconButton({label,action,iconHtml,title=')&&
 source.includes("const add=UI.iconButton(")&&
 source.includes("registration.map(x=>UI.recordEntryButton("),
 'Daily add action and receipt entry actions use shared builders');
assert.ok(!ui.listView().includes('data-act="copyList"')&&
 ui.listView().includes('data-act="add" aria-label="日用品を追加"')&&
 source.includes("label:'レシート読取'")&&
 ui.detailHomeView().includes('data-act="newReceipt"'),
 'Retained action builders preserve existing user labels without inventory copy');
assert.ok(!ui.listView().includes('※ 価格・店舗はサンプル'),'Daily list no longer shows temporary sample notice');

const masterListing=ui.masterProductsView();
assert.ok(masterListing.includes('class="ui-search"')&&
 masterListing.includes('id="master-product-query"')&&
 masterListing.includes('data-search-clear="master-product-query"')&&
 masterListing.includes('aria-label="商品名・日用品名で検索"'),
 'Master search reuses the shared searchable input with accessible label and clear');
assert.ok(!masterListing.includes('data-act="masterProductNew"'),'Standalone master creation is removed');
assert.ok(masterListing.includes('data-act="masterProductEdit"')&&
 masterListing.includes('class="catalogue-candidate panel"'),
 'Existing editable master product cards remain intact');
assert.ok(source.includes("'master-product-query':{set:v=>{masterQuery=v}")&&
 !source.includes("if(e.target.id==='master-product-query')"),
 'Master search updates through shared IME-aware handler rather than duplicate path');
ui.setMasterProductId('p-milk-1');ui.setPage('masterProductEdit');
const masterEditPage=ui.masterProductEditorView();
assert.ok(masterEditPage.includes('おいしい牛乳')&&!masterEditPage.includes('name="group"')&&ui.masterProductRows().includes('data-act="receiptHouseholdLink"'),'Household setup is accessible from master list');
const masterSheet=ui.masterGroupPickerView();
assert.ok(masterSheet.includes('class="sheet-back master-group-picker-overlay"')&&
 masterSheet.includes('class="half-sheet editor-sheet product-registration-sheet master-group-picker-modal"')&&
 masterSheet.includes('id="master-group-search"')&&
 masterSheet.includes('data-search-clear="master-group-search"')&&
 masterSheet.includes('data-ui-choice=""')&&masterSheet.includes('data-ui-choice="demo-1"'),
 'One common searchable half-sheet includes unlink and registered item choices');
assert.ok(source.includes("'master-group-search':{set:v=>{masterGroupQuery=v}")&&
 css.includes('.master-group-picker-results{')&&
 !source.includes("action==='masterProductUnlink'")&&
 !source.includes("action==='confirmMasterProductUnlink'"),
 'Shared IME-aware search, scrollable choices, and no dead unlink path');




const masterCat=ui.catalogue(),originalAliases=masterCat.receiptNameMappings;
masterCat.receiptNameMappings=Array.from({length:121},(_,i)=>({
 receiptNameId:'test-alias-'+i,chainId:'c-a',
 ocrName:'テスト印字名'+String(i).padStart(3,'0'),
 normalizedReceiptName:'テスト印字名'+String(i).padStart(3,'0'),
 productId:i===0?'p-milk-1':'',version:1
}));
masterCat.receiptNameMappings.push({receiptNameId:'local-unsynced',chainId:'c-a',
 ocrName:'同期前の読み取り名',normalizedReceiptName:'同期前の読み取り名',
 productId:'',version:1});
ui.setAliasQuery('');
const aliasList=ui.aliasManageView();
assert.ok(aliasList.includes('id="alias-query"')&&
 aliasList.includes('data-search-clear="alias-query"')&&
 aliasList.includes('data-act="aliasPickerOpen"')&&
 !aliasList.includes('data-alias-form=')&&
 !aliasList.includes('data-ui-select="alias-product-'),
 'Alias list uses shared search and read-only cards without per-row dropdown forms');
assert.equal((aliasList.match(/data-act="aliasPickerOpen"/g)||[]).length,100,
 'Initial alias list renders 100 cards, avoiding an unbounded DOM');
assert.ok(aliasList.includes('さらに表示（残り22件）')&&
 aliasList.includes('data-act="aliasMore"'),
 'More action shows remaining rows instead of silently hiding aliases');
assert.ok(aliasList.includes('店舗：スーパー青空')&&
 aliasList.includes('商品未設定'),
 'Alias row shows original OCR name, store and linked product without form controls');
ui.setAliasVisibleLimit(200);
const allAliasMarkup=ui.aliasManageRows();
assert.ok(allAliasMarkup.includes('同期後に変更できます')&&
 /data-alias-id="local-unsynced"[^>]*disabled/.test(allAliasMarkup),
 'Local pending OCR names are visibly disabled after loading their page');
assert.ok(allAliasMarkup.includes('登録商品：おいしい牛乳'),
 'Linked master name is shown as soon as the linked alias enters the page');
assert.equal((allAliasMarkup.match(/data-act="aliasPickerOpen"/g)||[]).length,122,
 'All aliases including beyond the original 100 can be reached');
assert.ok(!allAliasMarkup.includes('data-act="aliasMore"'),
 'Pagination finishes when all rows are rendered');
ui.setAliasQuery('テスト印字名120');
assert.ok(ui.aliasManageRows().includes('テスト印字名120')&&
 ui.aliasManageRows().indexOf('テスト印字名120')<ui.aliasManageRows().indexOf('テスト印字名119'),
 'Exact name appears before fuzzy matches, even beyond the first 100');
ui.setAliasPickerId('test-alias-0');
const aliasSheet=ui.aliasProductPickerView();
assert.ok(aliasSheet.includes('class="sheet-back alias-product-picker-overlay"')&&
 aliasSheet.includes('class="half-sheet alias-product-picker-modal"')&&
 aliasSheet.includes('id="alias-product-search"')&&
 aliasSheet.includes('data-ui-choice=""')&&
 aliasSheet.includes('data-ui-choice="p-milk-1"')&&
 aliasSheet.includes('テスト印字名000'),
 'One common searchable sheet shows the selected OCR row, unlinked choice and products');
assert.ok(source.includes("'alias-product-search':{set:v=>{aliasPickerQuery=v}")&&
 source.includes("window.KurashiLive.linkAlias(alias.receiptNameId,p.productId||null)")&&
 source.includes("if(action==='confirmAliasLink'")&&
 !source.includes("if(form.dataset.aliasForm)")&&
 css.includes('.alias-product-picker-results{'),
 'Alias picker uses shared IME handlers and the original linkAlias queue only after confirmation');
masterCat.receiptNameMappings=originalAliases;
ui.setAliasPickerId(null);ui.setAliasQuery('');

const syncCase=(next={})=>ui.settingsSyncSummary({
 queued:0,error:'',loaded:true,cached:false,busy:false,syncing:false,
 loginRequired:false,signedIn:true,...next});
assert.equal(syncCase().label,'未反映の操作なし',
 'Confirmed local queue is empty; not an unproven always-connected badge');
assert.equal(syncCase({loaded:true,cached:true}).label,'前回取得したデータを表示中',
 'Cached snapshot is not described as a live connection');
assert.equal(syncCase({loaded:false,busy:true}).label,'読み込み中…',
 'Initial loading is distinguished from a connected state');
assert.equal(syncCase({loaded:false}).label,'データを読み込めていません',
 'Lack of a snapshot is visible without claiming success');
assert.equal(syncCase({queued:2}).label,'未反映の操作 2件',
 'Pending queue takes priority over cached snapshot');
assert.equal(syncCase({queued:2,error:'通信できません'}).label,'未反映の操作 2件',
 'Pending count remains visible when communication fails');
assert.equal(syncCase({queued:2,error:'通信できません'}).note,'通信できません',
 'Underlying sync error is retained as supporting detail');
assert.equal(syncCase({error:'通信できません'}).label,'同期できません',
 'Error state is never mistaken for connected merely because loaded=true');
assert.equal(syncCase({syncing:true}).label,'同期中…',
 'Active queue flush is distinguished from prior completion');
assert.equal(syncCase({busy:true}).label,'同期中…','Read-only refresh has same pending state as header');
assert.equal(ui.headerSyncState({loaded:true,busy:true}).kind,'pending');
assert.match(syncCase({error:20}).note,/通信が中断/);
assert.match(syncCase({error:'POST_ONLY'}).note,/同期通信を開始できませんでした.*POST_ONLY/);
assert.equal(syncCase({queued:3,error:'旧データ構造の未反映操作があります'}).label,'未反映の操作 3件');
assert.equal(ui.settingsLastSyncText(0),'','No invented last-sync time');
assert.equal(ui.settingsLastSyncText(NaN),'','Invalid timestamps are omitted');
assert.match(ui.settingsLastSyncText(Date.UTC(2026,10,8,9,0)),/2026/,
 'Successful contact timestamp is formatted for users');
// Settings navigation is a user-visible contract, not a particular renderer
// or ordering of its object arguments. The live DOM test in
// no-login-household.mjs independently checks the exact rendered routes.
const settingsSource=source.slice(source.indexOf('function settingsView(){'),source.indexOf('function dialogView(){'));
assert.ok(settingsSource.includes("action:'masterProducts'")&&
 settingsSource.includes("action:'storeMasters'")&&
 !settingsSource.includes("action:'aliasManage'"),
 'Settings retains product/store routes and hides alias management');
assert.ok(css.includes('.settings-overview-section{')&&
 css.includes('.settings-data-row{')&&
 css.includes('.settings-link-row .ui-text-action{'),
 'Settings uses sections and shared field/action tokens instead of one-off colored cards');

assert.ok(ui.pickerView().includes('id="new-product-name"')&&ui.pickerView().includes('id="productCreateForm"'),'Product registration uses a single name field');
assert.ok(source.includes("UI.editorSheet({title,formId:'itemForm'"),'Item add/edit uses shared editor');
assert.ok(css.includes('.half-sheet.editor-sheet{')&&source.includes('syncEditorViewport'),'Shared viewport-aware editor geometry');
assert.ok(css.includes('.formfield .ui-search input')&&css.includes('background:transparent'),'Form search has shared internal styling');
assert.ok(!css.includes('.searchbar'),'Obsolete list-specific search style removed');

// v0.83: Shared visual hierarchy is applied across list, forms and receipt components.
for(const [token,value] of Object.entries({
 '--ui-section-font-size':'17px','--ui-section-font-weight':'700',
 '--ui-field-label-font-size':'13px','--ui-field-label-font-weight':'500',
 '--ui-field-label-gap':'5px','--ui-field-group-gap':'12px',
 '--ui-value-font-size':'16px','--ui-value-font-weight':'600',
 '--ui-list-name-font-size':'15px','--ui-list-name-font-weight':'600',
 '--ui-action-font-size':'14px','--ui-action-font-weight':'600'
})){
 assert.ok(css.includes(token+': '+value+';'),'shared design token '+token);
}
assert.ok(ruleBody('.formfield label,.ui-static-field-label').some(x=>
 x.includes('color: var(--muted)')&&x.includes('var(--ui-field-label-font-size)')&&
 x.includes('var(--ui-field-label-gap)')),
 'Editable and noneditable field headings have one shared typography contract');
assert.ok(css.includes('.ui-static-field-value {')&&
 css.includes('font-weight: var(--ui-value-font-weight)'),
 'Static values use the same value type as the common picker');
assert.ok(ruleBody('.formfield').some(x=>x.includes('var(--ui-field-group-gap)')),
 'Common forms use the shared group spacing');
assert.ok(ruleBody('.sectiontitle').some(x=>x.includes('var(--ui-section-font-size)')),
 'All sections share the 17px section-heading token');
assert.ok(ruleBody('.detail-main .sectiontitle').some(x=>
 x.includes('var(--ui-section-font-size)')),
 'Daily-item price views use the same section-heading type');
assert.ok(css.includes('.swipe-item .item-title{line-height:1.25;font-size:var(--ui-list-name-font-size)')&&
 css.includes('.swipe-item .list-prices{line-height:1.25;font-size:12px'),
 'Daily-item compact names stay 15px and supporting prices become readable at 12px');
assert.ok(css.includes('.ui-text-action{')&&css.includes('min-width:var(--ui-touch-size)')&&
 css.includes('min-height:var(--ui-touch-size)'),
 'Text actions keep the full 44×44px touch target without changing label size');
assert.ok(source.includes("control==='static'")&&
 source.includes('class="ui-static-field-label"'),
 'Read-only fields also go through the shared form renderer');
assert.ok(ui.listView().includes('class="stock-pill"'),'Stock labels are visually compact inside the shared button');
assert.ok(css.includes('.stock .stock-pill{')&&css.includes('min-height:32px'),'Visible stock pill uses compact height');
assert.ok(css.includes('.swipe-item .stock{')&&css.includes('min-height:44px'),'Stock button keeps accessible hit target');
assert.ok(css.includes('.swipe-item .stock.off{background:transparent'),'Off state has transparent outer hit target');
for(const selector of ['.comparison-main .comparison-list','.comparison-main .comparison-product','.comparison-main .comparison-name','.swipe-item .stock']){
 assert.equal(ruleBody(selector).length,1,'Canonical one-place CSS declaration: '+selector);
}

assert.ok(!ui.listView().includes('class="list-help"'),'Usage guide removed');
assert.ok(ui.listView().includes('data-act="scrollTop"'),'Common header title scroll action');
assert.equal(ui.savedPricePeriod('demo-1'),'1y');
ui.savePricePeriod('demo-1','3m');
assert.equal(ui.savedPricePeriod('demo-1'),'3m');
assert.equal(ui.savedPricePeriod('demo-2'),'1y');
ui.savePricePeriod('demo-1','1y');
assert.equal(ui.headerSyncState({loaded:true}).kind,'done');
assert.equal(ui.headerSyncState({loaded:true,queued:1}).kind,'pending');
assert.equal(ui.headerSyncState({loaded:true,cached:true}).kind,'pending');
assert.equal(ui.headerSyncState({loaded:true,error:'offline'}).kind,'error');
assert.equal(ui.headerSyncState({loaded:true,error:'offline',needsAttention:false}).kind,'pending');
assert.equal(ui.showSyncStatus(),true);
storage.set('kurashi-show-sync-status-v1','false');
assert.equal(ui.showSyncStatus(),false);
storage.delete('kurashi-show-sync-status-v1');
assert.equal((ui.listView().match(/class="item swipe-item /g)||[]).length,15,'Flat list, 15 demo items');
assert.deepEqual(Array.from(ui.listPriceText(ui.getItems().find(i=>i.id==='demo-1'))),['おいしい牛乳','298円','コノミヤ'],'List shows first product and cheapest chain in separate segments');
assert.ok(!ui.listView().includes('（割引）'),'No normal/discount labels in list');
assert.equal(ui.getPeriod(),'1y','One-year initial period');
const first=ui.chainMinima('p-milk-1','1y');
assert.equal(first.length,2,'One winner for each chain');
assert.equal(first[0].chainId,'c-konomiya');
assert.equal(first[0].price,298);
assert.equal(first[1].price,320,'Receipt total divided by sales quantity');
assert.equal(first[1].amount,640);
assert.equal(ui.chainMinima('p-milk-1','3m').length,2,'Three-month period works');
assert.equal(ui.periodStart('3m',new Date(2026,4,31)),'2026-02-28','Month-end three-month window clamps to February end');
assert.equal(ui.periodStart('1y',new Date(2026,4,31)),'2025-05-31','One-year window preserves day when possible');
assert.equal(ui.periodStart('3y',new Date(2024,1,29)),'2021-02-28','Three-year window clamps leap day');
assert.ok(!source.includes('discountStatus'),'No obsolete discount bucket');
assert.ok(!source.includes('function bestPrice('),'Obsolete sample price aggregator removed');
ui.setSelected('demo-1');ui.setPage('compare');ui.initializeCompare();
assert.equal(ui.getCompare()[0],null,'Empty initial compare quantity');
assert.equal(ui.getCompare()[1],'mL','First product unit preselected');
let view=ui.priceCompareView();
assert.ok(view.includes('登録商品')&&view.includes('税込・店舗別最安値'));
assert.ok(view.includes('aria-label="最安値"')&&view.includes('商品価格')&&view.includes('100mLあたり'),'Compatible products show purchase and normalized minima');
const milk2=ui.catalogue().products.find(p=>p.id==='p-milk-2');
const milkCapacity=milk2.packageQuantity,milkUnit=milk2.packageUnit;
milk2.packageQuantity=900;milk2.packageUnit='mL';
assert.ok(ui.priceCompareView().includes('100mLあたり'),'Equal-size products retain the unified comparison summary');
milk2.packageQuantity=.9;milk2.packageUnit='L';
assert.ok(ui.priceCompareView().includes('100mLあたり'),'L and mL belong to the same comparison family');
milk2.packageUnit='g';
assert.ok(!ui.priceCompareView().includes('data-act="shopToggle"'),'Mixed unit families suppress normalized comparison');
milk2.packageQuantity=milkCapacity;milk2.packageUnit=milkUnit;
const winners=ui.standardizedMinima(ui.catalogue().products.filter(p=>p.householdItemId==='demo-1'),'1y');
assert.ok(winners.some(w=>w.label==='100mL'&&w.price>0&&w.productName),
 'Normalized minima identify the winning product while retaining its original chain');

assert.ok(view.includes('直近3ヶ月')&&view.includes('直近1年')&&view.includes('直近3年')&&!view.includes('全期間'));
assert.ok(view.includes('ライフ')&&view.includes('コノミヤ'));
assert.ok(view.includes('298円')&&view.includes('320円'));
assert.ok(!view.includes('product-drag-hint'),'No drag grip shown');
assert.ok(view.includes('class="comparison-product-header swipe-item'),'Product header is swipeable');
assert.ok(view.includes('class="swipe-peek"'),'Swipe affordance preserved on product header');
assert.ok(view.includes('class="chain-price-row"'),'Chain price is a horizontal row');
assert.ok(view.includes('class="chain-price-date" datetime="'),'Accessible full date remains available');
assert.ok(css.includes('grid-template-areas:"name value date"'),'Store, price and date share one line');
assert.ok(css.includes('border-radius:11px;')&&css.includes('.comparison-main .comparison-product{'),'Grouped product cards have clear swipe surface');
assert.ok(!view.includes('商品ごと・記録済みチェーン別の税込価格'),'Old verbose subtitle removed');
assert.ok(!view.includes('割引時')&&!view.includes('>割引最安値</span>'),'Old two-column UI removed');
assert.ok(view.includes('data-product-id="p-milk-1"')&&view.includes('data-pedit="p-milk-1"')&&view.includes('data-premove="p-milk-1"'),'Product swipe preserved');
assert.ok(view.includes('class="tertiary manage-add product-register-action"'),'Tertiary add action preserved');
assert.ok(view.includes('data-act="shopToggle"')&&!view.includes('店頭の商品と比較'),'Unit price is the comparison trigger');
assert.ok(view.indexOf('normalized-price-slot')<view.indexOf('shop-compare-fields')&&view.indexOf('shop-compare-fields')<view.indexOf('comparison-list'),'Controls are inside the price overview');
const summaryRule=css.match(/\.normalized-price-summary\{([^}]+)\}/)?.[1]||'';
assert.ok(summaryRule.includes('border-bottom:')&&!/(?:^|;)\s*(?:background|border|border-radius):/.test(summaryRule),'Overview is distinct from product cards');
assert.match(css,/button\.primary:disabled\{\s*background:var\(--line\);\s*color:var\(--muted\);/,'Disabled primary actions use shared neutral styling');
assert.ok(!view.includes('目の前の商品と同じ内容量で価格を比較'),'Redundant dock description removed');
assert.ok(!view.includes('data-scope="product"'),'Comparison tabs removed');
assert.ok(view.includes('id="shop-compare-fields" hidden'),'Inline comparison collapsed initially');
ui.setDock(true);view=ui.priceCompareView();
assert.ok(view.includes('税込・店舗別最安値')&&view.includes('298円'),'No conversion before valid input');
assert.ok(view.includes('id="compare-quantity"')&&view.includes('id="compare-unit"'),'Inline comparison fields exist');
assert.ok(!view.includes('店頭商品の内容量を入力'),'Redundant input instruction removed');
ui.setQty(900);view=ui.priceCompareView();
assert.ok(view.includes('900mLあたりの換算価格'),'Comparison basis is displayed');
assert.ok(view.includes('298円'),'Same-unit conversion');
assert.ok(!view.includes('>内容量を入力</strong>'),'Completed input removes per-chain missing-quantity status');
assert.equal(ui.convertQuantity(1,'L','mL'),1000);
assert.equal(ui.convertQuantity(2,'個','本'),null);
assert.ok(view.includes('placeholder="例：1100"')&&view.includes('inputmode="decimal"'),'Comparison uses numeric keyboard');
ui.setUnit('g');view=ui.priceCompareView();
assert.ok(!view.includes('900gあたりの換算価格')&&view.includes('298円'),'Invalid comparison unit cannot replace actual prices');
ui.setUnit('mL');view=ui.priceCompareView();
assert.ok(css.includes('.shop-compare-toggle{')&&!css.includes('.shop-compare-dock')&&!css.includes('.shop-compare-inline'),'Comparison lives in the existing summary');
// A single product needs no redundant summary, but keeps conversion.
const milkGroup=milk2.householdItemId;
milk2.householdItemId=null;
ui.initializeCompare();
let singleView=ui.priceCompareView();
assert.ok(!singleView.includes('aria-label="最安値"')&&!singleView.includes('normalized-price-slot'),'Single product has no redundant minimum-price summary');
assert.ok(singleView.includes('single-product-compare')&&singleView.indexOf('comparison-list')<singleView.indexOf('id="shop-compare-fields"'),'Single product uses its capacity as the comparison trigger');
ui.setDock(true);ui.setQty(900);
singleView=ui.priceCompareView();
assert.ok(singleView.includes('900mLあたりの換算価格')&&singleView.includes('購入価格')&&singleView.includes('298円'),'Single-product conversion retains actual prices');
const milk1=ui.catalogue().products.find(p=>p.id==='p-milk-1');
const oldMilk1Capacity=milk1.packageQuantity;
milk1.packageQuantity=null;
singleView=ui.priceCompareView();
assert.ok(!singleView.includes('data-act="shopToggle"')&&!singleView.includes('normalized-price-slot')&&singleView.includes('<small class="comparison-capacity">内容量未設定</small>')&&!singleView.includes('capacity-setting')&&singleView.includes('class="swipe-edit" data-pedit="p-milk-1"'),'Unknown single-product capacity is plain supporting text; use swipe edit');
milk1.packageQuantity=oldMilk1Capacity;
milk2.householdItemId=milkGroup;
ui.initializeCompare();
const picker=ui.pickerView();
assert.ok(picker.includes('product-registration-sheet')&&picker.includes('id="new-product-name"'));
assert.ok(picker.includes('sheet-subtitle')&&!picker.includes('product-editor-context'),'Context is grouped in the sheet heading');
assert.match(picker,/<form id="productCreateForm"><div class="formfield product-name-field">/,'The product name is the first form field');
assert.ok(picker.includes('id="productCreateForm"')&&!picker.includes('data-act="productCreate"'),'No secondary creation step');
assert.ok(picker.indexOf('id="new-product-name"')<picker.indexOf('id="catalogue-results"')&&picker.indexOf('id="catalogue-results"')<picker.indexOf('id="new-product-quantity"')&&picker.indexOf('id="new-product-quantity"')<picker.indexOf('type="submit"'),'Name, independent candidates, capacity and submit are in natural form order');
assert.equal((picker.match(/id="new-product-name"/g)||[]).length,1,'Only one real name input');
assert.ok(css.includes('top:var(--editor-sheet-top,24px)')&&css.includes('.product-registration-page:not(:has(.product-name-field:focus-within))'),'High initial placement and single-scroll fallback exclude name entry');
// Exercise the production viewport handler, including offsetTop changes.
{
 const sync=ui.syncEditorViewport;
 const props=new Map();
 const classes=new Set(['editor-sheet','product-registration-sheet']);
 let focused='name';
  const candidateStyle=new Map();
  const sheet={classList:{contains:x=>classes.has(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x)},style:{setProperty:(k,v)=>props.set(k,v)},matches:s=>focused==='name'?s.includes('.product-name-field'):focused==='capacity'?s.includes('.product-package-details'):false,
   querySelector:s=>s.includes('formactions')?{getBoundingClientRect:()=>({top:500,bottom:548})}:{scrollHeight:400,getBoundingClientRect:()=>({top:170}),style:{setProperty:(k,v)=>candidateStyle.set(k,v)}}};
 const oldQuery=app.querySelector,oldQueryAll=app.querySelectorAll;
 app.querySelector=()=>({getBoundingClientRect:()=>({height:100})});
 app.querySelectorAll=()=>[sheet];
 ctx.window.innerHeight=797;
 ctx.window.visualViewport={height:797,offsetTop:0};
 sync();
 assert.equal(props.get('--editor-sheet-top'),'24px','Initial sheet position is independent of originating header');
 assert.equal(props.get('--editor-sheet-height'),'773px');
 ctx.window.visualViewport.height=420;
 sync();
 assert.equal(props.get('--editor-sheet-top'),'24px','Keyboard does not move the sheet top');
 assert.equal(props.get('--editor-sheet-height'),'773px','Name keyboard overlays the full sheet');
 assert.ok(![...props.keys()].some(k=>k.startsWith('--editor-submit-')),'Submit button stays in the form without keyboard tracking');
 assert.equal(candidateStyle.size,0,'Candidate viewport is not adjusted to the submit button');
 assert.ok(classes.has('editor-keyboard-open'));
  assert.ok(classes.has('editor-name-keyboard'),'Name keyboard overlays the preserved capacity form');
  focused=null;sync();
  assert.ok(classes.has('editor-name-keyboard'),'Blur before candidate or submit click must not reflow');
 ctx.window.visualViewport.offsetTop=64;
 sync();
 assert.equal(props.get('--editor-sheet-top'),'24px','Native iOS pan is not compensated by moving the product sheet');
 assert.equal(props.get('--editor-sheet-height'),'773px');
 assert.ok(![...props.keys()].some(k=>k.startsWith('--editor-submit-')),'Native pan does not translate the submit button');
 assert.equal(candidateStyle.size,0,'Native pan does not change the candidate viewport');
 ctx.window.visualViewport.height=797;
 ctx.window.visualViewport.offsetTop=0;
 sync();
 assert.equal(props.get('--editor-sheet-height'),'773px');
 assert.ok(!classes.has('editor-keyboard-open'));
 assert.ok(![...props.keys()].some(k=>k.startsWith('--editor-submit-')),'Keyboard dismissal does not require restoring a shifted submit');
  assert.ok(!classes.has('editor-name-keyboard'),'Closing keyboard restores the form');
  focused='capacity';sync();ctx.window.visualViewport.height=420;sync();
  assert.ok(classes.has('editor-keyboard-open'));
  assert.ok(!classes.has('editor-name-keyboard'),'Capacity entry preserves the existing layout');
 assert.equal(props.get('--editor-sheet-height'),'396px');
 app.querySelectorAll=()=>[];sync();
 app.querySelector=oldQuery;app.querySelectorAll=oldQueryAll;
 delete ctx.window.innerHeight;delete ctx.window.visualViewport;
}
assert.ok(ui.registrationCandidates('牛乳').some(p=>p.name==='おいしい牛乳'));
assert.ok(ui.registrationCandidates('ｵｲｼｲｷﾞｭｳﾆｭｳ').some(p=>p.name==='おいしい牛乳'));
assert.ok(css.includes('height:min(72dvh,620px)'),'Stable picker height');
assert.ok(css.includes('.comparison-main .chain-price-row{'),'Chain rows share visual hierarchy');
assert.ok(css.includes('.swipe-item.drag-ghost,')&&css.includes('border-radius:11px!important'),'Drag styling preserved');
assert.ok(ui.reorderProducts('demo-1',['p-milk-2','p-milk-1']),'Registered product reordering works');
ui.initializeCompare();assert.equal(ui.getCompare()[1],'L');
const p=ui.catalogue().products.find(x=>x.id==='p-milk-3');
ui.setProductGroup(p,'demo-1');assert.equal(p.householdItemOrder,3);
ui.setProductGroup(p,null);assert.equal(p.householdItemOrder,null);
ui.setProductGroup(p,'demo-15');assert.equal(p.householdItemOrder,1,'First product in empty group begins with order 1');

const exampleManual=ui.createManualRecord('receipt');
ui.setScanDraft(exampleManual);ui.setScanPhotos([]);
const manualReceiptPage=ui.receiptScanView();
assert.ok(manualReceiptPage.includes('明細入力')&&
 manualReceiptPage.includes('id="scanConfirmForm"')&&
 manualReceiptPage.includes('data-act="scanAddItem"')&&
 manualReceiptPage.includes('data-act="scanSaveDraft"')&&
 manualReceiptPage.includes('name="qty-0"')&&
 manualReceiptPage.includes('name="amount-0"')&&
 manualReceiptPage.includes('商品名')&&manualReceiptPage.includes('manual-product-results-0')&&
 !manualReceiptPage.includes('明細名（任意）')&&!manualReceiptPage.includes('読み取り結果の確認')&&
 !manualReceiptPage.includes('読み取り状況')&&
 !manualReceiptPage.includes('data-act="scanOpenCurrentPhoto"'),
 'Manual receipt reuses OCR multi-line confirmation with no photo/OCR buttons');
const exampleShelf=ui.createManualRecord('price_tag');
ui.setScanDraft(exampleShelf);
const manualShelfPage=ui.receiptScanView();
assert.ok(manualShelfPage.includes('値札入力')&&
 manualShelfPage.includes('値札確認日')&&
 manualShelfPage.includes('販売価格（税込・円）')&&
 manualShelfPage.includes('name="product-0"')&&
 !manualShelfPage.includes('name="qty-0"')&&
 !manualShelfPage.includes('販売個数')&&
 manualShelfPage.includes('data-act="scanAddItem"')&&
 manualShelfPage.includes('data-act="scanSaveDraft"'),
 'Shelf uses the same multi-line form without visible quantity and with optional product');
assert.ok(!source.includes("if(input.type==='price_tag'&&!input.productId)return false"),
 'Unlinked shelf can be recorded without a product in preview validation');
ui.setScanDraft(null);

assert.ok(!source.includes('const CATS='),'retired category metadata is absent');
assert.ok(!source.includes('function savePreviewRecord('),'No test-only local save route is shipped');
const unnamedFixtureId=ui.seedPreviewRecord({type:'receipt',chainId:'c-life',date:ui.demoRecords[0].record_date,quantity:2,amount:476});
assert.equal(ui.allPreviewRecords().length,ui.demoRecords.length+1,'Preview history includes the fixture header');
assert.equal(ui.allPreviewItems().length,ui.demoRecordItems.length+1,'Preview history includes the fixture line');
assert.ok(ui.detailHomeView().includes('明細を登録'),'Keep existing registration wording');
assert.ok(source.includes("UI.button({label:'編集',variant:'tertiary',icon:'pencil',action:'recordEdit'})")&&
 source.includes("UI.button({label:'削除',variant:'tertiary',icon:'trash',action:'recordDelete'})")&&
 css.includes('.record-detail-actions>.tertiary{')&&
 !css.includes('.record-detail-actions>.record-delete-action{')&&
 !css.includes('.record-detail-actions>.primary{'),
 'History edit and delete are equal shared tertiary actions without destructive red');
assert.ok(source.includes("scanDraft.recordType==='price_tag'")&&
 source.includes("recordId:r.record_id,recordType:r.record_type,source:'edit'"),
 'Editing a shelf record uses its saved kind and correct wording');
assert.ok(ui.detailHomeView().includes('明細一覧'));
assert.ok(ui.detailAllView().includes('明細一覧'),'Full record history uses the same label');
assert.ok(ui.detailHomeView().includes('すべて表示'));
assert.ok(ui.detailHomeView().includes('明細入力'));
assert.ok(!ui.detailHomeView().includes('レシート入力')&&!ui.detailHomeView().includes('値札入力'));
assert.ok(ui.detailHomeView().includes('値札読取')&&css.includes('grid-row:span 2;'));
assert.equal(exampleManual.items[0].quantity,1);
assert.ok(ui.detailHomeView().includes('ui-section-heading')&&ui.detailHomeView().includes('ui-text-action'),'Receipt home reuses section heading and backgroundless link');
assert.ok(ui.detailHomeView().includes('ui-record-row')&&!ui.detailHomeView().includes('ほか'),'Receipt rows omit product summaries');
assert.ok(!ui.detailHomeView().includes('class="eyebrow"'),'Receipt header omits redundant app name');

assert.ok(source.includes('function detailHomeView(')&&
 source.includes('function detailAllView(')&&
 source.includes('function detailHistoryRows(')&&
 !source.includes('function receiptView(')&&
 !source.includes('function receiptAllView('),
 'Page-only view functions describe the shared receipt and shelf detail role');
// Saved OCR names are dereferenced via receipt_name_mappings, never record_items.raw_name.
const originalPreviewAliases=ui.catalogue().receiptNameMappings;
ui.catalogue().receiptNameMappings=[...(originalPreviewAliases||[]),{receiptNameId:'test-ocr-name',ocrName:'OCR原文'}];
const chainForDetail='c-life';
const matched=ui.savedReceiptProductState({linked_product_id:'p-milk-1',non_ocr_name:'確定した別名',receipt_name_id:'test-ocr-name'},chainForDetail);
assert.equal(matched.kind,'matched');
assert.ok(matched.name.includes('おいしい牛乳'),'Actual product state prefers the confirmed master');
assert.equal(ui.aliasNameFor({non_ocr_name:'確認した商品名',receipt_name_id:'test-ocr-name'}),'確認した商品名');
assert.equal(ui.aliasNameFor({receipt_name_id:'test-ocr-name'}),'OCR原文');
const proposed=ui.savedReceiptProductState({linked_product_id:null,receipt_name_id:'test-ocr-name',product_name_candidate:'未確定の生成AI候補'},chainForDetail);
assert.equal(proposed.kind,'candidate','An AI proposal remains a candidate rather than a confirmed product');
assert.equal(proposed.origin,'ai');
const unnamed=ui.savedReceiptProductState({linked_product_id:null},chainForDetail);
assert.equal(unnamed.kind,'unknown');
const linkedWithoutRaw=ui.savedReceiptProductState({linked_product_id:'p-milk-2',receipt_name_id:''},chainForDetail);
assert.equal(linkedWithoutRaw.kind,'matched');
assert.ok(linkedWithoutRaw.name.includes('北海道牛乳'),'A linked item without a printed name still shows its master');
ui.catalogue().receiptNameMappings=originalPreviewAliases;
ui.setRecordDetailId(ui.demoRecords.find(r=>r.record_type==='receipt').record_id);
const savedReceiptDetail=ui.recordDetailView();
assert.ok(savedReceiptDetail.includes('class="detail-record-info"')&&
 !savedReceiptDetail.includes('class="panel detail-record-info"')&&
 savedReceiptDetail.includes('class="panel detail-record-line scan-review-item saved-receipt-card"')&&
 savedReceiptDetail.includes('class="detail-record-total"')&&
 savedReceiptDetail.indexOf('class="detail-record-info"')<savedReceiptDetail.indexOf('class="panel detail-record-line scan-review-item saved-receipt-card"')&&
 savedReceiptDetail.indexOf('class="detail-record-line"')<savedReceiptDetail.indexOf('class="detail-record-total"'),
 'Purchase metadata has no card, each detail keeps a card, total stays outside');
assert.ok(savedReceiptDetail.includes('saved-receipt-name')&&css.includes('.saved-receipt-card .saved-receipt-name'),'Status and name share the action height');
assert.ok(savedReceiptDetail.includes('>購入日</span>')&&savedReceiptDetail.includes('>税込合計</strong>'),
 'Receipt date and tax-inclusive total retain clear labels');
assert.ok(!savedReceiptDetail.includes('ChatGPT推測名：')&&
 !savedReceiptDetail.includes('写真・手入力で確認した明細名：')&&
 !savedReceiptDetail.includes('レシートの読み取り名：')&&
 !savedReceiptDetail.includes('照合商品：'),
 'Saved details omit receipt-analysis provenance and duplicate titles');
ui.setRecordDetailId(ui.demoRecords.find(r=>r.record_type==='price_tag').record_id);
const savedShelfDetail=ui.recordDetailView();
assert.ok(savedShelfDetail.includes('>値札確認日</span>')&&
 savedShelfDetail.includes('>価格情報</h2>')&&
 savedShelfDetail.includes('>販売価格合計</strong>')&&
 savedShelfDetail.includes('販売個数')&&
 !savedShelfDetail.includes('税込合計'),
 'Shelf history expresses sales conditions, not a completed purchase');
ui.setRecordDetailId(unnamedFixtureId);
const unnamedReceiptDetail=ui.recordDetailView();
assert.ok(unnamedReceiptDetail.includes('明細名なし')&&
 unnamedReceiptDetail.includes('商品未特定')&&
 unnamedReceiptDetail.includes('数量 2'),
 'Unnamed and unmatched saved receipt line remains accessible');

assert.ok(!css.includes('.secondary {')&&!source.includes("variant:'secondary'"),'Secondary variant retired');
assert.ok(css.includes('.tertiary{\n background:transparent;'),'Tertiary is transparent');
assert.ok(!source.includes('secondary confirm-caution')&&!source.includes('class="secondary danger"'),'Shared dialog no longer uses per-danger colors');
assert.ok(source.includes('class="dialog-action" data-dialog='),'Dialog choices share the same flat interaction surface');
assert.ok(css.includes('border-top: 1px solid var(--line);')&&css.includes('.dialog-actions .dialog-action + .dialog-action')&&css.includes('border-left: 1px solid var(--line);'),'Dialog horizontal and vertical dividers connect without gaps');
assert.ok(css.includes('gap: 0;')&&css.includes('margin: 18px -20px 0;'),'Dialog action separators span the panel width');
assert.ok(ruleBody('.ui-text-action').every(body=>!/(?:color|font-size|font-weight|background|border):/.test(body))&&
 ruleBody('.tertiary').some(body=>body.includes('font-size:var(--ui-action-font-size)')&&body.includes('font-weight:var(--ui-action-font-weight)')),
 'Former text actions inherit shared tertiary visual styling');
assert.doesNotMatch(source,/UI\.textAction\(/,'Separate text-action renderer retired');
const compactAction=ui.UI.button({label:'100gあたり',compact:true,arrow:'down',expanded:false,controls:'fields',data:{'data-pedit':'p1'}});
assert.match(compactAction,/class="tertiary ui-action-compact"/);
assert.match(compactAction,/aria-expanded="false"/);
assert.match(compactAction,/aria-controls="fields"/);
assert.match(compactAction,/data-pedit="p1"/);
assert.ok(compactAction.includes('ui-chevron'));
assert.ok(css.includes('.tertiary.ui-action-compact::after')&&css.includes('height:var(--ui-touch-size)'));
assert.doesNotMatch(css,/\.record-product-change\s*\{|\.capacity-setting\s*\{|\.ai-copy-action\s*\{|\[data-act="chatGptImport"\]:disabled/,'Retired screen-specific button appearance');
assert.ok(css.includes('color:var(--ui-ai-action)')&&css.includes('--ui-ai-action: #26814b')&&css.includes('color:var(--ui-on-dark-action)'),'AI and notification palette preserved');
assert.ok(css.includes('button.tertiary:disabled{'),'Disabled tertiary shares neutral state');

assert.ok(source.includes('function getRecordSummary(')&&source.includes('UI.recordRow(getRecordSummary(r))'),'History summary and shared row renderer');
assert.ok(css.includes('.record-entry-actions{display:grid;grid-template-columns:repeat(2'),'Record registration has two equal columns');
assert.ok(!ui.detailHomeView().includes('家計簿'),'retired budget tab stays absent');
const cls=(id)=>{const c=new Set();return {dataset:{productId:id},classList:{toggle(k,b){b?c.add(k):c.delete(k)}},querySelectorAll(){return [{tabIndex:-1}]},state:c}};
const a=cls('p-milk-1'),b=cls('p-milk-2');mockSwipeRows=[a,b];
ui.setOpenSwipe('p-milk-1');assert.ok(a.state.has('swipe-open')&&!b.state.has('swipe-open'));
ui.setOpenSwipe('p-milk-2');assert.ok(!a.state.has('swipe-open')&&b.state.has('swipe-open'));
console.log('v64 preview: price by chain, period, conversion, common UI, reorder and swipe passed');

// Shared UI regression assertions: all search fields expose consistent clearing.
assert.ok(source.includes('data-search-clear=')&&source.includes('function syncSearch('),'Shared search-clear DOM and behavior');
assert.ok(source.includes('UI.quantityUnitFields({quantityId:'),'Shared quantity/unit composition is used');
assert.ok(source.includes('UI.sectionHeading({title:'),'Shared heading composition is used');
assert.ok(source.includes('class="sheet-body"'),'Every modal gets a shared scroll container');

const swipeStartExclusion="if(e.target.closest('[data-list-edit],[data-list-hide],[data-pedit],[data-premove]'))return;";
assert.equal(source.split(swipeStartExclusion).length-1,2,'Mouse and Safari touch swipe allow starting on stock control');
assert.ok(source.includes("if(e.target.closest('input,textarea,select,[data-stock]"),'Long-press on stock button still excluded');
assert.ok(source.includes("if(el.dataset.stock){"),'Stock tap still handled');
assert.ok(source.includes('guardSwipeReleaseClick();')&&
 source.includes("app.addEventListener('pointerdown',()=>{swipeClickGuard=null;},{capture:true})")&&
 source.includes("app.addEventListener('touchstart',()=>{swipeClickGuard=null;},{capture:true,passive:true})"),
 'Swipe guards synthesized click without blocking the next physical tap');
assert.ok(source.includes('UI.recordEntryButton(x)'),'Record entry buttons have dedicated common component');
assert.ok(css.includes('.swipe-item[data-item-id].swipe-open .swipe-front::after')&&
 css.includes('background:var(--line);opacity:.40;pointer-events:none')&&
 css.includes('.swipe-item[data-item-id].swipe-open .swipe-front > *{pointer-events:none}'),
 'Only revealed inventory cards dim and block front controls');
assert.ok(source.includes("e.target.closest('.swipe-item[data-item-id].swipe-open')")&&
 source.includes("!e.target.closest('.swipe-actions')"),
 'Tap anywhere on exposed inventory row dismisses swipe, excluding editing actions');
assert.ok(source.includes('if(openSwipeId)setOpenSwipe(openSwipeId);')&&
 source.includes("updateResultRegion('item-results',listResults,()=>{if(openSwipeId)setOpenSwipe(openSwipeId)})"),
 'Freshly rendered inventory cards restore open-swipe inert state');
assert.ok(source.includes("front.toggleAttribute('inert',opened)")&&
 source.includes("front.setAttribute('aria-hidden','true')")&&source.includes('button.tabIndex=-1'),
 'Revealed inventory front is disabled for pointer, keyboard and assistive tech');

assert.ok(!source.includes("form.id==='compareForm'"),'Obsolete comparison submit handler stays removed');
assert.ok(!source.includes('if(el.dataset.move)')&&!source.includes('if(el.dataset.period)'),'Retired event routes stay removed');
assert.ok(!source.includes('headerMenu({')&&!source.includes('info({action,'),'Unused UI helpers stay removed');
assert.ok(!css.includes('.compare-form-row{')&&!css.includes('.unit-page{'),'Retired comparison CSS stays removed');

assert.ok(source.includes('class="dialog-action" data-dialog='),'Shared dialog renders every confirmation option with the same style');
assert.ok(source.includes("{id:'confirmHide',label:'削除',critical:true}")&&source.includes("{id:'confirmProductUnlink',label:'解除する',critical:true}"),'Delete and unlink share cautious style');
assert.ok(!css.includes('[data-dialog="confirmHide"]')&&!css.includes('.dialog-actions .confirm-caution'),'Delete uses shared flat dialog actions without action-ID overrides');
assert.ok(source.includes('duplicateItemNotice(existing,false)')&&source.includes('duplicateItemNotice(hidden,true)'),'Existing and hidden duplicates use inline notice');
assert.ok(!source.includes('新しい日用品として登録')&&!source.includes("if(action==='new'&&p)"),'Retired duplicate-new flow is absent');
assert.ok(source.includes("if(action==='restoreItem'||action==='showExistingItem')"),'Duplicate notice actions are handled');

assert.ok(source.includes('function say(message,{anchor=null,duration=3000}={})'),'Contextual notification API');
assert.ok(source.includes('toastSerial')&&source.includes('clearTimeout(toastTimer)'),'Notification timer replacement');
assert.ok(source.includes('function fieldNotice(form,message,fieldId)'),'Persistent field error helper');
assert.ok(css.includes('.ui-field-notice{'),'Field error styling');

assert.ok(source.includes('function inlineActionNotice(anchor,message)'),'Inline feedback helper exists');
assert.ok(!source.includes("say('在庫なしをコピーしました'")&&!source.includes("if(action==='copyList')"),'Removed inventory copying has no stale handler or feedback');
assert.ok(!source.includes("say('表示順を保存しました'")&&!source.includes("say('商品を登録しました'"),'Redundant success toasts removed');
assert.ok(source.includes("inlineActionNotice(el,'この商品は登録済みです')"),'Duplicate product notice by candidate');
assert.ok(css.includes('.ui-action-notice-floating'),'Header feedback stays separate from layout');

assert.ok(css.includes('.shell.focus main.manage-main #productCreateForm>.formactions') &&
 css.includes('margin-top:18px;'),'Full-page product create action clears quantity row');
assert.ok(source.includes('window.KurashiLive.reorderProducts(selected,ids)'),
 'Live product ordering reuses existing v46 long-press UI');

assert.ok(source.includes('window.KurashiLive.saveRecord('),
 'Live record modal routes saves through durable client');
assert.ok(source.includes('liveRecords={records:'),
 'Live price and budget use the shared record snapshot');


assert.ok(!ui.receiptScanView().includes('id="scan-status"')&&
 !ui.receiptScanView().includes('scan-crop-canvas')&&
 !ui.receiptScanView().includes('scan-mode'),'Idle scanner shows no status and no image preprocessing controls');
assert.ok(source.includes("action:'receiptScan'")&&
 source.includes("openReceiptPhotoPicker(document.getElementById('receipt-source-picker'))"),
 'Live receipt registration uses the existing native chooser; offline preview remains unchanged');
assert.match(source,/picker\.value='';[^]*?picker\.click\(\);/,
 'Clear stale native Photos selection before the synchronous user-initiated picker tap');
const indexHtml=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const previewWorkflow=readFileSync(new URL('../.github/workflows/pages-previews.yml',import.meta.url),'utf8');
const serviceWorker=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
assert.match(indexHtml,/src="receipt-validation\.js\?v=[^"]+"/,
 'P2 validator is loaded before app entry on the iPhone preview');
assert.ok(indexHtml.indexOf('src="receipt-validation.js')<indexHtml.indexOf('src="app.js'),
 'P2 validator initializes before app.js');
assert.ok(previewWorkflow.includes('receipt-chatgpt-import.js product-package.js receipt-validation.js receipt-review-model.js'),
 'P2 validator and P4 review adapter are copied into each static preview');
assert.ok(indexHtml.indexOf('src="receipt-review-model.js')<indexHtml.indexOf('src="app.js'),
 'P4 review adapter loads before app.js');
assert.ok(serviceWorker.includes("'./receipt-review-model.js'"),
 'P4 offline cache preloads the review adapter');
assert.ok(serviceWorker.includes("'./receipt-validation.js'"),
 'P2 offline cache preloads the shared validation script');
assert.ok(serviceWorker.includes('name.startsWith(SCOPE_CACHE_PREFIX)')&&
 serviceWorker.includes("cache.match(url.href)")&&serviceWorker.includes("SHELL_REVISION"),
 'Production and preview cache cleanup is scope-specific; versioned scripts remain available offline');
assert.ok(previewWorkflow.includes('copy_site refs/remotes/origin/main _site')&&
 previewWorkflow.includes('git worktree add --detach "$RUNNER_TEMP/ocr-main" refs/remotes/origin/main')&&
 previewWorkflow.includes('node "$RUNNER_TEMP/ocr-main/scripts/build-production.mjs" "_site/live-client.js"')&&
 previewWorkflow.includes('cp -a "$RUNNER_TEMP/ocr-main/ocr-lab/dist-app/." _site/ocr-engine/')&&
 previewWorkflow.includes('cmp "$RUNNER_TEMP/ocr-main/ocr-lab/dist-app/engine.js" _site/ocr-engine/engine.js')&&
 !previewWorkflow.includes('_site/production'),
 'The release is built from main at root, not from an intermediate production-v1 directory');
assert.equal((indexHtml.match(/id="receipt-source-picker"/g)||[]).length,1);
assert.equal((indexHtml.match(/id="scan-add-picker"/g)||[]).length,1);
assert.ok(!ui.receiptScanView().includes('id="scan-add-picker"'));
assert.ok(source.includes("for(const type of ['input','change'])document.addEventListener(type,e=>"),
 'Native file selection listens for both input and change on the stable document');
assert.ok(source.includes('completedPhotoPickers.has(picker)'),
 'A single photo selection cannot be applied twice on input and change');
assert.ok(source.includes("picker.value=''"));
assert.ok(source.includes("if(!files.length){picker.value='';return;}"),
 'Cancelled or empty file selection never reaches the receipt draft');
assert.ok(source.includes("document.addEventListener('cancel',e=>"),
 'Native Photos cancellation clears the file input without discarding committed photos');
assert.ok(source.includes("resetScan();page='recordScan';render();return;"),
 'Removing the last image stays on the empty OCR screen');
assert.ok(ui.receiptScanView().includes('data-act="scanAddPhotos"'),
 'Empty OCR screen has a direct photo picker button');
ui.setScanPhotos([{}]);
const scanWithPhoto=ui.receiptScanView();
assert.ok(scanWithPhoto.includes('scan-photo-sticky-action')&&
 scanWithPhoto.includes('data-act="scanStart"')&&
 !scanWithPhoto.includes('class="primary scan-photo-add"'),
 'selected photo does not relocate the main OCR action into the photo list');
ui.setScanPhotos([]);
assert.ok(ui.receiptScanView().includes('class="primary scan-photo-primary-action"')&&
 !ui.receiptScanView().includes('写真を選択してください。'),
 'Empty OCR screen uses one common primary photo picker and no redundant instruction');
assert.equal((indexHtml.match(/type="file" accept="image\/\*"/g)||[]).length,2,
 'Both native photo inputs use confirmed single-photo selection');
assert.ok(!indexHtml.includes('accept="image/*" multiple'),
 'Single-photo selection avoids the native multi-selection confirmation step');
assert.ok(source.includes("scanPhotos.push(...files)"),
 'Repeated single-photo selections accumulate through the existing add-photo action');
assert.ok(!source.includes('getUserMedia(')&&!source.includes('scanFromCamera'),
 'Custom camera and custom two-choice UI are gone');
assert.ok(source.includes("mode:'gray',crop:null"),'Best OCR preprocessing is fixed internally');
assert.ok(ui.receiptChatGptView().includes('chatgpt-input')&&/data-act="chatGptImport"[^>]*disabled/.test(ui.receiptChatGptView()),
 'ChatGPT JSON import has a normal UI');
assert.ok(source.includes('updateRecord(')&&source.includes('deleteRecord('),
 'Edit/delete connect to durable queue, not a local-only fake');
assert.ok(!source.includes('function budgetView(')&&!source.includes('function budgetTotals('),
 'Budget screen and aggregation have been retired');
assert.ok(source.includes("import('./ocr-engine/engine.js')"),
 'PaddleOCR runtime loads lazily, after explicit scan');

const importer=readFileSync(new URL('../receipt-chatgpt-import.js',import.meta.url),'utf8');
const imports=vm.runInNewContext(inputScript+'\n'+importer+';KurashiReceiptImport');
const aiPackageJson=JSON.stringify({version:'kurashi-receipt-assist-1',
 items:[{rowId:'photo-line-1',ocrName:'ワカメ80g×3袋',quantity:1,amount:580,
  productSuggestion:{existingName:null,newName:'ワカメ80g×3袋',
   packageQuantity:240,packageUnit:'g'}}]});
const aiPackage=imports.parseChatGptOcrAssistJson(aiPackageJson);
assert.equal(aiPackage.items[0].quantity,1,'purchase quantity stays separate from pack content');
assert.equal(aiPackage.items[0].productSuggestion.packageQuantity,240);
assert.equal(aiPackage.items[0].productSuggestion.packageUnit,'g');
assert.throws(()=>imports.parseChatGptOcrAssistJson(aiPackageJson.replace('"packageUnit":"g"','"packageUnit":"袋"')),
 /INVALID_PRODUCT_PACKAGE/,'unsupported AI capacity units are rejected');
assert.ok(imports.makeChatGptOcrAssistPrompt(JSON.stringify({
 items:[{rowId:'r1',ocrName:'80g×3袋'}]})).includes('packageQuantity'),
 'current JSON prompt asks AI for optional package capacity');
// COSTCO excerpt: typographic quotation marks and missing items array brackets.
const malformed=`{ “version”: “kurashi-receipt-import-1”, “purchaseDate”: null,
 “storeName”: “COSTCO WHOLESALE”, “taxBasis”: “included”, “taxTotal”: 1138,
 “receiptTotal”: 5018, “printedCount”: 2, “items”:
 {"name":"TORRIDEN SERUM","code":"72587","quantity":1,"unitPrice":3298,
 "grossAmount":3298,"discount":660,"netAmount":2638},
 {"name":"リンツリンドールピンク450G","code":"84471","quantity":1,
 "unitPrice":2980,"grossAmount":2980,"discount":600,"netAmount":2380} }`;
const parsed=imports.parseChatGptReceiptJson(malformed);
assert.equal(parsed.items.length,2,'malformed ChatGPT JSON is repaired without changing figures');
assert.equal(parsed.reconciliation.netSum,5018);
assert.equal(parsed.reconciliation.totalMatches,true);
assert.equal(parsed.items[0].nameCandidate,null,
 'old ChatGPT JSON without nameCandidate remains accepted');
const candidateJson=JSON.stringify({
 version:'kurashi-receipt-import-1',purchaseDate:'2026-11-03',
 storeName:'コストコ',taxBasis:'included',taxTotal:null,
 receiptTotal:268,printedCount:1,items:[{
  name:'キットカットコイマッチャ10フクロ',
  nameCandidate:'キットカット濃い抹茶10袋',
  code:null,quantity:1,unitPrice:268,grossAmount:268,
  discount:0,netAmount:268
 }]
});
const parsedCandidate=imports.parseChatGptReceiptJson(candidateJson);
assert.equal(parsedCandidate.items[0].name,'キットカットコイマッチャ10フクロ',
 'printed name remains separate from canonical candidate');
assert.equal(parsedCandidate.items[0].nameCandidate,'キットカット濃い抹茶10袋',
 'new ChatGPT JSON retains a noncommittal master-name candidate');
assert.ok(source.includes('item.canonicalName||item.productSuggestion?.newName||item.inferredName||item.nameCandidate||item.name'),
 'canonical candidate only initializes editable master registration field');
assert.equal(parsed.items[0].taxIncludedAmount,2638);
assert.match(imports.makeChatGptReceiptPrompt('{"row":1,"name":"リンド一ル"}'),
 /参考読み取り結果/,'prompt includes structured OCR reference');
assert.match(imports.makeChatGptReceiptPrompt(),/itemsは必ず/);
assert.throws(()=>imports.parseChatGptReceiptJson('{"items":"impossible"}'),
 /ITEMS_ARRAY_REQUIRED/,'unsafe repairs fail explicitly');
const ocrDraft={source:'ocr',date:'2026-10-14',chainId:'chain-A',total:5018,
 items:[{name:'TORRIDEN SERUM',ocrRawName:'TORRIDEN SERUM',amount:2638,quantity:1,productId:'p1',issues:[]},
 {name:'リンド一ルピンク450G',ocrRawName:'リンド一ルピンク450G',amount:2380,quantity:1,productId:'',issues:[]}]};
const rowOcr={...ocrDraft,items:ocrDraft.items.map((x,i)=>({...x,ocrRowId:'row-'+(i+1)}))};
ui.setScanDraft(rowOcr);
const ocrReview=ui.receiptScanView();
assert.ok(ocrReview.includes('chatGptAssist'),'ChatGPT helper is available only after OCR');
ui.setScanDraft({...rowOcr,recordType:'receipt',items:[{...rowOcr.items[0],productId:'p-milk-1'},
 {...rowOcr.items[1],productId:''}]});
ui.setScanAiChanges([{row:2,label:'数量',before:'2',after:'1'}]);
const reviewedMatch=ui.receiptScanView();
assert.ok(reviewedMatch.includes('登録商品と一致')&&reviewedMatch.includes('おいしい牛乳'),
 'An exact matched product is displayed on the OCR review before saving');
const lineCards=reviewedMatch.split(/class="panel scan-review-item[^"]*"/);
assert.ok(!lineCards[1].includes('scan-ai-updated')&&lineCards[2].includes('scan-ai-updated')&&
 !reviewedMatch.includes('数量：2 → 1')&&!reviewedMatch.includes('生成AIで変更'),
 'Only the changed field is marked as AI-updated without verbose before/after text');
ui.setScanAiChanges([]);
ui.setScanDraft(rowOcr);
assert.match(ocrReview,/data-ocr-row="0"/,'OCR name is plain text');
assert.ok(!ocrReview.includes('name="name-0"'),'OCR print name is never editable');
assert.ok(!ui.detailHomeView().includes('receiptChatGpt'),'no standalone ChatGPT import button');
assert.ok(!ui.receiptChatGptView().includes('ChatGPTで解析結果を取り込む'));
assert.ok(ui.receiptChatGptView().includes('指示文をコピー')&&!ui.receiptChatGptView().includes('試験中'));
ui.setScanPhotos([{type:'image/jpeg',name:'test.jpg'}]);
assert.ok(ui.receiptChatGptView().includes('指示文と写真をコピー')&&!ui.receiptChatGptView().includes('data-act="chatGptCopyPrompt"')&&!ui.receiptChatGptView().includes('chatGptSharePhotos'));
ui.setScanPhotos([]);
const ocrRef=ui.receiptOcrReference(rowOcr);
assert.ok(ocrRef.includes('TORRIDEN SERUM'));
assert.ok(!ocrRef.includes('カード番号'));
const suggestionJson=JSON.stringify({version:'kurashi-receipt-assist-1',items:[
 {rowId:'row-1',ocrName:'TORRIDEN SERUM',nameCandidate:'トリデン 美容液'},
 {rowId:'row-2',ocrName:'リンド一ルピンク450G',nameCandidate:'リンドールピンク450G'}
]});
const suggested=imports.parseChatGptOcrAssistJson(suggestionJson);
const merged=ui.applyChatGptOcrAssistance(rowOcr,suggested);
assert.equal(merged.items[0].productId,'p1','existing product remains linked');
assert.equal(merged.items[0].nameCandidate,'トリデン 美容液','AI inference preserved despite existing master link');
assert.equal(merged.items[1].name,'リンド一ルピンク450G');
assert.equal(merged.items[1].ocrRawName,'リンド一ルピンク450G','OCR spelling is immutable');
assert.equal(merged.items[1].nameCandidate,'リンドールピンク450G',
 'unmatched product only gets a noncommittal candidate');
assert.equal(merged.items[1].amount,2380);
assert.equal(merged.items[1].quantity,1);
assert.throws(()=>ui.applyChatGptOcrAssistance(rowOcr,{
 items:[{...suggested.items[0],ocrName:'別のOCR名'},suggested.items[1]]
}),/読み取り行IDまたは原表記/,'refuse an altered OCR spelling');
assert.throws(()=>imports.parseChatGptOcrAssistJson(JSON.stringify({
 version:'kurashi-receipt-assist-1',
 items:[{rowId:'row-1',ocrName:'TORRIDEN SERUM',nameCandidate:'テスト',quantity:4}]
})),/INVALID_OCR_ASSIST_ITEM/,'assistant cannot change quantity');
assert.match(imports.makeChatGptOcrAssistPrompt(ocrRef),/参考読み取り結果/,
 'OCR-bound prompt includes current OCR rows');
// Clothing barcodes are valid OCR names, not automatically private financial data.
const apparel={version:'kurashi-receipt-assist-1',items:[
 {rowId:'row-1',ocrName:'2000211787545',nameCandidate:'メリノクルーネックカーディガン'},
 {rowId:'row-2',ocrName:'背景の別レシート',nameCandidate:null}
]};
const apparelJson=JSON.stringify(apparel);
assert.equal(imports.parseChatGptOcrAssistJson(apparelJson).items[0].ocrName,
 '2000211787545','13-digit OCR product codes are accepted');
const fencedApparel='```json\n'+JSON.stringify(apparel,null,2)+
 '\n```\n\nOCR診断\n- 写真には5商品だが参考OCRは9行';
assert.equal(imports.parseChatGptOcrAssistJson(fencedApparel).items[0].nameCandidate,
 'メリノクルーネックカーディガン',
 'a fenced JSON block is accepted with separate human explanation');
assert.equal(imports.parseChatGptOcrAssistJson(apparelJson+'\n\nOCR診断：写真とOCR行数に差があります。').items.length,
 2,'plain JSON followed by OCR diagnosis is accepted');
assert.throws(()=>imports.parseChatGptOcrAssistJson('OCR診断\n'+apparelJson),
 /ASSIST_JSON_FIRST_REQUIRED/,'prose cannot preempt the structured JSON');
assert.throws(()=>imports.parseChatGptOcrAssistJson(JSON.stringify({
 version:'kurashi-receipt-assist-1',items:[
 {rowId:'row-1',ocrName:'2000211787545',nameCandidate:'会員番号を商品名として保存'}
 ]})),/NAME_OR_STORE_UNSAFE/,'sensitive personal patterns remain prohibited in candidate names');
const newPrompt=imports.makeChatGptOcrAssistPrompt(ocrRef,['外部に渡さない商品名']);
assert.ok(!newPrompt.includes('外部に渡さない商品名')&&!newPrompt.includes('登録商品名一覧'));
const neutral=imports.parseChatGptOcrAssistJson('解析形式：読み取り結果の修正\n明細1\n行ID：row-1\n読み取り名：TORRIDEN SERUM\n数量：1\n税込金額：2638\n商品名候補：トリデン セラム\n内容量：不明\n取込終了');
assert.equal(neutral.items[0].productSuggestion.newName,'トリデン セラム');
assert.doesNotMatch(newPrompt,/OCR/,'generated user-facing prompt does not use OCR terminology');
assert.match(newPrompt,/以下をコピーしてアプリに貼り付けてください。/);
assert.match(newPrompt,/独立した検算/);
assert.match(newPrompt,/定型文の出力を停止し/);
assert.match(newPrompt,/何番目の商品/);
assert.match(newPrompt,/ユーザー確認後/);
assert.match(newPrompt,/商品別税込額が印字されない/);
assert.match(newPrompt,/値引きやクーポン/);
assert.match(newPrompt,/数量だけの誤読は/);

assert.match(newPrompt,/画像がない／開けない場合/,'no photo means no JSON');
assert.match(newPrompt,/写真そのものを目視/,'visual reading must precede OCR comparison');
assert.match(newPrompt,/読み取り結果の説明/,'correction reasoning must be separate from JSON');
assert.match(newPrompt,/商品行が1対1対応/,'OCR splitting mismatches are inspected');
ui.setScanDraft({...rowOcr,items:[{...rowOcr.items[0],quantityUncertain:true}]});
const uncertainHtml=ui.receiptScanView();
assert.ok(uncertainHtml.includes('data-field-hint="qty-0"'), 'uncertain quantity uses the shared form validation hint');
assert.ok(source.includes("item.quantityUncertain?'warning'"), 'uncertain quantity receives yellow warning');
ui.setScanDraft({...rowOcr,recordId:'saved-receipt',items:[
 {...rowOcr.items[0],savedOcrName:true},
 {name:'手入力の追加明細',inputOrigin:'manual',quantity:1,amount:120,productId:'',issues:[]}
]});
const manualAdd=ui.receiptScanView();
assert.ok(manualAdd.includes('name="name-1"'),'manual line stays editable');
assert.ok(!manualAdd.includes('name="name-0"'),'saved OCR name stays plain text');
// The two name origins share headings and spacing without turning the OCR text into an input.
assert.ok((manualAdd.match(/class="scan-read-name scan-raw-secondary"/g)||[]).length===1&&
 manualAdd.includes('class="formfield scan-manual-name"'),
 'immutable read name and optional manually entered name share common form controls with distinct placement');
assert.ok(manualAdd.includes('<label for="scan-name-1">明細名（任意）</label>')&&
 manualAdd.includes('商品未特定'),
 'manual name is optional while OCR name stays an immutable display field');
assert.ok(manualAdd.includes('name="name-1"')&&manualAdd.includes('placeholder="例：みかん"')&&
 !manualAdd.includes('name="name-1" required')&&
 manualAdd.indexOf('name="name-1"')>manualAdd.indexOf('name="amount-1"'),
 'Manual name is optional and placed after product, quantity and subtotal');
assert.ok(manualAdd.includes('読み取り結果の確認')&&
 manualAdd.indexOf('>読み取り状況</h2>')<manualAdd.indexOf('>購入情報</h2>')&&
 manualAdd.indexOf('>購入情報</h2>')<manualAdd.indexOf('>購入明細</h2>')&&
 manualAdd.indexOf('>購入明細</h2>')<manualAdd.indexOf('>合計の確認</h2>')&&
 manualAdd.indexOf('合計の確認')<manualAdd.indexOf('class="panel scan-review-total"')&&
 manualAdd.includes('class="tertiary" data-act="scanAddItem"'),
 'Review has four equal-level section headings, with the add action using shared tertiary');
assert.ok(!manualAdd.includes('name="name-0"')&&manualAdd.includes('data-ocr-row="0"'),
 'read-only OCR name remains text and never becomes a saveable field');
// The selection grid remains before OCR; reviewed receipts use one fixed photo action.
ui.setScanPhotos([{name:'receipt-1.jpg'},{name:'receipt-2.jpg'}]);
const photoReview=ui.receiptScanView();
assert.ok(photoReview.includes('id="scanConfirmForm" class="scan-review" novalidate')&&
 photoReview.includes('id="scan-save-feedback" role="alert" hidden'),
 'receipt save uses application validation and shared feedback');
assert.ok(source.includes("function formSaveFeedback(")&&
 source.includes("formSaveFeedback(form,storeError,{fieldName:'chain'})")&&
 source.includes("formSaveFeedback(form,scanDraft.recordType==='price_tag'?'値札確認日を入力してください。':'購入日を入力してください。',{fieldName:'date'})")&&
 source.includes("formSaveFeedback(form,err.message||'保存できませんでした。通信状態を確認してください。')"),
 'receipt save failures use the same feedback helper across validation and async error');

assert.equal((photoReview.match(/data-act="scanOpenCurrentPhoto"/g)||[]).length,1,
 'One fixed photo action on the review screen');
assert.ok(photoReview.includes('class="ui-floating-action" data-ui-floating-action')&&
 photoReview.includes('class="tertiary ui-floating-action-button"')&&
 photoReview.includes('data-ui-floating-avoid="#scanConfirmForm button[type=&quot;submit&quot;]"'),
 'Floating photo trigger retains its dedicated surface on a tertiary action');
assert.ok(!photoReview.includes('選択した写真')&&
 !photoReview.includes('class="scan-photo-section"')&&
 !photoReview.includes('data-act="scanOpenPhoto"'),
 'Reviewed receipt no longer displays a photo grid or per-line photo buttons');
assert.ok(!photoReview.includes('内容を確認して保存してください。')&&
 !photoReview.includes('scan-tax-excluded')&&
 !photoReview.includes('写真で確認'),
 'Review omits redundant guidance, tax breakdown and duplicate photo trigger');
assert.ok(photoReview.indexOf('読み取り状況')<photoReview.indexOf('生成AIを使用')&&
 photoReview.indexOf('生成AIを使用')<photoReview.indexOf('購入情報'),
 'Read status groups OCR and ChatGPT before purchase details');
ui.setScanDraft(null);
const beforeScan=ui.receiptScanView();
assert.ok(beforeScan.includes('>選択した写真</h2>')&&
 beforeScan.includes('data-act="scanRemovePhoto"')&&
 beforeScan.includes('class="tertiary scan-photo-add"')&&
 beforeScan.includes('data-act="scanStart"')&&
 beforeScan.includes('写真を読み取る')&&
 !beforeScan.includes('scanTogglePhotos')&&
 !beforeScan.includes('scan-photo-content')&&
 !beforeScan.includes('data-act="scanOpenCurrentPhoto"'),
 'Before OCR show thumbnails, common add/read controls, no collapsible photo grid');
assert.ok(beforeScan.indexOf('>選択した写真</h2>')<
 beforeScan.indexOf('data-act="scanAddPhotos"')&&
 beforeScan.indexOf('data-act="scanAddPhotos"')<
 beforeScan.indexOf('data-act="scanStart"'),
 'Photo preview, auxiliary add, then primary read are in logical order');
ui.setScanState({busy:true,status:'読み取りを準備しています…'});
const preparingScreen=ui.receiptScanView();
assert.ok(preparingScreen.includes('読み取り中…')&&
 preparingScreen.includes('id="scan-status"')&&
 preparingScreen.includes('読み取りを準備しています…')&&
 preparingScreen.includes('data-act="scanStart" disabled')&&
 !preparingScreen.includes('data-act="scanRemovePhoto"')&&
 !preparingScreen.includes('data-act="scanAddPhotos"'),
 'During reading, the status is visible and photo editing/duplicate scans are disabled');
ui.setScanState({busy:false,error:'明細を読み取れませんでした。写真を確認して、もう一度お試しください。',failed:true});
const failedScanScreen=ui.receiptScanView();
assert.ok(failedScanScreen.includes('もう一度読み取る')&&
 failedScanScreen.includes('role="alert"')&&
 failedScanScreen.includes('明細を読み取れませんでした。')&&
 failedScanScreen.includes('scan-photo-grid'),
 'Reading errors keep selected images and a clear retry action');
ui.setScanState({error:'写真は最大3枚まで選択できます。'});
assert.ok(ui.receiptScanView().includes('写真は最大3枚まで選択できます。')&&
 ui.receiptScanView().includes('写真を読み取る'),
 'Selection limit warns without treating the existing photos as a failed read');
ui.setScanState({});
assert.equal(ui.scanReadableError(new Error('商品明細を抽出できませんでした。')),
 '明細を読み取れませんでした。写真を確認して、もう一度お試しください。');
assert.equal(ui.scanReadableError(new TypeError('Failed to fetch dynamically imported module')),
 '読み取り機能を利用できませんでした。通信状態を確認して、もう一度お試しください。');
assert.equal(ui.scanReadableError(new Error('Unexpected failure')),
 '読み取れませんでした。もう一度お試しください。');
assert.ok(!source.includes('scanPhotosExpanded')&&!source.includes('scanTogglePhotos')&&
 !source.includes('枚の写真を追加しました。')&&!source.includes('写真を削除しました。'),
 'Retired photo accordion and redundant success feedback are removed');
ui.setScanPhotos([]);
ui.setScanDraft({...rowOcr,items:[{...rowOcr.items[0],savedOcrName:true}]});
const resumedReviewWithoutPhoto=ui.receiptScanView();
assert.equal((resumedReviewWithoutPhoto.match(/data-act="scanOpenCurrentPhoto"/g)||[]).length,0,
 'Resumed OCR draft with no in-memory photos has no photo button');
assert.ok(!source.includes('scanRestoringPhoto')&&
 !source.includes("if(scanPhotos.length)openScanViewer(")&&
 source.includes("scanPhotos.length?UI.floatingAction("),
 'Photo library restoration is removed; button requires in-memory photos');

const shortReceiptAction={top:780,bottom:828};
const saveVisibleNoCollision=ui.floatingActionPlacement({
 anchorRect:{top:630,bottom:680},actionRect:shortReceiptAction,topInset:90});
assert.deepEqual(JSON.parse(JSON.stringify(saveVisibleNoCollision)),{hidden:false,lift:0},
 'visible save does not hide a photo action when the two buttons do not overlap');
const saveAtBottom=ui.floatingActionPlacement({
 anchorRect:{top:785,bottom:835},actionRect:shortReceiptAction,topInset:90});
assert.equal(saveAtBottom.hidden,false,'short receipts keep the photo action visible');
assert.ok(saveAtBottom.lift>=55,'photo action lifts above the save button instead of disappearing');
assert.equal(ui.floatingActionPlacement({
 anchorRect:{top:910,bottom:960},actionRect:shortReceiptAction,topInset:90}).hidden,false);
assert.equal(ui.floatingActionPlacement({
 anchorRect:{top:20,bottom:850},actionRect:shortReceiptAction,topInset:90}).hidden,true,
 'photo action hides only if there is physically no room to avoid overlap');
assert.equal(ui.floatingActionPlacement({
 anchorRect:{top:910,bottom:960},actionRect:shortReceiptAction,keyboardOpen:true}).hidden,true);
assert.equal(ui.floatingActionPlacement({
 anchorRect:{top:910,bottom:960},actionRect:shortReceiptAction,overlayOpen:true}).hidden,true);
assert.ok(ruleBody('.ui-floating-action').some(x=>x.includes('position:fixed')&&
 x.includes('env(safe-area-inset-bottom'))&&
 ruleBody('.ui-floating-action .ui-floating-action-button').some(x=>
 x.includes('min-height:48px')&&x.includes('var(--ui-action-font-size)')),
 'Common fixed capsule respects iPhone safe area and the 48px touch target');
assert.ok(ruleBody('.scan-product-state').some(x=>x.includes('var(--ui-field-label-font-size)'))&&
 !source.includes('<span class="scan-line-number">'),
 'Product state is compact; visual row number removed');
assert.ok(ruleBody('.scan-review-item .scan-read-name').some(x=>x.includes('margin:4px 0 var(--ui-field-group-gap)')),
 'immutable OCR name retains its compact shared field rhythm');
assert.ok(ruleBody('.scan-review-item .formfield').some(x=>x.includes('margin:0')),
 'receipt fields have no accumulated 6px generic margins');
assert.ok(ruleBody('.scan-review-item .scan-product-setting').some(x=>
 x.includes('margin:0 0 var(--ui-field-group-gap)')),
 'product-to-number spacing uses the common field gap without receipt-only compensation');
assert.ok(ruleBody('.scan-review-item .scan-ocr-name').every(x=>!x.includes('min-height')),
 'read-only OCR name does not reserve editable input height');
console.log('v65: OCR immutability, uncertain quantity, candidate only, and exact row ID OK');

const pageHtml=readFileSync(new URL('../index.html',import.meta.url),'utf8');
assert.ok(/maximum-scale=1,user-scalable=no/.test(pageHtml),
 'global viewport prevents native page pinch zoom');
assert.ok(/html,body\s*\{touch-action:pan-x pan-y\}/.test(css),
 'global CSS allows scrolling but not pinch scaling');
assert.ok(source.includes("document.addEventListener('gesturestart'")&&
 source.includes("e.touches?.length>1"),
 'Safari two-finger zoom is prevented without blocking one-finger touch');
ui.setScanDraft({source:'ocr',date:'2026-10-14',chainId:'c-a',total:268,
 items:[{name:'キットカットコイマッチャ10フクロ',ocrRawName:'キットカットコイマッチャ10フクロ',quantity:1,amount:268,productId:'',issues:[]}]});
ui.setScanProductRow(0);
const newProductHtml=ui.scanProductView();
assert.ok(newProductHtml.includes('scan-product-name')&&
 newProductHtml.includes('キットカットコイマッチャ10フクロ'),
 'manual receipt product registration retains the captured name');
assert.ok(!newProductHtml.includes('id="scan-group-search"')&&!newProductHtml.includes('name="group"')&&!newProductHtml.includes('name="package_quantity"')&&!newProductHtml.includes('name="package_unit"'),'Household setup follows product registration');
assert.ok(newProductHtml.includes('product-registration-sheet'),'Manual fallback uses the common product sheet');
assert.match(newProductHtml,/<form id="scanProductForm"><div class="formfield product-name-field">/,'Manual registration also starts with the name field');
assert.match(newProductHtml,/<label[^>]*>登録商品名<\/label>/,'Product name retains a visible form label');
assert.doesNotMatch(css,/\.product-registration-sheet\s+\.product-name-field>label\s*\{/,'Name label uses the common form style');
assert.ok(!css.includes('max-height:132px;flex:0 0 auto'),'Keyboard candidate height is no longer fixed');

// Receipt entry now records the purchase first. Product selection and
// ChatGPT-assisted registration happen on the saved detail screen.
const beforeAiDraft=ui.getScanDraft();
ui.setScanDraft({source:'ocr',recordType:'receipt',date:'2026-11-14',
 chainId:null,chainName:'',total:100,printedCount:1,
 items:[{name:'例カタカナ',ocrRawName:'例カタカナ',ocrRowId:'ai-row-1',
  quantity:1,amount:100,issues:[],productId:'',manuallyLinked:false,
  productSuggestion:{existingName:null,newName:'例示商品'}}]});
const aiReviewHtml=ui.receiptScanView();
assert.ok(!aiReviewHtml.includes('data-act="scanAiCreateProduct"')&&
 !aiReviewHtml.includes('scan-product-setting')&&
 !aiReviewHtml.includes('商品を設定'),
 'receipt review does not register or link products before saving');
assert.ok(!ui.getScanDraft().items[0].productId,
 'rendering a ChatGPT candidate never auto-links a product');
assert.ok(aiReviewHtml.includes('商品候補')&&aiReviewHtml.includes('例示商品')&&
 !aiReviewHtml.includes('推定商品名'),
 'OCR review presents a single AI product-name candidate');
ui.setScanDraft(beforeAiDraft);
const listingHtml=ui.receiptScanView();
assert.ok(listingHtml.includes('data-ocr-row="0"')&&
 !listingHtml.includes('scan-product-setting')&&
 !listingHtml.includes('data-act="scanBulkProducts"'),
 'receipt review focuses on purchase details and defers product operations');
assert.ok(source.includes("function scanAssistView()")&&
 source.includes("UI.statusMessage({text:scanAssistMessage,kind:'success'})"),
 'ChatGPT analysis status remains next to the receipt reading action');
const existingHtml=ui.scanExistingProductView();
assert.ok(existingHtml.includes('id="scan-product-name"')&&
 existingHtml.includes('id="scan-existing-results"')&&existingHtml.includes('日用品：牛乳'),
 'shared product sheet shows matching existing products and assigned household');
assert.ok(existingHtml.includes('product-registration-page')&&
 existingHtml.includes('id="scanProductForm"')&&
 existingHtml.indexOf('id="scan-product-name"')<existingHtml.indexOf('id="scan-existing-results"')&&
 existingHtml.indexOf('id="scan-existing-results"')<existingHtml.indexOf('id="scan-product-quantity"'),
 'candidate rows appear directly below the name and before capacity in the unified editor');
assert.ok(!newProductHtml.includes('scan-product-group-results')&&
 source.includes("control==='date'")&&source.includes("control==='search'"),
 'Receipt product registration defers item linking and uses the common form');
// Keep the receipt amount label and quantity form unchanged.
// The yen suffix is part of the label, not the number submitted to Sheets.
assert.ok(listingHtml.includes('<label for="scan-amount-0">税込小計</label>')&&
 listingHtml.includes('id="scan-amount-0" name="amount-0" type="number"'),
 'receipt subtotal shows yen while retaining its numeric form value');
assert.ok(!listingHtml.includes('type="text" value="268円"'),
 'currency unit is never injected into the saved numeric amount');
assert.ok(!listingHtml.includes('scan-field-label')&&!listingHtml.includes('scan-product-setting-row'),
 'Legacy product-specific label and picker markup are removed');
assert.ok(css.includes('.formfield.ui-picker-inline .ui-picker-action-slot{')&&
 css.includes('height:calc(var(--ui-touch-size) - var(--ui-inline-picker-action-overhang));width:max-content')&&
 css.includes('top:calc(-1 * var(--ui-inline-picker-action-overhang));min-height:var(--ui-touch-size)'),
 'Shared picker reserves the action touch area without a receipt-specific compensating margin');
assert.ok(css.includes('.formfield.ui-picker-inline .ui-picker-value{')&&
 css.includes('font-size:var(--ui-value-font-size)'),
 'Common inline picker preserves the shared 13px label and 16px value');
assert.ok(css.includes('--ui-stock-off-background: #fff0dd')&&
 css.includes('--ui-stock-off-text: #995719')&&
 css.includes('--ui-stock-off-border: #f1cfaa')&&
 css.includes('color:var(--ui-field-warning-color)')&&
 !css.includes('color:#A97800'),
 'Inventory and receipt warnings use shared semantic color tokens');
assert.ok(listingHtml.includes('class="ui-picker-surface"')&&
 listingHtml.includes('data-act="storePickerOpen"')&&
 listingHtml.includes('id="scan-chain" name="chain"')&&
 !listingHtml.includes('data-ui-select="scan-store-picker"'),
 'receipt store uses shared arrow-free picker form and a hidden saved chain value');
const storeAction=listingHtml.match(/<button[^>]*data-act="storePickerOpen"[^>]*>[^]*?<\/button>/)?.[0]||'';
assert.ok(storeAction.includes('class="tertiary ui-text-action"')&&
 !storeAction.includes('ui-chevron'),
 'store picker opens a half sheet without dropdown or navigation arrows');
assert.ok(existingHtml.includes('class="ui-choice-row scan-existing-option')&&
 source.includes("title:productTitle(p)")&&
 source.includes("title:storeDisplayName(c.name),choice:c.id,selected:c.id===selected"),
 'product and retailer selection actually share UI.choiceRow markup and selected state');
assert.ok(source.includes("function syncSheetScrollLock()")&&
 source.includes("syncSheetScrollLock();")&&
 source.includes("body.style.position='fixed'")&&
 source.includes("body.style.position=saved.position")&&
 css.includes('overscroll-behavior: none;'),
 'all shared half sheets lock and restore iOS background scroll');
const newStoreSheet=source.slice(source.indexOf("function storePickerView()"),source.indexOf("// Shared overlay lifecycle"));
assert.ok(newStoreSheet.includes("registrationNameField({id:'store-picker-search'")&&
 newStoreSheet.includes("submitLabel:'新しい店舗を登録'")&&
 newStoreSheet.includes("productFullEditor(")&&
 !source.includes("function showStorePickerMode("),
 'store search and registration share one input and editor');
// A growing retailer master must not silently truncate the searchable list.
const shopMaster=ui.catalogue().chains;
const oldCount=shopMaster.length;
for(let i=0;i<125;i++)shopMaster.push({id:'bulk-store-'+i,name:'追加検証店舗'+i});
const manyShops=ui.storePickerChoices();
assert.equal((manyShops.match(/class="ui-choice-row/g)||[]).length,oldCount+125,
 'all 125 newly registered retail_chains appear in the scrollable shared choice list');
assert.ok(manyShops.includes('追加検証店舗124'),
 'last registered store remains reachable without a fixed result cap');
assert.ok(css.includes('.store-picker-results{')&&
 css.includes('overflow-y:auto;overscroll-behavior:contain;')&&
 css.includes('.store-picker-search,.store-picker-create{flex:0 0 auto;'),
 'the scrollable candidate list keeps search and new-store controls fixed');
shopMaster.length=oldCount;
// Shared focus indication must remain separate from red/yellow validation,
// and must not be clipped at the horizontal edge of a scrollable sheet.
assert.ok(css.includes('--ui-focus-outline: 2px solid #80b5e5;'),
 'shared focus outline remains visible at 2px');
const commonFocus=ruleBody('button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible');
assert.equal(commonFocus.length,1,'single shared focus rule');
assert.ok(commonFocus[0].includes('outline: var(--ui-focus-outline);')&&
 commonFocus[0].includes('outline-offset: 0;'),'focus outline has no added gap');
for(const selector of ['.ui-date-control:focus-within','.ui-select-trigger:focus-visible']){
 const rules=ruleBody(selector);
 assert.ok(rules.length===1&&rules[0].includes('outline:var(--ui-focus-outline)')&&
  rules[0].includes('outline-offset:0'),'date and dropdown share 2px gapless focus: '+selector);
}
const sheetFocusSpace=ruleBody('.half-sheet>.sheet-body');
assert.ok(sheetFocusSpace.length===1&&sheetFocusSpace[0].includes('padding-inline:2px'),
 'all scrolling half sheets reserve 2px for the outside focus outline');
assert.ok(css.includes('.formfield.ui-field-error')&&css.includes('.formfield.ui-field-warning'),
 'red and yellow validation state borders remain separate from blue focus');

assert.ok(!listingHtml.includes('日用品未設定')||listingHtml.includes('登録商品と一致'),
 'household status is shown only for matched receipt products');
assert.ok(css.includes('.formfield input,.formfield select,.formfield textarea,')&&
 css.includes('.formfield.ui-field-error')&&css.includes('.formfield.ui-field-warning')&&
 !listingHtml.includes('class="scan-field">数量<input')&&
 listingHtml.includes('class="formfield ')&&listingHtml.includes('name="amount-0"'),
 'receipt numbers and amounts use the canonical form component and shared red/yellow validation');
assert.ok(css.includes('.panel h2:not(.sectiontitle)')&&
 !css.includes('.panel .ui-section-heading .sectiontitle{font-size:17px}'),
 'shared section heading text scales are not overridden by panel-specific h2 rules');
console.log('v61: printed-name preservation, explicit product↔item linking, and no-pinch UI OK');

ui.setScanDraft({source:'chatgpt',date:'2026-11-02',chainId:'c-a',total:200,
 items:[{name:'マスタとは異なる印字略称',quantity:1,amount:200,
  productId:'',issues:[]}]});
const catalog=ui.catalogue();
catalog.receiptNameMappings=[{productId:'p-milk-1',chainId:'c-a',
 normalizedReceiptName:'マスタとは異なる印字略称'}];
catalog.chains.find(x=>x.id==='c-a').aliases=['COSTCO WHOLESALE'];
assert.equal(ui.scanChainForStore('COSTCO WHOLESALE')?.id,'c-a',
 'print name resolves to the previously confirmed chain alias');
// OCR header matching uses registered names/aliases only, not speculative brands.
const sampleClothing={id:'c-synthetic-clothing',name:'架空衣料店',aliases:['SAMPLE APPAREL']};
catalog.chains.push(sampleClothing);
assert.equal(ui.scanChainForStore('架 空 衣 料 店\n2026/10/12\n商品A ¥1290')?.id,
 sampleClothing.id,'spacing noise in the printed brand can be ignored');
assert.equal(ui.scanChainForStore('架空衣料店 駅南店\nTEL 012-3456')?.id,
 sampleClothing.id,'brand and branch on one header line identify the registered chain');
assert.equal(ui.scanChainForStore('SAMPLE APPAREL\n領収証')?.id,
 sampleClothing.id,'an explicitly registered Latin alias can identify a store');
assert.equal(ui.scanStoreHeaderMatch('UNKNOWN APPAREL\n領収証').status,
 'no-registered-match','an unregistered logo is not guessed');
assert.equal(ui.scanStoreHeaderMatch('UNKNOWN APPAREL\n領収証').headerLatinCandidates,1);
assert.equal(ui.scanStoreHeaderMatch('').status,'no-header');
assert.equal(ui.scanChainForStore('SAMPLE\nAPPAREL\n領収証')?.id,
 sampleClothing.id,'adjacent split logo lines match the exact registered alias');
assert.equal(ui.scanChainForStore('架 空 衣 料 店 SAMPLE')?.id,
 sampleClothing.id,'registered Japanese brand beside a Latin co-logo is matched');
assert.equal(ui.scanChainForStore('SAMPLE 架空衣料店')?.id,
 sampleClothing.id,'Latin-first co-logo retains the registered Japanese name');
assert.equal(ui.scanChainForStore('スーパー青空 商品A'),null,
 'unrelated merchandise after a chain name is not accepted as co-logo');
assert.equal(ui.scanChainForStore('架空衣料店風の商品 ¥500'),null,
 'a merchandise description containing a brand-like substring is not evidence');
assert.equal(ui.scanChainForStore('スーパー青空 商品A ¥123'),null,
 'a brand followed by arbitrary product words is not a store header');
assert.equal(ui.scanChainForStore('架空衣料店\nコノミヤ'),null,
 'two matched store headers are ambiguous; never auto-select one');
assert.equal(ui.scanStoreHeaderMatch('架空衣料店\nコノミヤ').status,'ambiguous');
// AI-assisted retailer correction uses the same registered-chain matching.
// A photo-verified chain may fix an OCR header that missed the store.
const storePhoto=imports.parseChatGptOcrAssistJson(JSON.stringify({
 version:'kurashi-receipt-assist-1',storeName:'コノミヤ 枚方店',items:[{
  rowId:'photo-store',ocrName:'日用品A',
  productSuggestion:{existingName:null,newName:null}
 }]
}));
assert.equal(storePhoto.storeName,'コノミヤ 枚方店');
const localDraft={source:'ocr',recordType:'receipt',chainId:null,items:[
 {name:'日用品A',ocrRawName:'日用品A',ocrRowId:'photo-store',quantity:1,amount:100,productId:''}
]};
const storeApplied=ui.applyChatGptOcrAssistance(localDraft,storePhoto);
assert.equal(storeApplied.chainId,null,'AI photo store is ignored: retailer confirmation belongs to OCR or the user');
const notListed=ui.applyChatGptOcrAssistance(localDraft,{...storePhoto,storeName:'登録のないお店XY'});
assert.equal(notListed.chainId,null,'AI cannot automatically register unknown retailers');
const lockedStore=ui.applyChatGptOcrAssistance({...localDraft,chainId:'c-a',storeManuallySelected:true},storePhoto);
assert.equal(lockedStore.chainId,'c-a','Manually confirmed retailer is preserved');

const sampleKohnan={id:'c-photo-kohnan',name:'コーナン',aliases:[]};
const sampleKonomiya=catalog.chains.find(c=>c.name==='コノミヤ');
assert.ok(sampleKonomiya,'sample catalogue has registered Konomiya chain');
catalog.chains.push(sampleKohnan);
assert.equal(ui.scanChainForStore('領収証\nコーナン商事株式会社\n枚方大橋店\n2026年10月31日')?.id,
 sampleKohnan.id,'a photographed Kohnan header matches the registered chain via company name');
assert.equal(ui.scanChainForStore('KOHNAN\n枚方大橋店')?.id,
 sampleKohnan.id,'Latin logo spelling maps only to a registered Kohnan chain');
assert.equal(ui.scanChainForStore('⚙コノミヤ 枚方店\n2026年10月12日')?.id,
 sampleKonomiya.id,'floral logo and branch suffix match registered Konomiya');
assert.equal(ui.scanChainForStore('KONOMIYA 枚方店')?.id,
 sampleKonomiya.id,'Latin Konomiya logo maps only to a registered Japanese chain');
catalog.chains.pop();
const secondMatch={id:'c-synthetic-duplicate',name:'架空衣料店'};
catalog.chains.push(secondMatch);
assert.equal(ui.scanChainForStore('架空衣料店'),null,
 'same alias on two registered chains is ambiguous');
catalog.chains.pop();catalog.chains.pop();
assert.equal(ui.scanAutolinkUnmatched(),1,
 'a chain-specific product alias automatically selects the previously linked master');
assert.equal(ui.getScanDraft().items[0].productId,'p-milk-1');
assert.equal(ui.scanMatchProduct('マスタとは異なる印字略称','c-b'),'p-milk-1',
 'same uniquely confirmed print name matches across chains');
const receiptReview=ui.receiptScanView();
assert.ok(!receiptReview.includes('name="confirmed"')&&
 !receiptReview.includes('name="difference"'),
 'receipt save requires no extra generic/total checkbox');
assert.ok(receiptReview.includes('scan-sum-text'),
 'printed total and line sum remain visible for comparison');
ui.setScanDraft({source:'chatgpt',date:'2026-11-02',chainId:'c-a',total:200,
 items:[{name:'一括未登録商品',quantity:1,amount:200,productId:'',issues:[]}]});
console.log('v62: nullable item group, chain+product alias rematch, no unnecessary total checkbox OK');

// Regression: unrelated/invalid OCR dates must not silently become today's date.
assert.equal(ui.scanDate('ユニクロ 商品 1,290円'),'', 'Missing purchase date requires user input');
assert.equal(ui.scanDate('2026/02/30'),'', 'Invalid OCR date requires user input');
assert.equal(ui.scanDate('2026/11/03'),'2026-11-03','Valid printed date is preserved');
ui.setScanDraft({source:'ocr',date:'',chainId:'c-a',total:11550,printedCount:5,
 items:[{name:'OCR商品',ocrRawName:'OCR商品',ocrRowId:'ocr-test',quantity:1,
 amount:1290,productId:'',issues:[]}]});
const countReview=ui.receiptScanView();
assert.ok(countReview.includes('scan-count-text')&&countReview.includes('scan-count-warning'),
 'Printed item count is shown independently from extracted rows');
assert.ok(countReview.includes('data-field-hint="date"'),
 'Unknown date warns the user before saving');
assert.ok(source.includes('scanDraft.items[index].pendingDeletion=true;')&&
 source.includes('delete scanDraft.items[index].pendingDeletion;')&&
 source.includes('const lines=activeItems.map(({item,i})=>{'),
 'Deleted receipt rows are greyed out, restorable, and omitted only when saved');
assert.ok(source.includes("saveScanDraft();render();return;"),
 'Adding a missing merchandise row persists the corrected draft');
console.log('v66: uncertain date, printed-count review, and draft row persistence OK');

 // v67: purchase dates from multiple receipts must never pick an arbitrary match.
assert.equal(ui.scanDate('2026/10/14\n2026/11/03'),'',
 'Different dates from overlapping receipts require manual confirmation');
assert.equal(ui.scanDate('2026/11/03\n2026年11月3日'),'2026-11-03',
 'Repeated identical purchase dates are safe to use');
assert.equal(ui.scanDate('2026/02/30\n2026/11/03'),'',
 'An invalid date alongside a valid date still needs review');
assert.equal(ui.scanDate('令和8年10月12日(月) 15:03'),'2026-10-12');
assert.equal(ui.scanDate('R08.10.12 15:03'),'2026-10-12');
assert.equal(ui.scanDate('令和元年5月1日'),'2019-05-01');
assert.equal(ui.scanDate('２０２６年１０月１２日'),'2026-10-12');
assert.equal(ui.scanDate('2031/11/03'),'2031-11-03');
assert.equal(ui.scanDate('2026年10月12日\n令和8年10月12日'),'2026-10-12');
assert.equal(ui.scanDate('令和8年10月12日\n2026/10/13'),'');
assert.equal(ui.scanDate('令和8年2月30日\n2026/03/01'),'');
assert.equal(ui.scanDate('R8.10.12abc'),'');


const layoutScript=readFileSync(new URL('../receipt-layout.js',import.meta.url),'utf8');
const amountsScript=readFileSync(new URL('../receipt-amounts.js',import.meta.url),'utf8');
const rolesScript=readFileSync(new URL('../receipt-line-rules.js',import.meta.url),'utf8');
const assemblerScript=readFileSync(new URL('../receipt-item-assembler.js',import.meta.url),'utf8');
const structureScript=readFileSync(new URL('../receipt-structure.js',import.meta.url),'utf8');
const {geometry,structure,amounts,validation,roles,assembler}=vm.runInNewContext(layoutScript+'\n'+rolesScript+'\n'+assemblerScript+'\n'+amountsScript+'\n'+validatorScript+'\n'+structureScript+
 ';({geometry:KurashiReceiptLayout,structure:KurashiReceiptStructure,amounts:KurashiReceiptAmounts,validation:KurashiReceiptValidation,roles:KurashiReceiptLineRules,assembler:KurashiReceiptItemAssembler})');
const observed=(value,x,y,w=200)=>({text:value,poly:[[x,y],[x+w,y],[x+w,y+16],[x,y+16]]});
const geomLines=geometry.groupLines([
 observed('メリノクルーネックカーディガン',105,100,250),
 observed('2000211787545 ¥2,990',110,129,260),
 observed('内税10% ¥272',115,164,190),
 observed('合計 ¥2,990',115,195,190)]);
let structured=structure.parse(geomLines.text);
assert.equal(structured.items[0].name,'2000211787545',
 'Before position matching, a barcode with a price is not a product name');
structured=geometry.attachAdjacentCodeNames(structured,geomLines);
assert.equal(structured.items.length,1,'Name/code combination does not invent another item');
assert.equal(structured.items[0].name,'メリノクルーネックカーディガン',
 'Only an adjacent unpriced product name can replace a code-only display name');
assert.equal(structured.items[0].productCode,'2000211787545');
assert.equal(structured.items[0].sourceLines.join(','),'1,2',
 'The original code and name source lines are both traceable');
assert.ok(structured.items[0].issues.includes('商品コードと商品名の対応を確認'));
const afterGeometry=validation.validateReceipt(structured);
assert.equal(afterGeometry.checks.itemIntegrity,'unknown',
 'P2 revalidation detects barcode/name linking review issue after geometry changes');
assert.ok(afterGeometry.blockers.some(x=>x.code==='商品コードと商品名の対応を確認'));
assert.ok(source.includes('reviewEvidence.quantitySignals.recognizedRows+=qtyRoleLines.size'),
 'quantity row evidence must be counted separately from item quantity');
assert.ok(source.includes('reviewEvidence.quantitySignals.linkedItemNumbers.push(itemOffset+itemIndex+1)'),
 'quantity row diagnosis retains only numeric OCR item order');

// Recognizer errors are never silently rewritten. Use an optional,
// confirmation-only product shortlist with conservative OCR-shape folding.
const beforeOcrCandidates=ui.catalogue().products;
ui.catalogue().products=[...beforeOcrCandidates,
 {id:'ocr-candidate-real',name:'金ちゃん鍋焼肉うどん',aliases:[]},
 {id:'ocr-candidate-similar',name:'金ちゃん鍋焼肉うどむ',aliases:[]},
 {id:'ocr-candidate-numeric',name:'金ちゃん鍋焼肉10袋',aliases:[]},
 {id:'ocr-candidate-num10',name:'記号テスト10袋',aliases:[]},
 {id:'ocr-candidate-shape',name:'チャルメラ バリカタ豚骨',aliases:[]}];
const doubleOcrError='金ちやん鍋焼肉うとん';
assert.equal(ui.scanMatchProduct(doubleOcrError,'c-a'),'',
 'OCR-shape similarity must never automatically bind to a product');
const wordCandidates=ui.registrationCandidates(doubleOcrError).map(p=>p.id);
assert.ok(wordCandidates.includes('ocr-candidate-real'),
 'small-kana confusion plus another glyph misread yields a selectable candidate');
assert.ok(ui.registrationCandidates('チャルメラ バリカ夕豚骨')
 .some(p=>p.id==='ocr-candidate-shape'),
 'visually confused kanji 夕 is normalized only for candidate lookup');
assert.equal(ui.scanMatchProduct('チャルメラ バリカ夕豚骨','c-a'),'',
 'lookalike kana/kanji never become exact auto-link evidence');
assert.ok(ui.registrationCandidates('記号テスト11袋')
 .some(p=>p.id==='ocr-candidate-num10'),
 'Name similarity treats digits like other characters; no package-size veto');
ui.setScanDraft({source:'ocr',chainId:'c-a',total:116,
 items:[{name:doubleOcrError,ocrRawName:doubleOcrError,
  quantity:1,amount:116,productId:'',issues:[]}]});
ui.setScanProductRow(0);
ui.setScanExistingQuery(doubleOcrError);
assert.equal(ui.receiptProductCandidates(doubleOcrError,'c-a')[0]?.id,'ocr-candidate-real');
assert.ok(ui.receiptScanView().includes('商品候補')&&ui.receiptScanView().includes('金ちゃん鍋焼肉うどん'));
assert.equal(ui.receiptProductCandidates('10袋','c-a').length,0);
assert.equal(ui.receiptProductCandidates('記号テスト11袋','c-a').some(p=>p.id==='ocr-candidate-num10'),true,'Numerals do not independently veto a name candidate');
const ocrCandidatePicker=ui.scanExistingProductView();
assert.ok(ocrCandidatePicker.includes('登録済みの商品候補'),
 'OCR typo candidates are offered in the existing product picker');
assert.ok(ocrCandidatePicker.includes('data-product-id="ocr-candidate-real"'),
 'confirmed selection is available without modifying the OCR printed name');
assert.equal(ui.getScanDraft().items[0].ocrRawName,doubleOcrError);
assert.equal(ui.getScanDraft().items[0].productId,'',
 'showing candidates cannot choose one before the user taps it');
ui.setScanExistingQuery('');
ui.catalogue().products=beforeOcrCandidates;
ui.setScanDraft(null);

assert.doesNotMatch(source,/\b(?:priceScope|scanNearVariant|packageCandidateText)\b/,'Retired comparison state and obsolete candidate helpers stay removed');
const declaredVersion=source.match(/^const APP_VERSION='([^']+)';/m);
const versionParts=declaredVersion?.[1]?.split('.').map(Number)||[];
assert.ok(versionParts.length===3&&versionParts.every(Number.isInteger)&&
 (versionParts[0]>0||versionParts[1]>88||
 (versionParts[1]===88&&versionParts[2]>=7)),
 'app version must not regress below the verified OCR-name candidate release');
assert.ok(source.includes('reviewEvidence.storeHeader={status:storeMatch.status'),
 'store matching diagnostic must distinguish OCR from registered name matching');
const engineEntry=readFileSync(new URL('../ocr-lab/engine-entry.js',import.meta.url),'utf8');
assert.ok(engineEntry.includes('parsed.validation=window.KurashiReceiptValidation.validateReceipt(parsed)'),
 'OCR engine must refresh validation after layout linking');
const distantLayout=geometry.groupLines([
 observed('別レシートのカーディガン',550,100,230),
 observed('2000211787545 ¥2,990',110,129,260),
 observed('合計 ¥2,990',115,195,190)]);
let distant=structure.parse(distantLayout.text);
distant=geometry.attachAdjacentCodeNames(distant,distantLayout);
assert.equal(distant.items[0].name,'2000211787545',
 'A name from a separate horizontal receipt must never be attached by text order');
assert.ok(distant.items[0].issues.includes('商品コードのみ（商品名を確認）'));
const competing=structure.parse('商品A ¥100\n合計 ¥100\n合計 ¥200\nお買上点数 1\nお買上点数 2');
assert.equal(competing.receiptTotal,null,
 'Conflicting totals are left unknown, rather than taking the last one');
assert.equal(competing.printedCount,null,
 'Conflicting printed counts are left unknown');
assert.ok(competing.warnings.some(w=>w.code==='conflicting_receipt_totals'));
const ordinary=structure.parse('商品A ¥100\n内税10% ¥9\n合計 ¥100\nお買上点数 1');
assert.equal(ordinary.receiptTotal,100);
assert.equal(ordinary.printedCount,1);
console.log('v67: geometric barcode-to-name linking and ambiguous multi-receipt totals/dates OK');

// The printed tax per rate is allocated proportionally to validated discounted rows.
// No item is independently rounded: the distribution sums to the invoice's exact tax.
// P1: extraction is computation-only; neither the item evidence nor tax
// breakdown is modified by the pure API. The legacy parse output remains.
const pureItems=[{rawName:'※ 合成食品A',netAmount:100},{rawName:'※ 合成食品B',netAmount:200}];
const pureBreakdown=[{rate:8,amount:24}];
const pureResult=amounts.calculateExternalTax(pureItems,{
 taxBasis:'excluded',taxBreakdown:pureBreakdown,taxTotal:24,
 subtotal:300,receiptTotal:324,rateBases:new Map([[8,300]]),
 rawText:'※マークは軽減税率対象です。'
});
assert.equal(pureResult.status,'allocated','P1 pure calculator can allocate 8%');
assert.deepEqual(Array.from(pureResult.allocations,x=>x.taxIncludedAmount),[108,216]);
assert.ok(pureItems.every(x=>!Object.hasOwn(x,'taxIncludedAmount')&&!Object.hasOwn(x,'allocatedTax')),
 'P1 pure tax calculation does not mutate observed merchandise rows');
assert.equal(pureBreakdown.length,1,'P1 pure calculator does not mutate printed tax evidence');
const pureRecoverInput={items:[{netAmount:100,sourceLines:[1]},{netAmount:200,sourceLines:[2]}],
 netSum:300,lines:['※ 合成食品A ¥100','※ 合成食品B ¥200','外税額','合計 ¥324'],
 receiptTotal:324,subtotal:null,taxTotal:null,taxBreakdown:[],
 rateBases:new Map(),adjustments:[],warnings:[]};
const recoveredCandidate=amounts.inferMissingExternalTax(pureRecoverInput);
assert.equal(recoveredCandidate.taxTotal,24);
assert.equal(recoveredCandidate.taxLine.rate,8);
assert.equal(recoveredCandidate.taxLine.evidence,'rate-candidate-from-printed-totals');
assert.equal(pureRecoverInput.taxBreakdown.length,0,
 'P1 tax recovery reports a candidate without mutating extracted evidence');

const externalFixture=structure.parse([
 '※ 野菜A ! ¥98','分類一括割引 10% -10',
 '※ きのこB ! ¥128','分類一括割引 10%','-13',
 '※ 食品C ! ¥216','2個 × @108','分類一括割引 10% -22',
 '小計 ¥397','外税額 8% ¥32','買上点数','4点','合計 ¥429'
].join('\n'));
assert.equal(externalFixture.items.length,3,'discounts and a split printed-count label are not merchandise');
assert.equal(structure.parse('品目A ¥100\n買上点数 ¥2\n合計 ¥100').items.length,1,
 'even an OCR-fragmented printed-count line with a price glyph is not merchandise');
assert.equal(externalFixture.printedCount,4,'printed count can follow its label on a separate line');
const countSpelling=structure.parse('※ 合成食品 ¥100\n購入点数：1点\n合計 ¥100');
assert.equal(countSpelling.printedCount,1);
assert.equal(countSpelling.items.length,1);
assert.equal(roles.classifyLine('購入点数：1点').role,'printed_count');
const separatedCount=structure.parse('※ 合成食品 ¥100\n購入点数\n1点\n合計 ¥100');
assert.equal(separatedCount.printedCount,1);
assert.equal(separatedCount.items.length,1);
const contradictoryCount=structure.parse('商品A ¥100\n買上点数 1\n購入点数：2点\n合計 ¥100');
assert.equal(contradictoryCount.printedCount,null);
assert.equal(structure.parse('商品A ¥100\n購入点数 ¥2\n合計 ¥100').items.length,1);
assert.deepEqual(Array.from(externalFixture.items,x=>x.netAmount),[88,115,194],
 'item net amounts include each adjacent category discount');
assert.equal(externalFixture.taxBasis,'excluded');
assert.equal(externalFixture.subtotal,397);
assert.equal(externalFixture.taxTotal,32);
assert.equal(externalFixture.receiptTotal,429);
assert.equal(externalFixture.reconciliation.totalMatches,true);
assert.equal(externalFixture.taxAllocation.status,'allocated');
assert.equal(externalFixture.items.reduce((sum,x)=>sum+x.taxIncludedAmount,0),429,
 'largest-remainder distribution reconciles exactly with the invoice');
assert.deepEqual(Array.from(externalFixture.items,x=>x.taxIncludedAmount),[95,124,210],
 'each ex-tax discounted row receives deterministic and auditable tax');
assert.deepEqual(Array.from(externalFixture.items,x=>x.allocatedTax),[7,9,16]);
// Anonymous 17-row external-tax receipt: the fixture mirrors only the
// arithmetic and row/quantity pattern of the reported failure, not its names.
const grossFixture=[98,302,98,128,498,148,158,98,129,199,398,208,218,158,216,278,216];
const discountsFixture=[10,31,10,13,50,15,16,10,13,20,40,21,22,16,22,28,22];
const lineFixture=grossFixture.flatMap((gross,i)=>{
 const name='※ 架空商品'+String.fromCharCode(65+i)+' ! ¥'+gross;
 const quantity=(i===14||i===16)?['2個 × @108']:[];
 return [name,...quantity,'分類一括割引 10% -'+discountsFixture[i]];
});
const longExternal=structure.parse([...lineFixture,
 '小計 ¥3,189','(外税 8%対象額 ¥3,189)','外税額 8% ¥255',
 '買上点数 19点','合計 ¥3,444','※マークは軽減税率対象です。'].join('\n'));
assert.equal(longExternal.items.length,17,'external-tax discount rows are not separate products');
assert.equal(longExternal.printedCount,19,'two explicit quantity-two rows yield 19 purchased units');
assert.equal(longExternal.reconciliation.netSum,3189);
assert.equal(longExternal.taxTotal,255);
assert.equal(longExternal.receiptTotal,3444);
assert.equal(longExternal.taxAllocation.status,'allocated');
assert.equal(longExternal.items.reduce((sum,item)=>sum+item.taxIncludedAmount,0),3444,
 'allocated per-item inclusive amounts reconcile exactly to the printed final total');
assert.equal(longExternal.items.reduce((sum,item)=>sum+item.allocatedTax,0),255,
 'every allocated yen is accounted for once and only once');
assert.deepEqual(Array.from(longExternal.items,item=>item.netAmount),
 [88,271,88,115,448,133,142,88,116,179,358,187,196,142,194,250,194],
 'P0: freeze all 17 discounted net item amounts before extraction');
assert.deepEqual(Array.from(longExternal.items,item=>item.allocatedTax),
 [7,22,7,9,36,11,11,7,9,14,29,15,16,11,16,20,15],
 'P0: freeze invoice-tax distribution and deterministic rounding');
assert.deepEqual(Array.from(longExternal.items,item=>item.taxIncludedAmount),
 [95,293,95,124,484,144,153,95,125,193,387,202,212,153,210,270,209],
 'P0: freeze all item-level inclusive totals, not only overall total');

// Ex-tax amount absent from OCR: recover only with explicit single-rate base,
 // an independent printed subtotal/total, and exact reconciliation.
const recoveredTax=structure.parse([
 '※ 食品A ¥100','※ 食品B ¥200','小計 ¥300',
 '(外税 8%対象額 ¥300)','合計 ¥324'
].join('\n'));
assert.equal(recoveredTax.taxAllocation.status,'allocated');
assert.equal(recoveredTax.taxTotal,24);
assert.deepEqual(Array.from(recoveredTax.items,x=>x.taxIncludedAmount),[108,216]);
assert.ok(recoveredTax.warnings.some(w=>w.code==='tax_derived_from_printed_totals'));
const unsafeTax=structure.parse([
 '※ 食品A ¥100','※ 食品B ¥200','小計 ¥300',
 '(外税 8%対象額 ¥300)','合計 ¥350'
].join('\n'));
assert.equal(unsafeTax.taxAllocation.status,'unresolved',
 'inconsistent invoice tax cannot be constructed from a difference');

// OCR footer without numeric subtotal/tax observations: independent item sum
// and the printed total can identify tax only when a unique tax rate survives.
const missingFooterAmounts=structure.parse([
 '※ 食品A ¥100','分類一括割引 10% -10',
 '※ 食品B ¥200','分類一括割引 10% -20',
 '小計','外税額 8%','合計 ¥292'
].join('\n'));
assert.equal(missingFooterAmounts.subtotal,null);
assert.equal(missingFooterAmounts.taxAllocation.status,'allocated');
assert.equal(missingFooterAmounts.taxTotal,22);
assert.deepEqual(Array.from(missingFooterAmounts.items,x=>x.taxIncludedAmount),[97,195]);
assert.ok(missingFooterAmounts.warnings.some(w=>w.code==='tax_derived_from_printed_totals'));
const missingRate=structure.parse([
 '食品A ¥100','食品B ¥200','小計','外税額','合計 ¥324'
].join('\n'));
assert.equal(missingRate.taxAllocation.status,'allocated','unique 8 percent candidate with external evidence');
assert.equal(missingRate.taxBreakdown[0].evidence,'rate-candidate-from-printed-totals');
const wrongRate=structure.parse([
 '食品A ¥100','食品B ¥200','小計','外税額 8%','合計 ¥355'
].join('\n'));
assert.equal(wrongRate.taxAllocation.status,'unresolved','no forced tax when total difference violates rate');
const withUnassignedDiscount=structure.parse([
 '食品A ¥100','値引 -10','食品B ¥200','小計','外税額 8%','合計 ¥324'
].join('\n'));
assert.equal(withUnassignedDiscount.taxAllocation.status,'unresolved','discount or net inconsistencies must not be hidden');

// Actual reported failure shape: 17 priced merchandise lines, discounts,
// 3,189 ex-tax item sum, 3,444 printed total, but footer numeric tax and
// tax-rate digits not recognized. No store-specific parsing or hardcoded sums.
const missingRateDigits=structure.parse([
 ...lineFixture,'小計','外税額','買上点数','19点','合計 ¥3,444'
].join('\n'));
assert.equal(missingRateDigits.items.length,17);
assert.equal(missingRateDigits.reconciliation.netSum,3189);
assert.equal(missingRateDigits.receiptTotal,3444);
assert.equal(missingRateDigits.taxAllocation.status,'allocated',
 'single plausible 8% rate can be calculated from matching net and printed total');
assert.equal(missingRateDigits.taxTotal,255);
assert.equal(missingRateDigits.taxBreakdown[0].rate,8);
assert.equal(missingRateDigits.taxBreakdown[0].evidence,'rate-candidate-from-printed-totals');
assert.equal(missingRateDigits.items.reduce((sum,x)=>sum+x.taxIncludedAmount,0),3444);
assert.ok(missingRateDigits.warnings.some(w=>w.code==='tax_rate_calculated_not_printed'));
const footerNoisy=structure.parse([
 '店頭限定サービス','お会計券','架空商品A ¥100',
 '架空商品B ¥200','小計','外税額','合計 ¥324','ご利用ありがとうございました'
].join('\n'));
assert.equal(footerNoisy.taxAllocation.status,'allocated',
 'unpriced header/footer text cannot block otherwise reconciled item amounts');
const inBlockUnknown=structure.parse([
 '架空商品A ¥100','内容不明の商品','架空商品B ¥200','小計','外税額','合計 ¥324'
].join('\n'));
assert.equal(inBlockUnknown.taxAllocation.status,'unresolved',
 'unpriced text within the merchandise region is still a blocker');
const noExternalEvidence=structure.parse([
 '商品A ¥100','商品B ¥200','合計 ¥324'
].join('\n'));
assert.equal(noExternalEvidence.taxAllocation.status,'not-applicable',
 'net/total difference is not enough without any external-tax evidence');
const ambiguousRate=structure.parse([
 '商品A ¥50','小計','外税額','合計 ¥54'
].join('\n'));
assert.equal(ambiguousRate.taxAllocation.status,'unresolved',
 'both possible rates within rounding tolerance must remain unresolved');
const explicitMixedRates=structure.parse([
 '商品A ¥100','商品B ¥200','小計','外税額 8%','外税額 10%','合計 ¥328'
].join('\n'));
assert.equal(explicitMixedRates.taxAllocation.status,'unresolved',
 'multiple tax rates cannot be inferred as one mixed rate from receipt difference');

// P2: one validator owns parser warnings, receipt arithmetic and live edits.
// A correct sum does not claim that all source lines or quantities were verified.
assert.equal(longExternal.validation.checks.subtotal,'match');
assert.equal(longExternal.validation.checks.total,'match');
assert.equal(longExternal.validation.checks.taxAllocation,'match');
assert.equal(longExternal.validation.checks.count,'match');
assert.equal(longExternal.validation.checks.printedQuantity,'unknown',
 'default quantities still require original-photo review');
assert.equal(longExternal.validation.reconciliation.netSum,longExternal.reconciliation.netSum);
assert.equal(longExternal.validation.reconciliation.printedCountMatches,null);
assert.deepEqual(JSON.parse(JSON.stringify(longExternal.reconciliation)),{
 itemCount:17,quantity:19,quantityVerified:false,candidateCountMatches:true,
 printedCountMatches:null,netSum:3189,expectedTotal:3444,totalMatches:true,
 subtotalMatches:true,individualItemsVerified:false
},'P2 legacy reconciliation shape and values must remain byte-compatible');
assert.equal(longExternal.validation.individuallyConfirmed,false);
const truncatedSubtotal=structure.parse('商品A ¥100\n小計 ¥120\n外税額 8% ¥8\n合計 ¥128');
assert.equal(truncatedSubtotal.validation.checks.subtotal,'mismatch',
 'validator catches subtotal mismatch independently from final total');
assert.ok(truncatedSubtotal.validation.blockers.some(x=>x.code==='subtotal_mismatch'));
assert.ok(truncatedSubtotal.validation.notices.some(x=>x.code==='subtotal_mismatch'));
const quantityMismatch=structure.parse('商品A ¥100\n買上点数 2点\n合計 ¥100');
assert.equal(quantityMismatch.validation.checks.count,'mismatch');
assert.ok(quantityMismatch.validation.notices.some(x=>x.code==='candidate_count_mismatch'));
const draftValid=validation.evaluateDraft({printedCount:3,total:324,items:[
 {quantity:'1',amount:'108',taxExcludedAmount:100,allocatedTax:8},
 {quantity:'2',amount:'216',taxExcludedAmount:200,allocatedTax:16}
]});
assert.equal(draftValid.quantitySum,3);
assert.equal(draftValid.amountSum,324);
assert.equal(draftValid.checks.count,'match');
assert.equal(draftValid.checks.total,'match');
assert.equal(draftValid.blockers.length,0);
assert.equal(draftValid.individuallyConfirmed,false);
const draftEdited=validation.evaluateDraft({printedCount:3,total:324,items:[
 {quantity:'1',amount:'120',taxExcludedAmount:100,allocatedTax:8},
 {quantity:'3',amount:'216',taxExcludedAmount:200,allocatedTax:16}
]});
assert.equal(draftEdited.checks.count,'mismatch');
assert.equal(draftEdited.checks.total,'mismatch');
assert.equal(draftEdited.amountDelta,12);
assert.ok(draftEdited.blockers.some(x=>x.code==='edited_calculated_amount'));
const draftPartial=validation.evaluateDraft({printedCount:3,total:324,items:[
 {quantity:'',amount:'108'},{quantity:'2',amount:''}
]});
assert.equal(draftPartial.quantitySum,null);
assert.equal(draftPartial.amountSum,null);
assert.equal(draftPartial.checks.count,'unknown');
assert.equal(draftPartial.checks.total,'unknown');
assert.ok(draftPartial.blockers.some(x=>x.code==='unconfirmed_amount'));
assert.ok(!draftPartial.blockers.some(x=>x.code==='candidate_count_mismatch'));

const separatePriceLayout=geometry.groupLines([
 observed('※ 野菜A',100,300,124),observed('! ¥98',292,311,60),
 observed('分類一括割引 10% -10',100,340,245),
 observed('合計 ¥88',100,386,160)]);
const separated=structure.parse(separatePriceLayout.text);
assert.equal(separated.items.length,0,'unassociated standalone price is not invented into merchandise');
const stitched=geometry.joinSplitPriceColumns(separatePriceLayout);
assert.equal(stitched.lines.length,3,'a single close right-hand price fragment is geometrically rejoined');
assert.equal(structure.parse(stitched.text).items[0].name,'野菜A');
assert.equal(structure.parse(stitched.text).items[0].netAmount,88);
const unrelatedPrice=geometry.groupLines([
 observed('※ 野菜A',100,300,124),observed('! ¥98',740,311,60)]);
assert.equal(geometry.joinSplitPriceColumns(unrelatedPrice).lines.length,2,
 'distant neighbouring receipt price is not linked by mere line order');
const mixedRates=structure.parse([
 '※ 食品A ¥100','雑貨B ¥200','小計 ¥300',
 '外税 8%対象額 ¥100','外税 10%対象額 ¥200',
 '外税額 8% ¥8','外税額 10% ¥20','合計 ¥328',
 '※マークは軽減税率対象です。'
].join('\n'));
assert.equal(mixedRates.taxAllocation.status,'allocated','distinct printed 8%/10% groups are supported');
assert.deepEqual(Array.from(mixedRates.items,x=>x.taxIncludedAmount),[108,220]);
const rateUnknown=structure.parse([
 '食品A ¥100','雑貨B ¥200','小計 ¥300',
 '外税額 8% ¥8','外税額 10% ¥20','合計 ¥328'
].join('\n'));
assert.equal(rateUnknown.taxAllocation.status,'unresolved','mixed groups without item tax evidence are not guessed');
assert.ok(rateUnknown.items.every(x=>x.taxIncludedAmount===null));
const amountMismatch=structure.parse([
 '※ 食品A ¥100','小計 ¥100','外税額 8% ¥8','合計 ¥200'
].join('\n'));
assert.equal(amountMismatch.taxAllocation.status,'unresolved','contradicting printed total disallows allocation');
assert.equal(amountMismatch.items[0].taxIncludedAmount,null);
ui.setScanDraft({source:'ocr',taxBasis:'excluded',taxAllocationStatus:'allocated',date:'2026-10-12',chainId:'c-a',
 total:429,printedCount:4,items:[{name:'野菜A',ocrRawName:'野菜A',
  quantity:1,amount:95,taxExcludedAmount:88,ocrDiscount:10,taxRate:8,allocatedTax:7,
  taxCalculation:'printed-total-proportional',productId:'',issues:[]}]});
const externalReview=ui.receiptScanView();
assert.ok(!externalReview.includes('税抜金額：')&&!externalReview.includes('税額：')&&
 ui.getScanDraft().items[0].taxExcludedAmount===88&&ui.getScanDraft().items[0].allocatedTax===7,
 'receipt review hides calculation details without removing tax evidence');

// Photo-confirmed rows persist outside the OCR-name dictionary.
const photoDraft={source:'ocr',date:'2026-10-12',chainId:'c-a',total:11550,items:[
 {name:'2000211787545',ocrRawName:'2000211787545',ocrRowId:'code-only',
  quantity:1,amount:2990,productId:'p-milk-1',issues:[]},
 {name:'エアリスムコットンクルーネックT',ocrRawName:'エアリスムコットンクルーネックT',
  ocrRowId:'ocr-typo',quantity:1,amount:1290,productId:'',
  nameCandidate:'エアリズムコットンクルーネックT',issues:[]}]};
ui.setScanDraft(photoDraft);
assert.ok(!ui.receiptScanView().includes('scanDetachOcr'));
assert.ok(!ui.receiptScanView().includes('scanUsePhotoCandidate'));
assert.ok(ui.receiptScanView().includes('商品候補')&&
 !ui.receiptScanView().includes('ui-static-field-label">商品名候補</span>')&&
 !ui.receiptScanView().includes('ui-static-field-label">推定商品名</span>'),
 'One product name proposal is shown without duplicate inference labels');
assert.ok(source.includes('product_name_candidate:suggestedName')&&!source.includes('inferred_name:inferredName'));
assert.ok(source.includes('item.nameCandidate||item.inferredName||item.savedUnknownSuggestion')&&
 source.includes("const suggestionKind=candidate?.newName||candidate?.existingName?"),
 'legacy OCR corrections are unified as undecided names and never bulk registered');
assert.ok(source.includes("savedUnknownSuggestion:!x.candidate_match_type?x.product_name_candidate||'':''"),
 'previously saved undecided product suggestions survive an edit');
assert.ok(source.includes('const matchedBeforeSave=')&&
 !source.includes('const aliasLines=lines.filter')&&
 !source.includes('保存後の商品照合を保留しました'),
 'exact product links and OCR names are saved in one journaled receipt operation');
assert.match(imports.makeChatGptOcrAssistPrompt(ocrRef),/構造問題/);
console.log('v70: obsolete OCR adoption/detachment buttons removed OK');
const codeOnly={source:'ocr',date:'2026-10-12',chainId:'c-a',items:[
 {name:'2000211787545',ocrRawName:'2000211787545',ocrRowId:'barcode-1',
  productId:'previous-auto-link',quantity:1,amount:2990,issues:[]}]};
assert.equal(ui.isUnconfirmedBarcodeLine(codeOnly.items[0]),true);
const fabricated=ui.applyChatGptOcrAssistance(codeOnly,{items:[
 {rowId:'barcode-1',ocrName:'2000211787545',nameCandidate:'メリノクルーネックカーディガン'}]});
assert.equal(fabricated.items[0].nameCandidate,'',
 'AI may not convert an isolated barcode into a named merchandise row');
assert.equal(fabricated.items[0].productId,'',
 'a stale automatic barcode product link is not authoritative');
assert.ok(source.includes('scanDraft.items.findIndex(item=>!item.pendingDeletion&&isUnconfirmedBarcodeLine(item))'),
 'unchecked active barcode rows are blocked but pending-deleted rows are omitted');
assert.equal(ui.isUnconfirmedBarcodeLine({ocrRawName:'2000211787545',savedOcrName:true}),false,
 'editing an existing historical receipt does not require rewriting its old OCR names');
console.log('v68: barcode-only OCR cannot be automatically accepted or learned OK');

const photoRebuild={
 version:'kurashi-receipt-rebuild-1',receiptDate:'2026-10-12',storeName:'ユニクロ',
 receiptTotal:11550,printedCount:5,items:[
 {name:'エアリズムコットンクルーネックT',quantity:1,amount:1290},
 {name:'メリノクルーネックカーディガン',quantity:1,amount:2990},
 {name:'メリノクルーネックカーディガン',quantity:1,amount:2990},
 {name:'メリノVネックカーディガン',quantity:1,amount:2990},
 {name:'エアリズムコットンクルーネックT',quantity:1,amount:1290}
]};
const photoRebuildFenced='\`\`\`json\n'+JSON.stringify(photoRebuild)+'\n\`\`\`\n\nOCR診断\n別レシート混入';
const reconstructed=imports.parseChatGptOcrResponse(photoRebuildFenced);
assert.equal(reconstructed.version,'kurashi-receipt-rebuild-1');
assert.equal(reconstructed.items.length,5,'5 real photo lines, not 9 guessed OCR lines');
assert.equal(reconstructed.items.filter(x=>x.name==='メリノクルーネックカーディガン').length,2,
 'the two printed crew neck garments remain separate lines');
assert.equal(reconstructed.items.filter(x=>x.name==='メリノVネックカーディガン').length,1,
 'the photo shows one, not three, V neck cardigans');
const nineOcrDraft={source:'ocr',date:'',chainId:null,chainName:'',total:11550,
 items:Array.from({length:9},(_,i)=>({
  name:i<4?'背景レシート':'2000211787545',ocrRawName:i<4?'背景レシート':'2000211787545',
  productId:'p-milk-1',ocrRowId:'ocr-'+i,quantity:1,amount:2990,issues:[]
 }))};
const replacement=ui.makeChatGptReceiptRebuildDraft(nineOcrDraft,reconstructed);
assert.equal(replacement.source,'chatgpt-rebuild');
assert.equal(replacement.items.length,5);
assert.equal(replacement.items[1].inferredName,'メリノクルーネックカーディガン');
assert.equal(replacement.items.reduce((acc,row)=>acc+Number(row.amount),0),11550);
assert.equal(replacement.ocrReplacedCount,9);
assert.equal(replacement.date,'2026-10-12');
assert.equal(replacement.chainName,'','full AI photo rebuild cannot infer or overwrite a retailer');
assert.equal(replacement.items.reduce((sum,x)=>sum+x.amount,0),11550);
assert.ok(replacement.items.every(x=>x.inputOrigin==='photo'&&x.productId===''&&
 !Object.prototype.hasOwnProperty.call(x,'ocrRawName')),
 'a photo-rebuild may not teach OCR aliases or reuse stale auto-product IDs');
assert.equal(nineOcrDraft.items.length,9,'rebuild preview does not mutate OCR before confirmation');
ui.setScanDraft(replacement);
const photoRebuildReview=ui.receiptScanView();
assert.ok(photoRebuildReview.includes('>読み取り状況</h2>')&&
 !photoRebuildReview.includes('内容を確認して保存してください。')&&
 photoRebuildReview.includes('読み取り結果の確認'),
 'photo replacement uses the shared reading-status heading without redundant instructions');
assert.doesNotMatch(photoRebuildReview,/name="photoReviewOk"/);
assert.equal((photoRebuildReview.match(/name="name-\d+"/g)||[]).length,0,
 'known image-derived line names are read-only');
assert.match(photoRebuildReview,/data-ocr-row="0"/);
assert.equal(imports.parseChatGptOcrResponse(suggestionJson).version,'kurashi-receipt-assist-1',
 'old OCR name-only corrections remain compatible');
assert.match(imports.makeChatGptOcrAssistPrompt(ocrRef),/2種類の解析形式/);
assert.match(imports.makeChatGptOcrAssistPrompt(ocrRef),/別レシートの混入/);
assert.throws(()=>imports.parseChatGptOcrResponse(JSON.stringify({
 ...photoRebuild,items:[{name:'2000211787545',quantity:1,amount:2990}]
})),/NAME_OR_STORE_UNSAFE/,
 'product code cannot be disguised as a photo-derived product name');
assert.throws(()=>imports.parseChatGptOcrResponse(JSON.stringify({
 ...photoRebuild,items:[{name:'正しい商品',quantity:1,amount:2990,rowId:'ocr-1'}]
})),/INVALID_REBUILD_ITEM/,
 'rebuild items must not bind to fabricated OCR IDs');
assert.throws(()=>imports.parseChatGptOcrResponse(JSON.stringify({
 ...photoRebuild,receiptDate:'2026-02-30'
})),/REBUILD_DATE_INVALID/,
 'invalid photo dates cannot be used for historical purchases');
const incompleteRebuild=imports.parseChatGptOcrResponse(JSON.stringify({
 ...photoRebuild,items:[{name:'写真では数量が不明',quantity:null,amount:null}]
}));
const incompleteDraft=ui.makeChatGptReceiptRebuildDraft(nineOcrDraft,incompleteRebuild);
assert.equal(incompleteDraft.items[0].quantity,1);
assert.equal(incompleteDraft.items[0].quantityUncertain,true);
assert.equal(incompleteDraft.items[0].amount,'');
assert.ok(!source.includes("!d.get('photoReviewOk')"),
 'saving no longer requires a formal photo-review checkbox');
console.log('v69: photo-only rebuild, strict schema, 5 actual items, and manual review checks OK');



const v70WithPrices=imports.parseChatGptOcrAssistJson(JSON.stringify({version:'kurashi-receipt-assist-1',items:[
 {rowId:'row-1',ocrName:'TORRIDEN SERUM',nameCandidate:null,quantity:1,amount:2638},
 {rowId:'row-2',ocrName:'リンド一ルピンク450G',nameCandidate:'リンドールピンク450G',quantity:2,amount:2380}
]}));
const missingPrices={...rowOcr,items:rowOcr.items.map(x=>({...x,amount:'',issues:['税込金額を原本で確認']}))};
const filled=ui.applyChatGptOcrAssistance(missingPrices,v70WithPrices);
assert.equal(filled.items[0].amount,2638);
assert.equal(filled.items[1].amount,2380);
assert.equal(filled.items[1].quantity,2);
assert.equal(filled.items[1].ocrRawName,'リンド一ルピンク450G');
assert.match(imports.makeChatGptOcrAssistPrompt(ocrRef),/税込明細合計/);
assert.throws(()=>imports.parseChatGptOcrAssistJson(JSON.stringify({version:'kurashi-receipt-assist-1',items:[
 {rowId:'row-1',ocrName:'TORRIDEN SERUM',nameCandidate:null,quantity:1,amount:-100}
]})),/INVALID_OCR_ASSIST_ITEM/);
console.log('v70: Photo amount fills missing OCR value; unchanged OCR spelling OK');


// P3a: independent pattern and assembly contracts; geometric links retain
// the underlying OCR observations even when a split price line is merged.
assert.equal(roles.classifyLine('123456 1@ 100 100 E').role,'sku');
assert.equal(roles.classifyLine('分類一括割引 10% -10').role,'discount');
assert.equal(roles.classifyLine('商品A ¥100').role,'priced_candidate');
const p3Original=assembler.makeItem('品目A',2,100,200,[1],['品目A']);
const p3Discounted=assembler.applyDiscount(p3Original,10,2,'値引 -10');
assert.equal(p3Original.netAmount,200,'P3 assembler must not mutate input evidence');
assert.equal(p3Discounted.netAmount,190);
assert.deepEqual(Array.from(p3Discounted.sourceLines),[1,2]);
assert.deepEqual(Array.from(stitched.lines[0].sourceLineIndices),[1,2],
 'split right-hand price retains original OCR line IDs');
assert.equal(stitched.lines[0].priceLinks[0].sourceLineIndex,2);
const p3Linked=geometry.attachSourceGeometry(structure.parse(stitched.text),stitched);
assert.deepEqual(Array.from(p3Linked.items[0].layoutEvidence.observationIndices),[0,1,2]);
assert.equal(p3Linked.items[0].layoutEvidence.priceLinks.length,1);
const p3Unresolved=structure.parse('商品A ¥100\n未確定の商品名\n商品B ¥200\n小計 ¥300\n合計 ¥300');
assert.ok(p3Unresolved.unresolvedRows.some(row=>row.line===2&&row.role==='name_candidate'),
 'unresolved merchandise-region names remain available as evidence');
assert.equal(longExternal.items.length,17,'P3 retains all 17 existing merchandise rows');
assert.deepEqual(Array.from(longExternal.items,x=>x.taxIncludedAmount),
 [95,293,95,124,484,144,153,95,125,193,387,202,212,153,210,270,209],
 'P3 must not change product-by-product allocated tax totals');
console.log('P3a: store-independent line patterns, item assembly and layout provenance OK');


// P3b: a trailing unpriced product candidate is not silently dropped when
// the parser enters the receipt footer. Warning-backed earlier rows survive.
const trailingUnknown=structure.parse('商品A ¥100\n名前を確認する商品\n小計 ¥100\n合計 ¥100');
assert.ok(trailingUnknown.unresolvedRows.some(x=>x.line===2&&x.role==='name_candidate'),
 'product candidates immediately before a printed subtotal remain traceable');
const orphanPrice=structure.parse('! ¥88\n商品A ¥100\n合計 ¥100');
assert.ok(orphanPrice.unresolvedRows.some(x=>x.line===1&&x.reasons.includes('unassigned_price')),
 'an unassigned price before merchandise is retained as an unresolved observation');
const quantityCorrection=structure.parse('商品A ¥200\n2個 × @100\n合計 ¥200');
assert.equal(quantityCorrection.items[0].quantity,2);
assert.equal(quantityCorrection.items[0].unitPrice,100);
// An OCR-split quantity annotation must never become a priced merchandise row.
const splitMulti=structure.parse('商品A\n2コ×単105\n¥210\n合計 ¥210\nお買上点数 2');
assert.equal(splitMulti.items.length,1);
assert.equal(splitMulti.items[0].name,'商品A');
assert.equal(splitMulti.items[0].quantity,2);
assert.equal(splitMulti.items[0].grossAmount,210);
assert.equal(splitMulti.items[0].sourceLines.join(','),'1,2,3');
assert.equal(splitMulti.lineRoles[1].role,'quantity');
const pricedBeforeQuantity=structure.parse('商品A ¥210\n2コ×単105\n合計 ¥210');
assert.equal(pricedBeforeQuantity.items.length,1);
assert.equal(pricedBeforeQuantity.items[0].quantity,2);
const pricedInlineQuantity=structure.parse('商品A ¥210\n2コ×単105 ¥210\n合計 ¥210\nお買上点数 2');
assert.equal(pricedInlineQuantity.items.length,1);
assert.equal(pricedInlineQuantity.items[0].quantity,2,
 'adjacent priced item accepts a full quantity/unit/total annotation');
assert.equal(pricedInlineQuantity.items[0].unitPrice,105);
assert.deepEqual(Array.from(pricedInlineQuantity.items[0].sourceLines),[1,2]);
assert.equal(pricedInlineQuantity.validation.checks.count,'match');
// An OCR-deformed quantity glyph may still support a candidate via
// independent quantity × unit-price = line-total evidence. Keep that value
// visible in the editor, but require explicit confirmation.
const ambiguousPotato=structure.parse('ばれいしょ\n210×単105 ¥210\nレジ袋大 ¥5\n合計 ¥215\nお買上点数 3');
assert.equal(ambiguousPotato.items.length,2);
assert.equal(ambiguousPotato.items[0].quantity,2);
assert.equal(ambiguousPotato.items[0].quantitySource,'inferred_candidate');
assert.equal(ambiguousPotato.items[0].grossAmount,210);
assert.equal(ambiguousPotato.items[1].quantity,1,
 'the bag remains a separate purchased item');
assert.equal(ambiguousPotato.validation.checks.count,'match');
assert.equal(ambiguousPotato.validation.checks.printedQuantity,'unknown',
 'matching the printed count cannot certify the OCR-deformed quantity');
const potatoDraft=review.fromOcrItem(ambiguousPotato.items[0],{rowId:'potato-ocr',taxBasis:'included'});
const bagDraft=review.fromOcrItem(ambiguousPotato.items[1],{rowId:'bag-ocr',taxBasis:'included'});
assert.equal(potatoDraft.quantity,2,
 'the UI must not overwrite a supported candidate quantity with 1');
assert.equal(potatoDraft.quantityUncertain,true,
 'the OCR-deformed quantity still requires review');
assert.equal(potatoDraft.quantityOrigin,'ocr-candidate');
const potatoReview=review.evaluateDraft({source:'ocr',printedCount:3,total:215,
 items:[potatoDraft,bagDraft]});
assert.equal(potatoReview.checks.count,'match');
assert.equal(potatoReview.quantityVerified,false,
 'numeric agreement is not user confirmation');

const invalidInlineQuantity=structure.parse('商品A ¥210\n2コ×単105 ¥211\n合計 ¥210');
assert.equal(invalidInlineQuantity.items[0].quantity,1,
 'mismatched multiplication does not replace the original quantity');
assert.ok(invalidInlineQuantity.warnings.some(x=>x.code==='orphan_quantity_price'));
const detachedInlineQuantity=structure.parse('商品A ¥210\n商品B ¥50\n2コ×単105 ¥210\n合計 ¥260');
assert.equal(detachedInlineQuantity.items[0].quantity,1);
assert.equal(detachedInlineQuantity.items[1].quantity,1,
 'a quantity annotation cannot leap over an intervening item');
const ambiguousSplit=structure.parse('商品A\n2コ×単105\n¥211\n合計 ¥211');
assert.equal(ambiguousSplit.items.length,0,'price mismatch cannot invent a product');
assert.ok(ambiguousSplit.warnings.some(x=>x.code==='ambiguous_quantity_row'));
assert.ok(ambiguousSplit.unresolvedRows.some(x=>x.line===2));
const unfinishedQuantity=structure.parse('商品A\n2コ×単105');
assert.equal(unfinishedQuantity.items.length,0);
assert.ok(unfinishedQuantity.warnings.some(x=>x.code==='ambiguous_quantity_row'),
 'a trailing quantity annotation without the amount must not disappear');
assert.ok(unfinishedQuantity.unresolvedRows.some(x=>x.line===2));
const contentQuantity=structure.parse('商品A 2個入 ¥210\n合計 ¥210');
assert.equal(contentQuantity.items[0].quantity,1);
assert.deepEqual(Array.from(quantityCorrection.items[0].sourceLines),[1,2]);
const splitDiscountP3=structure.parse('商品A ¥100\n分類一括割引 10%\n-10\n合計 ¥90');
assert.equal(splitDiscountP3.items[0].netAmount,90,
 'a next-line discount still attaches to the preceding paid item');
console.log('P3b: quantity, discount and price readers isolated; unknown-row evidence preserved OK');


// P4 unified review contract: OCR printed data, photo candidate and calculated
// amount provenance coexist but must never imply confirmation.
const p4OcrItem=review.fromOcrItem({name:'品目A',quantity:2,quantitySource:'printed',
 netAmount:200,discount:20,taxIncludedAmount:216,allocatedTax:16,
 taxCalculation:'printed-total-proportional',issues:[],sourceLines:[1,2]},
 {rowId:'ocr-p4',taxBasis:'excluded'});
assert.equal(p4OcrItem.ocrRawName,'品目A');
assert.equal(p4OcrItem.amountOrigin,'allocated');
assert.equal(p4OcrItem.quantity,2);
const p4Draft={source:'ocr',date:'2026-11-05',chainId:'sample',total:216,
 printedCount:2,reviewEvidence:{itemSources:[{rowId:'ocr-p4',imageIndex:0,
  sourceLines:[1,2],observationIndices:[0,1,2],priceLinks:[]}],
  unresolvedRows:[{imageIndex:0,line:3,role:'name_candidate',reasons:[]}]},
 items:[p4OcrItem]};
const p4Review=review.buildReviewModel(p4Draft);
assert.equal(p4Review.version,'kurashi-review-1');
assert.equal(p4Review.items[0].originalOcrName,'品目A');
assert.ok(source.includes('const reviewModel=window.KurashiReceiptReview.buildReviewModel(scanDraft)'),
 'P4 confirm page consumes the unified review projection');
assert.equal(p4Review.items[0].amount.origin,'allocated');
assert.equal(p4Review.items[0].photoConfirmed,false);
assert.equal(p4Review.validation.checks.total,'match');
assert.equal(p4Review.unresolvedRows[0].line,3);
const p4Edit=review.evaluateDraft(p4Draft,[{quantity:'2',amount:'217',
 taxExcludedAmount:200,allocatedTax:16}]);
assert.equal(p4Edit.checks.total,'mismatch',
 'P4 uses P2 validation after form changes, including a one-yen mismatch');
const p4Assist=review.applyAssistance(p4Draft,{
 items:[{rowId:'ocr-p4',ocrName:'品目A',
  nameCandidate:'写真の商品A',quantity:3,amount:324}]},{
 findProduct:()=>'',isUnconfirmedBarcodeLine:()=>false});
assert.equal(p4Assist.items[0].ocrRawName,'品目A');
assert.equal(p4Assist.items[0].ocrRowId,'ocr-p4');
assert.equal(p4Assist.items[0].amountOrigin,'chatgpt-photo-candidate');
assert.equal(p4Assist.items[0].quantityOrigin,'chatgpt-photo-candidate');
assert.equal(p4Draft.items[0].amount,216,'ChatGPT merges never mutate the original draft');
assert.equal(review.buildReviewModel(p4Assist).validation.checks.total,'mismatch');
assert.equal(review.buildReviewModel(p4Assist).unresolvedRows.length,1);
assert.throws(()=>review.applyAssistance(p4Draft,{
 items:[{rowId:'ocr-p4',ocrName:'改変したOCR原文',nameCandidate:'候補'}]},{
 findProduct:()=>'',isUnconfirmedBarcodeLine:()=>false}),/読み取り行IDまたは原表記/);
const retrySource=review.fromOcrItem({
 name:'I',grossAmount:148,netAmount:133,taxIncludedAmount:144,
 quantity:1,quantitySource:'default',issues:[],ocrRetryName:'Iリキ'
},{rowId:'dropped-failed-retry',taxBasis:'excluded'});
assert.equal(retrySource.ocrRawName,'I');
assert.ok(!retrySource.nameCandidate,
 'a failed local second OCR pass must not pollute suggestions');
assert.equal(retrySource.amount,144);
const p4Rebuild=review.fromChatGptRebuild(p4Draft,{
 version:'kurashi-receipt-rebuild-1',receiptDate:'2026-11-05',
 storeName:'不明な店舗',receiptTotal:80,printedCount:1,
 items:[{name:'写真上の品目',quantity:1,amount:80}]
 },()=>null);
const p4RebuildModel=review.buildReviewModel(p4Rebuild);
assert.equal(p4RebuildModel.items[0].originalOcrName,null);
assert.equal(p4RebuildModel.items[0].rowId,null);
assert.equal(p4RebuildModel.items[0].amount.origin,'chatgpt-photo-candidate');
assert.equal(p4Rebuild.items[0].issues.length,0,
 'photo reconstruction alone must not show an unspecified item warning');
assert.equal(p4RebuildModel.unresolvedRows.length,0);
assert.equal(p4RebuildModel.individuallyConfirmed,false);
assert.ok(!JSON.stringify(p4Rebuild).includes('ocr-p4'),
 'full photo rebuild cannot recycle OCR source identifiers');
console.log('P4 common review adapter, provenance, row identity and P2 validation OK');

// v0.73: Receipt OCR review information hierarchy; preserve validation/confirmation.
assert.ok(versionParts.length===3&&Number.isInteger(versionParts[2]), 'UI review revision version is current');
assert.ok(source.includes("UI.sectionHeading({title:'読み取り状況'})"), 'OCR and ChatGPT appear under one section');
assert.ok(source.includes("UI.sectionHeading({title:direct?'記録情報':isShelf?'値札情報':'購入情報'})"), 'Receipt OCR review groups store and purchase date');
assert.ok(source.includes("UI.sectionHeading({title:direct?'明細':isShelf?'価格情報':'購入明細',subtitle:remainingCount+'件'+"), 'Receipt OCR review identifies item list and unmatched count');
assert.ok(source.includes("UI.sectionHeading({title:isShelf?'価格の確認':'合計の確認'})"), 'Receipt OCR review makes reconciliation distinct');
assert.ok(!source.includes('photoReviewOk'), 'Photo reconstruction no longer requires a formal checkbox');
assert.ok(source.includes('scan-total-warning')&&source.includes('scan-count-warning'),
 'Only detected discrepancies receive comparison notes');


/* v0.76.1: test the actual state logic, not only string presence. */
assert.equal(ui.scanValidPurchaseDate('2026-11-07'),true);
assert.equal(ui.scanValidPurchaseDate('2026-02-30'),false,
 'calendar-invalid dates cannot be stored even after leaving a field');
assert.equal(ui.scanValidPurchaseDate(''),false);
assert.equal(ui.scanStoreNameIssue('ライフ'),'登録済み店舗を選択',
 'a new retailer must not duplicate an existing canonical retailer');
assert.equal(ui.scanStoreNameIssue('新しい店舗77'),'');
assert.equal(ui.scanStoreNameIssue(''),'店舗名を入力');
assert.equal(ui.scanStoreNameIssue('=unsafe'),'店舗名を確認');
ui.setScanDraft({source:'ocr',date:'2026-11-07',chainId:'c-life',total:298,
 items:[{name:'おいしい牛乳',ocrRawName:'おいしい牛乳',
  quantity:1,amount:298,productId:'p-milk-1',issues:[]}]});
ui.setScanProductRow(0);
const unifiedPicker=ui.scanExistingProductView();
assert.ok(unifiedPicker.includes('data-act="scanUnlinkProduct"'),
 'a wrongly matched registered product can be returned to an unlinked receipt line');
assert.ok(unifiedPicker.includes('id="scanProductForm"')&&
 unifiedPicker.includes('id="scan-product-name"')&&
 unifiedPicker.includes('新規登録する')&&
 !unifiedPicker.includes('data-act="scanExistingToNew"'),
 'one product editor supports both choosing an existing product and creating a new one');
assert.ok(!unifiedPicker.includes('name="group"')&&unifiedPicker.includes('product-registration-sheet')&&unifiedPicker.indexOf('id="scan-product-name"')<unifiedPicker.indexOf('id="scan-existing-results"'),'Household setup is separate from candidates');
const originalCatalogue=ui.catalogue().products.slice();
ui.catalogue().products.push({id:'receipt-search-test',name:'専用実験商品',
 packageQuantity:null,packageUnit:null,householdItemId:'demo-1',householdItemOrder:9,aliases:[]});
ui.setScanExistingQuery('牛乳');
assert.ok(!ui.scanExistingProductResults().includes('専用実験商品'),
 'a product is not found just because its linked household item matches the query');
ui.setScanExistingQuery('専用実験商品');
assert.ok(ui.scanExistingProductResults().includes('専用実験商品'),
 'searching the actual registered product name finds that product');
ui.catalogue().products.splice(0,ui.catalogue().products.length,...originalCatalogue);
ui.setScanExistingQuery('');
ui.setScanDraft({source:'chatgpt-rebuild',date:'2026-11-07',chainId:'c-life',total:298,
 items:[{name:'おいしい牛乳',inputOrigin:'photo',quantity:1,amount:298,
  productId:'',manuallyLinked:false,issues:[]}]});
assert.equal(ui.scanAutolinkUnmatched(),1,
 'the ChatGPT rebuilt read name can auto-link against the existing master');
ui.getScanDraft().items[0].productId='';
ui.getScanDraft().items[0].manuallyLinked=true;
assert.equal(ui.scanAutolinkUnmatched(),0,
 'manual product unlink remains in effect during automatic rematch');
assert.equal(ui.getScanDraft().items[0].productId,'');
assert.ok(!css.includes('.scan-product-status{')&&!css.includes('.scan-branch-details{'),
 'retired accordion and branch controls have no stale styling rules');
assert.ok(css.includes('.scan-picker-actions{'),'single product picker has explicit layout styles');
console.log('v0.76.1: single picker, unlink override, ChatGPT relink and field validators OK');

// v0.75 receipt UI regression contracts.
assert.ok(!source.includes('未照合商品をまとめて登録'),'Batch button is removed');
assert.ok(!source.includes('<p class="scan-name-warning">明細を確認</p>')&&source.includes('商品コードだけの明細を確認'),'Only specific barcode warning is displayed');
assert.ok(source.includes('レシート記載額')&&!source.includes(' ／ 差額：'),'Only meaningful total comparison fields');
assert.ok(!source.includes('支店名を追加（任意）')&&
 source.includes("function storePickerView()")&&
 source.includes("variant:'store-picker-modal'")&&
 source.includes("registrationNameField({id:'store-picker-search'")&&
 source.includes("UI.choiceRow({")&&
 !source.includes("UI.actions({label:'店舗一覧'")&&
 source.includes("storePickerNewForm"),
 'Receipt store choice reuses shared half-sheet/search/choice/form components');
assert.ok(source.includes('scanModalPhotoLinks()'),'Product sheets can open receipt photo viewer');
assert.ok(css.includes('.formfield.ui-picker-inline{')&&css.includes('.scan-compare-data{'),
 'Shared compact picker and total comparison styles exist');

assert.ok(!source.includes('scanDuplicates(')&&!source.includes('duplicateOk')&&
 !source.includes('scan-duplicate-warning'),
 'Content-based duplicate blocking is removed; durable operation-ID replay remains separate');
assert.ok(source.includes("scanAutolinkUnmatched();\n  saveScanDraft();"),
 'ChatGPT photo rebuild relinks products from the newly read name');
assert.ok(source.includes('item.amountReviewed=true')&&
 source.includes('!item.amountReviewed'),
 'A manually corrected amount clears its OCR-derived yellow state');
assert.ok(source.includes('レシートの合計額を特定できませんでした')&&
 source.includes('レシートの合計と一致しません'),
 'Unknown totals and mismatches give a specific yellow explanation');
assert.ok(css.includes('.ui-date-control{')&&
 css.includes('width:100%;max-width:100%;min-width:0')&&
 css.includes('position:absolute;inset:0;display:block;z-index:1')&&
 css.includes('opacity:0;cursor:pointer')&&
 !css.includes('width:min(100%,236px)'),
 'Shared native iOS date picker fills the field while its internal width remains out of flow');
assert.ok(!css.includes('::-webkit-datetime-edit'),
 'No attempt is made to resize the system date field internals');
assert.ok(source.includes('data-act="scanOpenPhoto"')&&
 source.includes("action:'scanRemoveItem'"),
 'Photo and deletion actions coexist on each receipt item using the shared action button');
const previewCacheWorkflow=readFileSync(new URL('../.github/workflows/pages-previews.yml',import.meta.url),'utf8');
assert.ok(previewCacheWorkflow.includes('household-preview-$slug-$revision')&&
 previewCacheWorkflow.includes('git rev-parse --short=12'),
 'Preview service-worker cache key must change with branch revision');
ui.setScanDraft({source:'ocr',date:'2026-11-07',chainId:'c-a',total:100,
 items:[{name:'読取注意の商品',ocrRawName:'読取注意の商品',quantity:1,amount:100,
 productId:'',issues:['商品コードと商品名の対応を確認']}]});
assert.ok(ui.receiptScanView().includes('class="scan-name-warning">読み取り名を確認'),
 'Concrete OCR name uncertainty has a targeted warning, not a generic blanket alert');
const compactDateView=ui.receiptScanView();
assert.ok(compactDateView.includes('class="ui-date-control"')&&
 compactDateView.includes('name="date" type="date"')&&
 compactDateView.includes('aria-label="購入日"')&&
 compactDateView.includes('2026/11/07'),
 'Receipt confirmation displays a full-width shared date field with the native iOS picker');
ui.setScanDraft(ui.createManualRecord('receipt'));
assert.ok(ui.receiptScanView().includes('class="ui-date-control"')&&
 ui.receiptScanView().includes('id="scan-date"'),
 'Manual receipt entry shares the native date UI with OCR confirmation');

// KS-008: 120g versus 50g versus unknown quantity under one household item.
ui.setItems([...ui.getItems(),{id:'demo-wakame',
 name:'わかめ',inStock:true,hidden:false,order:999,version:1}]);
ui.catalogue().products.push(
 {id:'test-wakame120',name:'三陸カットわかめ120g',packageQuantity:120,packageUnit:'g',
  householdItemId:'demo-wakame',householdItemOrder:1,aliases:[]},
 {id:'test-wakame50',name:'カットわかめ50g',packageQuantity:50,packageUnit:'g',
  householdItemId:'demo-wakame',householdItemOrder:2,aliases:[]},
 {id:'test-wakame-unknown',name:'わかめ容量不明',packageQuantity:null,packageUnit:null,
  householdItemId:'demo-wakame',householdItemOrder:3,aliases:[]}
);
const wakameDate=ui.demoRecords[0].record_date;
for(const [productId,amount] of [
 ['test-wakame120',360],['test-wakame50',180],['test-wakame-unknown',80]]){
 ui.seedPreviewRecord({type:'price_tag',chainId:'c-life',date:wakameDate,quantity:1,amount,productId});
}
const standardizedWakame=ui.standardizedMinima(ui.registeredProducts('demo-wakame'),'1y');
assert.equal(standardizedWakame.find(x=>x.label==='100g').price,300,
 '120g at 360 yen wins normalized 100g comparison over 50g at 180 yen');
assert.equal(standardizedWakame.find(x=>x.label==='100g').productId,'test-wakame120',
 'unknown-capacity 80-yen product cannot be the normalized-price winner');
ui.setSelected('demo-wakame');ui.setPage('compare');ui.setDock(false);
const wakameView=ui.priceCompareView();
assert.ok(wakameView.includes('<small class="comparison-capacity">内容量未設定</small>')&&!wakameView.includes('capacity-setting')&&
 wakameView.includes('aria-label="最安値"')&&!wakameView.includes('data-act="shopToggle"')&&
 wakameView.includes('80円')&&!wakameView.includes('100gあたり')&&
 wakameView.includes('data-pedit="test-wakame-unknown"')&&
 wakameView.includes('class="swipe-unlink"')&&
 !wakameView.includes('class="swipe-delete" data-premove="test-wakame-unknown"'),
 'unknown capacity remains in price comparison, without redundant button or a delete-style unlink icon');
assert.ok(!wakameView.includes('class="eyebrow"')&&!wakameView.includes('<h1>価格情報</h1>'),'Price header is the selected household item');
assert.ok(!picker.includes('<summary>内容量（任意）</summary>')&&picker.includes('内容量（任意）')&&!picker.includes('内容量を登録すると容量あたりの価格を比較できます。'),'Package fields remain visible without redundant help');
assert.ok(!picker.includes('>単位</label>')&&picker.includes('aria-label="単位"'),'Unit wheel has an accessible name without a visual heading');
assert.ok(css.includes('-webkit-line-clamp: 2')&&css.includes('.ui-wheel::before'),'Shared header wraps and wheel has fixed selection area');

assert.equal(ui.storeDisplayName('COSTCO WHOLESALE'),'COSTCO WHOLESALE');
assert.equal(ui.storeDisplayName('未知の店舗'),'未知の店舗');
assert.equal(ui.storeDisplayName('コーナン商事'),'コーナン商事');
assert.ok(!wakameView.includes('100gあたり 300円'),'Unit comparison only in separate summary, not repeated in purchase price rows');

const inventoryTest={id:'inventory-details-test',name:'キャベツ'};
assert.deepEqual(Array.from(ui.listPriceText(inventoryTest)),['商品未登録']);
const itemProduct={id:'inventory-details-product',name:'キャベツ',householdItemId:inventoryTest.id,householdItemOrder:1};
ui.catalogue().products.push(itemProduct);
assert.deepEqual(Array.from(ui.listPriceText(inventoryTest)),['価格記録なし']);
itemProduct.name='春キャベツ';
assert.deepEqual(Array.from(ui.listPriceText(inventoryTest)),['春キャベツ','価格記録なし']);
ui.catalogue().products.pop();

assert.ok(ui.detailHomeView().includes('値札読取')&&ui.detailHomeView().includes('準備中'),'Price tag reader is explicitly disabled');

// Owner identities are separate card attributes, not grouping or tabs.
{
 const saved=ui.getItems();
 ui.setItems([{id:'owner-a',name:'シャンプー',owner:'kazumasa',inStock:true,order:1},{id:'owner-b',name:'シャンプー',owner:'miyuu',inStock:false,order:2}]);
 const markup=ui.listView();
 assert.match(markup,/data-owner="kazumasa"/);assert.match(markup,/data-owner="miyuu"/);
 assert.match(markup,/シャンプー（かずまさ）/);assert.match(markup,/シャンプー（みゆう）/);
 assert.doesNotMatch(markup,/data-owner-tab/);ui.setItems(saved);
}

// Synthetic receipt regression: no household data.

const splitRate=structure.parse([
 '1234567890123 3倍','レジ袋 3L* ¥5',
 '匿名商品A ¥100','*匿名食品','2点 @50 ¥100',
 '------------','匿名商品B ¥200','匿名商品C ¥200','まとめ値引 -¥40','------------',
 '小計 10%対象(4点) ¥465','小計 8%対象(2点) ¥100',
 '消費税等外税(10%) ¥46','消費税等外税(8%) ¥8','合計 ¥619','*は軽減税率対象商品'
].join('\n'));
assert.equal(splitRate.items.length,5);
assert.equal(splitRate.printedCount,6);
assert.equal(splitRate.subtotal,565);
assert.equal(splitRate.taxTotal,54);
assert.equal(splitRate.taxAllocation.status,'allocated');
assert.equal(splitRate.items[2].quantity,2);
assert.equal(splitRate.items[2].name,'匿名食品');
assert.deepEqual(Array.from(splitRate.items.slice(3),x=>x.discount),[20,20]);
assert.equal(splitRate.items.reduce((sum,x)=>sum+x.taxIncludedAmount,0),619);
const pointGlyph=structure.parse('匿名商品\n2点 050 ¥100\n小計 ¥100\n外税10% ¥10\n合計 ¥110');
assert.equal(pointGlyph.items[0].quantity,2);
assert.equal(pointGlyph.items[0].quantitySource,'inferred_candidate');
const wrongPoint=structure.parse('匿名商品\n2点 @50 ¥101\n合計 ¥101');
assert.equal(wrongPoint.items.length,0);
const bagModel=review.excludeCheckoutBags({source:'ocr',total:219,printedCount:3,items:[
 {name:'レジ袋 3L*',ocrRawName:'レジ袋 3L*',quantity:1,amount:6},
 {name:'ゴミ袋',ocrRawName:'ゴミ袋',quantity:1,amount:105},
 {name:'ポリ袋',ocrRawName:'ポリ袋',quantity:1,amount:108}
]});
assert.equal(bagModel.items.filter(x=>x.pendingDeletion).length,1);
assert.equal(review.evaluateDraft(bagModel).amountSum,213);
assert.equal(review.evaluateDraft(bagModel).checks.total,'match');
assert.equal(review.evaluateDraft(bagModel).checks.count,'match');
assert.equal(JSON.parse(review.ocrReference(bagModel,()=>null)).items.length,3);
delete bagModel.items[0].pendingDeletion;
assert.equal(review.evaluateDraft(bagModel).amountSum,219);
const rebuiltBags=review.fromChatGptRebuild(bagModel,{
 version:'kurashi-receipt-rebuild-1',receiptTotal:219,printedCount:3,
 items:[{name:'レジ袋 3L*',quantity:1,amount:6},{name:'匿名商品',quantity:2,amount:213}]
},()=>null);
assert.equal(rebuiltBags.items.filter(x=>x.pendingDeletion).length,1);
assert.equal(review.evaluateDraft(rebuiltBags).checks.total,'match');


// New pricing UI: printed amounts, canonical winning purchase's discount
// price, and unknown historical before-price without an invented zero.
{
 const draft=review.attachPricing({source:'ocr',recordType:'receipt',date:'2026-12-04',
  chainId:ui.catalogue().chains[0].id,items:[{name:'匿名商品',ocrRawName:'匿名商品',ocrRowId:'row-price',quantity:1,amount:99,issues:[]}]},
 {version:1,taxBasis:'excluded',printedTotal:99,printedCount:1,printedSubtotals:[],
  printedTaxes:[{taxBasis:'excluded',taxRate:10,amount:9}],
  groupDiscounts:[{key:'g',amount:10,taxBasis:'excluded',lineKeys:['a'],taxAmounts:null}],
  lines:[{version:1,lineKey:'a',quantity:1,taxBasis:'excluded',taxRate:10,taxCategory:'taxable',
   printedAmount:100,printedAmountRole:'gross',printedUnitPrice:null,grossAmount:100,individualDiscount:0,excluded:false}]});
 ui.setScanDraft(draft);
 const html=ui.receiptScanView();
 assert.match(html,/税抜金額（印字）/);
 assert.match(html,/name="amount-0" type="number" value="100"/);
 assert.match(html,/一括割引/);
 assert.match(html,/税・割引の内訳を修正/);
 const winners=ui.chainMinimaFromRows([
  {record:{chain_id:'c',record_date:'2026-12-01',record_type:'receipt'},record_item_id:'a',quantity:2,line_total_tax_included:198,line_total_before_discount_tax_included:220},
  {record:{chain_id:'c',record_date:'2026-12-02',record_type:'receipt'},record_item_id:'b',quantity:1,line_total_tax_included:100,line_total_before_discount_tax_included:150},
  {record:{chain_id:'d',record_date:'2026-12-02',record_type:'receipt'},record_item_id:'c',quantity:1,line_total_tax_included:105,line_total_before_discount_tax_included:''}
 ]);
 assert.equal(winners[0].price,99);assert.equal(winners[0].beforePrice,110);
 assert.equal(winners[1].beforePrice,undefined);
 ui.setDock(false);
 const rendered=ui.comparisonPriceDisplay({packageQuantity:100,packageUnit:'g'},winners[0]);
 assert.match(rendered,/99円/);assert.match(rendered,/割引前 110円/);
 assert.doesNotMatch(ui.comparisonPriceDisplay({packageQuantity:100,packageUnit:'g'},winners[1]),/割引前/);
 ui.setScanDraft(null);
}
console.log('Pricing review and comparison rendering: OK');
