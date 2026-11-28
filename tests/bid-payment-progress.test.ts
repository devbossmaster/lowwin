import {describe,expect,it} from 'vitest';
import {overlapsChapaCheckout,bidPaymentAuthorizationError,bidPaymentCanRetry,bidPaymentCanRetryOriginal,bidPaymentProgressPhase,maskedBidPaymentPhone} from '@/lib/bid-payment-progress';
import type {ChapaCheckoutView} from '@/lib/chapa-client';

const created=Date.parse('2026-11-10T10:00:00Z');
const pending={id:'payment-id',purpose:'BID',chargeType:'DIRECT',status:'PENDING',providerStatus:'PENDING',verificationState:'VERIFIED',createdAt:new Date(created).toISOString(),expiresAt:new Date(created+60000).toISOString(),fundsPreserved:false,receipt:null} as ChapaCheckoutView;
const state={order:pending,busy:false,restoring:false,paused:false,error:'',now:created};

describe('bid-only progress follows the owned payment outcome',()=>{
 it('returns to checkout only for an explicit persisted initialization rejection, not an ambiguous historical request',()=>{
  const rejected={...pending,status:'NEEDS_REVIEW',reason:'INITIALIZATION_REJECTED',providerStatus:null,authorizationReference:null,initializationIssue:'request' as const,verificationState:'UNAVAILABLE'};
  expect(bidPaymentCanRetry(rejected)).toBe(true);
  expect(bidPaymentProgressPhase({...state,order:rejected})).toBe('terminal');
  expect(bidPaymentCanRetry({...rejected,status:'PENDING',reason:'PROVIDER_CONFIRMATION_REQUIRED'})).toBe(false);
  expect(bidPaymentCanRetry({...rejected,authorizationReference:'accepted-request'})).toBe(false);
  expect(bidPaymentCanRetry({...rejected,providerStatus:'SUCCESS'})).toBe(false);
  expect(bidPaymentCanRetry({...rejected,verificationState:'MISMATCH'})).toBe(false);
 });
 it('offers a new entry only for terminal outcomes, never success, mismatch, review or a client deadline',()=>{
  for(const status of ['FAILED','CANCELLED','INCOMPLETE','BLOCKED']){
   const order={...pending,status,providerStatus:status};
   expect(bidPaymentCanRetry(order)).toBe(true);
   expect(bidPaymentProgressPhase({...state,order})).toBe('terminal');
   expect(bidPaymentCanRetry({...order,verificationState:'MISMATCH'})).toBe(false);
   expect(bidPaymentCanRetry({...order,providerStatus:'SUCCESS'})).toBe(false);
  }
  expect(bidPaymentCanRetry({...pending,status:'NEEDS_REVIEW'})).toBe(false);
  expect(bidPaymentCanRetry(pending)).toBe(false);
  expect(bidPaymentProgressPhase({...state,now:created+300000})).toBe('confirming');
  expect(pending.status).toBe('PENDING');
 });
 it('requires confirmed expiry evidence and does not turn an elapsed expiresAt into a failure',()=>{
  expect(bidPaymentProgressPhase({...state,now:created+61000})).not.toBe('terminal');
  expect(bidPaymentCanRetry({...pending,status:'EXPIRED'})).toBe(false);
  expect(bidPaymentCanRetry({...pending,status:'EXPIRED',providerStatus:'EXPIRED',verificationState:'UNAVAILABLE'})).toBe(false);
  expect(bidPaymentCanRetry({...pending,status:'EXPIRED',providerStatus:'EXPIRED'})).toBe(true);
 });
 it('waits for committed bid evidence after provider success, and distinguishes preserved funds',()=>{
  expect(bidPaymentProgressPhase({...state,order:{...pending,providerStatus:'SUCCESS'}})).toBe('confirming');
  expect(bidPaymentProgressPhase({...state,order:{...pending,status:'BID_ACCEPTED',providerStatus:'SUCCESS'}})).toBe('confirming');
  expect(bidPaymentProgressPhase({...state,order:{...pending,status:'BID_ACCEPTED',receipt:{bid:{id:'accepted'}} as ChapaCheckoutView['receipt']}})).toBe('success');
  expect(bidPaymentProgressPhase({...state,order:{...pending,status:'NEEDS_REVIEW',fundsPreserved:true}})).toBe('preserved');
  expect(bidPaymentProgressPhase({...state,hasReceipt:true,error:'stale connection error'})).toBe('success');
 });
 it('keeps accepted authorization available during transport errors, display deadlines and paused polling',()=>{
  const order={...pending,status:'AUTH_NEEDED',providerStatus:'AUTH_NEEDED',authType:'OTP' as const,authorizationReference:'original-reference'};
  expect(bidPaymentProgressPhase({...state,order,paused:true,now:created+900000})).toBe('authorization');
  expect(bidPaymentProgressPhase({...state,order,error:'Invalid code',errorCode:'INVALID_OTP'})).toBe('authorization');
  expect(bidPaymentProgressPhase({...state,order,error:'Connection interrupted',errorCode:'UNAVAILABLE'})).toBe('authorization');
  expect(bidPaymentProgressPhase({...state,order:{...order,authType:'USSD'},now:created+90000})).toBe('authorization');
 });
 it('does not present a phone prompt for an unaccepted or interrupted initialization',()=>{
  expect(bidPaymentProgressPhase({...state,order:null,preparing:true})).toBe('preparing');
  expect(bidPaymentProgressPhase({...state,order:null,started:true,preparing:true,busy:true})).toBe('connecting');
  expect(bidPaymentProgressPhase({...state,order:null,error:'timeout'})).toBe('uncertain');
  expect(bidPaymentProgressPhase({...state,order:null,walletRetry:true})).toBe('uncertain');
  expect(bidPaymentProgressPhase({...state,order:{...pending,providerStatus:null,initializationIssue:'request'}})).toBe('uncertain');
  const interrupted={...pending,status:'SUBMITTING',verificationState:'UNAVAILABLE'};
  expect(bidPaymentProgressPhase({...state,order:interrupted,busy:true})).toBe('connecting');
  expect(bidPaymentProgressPhase({...state,order:interrupted,busy:false})).toBe('uncertain');
 });
 it('recovers the same direct intent with or without an owned order ID, never replaying accepted or conflicting initialization',()=>{
  expect(bidPaymentCanRetryOriginal(null)).toBe(true);
  for(const status of ['SUBMITTING','PENDING'])expect(bidPaymentCanRetryOriginal({...pending,status,authorizationReference:null,verificationState:'UNAVAILABLE',initializationIssue:'temporary'})).toBe(true);
  for(const status of ['AUTH_NEEDED','NEEDS_REVIEW','FAILED','CANCELLED','INCOMPLETE','BLOCKED','EXPIRED','BID_ACCEPTED'])expect(bidPaymentCanRetryOriginal({...pending,status})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,authorizationReference:'accepted-reference'})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,providerStatus:'SUCCESS'})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,verificationState:'MISMATCH'})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,initializationIssue:'state'})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,providerStatus:null,initializationIssue:'request'})).toBe(false);
  expect(bidPaymentCanRetryOriginal({...pending,chargeType:'HOSTED'})).toBe(false);
 });
 it('masks full and already masked phones without relaying arbitrary strings',()=>{
  for(const phone of ['0912345678','+251912345678','912345678','2519123***78'])expect(maskedBidPaymentPhone(phone)).toBe('2519123***78');
  expect(maskedBidPaymentPhone('+2519*****678')).toBe('2519***78');
  expect(maskedBidPaymentPhone('<script>provider error</script>')).toBeNull();
  expect(maskedBidPaymentPhone(null)).toBeNull();
 });
 it('stops a rejected phone authorization while the original financial outcome remains unresolved',()=>{
  for(const authorizationReasonCode of ['INVALID_PIN','PAYMENT_CANCELLED','INSUFFICIENT_FUNDS']){
   const order={...pending,status:'AUTH_NEEDED',providerStatus:'PENDING',authorizationReference:'owned-request',authType:'USSD' as const,authorizationReasonCode};
   expect(bidPaymentAuthorizationError(order)).toBe(authorizationReasonCode);
   expect(bidPaymentProgressPhase({...state,order})).toBe('uncertain');
   expect(bidPaymentCanRetry(order)).toBe(false);expect(bidPaymentCanRetryOriginal(order)).toBe(false);
  }
 });
 it('retains verified completion and security mismatch over an old authorization rejection',()=>{
  const rejected={...pending,authorizationReasonCode:'INVALID_PIN'};
  expect(bidPaymentAuthorizationError({...rejected,providerStatus:'SUCCESS'})).toBeNull();
  expect(bidPaymentProgressPhase({...state,order:{...rejected,providerStatus:'SUCCESS'}})).toBe('confirming');
  expect(bidPaymentAuthorizationError({...rejected,verificationState:'MISMATCH'})).toBeNull();
  expect(bidPaymentProgressPhase({...state,order:{...rejected,verificationState:'MISMATCH'}})).toBe('uncertain');
  expect(bidPaymentProgressPhase({...state,order:{...rejected,status:'BID_ACCEPTED',receipt:{bid:{id:'accepted'}} as ChapaCheckoutView['receipt']}})).toBe('success');
 });
 it('keeps provider-requested OTP correction on the same original and ignores unrecognized reason text',()=>{
  const otp={...pending,status:'AUTH_NEEDED',providerStatus:'AUTH_NEEDED',authType:'OTP' as const,authorizationReference:'owned-request',authorizationReasonCode:'INVALID_OTP'};
  expect(bidPaymentAuthorizationError(otp)).toBeNull();expect(bidPaymentProgressPhase({...state,order:otp})).toBe('authorization');
  for(const authorizationReasonCode of ['<script>invalid PIN</script>','AUTHORIZATION_REQUIRED']){
   const current={...otp,authType:'USSD' as const,authorizationReasonCode};
   expect(bidPaymentAuthorizationError(current)).toBeNull();expect(bidPaymentProgressPhase({...state,order:current})).toBe('authorization');
  }
 });
 it('keeps pending and successful provider responses processing beyond display timers and expiry',()=>{
  for(const providerStatus of ['PENDING','SUCCESS'])for(const health of [{},{error:'offline',paused:true},{order:{...pending,providerStatus,verificationState:'UNAVAILABLE'}}]){
   const snapshot={...state,order:{...pending,providerStatus},now:created+3600000,...health};
   expect(bidPaymentProgressPhase(snapshot)).toBe('confirming');
   expect(bidPaymentCanRetry(snapshot.order)).toBe(false);
  }
 });
 it('reconciles an enabled original-version payment and permits fresh checkout only after a verified unsuccessful outcome',()=>{
  const legacy={...pending,apiVersion:'legacy' as const,unsupportedLegacy:false,legacyRecoveryAvailable:true,chargeType:'INLINE' as const,providerStatus:null,verificationState:'UNAVAILABLE'};
  expect(bidPaymentProgressPhase({...state,order:legacy})).toBe('uncertain');
  expect(bidPaymentCanRetry(legacy)).toBe(false);expect(bidPaymentCanRetryOriginal(legacy)).toBe(false);
  const failed={...legacy,status:'FAILED',providerStatus:'FAILED',verificationState:'VERIFIED'};
  expect(bidPaymentCanRetry(failed)).toBe(true);expect(bidPaymentCanRetryOriginal(failed)).toBe(false);
  expect(bidPaymentProgressPhase({...state,order:failed})).toBe('terminal');
  expect(bidPaymentCanRetry({...failed,providerStatus:'SUCCESS'})).toBe(false);
  expect(bidPaymentCanRetry({...failed,verificationState:'MISMATCH'})).toBe(false);
  expect(bidPaymentCanRetry({...failed,legacyRecoveryAvailable:false})).toBe(false);
  expect(bidPaymentCanRetry({...failed,fundsPreserved:true})).toBe(false);
 });
 it.each(['INLINE','HOSTED'] as const)('keeps retired %s payment history read-only without authorization or a second initialization',chargeType=>{
  const order={...pending,apiVersion:'legacy' as const,unsupportedLegacy:true,chargeType,providerStatus:null,verificationState:'UNAVAILABLE'};
  expect(bidPaymentProgressPhase({...state,order,error:'Historical payment',paused:true,now:created+86400001})).toBe('uncertain');
  expect(bidPaymentCanRetry(order)).toBe(false);expect(bidPaymentCanRetryOriginal(order)).toBe(false);
  expect(bidPaymentProgressPhase({...state,order:{...order,status:'AUTH_NEEDED',authType:'OTP'}})).toBe('uncertain');
  expect(bidPaymentProgressPhase({...state,order:{...order,status:'FAILED',providerStatus:'FAILED',verificationState:'VERIFIED'}})).toBe('uncertain');
  expect(bidPaymentProgressPhase({...state,order:{...order,verificationState:'MISMATCH'}})).toBe('uncertain');
 });
});

it('resumes any overlapping unpaid bid and permits a distinct selection',()=>{
 const order={...pending,batchNumbers:['2.00','3.00']};
 expect(overlapsChapaCheckout(order,{purpose:'BID',numbers:['1','2']})).toBe(true);
 expect(overlapsChapaCheckout(order,{purpose:'BID',numbers:['4.00']})).toBe(false);
 expect(overlapsChapaCheckout({...pending,batchNumbers:[]},{purpose:'BID',numbers:['4.00']})).toBe(true);
});
it('guards equivalent unresolved top-up amounts even after changing the wallet method',()=>{
 const order={...pending,purpose:'TOP_UP' as const,amountCents:'1000'};
 expect(overlapsChapaCheckout(order,{purpose:'TOP_UP',amount:'10'})).toBe(true);
 expect(overlapsChapaCheckout(order,{purpose:'TOP_UP',amount:'10.01'})).toBe(false);
});
