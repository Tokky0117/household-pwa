import assert from 'node:assert/strict';
import {selfTest,makeReceipt} from './generate.mjs';
import {alignObservations,score,levenshtein} from './metrics.mjs';
console.log('Synthetic receipt gold pilot: '+JSON.stringify(selfTest()));
const gold=makeReceipt(0,0),geometry={width:gold.image.width,height:gold.image.height,tokens:gold.tokens.map(t=>({id:t.id,poly:[[t.bbox[0],t.bbox[1]],[t.bbox[2],t.bbox[1]],[t.bbox[2],t.bbox[3]],[t.bbox[0],t.bbox[3]]]}))};
const metadata={originalWidth:geometry.width,originalHeight:geometry.height,width:geometry.width*2,height:geometry.height*2,crop:null};
const obs=geometry.tokens.map((t,i)=>({poly:t.poly.map(p=>p.map(x=>x*2)),text:gold.tokens[i].text}));
const aligned=alignObservations(gold,geometry,metadata,obs);
assert.equal(aligned.filter(x=>x.status==='aligned').length,obs.length);
assert.equal(alignObservations(gold,geometry,metadata,[obs[0],obs[0]]).filter(x=>x.status==='aligned').length,0);
const a=obs[0].poly,b=obs[1].poly;const merged={poly:[a[0],a[1],b[2],b[3]],text:'merged'};
assert.equal(alignObservations(gold,geometry,metadata,[merged])[0].status,'unresolved');
assert.throws(()=>alignObservations(gold,geometry,{...metadata,crop:{}},obs),/coordinate frame/);
const p={items:gold.truth.items.map(x=>({rawName:x.name,quantity:x.quantity,grossAmount:x.printedAmount})),printedCount:gold.truth.printedCount,receiptTotal:gold.truth.printedTotal,pricingCandidate:{status:'candidate',input:{lines:gold.truth.items.map(x=>({lineKey:x.key,taxBasis:x.taxBasis,taxRate:x.taxRate,individualDiscount:x.individualDiscount})),groupDiscounts:gold.truth.groupDiscounts.map(x=>({...x,lineKeys:x.itemKeys}))},calculation:{status:'calculated'}}};
const m=score(gold,p,obs,aligned);assert.equal(m.fullTrackedExact,true);assert.equal(m.alignedEdits,0);
p.items[0].quantity++;assert.equal(score(gold,p,obs,aligned).calculatedButTrackedMismatch,true);
assert.equal(levenshtein('牛乳','牛入'),1);
console.log('Observation alignment and synthetic baseline scoring passed');

import {makeTemplateReceipt,makePlan} from './scale.mjs';
import {validateGold} from './generate.mjs';
const seen=new Set(),groups=new Map(),profiles=new Set();
for(let t=0;t<60;t++)for(let i=0;i<120;i++){
 const g=makeTemplateReceipt(t,i);
 validateGold(g);
 assert.ok(!seen.has(g.sampleId));seen.add(g.sampleId);
 assert.equal(JSON.stringify(g),JSON.stringify(makeTemplateReceipt(t,i)));
 if(groups.has(g.layoutGroup))assert.equal(groups.get(g.layoutGroup),g.split);
 groups.set(g.layoutGroup,g.split);profiles.add(g.templateId);
}
assert.equal(seen.size,7200);assert.equal(profiles.size,60);assert.equal(groups.size,6);
const plan=makePlan(60,84,10000);assert.equal(plan.length,5000);
assert.equal(new Set(plan.map(x=>x.template)).size,60);
assert.throws(()=>makePlan(60,84,9999));assert.throws(()=>makePlan(60,1,10000));
console.log('Expanded synthetic template contracts: 7200 receipts, 60 templates, 6 structural families; exact 10000-image plan verified');

import {checkpointIdentity,checkResumeRecord,capacityEstimate} from './checkpoint.mjs';
const sample=makeTemplateReceipt(0,0),key=sample.sampleId+'-clean';
const checkpointMetrics={key,sampleId:sample.sampleId,layoutGroup:sample.layoutGroup,split:sample.split,variant:'clean',status:'ok',pngBytes:100};
const checkpoint={gold:sample,metrics:checkpointMetrics,ocr:{observations:[]},alignment:[]};
assert.equal(checkResumeRecord(checkpoint,sample,key,'clean'),checkpointMetrics);
assert.throws(()=>checkResumeRecord(checkpoint,{...sample,split:'test'},key,'clean'),/mismatch/);
assert.throws(()=>checkResumeRecord({...checkpoint,metrics:{...checkpointMetrics,pngBytes:0}},sample,key,'clean'),/mismatch/);
assert.notEqual(checkpointIdentity({planned:120}),checkpointIdentity({planned:1000}));
assert.deepEqual(capacityEstimate(1000,100,50000,10000),{remaining:900,projectedTotalMs:500000,projectedObservationBytes:100000});
assert.throws(()=>capacityEstimate(1000,0,0,0));
console.log('Resume identity, checkpoint rejection and measured capacity projection passed');

import {makeStructuralReceipt} from './scale.mjs';
const structuralGroups=new Map(),structuralIds=new Set(),structuralReferences=new Set();
for(let t=0;t<60;t++)for(let i=0;i<60;i++){
 const g=makeStructuralReceipt(t,i);validateGold(g);
 assert.ok(!structuralIds.has(g.sampleId));structuralIds.add(g.sampleId);
 assert.equal(JSON.stringify(g),JSON.stringify(makeStructuralReceipt(t,i)));
 if(structuralGroups.has(g.layoutGroup))assert.equal(structuralGroups.get(g.layoutGroup),g.split);
 structuralGroups.set(g.layoutGroup,g.split);
 if(g.tokens.some(t=>t.role==='item_reference'))structuralReferences.add(g.split);
 if(g.source.structuralFamily>=6)for(const item of g.truth.items){
  assert.equal(g.tokens.filter(t=>t.role==='product_code'&&t.itemKeys[0]===item.key&&t.value===item.code).length,1);
  assert.equal(g.tokens.filter(t=>t.role==='item_anchor'&&t.itemKeys[0]===item.key).length,1);
 }
}
assert.equal(structuralIds.size,3600);assert.equal(structuralGroups.size,12);
assert.deepEqual([...structuralReferences].sort(),['test','train','validation']);
assert.equal(makePlan(12,1,24).length,12);
assert.equal(makePlan(60,9,1000).length,500);
console.log('Structural v3: 3600 gold records, 12 structural families, 60 templates; reference labels covered in all partitions');
