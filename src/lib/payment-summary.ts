/** Ordinary payment copy, separate from bid acceptance and diagnostic states.
 * A timer, redirect or missing response is never evidence of failed payment. */
export type PaymentSummaryState='done'|'failed'|'checking'|'not_started'|'under_review';
export type PaymentSummaryEvidence={completed:boolean;initializationRejected?:boolean;reviewExhausted?:boolean;providerStatus?:string|null;verificationState?:string|null;completionSignalPending?:boolean};
const terminalProviderStates=new Set(['FAILED','CANCELLED','INCOMPLETE','EXPIRED','BLOCKED','FAILED_OR_CANCELLED']);
export function paymentSummaryState(evidence:PaymentSummaryEvidence):PaymentSummaryState{
 if(evidence.completed)return 'done';
 if(evidence.completionSignalPending)return evidence.reviewExhausted?'under_review':'checking';
 if(evidence.initializationRejected&&!evidence.providerStatus&&evidence.verificationState!=='MISMATCH')return 'not_started';
 if(evidence.verificationState==='VERIFIED'&&terminalProviderStates.has(evidence.providerStatus??''))return 'failed';
 return evidence.reviewExhausted?'under_review':'checking';
}
export function paymentSummaryLabel(state:PaymentSummaryState,am=false){return ({under_review:['Under review','በምርመራ ላይ'],not_started:['Did not start','ክፍያው አልተጀመረም'],done:['Done','ተጠናቋል'],failed:['Failed','አልተሳካም'],checking:['Checking payment…','ክፍያው በማረጋገጥ ላይ…']} as const)[state][am?1:0]}
