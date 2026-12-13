import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {JSDOM} from 'jsdom';
import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';

const setup=readFileSync(new URL('../gas/Setup.gs',import.meta.url),'utf8');
const api=readFileSync(new URL('../gas/Api.gs',import.meta.url),'utf8');
const client=readFileSync(new URL('../live-client.js',import.meta.url),'utf8');
const inputCode=readFileSync(new URL('../input-validation.js',import.meta.url),'utf8');
const packageCode=readFileSync(new URL('../product-package.js',import.meta.url),'utf8');
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const validator=readFileSync(new URL('../receipt-validation.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
// This must parse as a real stylesheet. Plain string matching missed a malformed
// CSS // comment that swallowed the entire position:fixed rule on iPhone.
const floatingCssDom=new JSDOM('<!doctype html><style>'+css+'</style><div class="ui-floating-action"><button class="tertiary ui-floating-action-button">写真を確認</button></div>');
const actualFloating=floatingCssDom.window.document.querySelector('.ui-floating-action');
const actualFloatingStyle=floatingCssDom.window.getComputedStyle(actualFloating);
assert.equal(actualFloatingStyle.position,'fixed','browser stylesheet parser retains fixed photo button');
assert.equal(actualFloatingStyle.zIndex,'20','fixed photo button stays above the page content');
assert.match(actualFloatingStyle.bottom,/16px/,'fixed photo button is anchored to the viewport bottom');
floatingCssDom.window.close();
const pickerMarkup=[...html.matchAll(/<input id="(?:receipt-source-picker|scan-add-picker)"[^>]*>/g)]
 .map(match=>match[0]).join('');
assert.equal((pickerMarkup.match(/type="file"/g)||[]).length,2,
 'DOM tests must mirror the real iPhone photo input elements from index.html');
const reviewModel=readFileSync(new URL('../receipt-review-model.js',import.meta.url),'utf8');
const schema=vm.runInNewContext(setup+'; KURASHI_NEW_SCHEMA',{});

const schemaV2=vm.runInNewContext(setup+'; KURASHI_SCHEMA_V2',{});
function fixture(code,version=2) {
  const db=Object.fromEntries(Object.entries(version===2?schemaV2:schema).map(([name,heads])=>[name,[Array.from(heads)]]));
  db.households.push(['household-one','くらしストック',1,'']);
  if(version===1)db.categories.push([0,'食品・飲料',1],[1,'キッチン',3],[2,'洗面・風呂',4],[3,'洗濯・掃除',5],[4,'その他',6],[5,'調味料',2]);
  let uuid=0,locked=false,failAfterWrites=null,failAfterSheet='household_items';
  const sheet=name=>({
    getLastRow:()=>db[name].length,
    getLastColumn:()=>Math.max(...db[name].map(row=>row.length)),
    getMaxColumns:()=>Math.max(26,...db[name].map(row=>row.length)),
    getRange:(start,col,count,width)=>({
      getValues:()=>Array.from({length:count},(_,i)=>Array.from(
        {length:width},(_,j)=>db[name][start+i-1]?.[col+j-1]??'')),
      setNumberFormat:format=>assert.equal(format,'@'),
      setValues:matrix=>matrix.forEach((row,i)=>{
        if(name===failAfterSheet&&failAfterWrites!==null){
          if(failAfterWrites===0){
            failAfterWrites=null;
            throw Error('SIMULATED_PARTIAL_SHEET_FAILURE');
          }
          failAfterWrites--;
        }
        const position=start+i-1,existing=db[name][position]||Array(db[name][0].length).fill('');
        row.forEach((v,j)=>{existing[col+j-1]=v});db[name][position]=existing;
      })
    })
  });
  const props={
    SPREADSHEET_ID:'new-book',
    KURASHI_NEW_WORKBOOK_ID:'new-book',
    KURASHI_SCHEMA_VERSION:String(version),
    GOOGLE_CLIENT_ID:'client-id',
    HOUSEHOLD_MEMBER_EMAILS:'a@example.com,b@example.com'
  };
  const context=vm.createContext({
    SpreadsheetApp:{openById:id=>{assert.equal(id,'new-book');return {
      getSheetByName:name=>db[name]?sheet(name):null,getSpreadsheetTimeZone:()=> 'Asia/Tokyo'
    }}},
    LockService:{getScriptLock:()=>({
      tryLock:()=>!locked&&(locked=true),releaseLock:()=>{locked=false}
    })},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props[key]??'',setProperty:(key,value)=>{props[key]=value}})},
    Utilities:{formatDate:(date,zone,format)=>{assert.equal(zone,'Asia/Tokyo');assert.equal(format,'yyyy-MM-dd');return new Date(date.getTime()+9*3600000).toISOString().slice(0,10)},getUuid:()=>String(++uuid).padStart(6,'0'),
      DigestAlgorithm:{SHA_256:1},
      computeDigest:(_,text)=>Array.from(text).map(c=>c.charCodeAt(0)&255)},
    UrlFetchApp:{fetch:()=>({
      getResponseCode:()=>200,
      getContentText:()=>JSON.stringify({
        aud:'client-id',iss:'https://accounts.google.com',
        sub:'123456789012345678901',email:'a@example.com',email_verified:'true',
        exp:Math.floor(Date.now()/1000)+300
      })
    })},
    ContentService:{MimeType:{JSON:1},
      createTextOutput:text=>({setMimeType:()=>({text})})}
  });
  vm.runInContext(setup+'\n'+code,context);
  return {db,failItemWriteAfter(n){failAfterSheet='household_items';failAfterWrites=n},failProductWriteAfter(n){failAfterSheet='products';failAfterWrites=n},failRecordItemWriteAfter(n){failAfterSheet='record_items';failAfterWrites=n},failRecordWriteAfter(n){failAfterSheet='records';failAfterWrites=n},
    failStoreWriteAfter(n){failAfterSheet='retail_chains';failAfterWrites=n},call:(action,payload={},operation_id=null,id_token='',requestFields=null)=>{
    const req={action,payload,id_token,...(operation_id?{operation_id}:{}),...(requestFields??(version===2?{client_schema_version:2,schema_version:2}:{}))};
    return JSON.parse(context.doPost({postData:{contents:JSON.stringify(req)}}).text);
  }};
}

// Exercise real v2 API and retained v1 operation journal, not just the migration projection.
const v2=fixture(api,2);
assert.equal(Object.keys(schemaV2).length,9);
assert.equal(Object.values(schemaV2).reduce((n,h)=>n+h.length,0),76);
assert.equal(v2.call('bootstrap',{},null,'',{}).error.code,'SCHEMA_CLIENT_UPDATE_REQUIRED');
let initialV2=v2.call('bootstrap');
assert.equal(initialV2.ok,true,JSON.stringify(initialV2));
assert.equal(initialV2.data.schema_version,2);
assert.equal(Object.hasOwn(initialV2.data,'categories'),false);
const firstV2=v2.call('item.create',{name:'袋 ／ 野菜用'},'op-v2-create-item-123456789');
assert.equal(firstV2.ok,true,JSON.stringify(firstV2));
const vi=firstV2.data.entity;
assert.equal(vi.name,'袋 ／ 野菜用');
for(const key of ['category_id','sub_name','normalized_name'])assert.equal(Object.hasOwn(vi,key),false);
assert.equal(v2.call('item.create',{name:'袋 ／ 野菜用'},'op-v2-create-item-123456789').data.entity.household_item_id,vi.household_item_id);
assert.equal(v2.call('item.create',{name:'袋 / 野菜用'},'op-v2-create-dupe-123456789').error.code,'DUPLICATE');
const secondV2=v2.call('item.create',{name:'牛乳'},'op-v2-create-second-1234567').data.entity;
assert.equal(v2.call('item.update',{household_item_id:vi.household_item_id,name:'保存袋',version:1},'op-v2-rename-item-123456789').ok,true);
assert.equal(v2.call('item.update',{household_item_id:vi.household_item_id,in_stock:true,version:2},'op-v2-stock-item-1234567890').ok,true);
assert.equal(v2.call('item.reorder',{household_item_ids:[secondV2.household_item_id,vi.household_item_id],versions:[1,3]},'op-v2-reorder-items-1234567').ok,true);
const v2ProductPayload={name:'商品Ａ',package_quantity:100,package_unit:'g',household_item_id:vi.household_item_id};
const v2Product=v2.call('product.create',v2ProductPayload,'op-v2-product-create-123456').data.entity;
assert.equal(Object.hasOwn(v2Product,'normalized_name'),false);
assert.equal(v2.call('product.create',{...v2ProductPayload,name:'商品a'},'op-v2-product-duplicate-123').error.code,'DUPLICATE');
// Product rule version travels outside the immutable operation payload.
{
 const strictFixture=fixture(api,2),fields={client_schema_version:2,schema_version:2,product_validation_version:1};
 const legacy={name:'ＭＩＬＫ',package_quantity:1000,package_unit:'mL',household_item_id:null};
 const first=strictFixture.call('product.create',legacy,'op-strict-first-123456789','',fields);
 assert.equal(first.ok,true);
 assert.equal(strictFixture.call('product.create',{...legacy,name:'milk',package_quantity:1,package_unit:'L'},'op-strict-dupe-123456789','',fields).error.code,'DUPLICATE');
 assert.equal(strictFixture.call('product.create',{...legacy,name:'large',package_quantity:100001},'op-strict-max-123456789','',fields).error.code,'BAD_REQUEST');
 assert.equal(strictFixture.call('product.create',{...legacy,name:'precision',package_quantity:1.0001},'op-strict-precision-123456789','',fields).error.code,'BAD_REQUEST');
 const old={...legacy,name:'large',package_quantity:100001};
 const oldResult=strictFixture.call('product.create',old,'op-legacy-large-123456789');
 assert.equal(oldResult.ok,true,'Previously queued requests retain the old acceptance range');
 assert.equal(strictFixture.call('product.create',old,'op-legacy-large-123456789','',fields).data.entity.product_id,oldResult.data.entity.product_id,'Completed immutable operations replay before new validation');
}
const v2Store=v2.call('store.create',{name:'店舗Ａ'},'op-v2-store-create-12345678').data.entity;
assert.equal(Object.hasOwn(v2Store,'normalized_name'),false);
assert.equal(v2.call('store.rename',{chain_id:v2Store.chain_id,name:'店舗B',previous_name:'店舗Ａ'},'op-v2-store-rename-12345678').ok,true);
const oldPayload={name:'履歴の袋',sub_name:'保存用',category_id:1};
const oldOp='op-v1-completed-item-1234567';
const oldResult=JSON.stringify({status:'completed',action:'item.create',entity:{household_item_id:'item-legacy-123',household_id:'household-one',name:'履歴の袋',sub_name:'保存用',category_id:1,normalized_name:'履歴の袋',version:1},sequence_no:1});
const oldHash=Array.from(JSON.stringify({action:'item.create',payload:oldPayload})).map(c=>(c.charCodeAt(0)&255).toString(16).padStart(2,'0')).join('');
v2.db.processed_operations.push(['household-one',oldOp,oldHash,oldResult,'']);
const replay=v2.call('item.create',oldPayload,oldOp);
assert.equal(replay.ok,true,JSON.stringify(replay));
assert.equal(replay.data.entity.name,'履歴の袋 ／ 保存用');
assert.equal(Object.hasOwn(replay.data.entity,'sub_name'),false);
assert.equal(v2.db.processed_operations.at(-1)[3],oldResult);
const oldJournalLength=v2.db.processed_operations.length;
assert.equal(v2.call('item.create',{name:'旧操作',category_id:4},'op-v2-legacy-new-123456789').error.code,'SCHEMA_CLIENT_UPDATE_REQUIRED');
assert.equal(v2.call('item.create',{name:'旧端末'},'op-v2-stale-client-12345678','',{schema_version:1,client_schema_version:2}).error.code,'SCHEMA_CLIENT_UPDATE_REQUIRED');
assert.equal(v2.db.processed_operations.length,oldJournalLength);
const v2Snapshot=v2.call('bootstrap').data;
assert.ok(v2Snapshot.products.some(p=>p.product_id===v2Product.product_id&&p.household_item_id===vi.household_item_id));
console.log('Schema v2 API creates, edits, reorders and rejects stale clients: OK');

// Old trial sheet: reject missing columns without any read-side mutation.
const extensionFixture=fixture(api);
extensionFixture.db.record_items[0].splice(-2);
assert.equal(extensionFixture.call('bootstrap').error.code,'SCHEMA_ERROR');
assert.equal(extensionFixture.db.record_items[0].length,14);
const extraFixture=fixture(api);
extraFixture.db.products[0].push('legacy_column');
assert.equal(extraFixture.call('bootstrap').error.code,'SCHEMA_ERROR');
assert.equal(extraFixture.db.products[0].at(-1),'legacy_column');
const collisionFixture=fixture(api);
collisionFixture.db.record_items[0].splice(-2);
collisionFixture.db.record_items.push(Array(14).fill('').concat('existing data'));
assert.equal(collisionFixture.call('bootstrap').error.code,'SCHEMA_ERROR');
assert.equal(collisionFixture.db.record_items[0].length,14);
const packageModel=vm.createContext({});
vm.runInContext(packageCode,packageModel);
const pkg=packageModel.KurashiProductPackage;
assert.equal(pkg.candidate('商品',{packageQuantity:1440,packageUnit:'g'}).quantity,1440);
assert.equal(pkg.candidate('80GX18',{packageQuantity:1440,packageUnit:'g'}).quantity,1440);
assert.equal(pkg.assess('500g',{packageQuantity:600,packageUnit:'g'}).conflict,true);
assert.equal(pkg.assess('1kg',{packageQuantity:1000,packageUnit:'g'}).conflict,false);
const temp=fixture(api);
const aliasText=(f,line)=>line.non_ocr_name||line.raw_name||f.call('bootstrap').data.receipt_name_mappings.find(a=>
 a.receipt_name_id===line.receipt_name_id)?.ocr_name||'';

assert.equal(temp.call('bootstrap').ok,true,'initial anonymous read');
assert.equal(Object.hasOwn(temp.db,'users'),false,'retired user sheet is absent');
const create=temp.call('item.create',{name:'牛乳'},'op-create-abcdefghijklmn');
assert.equal(create.ok,true,'anonymous item create');
assert.equal(create.data.entity.in_stock,false,'new items initially not in stock');
const id=create.data.entity.household_item_id;
assert.equal(temp.call('item.create',{name:'牛乳'},'op-create-abcdefghijklmn').data.entity.household_item_id,id,'no duplicate replay');
assert.equal(temp.call('item.create',{name:'牛乳'},'op-other-abcdefghijklmn').error.code,'DUPLICATE','same name cannot be created again');
assert.equal(temp.call('item.create',{name:'牛乳'},'op-cross-cat-abcdefghijklmn').error.code,'DUPLICATE','same display name cannot repeat across categories');
const stockUpdate=temp.call('item.update',{household_item_id:id,version:1,in_stock:true},'op-stock-abcdefghijklmn');
if(!stockUpdate.ok)console.error('SCHEMA_NAME_DEBUG_STOCK',JSON.stringify(stockUpdate));
assert.equal(stockUpdate.ok,true,'anonymous stock update');
assert.equal(temp.call('bootstrap').data.household_items[0].in_stock,true,'shared read reflects stock');
assert.equal(temp.call('item.update',{household_item_id:id,version:1,in_stock:false},'op-stale-abcdefghijklmn').error.code,'VERSION_CONFLICT','old version rejected');
assert.equal(temp.db.household_items.length,2,'one item, not two');
assert.equal(temp.db.processed_operations.length,3,'two successful operations');


const legacyCategories=fixture(api);
legacyCategories.db.categories=[['category_id','name','fixed_order']];
assert.equal(legacyCategories.call('bootstrap').error.code,'SCHEMA_ERROR','v2 rejects retired active tables');
assert.equal(legacyCategories.db.categories.length,1,'bootstrap never mutates old tables');
const groupFixture=fixture(api);
assert.equal(Object.hasOwn(groupFixture.call('bootstrap').data,'categories'),false);
const vegetable=groupFixture.call('item.create',{name:'袋 ／ 野菜用'},
 'op-sub-vegetable-abcdefghijkl').data.entity;
const garbage=groupFixture.call('item.create',{name:'袋 ／ 生ごみ用'},
 'op-sub-garbage-abcdefghijkl').data.entity;
assert.notEqual(vegetable.household_item_id,garbage.household_item_id,'different sub-names remain separate items');
assert.equal(groupFixture.call('item.create',{name:'袋 ／ 野菜用'},
 'op-sub-duplicate-abcdefghijkl').error.code,'DUPLICATE','same category, name and sub-name cannot repeat');
assert.equal(groupFixture.call('item.update',{household_item_id:vegetable.household_item_id,
 version:1,in_stock:true},'op-sub-stock-abcdefghijkl').ok,true,
 'one child stock updates separately');
assert.equal(groupFixture.call('bootstrap').data.household_items.find(i=>
 i.household_item_id===garbage.household_item_id).in_stock,false,'sibling remains out of stock');
assert.equal(groupFixture.call('item.create',{name:'袋 ／ 野菜用'},'op-combined-label-abcdefghijkl').error.code,'DUPLICATE','legacy sub-name and combined display label agree');
const tiedProduct=groupFixture.call('product.create',{name:'野菜用保存袋50枚',
 package_quantity:50,package_unit:'枚',household_item_id:vegetable.household_item_id},
 'op-sub-product-abcdefghijkl');
assert.equal(tiedProduct.ok,true,'product links to individual sub-name item');
assert.equal(tiedProduct.data.entity.household_item_id,vegetable.household_item_id,
 'product must not link to a synthesized group');
assert.equal(groupFixture.call('item.update',{household_item_id:vegetable.household_item_id,
 version:2,name:'袋 ／ 食品保存用'},
 'op-sub-edit-abcdefghijkl').ok,true,'sub-name change preserves item ID');
assert.equal(groupFixture.call('bootstrap').data.products.find(p=>
 p.product_id===tiedProduct.data.entity.product_id).household_item_id,vegetable.household_item_id,
 'editing sub-name does not rewrite product ownership');
assert.equal(groupFixture.call('item.create',{name:'醤油'},
 'op-sub-seasoning-abcdefghijkl').ok,true,'seasoning category accepts items');
const ordinary=groupFixture.call('item.create',{name:'ラップ'},
 'op-sub-ordinary-abcdefghijkl').data.entity;
const groupRows=groupFixture.call('bootstrap').data.household_items;
const mixedOrder=[ordinary.household_item_id,vegetable.household_item_id,garbage.household_item_id,...groupRows.filter(x=>![ordinary.household_item_id,vegetable.household_item_id,garbage.household_item_id].includes(x.household_item_id)).map(x=>x.household_item_id)];
const mixedReorder=groupFixture.call('item.reorder',{
 household_item_ids:mixedOrder,
 versions:mixedOrder.map(itemId=>Number(groupRows.find(row=>row.household_item_id===itemId).version))
},'op-sub-mixed-reorder-abcdefghijkl');
assert.equal(mixedReorder.ok,true,'collapsed group members can be reordered alongside an ordinary item');
const reordered=groupFixture.call('bootstrap').data.household_items;
assert.deepEqual(mixedOrder.map(itemId=>Number(reordered.find(x=>x.household_item_id===itemId).sort_order)),
 [1,2,3,4],'reorder preserves complete household sequence');

assert.ok(!api.includes('kurashiAuthenticate_'),'unused Google authentication code is absent from v2 API');

assert.ok(!client.includes('authRequired'),'retired authentication mode is absent');
assert.ok(client.includes("document.addEventListener('DOMContentLoaded'"),'automatic initial load');
assert.ok(client.includes('kurashi-stock-operations-v1'),'durable IndexedDB queue');
assert.ok(!app.includes('Googleログイン一時停止中'),'Temporary auth mode does not display obsolete login-paused guidance');
assert.ok(!app.includes('Googleシートから読み込み'),'no manual reload button');


// Exercise real DOM stock buttons and IndexedDB persistence, not a mocked tap API.
const factory=new IDBFactory();
const sent=[];
let online=true,loseOneWriteResponse=false;
const getVersion=()=>Number(temp.call('bootstrap').data.household_items[0].version);
const getStock=()=>temp.call('bootstrap').data.household_items[0].in_stock;
const mockFetch=async(url,options)=>{
 assert.match(url,/^https:\/\/script\.google\.com\/macros\/s\//);
 const req=JSON.parse(options.body);sent.push(req);
 if(!online)throw Error('SIMULATED_OFFLINE');
 const response=temp.call(req.action,req.payload,req.operation_id,req.id_token,{client_schema_version:2,schema_version:2,...(req.product_validation_version===1?{product_validation_version:1}:{})});
 if(loseOneWriteResponse&&['item.update','item.reorder','product.reorder','record.create'].includes(req.action)){
  loseOneWriteResponse=false;
  throw Error('SIMULATED_RESPONSE_LOST_AFTER_COMMIT');
 }
 return {ok:true,text:async()=>JSON.stringify(response)};
};
function appSession(idbFactory=factory,fetcher=mockFetch){
 const dom=new JSDOM('<!doctype html><html lang="ja"><head></head><body><div id="app"></div>'+pickerMarkup+'</body></html>',{
  url:'https://tokky0117.github.io/household-pwa/previews/preview-v46-clean-base/',
  runScripts:'outside-only',pretendToBeVisual:true
 });
 Object.defineProperty(dom.window,'indexedDB',{configurable:true,value:idbFactory});
 Object.defineProperty(dom.window,'IDBKeyRange',{configurable:true,value:IDBKeyRange});
 dom.window.fetch=fetcher;dom.window.scrollTo=()=>{};
 dom.window.HTMLElement.prototype.scrollIntoView=()=>{}; // supported by iOS Safari, absent in jsdom
 dom.window.console=console;
 dom.window.eval(inputCode);
  dom.window.eval(packageCode);
 dom.window.eval(client);
 dom.window.eval(validator);
 dom.window.eval(reviewModel);
 dom.window.eval(app);
 dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded',{bubbles:true}));
 return dom;
}
// Build a simulated *PWA OCR result* for existing integration scenarios.
// This tests the production OCR -> ChatGPT-assist -> product/Sheets route
// without requiring real camera pixels in the jsdom runner.
function prepareOcrImport(session){
 const field=session.window.document.createElement('textarea');
 field.id='chatgpt-input';field.setAttribute('data-test-staging','true');
 session.window.document.body.appendChild(field);
}
async function completeOcrImport(session){
 if(!session.window.KurashiReceiptImport)session.window.eval(importer);
 const staged=session.window.document.querySelector('#chatgpt-input[data-test-staging]');
 if(!staged)throw Error('test OCR staging missing');
 const receipt=JSON.parse(staged.value);staged.remove();
 await waitFor(()=>session.window.KurashiLive.state().loaded,
  'OCR test loads the shared Sheets snapshot');
 const retail_chains=temp.call('bootstrap').data.retail_chains;
 const norm=s=>String(s||'').normalize('NFKC').trim().toLocaleLowerCase('ja');
 const knownStore=retail_chains.find(c=>{
  let aliases=[];
  try{aliases=JSON.parse(c.aliases||'[]')}catch(_){}
  return [c.canonical_name,...aliases].some(x=>norm(x)===norm(receipt.storeName));
 });
 const items=receipt.items.map((line,i)=>({
  name:String(line.name||''),ocrRawName:String(line.name||''),
  ocrRowId:'row-'+(i+1),quantity:line.quantity||1,
  quantityUncertain:line.quantity==null,amount:line.netAmount??'',
  productId:'',issues:[]
 }));
 const draft={source:'ocr',date:receipt.purchaseDate||'2026-10-14',
  chainId:knownStore?.chain_id||null,chainName:knownStore?'':receipt.storeName||'',
  rawStoreName:receipt.storeName||'',total:receipt.receiptTotal??null,items};
 await pause(100);
 await session.window.KurashiLive.saveReceiptDraft(draft);
 const persisted=await session.window.KurashiLive.loadReceiptDraft();
 assert.equal(persisted?.source,'ocr','test setup stored the PWA OCR draft');
 // Run the actual app's resume-from-IndexedDB action (no test-only app API).
 const resume=session.window.document.createElement('button');
 resume.dataset.act='resumeScanDraft';
 session.window.document.getElementById('app').append(resume);
 resume.click();
 try{
  await waitFor(()=>!!session.window.document.querySelector('[data-act="chatGptAssist"]'),
   'OCR draft restored into the production receipt review');
 }catch(e){
  const stored=await session.window.KurashiLive.loadReceiptDraft();
  throw Error('OCR resume failed: '+JSON.stringify({stored:stored?.source,
   page:session.window.document.getElementById('app')?.textContent.slice(0,170),
   status:session.window.KurashiLive.state().error}));
 }
 session.window.document.querySelector('[data-act="chatGptAssist"]').click();
 const assistant={version:'kurashi-receipt-assist-1',
  items:items.map((x,i)=>({rowId:x.ocrRowId,ocrName:x.ocrRawName,
   nameCandidate:receipt.items[i].nameCandidate??null}))};
 const input=session.window.document.getElementById('chatgpt-input');
 const importButton=session.window.document.querySelector('[data-act="chatGptImport"]');
 assert.equal(importButton.disabled,true,'Empty response cannot be imported');
 input.value='  ';input.dispatchEvent(new session.window.Event('input',{bubbles:true}));
 assert.equal(importButton.disabled,true,'Whitespace cannot be imported');
 input.value=JSON.stringify(assistant);input.dispatchEvent(new session.window.Event('input',{bubbles:true}));
 assert.equal(importButton.disabled,false,'Pasted response enables import');
 importButton.click();
 if(!session.window.document.getElementById('scanConfirmForm'))
  throw Error('OCR-bound import did not return: '+(session.window.document.getElementById('chatgpt-error')?.textContent||'no error message'))
}

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(test,description){
 const limit=Date.now()+7000;
 while(Date.now()<limit){if(test())return;await pause(12)}
 throw Error('Timeout: '+description);
}

// A stock tap must be visible while a slow background bootstrap is still unresolved.
{
 const server=fixture(api);
 const item=server.call('item.create',{name:'遅延検証'},'op-slow-read-stock-seed-12345678').data.entity;
 let release=null,hold=false;
 const phone=appSession(new IDBFactory(),async(url,options)=>{
  const req=JSON.parse(options.body);
  const response=server.call(req.action,req.payload,req.operation_id,req.id_token);
  if(req.action==='bootstrap'&&hold)await new Promise(resolve=>{release=resolve;});
  return {ok:true,text:async()=>JSON.stringify(response)};
 });
 try{
  await waitFor(()=>phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().busy,'slow bootstrap fixture ready');
  const button=phone.window.document.querySelector('[data-stock="'+item.household_item_id+'"]');
  const before=button.getAttribute('aria-pressed');
  hold=true;const pending=phone.window.KurashiLive.load();
  await waitFor(()=>!!release,'background request is held');
  button.click();
  const start=Date.now();
  await waitFor(()=>button.getAttribute('aria-pressed')!==before,'stock changes before network response');
  assert.ok(Date.now()-start<1000,'local stock response within one second in simulated browser');
  assert.equal(phone.window.KurashiLive.state().queued,1);
  hold=false;release();await pending;
  await waitFor(()=>phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'slow bootstrap stock flush');
 }finally{hold=false;release?.();phone.window.close();}
}
// Read-only resume refresh and Safari AbortError must agree in header/settings.
{
 let releaseRead=null,abortRead=false;
 const phone=appSession(new IDBFactory(),async(url,options)=>{
  const req=JSON.parse(options.body);
  if(req.action==='bootstrap'&&abortRead)throw new DOMException('The operation was aborted','AbortError');
  if(req.action==='bootstrap'&&releaseRead)await releaseRead.promise;
  return mockFetch(url,options);
 });
 await waitFor(()=>phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().busy,'resume regression ready');
 phone.window.document.querySelector('[data-tab="settings"]').click();
 assert.ok(phone.window.document.querySelector('.header-sync'),'header visible by default');
 const toggle=phone.window.document.querySelector('#show-sync-status');
 assert.ok(toggle&&toggle.checked);
 toggle.click();
 assert.equal(phone.window.document.querySelector('.header-sync'),null);
 toggle.click();
 assert.equal(phone.window.document.querySelector('.header-sync')?.getAttribute('aria-label'),'同期済み');
 let release;
 releaseRead={promise:new Promise(resolve=>{release=resolve;})};
 const loading=phone.window.KurashiLive.load();
 await waitFor(()=>phone.window.KurashiLive.state().busy,'resume read in progress');
 assert.equal(phone.window.document.querySelector('.header-sync')?.getAttribute('aria-label'),'同期中・同期待ち');
 assert.equal(phone.window.document.querySelector('#settings-sync-status')?.textContent,'同期中…');
 release();releaseRead=null;await loading;
 assert.equal(phone.window.document.querySelector('#settings-sync-status')?.textContent,'未反映の操作なし');
 abortRead=true;assert.equal(await phone.window.KurashiLive.load(),false);
 assert.match(phone.window.KurashiLive.state().error,/通信が中断/);
 assert.equal(phone.window.document.querySelector('#settings-sync-status')?.textContent,'同期できません');
 assert.equal(phone.window.document.querySelector('.header-sync')?.getAttribute('aria-label'),'同期中・同期待ち');
 assert.match(phone.window.document.querySelector('.settings-sync-note')?.textContent,/再試行/);
 abortRead=false;assert.equal(await phone.window.KurashiLive.retry(),true);
 assert.equal(phone.window.document.querySelector('.header-sync')?.getAttribute('aria-label'),'同期済み');
 phone.window.document.querySelector('#show-sync-status').click();
 assert.equal(phone.window.document.querySelector('.header-sync'),null);
 assert.equal(phone.window.document.querySelector('.tab-sync-warning').hidden,true);
 phone.window.close();
}

 // Exercise retry from a device with a durable operation held by a server fault,
 // and bootstrap recovery from a separate device without a pending local queue.
{
 const syncServer=fixture(api);
 const seed=syncServer.call('item.create',{name:'同期検証'},'op-sync-retry-seed-123456789').data.entity;
 let refuse=true;
 const requests=[];
 const fetcher=async(url,options)=>{
  const req=JSON.parse(options.body);requests.push(req);
  const data=refuse&&req.action==='item.update'
   ?{ok:false,error:{code:'RECOVERY_CONFLICT',message:'保存途中の行内容が一致しません'}}
   :syncServer.call(req.action,req.payload,req.operation_id,req.id_token);
  return {ok:true,text:async()=>JSON.stringify(data)};
 };
 const phone=appSession(new IDBFactory(),fetcher);
 try{
  await waitFor(()=>phone.window.KurashiLive.state().loaded,'retry test initial snapshot');
  await phone.window.KurashiLive.toggleStock(seed.household_item_id);
  await waitFor(()=>phone.window.KurashiLive.state().blocked&&!phone.window.KurashiLive.state().syncing,'retry test durable hold');
  assert.equal(phone.window.KurashiLive.state().canRetry,true);
  const first=requests.find(x=>x.action==='item.update');
  assert.ok(first);
  assert.equal(phone.window.KurashiLive.state().queued,1);
  assert.equal(phone.window.document.querySelector('.header-sync')?.classList.contains('is-error'),true);
  phone.window.document.querySelector('[data-tab="settings"]').click();
  phone.window.document.querySelector('#show-sync-status').click();
  assert.equal(phone.window.document.querySelector('.tab-sync-warning')?.hidden,false,'blocked operations show a settings badge when header disabled');
  refuse=false;
  await phone.window.KurashiLive.retry();
  await waitFor(()=>phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'retry test queue drained');
  const attempts=requests.filter(x=>x.action==='item.update');
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[1],attempts[0],'manual retry preserves operation ID and request payload');
  assert.equal(syncServer.db.processed_operations.filter(r=>r[1]===first.operation_id).length,1);
 }finally{phone.window.close()}
 const another=syncServer.call('item.create',{name:'同期検証2'},'op-sync-retry-second-123456789').data.entity;
 const old=syncServer.call('bootstrap').data.household_items;
 const payload={household_item_ids:[another.household_item_id,seed.household_item_id],versions:[another,old.find(x=>x.household_item_id===seed.household_item_id)].map(x=>Number(x.version))};
 syncServer.failItemWriteAfter(1);
 assert.equal(syncServer.call('item.reorder',payload,'op-sync-retry-reorder-123456789').ok,false);
 const beforeActions=requests.length;
 const second=appSession(new IDBFactory(),fetcher);
 try{
  await waitFor(()=>second.window.KurashiLive.state().loaded&&!second.window.KurashiLive.state().busy,'separate device automatically recovers server journal');
  assert.ok(requests.slice(beforeActions).some(x=>x.action==='sync.recover'));
  assert.equal(second.window.KurashiLive.state().queued,0);
  assert.equal(syncServer.call('bootstrap').ok,true);
 }finally{second.window.close()}
}

const v2Sent=[],v2Factory=new IDBFactory();
const v2Fetch=async(url,options)=>{
 const req=JSON.parse(options.body);v2Sent.push(req);
 const response=v2.call(req.action,req.payload,req.operation_id,req.id_token,{schema_version:req.schema_version,client_schema_version:req.client_schema_version});
 return {ok:true,text:async()=>JSON.stringify(response)};
};
const v2Session=appSession(v2Factory,v2Fetch);
await waitFor(()=>v2Session.window.KurashiLive.state().loaded,'v2 bootstrap');
const v2Local=await v2Session.window.KurashiLive.save('item.create',{name:'端末追加 ／ 試験'});
await waitFor(()=>v2Session.window.KurashiLive.state().queued===0,'v2 create queue drained');
assert.deepEqual(v2Sent.find(req=>req.action==='item.create').payload,{name:'端末追加 ／ 試験'});
const v2Saved=v2.call('bootstrap').data.household_items.find(x=>x.name==='端末追加 ／ 試験');
assert.ok(v2Saved);
await v2Session.window.KurashiLive.save('item.update',{household_item_id:v2Saved.household_item_id,name:'端末更新',version:v2Saved.version});
await waitFor(()=>v2Session.window.KurashiLive.state().queued===0,'v2 edit queue drained');
assert.ok(v2.call('bootstrap').data.household_items.some(x=>x.name==='端末更新'));
const v2Ids=v2.call('bootstrap').data.household_items.slice().reverse().map(x=>x.household_item_id);
await v2Session.window.KurashiLive.reorderItems(v2Ids);
await waitFor(()=>v2Session.window.KurashiLive.state().queued===0,'v2 reorder queue drained');
assert.equal(Object.hasOwn(v2Sent.find(req=>req.action==='item.reorder').payload,'category_id'),false);
assert.equal(v2Sent.find(req=>req.action==='item.reorder').schema_version,2);
v2Session.window.close();
const v2Restart=appSession(v2Factory,v2Fetch);
await waitFor(()=>v2Restart.window.KurashiLive.state().loaded,'v2 IndexedDB reopen');
assert.equal(v2Restart.window.KurashiLive.state().queued,0);
v2Restart.window.close();
console.log('Schema v2 client durable queue and IndexedDB reload: OK');

async function openSavedEdit(session,description){
 session.window.document.querySelector('[data-act="recordEdit"]').click();
 await waitFor(()=>!!session.window.document.querySelector('#scanConfirmForm')||
  !!session.window.document.querySelector('[data-dialog="confirmReplaceDraft"]'),
  description+' entry');
 const confirmation=session.window.document.querySelector('[data-dialog="confirmReplaceDraft"]');
 if(confirmation){
  assert.equal(session.window.document.querySelector('.dialog-description').textContent.trim(),
   '以前の下書きは破棄されます。');
  confirmation.click();
 }
 await waitFor(()=>!!session.window.document.querySelector('#scanConfirmForm'),description+' form');
 return session.window.document.querySelector('#scanConfirmForm');
}
const pill=dom=>dom.window.document.querySelector('[data-stock="'+id+'"] .stock-pill')?.textContent;
const clickStock=dom=>{
 const button=dom.window.document.querySelector('[data-stock="'+id+'"]');
 assert.ok(button,'stock button present in rendered v46 UI');
 button.click();
};
let a=appSession();
await waitFor(()=>a.window.KurashiLive.state().loaded&&pill(a)==='あり','first Sheets bootstrap');
assert.equal(a.window.document.querySelector('[data-act="copyList"]'),null,
 'the inventory header no longer exposes the removed copy action');
assert.equal(a.window.document.querySelector('.list-help'),null,'inventory help is removed');
assert.ok(a.window.document.querySelector('.head-scroll-top'),'shared header has scroll-to-top action');
assert.ok(a.window.document.querySelector('.header-sync'),'header sync defaults on');
// Each offline tap saves to IndexedDB and flips the same DOM button immediately.
online=false;
const sameStockButton=a.window.document.querySelector('[data-stock="'+id+'"]');
const originalPriceNode=a.window.document.querySelector('[data-item-id="'+id+'"] .list-prices')?.firstElementChild;
clickStock(a);
await waitFor(()=>pill(a)==='なし'&&a.window.KurashiLive.state().queued===1,
 'first tap persists, updates visible stock');
assert.equal(a.window.document.querySelector('[data-item-id="'+id+'"] .list-prices')?.firstElementChild,originalPriceNode,'stock-only notifications preserve price DOM');
clickStock(a);
await waitFor(()=>pill(a)==='あり'&&a.window.KurashiLive.state().queued===0,
 'second tap cancels the unsent stock change');
// Multiple rapid taps should retain only the final durable stock state.
for(let i=0;i<5;i++){
 clickStock(a);
 await waitFor(()=>pill(a)===(i%2===0?'なし':'あり'),
  'rapid stock tap '+(i+1)+' updates immediately');
}
assert.equal(a.window.KurashiLive.state().queued,1,
 'five rapid taps create one pending state, not five network requests');
clickStock(a);
await waitFor(()=>pill(a)==='あり'&&a.window.KurashiLive.state().queued===0,
 'last tap restores original stock without any server operation');
// An exposed Notes-style swipe card is dimmed and must not toggle stock.
a.window.eval('setOpenSwipe('+JSON.stringify(id)+')');
const exposedRow=a.window.document.querySelector('[data-item-id="'+id+'"]');
assert.ok(exposedRow.classList.contains('swipe-open'),'item swipe is revealed');
const exposedFront=exposedRow.querySelector('.swipe-front');
assert.equal(exposedFront.hasAttribute('inert'),true,'revealed front is inert');
assert.equal(exposedFront.getAttribute('aria-hidden'),'true','revealed front is inaccessible to screen readers');
assert.equal(exposedRow.querySelector('[data-stock]').tabIndex,-1,'stock cannot receive focus while revealed');
assert.equal(exposedRow.querySelector('[data-list-edit]').tabIndex,0,'editing action remains keyboard reachable');
const beforeSwipeClick=a.window.KurashiLive.state().queued;
clickStock(a);
assert.equal(a.window.KurashiLive.state().queued,beforeSwipeClick,
 'tapping exposed inventory control does not enqueue a stock toggle');
assert.equal(pill(a),'あり','tapping exposed stock keeps current value');
assert.equal(exposedRow.classList.contains('swipe-open'),false,
 'tapping the exposed stock area dismisses its actions');
assert.equal(exposedFront.hasAttribute('inert'),false,'closing reretail_chains interactive front');
assert.equal(exposedRow.querySelector('[data-stock]').tabIndex,0,'closing reretail_chains stock focusability');
a.window.eval('setOpenSwipe('+JSON.stringify(id)+')');
exposedFront.click();
assert.equal(exposedRow.classList.contains('swipe-open'),false,'tapping blank exposed front also closes');
a.window.eval('setOpenSwipe('+JSON.stringify(id)+')');
exposedRow.querySelector('[data-list-edit]').focus();
exposedRow.querySelector('[data-list-edit]').dispatchEvent(new a.window.KeyboardEvent('keydown',
 {key:'Escape',bubbles:true,cancelable:true}));
assert.equal(exposedRow.classList.contains('swipe-open'),false,'Escape closes swipe actions');
assert.equal(exposedFront.hasAttribute('inert'),false,'Escape reretail_chains front');
assert.equal(a.window.document.querySelector('[data-stock="'+id+'"]'),sameStockButton,
 'v46 stock button retains the same DOM node across repeated taps and network status');
assert.equal(getVersion(),2,'server unchanged during offline actions');
// A full rerender must preserve the inert state of an already opened swipe.
a.window.eval('setOpenSwipe('+JSON.stringify(id)+')');
a.window.eval('render()');
const refreshedRow=a.window.document.querySelector('[data-item-id="'+id+'"]');
assert.ok(refreshedRow.classList.contains('swipe-open')&&
 refreshedRow.querySelector('.swipe-front').hasAttribute('inert'),
 'rerendered open row retains its keyboard-safe state');
a.window.eval('setOpenSwipe(null)');
// A swipe-generated click is swallowed, while the very next physical edit tap works.
const sendPointer=(type,target,x)=>{const event=new a.window.Event(type,{bubbles:true,cancelable:true});
 Object.defineProperties(event,{pointerId:{value:73},pointerType:{value:'mouse'},button:{value:0},
 clientX:{value:x},clientY:{value:100}});
 target.dispatchEvent(event);
};
sendPointer('pointerdown',refreshedRow.querySelector('.swipe-front'),250);
sendPointer('pointermove',refreshedRow.querySelector('.swipe-front'),150);
sendPointer('pointerup',refreshedRow.querySelector('.swipe-front'),150);
assert.equal(refreshedRow.classList.contains('swipe-open'),true,'mouse left swipe reveals actions');
refreshedRow.querySelector('[data-stock]').dispatchEvent(new a.window.MouseEvent('click',
 {bubbles:true,cancelable:true,detail:1}));
assert.equal(refreshedRow.classList.contains('swipe-open'),true,'synthetic click does not collapse swipe');
assert.equal(a.window.KurashiLive.state().queued,beforeSwipeClick,'synthetic click does not alter stock');
const editAction=refreshedRow.querySelector('[data-list-edit]');
sendPointer('pointerdown',editAction,270);
editAction.dispatchEvent(new a.window.MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
assert.ok(a.window.document.querySelector('#itemForm')?.textContent.includes('変更を保存'),
 'the next physical tap immediately opens the real item editing form');
a.window.close();online=true;
// Fresh PWA process, same IndexedDB database: cancelled stock taps remain absent.
let b=appSession();
await waitFor(()=>b.window.KurashiLive.state().loaded&&
 b.window.KurashiLive.state().queued===0&&getVersion()===2&&pill(b)==='あり',
 'restarted PWA retains confirmed stock without redundant operations');
assert.equal(getStock(),true,'rapid toggles preserve the final in-stock state');
assert.equal(pill(b),'あり','DOM reflects the final stock state');
const history=temp.db.processed_operations.length;
// A single tap is locally durable immediately, but the network send waits for
// the 500 ms idle window. Other operations still use immediate flush.
await waitFor(()=>!b.window.KurashiLive.state().busy,'ready for debounce test');
loseOneWriteResponse=true;
clickStock(b);
await waitFor(()=>pill(b)==='なし'&&b.window.KurashiLive.state().queued===1,
 'stock state changes immediately before network debounce');
await pause(200);
assert.equal(getVersion(),2,'stock update is not sent after only 200ms');
assert.equal(temp.db.processed_operations.length,history,
 'short pause does not create an unnecessary server write');
// Simulate server commit with the HTTP response lost, then app restart.
await waitFor(()=>getVersion()===3&&b.window.KurashiLive.state().queued===1,
 'server committed but no response received');
const afterCommit=temp.db.processed_operations.length;
assert.equal(afterCommit,history+1);
b.window.close();
let c=appSession();
await waitFor(()=>c.window.KurashiLive.state().queued===0&&pill(c)==='なし',
 'same operation ID safely replayed and displayed on restart');
assert.equal(getVersion(),3,'replay did not toggle again');
assert.equal(temp.db.processed_operations.length,afterCommit,
 'GAS did not create an extra processed operation');
assert.equal(pill(c),'なし');
await waitFor(()=>!c.window.KurashiLive.state().busy,'initial replay settles before settings assertion');
c.window.document.querySelector('[data-tab="settings"]').click();
const appVersion=app.match(/^const APP_VERSION='(\d+\.\d+\.\d+)';/m)?.[1];
assert.ok(appVersion,'app.js declares a semantic app version');
assert.ok(c.window.document.body.textContent.includes('試作 v'+appVersion),
 'Settings shows the current app version without hard-coding an old release');
const liveSettings=c.window.document.querySelector('.settings-overview');
assert.ok(liveSettings,'Live settings uses the new section-based overview');
assert.equal(liveSettings.querySelectorAll('.settings-overview-section').length,3,
 'Sync, registered products, and store display names remain in settings');
assert.ok(liveSettings.querySelector('[data-act="storeMasters"]'));
assert.deepEqual(Array.from(liveSettings.querySelectorAll('.settings-link-row button'),el=>el.dataset.act),['storeMasters','masterProducts']);
assert.equal(liveSettings.querySelectorAll('.panel').length,0,
 'Settings content is not wrapped in decorative cards');
assert.equal(liveSettings.querySelector('#settings-sync-status')?.textContent,'未反映の操作なし',
 'A completed queue is displayed without claiming ongoing server connectivity');
assert.ok(liveSettings.querySelector('.settings-data-row dt')?.textContent==='同期状態',
 'Sync status has a clear key-value label');
assert.ok(liveSettings.textContent.includes('最終同期'),
 'The last successful server contact is displayed when it exists');
assert.ok(!liveSettings.querySelector('.tag'),
 'Old connected-state badge no longer contradicts current errors or cache');
assert.ok(!liveSettings.textContent.includes('Googleログイン一時停止中'),
 'The live settings screen still communicates temporary authentication mode');
assert.ok(liveSettings.querySelector('[data-act="masterProducts"]'));
assert.equal(liveSettings.querySelector('[data-act="aliasManage"]'),null,'Alias management is no longer exposed in settings');
assert.ok(liveSettings.querySelector('.settings-version-row'),
 'Version is moved to the bottom of the overview');

// New item IDs can be referenced by edits/hides before the first GAS save.
online=false;
const draft=await c.window.KurashiLive.save('item.create',{name:'試作テスト品'});
assert.match(draft.household_item_id,/^local-/);
await c.window.KurashiLive.save('item.update',{
 household_item_id:draft.household_item_id,name:'試作テスト品・更新',version:1
});
await c.window.KurashiLive.save('item.update',{
 household_item_id:draft.household_item_id,is_hidden:true,version:1
});
assert.equal(c.window.KurashiLive.state().queued,3,'create, edit and hide persist as 3 commands');
c.window.close();online=true;
let d=appSession();
try{
 await waitFor(()=>d.window.KurashiLive.state().queued===0 &&
  temp.db.household_items.some(row=>row.includes('試作テスト品・更新')),
  'restarted PWA resolves temporary ID and saves create, edit, hide in order');
}catch(e){
 console.log('RESTART_QUEUE_DIAGNOSTICS',JSON.stringify({
  state:d.window.KurashiLive.state(),
  sheetRows:temp.db.household_items.slice(1),
  sentRequests:sent.slice(-12).map(x=>({action:x.action,payload:x.payload,operation_id:x.operation_id}))
 }));
 throw e;
}
const hidden=temp.call('bootstrap').data.household_items.find(x=>x.name==='試作テスト品・更新');
assert.ok(hidden&&hidden.is_hidden===true&&Number(hidden.version)===3,
 'queued edit and hide both reached GAS after create was acknowledged');
// A concurrent spouse-side change triggers a version rebase. Preserve the
// *desired* stock value, rather than applying another blind inversion.
await waitFor(()=>!d.window.KurashiLive.state().busy,'finished post-queue refresh');
const other=temp.call('item.update',{
 household_item_id:id,version:3,in_stock:true
},'op-other-device-abcdefghijklmnop');
assert.equal(other.ok,true,'spouse simulated update');
assert.equal(Number(other.data.entity.version),4);
const accepted=await d.window.KurashiLive.toggleStock(id);
assert.equal(accepted.in_stock,true,'optimistic value expresses the tapped intention');
await waitFor(()=>temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===id).version===5 &&
 d.window.KurashiLive.state().queued===0,
 'VERSION_CONFLICT triggers rebase and desired state is preserved');
assert.equal(temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===id).in_stock,true);
d.window.close();

// GAS reorder: validation, version check, canonical order, and idempotency.
const extraA=temp.call('item.create',{name:'パン'},'op-reorder-create-a-abcdef12345');
const extraB=temp.call('item.create',{name:'米'},'op-reorder-create-b-abcdef12345');
assert.equal(extraA.ok,true);assert.equal(extraB.ok,true);
const all=temp.call('bootstrap').data;
const byId=new Map(all.household_items.map(x=>[x.household_item_id,x]));
const order1=[extraB.data.entity.household_item_id,id,extraA.data.entity.household_item_id];
const reorder1={household_item_ids:order1,
 versions:order1.map(id=>Number(byId.get(id).version))};
const saved=temp.call('item.reorder',reorder1,'op-reorder-first-abcdef12345');
assert.equal(saved.ok,true,'batch reorder committed');
assert.equal(saved.data.entities.map(x=>x.household_item_id).join(','),order1.join(','));
assert.deepEqual(saved.data.entities.map(x=>Number(x.sort_order)),[1,2,3]);
const logCount=temp.db.change_log.length;
const journalCount=temp.db.processed_operations.length;
const repeat=temp.call('item.reorder',reorder1,'op-reorder-first-abcdef12345');
assert.equal(repeat.ok,true,'batch retry returns completed operation');
assert.equal(temp.db.change_log.length,logCount,'replay does not duplicate change history');
assert.equal(temp.db.processed_operations.length,journalCount,'replay does not duplicate journal');
assert.equal(temp.call('item.reorder',reorder1,'op-reorder-outdated-abcdef12345').error.code,
 'VERSION_CONFLICT','stale rows cannot silently overwrite spouse edits');
assert.equal(temp.call('item.reorder',{...reorder1,household_item_ids:[id,id,id]},
 'op-reorder-duplicate-abcdef12345').error.code,'BAD_REQUEST',
 'duplicate IDs in category reorder rejected');

// Real client: offline reorder is optimistic, persists in IndexedDB, and replays.
let e=appSession();
await waitFor(()=>e.window.KurashiLive.state().loaded&&
 e.window.document.querySelectorAll('.swipe-item[data-item-id]').length>=3,
 'reorder session bootstrapped');
online=false;
const order2=[extraA.data.entity.household_item_id,extraB.data.entity.household_item_id,id];
// Drive v46's actual startPending -> 420ms long press -> moveDrag ->
// endDrag pipeline; assignments from a separate eval cannot change its
// lexical activeDrag binding.
const dragged=e.window.document.querySelector('[data-item-id="'+order2[0]+'"]');
const target=e.window.document.querySelector('[data-item-id="'+order2[1]+'"]');
e.window.eval(`startPending(
 document.querySelector('[data-item-id="${order2[0]}"]'),
 {pointerId:999,clientX:10,clientY:10},'mouse');`);
await pause(460);
e.window.document.elementFromPoint=()=>target;
target.getBoundingClientRect=()=>({top:100,height:100});
e.window.eval(`moveDrag({pointerId:999,clientX:15,clientY:20,preventDefault(){}});
 endDrag({pointerId:999});`);
try{
 await waitFor(()=>e.window.KurashiLive.state().queued===1,
  'v46 drag handler records reorder in IndexedDB');
}catch(err){
 console.log('DRAG_INTEGRATION_DIAGNOSTICS',JSON.stringify({
  status:e.window.KurashiLive.state(),
  displayed:[...e.window.document.querySelectorAll('.swipe-item[data-item-id]')]
   .map(x=>({id:x.dataset.itemId,category:x.dataset.categoryId})),
  notice:[...e.window.document.querySelectorAll('.ui-action-notice')].map(x=>x.textContent),
  requests:sent.slice(-4).map(x=>({action:x.action,payload:x.payload}))
 }));
 throw err;
}
const displayed=dom=>[...dom.window.document.querySelectorAll('.swipe-item[data-item-id]')]
 .map(row=>row.dataset.itemId);
assert.deepEqual(displayed(e),order2,'optimistic reorder matches rendered list');
e.window.close();online=true;
let f=appSession();
await waitFor(()=>f.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===order2[0]).sort_order===1,
 'reorder replay after PWA restart');
assert.deepEqual(displayed(f),order2,'server reorder and PWA order agree after restart');
// Response loss AFTER server completed the entire reorder: exact-ID replay.
loseOneWriteResponse=true;
const order3=[id,extraA.data.entity.household_item_id,extraB.data.entity.household_item_id];
await f.window.KurashiLive.reorderItems(order3);
await waitFor(()=>f.window.KurashiLive.state().queued===1 &&
 temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===order3[0]).sort_order===1,
 'server committed reorder but response was dropped');
const beforeRetry=temp.db.processed_operations.length;
f.window.close();
let g=appSession();
await waitFor(()=>g.window.KurashiLive.state().queued===0 &&
 displayed(g).join(',')===order3.join(','),
 'reboot confirms idempotent reorder with same operation ID');
assert.equal(temp.db.processed_operations.length,beforeRetry,
 'lost response retry did not duplicate reorder');

// GAS partial multi-row write: one row applied, next row failed. Exact same
// operation ID resumes from prepared before/after journal without losing data.
const interrupted=fixture(api);
const x=interrupted.call('item.create',{name:'A'},'op-partial-create-a-abcdef12345');
const y=interrupted.call('item.create',{name:'B'},'op-partial-create-b-abcdef12345');
const z=interrupted.call('item.create',{name:'C'},'op-partial-create-c-abcdef12345');
assert.equal(x.ok,true);assert.equal(y.ok,true);assert.equal(z.ok,true);
const reversed=[z.data.entity,y.data.entity,x.data.entity];
const partialPayload={household_item_ids:reversed.map(e=>e.household_item_id),
 versions:reversed.map(e=>Number(e.version))};
interrupted.failItemWriteAfter(1);
const broken=interrupted.call('item.reorder',partialPayload,'op-reorder-partial-abcdef12345');
assert.equal(broken.ok,false,'simulated crash interrupting second row');
assert.equal(interrupted.call('bootstrap').error.code,'RECOVERY_REQUIRED',
 'prepared journal blocks unrelated reads while partially persisted');
const resumed=interrupted.call('item.reorder',partialPayload,'op-reorder-partial-abcdef12345');
assert.equal(resumed.ok,true,'same operation ID resumes partial batch');
assert.deepEqual(resumed.data.entities.map(e=>Number(e.sort_order)),[1,2,3]);
assert.equal(interrupted.call('bootstrap').ok,true,'prepared journal is finalized');
assert.equal(interrupted.call('item.reorder',partialPayload,'op-reorder-partial-abcdef12345').ok,true,
 'repeated completed reorder is idempotent');
g.window.close();

// Recover without access to the originating device, using the stored request.
const recoverServer=fixture(api);
const ra=recoverServer.call('item.create',{name:'復旧A'},'op-recovery-a-123456789').data.entity;
const rb=recoverServer.call('item.create',{name:'復旧B'},'op-recovery-b-123456789').data.entity;
const rc=recoverServer.call('item.create',{name:'復旧C'},'op-recovery-c-123456789').data.entity;
const recoverPayload={household_item_ids:[rc,rb,ra].map(x=>x.household_item_id),versions:[1,1,1]};
const recoverId='op-recovery-reorder-123456789';
recoverServer.failItemWriteAfter(1);
assert.equal(recoverServer.call('item.reorder',recoverPayload,recoverId).ok,false);
const journalIndex=recoverServer.db.processed_operations.findIndex(r=>r[1]===recoverId);
const syncRecoveryTest_journalBefore=recoverServer.db.processed_operations[journalIndex].slice();
assert.equal(JSON.parse(syncRecoveryTest_journalBefore[3]).status,'prepared');
assert.deepEqual(JSON.parse(syncRecoveryTest_journalBefore[3]).recovery_payload,recoverPayload);
const conflictRow=recoverServer.db.household_items.find(r=>r[0]===ra.household_item_id);
const versionIndex=schemaV2.household_items.indexOf('version');
const originalVersion=conflictRow[versionIndex];
conflictRow[versionIndex]=999;
const beforeConflict=JSON.stringify(recoverServer.db);
assert.equal(recoverServer.call('sync.recover').error.code,'RECOVERY_CONFLICT');
assert.equal(JSON.stringify(recoverServer.db),beforeConflict,'conflict leaves all rows unchanged');
conflictRow[versionIndex]=originalVersion;
assert.deepEqual(recoverServer.call('sync.recover'),{ok:true,data:{status:'ready',recovered:1}});
assert.deepEqual(recoverServer.call('sync.recover'),{ok:true,data:{status:'ready',recovered:0}});
assert.equal(recoverServer.call('bootstrap').ok,true);
assert.equal(recoverServer.db.processed_operations[journalIndex][2],syncRecoveryTest_journalBefore[2]);
assert.equal(JSON.parse(recoverServer.db.processed_operations[journalIndex][3]).status,'completed');
assert.equal(recoverServer.call('item.reorder',recoverPayload,recoverId).ok,true,'originating device can acknowledge the same operation');
assert.equal(recoverServer.db.change_log.filter(r=>r[0]===recoverId).length,1);
assert.equal(recoverServer.call('sync.recover',{operation_id:recoverId}).error.code,'BAD_REQUEST');

// UI form + hide + duplicate recovery all write to the same durable queue.
let h=appSession();
await waitFor(()=>h.window.KurashiLive.state().loaded,'UI mutation session loaded');
online=false;
h.window.document.querySelector('[data-act="add"]').click();
let form=h.window.document.getElementById('itemForm');
assert.ok(form,'v46 item create sheet opens');
form.querySelector('#name').value='実機動作テスト品';
form.dispatchEvent(new h.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>h.window.KurashiLive.state().queued===1 &&
 !!h.window.document.querySelector('[data-act="newItemProduct"]')&&
 !![...h.window.document.querySelectorAll('.item-title')].find(x=>x.textContent==='実機動作テスト品'),
 'new household item stays on the list and offers optional product registration');
// Programmatic scroll on add must preserve the offer; actual user scroll
// closes it without mutating the item or pending operation.
const activeNewItemOffer=()=>h.window.document.querySelector('.action-snackbar:not(.is-leaving) [data-act="newItemProduct"]');
h.window.dispatchEvent(new h.window.Event('scroll'));
assert.ok(activeNewItemOffer(),'automatic scroll preserves the new-item offer');
h.window.document.querySelector('#app').dispatchEvent(new h.window.Event('wheel',{bubbles:true}));
assert.ok(activeNewItemOffer(),'scroll intent alone does not hide an offer');
h.window.dispatchEvent(new h.window.Event('scroll'));
assert.equal(activeNewItemOffer(),null,'user scroll dismisses the common offer');
assert.equal(h.window.KurashiLive.state().queued,1);
const addedItem=[...h.window.document.querySelectorAll('.swipe-item')].find(row=>row.querySelector('.item-title')?.textContent==='実機動作テスト品');
assert.ok(addedItem,'added item remains visible');
addedItem.querySelector('[data-open]').click();
assert.ok(h.window.document.querySelector('[data-act="productPick"]'),'card still opens price information after dismissal');
h.window.document.querySelector('[data-act="back"]').click();
await waitFor(()=>h.window.KurashiLive.state().queued===1 &&
 h.window.document.querySelector('.item-title')?.textContent!==undefined,
 'create through item form commits to offline queue');
const created=[...h.window.document.querySelectorAll('.item.swipe-item')]
 .find(row=>row.querySelector('.item-title')?.textContent==='実機動作テスト品');
assert.ok(created);
const clientId=created.dataset.itemId;
assert.match(clientId,/^local-/);
h.window.document.querySelector('[data-list-edit="'+clientId+'"]').click();
form=h.window.document.getElementById('itemForm');
assert.ok(form);
form.querySelector('#name').value='実機動作テスト品・編集';
form.dispatchEvent(new h.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>h.window.KurashiLive.state().queued===2 &&
 !!h.window.document.querySelector('[data-list-hide="'+clientId+'"]'),
 'edit through item form persists');
h.window.document.querySelector('[data-list-hide="'+clientId+'"]').click();
assert.ok(h.window.document.querySelector('[data-dialog="confirmHide"]'));
h.window.document.querySelector('[data-dialog="confirmHide"]').click();
await waitFor(()=>h.window.KurashiLive.state().queued===3 &&
 !h.window.document.querySelector('[data-list-hide="'+clientId+'"]'),
 'hide through confirmation is projected immediately');
h.window.document.querySelector('[data-act="add"]').click();
form=h.window.document.getElementById('itemForm');
form.querySelector('#name').value='実機動作テスト品・編集';
form.dispatchEvent(new h.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!h.window.document.querySelector('[data-act="restoreItem"]'),
 'duplicate name reveals v46 restore action');
h.window.document.querySelector('[data-act="restoreItem"]').click();
await waitFor(()=>h.window.KurashiLive.state().queued===4 &&
 !!h.window.document.querySelector('[data-list-hide="'+clientId+'"]'),
 'restore queued and visible in v46 UI');
h.window.close();online=true;
let afterUI=appSession();
await waitFor(()=>afterUI.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.household_items.some(i=>
 i.name==='実機動作テスト品・編集'&&i.is_hidden===false&&Number(i.version)===4),
 'restart syncs create/edit/hide/restore to Sheets');
afterUI.window.close();

// A new item can be moved before it has received its permanent Sheets ID.
let pendingCreate=appSession();
await waitFor(()=>pendingCreate.window.KurashiLive.state().loaded,
 'pending-create reorder session bootstrapped');
online=false;
const fresh=await pendingCreate.window.KurashiLive.save('item.create',{
 name:'作成前並び替えテスト'
});
assert.match(fresh.household_item_id,/^local-/);
const remaining=[...pendingCreate.window.document.querySelectorAll('.swipe-item[data-item-id]')]
 .filter(row=>row.dataset.itemId!==fresh.household_item_id)
 .map(row=>row.dataset.itemId);
const wanted=[fresh.household_item_id,...remaining];
await pendingCreate.window.KurashiLive.reorderItems(wanted);
assert.equal(pendingCreate.window.KurashiLive.state().queued,2,
 'unsynced creation and reorder are two separately durable commands');
assert.deepEqual(displayed(pendingCreate),wanted,
 'new temporary-ID item moves immediately');
pendingCreate.window.close();online=true;
let freshApp=appSession();
await waitFor(()=>freshApp.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.household_items.some(i=>
  i.name==='作成前並び替えテスト'&&Number(i.sort_order)===1),
 'relaunch resolves temporary ID, saves item creation then its reorder');
const itemCreated=temp.call('bootstrap').data.household_items.find(i=>i.name==='作成前並び替えテスト');
assert.ok(itemCreated.household_item_id.startsWith('item-'),'server generated permanent ID');
assert.equal(displayed(freshApp)[0],itemCreated.household_item_id,'rendered list uses permanent first item ID');
// Confirm batch stock updates persist offline, deduplicate IDs and recover after a lost response.
online=false;
const stockIds=[extraA.data.entity.household_item_id,extraB.data.entity.household_item_id];
await freshApp.window.KurashiLive.setItemsInStock([...stockIds,stockIds[0]]);
assert.equal(freshApp.window.KurashiLive.state().queued,2,'one durable set-stock operation per out-of-stock item');
assert.ok(stockIds.every(id=>freshApp.window.document.querySelector('[data-stock="'+id+'"]').getAttribute('aria-pressed')==='true'));
freshApp.window.close();online=true;loseOneWriteResponse=true;
let batchApp=appSession();
await waitFor(()=>batchApp.window.KurashiLive.state().queued===0&&stockIds.every(id=>temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===id).in_stock===true),'batch stock converges after restart and lost response',15000);
await batchApp.window.KurashiLive.setItemsInStock(stockIds);
assert.equal(batchApp.window.KurashiLive.state().queued,0,'already stocked items never toggle back');
batchApp.window.close();
console.log('v46 UI forms + IndexedDB reorder + queued create/reorder + crash recovery: OK');



// Product master: server-side validation, replay, optimistic offline queue,
// temporary product-ID substitution, linkage, edit, and conflict recovery.
const productFixture=fixture(api);
const itA=productFixture.call('item.create',{name:'飲料'},
 'op-product-item-a-abcdefghijklmnop').data.entity;
const itB=productFixture.call('item.create',{name:'食品'},
 'op-product-item-b-abcdefghijklmnop').data.entity;
const createProductPayload={name:'無糖茶',package_quantity:500,
 package_unit:'mL',household_item_id:itA.household_item_id};
const productCreated=productFixture.call('product.create',createProductPayload,
 'op-product-create-abcdefghijklmnop');
assert.equal(productCreated.ok,true,'product master create');
assert.equal(productCreated.data.entity.household_item_id,itA.household_item_id);
const productId=productCreated.data.entity.product_id;
assert.equal(productFixture.call('product.create',createProductPayload,
 'op-product-create-abcdefghijklmnop').data.entity.product_id,productId,
 'product create reply loss is idempotent');
assert.equal(productFixture.call('product.create',createProductPayload,
 'op-product-duplicate-abcdefghijklmnop').error.code,'DUPLICATE',
 'same product name, size and unit cannot be duplicated');
const updatedProduct=productFixture.call('product.update',{product_id:productId,
 version:1,name:'無糖緑茶',package_quantity:550,package_unit:'mL'},
 'op-product-edit-abcdefghijklmnop');
assert.equal(updatedProduct.ok,true,'product edit');
assert.equal(productFixture.call('product.update',{product_id:productId,
 version:1,household_item_id:itB.household_item_id},
 'op-product-stale-abcdefghijklmnop').error.code,'VERSION_CONFLICT',
 'product version conflict');
const movedProduct=productFixture.call('product.update',{product_id:productId,
 version:2,household_item_id:itB.household_item_id},
 'op-product-link-abcdefghijklmnop');
assert.equal(movedProduct.ok,true,'product linked to different item group');
assert.equal(movedProduct.data.entity.household_item_id,itB.household_item_id);
const unlinkedProduct=productFixture.call('product.update',{product_id:productId,
 version:3,household_item_id:null},'op-product-unlink-abcdefghijklmnop');
assert.equal(unlinkedProduct.ok,true);
assert.equal(unlinkedProduct.data.entity.household_item_id,'','unlink retains the master');
assert.equal(productFixture.call('product.update',{product_id:productId,
 version:4,household_item_id:'item-unknown'},'op-product-invalid-abcdefghijklmnop')
 .error.code,'NOT_FOUND','product cannot link to missing item');
assert.equal(productFixture.call('bootstrap').data.products.length,1,
 'product master shared on bootstrap');

// Offline create/edit/unlink/relink includes a queued item whose server ID
// is still unknown. Restart sends actions in original order with exact IDs.
let productSession=appSession();
await waitFor(()=>productSession.window.KurashiLive.state().loaded,
 'product queue ready');
online=false;
const beforeInvalid=productSession.window.KurashiLive.state().queued;
await assert.rejects(productSession.window.KurashiLive.save('item.create',{name:'+洗剤'}),/日用品名/);
await assert.rejects(productSession.window.KurashiLive.save('product.create',{name:'<商品>',package_quantity:null,package_unit:null,household_item_id:null}),/商品名/);
await assert.rejects(productSession.window.KurashiLive.save('product.create',{name:'容量不正',package_quantity:100001,package_unit:'g',household_item_id:null}),/内容量/);
assert.equal(productSession.window.KurashiLive.state().queued,beforeInvalid,'Invalid input must not become a durable queued operation');
const localItem=await productSession.window.KurashiLive.save('item.create',
 {name:'仮ID商品用日用品'});
const localProduct=await productSession.window.KurashiLive.save('product.create',
 {name:'テスト商品',package_quantity:3,package_unit:'本',
 household_item_id:localItem.household_item_id});
assert.match(localProduct.product_id,/^local-/);
const beforeDuplicate=productSession.window.KurashiLive.state().queued;
await assert.rejects(productSession.window.KurashiLive.save('product.create',{name:'テスト商品',package_quantity:3,package_unit:'本',household_item_id:null}),/同じ商品/);
assert.equal(productSession.window.KurashiLive.state().queued,beforeDuplicate);
const localEdited=await productSession.window.KurashiLive.save('product.update',
 {product_id:localProduct.product_id,name:'テスト商品改',
 package_quantity:4,package_unit:'本',version:1});
assert.equal(localEdited.name,'テスト商品改');
await productSession.window.KurashiLive.save('product.update',
 {product_id:localProduct.product_id,version:1,household_item_id:null});
await productSession.window.KurashiLive.save('product.update',
 {product_id:localProduct.product_id,version:1,
 household_item_id:localItem.household_item_id});
assert.equal(productSession.window.KurashiLive.state().queued,5);
assert.equal(productSession.window.KurashiLive.catalogueOf(
  {products:[],retail_chains:[]}).products.length,0);
productSession.window.close();online=true;
let productRestart=appSession();
await waitFor(()=>productRestart.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.some(x=>x.name==='テスト商品改'),
 'queued product and parent both obtain permanent IDs on restart');
const savedProduct=temp.call('bootstrap').data.products.find(x=>x.name==='テスト商品改');
const savedItem=temp.call('bootstrap').data.household_items.find(x=>x.name==='仮ID商品用日用品');
assert.equal(savedProduct.household_item_id,savedItem.household_item_id,
 'product relink to freshly created parent succeeded');
assert.equal(Number(savedProduct.version),4,'create, edit, unlink, relink all persisted');
assert.equal(productRestart.window.KurashiLive.catalogueOf(
 temp.call('bootstrap').data).products.find(x=>x.id===savedProduct.product_id).version,4);
// A stale temporary group ID captured before acknowledgement is still valid
// for creating or assigning a product after the parent has been synchronized.
const staleGroupProduct=await productRestart.window.KurashiLive.save('product.create',{
 name:'正式ID切替後の仮ID商品',package_quantity:null,package_unit:null,
 household_item_id:localItem.household_item_id});
assert.equal(staleGroupProduct.household_item_id,savedItem.household_item_id);
await waitFor(()=>productRestart.window.KurashiLive.state().queued===0,'stale group ID creation synchronized');
productRestart.window.close();

/* Exercise product management via the original v46 DOM instead of only direct
 * queue calls: picker -> create form -> edit sheet -> unlink -> picker relink. */
let productUI=appSession();
await waitFor(()=>productUI.window.KurashiLive.state().loaded,'product UI bootstrapped');
productUI.window.document.querySelector('[data-open="'+id+'"]').click();
assert.ok(productUI.window.document.querySelector('[data-act="productPick"]'),
 'existing v46 price comparison exposes product registration');
productUI.window.document.querySelector('[data-act="productPick"]').click();
assert.ok(productUI.window.document.querySelector('.product-registration-page #productCreateForm'),
 'unified product registration is directly available');
let productForm=productUI.window.document.getElementById('productCreateForm');
assert.ok(productForm,'original new product form is reachable');
const productNameInput=productForm.querySelector('#new-product-name');
const productQuantityInput=productForm.querySelector('#new-product-quantity');
productNameInput.value='UI連携商品80g×3袋';
productNameInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
assert.equal(productQuantityInput.value,'240','multipack size autofills in the live form');
assert.equal(productForm.querySelector('[name="unit"]').value,'g');
const clearProductName=productForm.querySelector('[data-search-clear="new-product-name"]');
const clearPackage=productForm.querySelector('[data-search-clear="new-product-quantity"]');
assert.ok(clearProductName&&!clearProductName.hidden&&clearPackage&&!clearPackage.hidden,'name and inferred package share clear controls');
productNameInput.focus();
productNameInput.dispatchEvent(new productUI.window.CompositionEvent('compositionstart',{bubbles:true}));
clearProductName.click();
assert.equal(productNameInput.value,'UI連携商品80g×3袋','clear must not destroy active IME composition');
productNameInput.dispatchEvent(new productUI.window.CompositionEvent('compositionend',{bubbles:true}));
clearProductName.click();
assert.equal(productNameInput.value,'');
assert.equal(productQuantityInput.value,'','clearing automatic name also clears inferred capacity');
assert.equal(productUI.window.document.activeElement,productNameInput,'clear preserves native focus');
assert.ok(clearProductName.hidden&&clearPackage.hidden);
productNameInput.value='UI連携商品80g×3袋';
productNameInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
assert.equal(productQuantityInput.value,'240','inference continues after clear');
productQuantityInput.focus();
assert.equal(productUI.window.document.activeElement,productQuantityInput,'The native capacity input accepts focus');
assert.equal(productForm.querySelector('.product-package-details input[name="quantity"]'),productQuantityInput,'Capacity remains in its original form location');
assert.equal(productForm.querySelector('.package-input-editor'),null,'No overlay editor or duplicate field');
productQuantityInput.value='250';
productQuantityInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
assert.equal(new productUI.window.FormData(productForm).get('quantity'),'250');
assert.equal(productForm.querySelector('.product-package-details').dataset.packageMode,'manual');
clearPackage.click();
assert.equal(new productUI.window.FormData(productForm).get('quantity'),'');
assert.equal(productForm.querySelector('.product-package-details').dataset.packageMode,'manual','explicitly cleared capacity stays unset');
assert.equal(productUI.window.document.activeElement,productQuantityInput);
productQuantityInput.value='250';
productQuantityInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
productQuantityInput.blur();
productNameInput.value='UI連携商品90g×3袋';
productNameInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
assert.equal(productQuantityInput.value,'250',
 'editing the product name never overwrites a manually corrected package size');
productNameInput.value='UI連携商品';
productNameInput.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
productQuantityInput.value='700';
productForm.dispatchEvent(new productUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>productUI.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.products.some(p=>p.name==='UI連携商品') &&
 !!productUI.window.document.querySelector('[data-pedit]'),
 'v46 create form saved product via durable queue to Sheets mock');
const uiSaved=temp.call('bootstrap').data.products.find(p=>p.name==='UI連携商品');
assert.equal(Number(uiSaved.package_quantity),700,'quantity survives UI submit');
productUI.window.document.querySelector('[data-pedit="'+uiSaved.product_id+'"]').click();
productForm=productUI.window.document.getElementById('productCreateForm');
assert.ok(productForm,'v46 edit half-sheet opens');
productForm.querySelector('#new-product-name').value='UI連携商品編集';
productForm.dispatchEvent(new productUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>productUI.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.products.some(p=>p.name==='UI連携商品編集'),
 'v46 edit form saves product name');
productUI.window.document.querySelector('[data-premove="'+uiSaved.product_id+'"]').click();
assert.ok(productUI.window.document.querySelector('[data-dialog="confirmProductUnlink"]'),
 'v46 product unlink confirmation opens');
productUI.window.document.querySelector('[data-dialog="confirmProductUnlink"]').click();
await waitFor(()=>productUI.window.KurashiLive.state().queued===0 &&
 !temp.call('bootstrap').data.products.find(p=>p.product_id===uiSaved.product_id).household_item_id,
 'v46 product unlink saved to shared master');
productUI.window.document.querySelector('[data-act="productPick"]').click();
const relinkName=productUI.window.document.querySelector('#new-product-name');
relinkName.value='UI連携商品';relinkName.dispatchEvent(new productUI.window.Event('input',{bubbles:true}));
assert.ok(productUI.window.document.querySelector('[data-pick="'+uiSaved.product_id+'"]'),
 'unlinked product stays searchable');
productUI.window.document.querySelector('[data-pick="'+uiSaved.product_id+'"]').click();
await waitFor(()=>productUI.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.products.find(p=>p.product_id===uiSaved.product_id).household_item_id===id,
 'v46 picker relink persists to Sheets');
productUI.window.close();
console.log('v54: product API + durable offline queue + actual v46 create/edit/unlink/relink UI: OK');

// Regression: create a household offline, open its product editor before
// its ID is acknowledged, then submit via the real button after acknowledgement.
let newParentUI=appSession();
await waitFor(()=>newParentUI.window.KurashiLive.state().loaded&&!newParentUI.window.KurashiLive.state().busy,'new household ID test ready');
online=false;
newParentUI.window.document.querySelector('[data-act="add"]').click();
const newParentForm=newParentUI.window.document.getElementById('itemForm');
newParentForm.querySelector('#name').value='新規日用品ID切替検証';
newParentForm.querySelector('[type="submit"]').click();
await waitFor(()=>newParentUI.window.KurashiLive.state().queued===1&&!!newParentUI.window.document.querySelector('[data-act="newItemProduct"]'),'temporary household stays visible with optional product entry');
newParentUI.window.document.querySelector('[data-act="newItemProduct"]').click();
assert.ok(newParentUI.window.document.querySelector('[data-act="productPick"]'),'temporary household comparison opens on request');
newParentUI.window.document.querySelector('[data-act="productPick"]').click();
const newParentProductForm=newParentUI.window.document.getElementById('productCreateForm');
const newParentProductName=newParentProductForm.querySelector('#new-product-name');
newParentProductName.value='読み取り名なしの商品ID切替検証';
newParentProductName.dispatchEvent(new newParentUI.window.Event('input',{bubbles:true}));
online=true;
await newParentUI.window.KurashiLive.retry();
await waitFor(()=>newParentUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.household_items.some(x=>x.name==='新規日用品ID切替検証'),'parent ID acknowledged while editor open');
assert.equal(newParentUI.window.document.getElementById('productCreateForm'),newParentProductForm,'acknowledgement preserves open form');
assert.equal(newParentProductName.value,'読み取り名なしの商品ID切替検証');
newParentProductForm.querySelector('[type="submit"]').click();
await waitFor(()=>newParentUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.products.some(x=>x.name==='読み取り名なしの商品ID切替検証'),'product without receipt alias saves after ID acknowledgement');
const parentSnapshot=temp.call('bootstrap').data;
const newParent=parentSnapshot.household_items.find(x=>x.name==='新規日用品ID切替検証');
const newChild=parentSnapshot.products.find(x=>x.name==='読み取り名なしの商品ID切替検証');
assert.equal(newChild.household_item_id,newParent.household_item_id);
assert.ok(!parentSnapshot.receipt_name_mappings.some(x=>x.auto_match_product_id===newChild.product_id));
assert.ok(newParentUI.window.document.querySelector('[data-pedit="'+newChild.product_id+'"]'),'comparison shows the newly registered product');
newParentUI.window.close();
console.log('v99.58: temporary household ID reconciled during open product editor; no receipt alias required');

// Product ordering uses the same transaction queue and idempotent GAS journal.
const orderServer=fixture(api);
const orderGroup=orderServer.call('item.create',{name:'商品並び替え'},
 'op-product-order-group-abcdef12345').data.entity.household_item_id;
const productCreate=(label)=>orderServer.call('product.create',{
 household_item_id:orderGroup,name:label,package_quantity:null,package_unit:null},
 'op-product-order-create-'+label+'-abcd').data.entity;
const ordA=productCreate('A'),ordB=productCreate('B'),ordC=productCreate('C');
const ordIds=[ordC.product_id,ordA.product_id,ordB.product_id];
const ordPayload={household_item_id:orderGroup,product_ids:ordIds,versions:[1,1,1]};
const ordResult=orderServer.call('product.reorder',ordPayload,'op-product-order-save-abcdef12345');
assert.equal(ordResult.ok,true,'GAS accepts whole-category product order');
assert.deepEqual(ordResult.data.entities.map(p=>Number(p.household_item_order)),[1,2,3]);
const journalBefore=orderServer.db.processed_operations.length;
const logBefore=orderServer.db.change_log.length;
assert.equal(orderServer.call('product.reorder',ordPayload,
 'op-product-order-save-abcdef12345').ok,true,'identical operation ID is idempotent');
assert.equal(orderServer.db.processed_operations.length,journalBefore);
assert.equal(orderServer.db.change_log.length,logBefore);
assert.equal(orderServer.call('product.reorder',ordPayload,
 'op-product-order-stale-abcdef12345').error.code,'VERSION_CONFLICT');
assert.equal(orderServer.call('product.reorder',{...ordPayload,
 product_ids:[ordA.product_id,ordA.product_id,ordB.product_id]},
 'op-product-order-invalid-abcdef12345').error.code,'BAD_REQUEST');
const ordSnapshot=orderServer.call('bootstrap').data.products;
const ordLookup=new Map(ordSnapshot.map(p=>[p.product_id,p]));
const afterReverse=[ordB.product_id,ordA.product_id,ordC.product_id];
const secondPayload={household_item_id:orderGroup,product_ids:afterReverse,
 versions:afterReverse.map(id=>Number(ordLookup.get(id).version))};
orderServer.failProductWriteAfter(1);
assert.equal(orderServer.call('product.reorder',secondPayload,
 'op-product-order-partial-abcdef12345').ok,false,'GAS partially updates products');
assert.equal(orderServer.call('bootstrap').error.code,'RECOVERY_REQUIRED',
 'a prepared multi-product operation prevents inconsistent reads');
assert.equal(orderServer.call('product.reorder',secondPayload,
 'op-product-order-partial-abcdef12345').ok,true,'same-ID replay recovers partial update');
assert.equal(orderServer.call('bootstrap').ok,true);

// Browser v46 price info: actual long press, offline optimistic reordering,
// app restart, lost HTTP response recovery, unconfirmed IDs, and version rebase.
const newForDrag=(name,number)=>temp.call('product.create',{
 household_item_id:id,name,package_quantity:null,package_unit:null},
 'op-client-product-order-'+number+'-abcdef12345').data.entity;
const dragA=newForDrag('順序A','a'),dragB=newForDrag('順序B','b');
const shown=dom=>[...dom.window.document.querySelectorAll(
 '.comparison-product[data-product-id]')].map(e=>e.dataset.productId);
let prodApp=appSession();
await waitFor(()=>prodApp.window.KurashiLive.state().loaded,'product reorder UI bootstrap');
prodApp.window.document.querySelector('[data-open="'+id+'"]').click();
// Cached boot can finish before the latest Sheets bootstrap returns; observe
// the real product rows before attempting to drag.
await prodApp.window.KurashiLive.load();
await waitFor(()=>shown(prodApp).length>=3,'latest product rows shown in price view');
const oldOrder=shown(prodApp);
online=false;
const productTarget=prodApp.window.document.querySelector(
 '.comparison-product[data-product-id="'+dragA.product_id+'"]');
prodApp.window.eval(`startPending(
 document.querySelector('.comparison-product[data-product-id="${dragB.product_id}"]'),
 {pointerId:606,clientX:10,clientY:10},'mouse');`);
await pause(460);
prodApp.window.document.elementFromPoint=()=>productTarget;
productTarget.getBoundingClientRect=()=>({top:100,height:100});
prodApp.window.eval(`moveDrag({pointerId:606,clientX:15,clientY:20,preventDefault(){}});
 endDrag({pointerId:606});`);
await waitFor(()=>prodApp.window.KurashiLive.state().queued===1,
 'v46 product long press retail_chains a durable reorder');
const newOrder=[...oldOrder];
newOrder.splice(newOrder.indexOf(dragB.product_id),1);
newOrder.splice(newOrder.indexOf(dragA.product_id),0,dragB.product_id);
assert.deepEqual(shown(prodApp),newOrder,'product order instantly visible offline');
prodApp.window.close();online=true;
let restartedProd=appSession();
// Server success and an empty queue can be observed before the restarted
// application's cached inventory has loaded and its click target is rendered.
await waitFor(()=>restartedProd.window.KurashiLive.state().loaded&&
 restartedProd.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.find(x=>x.product_id===dragB.product_id)
 .household_item_order===newOrder.indexOf(dragB.product_id)+1&&
 !!restartedProd.window.document.querySelector('[data-open="'+id+'"]'),
 'product reorder reaches Sheets and inventory row renders on PWA restart');
restartedProd.window.document.querySelector('[data-open="'+id+'"]').click();
assert.deepEqual(shown(restartedProd),newOrder);
loseOneWriteResponse=true;
const opposite=[...newOrder].reverse();
await restartedProd.window.KurashiLive.reorderProducts(id,opposite);
await waitFor(()=>restartedProd.window.KurashiLive.state().queued===1 &&
 temp.call('bootstrap').data.products.find(x=>x.product_id===opposite[0])
 .household_item_order===1,'server saved but reorder response lost');
const beforeReplay=temp.db.processed_operations.length;
restartedProd.window.close();
let recoveredProd=appSession();
await waitFor(()=>recoveredProd.window.KurashiLive.state().loaded&&
 recoveredProd.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.find(x=>x.product_id===opposite[0])
 .household_item_order===1,
 'product reorder response loss replayed after restart');
assert.equal(temp.db.processed_operations.length,beforeReplay,
 'same-ID product retry avoids duplicate history');
recoveredProd.window.close();
let localProd=appSession();
await waitFor(()=>localProd.window.KurashiLive.state().loaded,'local product test bootstrapped');
localProd.window.document.querySelector('[data-open="'+id+'"]').click();
online=false;
const draftProduct=await localProd.window.KurashiLive.save('product.create',{
 household_item_id:id,name:'順序未確定商品',package_quantity:1,package_unit:'個'});
assert.match(draftProduct.product_id,/^local-/);
const localOrder=[draftProduct.product_id,...shown(localProd).filter(x=>x!==draftProduct.product_id)];
await localProd.window.KurashiLive.reorderProducts(id,localOrder);
assert.equal(localProd.window.KurashiLive.state().queued,2);
assert.deepEqual(shown(localProd),localOrder);
localProd.window.close();online=true;
let localReplayed=appSession();
await waitFor(()=>localReplayed.window.KurashiLive.state().queued===0 &&
 temp.call('bootstrap').data.products.some(p=>
 p.name==='順序未確定商品'&&Number(p.household_item_order)===1),
 'unconfirmed product ID replaced before reorder request');
const permanent=temp.call('bootstrap').data.products.find(p=>p.name==='順序未確定商品');
assert.match(permanent.product_id,/^product-/);
localReplayed.window.close();
let staleProd=appSession();
await waitFor(()=>staleProd.window.KurashiLive.state().loaded,'conflict test loaded');
staleProd.window.document.querySelector('[data-open="'+id+'"]').click();
const staleIds=shown(staleProd);
const lastId=staleIds[staleIds.length-1];
online=false;
await staleProd.window.KurashiLive.reorderProducts(id,[lastId,...staleIds.filter(x=>x!==lastId)]);
const external=temp.call('bootstrap').data.products.find(p=>p.product_id===lastId);
assert.equal(temp.call('product.update',{product_id:lastId,version:Number(external.version),
 name:external.name+'更新',package_quantity:external.package_quantity||null,
 package_unit:external.package_unit||null},
 'op-product-order-spouse-abcdef12345').ok,true,'another device edits product');
staleProd.window.close();online=true;
let rebasedProd=appSession();
await waitFor(()=>rebasedProd.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.find(p=>p.product_id===lastId)
 .household_item_order===1,'VERSION_CONFLICT rebases product reorder');
rebasedProd.window.close();
console.log('v55 product reorder (UI drag / offline / crash / response loss / rebase): OK');

/* Records and retail_chains are validated as a single household transaction;
 * parent and children are journaled before Sheets writes. */
const recordFixture=fixture(api);
const newChain=recordFixture.call('store.create',{name:'テストチェーン'},
 'op-record-store-create-abcdef12345');
assert.equal(newChain.ok,true,'store master created explicitly');
const newChainId=newChain.data.entity.chain_id;
assert.equal(recordFixture.call('store.create',{name:'テストチェーン'},
 'op-record-store-create-abcdef12345').data.entity.chain_id,newChainId,
 'same store operation id is idempotent');
assert.equal(recordFixture.call('store.create',{name:'テストチェーン'},
 'op-record-store-duplicate-abcdef12345').error.code,'DUPLICATE',
 'a duplicate chain is not silently added');
const receiptLine={raw_name:'未照合のお菓子',linked_product_id:null,quantity:2,
 line_total_tax_included:340};
const receiptPayload={record_type:'receipt',chain_id:newChainId,
 record_date:'2026-10-14',items:[receiptLine,{...receiptLine,
 raw_name:'日用品',quantity:1,line_total_tax_included:130}]};
const receiptSaved=recordFixture.call('record.create',receiptPayload,
 'op-record-receipt-create-abcdef12345');
assert.equal(receiptSaved.ok,true,'receipt parent plus two items saved');
assert.equal(receiptSaved.data.items.length,2);
assert.equal(receiptSaved.data.items[0].line_total_tax_included,340,
 'two units for 340 yen never multiply amount again');
assert.equal(Object.hasOwn(receiptSaved.data.items[0],'price_eligible'),false,
 'receipt does not store a redundant price flag');
assert.equal(Object.hasOwn(receiptSaved.data.items[0],'category_id'),false,
 'receipt does not store a redundant household-budget category');
assert.equal(recordFixture.call('record.create',receiptPayload,
 'op-record-receipt-create-abcdef12345').data.record.record_id,
 receiptSaved.data.record.record_id,'receipt retry returns same IDs');
assert.equal(recordFixture.db.record_items.length,3,'no duplicate receipt rows');
assert.equal(recordFixture.call('record.create',{...receiptPayload,
 record_date:'2026-02-31'},'op-record-bad-date-abcdef12345').error.code,
 'BAD_REQUEST','invalid calendar dates cannot be saved');
for(const [suffix,changes] of [['fraction',{quantity:.35}],['blank',{line_total_tax_included:''}],['zero',{quantity:0}]]){
 const result=recordFixture.call('record.create',{...receiptPayload,items:[{...receiptLine,...changes}]},'op-record-invalid-'+suffix+'-123456789');
 assert.equal(result.error.code,'BAD_REQUEST','Invalid receipt data is refused by the real API');
}
const unlinkedShelfFixture=fixture(api);
const unlinkedShelfStore=unlinkedShelfFixture.call('store.create',{name:'商品未設定値札店舗'},
 'op-shelf-unlinked-store-abcdef12345').data.entity.chain_id;
const unlinkedShelfSaved=unlinkedShelfFixture.call('record.create',{
 record_type:'price_tag',chain_id:unlinkedShelfStore,record_date:'2026-11-09',
 items:[{raw_name:'',linked_product_id:null,quantity:1,line_total_tax_included:250}]
},'op-record-shelf-no-product-abcdef12345');
assert.equal(unlinkedShelfSaved.ok,true,'Unlinked shelf is allowed without a product');
assert.equal(unlinkedShelfSaved.data.record.record_type,'price_tag');
assert.equal(unlinkedShelfSaved.data.items[0].linked_product_id,'');
assert.equal(Object.hasOwn(unlinkedShelfSaved.data.items[0],'price_eligible'),false,
 'Unlinked shelf is recorded but not eligible for product price comparison');
const unlinkShelfEdit=unlinkedShelfFixture.call('record.update',{
 record_id:unlinkedShelfSaved.data.record.record_id,version:1,
 chain_id:unlinkedShelfStore,record_date:'2026-11-09',
 items:[{raw_name:'',linked_product_id:null,quantity:1,line_total_tax_included:230}]
},'op-update-shelf-no-product-abcdef12345');
if(!unlinkShelfEdit.ok)console.error('SCHEMA_NAME_DEBUG_SHELF',JSON.stringify(unlinkShelfEdit));
assert.equal(unlinkShelfEdit.ok,true,'Unlinked shelf remains editable');
const itemForPrice=recordFixture.call('item.create',{name:'値札グループ'},
 'op-record-item-price-abcdef12345').data.entity;
const productForPrice=recordFixture.call('product.create',{
 name:'値札商品',package_quantity:500,package_unit:'mL',
 household_item_id:itemForPrice.household_item_id},
 'op-record-product-price-abcdef12345').data.entity;
const shelfLine={raw_name:'値札商品',linked_product_id:productForPrice.product_id,quantity:2,
 line_total_tax_included:300};
const shelfSaved=recordFixture.call('record.create',{record_type:'price_tag',
 chain_id:newChainId,record_date:'2026-10-14',items:[shelfLine]},
 'op-record-shelf-create-abcdef12345');
assert.equal(shelfSaved.ok,true);
assert.equal(Object.hasOwn(shelfSaved.data.items[0],'price_eligible'),false);
assert.equal(recordFixture.call('bootstrap').data.records.length,2);
assert.equal(recordFixture.call('bootstrap').data.record_items.length,3);


/* Multi-line record updates/deletes must preserve journal recovery and
 * remove the replaced rows from the active catalogue, including price data. */
// Reproduce Apps Script getValues() returning real Date objects, including
// a purchase date whose UTC day is one day earlier than its Japanese day.
const coerceDateCells=(fixture,table)=>{
 const rows=fixture.db[table],headers=rows[0];
 for(const row of rows.slice(1))for(const key of ['record_date','created_at','updated_at','deleted_at']){
  const j=headers.indexOf(key);if(j<0||!row[j]||typeof row[j]!=='string')continue;
  if(/^\d{4}-\d{2}-\d{2}$/.test(row[j]))row[j]=new Date(row[j]+'T00:00:00+09:00');
  else if(/^\d{4}-\d{2}-\d{2}T/.test(row[j]))row[j]=new Date(row[j]);
 }
};
coerceDateCells(recordFixture,'records');coerceDateCells(recordFixture,'record_items');
assert.equal(recordFixture.call('bootstrap').data.records.find(r=>r.record_id===receiptSaved.data.record.record_id).record_date,'2026-10-14','JST purchase date survives Sheets Date coercion');
const editPayload={record_id:receiptSaved.data.record.record_id,version:1,
 chain_id:newChainId,record_date:'2026-10-15',
 items:[{raw_name:'修正した商品',linked_product_id:productForPrice.product_id,
   quantity:2,line_total_tax_included:440}]};
recordFixture.failRecordItemWriteAfter(0);
const partialUpdate=recordFixture.call('record.update',editPayload,
 'op-record-update-retry-abcdefghijk');
assert.equal(partialUpdate.ok,false,'simulate crash after record parent write');
assert.equal(recordFixture.call('bootstrap').error.code,'RECOVERY_REQUIRED',
 'unfinished receipt edit cannot expose partial new state');
coerceDateCells(recordFixture,'records');coerceDateCells(recordFixture,'record_items');
const editRecovered=recordFixture.call('record.update',editPayload,
 'op-record-update-retry-abcdefghijk');
assert.equal(editRecovered.ok,true,'same edit ID completes existing prepared transaction');
assert.equal(editRecovered.data.items.length,1);
assert.equal(Object.prototype.hasOwnProperty.call(editRecovered.data.record,'branch_name'),false);
assert.equal(editRecovered.data.record.version,2);
assert.equal(recordFixture.call('record.update',editPayload,
 'op-record-update-retry-abcdefghijk').data.record.version,2,
 'edit replay is idempotent');
const afterEdit=recordFixture.call('bootstrap').data;
assert.equal(afterEdit.records.find(x=>x.record_id===receiptSaved.data.record.record_id).version,2);
assert.deepEqual(afterEdit.record_items.filter(x=>x.record_id===receiptSaved.data.record.record_id)
 .map(x=>aliasText(recordFixture,x)),['修正した商品'],'only new line remains visible');
assert.equal(recordFixture.call('record.update',editPayload,
 'op-record-update-stale-abcdefghijk').error.code,'VERSION_CONFLICT',
 'stale record version cannot overwrite spouse-side edit');
const aliasInput={chain_id:newChainId,auto_match_product_id:productForPrice.product_id,
 raw_alias:'OCRで読み取った略称'};
const aliasSaved=recordFixture.call('alias.upsert',aliasInput,
 'op-record-alias-create-abcdefghijk');
assert.equal(aliasSaved.ok,true,'confirmed product alias saved to existing aliases sheet');
assert.equal(recordFixture.call('alias.upsert',aliasInput,
 'op-record-alias-create-abcdefghijk').data.entity.receipt_name_id,
 aliasSaved.data.entity.receipt_name_id,'replayed alias uses one row');
assert.ok(recordFixture.call('bootstrap').data.receipt_name_mappings.some(x=>
 x.normalized_receipt_name==='ocrで読み取った略称'&&x.chain_id===newChainId));
assert.equal(recordFixture.call('alias.upsert',aliasInput,
 'op-record-alias-second-abcdefghijk').ok,true,
 'repeat alias with a new operation ID is a safe no-op');
assert.equal(recordFixture.db.receipt_name_mappings.filter(row=>
 row[2]===aliasInput.chain_id&&row[3]===aliasInput.raw_alias.normalize('NFKC').toLowerCase()).length,1,
 'same OCR alias is not inserted twice');
const removePayload={record_id:receiptSaved.data.record.record_id,version:2};
coerceDateCells(recordFixture,'records');coerceDateCells(recordFixture,'record_items');
recordFixture.failRecordWriteAfter(0);
assert.equal(recordFixture.call('record.delete',removePayload,'op-record-delete-abcdefghijk').ok,false);
const deleteJournal=recordFixture.db.processed_operations.find(row=>row[1]==='op-record-delete-abcdefghijk');
const oldPlan=JSON.parse(deleteJournal[3]);
// Simulate the old deployed journal: the Date had been JSON-serialized as UTC.
oldPlan.beforeRecord.record_date='2026-10-14T15:00:00.000Z';
oldPlan.record.record_date=oldPlan.beforeRecord.record_date;
deleteJournal[3]=JSON.stringify(oldPlan);
assert.equal(recordFixture.call('bootstrap').error.code,'RECOVERY_REQUIRED');
const deletedRecord=recordFixture.call('record.delete',removePayload,
 'op-record-delete-abcdefghijk');
assert.equal(deletedRecord.ok,true);
assert.ok(deletedRecord.data.record.deleted_at);
assert.equal(recordFixture.call('record.delete',removePayload,
 'op-record-delete-abcdefghijk').data.record.record_id,
 receiptSaved.data.record.record_id,'delete replay is idempotent');
assert.ok(!recordFixture.call('bootstrap').data.records.some(x=>
 x.record_id===receiptSaved.data.record.record_id),'deleted receipt not in history');
assert.ok(!recordFixture.call('bootstrap').data.record_items.some(x=>
 x.record_id===receiptSaved.data.record.record_id),'deleted receipt items not in prices');

const interruptedRecord=fixture(api);
const interruptedChain=interruptedRecord.call('store.create',{name:'別チェーン'},
 'op-record-crash-store-abcdef12345').data.entity.chain_id;
const crashPayload={record_type:'receipt',chain_id:interruptedChain,
 record_date:'2026-10-14',items:[receiptLine,{...receiptLine,raw_name:'2行目'}]};
interruptedRecord.failRecordItemWriteAfter(1);
assert.equal(interruptedRecord.call('record.create',crashPayload,
 'op-record-crash-parts-abcdef12345').ok,false,
 'simulate failure after parent and first child');
assert.equal(interruptedRecord.call('bootstrap').error.code,'RECOVERY_REQUIRED',
 'pending record journal prevents reading partly written rows');
coerceDateCells(interruptedRecord,'records');coerceDateCells(interruptedRecord,'record_items');
const repaired=interruptedRecord.call('record.create',crashPayload,
 'op-record-crash-parts-abcdef12345');
assert.equal(repaired.ok,true,'exact request safely resumes incomplete record');
assert.equal(interruptedRecord.db.records.length,2);
assert.equal(interruptedRecord.db.record_items.length,3);
assert.equal(interruptedRecord.call('bootstrap').ok,true);

// Unified manual entry: durable product and record creation, plus legacy shelf draft compatibility.
let recordUI=appSession();
await waitFor(()=>recordUI.window.KurashiLive.state().loaded,'record UI bootstrap');
recordUI.window.document.querySelector('[data-tab="receipt"]').click();
recordUI.window.document.querySelector('[data-act="newReceipt"]').click();
await waitFor(()=>!!recordUI.window.document.getElementById('scanConfirmForm'),'manual receipt editor');
let recordForm=recordUI.window.document.getElementById('scanConfirmForm');
assert.match(recordUI.window.document.body.textContent,/明細入力/);
assert.equal(recordForm.querySelector('[name="qty-0"]').value,'1');
assert.equal(recordForm.querySelector('[name="name-0"]').closest('.formfield').querySelector('label').textContent,'商品名');
assert.ok(recordForm.querySelector('[data-act="scanAddItem"]'),
 'Manual receipt can add lines using the existing review form');
assert.equal(recordForm.querySelector('[name="chain"]').value,'');
recordForm.querySelector('[data-act="storePickerOpen"]').click();
let recordStoreSheet=recordUI.window.document.querySelector('.store-picker-overlay');
assert.ok(recordStoreSheet,'manual receipt opens a single shared store selection sheet');
assert.equal(recordUI.window.document.body.style.position,'fixed',
 'Store picker locks a full-page editor while it is open');
assert.ok(recordStoreSheet.querySelector('#storePickerNewForm .formactions>.primary'),
 'new store uses the common registration action');
recordStoreSheet.querySelector('#store-picker-search').value='アプリ実機試験用チェーン';
recordStoreSheet.querySelector('#storePickerNewForm').dispatchEvent(
 new recordUI.window.Event('submit',{bubbles:true,cancelable:true}));
assert.equal(recordForm.querySelector('[name="chain_name"]').value,'アプリ実機試験用チェーン',
 'manual receipt retains the new store name in a single form');
assert.equal(recordUI.window.document.body.style.position,'',
 'Store chooser closing unlocks the full-page editor');
recordForm=recordUI.window.document.getElementById('scanConfirmForm');
recordForm.querySelector('[name="qty-0"]').value='2';
recordForm.querySelector('[name="amount-0"]').value='340';
recordForm.querySelector('[name="name-0"]').value='手入力統合試験100g';
recordForm.querySelector('[data-act="scanAddItem"]').click();
recordForm=recordUI.window.document.getElementById('scanConfirmForm');
assert.equal(recordForm.querySelectorAll('.scan-review-item').length,2,
 'New manual receipt supports two lines without entering the store again');
recordForm.querySelector('[name="amount-1"]').value='110';
recordForm.querySelector('[name="name-1"]').value='手入力統合試験100g';
assert.equal(recordForm.querySelector('[name="qty-1"]').value,'1');
assert.equal(recordForm.querySelector('[name="category"]'),null,'budget category is retired');
online=false;
const beforeInvalidReceipt=recordUI.window.KurashiLive.state().queued;
for(const [field,bad,good] of [['qty-0','0.35','2'],['amount-0','','340']]){
 recordForm.querySelector('[name="'+field+'"]').value=bad;
 recordForm.dispatchEvent(new recordUI.window.Event('submit',{bubbles:true,cancelable:true}));
 assert.equal(recordUI.window.KurashiLive.state().queued,beforeInvalidReceipt,'Invalid receipt input does not enter the durable queue');
 recordForm.querySelector('[name="'+field+'"]').value=good;
}
recordForm.dispatchEvent(new recordUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>recordUI.window.KurashiLive.state().queued===3,
 'store, one deduplicated product and multi-line receipt queued atomically while offline');
await waitFor(()=>!!recordUI.window.document.querySelector('.detail-record-line'),
 'New manual receipt opens saved detail immediately even while offline');
await pause(70);
recordUI.window.close();online=true;
let recordReopened=appSession();
await waitFor(()=>recordReopened.window.KurashiLive.state().loaded&&
 recordReopened.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.records.some(r=>r.record_type==='receipt'),
 'store and two receipt details replay after PWA restart');
const storedReceipt=temp.call('bootstrap').data.records.find(r=>r.record_type==='receipt');
assert.ok(storedReceipt);
const storedDetails=temp.call('bootstrap').data.record_items.filter(x=>x.record_id===storedReceipt.record_id);
assert.equal(storedDetails.length,2,'both manual receipt lines saved under one record');
assert.equal(Number(storedDetails[0].line_total_tax_included),340);
assert.equal(Number(storedDetails[0].quantity),2);
assert.equal(Number(storedDetails[1].line_total_tax_included),110);
const directProduct=temp.call('bootstrap').data.products.find(p=>p.name==='手入力統合試験100g');
assert.ok(directProduct,'manual entry creates a product');
assert.equal(Number(directProduct.package_quantity),100);
assert.equal(directProduct.package_unit,'g');
assert.ok(storedDetails.every(i=>i.linked_product_id===directProduct.product_id&&!i.non_ocr_name&&!i.receipt_name_id),'both details reference one master and do not duplicate the product name');
assert.equal(Object.hasOwn(storedDetails[0],'category_id'),false,'budget category column is retired');
assert.equal(recordReopened.window.document.querySelector('[data-tab="budget"]'),null,
 'budget tab has been removed');
recordReopened.window.document.querySelector('[data-tab="receipt"]').click();
assert.ok(recordReopened.window.document.body.textContent.includes('アプリ実機試験用チェーン'));
assert.equal(recordReopened.window.document.querySelector('[data-act="newShelf"]'),null,'old shelf entry removed');
await recordReopened.window.KurashiLive.saveReceiptDraft({recordType:'price_tag',source:'manual',date:storedReceipt.record_date,chainId:storedReceipt.chain_id,chainName:'',total:null,printedCount:null,items:[{name:'',inputOrigin:'manual',quantity:1,amount:'',productId:'',issues:[]}]});
recordReopened.window.close();
recordReopened=appSession();
await waitFor(()=>recordReopened.window.KurashiLive.state().loaded,'legacy shelf draft session');
recordReopened.window.document.querySelector('[data-tab="receipt"]').click();
await waitFor(()=>!!recordReopened.window.document.querySelector('[data-act="resumeScanDraft"]'),'legacy shelf draft retained');
recordReopened.window.document.querySelector('[data-act="resumeScanDraft"]').click();
await waitFor(()=>!!recordReopened.window.document.getElementById('scanConfirmForm'),
 'shelf uses shared full-page editor');
recordForm=recordReopened.window.document.getElementById('scanConfirmForm');
assert.match(recordReopened.window.document.body.textContent,/値札入力/);
assert.equal(recordForm.querySelector('[name="qty-0"]'),null,
 'Shelf has no visible quantity field');
recordForm.querySelector('[data-act="storePickerOpen"]').click();
const shelfStoreSheet=recordReopened.window.document.querySelector('.store-picker-overlay');
assert.ok(shelfStoreSheet,'shelf uses the shared store selection sheet');
const savedStoreChoice=shelfStoreSheet.querySelector(
 '.store-picker-results [data-ui-choice="'+storedReceipt.chain_id+'"]');
assert.ok(savedStoreChoice,'previously saved store is available');
savedStoreChoice.click();
assert.equal(recordForm.querySelector('[name="chain"]').value,storedReceipt.chain_id,
 'shelf choice updates the existing hidden store input');
assert.equal(recordForm.querySelector('.ui-picker-value').textContent,'アプリ実機試験用チェーン');
assert.equal(recordReopened.window.document.body.style.position,'',
 'shelf chooser returns to a full page, not a stacked modal');
recordForm=recordReopened.window.document.getElementById('scanConfirmForm');
recordForm.querySelector('[name="amount-0"]').value='300';
recordForm.querySelector('[data-act="scanAddItem"]').click();
recordForm=recordReopened.window.document.getElementById('scanConfirmForm');
assert.equal(recordForm.querySelector('[name="qty-1"]'),null);
recordForm.querySelector('[name="amount-1"]').value='280';
recordForm.dispatchEvent(new recordReopened.window.Event('submit',{bubbles:true,cancelable:true}));
try{
 await waitFor(()=>recordReopened.window.KurashiLive.state().queued===0&&
  temp.call('bootstrap').data.records.some(r=>r.record_type==='price_tag'),
  'unlinked two-line shelf saves through shared record schema');
}catch(err){
 console.log('SHELF DIAGNOSTIC',JSON.stringify({
  state:recordReopened.window.KurashiLive.state(),
  formFeedback:recordReopened.window.document.querySelector('#scan-save-feedback')?.textContent,
  form:recordReopened.window.document.querySelector('#scanConfirmForm')?.textContent.slice(-650),
  records:temp.call('bootstrap').data.records.map(r=>r.record_type),
  date:recordReopened.window.document.querySelector('[name="date"]')?.value,
  chain:recordReopened.window.document.querySelector('[name="chain"]')?.value
 }));
 throw err;
}
const savedShelf=temp.call('bootstrap').data.records.find(r=>r.record_type==='price_tag');
const shelfDetails=temp.call('bootstrap').data.record_items.filter(x=>x.record_id===savedShelf.record_id);
assert.equal(shelfDetails.length,2);
assert.ok(shelfDetails.every(i=>Number(i.quantity)===1&&
 !i.linked_product_id&&!Object.hasOwn(i,'price_eligible')),'Shelf lines use fixed quantity 1 and optional product');
assert.equal(recordReopened.window.document.querySelector('[data-tab="budget"]'),null,
 'receipt and shelf saves do not restore the budget tab');
recordReopened.window.close();

// A previously saved draft must be protected when opening manual input
// or editing an existing saved record. Recovery photos are separate from structured drafts.
let draftSeed=appSession();
await waitFor(()=>draftSeed.window.KurashiLive.state().loaded,'draft fixture startup');
await draftSeed.window.KurashiLive.saveReceiptDraft({
 source:'manual',recordType:'receipt',date:'2026-11-09',
 chainId:storedReceipt.chain_id,total:null,
 items:[{name:'以前の下書きの商品',inputOrigin:'manual',quantity:1,
  amount:180,productId:'',issues:[]}]
});
draftSeed.window.close();
const draftUI=appSession();
await waitFor(()=>draftUI.window.KurashiLive.state().loaded,'draft conflict session startup');
draftUI.window.document.querySelector('[data-tab="receipt"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-act="resumeScanDraft"]'),
 'existing local draft detected in receipt tab');
draftUI.window.document.querySelector('[data-act="newReceipt"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]'),
 'unified input protects previous draft');
assert.equal(draftUI.window.document.querySelector('.dialog-description').textContent.trim(),
 '以前の下書きは破棄されます。');
draftUI.window.document.querySelector('[data-dialog="cancel"]').click();
assert.equal((await draftUI.window.KurashiLive.loadReceiptDraft()).items[0].name,
 '以前の下書きの商品','cancel preserves the prior draft');
draftUI.window.document.querySelector('[data-act="newReceipt"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]'),
 'manual receipt also protects the same draft');
draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('#scanConfirmForm'),
 'confirmed replacement opens the shared manual receipt editor');
let draftForm=draftUI.window.document.querySelector('#scanConfirmForm');
draftForm.querySelector('[name="name-0"]').value='新しい下書き';
draftForm.querySelector('[name="amount-0"]').value='450';
draftForm.querySelector('[data-act="scanSaveDraft"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-act="resumeScanDraft"]'),
 'explicit draft save returns to the receipt list');
assert.equal((await draftUI.window.KurashiLive.loadReceiptDraft()).items[0].name,
 '新しい下書き','explicit draft save persists latest input in IndexedDB');
draftUI.window.document.querySelector('[data-act="resumeScanDraft"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('#scanConfirmForm'),'manual draft resumes');
assert.equal(draftUI.window.document.querySelector('[data-act="scanOpenCurrentPhoto"]'),null,
 'resuming draft without in-memory photos does not show photo button');
draftUI.window.document.querySelector('[data-act="back"]').click();
const exitDialog=draftUI.window.document.querySelector('.dialog');
const exitActions=Array.from(exitDialog.querySelectorAll('.dialog-actions [data-dialog]'));
assert.equal(exitDialog.querySelector('h2')?.textContent,'下書きに保存しますか？',
 'exit dialog asks specifically about draft saving');
assert.equal(exitDialog.querySelector('.dialog-description'),null,
 'shared dialog does not leave empty description space');
assert.deepEqual(exitActions.map(button=>button.dataset.dialog),
 ['discardScan','saveScanDraftAndExit'],
 'exit dialog uses shared UI with discard left and save right');
assert.deepEqual(exitActions.map(button=>button.textContent.trim()),
 ['破棄して終了','下書きに保存'],
 'exit dialog uses the agreed action labels');
draftUI.window.document.querySelector('[data-dialog="saveScanDraftAndExit"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-act="resumeScanDraft"]'),
 'back dialog saves draft and exits');
draftUI.window.document.querySelector(
 '[data-act="recordDetail"][data-record-id="'+storedReceipt.record_id+'"]').click();
draftUI.window.document.querySelector('[data-act="recordEdit"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]'),
 'editing a saved receipt protects existing manual draft');
draftUI.window.document.querySelector('[data-dialog="cancel"]').click();
assert.equal((await draftUI.window.KurashiLive.loadReceiptDraft()).items[0].name,
 '新しい下書き','canceling saved receipt edit keeps prior draft');
draftUI.window.document.querySelector('[data-act="recordEdit"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]'),
 'repeated edit attempt can explicitly replace draft');
draftUI.window.document.querySelector('[data-dialog="confirmReplaceDraft"]').click();
await waitFor(()=>!!draftUI.window.document.querySelector('#scanConfirmForm'),
 'confirmed edit starts with the existing saved receipt');
await pause(75);
const editDraft=await draftUI.window.KurashiLive.loadReceiptDraft();
assert.equal(editDraft?.source,'edit');
assert.equal(editDraft?.recordId,storedReceipt.record_id);
assert.equal(draftUI.window.document.querySelector('[data-act="scanOpenCurrentPhoto"]'),null,
 'saved receipt edit has no photo action');
draftUI.window.document.querySelector('[data-act="back"]').click();
draftUI.window.document.querySelector('[data-dialog="discardScan"]').click();
await pause(75);
assert.equal(await draftUI.window.KurashiLive.loadReceiptDraft(),null,
 'discard cleans only the authorized edit draft');
draftUI.window.close();
console.log('v87: draft conflict, cancel, explicit save, resume and saved edit safeguards OK');

// Server committed a receipt, but HTTP response was lost. On restarting,
// same operation_id must be resent without duplicating parent or children.
let loseRecord=appSession();
await waitFor(()=>loseRecord.window.KurashiLive.state().loaded,'response loss session loaded');
const confirmedStore=temp.call('bootstrap').data.retail_chains[0].chain_id;
loseOneWriteResponse=true;
await loseRecord.window.KurashiLive.saveRecord({record_type:'receipt',
 chain_id:confirmedStore,record_date:'2026-10-14',
 items:[{...receiptLine,raw_name:'応答喪失テスト'}]});
await waitFor(()=>loseRecord.window.KurashiLive.state().queued===1&&
 temp.call('bootstrap').data.record_items.some(x=>aliasText(temp,x)==='応答喪失テスト'),
 'receipt server committed before response was lost');
const opsBeforeReceiptRetry=temp.db.processed_operations.length;
loseRecord.window.close();
let retryRecord=appSession();
await waitFor(()=>retryRecord.window.KurashiLive.state().loaded&&
 retryRecord.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>aliasText(temp,x)==='応答喪失テスト'),
 'response-loss receipt reconciled after restart');
assert.equal(temp.db.processed_operations.length,opsBeforeReceiptRetry,
 'no second journal entry for response-loss record');
retryRecord.window.close();
console.log('v56 records: chain, multi-line journal, DOM UI, offline restart, price/budget, lost reply OK');



let scanSession=appSession();
await waitFor(()=>scanSession.window.KurashiLive.state().loaded,'standard photo chooser session loaded');
scanSession.window.document.querySelector('[data-tab="receipt"]').click();
const picker=scanSession.window.document.getElementById('receipt-source-picker');
assert.ok(picker,'native photo picker is present on receipt tab');
assert.equal(picker.type,'file');assert.equal(picker.accept,'image/*');
assert.equal(picker.multiple,false);assert.equal(picker.hasAttribute('capture'),false);
let opens=0;picker.click=()=>{opens++};
scanSession.window.document.querySelector('[data-act="receiptScan"]').click();
assert.equal(opens,1,'one tap opens iPhone native selector directly');
assert.equal(scanSession.window.document.querySelector('.receipt-source-sheet'),null,
 'extra custom source half-modal has been removed');
assert.equal(scanSession.window.document.querySelector('#scan-video'),null,
 'extra in-app camera has been removed');
// The native preview may close without committing a file. Neither cancel nor
// an empty change event may navigate to the scanner or record a photo.
picker.value='';
picker.dispatchEvent(new scanSession.window.Event('cancel',{bubbles:false}));
picker.dispatchEvent(new scanSession.window.Event('change',{bubbles:true}));
assert.equal(scanSession.window.document.querySelector('.receipt-scan-page'),null,
 'native Photos cancel does not create an OCR scan or empty screen');
// The first successful selection after a cancelled picker must work. Some
// iOS Safari versions emit 'input' but do not deliver the first 'change'.
scanSession.window.document.querySelector('[data-act="receiptScan"]').click();
assert.equal(opens,2,'file selector can reopen after the first cancelled attempt');
const libraryFile=new scanSession.window.File(['synthetic receipt pixels'],
 'receipt.png',{type:'image/png'});
Object.defineProperty(picker,'files',{configurable:true,value:[libraryFile]});
picker.dispatchEvent(new scanSession.window.Event('input',{bubbles:true}));
assert.match(scanSession.window.document.body.textContent,/選択した写真\s*1枚/,
 'first native input event commits the selected image under the shared heading');
picker.dispatchEvent(new scanSession.window.Event('change',{bubbles:true}));
assert.equal(scanSession.window.document.querySelectorAll('.scan-photo-tile').length,1,
 'input then change for the same native selection cannot import twice');
assert.ok(scanSession.window.document.querySelector('.scan-photo-grid'),'photo selection shows thumbnail grid');
assert.ok(scanSession.window.document.querySelector('[data-act="scanRemovePhoto"][data-scan-row="0"]'),'photo can be removed directly by index');
assert.ok(scanSession.window.document.querySelector('[data-act="scanStart"]'),'scan remains the primary action');
assert.equal(scanSession.window.document.querySelector('#scanConfirmForm'),null,'OCR review appears on the same screen only after analysis');
assert.ok(scanSession.window.document.querySelector('.scan-photo-section .ui-section-heading'),
 'the selected photo title uses the shared section heading');
assert.ok(scanSession.window.document.querySelector('[data-act="scanOpenPhoto"][data-scan-row="0"]'),
 'each photo opens the original viewer');
assert.equal(scanSession.window.document.querySelector('[data-act="scanTogglePhotos"]'),null,
 'photos stay visible without an unnecessary accordion');
assert.equal(scanSession.window.document.getElementById('scan-photo-content'),null,
 'there is no collapsed photo container');
assert.equal(scanSession.window.document.querySelector('[data-act="scanStart"]').textContent,'写真を読み取る',
 'the primary action uses plain-language wording');
assert.equal(scanSession.window.document.querySelector('#scan-status'),null,
 'choosing a photo does not show redundant success feedback');
assert.ok(!scanSession.window.document.querySelector('#scan-crop-canvas'),
 'manual cropping is gone');
assert.ok(!scanSession.window.document.querySelector('#scan-mode'),
 'image processing settings are hidden and fixed');
const addPicker=scanSession.window.document.getElementById('scan-add-picker');
assert.ok(addPicker&&!addPicker.multiple);
let adds=0;addPicker.click=()=>{adds++};
scanSession.window.document.querySelector('[data-act="scanAddPhotos"]').click();
assert.equal(adds,1,'adding a second photo also opens native chooser in one tap');
addPicker.dispatchEvent(new scanSession.window.Event('cancel',{bubbles:false}));
assert.equal(scanSession.window.document.querySelectorAll('.scan-photo-tile').length,1,
 'cancelled extra photo does not remove the already chosen photo');
// Clearing the only photo keeps the OCR page visible with just one
// primary photo selection button, no duplicate instructional text.
scanSession.window.document.querySelector('[data-act="scanRemovePhoto"][data-scan-row="0"]').click();
assert.ok(scanSession.window.document.querySelector('.receipt-scan-page'),
 'removing the final photo stays on the OCR screen');
assert.equal(scanSession.window.document.querySelectorAll('.scan-photo-tile').length,0,
 'no photo remains selected');
assert.ok(!scanSession.window.document.querySelector('.receipt-scan-page').textContent.includes('写真を選択してください。'),
 'empty-state instructions are not repeated beside the action');
assert.ok(scanSession.window.document.querySelector('.scan-photo-sticky-action .primary[data-act="scanAddPhotos"]'),
 'the empty OCR screen has one primary photo selection button');
assert.equal(scanSession.window.document.querySelector('[data-act="scanStart"]'),null,
 'analysis cannot start with zero photos');
scanSession.window.document.querySelector('.scan-photo-sticky-action [data-act="scanAddPhotos"]').click();
assert.equal(adds,2,'photo selection can reopen directly from the empty OCR screen');
Object.defineProperty(addPicker,'files',{configurable:true,value:[libraryFile]});
addPicker.dispatchEvent(new scanSession.window.Event('change',{bubbles:true}));
assert.equal(scanSession.window.document.querySelectorAll('.scan-photo-tile').length,1,
 'same photo can be selected again after cancel and final-photo removal');
assert.equal(scanSession.window.document.querySelector('.scan-status-error'),null,
 'reselecting does not leave stale warnings');
scanSession.window.document.querySelector('[data-act="back"]').click();
assert.equal(scanSession.window.document.querySelector('.dialog'),null,
 'photo-only scan exits without a redundant one-action confirmation');
assert.ok(scanSession.window.document.querySelector('.detail-home'),
 'photo-only back returns directly to the receipt tab');
await waitFor(()=>!scanSession.window.document.querySelector('.receipt-scan-page'),
 'photo-only scan screen has closed');
assert.equal(await scanSession.window.KurashiLive.loadReceiptDraft(),null,
 'photo-only back did not persist a structured draft');
assert.ok(scanSession.window.document.querySelector('#receipt-source-picker'));
prepareOcrImport(scanSession);
assert.ok(scanSession.window.document.querySelector('#chatgpt-input'));
const importer=readFileSync(new URL('../receipt-chatgpt-import.js',import.meta.url),'utf8');
scanSession.window.eval(importer);
const chatJson={version:'kurashi-receipt-import-1',purchaseDate:'2026-10-14',
 storeName:'アプリ実機試験用チェーン',taxBasis:'included',taxTotal:null,receiptTotal:440,
 printedCount:2,items:[{name:'新しいレシート品',code:null,quantity:2,
 unitPrice:220,grossAmount:440,discount:0,netAmount:440}]};
scanSession.window.document.getElementById('chatgpt-input').value=JSON.stringify(chatJson);
await completeOcrImport(scanSession);
assert.ok(scanSession.window.document.getElementById('scanConfirmForm'),
 'ChatGPT JSON uses the same edit and confirmation form as OCR');
assert.equal(scanSession.window.document.querySelector('.scan-ocr-name').textContent,'新しいレシート品');
const activeReceiptForm=scanSession.window.document.getElementById('scanConfirmForm');
const activeAmount=activeReceiptForm.querySelector('[name="amount-0"]');
activeAmount.value='420';
activeAmount.dispatchEvent(new scanSession.window.Event('input',{bubbles:true}));
assert.match(activeReceiptForm.querySelector('#scan-total-warning').textContent,/レシート記載額/,
 'P2 edited amount immediately shows a mismatch from the printed total');
activeAmount.value='440';
activeAmount.dispatchEvent(new scanSession.window.Event('input',{bubbles:true}));
assert.equal(activeReceiptForm.querySelector('#scan-total-warning').hidden,true,
 'P2 corrected amount immediately clears the reconciliation warning');
await waitFor(()=>scanSession.window.KurashiLive.state().loaded,'receipt draft saved');
await pause(100); // Let the prior UI draft write finish before this test override.
await scanSession.window.KurashiLive.saveReceiptDraft({
 source:'chatgpt',date:'2026-10-14',chainId:confirmedStore,total:440,printedCount:2,
 items:[{name:'下書きで残る商品',quantity:2,amount:440,productId:'',issues:[]}]
});
const savedDraft=await scanSession.window.KurashiLive.loadReceiptDraft();
assert.equal(savedDraft?.items?.[0]?.name,'下書きで残る商品',
 'the structured draft is committed in IndexedDB before app exit');
scanSession.window.close();
let resumedScan=appSession();
await waitFor(()=>resumedScan.window.KurashiLive.state().loaded,'after reload');
resumedScan.window.document.querySelector('[data-tab="receipt"]').click();
await waitFor(()=>!!resumedScan.window.document.querySelector('[data-act="resumeScanDraft"]'),
 'receipt draft is recovered on app restart');
resumedScan.window.document.querySelector('[data-act="resumeScanDraft"]').click();
await waitFor(()=>!!resumedScan.window.document.querySelector('#scanConfirmForm'),
 'resumed draft editable');
assert.equal(resumedScan.window.document.querySelector('[name="name-0"]').value,
 '下書きで残る商品');
const resumedForm=resumedScan.window.document.getElementById('scanConfirmForm');
assert.ok(resumedForm.querySelector('#scan-count-text'),
 'P2 saved printed-count metadata is restored with the same review form');
const resumedQty=resumedForm.querySelector('[name="qty-0"]');
resumedQty.value='3';
resumedQty.dispatchEvent(new resumedScan.window.Event('input',{bubbles:true}));
assert.match(resumedForm.querySelector('#scan-count-warning').textContent,/レシートの購入点数と一致しません/,
 'P2 quantity mismatch is recomputed immediately after editing the draft');
resumedQty.value='2';
resumedQty.dispatchEvent(new resumedScan.window.Event('input',{bubbles:true}));
assert.equal(resumedForm.querySelector('#scan-count-warning').hidden,true,
 'P2 restoring printed quantity clears comparison warning');
await resumedScan.window.KurashiLive.saveReceiptDraft(null);
resumedScan.window.close();

// Independent recovery session: a closed document can reopen its selected
// photo without sending photo bytes to GAS or creating a structured draft.
const photoDb=new IDBFactory();
let photoSeed=appSession(photoDb);
await waitFor(()=>photoSeed.window.KurashiLive.state().loaded,'photo recovery household');
const recoveryFile=new photoSeed.window.File(['local-photo-test'],'receipt-recovery.png',{type:'image/png'});
await photoSeed.window.KurashiLive.saveReceiptScanPhotos([recoveryFile]);
assert.equal(await photoSeed.window.KurashiLive.loadReceiptDraft(),null);
photoSeed.window.close();
const photoRestart=appSession(photoDb);
await waitFor(()=>photoRestart.window.KurashiLive.state().loaded,'photo restart household');
photoRestart.window.document.querySelector('[data-tab="receipt"]').click();
await waitFor(()=>!!photoRestart.window.document.querySelector('[data-act="resumeScanDraft"]'),'photo-only recovery row');
photoRestart.window.document.querySelector('[data-act="resumeScanDraft"]').click();
await waitFor(()=>!!photoRestart.window.document.querySelector('[data-act="scanStart"]'),'restored scan retry action');
assert.equal(photoRestart.window.document.querySelectorAll('.scan-photo-tile').length,1);
assert.equal((await photoRestart.window.KurashiLive.loadReceiptScanPhotos())[0].size,recoveryFile.size);
photoRestart.window.document.querySelector('[data-act="back"]').click();
await pause(100);
assert.equal((await photoRestart.window.KurashiLive.loadReceiptScanPhotos()).length,0,'discard deletes local photo recovery');
photoRestart.window.close();
console.log('Local-only photo recovery and discard OK');

console.log('v59: PaddleOCR main entry, original queue, budget placeholder: OK');


/* Real UI path: open history → edit all details → offline queue → restart
 * recovery → delete, without touching the existing inventory buttons. */
let historyUI=appSession();
await waitFor(()=>historyUI.window.KurashiLive.state().loaded,'history UI bootstrap');
historyUI.window.document.querySelector('[data-tab="receipt"]').click();
const historyEntry=historyUI.window.document.querySelector(
  '[data-act="recordDetail"][data-record-id="'+storedReceipt.record_id+'"]');
assert.ok(historyEntry,'confirmed receipt opens from existing history');
historyEntry.click();
assert.match(historyUI.window.document.body.textContent,/税込合計/);
assert.ok(historyUI.window.document.querySelector('.record-detail-actions>.tertiary[data-act="recordEdit"]'),
 'Receipt detail edit uses the shared low-emphasis tertiary button');
assert.ok(historyUI.window.document.querySelector('.record-detail-actions>.tertiary[data-act="recordDelete"]'),
 'Receipt detail delete is an equally ranked shared tertiary action');
assert.equal(historyUI.window.document.querySelector('.record-detail-actions>[data-act="recordDelete"]').textContent.trim(),
 '削除','Destructive operation is named clearly and stays secondary to viewing');
assert.equal(historyUI.window.document.querySelectorAll('.detail-record-line').length,2,
 'Saved receipt retains one card per line');
assert.ok(historyUI.window.document.querySelector('.detail-record-info .ui-static-field-value')&&
 !historyUI.window.document.querySelector('.detail-record-info.panel'),
 'Purchase metadata uses shared static form labels without a panel');
assert.ok(historyUI.window.document.querySelector('.detail-record-total'),
 'Total is separately visible outside the detail cards');
const editForm=await openSavedEdit(historyUI,'history receipt edit');
assert.ok(editForm,'history edit reuses shared multi-line confirmation form');
editForm.querySelector('[name="amount-0"]').value='345';
online=false;
editForm.dispatchEvent(new historyUI.window.Event('submit',{bubbles:true,cancelable:true}));
try{
 await waitFor(()=>historyUI.window.KurashiLive.state().queued===1,
  'editing is committed locally before background GAS write');
}catch(err){
 throw Error(err.message+'; state='+JSON.stringify(historyUI.window.KurashiLive.state())+
  '; screen='+historyUI.window.document.body.textContent.slice(-900));
}
historyUI.window.close();online=true;
let historyRecovery=appSession();
await waitFor(()=>historyRecovery.window.KurashiLive.state().loaded&&
 historyRecovery.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  x.record_id===storedReceipt.record_id&&Number(x.line_total_tax_included)===345),
 'history edit resumes after offline iPhone restart');
assert.equal(temp.call('bootstrap').data.record_items.filter(x=>
 x.record_id===storedReceipt.record_id).length,2,
 'replaced receipt line does not appear twice');
historyRecovery.window.document.querySelector('[data-tab="receipt"]').click();
historyRecovery.window.document.querySelector(
 '[data-act="recordDetail"][data-record-id="'+storedReceipt.record_id+'"]').click();
historyRecovery.window.document.querySelector('[data-act="recordDelete"]').click();
assert.ok(historyRecovery.window.document.querySelector('[data-dialog="confirmRecordDelete"]'));
historyRecovery.window.document.querySelector('[data-dialog="confirmRecordDelete"]').click();
await waitFor(()=>historyRecovery.window.KurashiLive.state().queued===0&&
 !temp.call('bootstrap').data.records.some(x=>x.record_id===storedReceipt.record_id),
 'delete removes the receipt from active history and price candidate rows');
const chainForAlias=temp.call('bootstrap').data.retail_chains[0].chain_id;
const productForAlias=temp.call('bootstrap').data.products[0].product_id;
await historyRecovery.window.KurashiLive.learnAliases({chain_id:chainForAlias,
 items:[{raw_name:'アルファベット商品略称',auto_match_product_id:productForAlias}]});
await waitFor(()=>historyRecovery.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.receipt_name_mappings.some(x=>
  x.normalized_receipt_name==='アルファベット商品略称'&&x.auto_match_product_id===productForAlias),
 'chain-specific learned alias is sent through the offline-safe queue');
// A shelf observation is not a purchase. Editing it must keep the shelf type,
// sale conditions and labels, without showing receipt photos or OCR messages.
const shelfEditDate='2026-10-23';
await historyRecovery.window.KurashiLive.saveRecord({
 record_type:'price_tag',chain_id:chainForAlias,record_date:shelfEditDate,
 items:[{raw_name:'',non_ocr_name:'棚の値札',linked_product_id:productForAlias,
  quantity:2,line_total_tax_included:300}]
});
await waitFor(()=>historyRecovery.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.records.some(r=>r.record_type==='price_tag'&&r.record_date===shelfEditDate),
 'shelf price observation saved and synced');
const shelfEditRecord=temp.call('bootstrap').data.records.find(r=>
 r.record_type==='price_tag'&&r.record_date===shelfEditDate);
historyRecovery.window.document.querySelector('[data-tab="receipt"]').click();
assert.match(historyRecovery.window.document.body.textContent,/明細一覧/);
const shelfHistoryEntry=historyRecovery.window.document.querySelector(
 '[data-act="recordDetail"][data-record-id="'+shelfEditRecord.record_id+'"]');
assert.ok(shelfHistoryEntry,'saved shelf observation opens from record list');
shelfHistoryEntry.click();
assert.match(historyRecovery.window.document.body.textContent,/値札確認日/);
const shelfEditForm=await openSavedEdit(historyRecovery,'saved shelf edit');
assert.ok(shelfEditForm,'shelf uses shared editor with the original saved kind');
assert.match(historyRecovery.window.document.body.textContent,/値札を編集/);
assert.match(shelfEditForm.textContent,/値札情報/);
assert.match(shelfEditForm.textContent,/値札確認日/);
assert.match(shelfEditForm.textContent,/販売価格合計/);
assert.equal(shelfEditForm.querySelector('[name="qty-0"]'),null,'Shelf editor hides quantity');
assert.match(shelfEditForm.textContent,/修正した値札を保存/);
assert.equal(shelfEditForm.querySelector('[name="name-0"]').value,'棚の値札');
assert.equal(historyRecovery.window.document.querySelector('[data-act="scanOpenCurrentPhoto"]'),null,
 'shelf editor does not offer receipt photo review');
assert.equal(historyRecovery.window.document.querySelector('.scan-reading-status'),null,
 'shelf editor does not show receipt OCR status');
shelfEditForm.querySelector('[name="amount-0"]').value='280';
shelfEditForm.dispatchEvent(new historyRecovery.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>historyRecovery.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(i=>i.record_id===shelfEditRecord.record_id&&
  Number(i.line_total_tax_included)===280),
 'shelf edit updates its saved sales price');
assert.equal(temp.call('bootstrap').data.records.find(r=>r.record_id===shelfEditRecord.record_id).record_type,
 'price_tag','shelf stays a shelf record after editing and syncing');
historyRecovery.window.close();
console.log('v59: record editing, offline restart, deletion, alias training, shelf edit: OK');
// Unnamed manual receipt lines need neither OCR aliases nor new data columns.
// GAS accepts them for both create and edit; prices are ineligible until linked.
const unnamedFixture=fixture(api);
const unnamedChain=unnamedFixture.call('store.create',{name:'名前任意テスト店舗'},
 'op-unnamed-chain-create-abcdef12345').data.entity.chain_id;
const unnamedLine={raw_name:'',linked_product_id:null,quantity:1,line_total_tax_included:250};
const unnamedPayload={record_type:'receipt',chain_id:unnamedChain,record_date:'2026-11-08',
 items:[unnamedLine]};
const unnamedSaved=unnamedFixture.call('record.create',unnamedPayload,'op-unnamed-create-abcdef12345');
assert.equal(unnamedSaved.ok,true,'blank detail names can be saved without a product');
assert.equal(unnamedSaved.data.items[0].non_ocr_name,'');
assert.equal(unnamedSaved.data.items[0].receipt_name_id,'');
assert.equal(Object.hasOwn(unnamedSaved.data.items[0],'price_eligible'),false);
assert.equal(unnamedFixture.call('bootstrap').data.receipt_name_mappings.length,0,
 'blank detail never creates a learned OCR alias');
const unnamedEdited=unnamedFixture.call('record.update',{
 record_id:unnamedSaved.data.record.record_id,version:1,
 chain_id:unnamedChain,record_date:'2026-11-08',
 items:[{...unnamedLine,line_total_tax_included:300}]
},'op-unnamed-update-abcdef12345');
assert.equal(unnamedEdited.ok,true,'blank-name receipt rows remain editable');
assert.equal(unnamedEdited.data.items[0].line_total_tax_included,300);
assert.equal(unnamedEdited.data.items[0].non_ocr_name,'');
assert.equal(unnamedFixture.call('bootstrap').data.receipt_name_mappings.length,0);

const unnamedGroup=unnamedFixture.call('item.create',{name:'未命名価格比較テスト'},
 'op-unnamed-item-create-abcdef12345').data.entity.household_item_id;
const unnamedProduct=unnamedFixture.call('product.create',{
 name:'金額が比較できる登録商品',household_item_id:unnamedGroup,
 package_quantity:1,package_unit:'個'
},'op-unnamed-product-create-abcdef12345');
assert.equal(unnamedProduct.ok,true,'optional-name fixture has a registered product');
const unnamedLinked=unnamedFixture.call('record.create',{
 ...unnamedPayload,items:[{...unnamedLine,linked_product_id:unnamedProduct.data.entity.product_id,
 line_total_tax_included:460}]
},'op-unnamed-linked-create-abcdef12345');
assert.equal(unnamedLinked.ok,true,'optional name and registered product may coexist');
assert.equal(Object.hasOwn(unnamedLinked.data.items[0],'price_eligible'),false,
 'a linked price needs no stored eligibility flag');
assert.equal(unnamedLinked.data.items[0].non_ocr_name,'');
assert.equal(unnamedFixture.call('bootstrap').data.receipt_name_mappings.length,0,
 'unnamed linked product must not teach a blank alias');


/* Confirmed OCR corrections survive a full PWA reload in the existing IndexedDB;
 * they are scoped per household and chain, never the source image. */
let correctUI=appSession();
await waitFor(()=>correctUI.window.KurashiLive.state().loaded,'correction bootstrap');
const chainForCorrection=temp.call('bootstrap').data.retail_chains[0].chain_id;
await correctUI.window.KurashiLive.saveOcrCorrections([{
 chainId:chainForCorrection,ocrName:'リンド一ル ピンク',
 correctedName:'リンドール ピンク',productId:''
}]);
const originalCorrection=await correctUI.window.KurashiLive.loadOcrCorrections();
assert.ok(originalCorrection.some(x=>x.correctedName==='リンドール ピンク'));
correctUI.window.close();
let correctReopened=appSession();
await waitFor(()=>correctReopened.window.KurashiLive.state().loaded,
 'corrections session reopened');
const learned=await correctReopened.window.KurashiLive.loadOcrCorrections();
assert.ok(learned.some(x=>x.chainId===chainForCorrection&&
 x.ocrName==='リンド一ル ピンク'),'local correction survives a restart');
correctReopened.window.close();
console.log('v60: persistent OCR corrections with previous offline queue: OK');

/* Saved receipt: a product can be created, linked, unlinked and selected later.
 * No product picker or one-tap ChatGPT registration appears before saving. */
let bulkUI=appSession();
await waitFor(()=>bulkUI.window.KurashiLive.state().loaded,'saved receipt registration loaded');
bulkUI.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(bulkUI);
bulkUI.window.eval(importer);
const batchJson={...chatJson,receiptTotal:410,printedCount:1,items:[{
 name:'レシート個別登録テスト固有',code:null,quantity:1,
 unitPrice:410,grossAmount:410,discount:0,netAmount:410
}]};
bulkUI.window.document.querySelector('#chatgpt-input').value=JSON.stringify(batchJson);
await completeOcrImport(bulkUI);
assert.equal(bulkUI.window.document.querySelector('[data-act="scanBulkProducts"]'),null);
assert.equal(bulkUI.window.document.querySelector('[data-act="scanPickExisting"]'),null,
 'receipt review has no product picker');
const bulkReview=bulkUI.window.document.getElementById('scanConfirmForm');
bulkReview.dispatchEvent(new bulkUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!bulkUI.window.document.querySelector('[data-act="recordProductOpen"]'),
 'saved receipt opens its detail where individual product operations live');
assert.match(bulkUI.window.document.body.textContent,/商品候補|商品未特定/);
bulkUI.window.document.querySelector('[data-act="recordProductOpen"]').click();
const individualForm=bulkUI.window.document.getElementById('recordProductCreateForm');
assert.ok(individualForm,'product editor uses one shared half sheet');
assert.ok(individualForm.closest('.saved-product-editor')&&individualForm.querySelector('#record-product-entry-heading'),'Same sheet separates registration controls');
assert.equal(individualForm.querySelector('[name="group"]'),null,'Household setup is separate from receipt product registration');
assert.ok(individualForm.querySelector('[name="quantity"]'),
 'receipt product registration offers optional package capacity');
assert.equal(individualForm.querySelector('[name="quantity"]').value,'',
 'unrecognized product name leaves capacity unset');
const linkedHousehold=temp.call('bootstrap').data.household_items.find(x=>!x.is_hidden&&!x.deleted_at&&!x.in_stock);
assert.ok(linkedHousehold);
individualForm.dispatchEvent(new bulkUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>bulkUI.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.some(p=>p.name==='レシート個別登録テスト固有')&&
 temp.call('bootstrap').data.record_items.some(x=>
  aliasText(temp,x)==='レシート個別登録テスト固有'&&x.linked_product_id),
 'product creation and saved item link reach Sheets using a durable queue');
const individualProduct=temp.call('bootstrap').data.products.find(p=>p.name==='レシート個別登録テスト固有');
assert.ok(!individualProduct.household_item_id,'Product is saved before optional household setup');
await waitFor(()=>!!bulkUI.window.document.querySelector('.household-setup-offer [data-act="receiptHouseholdLink"]'),'Post-registration offer is visible');
bulkUI.window.document.querySelector('.household-setup-offer [data-act="receiptHouseholdLink"]').click();
const receiptGroupPicker=bulkUI.window.document.querySelector('.master-group-picker-overlay');
assert.ok(receiptGroupPicker);
receiptGroupPicker.querySelector('[data-ui-choice="'+linkedHousehold.household_item_id+'"]').click();
bulkUI.window.document.querySelector('[data-dialog="confirmMasterGroupChange"]').click();
await waitFor(()=>bulkUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.products.find(x=>x.product_id===individualProduct.product_id).household_item_id===linkedHousehold.household_item_id,'Optional household setup persists after receipt product save');
await waitFor(()=>!!bulkUI.window.document.querySelector('.receipt-stock-offer:not(.is-leaving) [data-act="confirmReceiptStock"]'),'Stock confirmation appears in the shared snackbar');
assert.equal(bulkUI.window.document.querySelector('[data-dialog="confirmReceiptStock"]'),null,'Stock update is not a modal dialog');
assert.equal(temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===linkedHousehold.household_item_id).in_stock,false,'Stock is unchanged before explicit confirmation');
bulkUI.window.document.querySelector('.receipt-stock-offer:not(.is-leaving) [data-act="confirmReceiptStock"]').click();
await waitFor(()=>bulkUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===linkedHousehold.household_item_id).in_stock===true,'Snackbar confirms the stock change');
assert.equal(bulkUI.window.document.querySelector('.household-setup-offer:not(.is-leaving)'),null,'Offer is dismissed after setting');
bulkUI.window.document.querySelector('[data-act="recordProductOpen"]').click();
const changedProductForm=bulkUI.window.document.getElementById('recordProductCreateForm');
assert.equal(changedProductForm.querySelector('[name="name"]').value,individualProduct.name,'Change initializes from the selected master');
assert.match(changedProductForm.querySelector('.saved-product-current').textContent,/現在の設定/);
assert.ok(bulkUI.window.document.querySelector('.saved-receipt-card .record-product-change.tertiary'),'Matched card uses the standard tertiary action');
assert.equal(bulkUI.window.document.querySelector('.saved-receipt-card .record-product-change').classList.contains('ui-action-compact'),false,'Change uses normal rather than supporting-text typography');
assert.equal(changedProductForm.querySelector('[type="submit"]').disabled,true,'Unchanged product cannot be registered again');
assert.equal(changedProductForm.querySelector('[data-act="recordProductChoose"][data-product-id="'+individualProduct.product_id+'"]'),null,'Current product is not offered as a change target');
const changeName=changedProductForm.querySelector('[name="name"]');
changeName.value='別の商品候補';
changeName.dispatchEvent(new bulkUI.window.Event('input',{bubbles:true}));
assert.equal(changedProductForm.querySelector('[type="submit"]').disabled,false,'Changing product fields enables creation');
assert.equal(changedProductForm.querySelector('#record-product-entry-heading').textContent,'新しい商品として登録');
changeName.value=individualProduct.name;
changeName.dispatchEvent(new bulkUI.window.Event('input',{bubbles:true}));
assert.equal(changedProductForm.querySelector('[type="submit"]').disabled,true,'Restoring identical fields disables creation');
const changedCapacity=changedProductForm.querySelector('[name="quantity"]'),originalCapacity=changedCapacity.value;
changedCapacity.value='123';
changedCapacity.dispatchEvent(new bulkUI.window.Event('input',{bubbles:true}));
assert.equal(changedProductForm.querySelector('[type="submit"]').disabled,false,'Changing only capacity enables a new product');
changedCapacity.value=originalCapacity;
changedCapacity.dispatchEvent(new bulkUI.window.Event('input',{bubbles:true}));
assert.equal(changedProductForm.querySelector('[type="submit"]').disabled,true,'Restoring capacity disables the button again');
bulkUI.window.document.querySelector('[data-act="recordProductUnlink"]').click();
await waitFor(()=>bulkUI.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>aliasText(temp,x)==='レシート個別登録テスト固有'&&!x.linked_product_id),
 'unlink affects only the saved receipt item');
bulkUI.window.document.querySelector('[data-act="recordProductOpen"]').click();
const initialCandidateForm=bulkUI.window.document.getElementById('recordProductCreateForm');
assert.equal(initialCandidateForm.querySelector('[name="name"]').value,individualProduct.name,'The best existing candidate is preselected after unlink');
assert.equal(initialCandidateForm.querySelector('[type="submit"]').textContent,'新規登録する');
assert.equal(initialCandidateForm.querySelector('[type="submit"]').disabled,true,'Unchanged existing candidate must be tapped, not registered again');
assert.ok(initialCandidateForm.querySelector('[data-act="recordProductChoose"] .catalogue-candidate-end'),'Existing candidate has navigation affordance');
assert.ok(!temp.call('bootstrap').data.record_items.find(x=>aliasText(temp,x)==='レシート個別登録テスト固有')?.linked_product_id,'Opening the editor never writes the link');
{const x=bulkUI.window.document.getElementById('record-product-name');x.value='';x.dispatchEvent(new bulkUI.window.Event('input',{bubbles:true}));}
const productChoice=bulkUI.window.document.querySelector('[data-act="recordProductChoose"]');
assert.ok(productChoice,'registered products are available through the common picker');
const ownProduct=temp.call('bootstrap').data.products.find(p=>p.name==='レシート個別登録テスト固有');
bulkUI.window.document.querySelector('[data-act="recordProductChoose"][data-product-id="'+ownProduct.product_id+'"]').click();
await waitFor(()=>bulkUI.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  aliasText(temp,x)==='レシート個別登録テスト固有'&&x.linked_product_id===ownProduct.product_id),
 'same master is selected again without creating a duplicate');
bulkUI.window.close();
console.log('stage3: save-first receipt registration, unlink and re-selection OK');

/* v0.91: ChatGPT bulk candidates are references, not instructions to auto-create.
 * The explicit confirmation journals repeated names once and preserves linked rows. */
const bulkOriginal=temp.call('product.create',{
 household_item_id:null,name:'一括既存商品テスト',package_quantity:null,package_unit:null
},'op-bulk-exist-prod-abcdefghijklmn');
assert.equal(bulkOriginal.ok,true);
const bulkExistingId=bulkOriginal.data.entity.product_id;
const bulkSaved=temp.call('record.create',{
 record_type:'receipt',chain_id:temp.call('bootstrap').data.retail_chains[0].chain_id,record_date:'2026-11-10',
 items:[
  {non_ocr_name:'一括候補明細 A',quantity:1,line_total_tax_included:101,
   product_name_candidate:'一括新規商品テスト',candidate_match_type:'new',package_quantity_candidate:1440,package_unit_candidate:'g'},
  {non_ocr_name:'一括候補明細 B',quantity:1,line_total_tax_included:102,
   product_name_candidate:'一括新規商品テスト',candidate_match_type:'new',package_quantity_candidate:1440,package_unit_candidate:'g'},
  {non_ocr_name:'一括候補明細 C',quantity:1,line_total_tax_included:103,
   product_name_candidate:'一括既存商品テスト',candidate_match_type:'existing'},
  {non_ocr_name:'一括除外明細 D',quantity:1,line_total_tax_included:104,
   product_name_candidate:'一括対応先不明',candidate_match_type:'existing'},
  {non_ocr_name:'一括紐付済 E',quantity:1,line_total_tax_included:105,
   linked_product_id:bulkExistingId,
   product_name_candidate:'一括別新規商品テスト',candidate_match_type:'new'}
 ].map(line=>({raw_name:'',linked_product_id:null,...line}))
},'op-bulk-new-receipt-abcdefghijklmn');
assert.equal(bulkSaved.ok,true);
assert.equal(bulkSaved.data.items[0].package_quantity_candidate,1440);
assert.equal(bulkSaved.data.items[0].package_unit_candidate,'g');
const bulkRecordId=bulkSaved.data.record.record_id;
let bulkBatchSession=appSession(new IDBFactory());
await waitFor(()=>bulkBatchSession.window.KurashiLive.state().loaded&&
 !bulkBatchSession.window.KurashiLive.state().cached,
 'ChatGPT bulk saved candidates loaded on new device');
bulkBatchSession.window.document.querySelector('[data-tab="receipt"]').click();
const originalPlan=bulkBatchSession.window.KurashiLive.previewBulkReceiptProducts(bulkRecordId);
assert.equal(originalPlan.length,3,'only unlinked and unambiguous candidates are eligible');
assert.equal(Array.from(originalPlan,x=>x.action).join(','),'new,reuse,existing',
 'repeated new product candidate is reused and exact master is selected');
const receiptButton=bulkBatchSession.window.document.querySelector(
 '[data-act="recordDetail"][data-record-id="'+bulkRecordId+'"]');
assert.ok(receiptButton,'saved bulk receipt is listed on another device');
receiptButton.click();
assert.ok(bulkBatchSession.window.document.querySelector('[data-act="recordBulkPreview"].tertiary.scan-ai-entry'),'Bulk AI candidate registration uses the same AI action color class');
const aiCandidateName=bulkBatchSession.window.document.querySelector('.saved-receipt-card .scan-review-primary.scan-proposed-name:has(.scan-candidate-mark)');
assert.ok(aiCandidateName&&!aiCandidateName.classList.contains('scan-matched-product'),'AI candidate and confirmed product use distinct shared typography classes');
bulkBatchSession.window.document.querySelector('[data-act="recordBulkPreview"]').click();
const bulkDialog=bulkBatchSession.window.document.querySelector('.dialog-receipt-bulk');
assert.ok(bulkDialog&&bulkDialog.textContent.includes('一括新規商品テスト')&&
 bulkDialog.textContent.includes('一括既存商品テスト')&&bulkDialog.textContent.includes('1440g'));
assert.ok(!bulkDialog.textContent.includes('一括対応先不明'),
 'ambiguous existing-name guess is not offered for batch registration');
bulkBatchSession.window.document.querySelector('[data-dialog="confirmRecordBulk"]').click();
await waitFor(()=>bulkBatchSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.filter(x=>
  x.record_id===bulkRecordId&&x.linked_product_id).length===4,
 'three matching items all link through one persisted queue with linked original');
const afterBulk=temp.call('bootstrap').data;
assert.equal(afterBulk.products.filter(x=>x.name==='一括新規商品テスト').length,1,
 'two identical new ChatGPT suggestions create one product master');
const createdBulkProduct=afterBulk.products.find(x=>x.name==='一括新規商品テスト');
assert.equal(createdBulkProduct.package_quantity,1440,'AI capacity survives persisted receipt and bulk product registration');
assert.equal(createdBulkProduct.package_unit,'g');
const bulkLines=afterBulk.record_items.filter(x=>x.record_id===bulkRecordId)
 .sort((a,b)=>a.line_order-b.line_order);
assert.equal(bulkLines[0].linked_product_id,createdBulkProduct.product_id);
assert.equal(bulkLines[1].linked_product_id,createdBulkProduct.product_id);
assert.equal(bulkLines[2].linked_product_id,bulkExistingId);
assert.ok(!bulkLines[3].linked_product_id,'ambiguous candidate remains unlinked');
assert.equal(bulkLines[4].linked_product_id,bulkExistingId,'manual association is never overwritten');
assert.equal(bulkBatchSession.window.KurashiLive.previewBulkReceiptProducts(bulkRecordId).length,0,
 'once processed, bulk registration never offers duplicate operations');
bulkBatchSession.window.close();
console.log('stage4: explicit bulk confirmation, dedupe, ambiguous skip and multi-item linking OK');


/* COSTCO KitKat: receipt's printed spelling remains historical raw_name,
 * while the canonical master belongs to the household's "チョコ" item. */
const chocCreated=temp.call('item.create',{name:'チョコ'},
 'op-v61-chocolate-group-create-abcdefghijklmn');
assert.equal(chocCreated.ok,true);
const chocId=chocCreated.data.entity.household_item_id;
const kitStore=temp.call('bootstrap').data.retail_chains[0];
assert.ok(kitStore,'existing chain for receipt training');
const kitRaw='キットカットコイマッチャ10フクロ';
const kitCanonical='キットカット濃い抹茶10袋';
const kitJson={version:'kurashi-receipt-import-1',purchaseDate:'2026-11-02',
 storeName:kitStore.canonical_name,taxBasis:'included',taxTotal:null,
 receiptTotal:268,printedCount:1,items:[{
  name:kitRaw,code:'90697',quantity:1,unitPrice:268,
  grossAmount:268,discount:0,netAmount:268
 }]};
let kitSession=appSession();
await waitFor(()=>kitSession.window.KurashiLive.state().loaded,'KitKat receipt bootstrap');
await waitFor(()=>kitSession.window.KurashiLive.state().queued===0,
 'previous queued operations drain before KitKat registration');
assert.equal(await kitSession.window.KurashiLive.load(),true,
 'KitKat form uses fresh Sheets groups rather than an outdated cached snapshot');
kitSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(kitSession);
kitSession.window.eval(importer);
kitSession.window.document.getElementById('chatgpt-input').value=JSON.stringify(kitJson);
await completeOcrImport(kitSession);
assert.ok(kitSession.window.document.getElementById('scanConfirmForm'),
 'malformed name appears on receipt confirmation page');
const kitReview=kitSession.window.document.getElementById('scanConfirmForm');
assert.equal(kitReview.querySelector('.scan-ocr-name').textContent,kitRaw,
 'the scanned product spelling is retained before saving');
assert.equal(kitReview.querySelector('[data-act="scanPickExisting"]'),null,
 'the receipt review has no registration route');
kitReview.dispatchEvent(new kitSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!kitSession.window.document.querySelector('[data-act="recordProductOpen"]'),
 'saved KitKat receipt opens its detail');
assert.match(kitSession.window.document.querySelector('.detail-record-line').textContent,
 /キットカットコイマッチャ10フクロ/,
 'detail retains original OCR product spelling');
kitSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
const kitForm=kitSession.window.document.getElementById('recordProductCreateForm');
assert.ok(kitForm&&kitSession.window.document.querySelector('.product-registration-page'),
 'new product editor is one shared half sheet');
assert.equal(kitForm.querySelector('[name="group"]'),null);
assert.ok(kitForm.querySelector('[name="quantity"]'),
 'KitKat saved-receipt registration supports optional package capacity');
assert.equal(kitForm.querySelector('[name="name"]').value,kitRaw,
 'the OCR name pre-fills the editable master name');
kitForm.querySelector('[name="name"]').value=kitCanonical;
kitForm.dispatchEvent(new kitSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>kitSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.some(p=>p.name===kitCanonical)&&
 temp.call('bootstrap').data.record_items.some(x=>
  aliasText(temp,x)===kitRaw&&x.linked_product_id),
 'saved product name is linked to the original printed receipt item');
const kitSavedProduct=temp.call('bootstrap').data.products.find(x=>x.name===kitCanonical);
assert.ok(kitSavedProduct&&!kitSavedProduct.household_item_id);
const kitSavedLine=temp.call('bootstrap').data.record_items.find(x=>
 aliasText(temp,x)===kitRaw&&x.linked_product_id===kitSavedProduct.product_id);
assert.ok(kitSavedLine,'the receipt item keeps its own confirmed product ID');
try{
 await waitFor(()=>temp.call('bootstrap').data.receipt_name_mappings.some(x=>
  x.auto_match_product_id===kitSavedProduct.product_id&&x.chain_id===kitStore.chain_id&&
  x.normalized_receipt_name===kitRaw.toLocaleLowerCase('ja')),
  'an explicit saved item link trains its printed OCR alias');
}catch(err){
 console.log('SAVED_ALIAS_DIAGNOSTIC',JSON.stringify({
  state:kitSession.window.KurashiLive.state(),
  aliases:temp.call('bootstrap').data.receipt_name_mappings.filter(x=>x.chain_id===kitStore.chain_id),
  line:temp.call('bootstrap').data.record_items.find(x=>x.record_item_id===kitSavedLine.record_item_id),
  canonical:kitCanonical
 }));
 throw err;
}
kitSession.window.close();

// Product registration from a receipt is intentionally unlinked. Explicit
// post-registration master editing may later attach it to a household item,
// which reretail_chains its price comparison without adding a receipt-screen step.
const kitForLink=temp.call('bootstrap').data.products.find(p=>
 p.product_id===kitSavedProduct.product_id);
assert.ok(kitForLink&&!kitForLink.household_item_id);
assert.equal(temp.call('product.update',{
 product_id:kitForLink.product_id,version:Number(kitForLink.version),
 household_item_id:chocId
},'op-kit-deferred-group-link-abcdefghijklmn').ok,true,
 'a later product-master edit links the registered product to chocolate');

/* Real two-device receipt flow: the second iPhone uses its own IndexedDB
 * and the same Sheets-backed GAS snapshot, not the first phone's cache. */
const kitBaseline=temp.call('bootstrap').data;
const kitRecordCount=kitBaseline.records.length;
const kitAliasCount=kitBaseline.receipt_name_mappings.length;
let otherPhone=appSession(new IDBFactory());
await waitFor(()=>otherPhone.window.KurashiLive.state().loaded&&
 otherPhone.window.KurashiLive.catalogueOf(
  temp.call('bootstrap').data).products.some(p=>p.name===kitCanonical),
 'separate iPhone has loaded the shared KitKat product');
await waitFor(()=>!otherPhone.window.KurashiLive.state().cached,
 'other iPhone finished remote bootstrap');
otherPhone.window.document.querySelector('[data-tab="receipt"]').click();
const syncedKitLine=kitBaseline.record_items.find(x=>
 aliasText(temp,x)===kitRaw&&x.linked_product_id===kitSavedProduct.product_id);
assert.ok(syncedKitLine&&otherPhone.window.document.querySelector(
 '[data-record-id="'+syncedKitLine.record_id+'"]'),
 'second iPhone displays the first iPhone purchase record without product-name summary');
prepareOcrImport(otherPhone);
otherPhone.window.eval(importer);
otherPhone.window.document.getElementById('chatgpt-input').value=JSON.stringify(kitJson);
await completeOcrImport(otherPhone);
const duplicateKitReview=otherPhone.window.document.getElementById('scanConfirmForm');
assert.equal(duplicateKitReview.querySelector('[name="chain"]').value,kitStore.chain_id,
 'registered retailer is recognized on another iPhone');
assert.equal(duplicateKitReview.querySelector('[name="product-0"]'),null,
 'second iPhone also defers product linking until after receipt save');
assert.equal(duplicateKitReview.querySelector('.scan-ocr-name').textContent,kitRaw,
 'reimport does not replace original printed name');
assert.ok(duplicateKitReview.querySelector('[aria-label="登録商品と一致"]'),
 'second device displays its confirmed OCR-alias product before saving');
assert.equal(duplicateKitReview.querySelector('#scan-duplicate-warning'),null,
 'An identical receipt does not display unnecessary duplicate confirmation');
duplicateKitReview.dispatchEvent(new otherPhone.window.Event('submit',{
 bubbles:true,cancelable:true
}));
await waitFor(()=>temp.call('bootstrap').data.records.length===kitRecordCount+1,
 'An intentionally reimported same-content receipt can save without extra confirmation');
await waitFor(()=>otherPhone.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  x.record_id===temp.call('bootstrap').data.records.at(-1).record_id&&
  x.linked_product_id===kitSavedProduct.product_id),
 'The intentional second receipt auto-links its known OCR alias only after save');
assert.equal(temp.call('bootstrap').data.receipt_name_mappings.length,kitAliasCount,
 'Rereading the same name does not duplicate OCR alias data');
otherPhone.window.close();

// On the other phone, a genuinely new purchase with 2 units / 340 yen
// must retain the total (340), auto-link and yield a 170-yen unit price.
let newPurchasePhone=appSession(new IDBFactory());
await waitFor(()=>newPurchasePhone.window.KurashiLive.state().loaded&&
 !newPurchasePhone.window.KurashiLive.state().cached,
 'fresh second-device receipt load from Sheets');
newPurchasePhone.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(newPurchasePhone);
newPurchasePhone.window.eval(importer);
const newKitPurchase={...kitJson,purchaseDate:'2026-11-03',receiptTotal:340,
 items:[{...kitJson.items[0],quantity:2,unitPrice:170,grossAmount:340,netAmount:340}]};
newPurchasePhone.window.document.getElementById('chatgpt-input').value=
 JSON.stringify(newKitPurchase);
await completeOcrImport(newPurchasePhone);
const repeatedKitReview=newPurchasePhone.window.document.getElementById('scanConfirmForm');
assert.equal(repeatedKitReview.querySelector('[name="product-0"]'),null,
 'new purchase keeps product matching out of the input form');
assert.equal(repeatedKitReview.querySelector('[name="qty-0"]').value,'2');
assert.equal(repeatedKitReview.querySelector('[name="amount-0"]').value,'340');
assert.equal(repeatedKitReview.querySelector('#scan-duplicate-warning'),null,
 'No content-duplicate checkbox is rendered on any receipt');
repeatedKitReview.dispatchEvent(new newPurchasePhone.window.Event('submit',{
 bubbles:true,cancelable:true
}));
await waitFor(()=>temp.call('bootstrap').data.record_items.some(x=>
 x.linked_product_id===kitSavedProduct.product_id&&Number(x.quantity)===2&&
 Number(x.line_total_tax_included)===340),
 'second device saved exact tax-inclusive line total without multiplying by quantity');
await waitFor(()=>newPurchasePhone.window.KurashiLive.state().queued===0,
 'new purchase queue fully drained');
const kitAfterSecondPurchase=temp.call('bootstrap').data;
assert.equal(kitAfterSecondPurchase.products.filter(x=>x.name===kitCanonical).length,1,
 'rereading and buying again never creates duplicate product masters');
assert.equal(kitAfterSecondPurchase.receipt_name_mappings.filter(x=>
 x.chain_id===kitStore.chain_id&&x.normalized_receipt_name===kitRaw.toLocaleLowerCase('ja')).length,1,
 'rereading never creates duplicate OCR alias rows');
assert.equal(kitAfterSecondPurchase.records.length,kitRecordCount+2,
 'Both the intentionally repeated receipt and the new 2-point purchase are saved');
newPurchasePhone.window.close();

// A third independent device sees the new receipt and the correct unit price
// via the normal UI, not by a direct fake snapshot read alone.
let thirdPhone=appSession(new IDBFactory());
await waitFor(()=>thirdPhone.window.KurashiLive.state().loaded&&
 !thirdPhone.window.KurashiLive.state().cached,
 'third independent iPhone loaded fresh shared Sheets snapshot');
thirdPhone.window.document.querySelector('[data-tab="receipt"]').click();
assert.match(thirdPhone.window.document.body.textContent,/340円/,
 'new receipt appears on a different fresh iPhone');
// Saved OCR names must remain immutable, but a newly appended line must be
// editable and must survive the same durable record.update journal.
const purchasedLine=kitAfterSecondPurchase.record_items.find(x=>
 x.linked_product_id===kitSavedProduct.product_id&&Number(x.quantity)===2&&
 Number(x.line_total_tax_included)===340);
assert.ok(purchasedLine,'locate the actual 2x KitKat receipt');
const purchasedReceiptId=purchasedLine.record_id;
const storedName=aliasText(temp,purchasedLine);
thirdPhone.window.document.querySelector(
 '[data-act="recordDetail"][data-record-id="'+purchasedReceiptId+'"]').click();
let savedEditForm=await openSavedEdit(thirdPhone,'saved OCR receipt edit');
assert.equal(savedEditForm.querySelector('[name="name-0"]'),null,
 'original saved OCR name cannot be edited');
assert.equal(savedEditForm.querySelector('.scan-ocr-name').textContent,storedName,
 'saved original text is displayed unchanged');
thirdPhone.window.document.querySelector('[data-act="scanAddItem"]').click();
savedEditForm=thirdPhone.window.document.getElementById('scanConfirmForm');
assert.equal(savedEditForm.querySelector('[name="name-0"]'),null);
const addedLine=savedEditForm.querySelector('[name="name-1"]');
assert.ok(addedLine&&!addedLine.readOnly,
 'new line added to an existing receipt is editable');
addedLine.value='手入力の追加明細';
savedEditForm.querySelector('[name="qty-1"]').value='1';
savedEditForm.querySelector('[name="amount-1"]').value='99';
savedEditForm.dispatchEvent(new thirdPhone.window.Event('submit',{
 bubbles:true,cancelable:true
}));
await waitFor(()=>{
 const latest=temp.call('bootstrap');
 return latest.ok&&latest.data.record_items.filter(x=>
  x.record_id===purchasedReceiptId).length===2;
},'newly appended line to saved receipt is persisted and visible');
const updatedLines=temp.call('bootstrap').data.record_items.filter(x=>
 x.record_id===purchasedReceiptId);
assert.equal(updatedLines.filter(x=>aliasText(temp,x)===storedName).length,1,
 'record.update retains one original immutable OCR spelling');
assert.equal(updatedLines.filter(x=>aliasText(temp,x)==='手入力の追加明細').length,1,
 'record.update preserves the newly typed line');
assert.equal(updatedLines.find(x=>aliasText(temp,x)===storedName).line_total_tax_included,340,
 'editing existing receipt does not alter historical 2x KitKat line total');
await waitFor(()=>thirdPhone.window.KurashiLive.state().queued===0&&
 !!thirdPhone.window.document.querySelector('[data-tab="items"]'),
 'saved receipt editing returns to navigable detail after synchronization');
thirdPhone.window.document.querySelector('[data-tab="items"]')?.click();
await waitFor(()=>thirdPhone.window.document.body.textContent.includes('170円'),
 'day-to-day stock screen uses 340/2 = 170-yen minimum for registered KitKat');
thirdPhone.window.close();
console.log('v65: independent iPhones, same-receipt duplicate guard, 340/2 price, immutable OCR and appended-line edit all OK');

const pinchSession=appSession();
await waitFor(()=>pinchSession.window.KurashiLive.state().loaded,'pinch UI bootstrap');
const pinchEvent=new pinchSession.window.Event('gesturestart',{cancelable:true});
pinchSession.window.document.dispatchEvent(pinchEvent);
assert.equal(pinchEvent.defaultPrevented,true,'Safari page-pinch gesture suppressed');
const twoFingers=new pinchSession.window.Event('touchmove',{cancelable:true});
Object.defineProperty(twoFingers,'touches',{value:[{},{}]});
pinchSession.window.document.dispatchEvent(twoFingers);
assert.equal(twoFingers.defaultPrevented,true,'two-finger page scale suppressed');
const oneFinger=new pinchSession.window.Event('touchmove',{cancelable:true});
Object.defineProperty(oneFinger,'touches',{value:[{}]});
pinchSession.window.document.dispatchEvent(oneFinger);
assert.equal(oneFinger.defaultPrevented,false,'normal scroll and swipes stay available');
pinchSession.window.close();

let existingSession=appSession();
await waitFor(()=>existingSession.window.KurashiLive.state().loaded,
 'existing-product search session');
existingSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(existingSession);
existingSession.window.eval(importer);
const variant={...kitJson,receiptTotal:278,items:[{
 ...kitJson.items[0],name:'キットカット別レシート表記',unitPrice:278,grossAmount:278,netAmount:278
}]};
existingSession.window.document.getElementById('chatgpt-input').value=JSON.stringify(variant);
await completeOcrImport(existingSession);
const variantReview=existingSession.window.document.getElementById('scanConfirmForm');
assert.ok(variantReview&&!variantReview.querySelector('[data-act="scanPickExisting"]'));
assert.equal(variantReview.querySelector('.scan-ocr-name').textContent,'キットカット別レシート表記');
variantReview.dispatchEvent(new existingSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!existingSession.window.document.querySelector('[data-act="recordProductOpen"]'),
 'saved receipt exposes the shared product chooser');
existingSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
const existingSearch=existingSession.window.document.getElementById('record-product-name');
assert.ok(existingSearch,'registered product search is in the saved receipt detail');
existingSearch.value='キットカット濃い';
existingSearch.dispatchEvent(new existingSession.window.Event('input',{bubbles:true}));
const existingChoice=existingSession.window.document.querySelector(
 '[data-act="recordProductChoose"][data-product-id="'+kitSavedProduct.product_id+'"]');
assert.ok(existingChoice,'canonical master can be selected without a duplicate');
existingChoice.click();
await waitFor(()=>existingSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>aliasText(temp,x)==='キットカット別レシート表記'&&
  x.linked_product_id===kitSavedProduct.product_id),
 'printed spelling and selected product persist after saved receipt linking');
existingSession.window.close();
console.log('v61: KitKat canonical master, chocolate item link, original receipt name, alias and no-pinch gestures: OK');

/* v62: Product masters can exist without household_items, and a recognized
 * chain + the explicitly confirmed receipt alias links on re-import, even
 * when the initial receipt was never saved. */
const standaloneName='キットカット濃い抹茶10袋限定'; // Two added characters remain above the 85% similarity threshold.
const standaloneRaw='キットカットコイマッチャ10フクロ試験';
const standaloneChain=temp.call('store.create',{name:'コストコ'},
 'op-v62-costco-chain-create-abcdefghijklmn');
assert.equal(standaloneChain.ok,true);
const standaloneChainId=standaloneChain.data.entity.chain_id;
const standaloneJson={...kitJson,storeName:'COSTCO WHOLESALE',
  receiptTotal:268,items:[{...kitJson.items[0],name:standaloneRaw}]};
let standaloneSession=appSession();
await waitFor(()=>standaloneSession.window.KurashiLive.state().loaded,
 'standalone product and chain bootstrap');
await waitFor(()=>standaloneSession.window.KurashiLive.state().queued===0,
 'finish any earlier pending alias writes before refreshing chain options');
assert.equal(await standaloneSession.window.KurashiLive.load(),true,
 'refresh registered chains after pending writes have drained');
standaloneSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(standaloneSession);
standaloneSession.window.eval(importer);
standaloneSession.window.document.getElementById('chatgpt-input').value=JSON.stringify(standaloneJson);
await completeOcrImport(standaloneSession);
const standaloneForm=standaloneSession.window.document.getElementById('scanConfirmForm');
assert.equal(standaloneForm.querySelector('[name="chain"]').value,'__new__',
 'an unrecognized printed retailer opens the single new-store entry field');
standaloneForm.querySelector('[name="chain"]').value=standaloneChainId;
standaloneForm.querySelector('[name="chain"]').dispatchEvent(
 new standaloneSession.window.Event('change',{bubbles:true}));
await waitFor(()=>temp.call('bootstrap').data.retail_chains.some(x=>
 x.chain_id===standaloneChainId&&String(x.aliases).includes('COSTCO WHOLESALE')),
 'confirmed retailer spelling is remembered via existing retail_chains.aliases and queue');
assert.equal(standaloneForm.querySelector('[data-act="scanPickExisting"]'),null);
assert.ok(!standaloneForm.querySelector('[name="difference"]')&&
 !standaloneForm.querySelector('[name="confirmed"]'));
standaloneSession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new standaloneSession.window.Event('submit',{bubbles:true,cancelable:true}));
try{
 await waitFor(()=>!!standaloneSession.window.document.querySelector('[data-act="recordProductOpen"]'),
  'saved standalone receipt detail permits product registration');
}catch(err){
 console.log('STANDALONE_SAVE_DIAGNOSTIC',JSON.stringify({
  state:standaloneSession.window.KurashiLive.state(),
  feedback:standaloneSession.window.document.getElementById('scan-save-feedback')?.textContent,
  chain:standaloneSession.window.document.querySelector('[name="chain"]')?.value,
  date:standaloneSession.window.document.querySelector('[name="date"]')?.value,
  page:standaloneSession.window.document.body.textContent.slice(-800)
 }));
 throw err;
}
standaloneSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
const standaloneProductForm=standaloneSession.window.document.getElementById('recordProductCreateForm');
assert.ok(standaloneProductForm&&!standaloneProductForm.querySelector('[name="group"]'),
 'new product in shared half sheet allows leaving household link unset');
standaloneProductForm.querySelector('[name="name"]').value=standaloneName;
standaloneProductForm.dispatchEvent(new standaloneSession.window.Event(
 'submit',{bubbles:true,cancelable:true}));
const standaloneWarning=standaloneSession.window.document.querySelector('[data-dialog="confirmSimilarProduct"]');
assert.ok(standaloneWarning,'A similar existing product requires explicit new-registration confirmation');
standaloneWarning.click();
await waitFor(()=>standaloneSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.products.some(x=>x.name===standaloneName&&!x.household_item_id),
 'product.create with null household group syncs from saved receipt');
const standaloneProduct=temp.call('bootstrap').data.products.find(x=>x.name===standaloneName);
assert.ok(standaloneProduct);
await waitFor(()=>!!standaloneSession.window.document.querySelector('.household-setup-offer'),'Optional prompt is visible');
standaloneSession.window.document.querySelector('.head-title').click();
assert.equal(standaloneSession.window.document.querySelector('.household-setup-offer:not(.is-leaving)'),null,'Tapping elsewhere dismisses the prompt without setting a household');
assert.ok(!temp.call('bootstrap').data.products.find(p=>p.product_id===standaloneProduct.product_id).household_item_id);
await waitFor(()=>temp.call('bootstrap').data.receipt_name_mappings.some(x=>
 x.chain_id===standaloneChainId&&x.auto_match_product_id===standaloneProduct.product_id&&
 x.normalized_receipt_name===standaloneRaw.toLocaleLowerCase('ja')),
 'explicit selection learns OCR name for registered chain');
standaloneSession.window.close();
let readAgain=appSession();
await waitFor(()=>readAgain.window.KurashiLive.state().loaded,
 'second ChatGPT import with persisted product/store aliases');
readAgain.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(readAgain);
readAgain.window.eval(importer);
readAgain.window.document.getElementById('chatgpt-input').value=JSON.stringify(standaloneJson);
await completeOcrImport(readAgain);
const matchedReview=readAgain.window.document.getElementById('scanConfirmForm');
assert.equal(matchedReview.querySelector('[name="chain"]').value,standaloneChainId,
 're-read recognizes COSTCO WHOLESALE as registered コストコ');
assert.equal(matchedReview.querySelector('[name="product-0"]'),null,
 'automatic matching is deferred until after saving');
const totalText=matchedReview.querySelector('#scan-sum-text').textContent;
assert.match(totalText,/税込合計：/);
matchedReview.dispatchEvent(new readAgain.window.Event('submit',{
 bubbles:true,cancelable:true
}));
await waitFor(()=>readAgain.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
 x.linked_product_id===standaloneProduct.product_id&&aliasText(temp,x)===standaloneRaw),
 'exact OCR alias is linked automatically only after purchase is saved');
readAgain.window.close();
const dupStoreAlias=temp.call('store.alias.upsert',{
 chain_id:standaloneChainId,raw_alias:'COSTCO WHOLESALE'
},'op-v62-store-alias-newid-abcdefghijk');
assert.equal(dupStoreAlias.ok,true,'same store alias is idempotent with a new operation ID');
assert.equal(temp.call('store.alias.upsert',{
 chain_id:standaloneChainId,raw_alias:'COSTCO WHOLESALE'
},'op-v62-store-alias-newid-abcdefghijk').ok,true);
assert.equal(temp.call('store.alias.upsert',{
 chain_id:kitStore.chain_id,raw_alias:'COSTCO WHOLESALE'
},'op-v62-store-alias-conflict-abcdefghijk').error.code,'DUPLICATE',
 'alias cannot be silently assigned to a different chain');
const standaloneDirect=productFixture.call('product.create',{
 household_item_id:null,name:'日用品未設定単独商品の直接保存',
 package_quantity:null,package_unit:null
},'op-v62-null-group-direct-abcdefghijk');
assert.equal(standaloneDirect.ok,true,'GAS directly accepts an unlinked product master');
assert.equal(standaloneDirect.data.entity.household_item_id,'');
assert.equal(standaloneDirect.data.entity.household_item_order,'');
console.log('v62: nullable master, store alias learning, next receipt auto-link and checkbox removal OK');

/* v63: changing retailer leaves the printed OCR name untouched. Registered
 * product selection is performed on the saved receipt, not before purchase. */
let relinkSession=appSession();
await waitFor(()=>relinkSession.window.KurashiLive.state().loaded,
 'saved receipt retailer reassignment bootstrap');
await waitFor(()=>relinkSession.window.KurashiLive.state().queued===0);
await relinkSession.window.KurashiLive.load();
relinkSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(relinkSession);
relinkSession.window.eval(importer);
relinkSession.window.document.getElementById('chatgpt-input').value=JSON.stringify(standaloneJson);
await completeOcrImport(relinkSession);
const reviewField=name=>relinkSession.window.document
 .querySelector('#scanConfirmForm [name="'+name+'"]');
assert.equal(reviewField('product-0'),null,
 'product association no longer appears in receipt review');
reviewField('chain').value=kitStore.chain_id;
reviewField('chain').dispatchEvent(new relinkSession.window.Event('change',{bubbles:true}));
reviewField('chain').value=standaloneChainId;
reviewField('chain').dispatchEvent(new relinkSession.window.Event('change',{bubbles:true}));
assert.equal(relinkSession.window.document.querySelector('[name="name-0"]'),null);
assert.equal(relinkSession.window.document.querySelector('.scan-ocr-name').textContent,
 standaloneRaw,'OCR name remains immutable after retailer changes');
const priorRelinkIds=new Set(temp.call('bootstrap').data.record_items.map(x=>x.record_item_id));
relinkSession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new relinkSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!relinkSession.window.document.querySelector('[data-act="recordProductOpen"]')&&
 relinkSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>!priorRelinkIds.has(x.record_item_id)&&aliasText(temp,x)===standaloneRaw),
 'new saved receipt exposes common registered-product picker');
const relinkLine=temp.call('bootstrap').data.record_items.find(x=>!priorRelinkIds.has(x.record_item_id)&&aliasText(temp,x)===standaloneRaw);
assert.equal(relinkLine.linked_product_id,standaloneProduct.product_id,'Returning to the original retailer preserves exact automatic association');
relinkSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
const originalChangeForm=relinkSession.window.document.getElementById('recordProductCreateForm');
assert.ok(originalChangeForm,'Change uses the common sheet');
assert.equal(originalChangeForm.querySelector('[type="submit"]').disabled,true,'Unchanged product is not actionable');
assert.equal(originalChangeForm.querySelector('[data-act="recordProductChoose"][data-product-id="'+standaloneProduct.product_id+'"]'),null,'Currently linked product is excluded from change choices');
relinkSession.window.document.querySelector('[data-act="recordProductUnlink"]').click();
await waitFor(()=>!relinkSession.window.document.getElementById('recordProductCreateForm')&&
 !!relinkSession.window.document.querySelector('[data-act="recordProductOpen"]')&&
 relinkSession.window.KurashiLive.state().queued===0&&
 !temp.call('bootstrap').data.record_items.find(x=>x.record_item_id===relinkLine.record_item_id)?.linked_product_id,
 'current association is explicitly removed before testing manual reselection');
relinkSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
{const x=relinkSession.window.document.getElementById('record-product-name');x.value='';x.dispatchEvent(new relinkSession.window.Event('input',{bubbles:true}));}
const manualChoice=relinkSession.window.document.querySelector(
 '[data-act="recordProductChoose"][data-product-id="'+standaloneProduct.product_id+'"]');
assert.ok(manualChoice,'previously saved product is available for explicit selection');
manualChoice.click();
await waitFor(()=>relinkSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  x.record_item_id===relinkLine.record_item_id&&aliasText(temp,x)===standaloneRaw&&x.linked_product_id===standaloneProduct.product_id),
 'manual saved-receipt product choice persists on the new receipt after retailer edit');
relinkSession.window.close();
console.log('v63: retailer change and saved-receipt manual product association OK');

/* v64: historical OCR aliases and shelf records still resolve products, but
 * receipt linking is deferred until the receipt is saved. */
const historyRaw='かたかな・直売X-123',historyCanonical='履歴から再照合する商品A';
const historyProduct=temp.call('product.create',{
 household_item_id:null,name:historyCanonical,package_quantity:null,package_unit:null
},'op-v64-history-product-abcdefghijk');
assert.equal(historyProduct.ok,true);
const historyId=historyProduct.data.entity.product_id;
assert.equal(temp.call('record.create',{
 record_type:'receipt',chain_id:kitStore.chain_id,record_date:'2026-11-01',
 items:[{raw_name:historyRaw,linked_product_id:historyId,quantity:1,
  line_total_tax_included:221}]
},'op-v64-history-receipt-abcdefghijk').ok,true);
assert.equal(temp.call('bootstrap').data.receipt_name_mappings.filter(a=>
 a.auto_match_product_id===historyId).length,1,'original printed OCR alias is retained');
let historySession=appSession();
await waitFor(()=>historySession.window.KurashiLive.state().loaded);
await waitFor(()=>historySession.window.KurashiLive.state().queued===0);
await historySession.window.KurashiLive.load();
historySession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(historySession);
historySession.window.eval(importer);
const historyJson={...kitJson,storeName:'コストコ',purchaseDate:'2026-11-03',
 receiptTotal:221,items:[{...kitJson.items[0],name:historyRaw,
  unitPrice:221,grossAmount:221,netAmount:221}]};
historySession.window.document.querySelector('#chatgpt-input').value=JSON.stringify(historyJson);
await completeOcrImport(historySession);
const hfield=name=>historySession.window.document.querySelector('#scanConfirmForm [name="'+name+'"]');
assert.equal(hfield('product-0'),null,'known aliases do not create receipt entry product controls');
assert.equal(historySession.window.document.querySelector('.scan-ocr-name').textContent,historyRaw);
assert.equal(hfield('name-0'),null,'printed OCR name remains read-only');
historySession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new historySession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>historySession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.filter(x=>
  aliasText(temp,x)===historyRaw&&x.linked_product_id===historyId).length>=2,
 'historical alias identifies product only after another receipt is saved');
historySession.window.close();

historySession=appSession();
await waitFor(()=>historySession.window.KurashiLive.state().loaded);
historySession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(historySession);
historySession.window.eval(importer);
const changedHistoryRaw='カタカナ 直売X123';
historySession.window.document.getElementById('chatgpt-input').value=JSON.stringify({
 ...historyJson,items:[{...historyJson.items[0],name:changedHistoryRaw}]
});
await completeOcrImport(historySession);
assert.equal(hfield('product-0'),null);
historySession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new historySession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!historySession.window.document.querySelector('[data-act="recordProductOpen"]'),
 'similar but unconfirmed spelling can be linked after receipt save');
assert.match(historySession.window.document.body.textContent,/商品候補|商品未特定/,
 'near-name candidates are not automatically confirmed');
historySession.window.document.querySelector('[data-act="recordProductOpen"]').click();
{const x=historySession.window.document.getElementById('record-product-name');x.value='';x.dispatchEvent(new historySession.window.Event('input',{bubbles:true}));}
const historyOption=historySession.window.document.querySelector(
 '[data-act="recordProductChoose"][data-product-id="'+historyId+'"]');
assert.ok(historyOption,'manual selection can resolve a near-name spelling');
historyOption.click();
await waitFor(()=>historySession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  aliasText(temp,x)===changedHistoryRaw&&x.linked_product_id===historyId),
 'confirmed manual choice is stored without rewriting the OCR print');
historySession.window.close();

/* Value tags continue using shared records and still train OCR aliases. */
const shelfRaw='値札から再照合する印字名';
assert.equal(temp.call('record.create',{
 record_type:'price_tag',chain_id:kitStore.chain_id,record_date:'2026-11-02',
 items:[{raw_name:shelfRaw,linked_product_id:historyId,quantity:1,
  line_total_tax_included:215}]
},'op-v64-shelf-record-abcdefghijk').ok,true);
let shelfSession=appSession();
await waitFor(()=>shelfSession.window.KurashiLive.state().loaded);
await shelfSession.window.KurashiLive.load();
shelfSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(shelfSession);
shelfSession.window.eval(importer);
shelfSession.window.document.querySelector('#chatgpt-input').value=JSON.stringify({
 ...historyJson,receiptTotal:215,
 items:[{...historyJson.items[0],name:shelfRaw,unitPrice:215,grossAmount:215,netAmount:215}]
});
await completeOcrImport(shelfSession);
assert.equal(shelfSession.window.document.querySelector('[name="product-0"]'),null,
 'even shelf-trained products are linked only after a receipt is saved');
shelfSession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new shelfSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>shelfSession.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.record_items.some(x=>
  aliasText(temp,x)===shelfRaw&&x.linked_product_id===historyId),
 'saved receipt recognizes the shelf-trained OCR name');
shelfSession.window.close();

/* Two different products with the same OCR name never auto-link ambiguously. */
const conflict=temp.call('product.create',{
 household_item_id:null,name:'別商品B（明細名の競合試験）',package_quantity:null,package_unit:null
},'op-v64-conflict-product-abcdefghijk');
assert.equal(conflict.ok,true);
const conflictChain=temp.call('store.create',{name:'OCR名競合検証専用チェーン'},
 'op-v64-conflict-chain-abcdefghijk');
assert.equal(conflictChain.ok,true);
const conflictChainId=conflictChain.data.entity.chain_id;
assert.notEqual(conflictChainId,kitStore.chain_id);
assert.notEqual(conflictChainId,standaloneChainId);
assert.equal(temp.call('record.create',{
 record_type:'receipt',chain_id:conflictChainId,record_date:'2026-11-01',
 items:[{raw_name:historyRaw,linked_product_id:conflict.data.entity.product_id,
  quantity:1,line_total_tax_included:222}]
},'op-v64-conflict-record-abcdefghijk').ok,true);
const competingAliases=temp.call('bootstrap').data.receipt_name_mappings.filter(a=>
 a.normalized_receipt_name===historyRaw.normalize('NFKC').toLocaleLowerCase('ja'));
assert.ok(competingAliases.some(a=>a.chain_id===kitStore.chain_id&&a.auto_match_product_id===historyId));
assert.ok(competingAliases.some(a=>a.chain_id===conflictChainId&&
 a.auto_match_product_id===conflict.data.entity.product_id));
let conflictSession=appSession();
await waitFor(()=>conflictSession.window.KurashiLive.state().loaded);
await conflictSession.window.KurashiLive.load();
conflictSession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(conflictSession);
conflictSession.window.eval(importer);
conflictSession.window.document.querySelector('#chatgpt-input').value=JSON.stringify({
 ...historyJson,storeName:'初めての不明チェーンXY'
});
await completeOcrImport(conflictSession);
assert.equal(conflictSession.window.document.querySelector('[name="product-0"]'),null);
conflictSession.window.document.querySelector('#scanConfirmForm').dispatchEvent(
 new conflictSession.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>!!conflictSession.window.document.querySelector('[data-act="recordProductOpen"]'),
 'unknown retailer receipt can be saved without assigning an ambiguous product');
assert.match(conflictSession.window.document.body.textContent,/商品候補|商品未特定/);
conflictSession.window.document.querySelector('[data-act="recordProductOpen"]').click();
{const x=conflictSession.window.document.getElementById('record-product-name');x.value='';x.dispatchEvent(new conflictSession.window.Event('input',{bubbles:true}));}
assert.ok(conflictSession.window.document.querySelectorAll(
 '[data-act="recordProductChoose"]').length>=2,
 'ambiguous OCR spellings allow explicit product selection');
conflictSession.window.close();

/* Removing an item-group association never deletes its product master or
 * rewrites historical record_items.product_id values. */
const kitCurrent=temp.call('bootstrap').data.products.find(p=>
 p.product_id===kitSavedProduct.product_id);
assert.equal(temp.call('product.update',{
 product_id:kitCurrent.product_id,version:Number(kitCurrent.version),household_item_id:null
},'op-v64-product-unlink-abcdefghijk').ok,true);
assert.ok(temp.call('bootstrap').data.products.some(p=>
 p.product_id===kitSavedProduct.product_id&&!p.household_item_id));
assert.ok(temp.call('bootstrap').data.record_items.some(x=>
 aliasText(temp,x)===kitRaw&&x.linked_product_id===kitSavedProduct.product_id));
console.log('v64: OCR history, shelf OCR training, ambiguous names, master unlink after save OK');

/* v65: manage independent product masters without linking to a daily item. */
let masterUI=appSession();
await waitFor(()=>masterUI.window.KurashiLive.state().loaded,'master management bootstrap');
await waitFor(()=>masterUI.window.KurashiLive.state().queued===0,'prior master operations drained');
assert.equal(await masterUI.window.KurashiLive.load(),true,'master management current snapshot');
masterUI.window.document.querySelector('[data-tab="settings"]').click();
const settingsMaster=masterUI.window.document.querySelector('[data-act="masterProducts"]');
assert.ok(settingsMaster,'Settings links to the independent product master');
settingsMaster.click();
assert.ok(masterUI.window.document.querySelector('#master-product-results'),
 'master list is visible without any item selected');
const masterSearch=masterUI.window.document.querySelector('#master-product-query');
const masterClear=masterUI.window.document.querySelector('[data-search-clear="master-product-query"]');
const masterAdd=masterUI.window.document.querySelector('[data-act="masterProductNew"]');
const masterResults=masterUI.window.document.querySelector('#master-product-results');
assert.ok(masterSearch?.closest('.ui-search')&&masterClear,
 'Master search is the common searchable field with clear control');
assert.equal(masterAdd,null,'Standalone master creation is removed');
const masterOriginalCount=masterResults.querySelectorAll('[data-act="masterProductEdit"]').length;
assert.ok(masterOriginalCount>0,'Master catalogue starts with existing rows');
masterSearch.dispatchEvent(new masterUI.window.Event('compositionstart',{bubbles:true}));
masterSearch.value='存在しない商品ZZZ9999';
masterSearch.dispatchEvent(new masterUI.window.Event('input',{bubbles:true}));
assert.equal(masterResults.querySelectorAll('[data-act="masterProductEdit"]').length,
 masterOriginalCount,'IME composition does not re-render product rows');
masterSearch.dispatchEvent(new masterUI.window.Event('compositionend',{bubbles:true}));
assert.equal(masterResults.querySelectorAll('[data-act="masterProductEdit"]').length,0,
 'IME finalization filters to zero matching products');
assert.ok(masterResults.textContent.includes('該当する商品はありません'),
 'Zero-result state stays available');
assert.ok(!masterClear.hidden,'Common clear action shows for nonempty query');
masterClear.click();
assert.equal(masterSearch.value,'','Common clear resets the native search field');
assert.equal(masterResults.querySelectorAll('[data-act="masterProductEdit"]').length,
 masterOriginalCount,'Common clear reretail_chains all master product rows');
// Seed a legacy unlinked master to exercise management without offering standalone creation.
const seededMaster=temp.call('product.create',{household_item_id:null,name:'マスタ単独登録テストC',package_quantity:null,package_unit:null},'op-master-legacy-fixture-abcdefghijklmn');
assert.equal(seededMaster.ok,true);
const createdMaster=seededMaster.data.entity;
await masterUI.window.KurashiLive.load();
await waitFor(()=>!!masterUI.window.document.querySelector(
 '[data-act="masterProductEdit"][data-product-id="'+createdMaster.product_id+'"]'),
 'newly created product appears in searchable master list');
masterUI.window.document.querySelector(
 '[data-act="masterProductEdit"][data-product-id="'+createdMaster.product_id+'"]').click();
const editMaster=masterUI.window.document.querySelector('#masterProductForm');
assert.ok(editMaster,'standalone product can be edited without an item link');
editMaster.querySelector('[name="name"]').value='マスタ単独編集テストC';
editMaster.dispatchEvent(new masterUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>temp.call('bootstrap').data.products.some(p=>
 p.product_id===createdMaster.product_id&&p.name==='マスタ単独編集テストC'),
 'product master edit reaches Sheets');
await waitFor(()=>masterUI.window.KurashiLive.state().queued===0,
 'previous product edit completed');
// Household assignment is a separate action; product edits and history are unaffected.
const historyBeforeMasterLink=temp.call('bootstrap').data.record_items.map(x=>x.linked_product_id).join('|');
const masterHouseholdButton=()=>masterUI.window.document.querySelector('.master-product-entry [data-act="receiptHouseholdLink"][data-product-id="'+createdMaster.product_id+'"]');
await waitFor(()=>!!masterHouseholdButton(),'Separate household action is available');
masterHouseholdButton().click();
let groupSheet=masterUI.window.document.querySelector('.master-group-picker-overlay');
assert.ok(groupSheet&&groupSheet.querySelector('#master-group-search'),'Common searchable household sheet');
assert.equal(masterUI.window.document.body.style.position,'fixed');
assert.ok(groupSheet.querySelector('[data-ui-choice=""]'));
assert.ok(groupSheet.querySelector('[data-ui-choice="'+chocId+'"]'));
const groupSearch=groupSheet.querySelector('#master-group-search');
const groupResults=groupSheet.querySelector('#master-group-results');
const groupCount=groupResults.querySelectorAll('.ui-choice-row').length;
groupSearch.dispatchEvent(new masterUI.window.Event('compositionstart',{bubbles:true}));
groupSearch.value='候補なしQQQ999';
groupSearch.dispatchEvent(new masterUI.window.Event('input',{bubbles:true}));
assert.equal(groupResults.querySelectorAll('.ui-choice-row').length,groupCount);
groupSearch.dispatchEvent(new masterUI.window.Event('compositionend',{bubbles:true}));
assert.equal(groupResults.querySelectorAll('.ui-choice-row').length,0);
groupSheet.querySelector('[data-search-clear="master-group-search"]').click();
assert.ok(groupResults.querySelector('[data-ui-choice="'+chocId+'"]'));
groupSheet.querySelector('.sheet-close').click();
assert.equal(masterUI.window.document.querySelector('.master-group-picker-overlay'),null);
assert.equal(masterUI.window.document.body.style.position,'');
masterHouseholdButton().click();
masterUI.window.document.querySelector('.master-group-picker-overlay [data-ui-choice="'+chocId+'"]').click();
assert.ok(masterUI.window.document.querySelector('[data-dialog="confirmMasterGroupChange"]'));
masterUI.window.document.querySelector('[data-dialog="cancel"]').click();
assert.ok(!temp.call('bootstrap').data.products.find(p=>p.product_id===createdMaster.product_id).household_item_id,'Cancel does not change the group');
masterHouseholdButton().click();
masterUI.window.document.querySelector('.master-group-picker-overlay [data-ui-choice="'+chocId+'"]').click();
masterUI.window.document.querySelector('[data-dialog="confirmMasterGroupChange"]').click();
await waitFor(()=>masterUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.products.some(p=>p.product_id===createdMaster.product_id&&p.household_item_id===chocId),'Household link persists');
masterUI.window.document.querySelector('[data-act="masterProductEdit"][data-product-id="'+createdMaster.product_id+'"]').click();
const masterEditForm=masterUI.window.document.getElementById('masterProductForm');
assert.equal(masterEditForm.querySelector('[name="group"]'),null);
masterEditForm.querySelector('[name="name"]').value='マスタ紐付け後に編集C';
masterEditForm.dispatchEvent(new masterUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>masterUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.products.some(p=>p.product_id===createdMaster.product_id&&p.name==='マスタ紐付け後に編集C'&&p.household_item_id===chocId),'Product edit leaves household association unchanged');
masterHouseholdButton().click();
masterUI.window.document.querySelector('.master-group-picker-overlay [data-ui-choice=""]').click();
masterUI.window.document.querySelector('[data-dialog="confirmMasterGroupChange"]').click();
await waitFor(()=>masterUI.window.KurashiLive.state().queued===0&&temp.call('bootstrap').data.products.some(p=>p.product_id===createdMaster.product_id&&!p.household_item_id),'Unlink preserves master ID');
assert.equal(temp.call('bootstrap').data.record_items.map(x=>x.linked_product_id).join('|'),historyBeforeMasterLink,'Relinking does not rewrite history');
assert.equal(masterUI.window.document.querySelector('[data-act="masterProductNew"]'),null);
masterUI.window.close();
console.log('v86: master create/edit, searchable item links, confirmations, unlink and history preservation OK');


/* v86.1: the OCR alias manager uses a single searchable picker and preserves history. */
let aliasUI=appSession();
await waitFor(()=>aliasUI.window.KurashiLive.state().loaded,'alias manager bootstrap');
await waitFor(()=>aliasUI.window.KurashiLive.state().queued===0,'alias manager previous queue drained');
assert.equal(await aliasUI.window.KurashiLive.load(),true,'alias manager loads server state');
const aliasSnapshot=temp.call('bootstrap').data;
const chosenAlias=aliasSnapshot.receipt_name_mappings.find(a=>
 aliasSnapshot.record_items.some(line=>line.receipt_name_id===a.receipt_name_id)&&
 a.auto_match_product_id&&aliasSnapshot.products.some(p=>p.product_id===a.auto_match_product_id));
assert.ok(chosenAlias,'saved OCR alias has an original purchase record and linked product');
const alternateMaster=aliasSnapshot.products.find(p=>p.product_id!==chosenAlias.auto_match_product_id);
assert.ok(alternateMaster,'at least two registered products for linking test');
const originalLinkedId=chosenAlias.auto_match_product_id;
const historicalLineIds=JSON.stringify(aliasSnapshot.record_items.map(line=>[line.record_item_id,line.linked_product_id,line.receipt_name_id]));
aliasUI.window.document.querySelector('[data-tab="settings"]').click();
// Retain regression coverage of the internal legacy alias route, no longer exposed in settings.
const legacyAliasAction=aliasUI.window.document.createElement('button');
legacyAliasAction.dataset.act='aliasManage';
aliasUI.window.document.getElementById('app').appendChild(legacyAliasAction);
legacyAliasAction.click();
const aliasList=aliasUI.window.document.querySelector('#alias-results');
const aliasSearch=aliasUI.window.document.querySelector('#alias-query');
const aliasClear=aliasUI.window.document.querySelector('[data-search-clear="alias-query"]');
assert.ok(aliasList&&aliasSearch&&aliasClear,'alias manager search and list display');
assert.equal(aliasList.querySelectorAll('[data-alias-form]').length,0,
 'Read-only alias cards do not generate a save form per alias');
assert.equal(aliasList.querySelectorAll('.ui-select').length,0,
 'Read-only list never expands every product into a dropdown');
const aliasCount=aliasList.querySelectorAll('[data-act="aliasPickerOpen"]').length;
assert.ok(aliasCount>0,'at least one linked OCR name is visible');
aliasSearch.dispatchEvent(new aliasUI.window.Event('compositionstart',{bubbles:true}));
aliasSearch.value='存在しないOCR名テストZZZZ99';
aliasSearch.dispatchEvent(new aliasUI.window.Event('input',{bubbles:true}));
assert.equal(aliasList.querySelectorAll('[data-act="aliasPickerOpen"]').length,aliasCount,
 'Searching during Japanese conversion preserves alias list rows');
aliasSearch.dispatchEvent(new aliasUI.window.Event('compositionend',{bubbles:true}));
assert.equal(aliasList.querySelectorAll('[data-act="aliasPickerOpen"]').length,0,
 'Alias search narrows after IME text is finalized');
aliasClear.click();
assert.equal(aliasSearch.value,'','Common clear button resets alias search');
assert.equal(aliasList.querySelectorAll('[data-act="aliasPickerOpen"]').length,aliasCount,
 'Clearing search reretail_chains all alias cards');
const chosenAliasRow=aliasList.querySelector('[data-alias-id="'+chosenAlias.receipt_name_id+'"]');
assert.ok(chosenAliasRow,'historical OCR alias is visible for editing');
assert.ok(chosenAliasRow.textContent.includes('店舗：'),
 'OCR card displays a familiar store label');
chosenAliasRow.click();
let aliasModal=aliasUI.window.document.querySelector('.alias-product-picker-overlay');
assert.ok(aliasModal?.querySelector('#alias-product-search'),
 'Alias card opens the shared searchable product choice sheet');
assert.equal(aliasUI.window.document.body.style.position,'fixed',
 'Alias sheet locks the iPhone background scroll');
const productSearch=aliasModal.querySelector('#alias-product-search');
const productResults=aliasModal.querySelector('#alias-product-results');
const productCount=productResults.querySelectorAll('.ui-choice-row').length;
productSearch.dispatchEvent(new aliasUI.window.Event('compositionstart',{bubbles:true}));
productSearch.value='存在しない商品ZZZZ99';
productSearch.dispatchEvent(new aliasUI.window.Event('input',{bubbles:true}));
assert.equal(productResults.querySelectorAll('.ui-choice-row').length,productCount,
 'Product candidates remain stable while IME is composing');
productSearch.dispatchEvent(new aliasUI.window.Event('compositionend',{bubbles:true}));
assert.equal(productResults.querySelectorAll('.ui-choice-row').length,0,
 'Product candidates filter after composition');
aliasModal.querySelector('[data-search-clear="alias-product-search"]').click();
assert.ok(productResults.querySelector('[data-ui-choice="'+alternateMaster.product_id+'"]'),
 'Clear reretail_chains existing products without reopening the sheet');
aliasModal.querySelector('.sheet-close').click();
assert.equal(aliasUI.window.document.querySelector('.alias-product-picker-overlay'),null,
 'Canceling sheet does not change the OCR dictionary');
assert.equal(aliasUI.window.document.body.style.position,'',
 'Sheet dismissal reretail_chains background scroll');
chosenAliasRow.click();
aliasModal=aliasUI.window.document.querySelector('.alias-product-picker-overlay');
aliasModal.querySelector('[data-ui-choice="'+alternateMaster.product_id+'"]').click();
assert.ok(aliasUI.window.document.querySelector('[data-dialog="confirmAliasLink"]'),
 'Alias link requires a dedicated confirmation dialog');
assert.equal(temp.call('bootstrap').data.receipt_name_mappings.find(a=>a.receipt_name_id===chosenAlias.receipt_name_id).auto_match_product_id,
 originalLinkedId,'Selecting candidate does not write to Sheets yet');
aliasUI.window.document.querySelector('[data-dialog="cancel"]').click();
assert.equal(aliasUI.window.document.querySelector('.dialog-back'),null,
 'Canceling alias change closes the confirmation');
assert.equal(temp.call('bootstrap').data.receipt_name_mappings.find(a=>a.receipt_name_id===chosenAlias.receipt_name_id).auto_match_product_id,
 originalLinkedId,'Cancel does not change the OCR alias');
chosenAliasRow.click();
aliasModal=aliasUI.window.document.querySelector('.alias-product-picker-overlay');
aliasModal.querySelector('[data-ui-choice="'+alternateMaster.product_id+'"]').click();
aliasUI.window.document.querySelector('[data-dialog="confirmAliasLink"]').click();
await waitFor(()=>aliasUI.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.receipt_name_mappings.find(a=>a.receipt_name_id===chosenAlias.receipt_name_id)?.auto_match_product_id===
 alternateMaster.product_id,'Alias change reaches Sheets through existing queue');
assert.equal(JSON.stringify(temp.call('bootstrap').data.record_items.map(line=>[line.record_item_id,line.linked_product_id,line.receipt_name_id])),
 historicalLineIds,'Relinking the OCR name never rewrites saved receipt lines');
const relinkedRow=aliasUI.window.document.querySelector('[data-alias-id="'+chosenAlias.receipt_name_id+'"]');
assert.ok(relinkedRow,'Alias remains visible after reassignment');
relinkedRow.click();
aliasModal=aliasUI.window.document.querySelector('.alias-product-picker-overlay');
aliasModal.querySelector('[data-ui-choice=""]').click();
assert.ok(aliasUI.window.document.querySelector('[data-dialog="confirmAliasLink"]'),
 'Unlinking uses the same selection and explicit confirmation');
aliasUI.window.document.querySelector('[data-dialog="confirmAliasLink"]').click();
await waitFor(()=>aliasUI.window.KurashiLive.state().queued===0&&
 !temp.call('bootstrap').data.receipt_name_mappings.find(a=>a.receipt_name_id===chosenAlias.receipt_name_id)?.auto_match_product_id,
 'Alias becomes unlinked without deleting the OCR dictionary entry');
const unlinkedRow=aliasUI.window.document.querySelector('[data-alias-id="'+chosenAlias.receipt_name_id+'"]');
assert.ok(unlinkedRow?.textContent.includes('商品未設定'),
 'Unlinked OCR name is visible in the same list');
unlinkedRow.click();
aliasModal=aliasUI.window.document.querySelector('.alias-product-picker-overlay');
aliasModal.querySelector('[data-ui-choice="'+originalLinkedId+'"]').click();
aliasUI.window.document.querySelector('[data-dialog="confirmAliasLink"]').click();
await waitFor(()=>aliasUI.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.receipt_name_mappings.find(a=>a.receipt_name_id===chosenAlias.receipt_name_id)?.auto_match_product_id===
 originalLinkedId,'Original OCR mapping restored for later regression tests');
assert.equal(JSON.stringify(temp.call('bootstrap').data.record_items.map(line=>[line.record_item_id,line.linked_product_id,line.receipt_name_id])),
 historicalLineIds,'OCR mapping changes preserve all historical receipt item IDs');
assert.equal(await aliasUI.window.KurashiLive.linkAlias(chosenAlias.receipt_name_id,originalLinkedId),false,
 'Selecting the already linked product is a no-op without a new queue item');
assert.equal(aliasUI.window.KurashiLive.state().queued,0,
 'No-op alias selection keeps the IndexedDB operation queue empty');
aliasUI.window.close();
console.log('v86.1: OCR alias list, shared picker, IME, confirmation, unlink and history preservation OK');
/* The preview receipt schema is intentionally compact. Master tables are retained. */
assert.equal(Object.keys(schema).length,9,'unused receipt_rules sheet is absent');
for(const column of ['raw_name','category_id','price_eligible','inferred_name'])
 assert.ok(!schema.record_items.includes(column),'legacy receipt column removed: '+column);
assert.ok(!schema.records.includes('raw_store_name'),'raw store name is removed');
assert.ok(schema.record_items.includes('receipt_name_id'),'OCR alias pointer remains');
assert.ok(schema.record_items.includes('product_name_candidate'),'product candidate is stored');
assert.equal(recordFixture.call('bootstrap').ok,true,'compact sheet headers pass bootstrap');
const rejectedLegacy=recordFixture.call('record.create',{
 record_type:'receipt',chain_id:newChainId,record_date:'2026-11-08',
 items:[{raw_name:'旧項目拒否',linked_product_id:null,quantity:1,line_total_tax_included:120,
  inferred_name:'不必要な別名'}]
},'op-schema-reject-legacy-abcdef12345');
assert.equal(rejectedLegacy.error.code,'BAD_REQUEST','unused persistence fields are not accepted');

// The yellow quantity warning must clear when the user re-enters even "1".
let qtySession=appSession(new IDBFactory());
await waitFor(()=>qtySession.window.KurashiLive.state().loaded,'uncertain quantity test bootstrap');
qtySession.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(qtySession);
qtySession.window.document.getElementById('chatgpt-input').value=JSON.stringify({
 version:'kurashi-receipt-import-1',purchaseDate:'2026-11-02',
 storeName:kitStore.canonical_name,receiptTotal:340,
 items:[{name:'数量未確認テストOCR名',quantity:null,netAmount:340,nameCandidate:null}]
});
await completeOcrImport(qtySession);
const qtyField=qtySession.window.document.querySelector('#scanConfirmForm [name="qty-0"]');
assert.equal(qtyField.value,'1','unconfirmed OCR quantity defaults to one');
assert.ok(qtyField.closest('.formfield').classList.contains('ui-field-warning'));
assert.match(qtySession.window.document.querySelector('#scanConfirmForm').textContent,/数量を確認/);
qtyField.value='1';
qtyField.dispatchEvent(new qtySession.window.Event('input',{bubbles:true}));
assert.ok(!qtyField.closest('.formfield').classList.contains('ui-field-warning'),
 'even confirming one by re-entry clears the shared yellow field');
assert.equal(qtySession.window.document.querySelector('[data-field-hint="qty-0"]').hidden,true,
 'yellow inline note clears after quantity entry');
qtySession.window.close();
console.log('v65: quantity unknown defaults to yellow one; re-entering one clears warning OK');

console.log('schema: 11 tables, compact receipt columns, and strict API payload OK');

// v68: photos with unreliable OCR can still be saved, without poisoning OCR aliases.
const manualChain=recordFixture.call('store.create',{name:'OCR保存分離検証店'},
 'op-v68-manual-chain-abcdefghijk');
assert.equal(manualChain.ok,true);
const manualBefore=recordFixture.db.receipt_name_mappings.length;
const photographed=recordFixture.call('record.create',{
 record_type:'receipt',chain_id:manualChain.data.entity.chain_id,
 record_date:'2026-10-12',
 items:[{raw_name:'',non_ocr_name:'メリノクルーネックカーディガン',
  linked_product_id:null,quantity:1,line_total_tax_included:2990}]
},'op-v68-photo-confirmed-abcdefghijk');
assert.equal(photographed.ok,true,'photo confirmed row can be saved without product registration');
assert.equal(photographed.data.items[0].non_ocr_name,'メリノクルーネックカーディガン');
assert.equal(photographed.data.items[0].receipt_name_id,'','photo confirmed record has no OCR alias');
assert.equal(recordFixture.db.receipt_name_mappings.length,manualBefore,'manual row never teaches OCR aliases');
assert.equal(recordFixture.call('bootstrap').data.record_items.find(
 x=>x.record_id===photographed.data.record.record_id).non_ocr_name,
 'メリノクルーネックカーディガン',
 'confirmed name survives bootstrap without changing existing workbook');
const badBoth=recordFixture.call('record.create',{
 record_type:'receipt',chain_id:manualChain.data.entity.chain_id,
 record_date:'2026-10-12',
 items:[{raw_name:'2000211787545',non_ocr_name:'メリノクルーネックカーディガン',
  linked_product_id:null,quantity:1,line_total_tax_included:2990}]
},'op-v68-mixed-name-abcdefghijk');
assert.equal(badBoth.ok,false,'one row cannot silently learn a wrong OCR barcode');

console.log('v68: verified photo name is stored without an OCR alias OK');

const fullPhotoRows=[
 ['エアリズムコットンクルーネックT',1290],
 ['メリノクルーネックカーディガン',2990],
 ['メリノクルーネックカーディガン',2990],
 ['メリノVネックカーディガン',2990],
 ['エアリズムコットンクルーネックT',1290]
];
const aliasesBeforeFullPhoto=recordFixture.db.receipt_name_mappings.length;
const rebuildSave=recordFixture.call('record.create',{
 record_type:'receipt',chain_id:manualChain.data.entity.chain_id,
 record_date:'2026-10-12',
 items:fullPhotoRows.map(([name,amount])=>({
  raw_name:'',non_ocr_name:name,linked_product_id:null,quantity:1,
  line_total_tax_included:amount
 }))
},'op-v69-photo-five-items-abcdefghijk');
assert.equal(rebuildSave.ok,true,'5 photo-derived purchase items save through the existing GAS endpoint');
const rebuiltSaved=recordFixture.call('bootstrap').data.record_items.filter(x=>
 x.record_id===rebuildSave.data.record.record_id).sort((a,b)=>a.line_order-b.line_order);
assert.equal(rebuiltSaved.length,5,'the nine invalid OCR rows are not added to purchase history');
assert.equal(rebuiltSaved.reduce((sum,row)=>sum+Number(row.line_total_tax_included),0),11550);
assert.equal(rebuiltSaved.filter(x=>x.non_ocr_name==='メリノクルーネックカーディガン').length,2);
assert.equal(rebuiltSaved.filter(x=>x.non_ocr_name==='メリノVネックカーディガン').length,1);
assert.ok(rebuiltSaved.every(x=>!x.receipt_name_id&&!x.raw_name&&!x.linked_product_id),
 'photo parsing never creates fake OCR names or automatic master associations');
assert.equal(recordFixture.db.receipt_name_mappings.length,aliasesBeforeFullPhoto,
 'GAS saves five validated photo rows without learning five OCR aliases');
console.log('v69: five-photo-item UNIQLO receipt saved exactly without OCR aliases OK');


const v70Ocr=recordFixture.call('record.create',{record_type:'receipt',chain_id:newChainId,record_date:'2026-11-04',items:[
 {raw_name:'リント・ール',product_name_candidate:'リンドール',candidate_match_type:'',linked_product_id:null,quantity:2,line_total_tax_included:598}
]},'op-v70-ocr-inference-abcdef');
assert.equal(v70Ocr.ok,true);
const v70OcrLine=recordFixture.call('bootstrap').data.record_items.find(x=>x.record_id===v70Ocr.data.record.record_id);
assert.equal(v70OcrLine.product_name_candidate,'リンドール');
assert.equal(v70OcrLine.candidate_match_type,'');
assert.equal(Object.hasOwn(v70OcrLine,'inferred_name'),false);
assert.equal(v70OcrLine.non_ocr_name,'');
assert.equal(v70OcrLine.line_total_tax_included,598);
assert.ok(v70OcrLine.receipt_name_id);
assert.equal(recordFixture.call('bootstrap').data.receipt_name_mappings.find(x=>x.receipt_name_id===v70OcrLine.receipt_name_id).ocr_name,'リント・ール');
const v70Photo=recordFixture.call('record.create',{record_type:'receipt',chain_id:newChainId,record_date:'2026-11-04',items:[
 {raw_name:'',non_ocr_name:'メリノクルーネックカーディガン',product_name_candidate:'メリノVネックカーディガン',candidate_match_type:'',linked_product_id:null,quantity:1,line_total_tax_included:2990}
]},'op-v70-photo-inference-abcdef');
assert.equal(v70Photo.ok,true);
const v70PhotoLine=recordFixture.call('bootstrap').data.record_items.find(x=>x.record_id===v70Photo.data.record.record_id);
assert.equal(v70PhotoLine.non_ocr_name,'メリノクルーネックカーディガン');
assert.equal(v70PhotoLine.product_name_candidate,'メリノVネックカーディガン');
assert.ok(!v70PhotoLine.raw_name&&!v70PhotoLine.receipt_name_id);
console.log('receipt names: OCR alias, verified name and unified undecided candidate OK');

/* v0.76.1: reproduce the real receipt-confirmation interactions that static
 * checks missed: cleared dates, a wrongly linked product, return position,
 * and one-field store selection. No server writes are needed here. */
const reviewFlow=appSession(new IDBFactory());
await waitFor(()=>reviewFlow.window.KurashiLive.state().loaded&&
 !reviewFlow.window.KurashiLive.state().cached,
 'fresh receipt review test session loaded');
reviewFlow.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(reviewFlow);
reviewFlow.window.eval(importer);
reviewFlow.window.document.getElementById('chatgpt-input').value=JSON.stringify(kitJson);
await completeOcrImport(reviewFlow);
let flowForm=reviewFlow.window.document.getElementById('scanConfirmForm');
assert.equal(flowForm.querySelector('[name="product-0"]'),null,
 'product selection belongs to saved receipt detail, not pre-save review');
const clearedDate=flowForm.querySelector('[name="date"]');
clearedDate.value='';
clearedDate.dispatchEvent(new reviewFlow.window.Event('input',{bubbles:true}));
assert.ok(clearedDate.closest('.formfield').classList.contains('ui-field-error'),
 'clearing the purchase date gives a common red required-field state');
assert.equal(flowForm.querySelector('.ui-date-value').textContent,'日付を選択',
 'the compact date surface shows its empty state after clearing the native date');
const preservedScroll=[];
reviewFlow.window.scrollY=456;
reviewFlow.window.scrollTo=(_,y)=>{preservedScroll.push(y);reviewFlow.window.scrollY=y;};
assert.equal(flowForm.querySelector('[data-act="scanPickExisting"]'),null,
 'receipt review no longer has product pickers, even after date editing');
let storeField=flowForm.querySelector('#scan-chain');
assert.equal(storeField.type,'hidden','receipt picker preserves chain FormData');
assert.ok(flowForm.querySelector('.ui-picker-surface [data-act="storePickerOpen"]'),
 'receipt store picker uses the shared text action instead of a dropdown');
assert.equal(flowForm.querySelector('.ui-picker-surface .ui-chevron'),null,
 'half modal action must not show a navigation or dropdown arrow');
flowForm.querySelector('[data-act="storePickerOpen"]').click();
let storeSheet=reviewFlow.window.document.querySelector('.store-picker-overlay');
assert.ok(storeSheet?.querySelector('.half-sheet.store-picker-modal'),
 'store picker opens the common half sheet');
assert.equal(reviewFlow.window.document.body.style.position,'fixed',
 'opening store sheet freezes the underlying iPhone page');
assert.equal(reviewFlow.window.document.body.style.top,'-456px',
 'common sheet lock retains the original review page scroll offset');
assert.equal(storeSheet.querySelectorAll('.store-picker-results .ui-menu-item').length,0,
 'store result list no longer masquerades as a popup menu');
assert.ok(storeSheet.querySelector('.store-picker-results .ui-choice-row'),
 'store candidates use the common selection-row UI');
let storeSearch=storeSheet.querySelector('#store-picker-search');
assert.ok(storeSearch?.closest('.ui-text-input'),'store search uses shared search field');
storeSearch.value='該当しない店舗名xyz';
storeSearch.dispatchEvent(new reviewFlow.window.Event('input',{bubbles:true}));
assert.equal(storeSheet.querySelectorAll('.store-picker-results [data-ui-choice]').length,0,
 'store list can filter to no results');
storeSheet.querySelector('[data-search-clear="store-picker-search"]').click();
assert.equal(storeSearch.value,'','shared clear action reretail_chains all retail_chains');
const differentStore=[...storeSheet.querySelectorAll('.store-picker-results [data-ui-choice]')].find(option=>
 option.dataset.uiChoice&&option.dataset.uiChoice!==storeField.value);
assert.ok(differentStore,'test requires another registered retailer');
differentStore.click();
flowForm=reviewFlow.window.document.getElementById('scanConfirmForm');
assert.equal(reviewFlow.window.document.querySelector('.store-picker-overlay'),null,
 'choosing a store closes its half sheet');
assert.equal(reviewFlow.window.document.body.style.position,'',
 'closing store choice reretail_chains native underlying page scrolling');
assert.ok(preservedScroll.includes(456),
 'closing store sheet reretail_chains the exact review scroll position');
assert.equal(flowForm.querySelector('[name="product-0"]'),null,
 'retailer changes cannot make a pre-save product picker reappear');
assert.equal(flowForm.querySelector('#scan-chain').value,differentStore.dataset.uiChoice,
 'chosen retailer remains in receipt FormData');
flowForm.querySelector('[data-act="storePickerOpen"]').click();
storeSheet=reviewFlow.window.document.querySelector('.store-picker-overlay');
assert.ok(storeSheet.querySelector('#storePickerNewForm'),
 'new retailer form reuses common form field inside the half sheet');
assert.ok(storeSheet.querySelector('#storePickerNewForm>.formfield>.ui-text-input>input'),
 'the new store form uses one full-width shared form field');
assert.ok(storeSheet.querySelector('#storePickerNewForm .formactions>.primary>span')?.textContent.includes('新しい店舗を登録'),
 'new store confirmation uses a common primary action builder');
let newStoreInput=storeSheet.querySelector('#store-picker-search');
storeSheet.querySelector('#storePickerNewForm').dispatchEvent(
 new reviewFlow.window.Event('submit',{bubbles:true,cancelable:true}));
assert.ok(newStoreInput.closest('.formfield').classList.contains('ui-field-error'),
 'blank new store name has shared red required validation');
newStoreInput.value=kitStore.canonical_name;
storeSheet.querySelector('#storePickerNewForm').dispatchEvent(
 new reviewFlow.window.Event('submit',{bubbles:true,cancelable:true}));
assert.match(storeSheet.querySelector('[data-field-hint="store_name"]').textContent,
 /登録済み店舗を選択/,'duplicate retailer names are rejected in the new-store sheet');
newStoreInput.dispatchEvent(new reviewFlow.window.Event('input',{bubbles:true}));
assert.ok(storeSheet.querySelector('#store-picker-results .ui-choice-row'),'matching retailer remains selectable without switching screens');
storeSheet.querySelector('[data-search-clear="store-picker-search"]').click();
assert.equal(newStoreInput.value,'','clear uses the same native input');
storeSheet.querySelector('.sheet-close').click();
flowForm=reviewFlow.window.document.getElementById('scanConfirmForm');
assert.equal(flowForm.querySelector('#scan-chain').value,differentStore.dataset.uiChoice,
 'closing new-store sheet does not change the chosen retailer');
assert.equal(flowForm.querySelector('[name="date"]').value,'',
 'store picker does not restore an invalid date');
flowForm.querySelector('[data-act="storePickerOpen"]').click();
storeSheet=reviewFlow.window.document.querySelector('.store-picker-overlay');
newStoreInput=storeSheet.querySelector('#store-picker-search');
assert.equal(newStoreInput.value,'','cancelled new-store text is not resurrected');
newStoreInput.value='新しい店舗登録動作テスト';
storeSheet.querySelector('#storePickerNewForm').dispatchEvent(
 new reviewFlow.window.Event('submit',{bubbles:true,cancelable:true}));
flowForm=reviewFlow.window.document.getElementById('scanConfirmForm');
assert.equal(flowForm.querySelector('#scan-chain').value,'__new__',
 'new-store selection uses existing deferred-create sentinel');
assert.equal(flowForm.querySelector('[name="chain_name"]').value,'新しい店舗登録動作テスト',
 'new-store selection keeps name in existing receipt save payload');
assert.equal(flowForm.querySelector('.ui-picker-value').textContent,'新しい店舗登録動作テスト',
 'receipt review shows new store without adding a second visible field');
flowForm.querySelector('[data-act="storePickerOpen"]').click();
storeSheet=reviewFlow.window.document.querySelector('.store-picker-overlay');
assert.equal(storeSheet.querySelector('#store-picker-search').value,'新しい店舗登録動作テスト',
 'the pending store name is retained when reopening the unified picker');
storeSheet.querySelector('[data-search-clear="store-picker-search"]').click();
assert.ok(storeSheet.querySelector('.store-picker-results [data-ui-choice]'),
 'clearing the pending name restores the registered store list');
storeSheet.querySelector('.store-picker-results [data-ui-choice]').click();
flowForm=reviewFlow.window.document.getElementById('scanConfirmForm');
assert.notEqual(flowForm.querySelector('#scan-chain').value,'__new__',
 'choosing an existing retailer after new-store entry returns to existing mode');
assert.equal(flowForm.querySelector('[name="chain_name"]').value,'',
 'switching to an existing store clears the unused new-store name');
const compactDate=flowForm.querySelector('[name="date"]');
assert.equal(compactDate.type,'date','the native iOS picker remains a date input');
assert.ok(compactDate.closest('.ui-date-control'),
 'the native date picker is contained by the shared, full-width date control');
compactDate.value='2026-11-06';
compactDate.dispatchEvent(new reviewFlow.window.Event('input',{bubbles:true}));
assert.equal(flowForm.querySelector('.ui-date-value').textContent,'2026/11/06',
 'changing the actual native date immediately updates the compact visible date');
assert.equal(compactDate.closest('.formfield').classList.contains('ui-field-error'),false,
 'choosing a valid date removes the red warning');
reviewFlow.window.close();
console.log('v0.78.0: receipt store sheet/search/new/cancel and form state OK');

/* v0.84: End-to-end optional-name flow in the live receipt confirmation UI.
 * A user can add a monetary line without inventing a product or description. */
const optionalUI=appSession();
await waitFor(()=>optionalUI.window.KurashiLive.state().loaded,'optional detail session loaded');
optionalUI.window.document.querySelector('[data-tab="receipt"]').click();
prepareOcrImport(optionalUI);
const knownForOptional=temp.call('bootstrap').data.retail_chains[0].canonical_name;
const priorOptionalRecordIds=new Set(temp.call('bootstrap').data.records.map(r=>r.record_id));
const receiptBeforeOptional=priorOptionalRecordIds.size;
optionalUI.window.document.querySelector('#chatgpt-input').value=JSON.stringify({
 version:'kurashi-receipt-import-1',purchaseDate:'2026-11-08',storeName:knownForOptional,
 receiptTotal:300,printedCount:2,items:[{
  name:'既存の読み取り名',quantity:1,netAmount:100,grossAmount:100
 }]
});
await completeOcrImport(optionalUI);
// Removing a receipt card is reversible until the receipt is saved.
let deleteReview=optionalUI.window.document.querySelector('#scanConfirmForm');
assert.equal(deleteReview.querySelector('[data-act="scanUndo"]'),null,
 'The ineffective global undo bar is no longer shown');
const firstDelete=deleteReview.querySelector('[data-act="scanRemoveItem"]');
firstDelete.click();
deleteReview=optionalUI.window.document.querySelector('#scanConfirmForm');
assert.equal(deleteReview.querySelectorAll('.scan-review-item.is-pending-delete').length,1,
 'A removed card remains visible and greyed out');
assert.equal(deleteReview.querySelector('.scan-review-item.is-pending-delete [data-act="scanRemoveItem"]'),null,
 'A pending-deleted card replaces the delete action with restore');
assert.ok(deleteReview.querySelector('[data-act="scanRestoreItem"][data-scan-row="0"]'),
 'The restore action occupies the former delete button position');
deleteReview.querySelector('[data-act="scanRestoreItem"][data-scan-row="0"]').click();
deleteReview=optionalUI.window.document.querySelector('#scanConfirmForm');
assert.equal(deleteReview.querySelectorAll('.scan-review-item.is-pending-delete').length,0,
 'Restoring an item keeps its original entry');
assert.equal(deleteReview.querySelector('[name="qty-0"]').value,'1',
 'Restored item retains its quantity');
// No stored photograph accompanies an imported/resumed OCR draft.
assert.equal(optionalUI.window.document.querySelector('[data-act="scanOpenCurrentPhoto"]'),null,
 'An OCR draft without in-memory photos has no photo/reselection control');
assert.equal(optionalUI.window.document.querySelectorAll('.scan-review-item').length,1,
 'The imported receipt items remain editable without reference photos');
assert.ok(optionalUI.window.document.querySelector('#scanConfirmForm').noValidate,
 'receipt form uses app-level validation consistently');
// Empty required quantity must show the same shared feedback and field hints.
let invalidForm=optionalUI.window.document.querySelector('#scanConfirmForm');
const invalidQty=invalidForm.querySelector('[name="qty-0"]');
invalidQty.value='';
invalidForm.dispatchEvent(new optionalUI.window.Event('submit',{bubbles:true,cancelable:true}));
assert.match(invalidForm.querySelector('#scan-save-feedback')?.textContent||'',/赤い項目を修正/);
assert.ok(invalidQty.closest('.formfield').classList.contains('ui-field-error'),
 'missing quantity uses the shared red field state');
invalidQty.value='1';
invalidQty.dispatchEvent(new optionalUI.window.Event('input',{bubbles:true}));
assert.equal(invalidForm.querySelector('#scan-save-feedback')?.hidden,true,
 'editing the invalid value clears stale save-error feedback');
assert.ok(optionalUI.window.document.querySelector('.scan-assist-area [data-act="chatGptAssist"]'),
 'ChatGPT help is outside the review form near the photo area');
assert.match(optionalUI.window.document.querySelector('.scan-assist-area .ui-status-message')?.textContent||'',
 /解析結果に変更はありませんでした/,
 'the assist result appears by the operation, without misleading item counters');
optionalUI.window.document.querySelector('[data-act="scanAddItem"]').click();
let optionalForm=optionalUI.window.document.querySelector('#scanConfirmForm');
const optionalName=optionalForm.querySelector('[name="name-1"]');
assert.ok(optionalName&&!optionalName.required&&optionalName.value==='',
 'an additional manual item has an optional blank detail name');
assert.equal(optionalName.closest('.formfield').querySelector('label').textContent,'明細名（任意）');
optionalForm.querySelector('[name="qty-1"]').value='1';
optionalForm.querySelector('[name="amount-1"]').value='200';
// A third line is deliberately deleted. Only the first two go to Sheets.
optionalForm.querySelector('[data-act="scanAddItem"]').click();
optionalForm=optionalUI.window.document.querySelector('#scanConfirmForm');
optionalForm.querySelector('[name="qty-2"]').value='1';
optionalForm.querySelector('[name="amount-2"]').value='999';
optionalForm.querySelector('[data-act="scanRemoveItem"][data-scan-row="2"]').click();
optionalForm=optionalUI.window.document.querySelector('#scanConfirmForm');
assert.equal(optionalForm.querySelectorAll('.scan-review-item.is-pending-delete').length,1);
optionalForm.dispatchEvent(new optionalUI.window.Event('submit',{bubbles:true,cancelable:true}));
await waitFor(()=>temp.call('bootstrap').data.records.length===receiptBeforeOptional+1,
 'receipt with nameless manual amount is saved to Sheets through the operation queue');
const afterOptional=temp.call('bootstrap').data;
const optionalRecord=afterOptional.records.find(r=>!priorOptionalRecordIds.has(r.record_id));
assert.equal(optionalRecord?.record_date,'2026-11-08','the newly saved receipt has the expected purchase date');
assert.ok(optionalRecord,'new record can be retrieved');
const optionalDetails=afterOptional.record_items.filter(x=>x.record_id===optionalRecord.record_id);
assert.equal(optionalDetails.length,2);
assert.ok(optionalDetails.some(x=>!Object.hasOwn(x,'raw_name')&&x.non_ocr_name===''&&
 x.linked_product_id===''&&Number(x.line_total_tax_included)===200&&!Object.hasOwn(x,'price_eligible')),
 'the nameless line is retained as a purchase amount, not a price-comparable registered product');
await waitFor(()=>!!optionalUI.window.document.querySelector('.detail-record-line'),
 'saved unnamed receipt opens its detail immediately');
assert.match(optionalUI.window.document.body.textContent,/レシートを保存しました/,
 'First saved-detail visit shows a clear save confirmation');
assert.equal(optionalUI.window.document.querySelectorAll('[data-act="recordProductNew"]').length,0,
 'Saved receipt uses only one action per line for product selection or creation');
assert.match(optionalUI.window.document.body.textContent,/明細名なし/,
 'receipt detail displays a neutral name fallback');
await waitFor(()=>optionalUI.window.KurashiLive.state().queued===0,
 'saved receipt ID is reconciled before editing');
optionalForm=await openSavedEdit(optionalUI,'optional-name receipt edit');
assert.equal(optionalForm.querySelector('[name="name-1"]')?.value,'',
 'the blank manual field is editable with no generated name on receipt reopen');
assert.equal(optionalForm.querySelector('[name="name-1"]')?.required,false);
optionalUI.window.close();
console.log('v0.84: optional unnamed receipt detail UI -> queue -> GAS -> history -> edit OK');



// Two truly independent client retail_chains, one shared GAS mock: simultaneous offline
// edits to the same stock item must serialize and rebase without lost intentions.
const concurrentA=appSession(new IDBFactory());
const concurrentB=appSession(new IDBFactory());
await waitFor(()=>[concurrentA,concurrentB].every(phone=>
  phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().cached),
 'both independent devices bootstrap the shared Sheets snapshot');
const sharedBefore=temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===id);
assert.ok(sharedBefore,'the same stock item exists on the server for both devices');
const sharedStartVersion=Number(sharedBefore.version);
const sharedDesired=!Boolean(sharedBefore.in_stock);
online=false;
const aIntent=await concurrentA.window.KurashiLive.toggleStock(id);
const bIntent=await concurrentB.window.KurashiLive.toggleStock(id);
assert.equal(aIntent.in_stock,sharedDesired);
assert.equal(bIntent.in_stock,sharedDesired);
assert.equal(concurrentA.window.KurashiLive.state().queued,1);
assert.equal(concurrentB.window.KurashiLive.state().queued,1);
assert.equal(Number(temp.call('bootstrap').data.household_items.find(x=>
 x.household_item_id===id).version),sharedStartVersion,'offline taps leave Sheets unchanged');
await waitFor(()=>!concurrentA.window.KurashiLive.state().syncing&&
 !concurrentB.window.KurashiLive.state().syncing,
 'both offline requests remain committed only in their independent retail_chains');
online=true;
await concurrentA.window.KurashiLive.retry();
await waitFor(()=>concurrentA.window.KurashiLive.state().queued===0&&
 Number(temp.call('bootstrap').data.household_items.find(x=>
 x.household_item_id===id).version)===sharedStartVersion+1,
 'first device commits while the other remains on an old version');
await concurrentB.window.KurashiLive.retry();
await waitFor(()=>concurrentB.window.KurashiLive.state().queued===0,
 'second device rebases after its stale version is rejected');
const sharedAfter=temp.call('bootstrap').data.household_items.find(x=>x.household_item_id===id);
assert.equal(sharedAfter.in_stock,sharedDesired,'both device intentions converge');
assert.equal(Number(sharedAfter.version),sharedStartVersion+2,
 'both independently queued updates are committed exactly once');
assert.equal(await concurrentA.window.KurashiLive.load(),true);
assert.equal(await concurrentB.window.KurashiLive.load(),true);
assert.equal(concurrentA.window.KurashiLive.state().queued,0);
assert.equal(concurrentB.window.KurashiLive.state().queued,0);
concurrentA.window.close();concurrentB.window.close();
console.log('v0.88.8: independent device IndexedDB retail_chains, same-item conflict rebase and shared Sheets convergence OK');

// Two independently cached iPhones must not overwrite an intervening edit
// by automatically rebasing a whole-receipt replacement or deletion.
const freshShared=temp.call('bootstrap').data;
const editTarget=freshShared.records.find(x=>x.record_type==='receipt'&&!x.deleted_at &&
 freshShared.retail_chains.some(store=>store.chain_id===x.chain_id));
assert.ok(editTarget,'an existing shared receipt is available for conflict tests');
const initialReceiptVersion=Number(editTarget.version);
const editOne=appSession(new IDBFactory());
const editTwo=appSession(new IDBFactory());
await waitFor(()=>[editOne,editTwo].every(phone=>
 phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().cached),
 'independent receipt editors load the same confirmed version');
const receiptInput={
 record_id:editTarget.record_id,record_type:'receipt',chain_id:editTarget.chain_id,
 record_date:editTarget.record_date,
 items:[{raw_name:'端末Aで確定した明細',linked_product_id:null,quantity:1,
  line_total_tax_included:551}]
};
online=false;
await editOne.window.KurashiLive.updateRecord(receiptInput);
await editTwo.window.KurashiLive.updateRecord({...receiptInput,items:[
 {...receiptInput.items[0],raw_name:'端末Bの競合明細',line_total_tax_included:552}]});
assert.equal(editOne.window.KurashiLive.state().queued,1);
assert.equal(editTwo.window.KurashiLive.state().queued,1);
online=true;
await editOne.window.KurashiLive.retry();
await waitFor(()=>editOne.window.KurashiLive.state().queued===0&&
 Number(temp.call('bootstrap').data.records.find(r=>
 r.record_id===editTarget.record_id).version)===initialReceiptVersion+1,
 'first independent receipt editor saves successfully');
await editTwo.window.KurashiLive.retry();
await waitFor(()=>editTwo.window.KurashiLive.state().queued===1&&
 /保留/.test(editTwo.window.KurashiLive.state().error),
 'stale receipt edit is blocked locally, not silently rebased');
const editAfter=temp.call('bootstrap').data;
assert.deepEqual(editAfter.record_items.filter(r=>r.record_id===editTarget.record_id)
 .map(x=>aliasText(temp,x)),['端末Aで確定した明細'],
 'stale editor cannot overwrite the first editor\'s confirmed receipt');
assert.equal(Number(editAfter.records.find(x=>x.record_id===editTarget.record_id).version),
 initialReceiptVersion+1,'blocked stale update did not touch server version');
const heldEdit=editTwo.window.KurashiLive.blockedReceiptChange();
assert.equal(heldEdit?.kind,'edit','a rejected receipt edit can be reviewed safely');
assert.match(heldEdit.text,/端末Bの競合明細/);
assert.equal(await editTwo.window.KurashiLive.retry(),false,
 'manual retry must not bypass a confirmed multi-device receipt conflict');
assert.equal(editTwo.window.KurashiLive.state().queued,1);
let copiedConflict='';
Object.defineProperty(editTwo.window.navigator,'clipboard',{configurable:true,value:{
 writeText:async value=>{copiedConflict=String(value);}
}});
editTwo.window.document.querySelector('[data-tab="settings"]').click();
assert.ok(editTwo.window.document.querySelector('[data-act="blockedReceiptCopy"]'),
 'blocked receipt editing offers an explicit copy option in existing settings');
assert.ok(!/通信が回復すると自動で再送/.test(
 editTwo.window.document.querySelector('.settings-main').textContent),
 'confirmed record conflict is not incorrectly described as transient network failure');
editTwo.window.document.querySelector('[data-act="blockedReceiptCopy"]').click();
await waitFor(()=>copiedConflict.includes('端末Bの競合明細'),
 'the full held edit is copied before discarding');
online=false;
await assert.rejects(editTwo.window.KurashiLive.discardBlockedReceipt(),/SIMULATED_OFFLINE/,
 'offline recovery cannot destroy held changes without refreshing Sheets');
assert.equal(editTwo.window.KurashiLive.state().queued,1);
online=true;
editTwo.window.document.querySelector('[data-act="blockedReceiptDiscard"]').click();
assert.match(editTwo.window.document.querySelector('.dialog-back').textContent,/先にコピーして保管/);
editTwo.window.document.querySelector('[data-dialog="confirmDiscardBlockedReceipt"]').click();
await waitFor(()=>editTwo.window.KurashiLive.state().queued===0&&
 !editTwo.window.KurashiLive.state().blocked,
 'explicitly confirmed cancellation recovers the latest Sheets snapshot');
assert.deepEqual(temp.call('bootstrap').data.record_items.filter(x=>
 x.record_id===editTarget.record_id).map(x=>aliasText(temp,x)),
 ['端末Aで確定した明細'],'conflict recovery does not roll back another device');
editOne.window.close();
editTwo.window.close();

const deleteOne=appSession(new IDBFactory());
const deleteTwo=appSession(new IDBFactory());
await waitFor(()=>[deleteOne,deleteTwo].every(phone=>
 phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().cached),
 'receipt edit and delete devices read one shared version');
const beforeDeleteVersion=Number(temp.call('bootstrap').data.records.find(
 x=>x.record_id===editTarget.record_id).version);
online=false;
await deleteOne.window.KurashiLive.updateRecord({...receiptInput,items:[
 {...receiptInput.items[0],raw_name:'削除競合前に追加した変更',line_total_tax_included:553}]});
await deleteTwo.window.KurashiLive.deleteRecord(editTarget.record_id);
online=true;
await deleteOne.window.KurashiLive.retry();
await waitFor(()=>deleteOne.window.KurashiLive.state().queued===0&&
 Number(temp.call('bootstrap').data.records.find(r=>
 r.record_id===editTarget.record_id).version)===beforeDeleteVersion+1,
 'the competing edit commits before the stale delete');
await deleteTwo.window.KurashiLive.retry();
await waitFor(()=>deleteTwo.window.KurashiLive.state().queued===1&&
 /保留/.test(deleteTwo.window.KurashiLive.state().error),
 'stale deletion is blocked rather than rebased and executed');
const afterDelete=temp.call('bootstrap').data;
assert.ok(afterDelete.records.find(r=>r.record_id===editTarget.record_id&&!r.deleted_at),
 'competing receipt is not deleted by another device\'s stale request');
assert.deepEqual(afterDelete.record_items.filter(x=>x.record_id===editTarget.record_id)
 .map(x=>aliasText(temp,x)),['削除競合前に追加した変更']);
const heldDelete=deleteTwo.window.KurashiLive.blockedReceiptChange();
assert.equal(heldDelete?.kind,'delete','stale deletion is explicitly recoverable');
deleteTwo.window.document.querySelector('[data-tab="settings"]').click();
assert.equal(deleteTwo.window.document.querySelector('[data-act="blockedReceiptCopy"]'),null,
 'a stale deletion offers no misleading edit-content export button');
assert.ok(deleteTwo.window.document.querySelector('[data-act="blockedReceiptDiscard"]'));
await deleteTwo.window.KurashiLive.discardBlockedReceipt();
assert.equal(deleteTwo.window.KurashiLive.state().queued,0);
assert.ok(temp.call('bootstrap').data.records.some(x=>
 x.record_id===editTarget.record_id&&!x.deleted_at),
 'cancelling stale deletion preserves the other device receipt');
deleteOne.window.close();
deleteTwo.window.close();
console.log('v0.88.10: two-device receipt conflicts preserve drafts, offer explicit export and safe cancellation OK');

 
// Regression: a locally registered product may be rejected as a duplicate by
// the server while a receipt and OCR alias already depend on its temporary ID.
// No dependent receipt line may be silently discarded or retried forever.
const repairedPhone=appSession(new IDBFactory());
await waitFor(()=>repairedPhone.window.KurashiLive.state().loaded,
 'new-product repair client loaded');
const repairChain=temp.call('bootstrap').data.retail_chains[0]?.chain_id;
assert.ok(repairChain,'recovery test has a registered store');
const duplicateName='同期復旧検証_新規商品';
const duplicatePayload={name:duplicateName,package_quantity:null,
 package_unit:null,household_item_id:null};
online=false;
const pendingProduct=await repairedPhone.window.KurashiLive.save(
 'product.create',duplicatePayload);
assert.ok(pendingProduct.product_id.startsWith('local-'),
 'offline product creation returns a temporary ID');
await repairedPhone.window.KurashiLive.saveReceiptDraft({
 recordType:'receipt',source:'manual',date:'2026-11-11',
 items:[{name:'復旧テスト品',productId:pendingProduct.product_id,quantity:1,amount:127}]
});
await repairedPhone.window.KurashiLive.learnAliases({chain_id:repairChain,items:[
 {raw_name:'同期復旧検証OCR',auto_match_product_id:pendingProduct.product_id}
]});
await repairedPhone.window.KurashiLive.saveRecord({
 record_type:'receipt',chain_id:repairChain,record_date:'2026-11-11',
 items:[{raw_name:'同期復旧検証OCR',linked_product_id:pendingProduct.product_id,
  quantity:1,line_total_tax_included:127}]
});
assert.equal(repairedPhone.window.KurashiLive.state().queued,3,
 'product create, OCR alias and receipt are durably queued');
const duplicateSaved=temp.call('product.create',duplicatePayload,
 'op-recovery-existing-product-abcdefghijkl');
assert.equal(duplicateSaved.ok,true,'another client saved same product first');
online=true;
await repairedPhone.window.KurashiLive.retry();
await waitFor(()=>!!repairedPhone.window.KurashiLive.blockedProductChange(),
 'duplicate product is held for review rather than dropping dependent receipt');
assert.equal(repairedPhone.window.KurashiLive.state().queued,3,
 'all three intents remain stored on a duplicate rejection');
assert.equal(repairedPhone.window.KurashiLive.state().blocked,true,
 'non-network product rejection suspends retries');
assert.equal(await repairedPhone.window.KurashiLive.retry(),false,
 'retry never bypasses held product conflict');
repairedPhone.window.document.querySelector('[data-tab="settings"]').click();
assert.ok(repairedPhone.window.document.querySelector('[data-act="blockedProductCopy"]')&&
 repairedPhone.window.document.querySelector('[data-act="blockedProductResolve"]'),
 'settings offers copy and explicit product relinking');
await repairedPhone.window.KurashiLive.refreshBlockedProducts();
await repairedPhone.window.KurashiLive.resolveBlockedProduct(duplicateSaved.data.entity.product_id);
await waitFor(()=>repairedPhone.window.KurashiLive.state().queued===0,
 'explicit replacement resumes alias and receipt operations');
const fixedSnapshot=temp.call('bootstrap').data;
assert.ok(fixedSnapshot.record_items.some(line=>
 line.linked_product_id===duplicateSaved.data.entity.product_id&&
 line.line_total_tax_included===127),'recovered receipt retains its amount and chosen product');
assert.ok(fixedSnapshot.receipt_name_mappings.some(a=>
 a.ocr_name==='同期復旧検証OCR'&&
 a.auto_match_product_id===duplicateSaved.data.entity.product_id),
 'recovered OCR alias points at the confirmed product');
assert.equal(repairedPhone.window.KurashiLive.confirmedProductId(
 pendingProduct.product_id),duplicateSaved.data.entity.product_id,
 'temporary ID map was persisted during product repair');
const repairedDraft=await repairedPhone.window.KurashiLive.loadReceiptDraft();
assert.equal(repairedDraft.items[0].productId,duplicateSaved.data.entity.product_id,
 'an older receipt draft is mapped to a confirmed ID');
repairedPhone.window.close();
console.log('v0.89.0: rejected new product retains and safely repairs receipt/OCR dependencies OK');


// Regression for a pre-hotfix iPhone workspace: the failed temporary product
// has already been dropped, leaving only alias/receipt dependencies in IDB.
const orphanFactory=new IDBFactory();
const oldPhone=appSession(orphanFactory);
await waitFor(()=>oldPhone.window.KurashiLive.state().loaded,
 'pre-hotfix orphan client initialized');
online=false;
const orphanProduct=await oldPhone.window.KurashiLive.save('product.create',{
 name:'試作復旧_孤立商品',package_quantity:null,package_unit:null,household_item_id:null
});
await oldPhone.window.KurashiLive.learnAliases({chain_id:repairChain,items:[
 {raw_name:'復旧_孤立OCR名',auto_match_product_id:orphanProduct.product_id}
]});
await oldPhone.window.KurashiLive.saveRecord({
 record_type:'receipt',record_date:'2026-11-11',chain_id:repairChain,
 items:[{raw_name:'復旧_孤立OCR名',linked_product_id:orphanProduct.product_id,
  quantity:1,line_total_tax_included:89}]
});
assert.equal(oldPhone.window.KurashiLive.state().queued,3);
oldPhone.window.close();
// Simulate the old-version rejection cleanup without clearing IndexedDB.
const orphanDb=await new Promise((resolve,reject)=>{
 const request=orphanFactory.open('kurashi-stock-operations-v1',1);
 request.onsuccess=()=>resolve(request.result);
 request.onerror=()=>reject(request.error);
});
await new Promise((resolve,reject)=>{
 const tx=orphanDb.transaction('workspace','readwrite'),store=tx.objectStore('workspace');
 const request=store.get('primary');
 request.onsuccess=()=>{
  const ws=request.result;
  assert.equal(ws.queue[0].kind,'product-create');
  ws.queue.shift();
  store.put(ws,'primary');
 };
 tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
});
orphanDb.close();
const orphanExisting=temp.call('product.create',{
 name:'試作復旧_孤立商品',package_quantity:null,package_unit:null,household_item_id:null
},'op-orphan-recovery-existing-abcdefghijkl');
assert.equal(orphanExisting.ok,true);
online=true;
const orphanRestart=appSession(orphanFactory);
await waitFor(()=>!!orphanRestart.window.KurashiLive.blockedProductChange(),
 'old orphaned queue is detected and held, not retried forever');
assert.equal(orphanRestart.window.KurashiLive.state().queued,2,
 'existing orphaned alias and receipt both remain in IDB');
assert.equal(orphanRestart.window.KurashiLive.blockedProductChange().kind,'alias-create');
await orphanRestart.window.KurashiLive.resolveBlockedProduct(
 orphanExisting.data.entity.product_id);
await waitFor(()=>orphanRestart.window.KurashiLive.state().queued===0,
 'one selection fixes every orphaned reference to the same old product ID');
const orphanActual=temp.call('bootstrap').data;
assert.ok(orphanActual.record_items.some(line=>
 line.linked_product_id===orphanExisting.data.entity.product_id&&
 line.line_total_tax_included===89),'orphaned receipt is saved without losing amounts');
assert.ok(orphanActual.receipt_name_mappings.some(a=>
 a.ocr_name==='復旧_孤立OCR名'&&
 a.auto_match_product_id===orphanExisting.data.entity.product_id),
 'orphaned OCR link is also recovered');
const newPhone=appSession(orphanFactory);
await waitFor(()=>newPhone.window.KurashiLive.state().loaded,
 'recovery ID mapping survives PWA restart');
assert.equal(newPhone.window.KurashiLive.confirmedProductId(orphanProduct.product_id),
 orphanExisting.data.entity.product_id,'orphan ID repair survives full PWA restart');
newPhone.window.close();orphanRestart.window.close();
console.log('v0.89.0: orphaned pre-hotfix product references repair all dependent operations OK');

// Pending queue cancellation: review every dependent change, keep it on
// cancel, reject stale confirmations, then clear only after explicit consent.
const purgeFactory=new IDBFactory();
const purgePhone=appSession(purgeFactory);
await waitFor(()=>purgePhone.window.KurashiLive.state().loaded,
 'pending-discard phone initializes');
online=false;
const purgeProduct=await purgePhone.window.KurashiLive.save('product.create',{
 name:'破棄確認テスト商品',package_quantity:null,package_unit:null,household_item_id:null
});
await purgePhone.window.KurashiLive.learnAliases({chain_id:repairChain,items:[
 {raw_name:'破棄確認OCR名',auto_match_product_id:purgeProduct.product_id}
]});
await purgePhone.window.KurashiLive.saveRecord({
 record_type:'receipt',record_date:'2026-11-11',chain_id:repairChain,
 items:[{raw_name:'破棄確認OCR名',linked_product_id:purgeProduct.product_id,
  quantity:2,line_total_tax_included:638}]
});
assert.equal(purgePhone.window.KurashiLive.state().queued,3,
 'product, alias and receipt all remain queued');
await waitFor(()=>!purgePhone.window.KurashiLive.state().syncing,
 'offline outgoing request settles before discard review');
purgePhone.window.document.querySelector('[data-tab="settings"]').click();
assert.ok(purgePhone.window.document.querySelector('[data-act="pendingOperationsReview"]'),
 'pending-operation review is reachable from live settings');
purgePhone.window.document.querySelector('[data-act="pendingOperationsReview"]').click();
const purgeDialog=purgePhone.window.document.querySelector('.dialog-pending-ops');
assert.ok(purgeDialog&&purgeDialog.textContent.includes('破棄確認テスト商品')&&
 purgeDialog.textContent.includes('破棄確認OCR名')&&
 purgeDialog.textContent.includes('638円')&&
 purgeDialog.textContent.includes('Google Sheets'),
 'confirmation shows all dependent operations, amounts and remote-commit warning');
purgeDialog.querySelector('[data-dialog="cancel"]').click();
assert.equal(purgePhone.window.KurashiLive.state().queued,3,
 'cancel leaves the complete durable queue untouched');
await waitFor(()=>!purgePhone.window.KurashiLive.state().syncing,
 'retry started by cancellation settles before a new review');
purgePhone.window.document.querySelector('[data-act="pendingOperationsReview"]').click();
const staleReview=purgePhone.window.KurashiLive.pendingOperationReview();
await purgePhone.window.KurashiLive.save('item.create',{
 name:'破棄前に追加された日用品'
});
assert.equal(purgePhone.window.KurashiLive.state().queued,4);
await assert.rejects(
 purgePhone.window.KurashiLive.discardPendingOperations(staleReview.signature),
 /未反映の操作が変わりました/,
 'a preview cannot authorize deleting operations added after it was shown'
);
assert.equal(purgePhone.window.KurashiLive.state().queued,4,
 'stale preview failure preserves pending changes');
purgePhone.window.document.querySelector('[data-dialog="cancel"]').click();
await waitFor(()=>!purgePhone.window.KurashiLive.state().syncing,
 'queue retry settles after cancelling stale preview');
purgePhone.window.document.querySelector('[data-act="pendingOperationsReview"]').click();
assert.ok(purgePhone.window.document.querySelector('[data-dialog="confirmDiscardPendingOperations"]'),
 'the confirmation has an explicit all-discard action');
purgePhone.window.document.querySelector('[data-dialog="confirmDiscardPendingOperations"]').click();
await waitFor(()=>purgePhone.window.KurashiLive.state().queued===0,
 'explicitly confirmed discard clears all four queued operations');
assert.equal(purgePhone.window.KurashiLive.pendingOperationReview(),null);
purgePhone.window.close();
online=true;
const purgeRestart=appSession(purgeFactory);
await waitFor(()=>purgeRestart.window.KurashiLive.state().loaded&&
 purgeRestart.window.KurashiLive.state().queued===0,
 'discard persists across a PWA restart');
assert.ok(!temp.call('bootstrap').data.receipt_name_mappings.some(x=>x.ocr_name==='破棄確認OCR名'),
 'discarded OCR alias was never sent');
assert.ok(!temp.call('bootstrap').data.receipt_name_mappings.some(x=>x.ocr_name==='破棄確認OCR名'),
 'discarded receipt was never sent');
purgeRestart.window.close();
console.log('v0.89.2: pending operations preview, cancel, stale review, discard and restart OK');

// A definitively rejected product creation blocks three dependent local
// changes. Users can choose to discard the entire group instead of relinking.
const heldPurgeFactory=new IDBFactory();
const heldPurgePhone=appSession(heldPurgeFactory);
await waitFor(()=>heldPurgePhone.window.KurashiLive.state().loaded,
 'blocked-product discard client initialized');
const heldPurgeName='破棄確認_重複商品';
online=false;
const heldPurgeProduct=await heldPurgePhone.window.KurashiLive.save('product.create',{
 name:heldPurgeName,package_quantity:null,package_unit:null,household_item_id:null
});
await heldPurgePhone.window.KurashiLive.learnAliases({chain_id:repairChain,items:[
 {raw_name:'破棄対象のOCR名',auto_match_product_id:heldPurgeProduct.product_id}
]});
await heldPurgePhone.window.KurashiLive.saveRecord({
 record_type:'receipt',record_date:'2026-11-11',chain_id:repairChain,
 items:[{raw_name:'破棄対象のOCR名',linked_product_id:heldPurgeProduct.product_id,
  quantity:1,line_total_tax_included:239}]
});
assert.equal(temp.call('product.create',{
 name:heldPurgeName,package_quantity:null,package_unit:null,household_item_id:null
},'op-other-client-held-discard-abcdefghijkl').ok,true);
online=true;
await heldPurgePhone.window.KurashiLive.retry();
await waitFor(()=>!!heldPurgePhone.window.KurashiLive.blockedProductChange()&&
 !heldPurgePhone.window.KurashiLive.state().syncing,
 'duplicate new product rejects and holds all dependent changes');
const heldPurgeReview=heldPurgePhone.window.KurashiLive.beginPendingOperationReview();
assert.equal(heldPurgeReview.count,3);
assert.match(heldPurgeReview.text,/読み取り名の追加：破棄対象のOCR名/,'display label changes but the original saved name remains intact');
assert.match(heldPurgeReview.warning,/Google Sheets/);
await heldPurgePhone.window.KurashiLive.discardPendingOperations(heldPurgeReview.signature);
assert.equal(heldPurgePhone.window.KurashiLive.state().queued,0);
assert.equal(heldPurgePhone.window.KurashiLive.state().blocked,false);
assert.ok(!temp.call('bootstrap').data.receipt_name_mappings.some(x=>x.ocr_name==='破棄対象のOCR名'),
 'discard does not apply an unsent dependent alias');
assert.ok(!temp.call('bootstrap').data.receipt_name_mappings.some(x=>x.ocr_name==='破棄対象のOCR名'),
 'discard does not apply an unsent dependent receipt');
heldPurgePhone.window.close();
const heldPurgeRestart=appSession(heldPurgeFactory);
await waitFor(()=>heldPurgeRestart.window.KurashiLive.state().loaded,
 'rejected-queue discard persists through restart');
assert.equal(heldPurgeRestart.window.KurashiLive.state().queued,0);
heldPurgeRestart.window.close();
console.log('v0.89.2: blocked product, OCR alias and receipt can be discarded together OK');

// v0.89.6 regression: a preexisting alias must be linked to a newly queued
// product AFTER product.create resolves its optimistic local ID.
const aliasRecoveryChain=temp.call('bootstrap').data.retail_chains[0].chain_id;
const pendingLinkAlias=temp.call('alias.upsert',{
 chain_id:aliasRecoveryChain,raw_alias:'一時商品ID_別名紐付けテスト',
 auto_match_product_id:null
},'op-alias-link-regression-create-aaaaaaaaaa');
assert.equal(pendingLinkAlias.ok,true);
const pendingAliasId=pendingLinkAlias.data.entity.receipt_name_id;
const aliasRecoveryDb=new IDBFactory();
const aliasRecoverySession=appSession(aliasRecoveryDb);
await waitFor(()=>aliasRecoverySession.window.KurashiLive.state().loaded,
 'alias-link product-create regression bootstraps');
online=false;
const optimisticProduct=await aliasRecoverySession.window.KurashiLive.save('product.create',{
 name:'一時ID別名リンク商品',household_item_id:null,package_quantity:null,package_unit:null
});
assert.ok(optimisticProduct.product_id.startsWith('local-'));
await aliasRecoverySession.window.KurashiLive.linkAlias(pendingAliasId,optimisticProduct.product_id);
assert.equal(aliasRecoverySession.window.KurashiLive.state().queued,2,
 'offline product.create and alias-link both persist');
aliasRecoverySession.window.close();
online=true;
const aliasRecoveryReopen=appSession(aliasRecoveryDb);
await waitFor(()=>aliasRecoveryReopen.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.receipt_name_mappings.some(x=>
  x.receipt_name_id===pendingAliasId&&x.auto_match_product_id&&x.auto_match_product_id.startsWith('product-')),
 'new product ID propagates through alias-link and queue drains');
const resolvedAliasProduct=temp.call('bootstrap').data.receipt_name_mappings.find(x=>
 x.receipt_name_id===pendingAliasId).auto_match_product_id;
assert.equal(temp.call('bootstrap').data.products.find(x=>
 x.name==='一時ID別名リンク商品').product_id,resolvedAliasProduct,
 'alias-link references the exact registered product');
aliasRecoveryReopen.window.close();

// A pre-fix installation may already have a blocked alias-link and many
// later unsent operations. Seed the exact durable v1 IndexedDB state and
// prove a normal restart repairs only the known local ID, preserving order.
const blockedFixAlias=temp.call('alias.upsert',{
 chain_id:aliasRecoveryChain,raw_alias:'以前の保留別名リンクテスト',
 auto_match_product_id:null
},'op-alias-link-previous-create-aaaaaaaaaa');
assert.equal(blockedFixAlias.ok,true);
const serverProduct=temp.call('product.create',{
 name:'以前に登録された商品_復旧テスト',
 household_item_id:null,package_quantity:null,package_unit:null
},'op-alias-link-previous-product-aaaaaaaaa');
assert.equal(serverProduct.ok,true);
const staleId='local-stale-alias-link-previous-123';
const blockedOperationId='op-alias-link-previous-blocked-12345';
const followingOperationId='op-alias-link-previous-follow-123456';
const blockedFixQueue=[
 {id:blockedOperationId,kind:'alias-link',
  receiptNameId:blockedFixAlias.data.entity.receipt_name_id,productId:staleId,
  version:Number(blockedFixAlias.data.entity.version),retries:0},
 {id:followingOperationId,kind:'store-alias',
  chainId:aliasRecoveryChain,alias:'店舗名_保留操作復旧後の追加',
  retries:0}
];
const blockedFixFactory=new IDBFactory();
const blockedFixDb=await new Promise((resolve,reject)=>{
 const open=blockedFixFactory.open('kurashi-stock-operations-v1',1);
 open.onupgradeneeded=()=>open.result.createObjectStore('workspace');
 open.onsuccess=()=>resolve(open.result);
 open.onerror=()=>reject(open.error);
});
const blockedWorkspace={
 base:temp.call('bootstrap').data,queue:blockedFixQueue,
 productIdMap:{[staleId]:serverProduct.data.entity.product_id},
 blocked:{id:blockedOperationId,reason:'PRODUCT_REFERENCE',
  productId:staleId,message:'未反映の操作に見つからない商品が含まれています。商品を確認してください。'}
};
await new Promise((resolve,reject)=>{
 const tx=blockedFixDb.transaction('workspace','readwrite');
 tx.objectStore('workspace').put(blockedWorkspace,'primary');
 tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
 tx.onabort=()=>reject(tx.error);
});
blockedFixDb.close();
const recoveredClient=appSession(blockedFixFactory);
await waitFor(()=>recoveredClient.window.KurashiLive.state().queued===0&&
 temp.call('bootstrap').data.receipt_name_mappings.some(x=>
  x.receipt_name_id===blockedFixAlias.data.entity.receipt_name_id&&
  x.auto_match_product_id===serverProduct.data.entity.product_id)&&
 temp.call('bootstrap').data.retail_chains.some(x=>
  x.chain_id===aliasRecoveryChain&&String(x.aliases).includes('店舗名_保留操作復旧後の追加')),
 'legacy blocked alias-link auto-recovers, then the following operation drains');
assert.equal(recoveredClient.window.KurashiLive.state().blocked,false);
recoveredClient.window.close();
console.log('v0.89.6: live alias-link mapping and durable legacy blocked queue repair OK');

/* Stage 1: ChatGPT product suggestions survive a receipt save without
 * linking products, and a single line link is replay-safe and versioned. */
const suggestionFixture=fixture(api);
const suggestionChain=suggestionFixture.call('store.create',{name:'候補テスト店舗'},
 'op-suggestion-store-abcdef12345').data.entity.chain_id;
const suggestionProduct=suggestionFixture.call('product.create',{
 household_item_id:null,name:'登録候補の正式商品名',package_quantity:null,package_unit:null
},'op-suggestion-product-abcdef12345').data.entity.product_id;
const suggestionReceipt=suggestionFixture.call('record.create',{
 record_type:'receipt',chain_id:suggestionChain,record_date:'2026-11-14',
 items:[{raw_name:'レシート印字名',linked_product_id:null,quantity:2,line_total_tax_included:340,
  product_name_candidate:'登録候補の正式商品名',candidate_match_type:'new'}]
},'op-suggestion-record-abcdef12345');
assert.equal(suggestionReceipt.ok,true,'receipt with ChatGPT product suggestion is saved');
const suggestionLine=suggestionReceipt.data.items[0];
assert.equal(suggestionLine.linked_product_id,'','suggestion never auto-links the purchase');
assert.equal(suggestionLine.product_name_candidate,'登録候補の正式商品名');
assert.equal(suggestionLine.candidate_match_type,'new');
const suggestionLink={record_item_id:suggestionLine.record_item_id,
 linked_product_id:suggestionProduct,version:1};
const linked=suggestionFixture.call('record.item.link',suggestionLink,
 'op-suggestion-link-abcdef12345');
assert.equal(linked.ok,true,'single saved receipt line can link to a master product');
assert.equal(linked.data.entity.version,2,'line version increases');
assert.equal(linked.data.entity.line_total_tax_included,340,'link does not change amount');
assert.equal(linked.data.entity.product_name_candidate,'',
 'Confirmed product link clears the obsolete AI candidate');
assert.equal(suggestionFixture.call('record.item.link',suggestionLink,
 'op-suggestion-link-abcdef12345').data.entity.version,2,
 'same operation ID does not link twice');
assert.equal(suggestionFixture.call('record.item.link',{
 ...suggestionLink,linked_product_id:null
},'op-suggestion-stale-abcdef12345').error.code,'VERSION_CONFLICT',
 'concurrent stale line link is rejected');
const unlink=suggestionFixture.call('record.item.link',{
 record_item_id:suggestionLine.record_item_id,linked_product_id:null,version:2
},'op-suggestion-unlink-abcdef12345');
assert.equal(unlink.ok,true,'saved line can be unlinked');
assert.equal(unlink.data.entity.linked_product_id,'');
assert.equal(Object.hasOwn(unlink.data.entity,'price_eligible'),false);
assert.equal(suggestionFixture.call('bootstrap').data.record_items.find(x=>
 x.record_item_id===suggestionLine.record_item_id).candidate_match_type,'',
 'confirmed AI candidate stays cleared after an unlink');
console.log('stage1: persisted ChatGPT suggestions, versioned item link, replay and unlink OK');

// Sync optimization regression: one record operation journals all lines,
// creates new OCR names, updates an existing name's match, and can recover a
// partial multi-row Sheets write without duplicating either lines or aliases.
const batchFixture=fixture(api);
const batchChain=batchFixture.call('store.create',{name:'一括保存テスト店'},
 'op-batch-store-abcdefghijklmnop').data.entity.chain_id;
const batchProduct=batchFixture.call('product.create',{
 name:'一括照合対象商品',household_item_id:null,package_quantity:null,package_unit:null
},'op-batch-product-abcdefghijklmnop').data.entity.product_id;
const oldName=batchFixture.call('alias.upsert',{
 chain_id:batchChain,raw_alias:'既存のOCR名',auto_match_product_id:null
},'op-batch-alias-abcdefghijklmnop').data.entity;
const makeBatch=(name,extras=[])=>({
 record_type:'receipt',chain_id:batchChain,record_date:'2026-11-16',
 items:[
  {raw_name:'既存のOCR名',linked_product_id:batchProduct,quantity:1,
   line_total_tax_included:123},
  {raw_name:name,linked_product_id:null,quantity:2,
   line_total_tax_included:300},
  ...extras
 ]
});
const receiptBatch=makeBatch('新しいOCR名');
const pendingBefore=batchFixture.db.processed_operations.length;
const savedBatch=batchFixture.call('record.create',receiptBatch,
 'op-batch-record-abcdefghijklmnop');
assert.equal(savedBatch.ok,true,'batched receipt save succeeded');
assert.equal(savedBatch.data.items.length,2,'two separate purchase lines kept');
assert.equal(batchFixture.db.processed_operations.length,pendingBefore+1,
 'receipt and OCR dictionary update share a single operation ID');
const changedAlias=batchFixture.call('bootstrap').data.receipt_name_mappings.find(x=>
 x.receipt_name_id===oldName.receipt_name_id);
assert.equal(changedAlias.auto_match_product_id,batchProduct,
 'existing OCR name learns confirmed product inside the receipt transaction');
assert.equal(Number(changedAlias.version),Number(oldName.version)+1,
 'OCR name mapping version changes exactly once');
assert.ok(savedBatch.data.aliases.some(x=>
 x.receipt_name_id===oldName.receipt_name_id&&x.auto_match_product_id===batchProduct),
 'acknowledgement includes updated OCR dictionary rows');
const batchItemsBefore=batchFixture.db.record_items.length;
const batchRepeat=batchFixture.call('record.create',receiptBatch,
 'op-batch-record-abcdefghijklmnop');
assert.equal(batchRepeat.ok,true,'replay of batch returns original result');
assert.equal(batchFixture.db.record_items.length,batchItemsBefore,
 'same operation ID never duplicates receipt lines');
assert.equal(Number(batchFixture.call('bootstrap').data.receipt_name_mappings.find(x=>
 x.receipt_name_id===oldName.receipt_name_id).version),Number(changedAlias.version),
 'replay does not remap OCR names twice');

const partialBatch=makeBatch('復旧時OCR名',[
 {raw_name:'復旧時別名2',linked_product_id:null,quantity:1,line_total_tax_included:50}
]);
batchFixture.failRecordItemWriteAfter(1);
const partialResult=batchFixture.call('record.create',partialBatch,
 'op-batch-partial-abcdefghijklmnop');
assert.equal(partialResult.ok,false,'partial multi-row Sheets failure is surfaced');
const recoveredBatch=batchFixture.call('record.create',partialBatch,
 'op-batch-partial-abcdefghijklmnop');
assert.equal(recoveredBatch.ok,true,'retry reconciles the partial batch');
assert.equal(recoveredBatch.data.items.length,3,'retry retains every original line');
const persistedIds=new Set(batchFixture.db.record_items.slice(1)
 .map(row=>row[batchFixture.db.record_items[0].indexOf('record_item_id')]));
assert.equal(persistedIds.size,batchFixture.db.record_items.length-1,
 'partial retry adds no duplicate purchase row IDs');
const loggedIds=batchFixture.db.processed_operations.slice(1)
 .map(row=>row[batchFixture.db.processed_operations[0].indexOf('operation_id')]);
assert.equal(new Set(loggedIds).size,loggedIds.length,
 'partial retry adds no duplicate operation journal entries');
console.log('sync optimization: batch receipt, alias mapping and partial replay OK');

// Rename retains ID, old receipt spelling and idempotent journal.
const renameFixture=fixture(api);
const renameStore=renameFixture.call('store.create',{name:'COSTCO WHOLESALE'},'op-rename-store-create-abcdef').data.entity;
const renamePayload={chain_id:renameStore.chain_id,name:'コストコ',previous_name:'COSTCO WHOLESALE'};
const renamed=renameFixture.call('store.rename',renamePayload,'op-rename-store-save-abcdef');
assert.equal(renamed.ok,true);assert.equal(renamed.data.entity.chain_id,renameStore.chain_id);
assert.equal(renamed.data.entity.canonical_name,'コストコ');assert.ok(JSON.parse(renamed.data.entity.aliases).includes('COSTCO WHOLESALE'));
assert.equal(renameFixture.call('store.rename',renamePayload,'op-rename-store-save-abcdef').data.entity.version,renamed.data.entity.version);

const deletePayload={chain_id:renameStore.chain_id};
const deletedStore=renameFixture.call('store.delete',deletePayload,'op-delete-store-save-abcdef');
assert.equal(deletedStore.ok,true);assert.ok(deletedStore.data.entity.deleted_at);assert.equal(deletedStore.data.entity.chain_id,renameStore.chain_id);
assert.equal(renameFixture.call('store.delete',deletePayload,'op-delete-store-save-abcdef').data.entity.version,deletedStore.data.entity.version);
assert.ok(renameFixture.call('bootstrap').data.retail_chains.find(c=>c.chain_id===renameStore.chain_id).deleted_at);

assert.equal(renameFixture.call('record.create',{record_type:'receipt',chain_id:renameStore.chain_id,record_date:'2026-11-27',items:[{raw_name:'テスト',quantity:1,line_total_tax_included:100}]},'op-deleted-store-record-abcdef').ok,false,'Deleted store cannot be used in a new receipt');

// A single opt-in bootstrap performs an authoritative server-side sweep.
// Plain bootstrap stays read-only, including deploy verification.
{
 const f=fixture(api);
 const group=f.call('item.create',{name:'整理テスト日用品'},'op-clean-group-abcdefghijkl').data.entity;
 const chain=f.call('store.create',{name:'整理テスト店舗'},'op-clean-chain-abcdefghijkl').data.entity;
 const make=(name,groupId=null)=>{
  const result=f.call('product.create',{name,household_item_id:groupId,package_quantity:null,package_unit:null},'op-clean-create-'+name+'-abcdefghijkl');
  assert.equal(result.ok,true,JSON.stringify(result));return result.data.entity;
 };
 const unused=make('unused'),free=make('free'),linked=make('linked'),alias=make('alias'),grouped=make('grouped',group.household_item_id);
 assert.equal(f.call('record.create',{record_type:'receipt',chain_id:chain.chain_id,record_date:'2026-11-30',items:[{raw_name:'',linked_product_id:linked.product_id,quantity:1,line_total_tax_included:100}]},'op-clean-record-abcdefghijkl').ok,true);
 assert.equal(f.call('alias.upsert',{chain_id:chain.chain_id,raw_alias:'alias fixture',auto_match_product_id:alias.product_id},'op-clean-alias-abcdefghijkl').ok,true);
 const sweep=()=>f.call('bootstrap',{cleanup_unused_products:true});
 const present=()=>f.call('bootstrap').data.products.map(p=>p.product_id);
 const journal=()=>f.db.processed_operations.length;
 const initial=journal();
 assert.ok(present().includes(unused.product_id),'Normal bootstrap is read-only');
 assert.equal(journal(),initial);
 const swept=sweep();
 assert.equal(swept.ok,true,JSON.stringify(swept));
 assert.equal(journal(),initial+1,'One journal entry for both unused products');
 assert.deepEqual(swept.data.products.map(p=>p.product_id).sort(),[linked.product_id,alias.product_id,grouped.product_id].sort());
 assert.equal(sweep().ok,true);
 assert.equal(journal(),initial+1,'No unused products: no additional writes');
 const deletedCol=f.db.products[0].indexOf('deleted_at'),idCol=f.db.products[0].indexOf('product_id');
 for(const p of [unused,free])assert.ok(f.db.products.find(row=>row[idCol]===p.product_id)[deletedCol],'Rows retained as tombstones');
 // Simulate a partial batch write and recover through the existing journal.
 const partialA=make('partial-a'),partialB=make('partial-b');
 f.failProductWriteAfter(1);
 assert.equal(sweep().ok,false);
 assert.equal(f.call('bootstrap').error.code,'RECOVERY_REQUIRED');
 const recovered=f.call('sync.recover');
 assert.equal(recovered.ok,true,JSON.stringify(recovered));
 assert.equal(recovered.data.recovered,1);
 assert.ok(!present().includes(partialA.product_id)&&!present().includes(partialB.product_id));
 assert.equal(f.call('sync.recover').data.recovered,0);
 // Old clients with a persisted conditional deletion remain recoverable.
 const legacy=make('legacy-cleanup');
 const legacyPayload={product_id:legacy.product_id,version:legacy.version};
 const legacyId='op-clean-legacy-abcdefghijkl';
 const legacyResult=f.call('product.delete_unused',legacyPayload,legacyId);
 assert.equal(legacyResult.ok,true);assert.ok(legacyResult.data.entity.deleted_at);
 assert.equal(f.call('product.delete_unused',legacyPayload,legacyId).data.entity.deleted_at,legacyResult.data.entity.deleted_at);
 const sent=[];
 const cleanupFetcher=async(_url,opts)=>{const input=JSON.parse(opts.body);sent.push(input);const result=f.call(input.action,input.payload,input.operation_id);return {ok:true,text:async()=>JSON.stringify(result)};};
 const local=make('local-draft'),another=make('another');
 const cleanupUI=appSession(new IDBFactory(),cleanupFetcher);
 await waitFor(()=>cleanupUI.window.KurashiLive.state().loaded&&!cleanupUI.window.KurashiLive.state().busy,'cleanup fixture sync');
 const live=cleanupUI.window.KurashiLive;
 live.setCleanupGuard(()=>true);
 await live.saveReceiptDraft({source:'manual',recordType:'receipt',items:[{productId:local.product_id}]});
 sent.length=0;
 assert.equal(await live.load(),true);
 assert.equal(sent.length,1);
 assert.deepEqual(sent[0].payload,{});
 assert.ok(present().includes(local.product_id)&&present().includes(another.product_id));
 await live.saveReceiptDraft(null);
 sent.length=0;
 live.setCleanupGuard(()=>false);
 assert.equal(await live.load(),true);
 assert.deepEqual(sent[0].payload,{},'Active UI blocks cleanup');
 assert.ok(present().includes(local.product_id));
 sent.length=0;
 live.setCleanupGuard(()=>true);
 assert.equal(await live.load(),true);
 assert.equal(sent.length,1,'Cleanup and refresh share one existing bootstrap request');
 assert.equal(sent[0].action,'bootstrap');
 assert.deepEqual(sent[0].payload,{cleanup_unused_products:true});
 assert.equal(live.state().queued,0,'No client-side deletion queue');
 assert.ok(!present().includes(local.product_id)&&!present().includes(another.product_id));
 assert.ok(present().includes(linked.product_id)&&present().includes(alias.product_id)&&present().includes(grouped.product_id));
 cleanupUI.window.close();
 console.log('Server-only batch cleanup, read-only default, partial recovery and one-round-trip guarded bootstrap: OK');
}

 // Managed storage migration and restart use the real fake-indexeddb engine.
{
 const f=fixture(api,2);
 const seed=f.call('item.create',{name:'分割保存テスト'},'op-idb-entity-seed-123456789').data.entity;
 const generation='idb-managed-generation',factory=new IDBFactory();
 let managed=false,online=true;
 const requests=[];
 const full=()=>({...f.call('bootstrap').data,...(managed?{generation_id:generation,delta_floor:0}:{})});
 const fetcher=async(_url,opts)=>{
  const req=JSON.parse(opts.body);requests.push(req);
  if(!online)throw Error('SIMULATED_OFFLINE');
  const base=full();
  const delta=cursor=>({status:'delta',household_id:base.household_id,generation_id:generation,
   from_sequence:cursor.sequence_no,sequence_no:base.sequence_no,
   changes:cursor.sequence_no===base.sequence_no?{}:{household_items:base.household_items},deleted:{},replace_record_items:[]});
  let result;
  if(req.action==='bootstrap')result={ok:true,data:full()};
  else if(req.action==='sync.delta')result={ok:true,data:delta(req.payload)};
  else{
   result=f.call(req.action,req.payload,req.operation_id);
   if(result.ok&&req.sync_cursor){const now=full();result.data.sync={status:'delta',household_id:now.household_id,generation_id:generation,
    from_sequence:req.sync_cursor.sequence_no,sequence_no:now.sequence_no,changes:{household_items:now.household_items},deleted:{},replace_record_items:[]}}
  }
  return {ok:true,text:async()=>JSON.stringify(result)};
 };
 const open=()=>new Promise((resolve,reject)=>{const r=factory.open('kurashi-stock-operations-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
 const read=async()=>{
  const db=await open();return new Promise((resolve,reject)=>{
   const tx=db.transaction('workspace','readonly'),s=tx.objectStore('workspace'),primary=s.get('primary'),entities=s.getAll(IDBKeyRange.bound('entity-v2:','entity-v2:\uffff'));
   tx.oncomplete=()=>{db.close();resolve({primary:primary.result,entities:entities.result})};tx.onerror=()=>reject(tx.error);
  });
 };
 let phone=appSession(factory,fetcher);
 await waitFor(()=>phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().busy,'legacy storage ready');
 await phone.window.KurashiLive.saveReceiptDraft({source:'manual',items:[]});
 assert.ok(Array.isArray((await read()).primary.base.household_items));
 managed=true;
 assert.equal(await phone.window.KurashiLive.load(),true);
 let state=await read();
 assert.equal(state.primary.storage_format,2);
 assert.equal(Object.hasOwn(state.primary.base,'household_items'),false);
 assert.ok(state.entities.some(x=>x.table==='household_items'&&x.row.household_item_id===seed.household_item_id));
 const revision=state.primary.entity_revision;
 assert.equal(await phone.window.KurashiLive.load(),true);
 assert.equal((await read()).primary.entity_revision,revision);
 online=false;
 await phone.window.KurashiLive.toggleStock(seed.household_item_id);
 await waitFor(()=>phone.window.KurashiLive.state().queued===1&&!phone.window.KurashiLive.state().busy,'offline split queue retained');
 state=await read();assert.equal(state.primary.queue.length,1);
 const pendingId=state.primary.queue[0].id;
 phone.window.close();
 online=true;phone=appSession(factory,fetcher);
 await waitFor(()=>phone.window.KurashiLive.state().loaded&&phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'split snapshot restart and queue replay');
 state=await read();
 assert.equal(state.primary.queue.length,0);
 assert.ok(requests.some(r=>r.operation_id===pendingId));
 assert.ok(state.entities.some(x=>x.table==='household_items'&&x.row.household_item_id===seed.household_item_id&&x.row.in_stock===true));
 assert.equal((await phone.window.KurashiLive.loadReceiptDraft()).source,'manual');
 phone.window.close();
 console.log('Managed IndexedDB migration, offline queue and draft preservation: OK');
}

 // Real IndexedDB/PWA transport with a managed snapshot, mocked server
 // capability and one lost batch response. The GAS handler itself is covered
 // by write-performance.mjs (actual journal, recovery, sequence and delta).
 {
  const factory=new IDBFactory(),sent=[],journal=new Map(),generation='stock-batch-test-generation';
  let sequence=0,lose=true;
  const rows=['a','b','c'].map((x,i)=>({household_item_id:'item-'+x,household_id:'stock-test',name:'在庫'+x,in_stock:false,is_hidden:false,sort_order:i+1,version:1,deleted_at:''}));
  const base=()=>({household_id:'stock-test',household_flat_ready:true,schema_version:2,supported_schema_versions:[2],generation_id:generation,delta_floor:0,sequence_no:sequence,stock_bulk_enabled:true,household_items:rows.map(x=>({...x})),products:[],retail_chains:[],receipt_name_mappings:[],records:[],record_items:[]});
  const delta=cursor=>({status:'delta',household_id:'stock-test',generation_id:generation,from_sequence:cursor.sequence_no,sequence_no:sequence,stock_bulk_enabled:true,changes:cursor.sequence_no===sequence?{}:{household_items:base().household_items},deleted:{},replace_record_items:[]});
  const fetcher=async(_url,opts)=>{
   const req=JSON.parse(opts.body);sent.push(req);let data;
   if(req.action==='bootstrap')data=base();
   else if(req.action==='sync.delta')data=delta(req.payload);
   else if(req.action==='item.stock.bulk'){
    let result=journal.get(req.operation_id);
    if(!result){
     const entities=req.payload.items.map(e=>{const row=rows.find(x=>x.household_item_id===e.household_item_id);assert.equal(e.version,row.version);row.in_stock=e.in_stock;row.version++;return {...row}});
     result={status:'completed',action:req.action,sequence_no:++sequence,entities};journal.set(req.operation_id,result);
    }
    data={...result,sync:delta(req.sync_cursor)};
    if(lose){lose=false;throw Error('SIMULATED_RESPONSE_LOST_AFTER_COMMIT');}
   }else throw Error('unexpected '+req.action);
   return {ok:true,text:async()=>JSON.stringify({ok:true,data})};
  };
  let phone=appSession(factory,fetcher);
  await waitFor(()=>phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().busy,'batch capability loaded');
  await phone.window.KurashiLive.toggleStock('item-a');
  await phone.window.KurashiLive.toggleStock('item-b');
  assert.equal(phone.window.document.querySelector('[data-stock="item-a"]').getAttribute('aria-pressed'),'true');
  await waitFor(()=>journal.size===1&&!phone.window.KurashiLive.state().busy,'batch response lost, retained on disk');
  assert.equal(phone.window.KurashiLive.state().queued,1);
  const first=sent.find(x=>x.action==='item.stock.bulk');
  assert.equal(first.payload.items.length,2);
  phone.window.close();phone=appSession(factory,fetcher);
  await waitFor(()=>phone.window.KurashiLive.state().loaded&&phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'batch replay after restart');
  const writes=sent.filter(x=>x.action==='item.stock.bulk');assert.equal(writes.length,2);
  assert.equal(writes[0].operation_id,writes[1].operation_id);assert.deepEqual(writes[0].payload,writes[1].payload);
  assert.equal(sequence,1);assert.equal(journal.size,1);
  assert.equal(phone.window.document.querySelector('[data-stock="item-b"]').getAttribute('aria-pressed'),'true');
  phone.window.close();console.log('Managed stock batch client: debounce, optimistic state, restart and same-ID replay OK');
 }


// Real IndexedDB round trip for the new pricing evidence, using a managed
// synthetic server. GAS write/recovery and migration run in write-performance.
{
 const factory=new IDBFactory(),requests=[],journal=new Map();
 const pricing=new Function(readFileSync(new URL('../receipt-pricing.js',import.meta.url),'utf8')+';return globalThis.KurashiReceiptPricing')();
 const generation='receipt-pricing-test-generation',hid='pricing-test';
 let sequence=0,records=[],recordItems=[],lose=true;
 const base=()=>({household_id:hid,household_flat_ready:true,schema_version:2,supported_schema_versions:[2],
  generation_id:generation,delta_floor:0,sequence_no:sequence,receipt_pricing_enabled:true,
  household_items:[],products:[],retail_chains:[{chain_id:'c',household_id:hid,canonical_name:'試験店舗',aliases:'',version:1,deleted_at:''}],
  receipt_name_mappings:[],records,record_items:recordItems});
 const delta=cursor=>({status:'delta',household_id:hid,generation_id:generation,from_sequence:cursor.sequence_no,sequence_no:sequence,
  changes:cursor.sequence_no===sequence?{}:{records,record_items:recordItems},deleted:{},
  replace_record_items:cursor.sequence_no===sequence?[]:records.map(r=>r.record_id)});
 const fetcher=async(_url,opts)=>{
  const req=JSON.parse(opts.body);requests.push(req);let data;
  if(req.action==='bootstrap')data=base();
  else if(req.action==='sync.delta')data=delta(req.payload);
  else if(req.action==='record.create'||req.action==='record.update'){
   let result=journal.get(req.operation_id);
   if(!result){
    const q=req.payload,computed=pricing.storage(q.receipt_pricing,q.items);
    assert.equal(computed.status,'calculated');
    const version=req.action==='record.create'?1:records[0].version+1;
    const record={record_id:'r',household_id:hid,chain_id:'c',record_type:'receipt',record_date:q.record_date,
     receipt_pricing:computed.receipt_pricing,version,deleted_at:''};
    const items=q.items.map((line,i)=>({record_item_id:'ri-'+version+'-'+i,record_id:'r',line_order:i+1,
     receipt_name_id:'',non_ocr_name:line.non_ocr_name,linked_product_id:'',quantity:line.quantity,
     line_total_tax_included:line.line_total_tax_included,...computed.lineFields[i],version:1,deleted_at:''}));
    records=[record];recordItems=items;result={status:'completed',action:req.action,sequence_no:++sequence,record,items,aliases:[]};
    journal.set(req.operation_id,result);
   }
   data={...result,sync:delta(req.sync_cursor)};
   if(lose){lose=false;throw Error('SIMULATED_RESPONSE_LOST_AFTER_COMMIT');}
  }else throw Error('unexpected '+req.action);
  return {ok:true,text:async()=>JSON.stringify({ok:true,data})};
 };
 const line={version:1,lineKey:'a',quantity:1,taxBasis:'excluded',taxCategory:'taxable',taxRate:10,
  printedAmount:100,printedAmountRole:'gross',printedUnitPrice:null,grossAmount:100,individualDiscount:0,excluded:false};
 const evidence={version:1,taxBasis:'excluded',printedTotal:99,printedCount:1,printedSubtotals:[],
  printedTaxes:[{taxBasis:'excluded',taxRate:10,amount:9}],groupDiscounts:[{key:'g',amount:10,taxBasis:'excluded',lineKeys:['a'],taxAmounts:null}],
  lineKeys:['a'],excludedLines:[]};
 const input={record_type:'receipt',record_date:'2026-12-04',chain_id:'c',receipt_pricing:evidence,
  items:[{raw_name:'',non_ocr_name:'試験商品',linked_product_id:null,quantity:1,line_pricing:line,
   line_total_tax_included:99,line_total_before_discount_tax_included:110}]};
 let phone=appSession(factory,fetcher);
 try{
  await waitFor(()=>phone.window.KurashiLive.state().loaded&&!phone.window.KurashiLive.state().busy,'pricing capability loaded');
  assert.equal(phone.window.KurashiLive.state().receiptPricingEnabled,true);
  const local=await phone.window.KurashiLive.saveRecord(input);
  assert.equal(JSON.parse(local.receipt_pricing).registeredTotal,99);
  await waitFor(()=>journal.size===1&&!phone.window.KurashiLive.state().busy,'pricing response lost after commit');
  assert.equal(phone.window.KurashiLive.state().queued,1);
  phone.window.close();phone=appSession(factory,fetcher);
  await waitFor(()=>phone.window.KurashiLive.state().loaded&&phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'pricing restart and replay');
  const writes=requests.filter(r=>r.action==='record.create');
  assert.equal(writes.length,2);
  assert.equal(writes[0].operation_id,writes[1].operation_id);
  assert.deepEqual(writes[0].payload,writes[1].payload);
  assert.equal(JSON.parse(recordItems[0].line_pricing).calculated.displayAmount,100);
  const {receipt_pricing,...old}=input;
  await assert.rejects(phone.window.KurashiLive.updateRecord({...old,record_id:'r',
   items:[{raw_name:'旧形式',linked_product_id:null,quantity:1,line_total_tax_included:99}]}),/新版で編集/);
  assert.equal(phone.window.KurashiLive.state().queued,0);
  // Actual saved detail -> review form -> submit path must preserve evidence.
  phone.window.document.querySelector('[data-tab="receipt"]').click();
  const entry=phone.window.document.querySelector('[data-act="recordDetail"][data-record-id="r"]');
  assert.ok(entry,'priced history entry');
  entry.click();
  assert.match(phone.window.document.querySelector('.detail-record-line-amount').textContent,/100円.*税抜/);
  assert.match(phone.window.document.querySelector('.detail-record-total').textContent,/99円/);
  assert.match(phone.window.document.querySelector('.receipt-pricing-breakdown').textContent,/一括割引/);
  const form=await openSavedEdit(phone,'priced receipt edit');
  assert.equal(form.querySelector('[name="amount-0"]').value,'100');
  assert.match(form.querySelector('label[for="scan-amount-0"]').textContent,/税抜/);
  assert.match(form.querySelector('#scan-sum-text').textContent,/99円/);
  form.querySelector('[name="date"]').value='2026-12-05';
  form.dispatchEvent(new phone.window.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>sequence===2&&phone.window.KurashiLive.state().queued===0&&!phone.window.KurashiLive.state().busy,'pricing update confirmed');
  assert.equal(sequence,2);
  assert.equal(recordItems[0].line_total_before_discount_tax_included,110);
  assert.equal(records[0].record_date,'2026-12-05');
 }finally{phone.window.close()}
 console.log('Managed pricing client: IndexedDB, response-loss replay and edit guard OK');
}
