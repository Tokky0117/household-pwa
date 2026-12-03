/** Owner-run resume of the already-authorized production record.delete.
 * Uses the existing API transaction and original request identity. */
function kurashiResumeProductionPreparedDelete(){
 if(ScriptApp.getScriptId()!=='1jwI1-JXga74JntHGKfqCm0luDYJueEPDCfQBrbF1SIcE3EHdrlC67bBn')throw Error('WRONG_PRODUCTION_SCRIPT');
 if(typeof kurashiV1DateCell_!=='function')throw Error('RECOVERY_API_NOT_INSTALLED');
 const book=kurashiBook_(),entries=kurashiRows_('processed_operations',book);
 const pending=entries.filter(x=>JSON.parse(String(x.value.result)).status==='prepared');
 if(!pending.length){const r={status:'NO_PREPARED_OPERATION',prepared:0};console.log(JSON.stringify(r));return r;}
 if(pending.length!==1)throw Error('UNEXPECTED_PENDING_COUNT');
 const j=pending[0].value,plan=JSON.parse(String(j.result));
 if(plan.action!=='record.delete'||!plan.beforeRecord||!Array.isArray(plan.beforeItems)||plan.beforeItems.length!==8)throw Error('UNEXPECTED_DELETE_PLAN');
 // Full read-only production migration preflight checks every target row and sequence.
 const checked=kurashiPreflightProductionV2();
 if(checked.recordRows!==1||checked.itemRows!==8||checked.journalCompleted!==1)throw Error('PREFLIGHT_CHANGED');
 const payload={record_id:String(plan.beforeRecord.record_id),version:Number(plan.beforeRecord.version)};
 if(kurashiDigest_('record.delete',payload)!==String(j.request_hash))throw Error('ORIGINAL_REQUEST_HASH_MISMATCH');
 const user=kurashiTemporaryHousehold_();
 if(String(user.householdId)!==String(j.household_id))throw Error('HOUSEHOLD_MISMATCH');
 // The existing transaction reacquires the script lock and checks the original
 // hash, plan, row state and change log before completing the same operation.
 const result=kurashiMutateRecord_(user,'record.delete',payload,String(j.operation_id));
 if(result.status!=='completed'||result.action!=='record.delete')throw Error('RECOVERY_NOT_COMPLETED');
 const after=kurashiRows_('processed_operations',book),matches=after.filter(x=>String(x.value.operation_id)===String(j.operation_id));
 if(matches.length!==1||String(matches[0].value.request_hash)!==String(j.request_hash)||JSON.parse(String(matches[0].value.result)).status!=='completed')throw Error('JOURNAL_VERIFICATION_FAILED');
 const remaining=after.filter(x=>JSON.parse(String(x.value.result)).status==='prepared').length;
 const report={status:'PRODUCTION_DELETE_RECOVERED',prepared:remaining,completed:after.length-remaining,operationHashPreserved:true};
 console.log(JSON.stringify(report));return report;
}
