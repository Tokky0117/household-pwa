import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const inputCode=readFileSync(new URL('../input-validation.js',import.meta.url),'utf8');
const packageCode=readFileSync(new URL('../product-package.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const live=readFileSync(new URL('../live-client.js',import.meta.url),'utf8');
const gas=readFileSync(new URL('../gas/Api.gs',import.meta.url),'utf8');

assert.match(app,/^const APP_VERSION='0\.99\.\d+';/,'Household-first preview version family');
assert.match(app,/const key='household_pwa_v99_household_items'/);
assert.match(app,/const catalogueKey='household_pwa_v99_products'/);
assert.match(app,/householdFirstPreview\?'household_pwa_v99_preview_records'/);
assert.match(app,/\(householdFirstPreview\?\[\]:demoRecords\)\.concat\(previewRecords\.records\)/);
assert.match(app,/\(householdFirstPreview\?\[\]:demoRecordItems\)\.concat\(previewRecords\.record_items\)/);
assert.match(app,/return householdFirstPreview\?\{\.{3}sampleCatalogue\(\),products:\[\]}/);
assert.match(app,/function load\(\)\{if\(liveMode\)return \[\];/);
assert.match(app,/householdFirstPreview\?\[\]:makeSeed\(\)/);
assert.match(app,/window\.location\?\.pathname\?\.includes\('\/previews\/preview-v99-household-first\/'\)/);
assert.match(html,/<script[^>]+src="live-client\.js/);
assert.doesNotMatch(html,/accounts\.google\.com\/gsi\/client/);
// New-item navigation is verified through the actual submit and DOM paths below.
assert.match(app,/const registerAction=UI.button/);
assert.match(app,/普段の買い物で購入する商品を登録しましょう/);
assert.match(app,/productCreateOrigin=page==='productPick'\?'productPick':'compare'/);
assert.match(app,/else if\(page==='productCreate'\)page=productCreateOrigin/);
assert.doesNotMatch(app,/skipProductSetup/);
assert.match(app,/const emptyProducts=products\.length===0/);
assert.match(app,/const unitControls=basis\?/,'Comparison controls require a common capacity basis');
assert.match(app,/products\.every\(p=>convertQuantity\(p\.packageQuantity,p\.packageUnit,basis\[0\]\)>0\)/,'All registered products must share compatible capacity');
assert.match(app,/class="normalized-price-slot"\>\$\{normalizedPriceSummary\(products,period\)\}<\/div>\$\{unitControls\}<\/section>/,'Comparison controls are inside the price overview');
assert.match(app,/const single=products\.length===1/);
assert.match(app,/\$\{single\?'':`<section class="normalized-price-summary"/,'Single product omits redundant overview');
assert.match(app,/\$\{single\?unitControls:''\}/,'Single product keeps conversion in its card');
assert.match(app,/if\(singleControls&&replacement\?\.querySelector\('#shop-compare-fields'\)\)/,'Single product conversion does not replace the focused input');
assert.match(app,/const registeredProducts=itemId=>catalogue\.products\.filter\(p=>p\.householdItemId===itemId\)/);
assert.match(app,/function scanMatchProduct\(raw,chainId=null\)/);
assert.match(app,/for\(const a of catalogue\.receiptNameMappings\|\|\[\]\)/);
assert.match(live,/function learnAliases\(/);
assert.match(gas,/function kurashiPlanAlias_\(/);
assert.match(gas,/function kurashiCreateRecord_\(/);
assert.doesNotMatch(app,/function unifiedGroupCandidates\(/,'product-v2 grouping must not be present');
// The actual render function should be valid JS, not only static text.
new vm.Script(app,{filename:'app.js'});
console.log('v99 household-first flow, old linkage model and guarded trial backend: OK');

assert.match(app,/function receiptStockCandidates/);
assert.doesNotMatch(app,/expandedItemGroups|groupKeyOfItem|data-group-toggle|item-group-child-row/);
assert.match(app,/price.innerHTML=listPriceHtml\(next\)/);
assert.match(app,/enqueueActionSnackbar\(\{kind:'stock',ids:targets\}\)/);
assert.doesNotMatch(app,/stockItemIds/);
assert.match(app,/confirmReceiptStock/);
assert.match(live,/function setItemsInStock/);
assert.match(live,/household_flat_ready/);
assert.doesNotMatch(gas,/function kurashiTrialHouseholdFlatMigrate/);
const context={};vm.createContext(context);
const start=app.indexOf('function receiptStockCandidates('),end=app.indexOf('function listResults()',start);
vm.runInContext(app.slice(start,end),context);
const items=[{id:'a',inStock:false},{id:'b',inStock:true},{id:'c',hidden:true},{id:'d',inStock:false}];
const products=[{id:'p',householdItemId:'a'},{id:'q',householdItemId:'a'},{id:'r',householdItemId:'b'},{id:'s',householdItemId:'c'}];
assert.deepEqual(Array.from(context.receiptStockCandidates(['p','q','r','s',null].map(linked_product_id=>({linked_product_id})),items,products)),['a']);

assert.match(app,/function syncRenderBlocked\(/);
assert.match(app,/function autoScrollDrag\(/);
const ds=app.slice(app.indexOf('function dragScrollSpeed('),app.indexOf('function autoScrollDrag('));
vm.runInContext(ds,context);
assert.equal(context.dragScrollSpeed(300,50,600),0);
assert.ok(context.dragScrollSpeed(55,50,600)<0);
assert.ok(context.dragScrollSpeed(590,50,600)>0);

// Validate transfer payloads independently of the phone-specific paste destination.
const transferCode=app.slice(app.indexOf('function pricingCapability(){'),app.indexOf('function receiptChatGptView(){'));
const photos=[1,2,3].map(i=>new Blob([String(i)],{type:'image/png'}));
let copied=null,shareCalls=0,notice='';
const transferContext={Blob,liveMode:false,scanPhotos:photos,scanDraft:{source:'ocr'},catalogue:{products:[]},
 receiptOcrReference:()=>'',window:{KurashiReceiptImport:{makeChatGptOcrAssistPrompt:()=> 'prompt',makeChatGptPricingPrompt:()=> 'pricing prompt'},KurashiLive:{state:()=>({receiptPricingEnabled:true})}},
 ClipboardItem:class {constructor(data){this.data=data;}},
 navigator:{clipboard:{write:items=>{copied=items;return Promise.resolve()}},canShare:()=>true,share:()=>{shareCalls++;return Promise.resolve()}},
 say:text=>{notice=text}};
vm.createContext(transferContext);
vm.runInContext(transferCode,transferContext);
for(const count of [1,3]){
 transferContext.scanPhotos=photos.slice(0,count);
 vm.runInContext("transferReceiptPhotos()",transferContext);
 assert.equal(copied.length,count+1,'Prompt is a separate item from each receipt photo');
 assert.equal(await copied[0].data['text/plain'].text(),'prompt');
 for(let i=0;i<count;i++)assert.equal(await copied[i+1].data['image/png'],photos[i]);
}
transferContext.liveMode=true;
vm.runInContext('transferReceiptPhotos()',transferContext);
assert.equal(await copied[0].data['text/plain'].text(),'pricing prompt','Migrated environment copies the v2 pricing prompt');
assert.equal(copied.length,4,'v2 prompt and all three photos are copied');
assert.equal(shareCalls,0,'the photo transfer never opens a share sheet');
assert.doesNotMatch(app,/chatGptSharePhotos|navigator\.share\(/,'the retired share action must not return');
transferContext.scanPhotos=[];
vm.runInContext("transferReceiptPhotos()",transferContext);
assert.match(notice,/写真がありません/);
console.log('AI photo copy payload and removed share action: OK');

// A hidden scan may continue, finish, or stall. Only a still-active scan
// from the same token may offer restart, and never while still hidden.
{
 const listeners={},timers=new Map();let seq=0,renders=0;
 const ctx=vm.createContext({document:{hidden:false,addEventListener:(n,fn)=>{listeners[n]=fn}},
 window:{addEventListener:(n,fn)=>{listeners[n]=fn}},
 scanBusy:true,scanWasHidden:false,scanResumeTimer:null,scanResumeStalled:false,scanToken:1,page:'recordScan',
 setTimeout:(fn,ms)=>{assert.equal(ms,15000);timers.set(++seq,fn);return seq},
 clearTimeout:id=>timers.delete(id),render:()=>renders++});
 vm.runInContext(app.slice(app.indexOf('function resumeScanVisibility(){'),app.indexOf('// New OCR merchandise names only.')),ctx);
 ctx.document.hidden=true;listeners.visibilitychange();
 assert.equal(ctx.scanWasHidden,true);assert.equal(timers.size,0);
 ctx.document.hidden=false;listeners.pageshow();
 assert.equal(timers.size,1);
 ctx.scanBusy=false;[...timers.values()][0]();assert.equal(renders,0,'completed scan is not interrupted');
 ctx.scanBusy=true;ctx.document.hidden=true;listeners.visibilitychange();
 ctx.document.hidden=false;listeners.visibilitychange();
 ctx.scanToken++;[...timers.values()][0]();assert.equal(renders,0,'stale callback cannot interrupt a later scan');
 ctx.document.hidden=true;listeners.visibilitychange();
 ctx.document.hidden=false;listeners.visibilitychange();
 [...timers.values()][0]();assert.equal(renders,1);assert.equal(ctx.scanResumeStalled,true);
}
console.log('Scan resume watchdog checks: OK');

// Shared continuous score contract; no old ordinal ranker.
assert.match(app,/const SEARCH_THRESHOLD=\.85;/);
assert.match(app,/function registrationCandidates\(raw,limit=Infinity,minRate=SEARCH_LIMITS.householdProduct/);
assert.doesNotMatch(app,/\bnameSearchRank\b|\bmaxScore\b/);
assert.match(app,/setTimeout\(\(\)=>dismissActionSnackbar\(\),10000\)/);
assert.match(app,/const stableTop=productRegistration\?top:tall\?top\+offset:/);
assert.doesNotMatch(app,/packageInputEdit|startPackageInputEdit/);

// Product registration uses a fixed high position; other editors preserve their geometry.
for(const variant of ['product-registration-sheet','master-group-picker-modal','item-editor-sheet']){
 const tall=variant!=='item-editor-sheet',style=new Map();
 const sheet={classList:{contains:n=>n===variant,toggle:()=>{}},style:{setProperty:(k,v)=>style.set(k,v)}};
 const vv={height:800,offsetTop:0};
 const ctx={editorSheetGeometry:null,window:{innerHeight:800,visualViewport:vv},app:{querySelectorAll:()=>[sheet],querySelector:()=>({getBoundingClientRect:()=>({height:74})})}};
 vm.createContext(ctx);
 vm.runInContext(app.slice(app.indexOf('function syncEditorViewport(){'),app.indexOf("window.visualViewport?.addEventListener('resize',syncEditorViewport)")),ctx);
 ctx.syncEditorViewport();
 const productRegistration=variant==='product-registration-sheet';
 const top=productRegistration?24:tall?38:260;
 assert.equal(style.get('--editor-sheet-top'),top+'px');
 assert.equal(style.get('--editor-sheet-height'),800-top+'px');
 vv.height=400;ctx.syncEditorViewport();
 if(tall){assert.equal(style.get('--editor-sheet-top'),top+'px');assert.equal(style.get('--editor-sheet-height'),400-top+'px');}
 if(tall){
  vv.offsetTop=24;ctx.syncEditorViewport();
  assert.equal(style.get('--editor-sheet-top'),(productRegistration?top:top+24)+'px','Only the other tall editor compensates visual viewport pan');
  assert.equal(style.get('--editor-sheet-height'),(400-top+(productRegistration?24:0))+'px');
 }
 vv.offsetTop=0;vv.height=800;ctx.syncEditorViewport();
 assert.equal(style.get('--editor-sheet-top'),top+'px');
 assert.equal(style.get('--editor-sheet-height'),800-top+'px');
}
console.log('v99.17 product registration and shared editor geometry: OK');

const editorCss=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
// Capacity keyboard retains its original layout; name keyboard overlays
// a full-size form, including the submit button in its natural position.
const keyboardRules=editorCss.match(/\.product-registration-sheet\.editor-keyboard-open[^{}]*\{[^{}]*\}/g)||[];
assert.deepEqual(keyboardRules,[
 '.product-registration-sheet.editor-keyboard-open:not(.editor-name-keyboard) .current-product-setting{display:none;}',
 '.product-registration-sheet.editor-keyboard-open:not(.editor-name-keyboard) .product-registration-page>button.ui-text-action{display:none;}'
 ],'General keyboard state preserves capacity entry layout');
assert.doesNotMatch(editorCss,/\.product-registration-sheet\.editor-name-keyboard \.product-package-details\{[^}]*display:none/);
assert.doesNotMatch(editorCss,/--editor-submit-|--editor-candidate-(?:visible|natural)/,'No keyboard-following submit or linked candidate sizing');
assert.doesNotMatch(app,/--editor-submit-|--editor-candidate-(?:visible|natural)|submitShift/,'Retired keyboard-following logic');
assert.doesNotMatch(editorCss,/--wheel-compress/);
assert.doesNotMatch(app,/--wheel-compress/);
assert.doesNotMatch(editorCss,/package-input-editor|package-input-placeholder/);
assert.doesNotMatch(editorCss,/\.editor-keyboard-open\.product-registration-sheet \.sheet-body\{overflow-y:auto/);
assert.match(editorCss,/\.product-registration-sheet \.registration-candidates\{flex:0 1 auto;min-height:0;max-height:254px;overflow-y:auto/);
assert.match(editorCss,/\.product-registration-sheet \.product-package-details\{flex:0 0 auto;margin:12px 0 0/);
assert.doesNotMatch(editorCss,/\.product-registration-sheet[^\n{]* \.product-package-details\{[^}]*margin-top:auto/);
assert.doesNotMatch(app,/prepareCapacityFocus|capacityTap|editor-keyboard-preparing/);

// A save completion or scheduled notification can outlive its browsing session.
// The renderer must exit before touching the DOM or notification queue.
const closedSnackbarContext=vm.createContext({window:{document:undefined}});
vm.runInContext(app.slice(app.indexOf('function renderActionSnackbar(){'),app.indexOf('function offerHouseholdSetup(')),closedSnackbarContext);
assert.doesNotThrow(()=>closedSnackbarContext.renderActionSnackbar());
assert.match(app,/finally\(\(\)=>\{\s*if\(!window\.document\)return;[^\n]*\n\s*recordDetailId=savedId/);
console.log('Closed receipt session does not render a snackbar: OK');

// Retired pre-save candidate UI must not reappear alongside the saved-record flow.
for(const name of ["scanAiCandidateView","scanAiProductCandidates","createScanAiProduct","scanAiProductSavingRows","scanSuggestionButtons","scanOptionsProduct","householdLinkField","stub","confirmScanAiProduct","scanAiLinkProduct","scanAiCreateProduct","scanChooseSuggested"]){
 assert.doesNotMatch(app,new RegExp('\\b'+name+'\\b'),'Retired code: '+name);
}
assert.doesNotMatch(editorCss,/scan-ai-candidate|scan-product-actions/);
console.log('Retired pre-save product candidate UI and handlers absent: OK');

// Submission routing remains delegated, one handler per known form, and keeps
// native submission suppressed even when the form is not managed by this app.
{
 const formRoutes=[["scanProductForm","submitScanProduct"],["recordProductCreateForm","submitRecordProduct"],["scanConfirmForm","submitReceiptConfirmation"],["storePickerNewForm","submitNewStorePicker"],["itemForm","submitHouseholdItem"],["masterProductForm","submitMasterProduct"],["storeMasterForm","submitStoreMaster"],["productCreateForm","submitHouseholdProduct"]];
 const called=[];
 const context=vm.createContext({FormData:class{constructor(form){this.form=form;}}});
 for(const [,name] of formRoutes)context[name]=(form,data)=>{called.push([name,form,data.form]);};
 const from=app.indexOf('function handleFormSubmit(e){');
 const to=app.indexOf("app.addEventListener('submit',handleFormSubmit);",from);
 assert.ok(from>=0&&to>from);
 vm.runInContext(app.slice(from,to),context);
 for(const [id,name] of formRoutes){
  const form={id};let prevented=0;
  context.handleFormSubmit({target:form,preventDefault(){prevented++;}});
  assert.equal(prevented,1);
  assert.deepEqual(called.pop(),[name,form,form]);
  assert.equal(called.length,0);
 }
 for(const id of ['unknown','constructor','__proto__']){
  let prevented=0;context.handleFormSubmit({target:{id},preventDefault(){prevented++;}});
  assert.equal(prevented,1);assert.equal(called.length,0);
 }
 console.log('Delegated submit dispatch: 8 known forms and unknown forms OK');
}

// Delegated click routing keeps the original precedence and distinguishes an
// unhandled group (false) from a handled action (including a bare return).
{
 const names=["handleRecoveryClick","handleNavigationClick","handleReceiptAiClick","handleRecordClick","handleMasterClick","handleScanClick","handleRemainingClick"];
 const calls=[];let stop=-1;
 const context=vm.createContext({});
 for(const [i,name] of names.entries())context[name]=(action,el)=>{
  calls.push([name,action,el]);return i===stop?undefined:false;
 };
 const from=app.indexOf('function handleActionClick(action,el){');
 const to=app.indexOf('function handleAppClick(e){',from);
 assert.ok(from>=0&&to>from);
 vm.runInContext(app.slice(from,to),context);
 const el={dataset:{act:'test'}};
 for(let i=0;i<names.length;i++){
  stop=i;calls.length=0;context.handleActionClick('test',el);
  assert.deepEqual(calls,names.slice(0,i+1).map(name=>[name,'test',el]));
 }
 stop=-1;calls.length=0;context.handleActionClick('unknown',el);
 assert.deepEqual(calls,names.map(name=>[name,'unknown',el]));
 assert.match(app,/app\.addEventListener\('click',handleAppClick\);/);
 console.log('Delegated click action precedence and fallthrough: OK');
}

// Page-transition classification is independent of DOM rendering. Keep the
// reference conditions from v0.99.23, including the distinct wasModal rule.
{
 const from=app.indexOf('function getPageRenderState(');
 const to=app.indexOf('// Restore only the pickers',from);
 assert.ok(from>=0&&to>from);
 const context=vm.createContext({});
 vm.runInContext(app.slice(from,to),context);
 const reference=new Function('page','previousPage','selected','previousSelected'," const productModalPages=['productPick','productCreate','productEdit','recordProduct','scanProduct','scanExistingProduct','masterProductNew','masterProductEdit'];\n const productModal=productModalPages.includes(page),wasProductModal=productModalPages.includes(previousPage);\n const currentModal=page==='add'||page==='edit'||productModal;\n const wasModal=previousPage==='add'||previousPage==='edit'||previousPage==='recordSource';\n // The product-creation page replaces an open search sheet. It is a full\n // page, so it must start at the top even if the underlying comparison page\n // was scrolled. Previously wasModal suppressed the normal scroll reset.\n const enteringProductCreate=page==='productCreate'&&previousPage==='productPick';\n const enteringScanProduct=page==='scanProduct'&&previousPage==='scanExistingProduct';\n const enteringCompare=page==='compare'&&(selected!==previousSelected||!['compare','productEdit','productPick'].includes(previousPage));\n const scrollReset=enteringCompare||enteringProductCreate||enteringScanProduct||\n  !currentModal&&!wasModal&&(page!==previousPage||(page==='compare'&&selected!==previousSelected));\n const focus=['add','edit','products','productPick','productCreate','productEdit','scanExistingProduct','recordProduct','scanProduct','recordScan','recordChatGpt','recordDetail'].includes(page);\nreturn {productModal,wasProductModal,currentModal,wasModal,enteringProductCreate,enteringScanProduct,enteringCompare,scrollReset,focus};");
 const pages=["list","add","edit","products","productPick","productCreate","productEdit","recordProduct","scanProduct","scanExistingProduct","masterProductNew","masterProductEdit","masterProducts","storeMasters","storeMasterEdit","recordSource","recordScan","recordChatGpt","recordDetail","detailAll","aliasManage"];
 for(const page of pages)for(const previous of pages)for(const same of [true,false]){
  const args=[page,previous,'a',same?'a':'b'];
  assert.deepEqual({...context.getPageRenderState(...args)},reference(...args));
 }
 const compareCalls=[];
 const compareContext=vm.createContext({page:'productEdit',initializeCompare(){compareCalls.push('initialize');},render(){compareCalls.push('render');}});
 const compareFrom=app.indexOf('function returnToComparison(){');
 const compareTo=app.indexOf('function initializeCompare(){',compareFrom);
 assert.ok(compareFrom>=0&&compareTo>compareFrom);
 vm.runInContext(app.slice(compareFrom,compareTo),compareContext);
 compareContext.returnToComparison();
 assert.equal(compareContext.page,'compare');
 assert.deepEqual(compareCalls,['initialize','render']);
 console.log('Page transition classification and comparison return: OK');
}

// Unified saved-line product registration uses the active record item as its
// only open/closed state; the retired two-mode picker must not return.
for(const name of ["recordProductMode","changeRecordProductMode","recordProductShowNew","recordProductShowList","recordProductNew"]){
 assert.doesNotMatch(app,new RegExp('\\b'+name+'\\b'),'Retired picker code: '+name);
}
assert.doesNotMatch(editorCss,/\.placeholder\b/);
{
 const context=vm.createContext({recordProductItemId:null,page:'recordDetail',liveMode:true,recordProductQuery:'',recordProductInitialQuery:'',recordProductSelectedId:null,recordProductSaving:false,
  savedReceiptProductState:line=>({name:line.product_name_candidate,productId:line.linked_product_id}),catalogue:{products:[{id:'saved',name:'設定済み商品'}]},allPreviewItems:()=>[{record_item_id:'line',record_id:'receipt',product_name_candidate:'候補'},{record_item_id:'linked',record_id:'receipt',linked_product_id:'saved',product_name_candidate:'候補'}],
  allPreviewRecords:()=>[{record_id:'receipt'}],aliasNameFor:()=>'',render(){},flushDeferredRender(){}});
 const start=app.indexOf('function openRecordProductPicker('),end=app.indexOf('function learnSavedReceiptAlias(',start);
 assert.ok(start>=0&&end>start);
 vm.runInContext(app.slice(start,end),context);
 context.openRecordProductPicker('missing');assert.equal(context.recordProductItemId,null);
 context.openRecordProductPicker('line');assert.equal(context.recordProductItemId,'line');assert.equal(context.page,'recordProduct');assert.equal(context.recordProductQuery,'候補');
 context.closeRecordProductPicker();assert.equal(context.recordProductItemId,null);assert.equal(context.page,'recordDetail');assert.equal(context.recordProductQuery,'');assert.equal(context.recordProductSaving,false);
 context.openRecordProductPicker('linked');assert.equal(context.recordProductQuery,'設定済み商品');assert.equal(context.recordProductSelectedId,'saved');
 context.closeRecordProductPicker();
 console.log('Unified saved-line picker lifecycle: OK');
}

// Shared validation and equivalent-capacity duplicate policy, with legacy
// server compatibility and unchanged product payloads.
{
 const ctx=vm.createContext({window:{}});
 vm.runInContext(inputCode+'\n'+packageCode,ctx);
 const validation=ctx.window.KurashiInputValidation,pack=ctx.window.KurashiProductPackage;
 ctx.norm=validation.nameKey;
 const from=app.indexOf('function validProductName('),to=app.indexOf('function submitScanProduct(',from);
 assert.ok(from>=0&&to>from);
 vm.runInContext(app.slice(from,to),ctx);
 for(const name of ['牛乳','a'.repeat(80),' Milk '])assert.equal(ctx.validProductName(name),true);
 for(const name of ['', ' ', 'a'.repeat(81), '=milk','+milk','@milk','-milk','<milk>','a\u0000b','a\u007fb'])assert.equal(ctx.validProductName(name),false);
 assert.equal(validation.validText('',{max:120,allowEmpty:true}),true);
 assert.equal(validation.validText('a'.repeat(121),{max:120}),false);
 assert.equal(validation.validDate('2024-02-29'),true);
 for(const date of ['2026-02-29','1999-12-31','2101-01-01','2026-04-31','2026-2-01'])assert.equal(validation.validDate(date),false);
 assert.equal(validation.nameKey(' ＭＩＬＫ　　茶 '),'milk 茶');
 assert.equal(pack.valid(100000,'g'),true);
 assert.equal(pack.valid(100001,'g'),false);
 assert.equal(pack.valid(1.0001,'g'),false);
 assert.equal(pack.convert(1,'kg','g'),1000);
 assert.equal(pack.convert(1,'L','g'),null);
 const rows=[{id:'a',name:'ＭＩＬＫ',packageQuantity:1,packageUnit:'L'},{id:'b',name:'milk',packageQuantity:null,packageUnit:null},{id:'c',name:'milk'}];
 assert.equal(ctx.hasDuplicateProduct(rows,' milk ',{quantity:1000,unit:'mL'}),true);
 assert.equal(ctx.hasDuplicateProduct(rows,'milk',{quantity:1000,unit:'mL'},{exclude:true,excludeId:'a'}),false);
 assert.equal(ctx.hasDuplicateProduct(rows,'milk',{quantity:null,unit:null}),true);
 assert.equal(ctx.hasDuplicateProduct(rows,'milk',{quantity:2,unit:'L'}),false);
 assert.equal(ctx.sameProductFields(rows[0],'milk',{quantity:1000,unit:'mL'}),true);
 const gasCtx=vm.createContext({});
 vm.runInContext(gas,gasCtx);
 const g1={name:'ＭＩＬＫ',package_quantity:1,package_unit:'L'},g2={name:' milk ',package_quantity:1000,package_unit:'mL'};
 assert.equal(gasCtx.kurashiDuplicateProductFields_(g1,g2,true),true);
 assert.equal(gasCtx.kurashiDuplicateProductFields_(g1,g2,false),false);
 assert.throws(()=>gasCtx.kurashiProductFields_({...g1,package_quantity:100001},true),e=>e.kurashiCode==='BAD_REQUEST');
 assert.equal(gasCtx.kurashiProductFields_({...g1,package_quantity:100001},false).package_quantity,100001);
 const plain=x=>JSON.parse(JSON.stringify(x));
 assert.deepEqual(plain(ctx.productSavePayload('milk',{quantity:null,unit:null})),{household_item_id:null,name:'milk',package_quantity:null,package_unit:null});
 assert.deepEqual(plain(ctx.productSavePayload('milk',{quantity:1,unit:'L'},null,'h1')),{household_item_id:'h1',name:'milk',package_quantity:1,package_unit:'L'});
 assert.deepEqual(plain(ctx.productSavePayload('milk',{quantity:1,unit:'L'},{id:'p1',version:3})),{product_id:'p1',version:3,name:'milk',package_quantity:1,package_unit:'L'});
 console.log('Shared input validation, equivalent capacity, and legacy compatibility: OK');
}

// Shared dropdown selection must preserve the differences between automatic
// selection by value and manual selection by element, including missing labels.
{
 const from=app.indexOf('function updateDropdownSelection(');
 const to=app.indexOf('function wheelVisual(',from);
 assert.ok(from>=0&&to>from);
 const ctx=vm.createContext({});
 vm.runInContext(app.slice(from,to),ctx);
 function fixture(){
  const label={textContent:'previous'};
  const options=[['g','グラム'],['mL',''],['mL',null]].map(([value,text])=>{
   const option={dataset:{uiChoice:value},selected:false,pressed:'false',tick:{textContent:''}};
   option.classList={toggle(name,on){assert.equal(name,'selected');option.selected=on;}};
   option.setAttribute=(name,value)=>{assert.equal(name,'aria-pressed');option.pressed=value;};
   option.querySelector=selector=>selector==='.ui-menu-label'?(text===null?null:{textContent:text}):selector==='.ui-menu-selected'?option.tick:null;
   return option;
  });
  const wrapper={querySelector:s=>s==='.ui-select-label'?label:null,querySelectorAll:s=>{assert.equal(s,'[data-ui-choice]');return options;}};
  return {label,options,wrapper};
 }
 for(const mode of ['auto','manual','compare','unmatched','missing-label','no-wrapper','no-tick']){
  const {label,options,wrapper}=fixture();
  const choice=options[1];
  if(mode==='missing-label')wrapper.querySelector=()=>null;
  if(mode==='no-tick')options[0].tick=null;
  if(mode==='no-wrapper'){assert.doesNotThrow(()=>ctx.updateDropdownSelection(null,()=>false));continue;}
  const auto=mode==='auto'||mode==='unmatched';
  const match=mode==='unmatched'?'unknown':'mL';
  const predicate=auto?b=>b.dataset.uiChoice===match:b=>b===choice;
  const labelOption=mode==='unmatched'?undefined:choice;
  const fallback=auto||mode==='compare'?match:'';
  ctx.updateDropdownSelection(wrapper,predicate,{labelOption,fallback});
  for(const b of options){
   assert.equal(b.selected,predicate(b));
   assert.equal(b.pressed,String(predicate(b)));
   if(b.tick)assert.equal(b.tick.textContent,predicate(b)?'✓':'');
  }
  assert.equal(label.textContent,mode==='unmatched'||mode==='missing-label'?'previous':fallback);
 }
 const {label,options,wrapper}=fixture();
 ctx.updateDropdownSelection(wrapper,b=>b===options[0],{labelOption:options[0]});
 assert.equal(label.textContent,'グラム');
 ctx.updateDropdownSelection(wrapper,b=>b===options[2],{labelOption:options[2],fallback:'mL'});
 assert.equal(label.textContent,'mL');
 assert.equal(options[0].tick.textContent,'');
 assert.equal(options[2].tick.textContent,'✓');
 console.log('Dropdown presentation preserves automatic/manual selection and label fallbacks: OK');
}

// Shared save-button guard: do not alter the missing-button policy or the
// caller's explicit connected-only restore policy.
{
 const from=app.indexOf('function beginSaveButton('),to=app.indexOf('async function leaveScanAsDraft(',from);
 assert.ok(from>=0&&to>from);
 const ctx=vm.createContext({});
 vm.runInContext(app.slice(from,to),ctx);
 for(const button of [null,undefined,{disabled:false,isConnected:true},{disabled:true,isConnected:true},{disabled:false,isConnected:false}]){
  const initiallyDisabled=!!button?.disabled;
  assert.equal(ctx.beginSaveButton(button),!initiallyDisabled);
  if(button){
   assert.equal(button.disabled,true);
   assert.equal(ctx.beginSaveButton(button),false);
   ctx.restoreSaveButton(button,{connectedOnly:true});
   assert.equal(button.disabled,!button.isConnected);
   ctx.restoreSaveButton(button);
   assert.equal(button.disabled,false);
   assert.equal(ctx.beginSaveButton(button),true);
  }else{
   assert.doesNotThrow(()=>ctx.restoreSaveButton(button));
   assert.doesNotThrow(()=>ctx.restoreSaveButton(button,{connectedOnly:true}));
  }
 }
 console.log('Save button guard and restore policies: OK');
}

// Search rendering must preserve input focus, lazy rendering when the result
// region is missing, and the per-search state and post-render behavior.
{
 const from=app.indexOf('function updateResultRegion('),to=app.indexOf("app.addEventListener('compositionstart',e=>{if(searchBindings",from);
 assert.ok(from>=0&&to>from);
 const cases=[["store-master-query","storeMasterQuery","store-master-results","storeMasterRows"],["store-picker-search","storePickerQuery","store-picker-results","storePickerChoices"],["search","query","item-results","listResults"],["alias-query","aliasQuery","alias-results","aliasManageRows"],["alias-product-search","aliasPickerQuery","alias-product-results","aliasProductPickerRows"],["master-group-search","masterGroupQuery","master-group-results","masterGroupPickerRows"],["master-product-query","masterQuery","master-product-results","masterProductRows"]];
 const calls=[],regions=new Map(),ctx=vm.createContext({
  document:{getElementById:id=>regions.get(id)||null},
  app:{addEventListener(){}},syncEditorViewport(){},
  openSwipeId:'swiped',setOpenSwipe:id=>calls.push(['swipe',id]),aliasVisibleLimit:200
 });
 for(const [,state,target,renderer] of cases){
  ctx[state]='';ctx[renderer]=()=>{calls.push(['render',renderer]);return renderer+':'+ctx[state];};
  regions.set(target,{innerHTML:'old'});
 }
 ctx.page='masterProductNew';ctx.candidateRows=(v,action)=>{calls.push(['candidate',v,action]);return v;};
 vm.runInContext(app.slice(from,to),ctx);
 for(const [id,state,target,renderer] of cases){
  const input={id,value:'milk',closest:selector=>selector==='.product-registration-sheet'?null:({querySelector:q=>q==='input'?input:({toggleAttribute:(attr,on)=>calls.push(['clear',attr,on])})})};
  calls.length=0;
  ctx.syncSearch(input,false);
  assert.equal(ctx[state],'milk');
  assert.deepEqual(calls,[['clear','hidden',false]]);
  calls.length=0;
  ctx.syncSearch(input);
  assert.equal(regions.get(target).innerHTML,renderer+':milk');
  assert.deepEqual(calls,[['clear','hidden',false],['render',renderer],...(id==='search'?[['swipe','swiped']]:[])]);
  const region=regions.get(target);regions.delete(target);calls.length=0;
  ctx.syncSearch(input);
  assert.deepEqual(calls,[['clear','hidden',false]]);
  regions.set(target,region);
  if(id==='alias-query')assert.equal(ctx.aliasVisibleLimit,100);
 }
 for(const [page,id,target,state,renderer] of [
  ['productPick','new-product-name','catalogue-results','pickQuery','pickerResults'],
  ['recordProduct','record-product-name','record-product-results','recordProductQuery','recordProductChoices'],
  ['scanExistingProduct','scan-product-name','scan-existing-results','scanExistingQuery','scanExistingProductResults'],
  ['masterProductNew','master-product-name','master-registration-results',null,null]
 ]){
  if(state){ctx[state]='';ctx[renderer]=()=>{calls.push(['render',renderer]);return renderer+':'+ctx[state];};}
  ctx.page=page;regions.set(target,{innerHTML:'old'});calls.length=0;
  ctx.refreshRegistrationCandidates({id,value:'tea'});
  if(state)assert.equal(ctx[state],'tea');
  assert.equal(regions.get(target).innerHTML,renderer?renderer+':tea':'tea');
  regions.delete(target);calls.length=0;
  ctx.refreshRegistrationCandidates({id,value:'tea'});
  assert.equal(calls.length,1); // candidate generation was eager in the old form path
 }
 calls.length=0;ctx.refreshRegistrationCandidates({id:'unknown',value:'tea'});assert.equal(calls.length,0);
 console.log('Search bindings and result-region updates preserve existing behavior: OK');
}

// Existing assignment operations all send the same versioned partial update;
// a failed save must be propagated to the original caller unchanged.
{
 const from=app.indexOf('function saveProductHouseholdAssignment('),to=app.indexOf('function setProductGroup(',from);
 assert.ok(from>=0&&to>from);
 const calls=[],result=Promise.resolve({product_id:'p1'});
 const ctx=vm.createContext({window:{KurashiLive:{save:(action,payload)=>{calls.push([action,JSON.parse(JSON.stringify(payload))]);return result;}}}});
 vm.runInContext(app.slice(from,to),ctx);
 const product={id:'p1',version:7,name:'milk',householdItemId:'old'};
 for(const group of ['new',null,'old']){
  assert.equal(ctx.saveProductHouseholdAssignment(product,group),result);
  assert.deepEqual(calls.pop(),['product.update',{product_id:'p1',version:7,household_item_id:group}]);
 }
 assert.equal(product.householdItemId,'old');
 const error=Error('save failed');
 const rejected=Promise.reject(error);
 rejected.catch(()=>{});
 ctx.window.KurashiLive.save=()=>rejected;
 assert.equal(ctx.saveProductHouseholdAssignment(product,null),rejected);
 console.log('Product household assignment payload and promise propagation: OK');
}

// Picker lifecycle: preserve the original ordered DOM, reset, scroll lock,
// viewport, deferred rendering and snackbar operations for all three pickers.
{
 const from=app.indexOf('function openPickerOverlay('),to=app.indexOf('function openStorePicker(',from);
 assert.ok(from>=0&&to>from);
 const calls=[],ctx=vm.createContext({
  app:{insertAdjacentHTML:(where,html)=>calls.push(['insert',where,html]),querySelector:s=>({remove:()=>calls.push(['remove',s])})},
  syncSheetScrollLock:()=>calls.push('scroll'),
  syncEditorViewport:()=>calls.push('viewport'),
  flushDeferredRender:()=>calls.push('flush'),
  renderActionSnackbar:()=>calls.push('snackbar')
 });
 vm.runInContext(app.slice(from,to),ctx);
 for(const [name,opts,after] of [
  ['store',{},['scroll']],
  ['master',{viewport:true,flush:true,snackbar:true},['scroll','viewport','flush','snackbar']],
  ['alias',{flush:true},['scroll','flush']]
 ]){
  calls.length=0;
  ctx.openPickerOverlay(()=>{calls.push('view');return name;},opts);
  assert.deepEqual(calls,['view',['insert','beforeend',name],'scroll',...(opts.viewport?['viewport']:[])]);
  calls.length=0;
  ctx.closePickerOverlay('.'+name,()=>calls.push('reset'),opts);
  assert.deepEqual(calls,[['remove','.'+name],'reset',...after]);
  const query=ctx.app.querySelector;ctx.app.querySelector=()=>null;
  calls.length=0;ctx.closePickerOverlay('.'+name,()=>calls.push('reset'),opts);
  assert.deepEqual(calls,['reset',...after]);ctx.app.querySelector=query;
 }
 console.log('Picker overlay lifecycle order and missing-overlay handling: OK');
}

 // Japanese reading graphs and continuous candidate thresholds.
{
 const dictionary=readFileSync(new URL('../japanese-reading.js',import.meta.url),'utf8');
 const ctx=vm.createContext({window:{},norm:v=>String(v).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ja')});
 vm.runInContext(dictionary,ctx);
 vm.runInContext(app.slice(app.indexOf('const scanVariantKey='),app.indexOf('function scanNameEvidence()')),ctx);
 vm.runInContext(app.slice(app.indexOf('const SEARCH_THRESHOLD='),app.indexOf('function householdMatches(')),ctx);
 for(const [a,b] of [['牛乳','ぎゅうにゅう'],['洗濯洗剤','せんたくせんざい'],['鍋焼うどん','なべやきうどん'],['金ちやん','金ちゃん'],['アタク','アタック'],['キュキュト','キュキュット'],['金ちゃん 鍋焼天ぶらうと','金ちゃん 鍋焼天ぷらうどん']])
  assert.ok(ctx.nameSearchMatch(a,b).rate>=.85,a+' / '+b);
 assert.equal(ctx.nameSearchMatch('鍋焼うどん','なべやきうどん').rate,1);
 assert.equal(ctx.nameSearchMatch('牛乳','豆乳').rate<.85,true);
 assert.equal(ctx.nameSearchMatch('金ちゃん 鍋焼肉うどん','金ちゃん 鍋焼天ぷらうどん').rate<.85,true);
 assert.equal(ctx.searchName('食器用洗剤','洗剤'),true);
 assert.equal(ctx.searchName('洗濯洗剤','せんたく'),true);
 assert.equal(ctx.searchName('牛乳',''),true);
 assert.equal(ctx.searchName('牛乳','豆'),false);
 assert.match(html,/japanese-reading\.js/);
 assert.match(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),/japanese-reading\.js/);
 console.log('Japanese reading graph, continuous rate and directional partial search: OK');
}

// Similar household names: warn but do not block; exact matches retain their
// previous handling and a confirmation cannot silently bypass an exact match.
{
 const calls=[],ctx=vm.createContext({
  window:{},items:[{id:'a',name:'牛乳'},{id:'b',name:'おいしい牛乳'},{id:'c',name:'ぎゅうにゅう'},{id:'d',name:'牛乳2',hidden:true},{id:'e',name:'別物'}],
  norm:v=>String(v).trim(),itemLabel:i=>i.name,
  SEARCH_THRESHOLD:.85,scanVariantKey:v=>v,
  nameSearchMatch:(a,b)=>({rate:a===b||a==='牛乳'&&b==='ぎゅうにゅう'||a==='ぎゅうにゅう'&&b==='牛乳'?1:0,partial:a.includes(b)}),
  page:'add',selected:null,dialog:null,duplicateItemId:null,
  document:{getElementById:()=>null},fieldNotice:()=>calls.push('invalid'),
  duplicateItemNotice:(i,hidden)=>calls.push(['duplicate',i.id,hidden]),
  renderDialogOnly:()=>calls.push('dialog'),
  commitItem:(...args)=>calls.push(['commit',...args])
 });
 const from=app.indexOf('function similarHouseholdNames('),to=app.indexOf('let scrollToId=',from);
 vm.runInContext(inputCode,ctx);
 vm.runInContext(app.slice(from,to),ctx);
 const plain=x=>JSON.parse(JSON.stringify(x));
 assert.deepEqual(plain(ctx.similarHouseholdNames(ctx.items,'牛乳','b')),['ぎゅうにゅう']);
 assert.deepEqual(plain(ctx.similarHouseholdNames(ctx.items,'特選牛乳')),['牛乳']);
 ctx.saveItem('+洗剤');assert.equal(calls.pop(),'invalid');
 ctx.saveItem('牛乳');assert.deepEqual(calls.pop(),['duplicate','a',false]);
 ctx.saveItem('牛乳2');assert.deepEqual(calls.pop(),['duplicate','d',true]);
 ctx.saveItem('特選牛乳');assert.equal(calls.pop(),'dialog');assert.match(ctx.dialog.message,/牛乳/);
 ctx.saveItem('特選牛乳',true);assert.deepEqual(calls.pop(),['commit','特選牛乳','shared']);
 ctx.items.push({id:'f',name:'特選牛乳'});
 ctx.saveItem('特選牛乳',true);assert.deepEqual(calls.pop(),['duplicate','f',false]);
 ctx.page='edit';ctx.selected='e';ctx.dialog=null;
 ctx.saveItem('別物');assert.deepEqual(calls.pop(),['commit','別物','shared']);assert.equal(ctx.dialog,null);
 ctx.saveItem('おいしい牛乳');assert.deepEqual(calls.pop(),['duplicate','b',false]);
 ctx.page='add';ctx.selected=null;
 ctx.saveItem('牛乳',false,'kazumasa');assert.deepEqual(calls.pop(),['commit','牛乳','kazumasa']);
 ctx.items.push({id:'k',name:'牛乳',owner:'kazumasa'});
 ctx.saveItem('牛乳',false,'kazumasa');assert.deepEqual(calls.pop(),['duplicate','k',false]);
 ctx.saveItem('牛乳',false,'miyuu');assert.deepEqual(calls.pop(),['commit','牛乳','miyuu']);
 assert.equal(calls.length,0);
 console.log('Similar household warnings and exact-duplicate precedence: OK');
}

// Retired picker routes remain absent; wheel selection commits hidden
// values without a form rebuild and uses the same callback for comparison.
{
 for(const name of ['productMatches','pickKind','pickerAll','catalogueList',
  'scanProductGroupChoices','scanGroupQuery','scanProductGroupId','scanTaxFailureDescription',
  'catalogue-search','scan-existing-search','scan-group-search','record-product-search','groupField'])
  assert.doesNotMatch(app,new RegExp('\\b'+name+'\\b'),'Retired code: '+name);
 const calls=[],listeners={},hint={textContent:'固定説明'},details={dataset:{},querySelector:()=>hint};
 const ctx=vm.createContext({Event:class{constructor(type){this.type=type;}},
  app:{addEventListener:(type,fn)=>{listeners[type]=fn;}},period:'1y',compareUnit:'g',selected:'item-a',
  savePricePeriod:(id,value)=>calls.push('period:'+id+':'+value),updateComparisonPrices:()=>calls.push('prices')});
 vm.runInContext(app.slice(app.indexOf('function wheelLabelWidth('),app.indexOf('function refreshAutoPackage(')),ctx);
 function fixture(id,values,index,packageForm=false){
  const hidden={value:values[index],dispatchEvent:e=>calls.push(e.type)},attrs={},styles={};
  const wheel={dataset:{wheel:id,wheelIndex:String(index)},style:{setProperty:(k,v)=>styles[k]=v,removeProperty:k=>delete styles[k]},
   setAttribute:(k,v)=>attrs[k]=v,querySelector:s=>s==='input[type="hidden"]'?hidden:options[0],
   querySelectorAll:()=>options,closest:()=>packageForm?details:null,classList:{add(){},remove(){}},setPointerCapture(){},hasPointerCapture:()=>false};
  const options=values.map((v,i)=>({dataset:{wheelValue:v,wheelLabel:v,wheelOption:String(i)},classList:{toggle:(k,on)=>{options[i].current=on;}},style:{setProperty:(k,v)=>{options[i].visual??={};options[i].visual[k]=v;}},offsetWidth:29,closest:s=>s==='[data-wheel]'?wheel:options[i]}));
  return {wheel,options,hidden,attrs,styles};
 }
 const w=fixture('scan-product-unit',['個','本','枚','g','kg','mL','L'],3,true);
 ctx.setWheelIndex(w.wheel,5,{manual:true});
 assert.equal(w.hidden.value,'mL');assert.equal(w.attrs['aria-valuetext'],'mL');assert.equal(w.options[5].visual['--wheel-offset'],'0.0000');assert.equal(w.options[5].visual['--wheel-font'],'16.00px');assert.equal(w.options[4].visual['--wheel-font'],'12.00px');assert.equal(w.options[3].visual['--wheel-font'],'8.00px');assert.ok(Math.abs(Number(w.options[3].visual['--wheel-offset']))<1.58,'Outer labels have a smaller edge gap');
 assert.equal(w.options.filter(o=>o.current).length,1);assert.equal(details.dataset.packageMode,'manual');assert.equal(hint.textContent,'固定説明');
 assert.deepEqual(calls.splice(0),['change']);
 assert.equal(ctx.wheelDragIndex(3,-58,29,7),5);
 assert.equal(ctx.wheelVisual(3,3.5)['--wheel-font'],'14.00px');
 assert.equal(ctx.wheelVisual(4,3.5)['--wheel-font'],'14.00px');
 assert.equal(ctx.wheelVisual(0,3)['--wheel-visible'],'none');
 assert.equal(ctx.wheelDragIndex(3,15,29,7),2);
 assert.equal(ctx.wheelDragIndex(0,200,29,7),0);
 assert.equal(ctx.wheelDragIndex(6,-200,29,7),6);
 assert.equal(ctx.wheelDragIndex(3,4,29,7),3);
 const e=(target,x,y=0)=>({target,clientX:x,clientY:y,pointerId:1,button:0,isPrimary:true,cancelable:true,preventDefault(){},stopImmediatePropagation(){}});
 listeners.pointerdown(e(w.options[5],100));listeners.pointermove(e(w.options[5],129));listeners.pointerup(e(w.options[5],129));
 assert.equal(w.hidden.value,'kg');
 listeners.click(e(w.options[5],129));assert.equal(w.hidden.value,'kg');
 listeners.pointerdown(e(w.options[3],100));listeners.click(e(w.options[3],100));assert.equal(w.hidden.value,'g');
 // Finger drags use TouchEvents, independently of pointer cancellation.
 const touch=(target,x,y=0)=>({target,touches:[{identifier:42,clientX:x,clientY:y}],changedTouches:[{identifier:42,clientX:x,clientY:y}],cancelable:true,preventDefault(){calls.push('prevent');}});
 listeners.touchstart(touch(w.options[3],100));listeners.touchmove(touch(w.options[3],42));
 assert.equal(w.options[5].visual['--wheel-font'],'16.00px');assert.equal(w.options[5].visual['--wheel-offset'],'0.0000');listeners.touchend(touch(w.options[3],42));
 assert.equal(w.hidden.value,'mL');assert.equal(hint.textContent,'固定説明');
 listeners.touchstart(touch(w.options[5],100));listeners.touchmove(touch(w.options[5],98,40));listeners.touchend(touch(w.options[5],98,40));
 assert.equal(w.hidden.value,'mL');
 listeners.touchstart(touch(w.options[5],100));listeners.touchmove(touch(w.options[5],129));listeners.touchcancel(touch(w.options[5],129));
 assert.equal(w.hidden.value,'mL');
 listeners.wheel({target:w.options[5],deltaX:-29,deltaY:0,deltaMode:0,timeStamp:1,cancelable:true,preventDefault(){}});
 assert.equal(w.hidden.value,'kg');
 const p=fixture('price-period',['3m','1y','3y'],1);
 ctx.setWheelIndex(p.wheel,2,{manual:true});assert.equal(ctx.period,'3y');assert.equal(calls.at(-2),'period:item-a:3y');assert.equal(calls.at(-1),'prices');
 const c=fixture('compare-unit',['g','kg'],0);
 ctx.setWheelIndex(c.wheel,1,{manual:true});assert.equal(ctx.compareUnit,'kg');assert.equal(calls.at(-1),'prices');
 console.log('Shared wheel selection, drag, tap, boundaries and price callbacks: OK');
}

// The manual ranker covers the old OCR shortlist, including a short folded
// exact match and one additional character after visual folding.
{
 const ctx=vm.createContext({window:{},norm:v=>String(v).normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ja'),
  catalogue:{products:[
   {id:'bread',name:'パン',aliases:[]},
   {id:'noodle',name:'金ちゃん鍋焼肉うどん',aliases:[]},
   {id:'shape',name:'チャルメラ バリカタ豚骨',aliases:[]},
   {id:'size',name:'記号テスト10袋',aliases:[]},
   {id:'alias',name:'登録商品',aliases:[]}
  ],receiptNameMappings:[{productId:'alias',ocrName:'テスト読み取り名',chainId:'store'}]},liveMode:true});
 vm.runInContext(readFileSync(new URL('../japanese-reading.js',import.meta.url),'utf8'),ctx);
 vm.runInContext('let scanMatchCache=null;'+app.slice(app.indexOf('const scanVariantKey='),app.indexOf('const scanDate=')),ctx);
 vm.runInContext(app.slice(app.indexOf('const SEARCH_THRESHOLD='),app.indexOf('function householdMatches(')),ctx);
 vm.runInContext(app.slice(app.indexOf('function rankedProductCandidates('),app.indexOf('function pickerResults(')),ctx);
 for(const [query,id] of [['はん','bread'],['金ちやん鍋焼肉うどむ','noodle'],['チャルメラ バリカ夕豚骨','shape']]){
  assert.ok(ctx.registrationCandidates(query).some(p=>p.id===id),query);
  assert.ok(ctx.receiptProductCandidates(query).some(p=>p.id===id),query);
  assert.equal(ctx.scanMatchProduct(query,'store'),'');
 }
 assert.ok(ctx.registrationCandidates('記号テスト11袋').some(p=>p.id==='size'),'Numbers are ordinary characters in name similarity, not a package veto');
 assert.equal(ctx.scanMatchProduct('テスト読み取り名','store'),'alias');
 assert.ok(ctx.registrationCandidates('テスト読み取り名').some(p=>p.id==='alias'));
 assert.doesNotMatch(app,/\bscanSimilarProducts\b/);
 console.log('Unified candidate ranking preserves folded matches and exact-only automatic matching: OK');
}

// Manual product registration and record creation use the same durable queue.
{
 const existing={product_id:'existing',name:'牛乳'},doc={queue:[]};
 const context=vm.createContext({window:{KurashiProductPackage:{infer:()=>({quantity:100,unit:'g'})}},
  confirmedProductId:id=>id,project:doc=>({products:[existing,...doc.queue.map(op=>({product_id:op.clientId,name:op.name}))]}),
  makeProductOperation:(action,payload,doc)=>({kind:'product-create',clientId:'local-'+doc.queue.length,...payload})});
 vm.runInContext(inputCode,context);
 context.storeNameKey=context.window.KurashiInputValidation.nameKey;
 vm.runInContext(live.slice(live.indexOf('function prepareManualRecordProducts('),live.indexOf('function makeRecordDraft(')),context);
 const input={record_type:'receipt',manual_products:true,items:[{product_name:'牛乳',quantity:1,line_total_tax_included:200},{product_name:'新商品100g',quantity:2,line_total_tax_included:300},{product_name:'新商品100g',quantity:1,line_total_tax_included:150}]};
 const prepared=context.prepareManualRecordProducts(input,doc);
 assert.equal(doc.queue.length,1);assert.equal(doc.queue[0].package_quantity,100);
 assert.equal(prepared.items[0].linked_product_id,'existing');assert.equal(prepared.items[1].linked_product_id,prepared.items[2].linked_product_id);
 assert.ok(prepared.items.every(row=>!row.raw_name&&!('non_ocr_name' in row)&&!('product_name' in row)));
 assert.equal(context.prepareManualRecordProducts({record_type:'price_tag'},doc).record_type,'price_tag');
 assert.throws(()=>context.prepareManualRecordProducts({record_type:'price_tag',manual_products:true,items:input.items},doc));
 assert.match(live,/const prepared=prepareManualRecordProducts\(input,doc\);\s*const op=makeRecordDraft\(prepared,doc,chainId\);/);
 console.log('Manual product queue preparation: OK');
}


// Transport regression: GAS doGet returns POST_ONLY. A cache-busting retry
// must retain the exact immutable envelope, and must never loop indefinitely.
{
 const endpoint='https://script.google.com/macros/s/test/exec';
 const start=live.indexOf(' async function request(action,'),end=live.indexOf(' // If another device has left a prepared operation',start);
 assert.ok(start>=0&&end>start);
 const code=live.slice(start,end);
 async function transport(responses,action='bootstrap',payload={},id=null,cursor=null,validationVersion=null){
  const calls=[];
  const ctx=vm.createContext({ENDPOINT:endpoint,uid:()=>'unique-retry',AbortController,
   setTimeout,clearTimeout,fetch:async(url,options)=>{
    calls.push({url,method:options.method,cache:options.cache,body:options.body});
    const result=responses.shift();
    if(!result)throw Error('unexpected extra retry');
    if(result.transportError)throw Error(result.transportError);
    return {ok:true,text:async()=>JSON.stringify(result)};
   }});
  vm.runInContext(code,ctx);
  return {calls,result:ctx.request(action,payload,id,cursor,validationVersion)};
 }
 const rejection={ok:false,error:{code:'POST_ONLY',message:'POSTのみ利用できます'}};
 const success={ok:true,data:{status:'ready'}};
 const read=await transport([rejection,success]);
 assert.equal((await read.result).status,'ready');
 assert.equal(read.calls.length,2);
 assert.equal(read.calls[0].url,endpoint);
 assert.equal(read.calls[1].url,endpoint+'?kurashi_retry=unique-retry');
 assert.ok(read.calls.every(x=>x.method==='POST'&&x.cache==='no-store'));
 assert.equal(read.calls[0].body,read.calls[1].body);
 const write=await transport([rejection,success],'item.update',{household_item_id:'item-1',version:2,in_stock:true},'op-unchanged',{generation_id:'g',sequence_no:8});
 assert.equal((await write.result).status,'ready');
 assert.equal(write.calls[0].body,write.calls[1].body);
 assert.equal(JSON.parse(write.calls[1].body).operation_id,'op-unchanged');
 assert.equal(JSON.parse(write.calls[1].body).product_validation_version,undefined);
 const newProduct=await transport([rejection,success],'product.create',{name:'商品'},'op-new-product',null,1);
 await newProduct.result;
 assert.equal(newProduct.calls[0].body,newProduct.calls[1].body);
 assert.equal(JSON.parse(newProduct.calls[1].body).product_validation_version,1);
 assert.equal(JSON.parse(write.calls[1].body).sync_cursor.sequence_no,8);
 const failed=await transport([rejection,rejection]);
 await assert.rejects(failed.result,e=>e.code==='POST_ONLY');
 assert.equal(failed.calls.length,2,'Only one retry on POST_ONLY');
 const other=await transport([{ok:false,error:{code:'BAD_REQUEST',message:'invalid'}}]);
 await assert.rejects(other.result,e=>e.code==='BAD_REQUEST');
 assert.equal(other.calls.length,1,'Other errors retain existing handling');
 const network=await transport([{transportError:'Load failed'},success],'sync.snapshot.page',{table:'household_items'});
 assert.equal((await network.result).status,'ready');assert.equal(network.calls.length,2);
 assert.equal(network.calls[0].body,network.calls[1].body);
 const repeated=await transport([{transportError:'Load failed'},{transportError:'Load failed'}],'sync.delta',{});
 await assert.rejects(repeated.result,/Load failed/);assert.equal(repeated.calls.length,2);
 const uncertain=await transport([{transportError:'Load failed'}],'item.update',{name:'test'},'op-network-uncertain');
 await assert.rejects(uncertain.result,/Load failed/);assert.equal(uncertain.calls.length,1,'Uncertain writes use durable retry path, not read retry');
 assert.equal(JSON.parse(read.calls[0].body).compact_snapshot,true);
 console.log('POST_ONLY and read transport recovery: fresh URL, unchanged operation ID, bounded retry OK');
}

// New daily-item registration returns to the list; editing preserves its origin.
{
 const calls=[],ctx=vm.createContext({liveMode:true,ownerPayload:()=>({}),page:'add',selected:null,items:[{id:'new',name:'洗剤',inStock:false}],openSwipeId:null,editReturnPage:'compare',window:{KurashiLive:{save:async()=>({household_item_id:'local-new'}),resolveHouseholdItemId:()=> 'new'}},document:{getElementById:()=>null},fieldNotice:()=>{throw Error('save failed')},revealItem:(item,options)=>calls.push([item.id,options.keepFilters,options.offerProduct]),current:()=>({id:'new',version:1}),render:()=>calls.push('render')});
 vm.runInContext(app.slice(app.indexOf('function commitItem('),app.indexOf('// 入力欄自体は再作成しない。')),ctx);
 ctx.commitItem('洗剤');await Promise.resolve();await Promise.resolve();
 assert.deepEqual(calls,[['new',true,true]]);
 ctx.page='edit';ctx.commitItem('洗剤');await Promise.resolve();await Promise.resolve();
 assert.equal(ctx.page,'compare');assert.equal(calls.at(-1),'render');
 const shown=[], row={classList:{add:name=>shown.push(name)}};
 const list=vm.createContext({duplicateItemId:null,selected:null,query:'洗剤',onlyOut:true,page:'add',openSwipeId:null,document:{querySelector:()=>row},norm:v=>v,householdMatches:(i,q)=>i.name.includes(q),persist:()=>{},render:()=>{},scrollNewItemIfOffscreen:id=>shown.push(id),enqueueActionSnackbar:o=>shown.push(o.kind)});
 vm.runInContext(app.slice(app.indexOf('function revealItem('),app.indexOf('// A duplicate warning')),list);
 list.revealItem({id:'new',name:'洗剤',inStock:false},{keepFilters:true,offerProduct:true});
 assert.equal(list.page,'list');assert.equal(list.query,'洗剤');assert.equal(list.onlyOut,true);assert.deepEqual(shown,['new','just-added','new-item']);
 list.revealItem({id:'other',name:'歯ブラシ',inStock:true},{keepFilters:true});
 assert.equal(list.query,'');assert.equal(list.onlyOut,false);
 console.log('New household item list reveal and product entry: OK');
}

 // All three action snackbar kinds use the same scroll dismissal logic.
 {
  const target={closest:()=>null},inside={closest:()=>true};
  const ctx=vm.createContext({activeActionSnack:null,actionSnackScrollIntent:null,dismissActionSnackbar:()=>{ctx.activeActionSnack=null;ctx.actionSnackScrollIntent=null;}});
  vm.runInContext(app.slice(app.indexOf('function noteActionSnackbarScroll('),app.indexOf('function enqueueActionSnackbar(')),ctx);
  for(const kind of ['new-item','household','stock']){
   ctx.activeActionSnack={kind};
   ctx.handleActionSnackbarScroll({target});assert.equal(ctx.activeActionSnack.kind,kind);
   ctx.noteActionSnackbarScroll({type:'touchmove',target:inside});
   ctx.handleActionSnackbarScroll({target});assert.equal(ctx.activeActionSnack.kind,kind);
   ctx.noteActionSnackbarScroll({type:'touchmove',target});
   ctx.handleActionSnackbarScroll({target});assert.equal(ctx.activeActionSnack,null);
  }
  ctx.activeActionSnack={kind:'new-item'};
  ctx.noteActionSnackbarScroll({type:'wheel',target});
  ctx.activeActionSnack={kind:'stock'};
  ctx.handleActionSnackbarScroll({target});assert.equal(ctx.activeActionSnack.kind,'stock','old scroll intent cannot dismiss a new notification');
  ctx.noteActionSnackbarScroll({type:'keydown',key:'ArrowDown',target});
  ctx.handleActionSnackbarScroll({target});assert.equal(ctx.activeActionSnack,null);
  console.log('Common snackbar: user scroll dismissal, auto scroll and stale gesture protection OK');
 }

 // Per-product cache: changing one purchase preserves the other product's
 // computed minima, while re-linking or deleting rows invalidates both sides.
 {
  const code=app.slice(app.indexOf('const recordJoin='),app.indexOf('function chainMinimaFromRows('));
  const end=app.indexOf('\n}',app.indexOf('function chainMinimaFromRows('))+2;
  const core=app.slice(app.indexOf('function chainMinimaFromRows('),end);
  const ctx=vm.createContext({liveMode:true,liveRecords:{records:[],record_items:[]},allPreviewRecords:()=>ctx.liveRecords.records,allPreviewItems:()=>ctx.liveRecords.record_items,window:{},localStorage:{}});
  vm.runInContext(code+core,ctx);
  const records=[{record_id:'r',record_type:'receipt',record_date:'2026-12-01',chain_id:'c'}];
  const rows=[{record_item_id:'a',record_id:'r',linked_product_id:'p',quantity:1,line_total_tax_included:100},{record_item_id:'b',record_id:'r',linked_product_id:'q',quantity:1,line_total_tax_included:200}];
  const today=new Date('2026-12-08T12:00:00');
  const update=details=>{ctx.liveRecords={records,record_items:details};return ctx.refreshPriceHistoryCache(records,details)};
  const min=id=>ctx.chainMinima(id,'1y',records,ctx.liveRecords.record_items,today);
  update(rows);const p=min('p'),q=min('q');assert.equal(p[0].price,100);assert.equal(q[0].price,200);
  assert.equal(update(rows.map(r=>({...r,product_name_candidate:'ignored'}))),false);assert.equal(min('p'),p);
  assert.equal(update([{...rows[0],line_total_tax_included:150},rows[1]]),true);assert.equal(min('p')[0].price,150);assert.equal(min('q'),q);
  update([{...rows[0],linked_product_id:'q'},rows[1]]);assert.equal(min('p').length,0);assert.equal(min('q')[0].price,100);
  update([]);assert.equal(min('q').length,0);
  console.log('Per-product price history cache: unaffected minima retained, relink and deletion invalidation OK');
 }
