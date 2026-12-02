import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildV1SyncApi,buildV1SyncClient,buildV1SyncUi} from '../scripts/build-production-v1-sync-compat.mjs';

// Only fixed Git history and in-memory fake sheets are used. No Google access.
const base='b1a3fc2611f8c2f242ca3cc5b8ced5f513e44b25';
const old=path=>execFileSync('git',['show',base+':'+path],{encoding:'utf8',maxBuffer:4*1024*1024});
const current=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const oldApi=old('gas/Api.gs'),setup=old('gas/Setup.gs');
const api=buildV1SyncApi(oldApi,current('gas/Api.gs'));
const client=buildV1SyncClient(old('live-client.js'),current('live-client.js'));
const ui=buildV1SyncUi({app:old('app.js'),index:old('index.html'),sw:old('sw.js')});
new vm.Script(api);new vm.Script(client);new vm.Script(ui.app);new vm.Script(ui.sw);
const schema=vm.runInNewContext(setup+'; KURASHI_NEW_SCHEMA',{});
const schemaV2=schema;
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
      computeDigest:(_,text)=>Array.from(createHash('sha256').update(text).digest())},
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


const f=fixture(oldApi,1);
const store=f.call('store.create',{name:'店'},'op-compat-store-123456789');
assert.equal(store.ok,true,JSON.stringify(store));
const p={record_type:'receipt',chain_id:store.data.entity.chain_id,record_date:'2026-10-24',items:Array.from({length:8},(_,i)=>({raw_name:'品'+i,linked_product_id:null,quantity:1,line_total_tax_included:100}))};
const rec=f.call('record.create',p,'op-compat-record-123456789');assert.equal(rec.ok,true,JSON.stringify(rec));
const rid=rec.data.record.record_id,rd=schema.records.indexOf('record_date');
const row=f.db.records.find(r=>r[0]===rid);row[rd]=new Date('2026-10-23T15:00:00Z');
const payload={record_id:rid,version:1},id='op-compat-delete-123456789';
f.failRecordWriteAfter(0);assert.equal(f.call('record.delete',payload,id).ok,false);
const journal=f.db.processed_operations.find(r=>r[1]===id);
assert.equal(JSON.parse(journal[3]).status,'prepared');
assert.equal(JSON.parse(journal[3]).beforeRecord.record_date,'2026-10-23T15:00:00.000Z');
assert.equal(Object.hasOwn(JSON.parse(journal[3]),'recovery_payload'),false);
row[rd]='2026-10-24';
const g=fixture(api,1);
for(const k of Object.keys(f.db))g.db[k].splice(0,g.db[k].length,...f.db[k].map(r=>r.slice()));
assert.equal(g.call('bootstrap').error.code,'RECOVERY_REQUIRED');
const gj=g.db.processed_operations.find(r=>r[1]===id),hash=gj[2];
gj[2]='0'.repeat(64);
let before=JSON.stringify(g.db);
assert.equal(g.call('sync.recover').error.code,'RECOVERY_REQUIRED');
assert.equal(JSON.stringify(g.db),before,'unverifiable old request writes nothing');
gj[2]=hash;
const item=g.db.record_items[1],ver=schema.record_items.indexOf('version'),prev=item[ver];
item[ver]=9;before=JSON.stringify(g.db);
assert.equal(g.call('sync.recover').error.code,'RECOVERY_CONFLICT');
assert.equal(JSON.stringify(g.db),before,'conflict writes nothing');
item[ver]=prev;
const result=g.call('sync.recover');assert.equal(result.ok,true,JSON.stringify(result));
assert.equal(result.data.recovered,1);
assert.equal(g.call('bootstrap').ok,true);
const replay=g.call('record.delete',payload,id);assert.equal(replay.ok,true);
assert.equal(replay.data.record.record_date,'2026-10-24');
assert.equal(g.db.records.find(r=>r[0]===rid)[rd],'2026-10-24');
assert.equal(g.call('sync.recover').data.recovered,0);
assert.equal(g.db.change_log.filter(r=>r[0]===id).length,1);
assert.equal(g.db.processed_operations.find(r=>r[1]===id)[2],hash);
assert.equal(g.db.record_items.slice(1).filter(r=>r[schema.record_items.indexOf('deleted_at')]).length,8);
console.log('V1_LEGACY_DELETE_RECOVERY_OK: exact SHA-256, date text, original ID, no duplicates or conflicting writes');

const h=fixture(api,1);
const aa=h.call('item.create',{name:'A',category_id:0},'op-compat-create-a-123456789').data.entity;
const bb=h.call('item.create',{name:'B',category_id:0},'op-compat-create-b-123456789').data.entity;
const reorder={category_id:0,household_item_ids:[bb.household_item_id,aa.household_item_id],versions:[1,1]};
h.failItemWriteAfter(1);assert.equal(h.call('item.reorder',reorder,'op-compat-reorder-123456789').ok,false);
assert.equal(h.call('sync.recover').data.recovered,1);
assert.equal(h.call('bootstrap').ok,true);
console.log('V1_NEW_JOURNAL_RECOVERY_OK');
