export function checkpointIdentity(config){
 return JSON.stringify(config);
}
export function checkResumeRecord(doc,gold,key,variant){
 const m=doc?.metrics;
 if(!m||m.status!=="ok"||m.key!==key||m.sampleId!==gold.sampleId||m.layoutGroup!==gold.layoutGroup||m.split!==gold.split||m.variant!==variant||
    JSON.stringify(doc.gold)!==JSON.stringify(gold)||!Array.isArray(doc.ocr?.observations)||!Array.isArray(doc.alignment)||
    !Number.isSafeInteger(m.pngBytes)||m.pngBytes<=0)throw Error("checkpoint record mismatch: "+key);
 return m;
}
export function capacityEstimate(planned,completed,wallMs,observationBytes){
 if(!Number.isSafeInteger(planned)||planned<1||!Number.isSafeInteger(completed)||completed<1||completed>planned||!Number.isFinite(wallMs)||wallMs<0||!Number.isFinite(observationBytes)||observationBytes<0)throw Error("invalid measured capacity");
 return {remaining:planned-completed,projectedTotalMs:Math.ceil(wallMs/completed*planned),projectedObservationBytes:Math.ceil(observationBytes/completed*planned)};
}
