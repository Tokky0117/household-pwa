import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../diagnostics/SchemaV2.gs',import.meta.url),'utf8');
const {schema,plan,compare,duplicates}=new Function(source+';return {schema:KURASHI_V2_SOURCE,plan:kurashiPlanSchemaV2_,compare:kurashiRecoveryCompare_,duplicates:kurashiV2DuplicateItems_}')();
const day=d=>new Date(d.getTime()+9*3600000).toISOString().slice(0,10);
const rows={
 households:[{household_id:'h',version:1}],
 household_items:[{household_item_id:'i',household_id:'h',name:'袋',sub_name:'野菜用',version:2}],
 products:[{product_id:'p',household_id:'h',household_item_id:'i',name:'商品',version:1}],
 retail_chains:[{chain_id:'s',household_id:'h',canonical_name:'店',version:1}],
 records:[{record_id:'r',household_id:'h',chain_id:'s',record_type:'price_tag',record_date:new Date('2026-10-23T15:00:00Z'),version:1}],
 record_items:[{record_item_id:'ri',record_id:'r',linked_product_id:'p',receipt_name_id:'a',quantity:1,version:1}],
 receipt_name_mappings:[{receipt_name_id:'a',auto_match_product_id:'p',chain_id:'s',normalized_receipt_name:'x'}],
 processed_operations:[{household_id:'h',operation_id:'op',result:'{"status":"completed","entity":{"category_id":4}}'}],
 change_log:[{change_id:'op',sequence_no:1,household_id:'h'}]
};
function fixture(){return Object.fromEntries(Object.entries(schema).map(([k,h])=>{
 const values=[h.slice(),...(rows[k]||[]).map(row=>h.map(c=>row[c]??''))];
 return [k,{values,formulas:values.map(row=>row.map(()=>''))}];
}));}
const migrated=plan(fixture(),day);
assert.equal(migrated.report.tables,9);
assert.equal(migrated.report.columns,76);
assert.equal(migrated.tables.household_items[1][2],'袋 ／ 野菜用');
assert.equal(migrated.tables.records[1][4],'2026-10-24');
assert.equal(migrated.tables.records[1][2],'price_tag');
assert.equal(migrated.tables.record_items[1][3],'p');
assert.equal(migrated.tables.processed_operations[1][3],rows.processed_operations[0].result);
for(const [error,modify] of [
 ['UNFINISHED_JOURNAL',f=>f.processed_operations.values[1][3]='{"status":"prepared"}'],
 ['ORPHAN_REFERENCE',f=>f.products.values[1][2]='missing'],
 ['SCHEMA_MISMATCH',f=>f.products.values[0].push('extra')],
 ['FORMULAS_REQUIRE_REVIEW',f=>f.records.formulas[1][4]='=TODAY()'],
 ['INVALID_PURCHASE_DATE',f=>f.records.values[1][4]='2026-02-30']
]){
 const f=fixture();modify(f);assert.throws(()=>plan(f,day),new RegExp(error));
}
const duplicateFixture=fixture();
const duplicateHead=duplicateFixture.household_items.values[0];
duplicateFixture.household_items.values.push(duplicateHead.map(k=>({household_item_id:'i2',household_id:'h',name:'袋 / 野菜用',is_hidden:true,version:1}[k]??'')));
duplicateFixture.household_items.formulas.push(duplicateHead.map(()=> ''));
let dup=duplicates(duplicateFixture);
assert.equal(dup.duplicateGroups,1);
assert.equal(dup.duplicateItems,2);
assert.equal(dup.duplicates[0].items[0].linkedProducts[0].id,'p');
assert.equal(dup.duplicates[0].items[0].historyLines,1);
assert.equal(dup.duplicates[0].items[1].hidden,true);
assert.throws(()=>plan(duplicateFixture,day),/DUPLICATE_ITEM_LABEL/);
duplicateFixture.household_items.values.at(-1)[duplicateHead.indexOf('deleted_at')]='2026-01-01T00:00:00.000Z';
assert.equal(duplicates(duplicateFixture).duplicateGroups,0);
assert.equal(plan(duplicateFixture,day).report.rows.household_items,2);
const before={...rows.records[0],record_date:'2026-10-24'};
const after={...before,version:2};
const journal={status:'prepared',action:'record.update',beforeRecord:before,record:after,beforeItems:[],expiredItems:[],items:[],sequence_no:2};
rows.processed_operations[0].result=JSON.stringify(journal);
let r=compare(fixture(),day).pending[0].comparisons[0];
assert.equal(r.state,'before');assert.deepEqual(r.rawBefore,['record_date']);assert.deepEqual(r.normalizedBefore,[]);
rows.records[0].version=2;
assert.equal(compare(fixture(),day).pending[0].comparisons[0].state,'after');
rows.records[0].chain_id='different';
assert.equal(compare(fixture(),day).pending[0].comparisons[0].state,'conflict');
console.log('Schema v2 projection and recovery comparison: passed');
