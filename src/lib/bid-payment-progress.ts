import {chapaApiCharge,chapaAwaitingAuthorization,chapaVerifiedTerminal,chapaConfirmed,chapaDirectRequestRejected,chapaPollingPaused,type ChapaCheckoutView} from './chapa-client';
import {normalizePaymentPhone} from './payment-phone';
import {maskPhoneDisplay} from './phone-mask';
import {etbToCents} from './money';
import {safeChapaPaymentReason} from './chapa-payment-reason';

export type BidPaymentProgressPhase='preparing'|'connecting'|'authorization'|'confirming'|'success'|'preserved'|'terminal'|'uncertain';
export type CheckoutSelection={purpose:'BID';numbers:string[]}|{purpose:'TOP_UP';amount:string};
/** An unresolved batch overlaps even when only one of its numbers is reused.
 * Missing line details must be restored before allowing a second charge. */
export function overlapsChapaCheckout(order:ChapaCheckoutView,selection:CheckoutSelection){
 if(selection.purpose!==order.purpose)return false;
 if(selection.purpose==='TOP_UP')return order.amountCents===etbToCents(selection.amount).toString();
 const numbers=order.batchNumbers?.length?order.batchNumbers:order.batch?.lines.map(line=>line.number)??(order.bidNumber?[order.bidNumber]:[]);
 const selected=new Set(selection.numbers.map(number=>etbToCents(number)));
 return !numbers.length||numbers.some(number=>selected.has(etbToCents(number)));
}
type ProgressState={order:ChapaCheckoutView|null;busy:boolean;restoring:boolean;paused:boolean;error:string;errorCode?:string|null;started?:boolean;preparing?:boolean;walletRetry?:boolean;hasReceipt?:boolean;now?:number};

/** A retry can return to entry only after an owned, terminal server outcome.
 * Display deadlines, transport errors and provider success never qualify. */
export function bidPaymentCanRetry(order:ChapaCheckoutView|null){
 if(!order||order.completionSignalPending||order.unsupportedLegacy||order.apiVersion==='legacy'&&order.legacyRecoveryAvailable!==true||order.fundsPreserved||chapaConfirmed(order)||order.providerStatus==='SUCCESS'||order.verificationState==='MISMATCH')return false;
 if(order.reason==='INITIALIZATION_REJECTED'&&chapaDirectRequestRejected(order))return true;
 return ['FAILED','CANCELLED','INCOMPLETE','EXPIRED','BLOCKED','FAILED_OR_CANCELLED'].includes(order.status)&&chapaVerifiedTerminal(order);
}

/** Retry only the frozen direct intent when initialization has no accepted
 * authorization reference. An owned ID still supports the same operation. */
export function bidPaymentCanRetryOriginal(order:ChapaCheckoutView|null){
 if(!order)return true;
 if(order.completionSignalPending)return false;
 return chapaApiCharge(order)&&['SUBMITTING','PENDING'].includes(order.status)&&!order.authorizationReference&&!chapaConfirmed(order)&&order.providerStatus!=='SUCCESS'&&order.verificationState!=='MISMATCH'&&order.initializationIssue!=='state'&&!chapaDirectRequestRejected(order);
}

/** A bound authorization rejection describes that authorization, not the
 * financial outcome. Keep reconciling the original payment before any retry. */
export function bidPaymentAuthorizationError(order:ChapaCheckoutView|null){
 if(!order||order.completionSignalPending||!chapaApiCharge(order)||chapaConfirmed(order)||order.providerStatus==='SUCCESS'||order.verificationState==='MISMATCH'||order.status==='NEEDS_REVIEW'||!['SUBMITTING','PENDING','AUTH_NEEDED','VERIFYING'].includes(order.status))return null;
 const reason=safeChapaPaymentReason(order.authorizationReasonCode);
 if(order.authType==='OTP'&&reason==='INVALID_OTP')return null;
 return reason&&reason!=='AUTHORIZATION_REQUIRED'?reason:null;
}

/** Connection health is secondary to accepted provider state. It cannot
 * authorize a fresh attempt or imply that a phone prompt was cancelled. */
export function bidPaymentConnectionDelayed(state:ProgressState){
 const order=state.order;
 return !!order&&!chapaConfirmed(order)&&!chapaVerifiedTerminal(order)&&(!!state.error||order.verificationUnavailable===true||order.verificationState==='UNAVAILABLE'||state.paused||chapaPollingPaused(order,state.now)||(state.now??Date.now())>=Date.parse(order.expiresAt));
}

/** Presentation only: a received provider payment is still confirming until
 * Lowwin returns an accepted-bid receipt. OTP errors retain the same form. */
export function bidPaymentProgressPhase(state:ProgressState):BidPaymentProgressPhase{
 const {order,error,errorCode}=state;
 if(state.hasReceipt)return 'success';
 if(order?.fundsPreserved)return 'preserved';
 if(order&&chapaConfirmed(order))return 'success';
 if(bidPaymentCanRetry(order))return 'terminal';
 if(order?.unsupportedLegacy||order?.apiVersion==='legacy'||errorCode==='LEGACY_PAYMENT_UNSUPPORTED')return order?.legacyRecoveryAvailable&&order.providerStatus==='SUCCESS'?'confirming':'uncertain';
 if(state.preparing&&!state.started&&!order)return 'preparing';
 if(state.walletRetry)return 'uncertain';
 if(errorCode&&['UNAUTHORIZED','FORBIDDEN','NOT_FOUND','CONFIGURATION_CHANGED'].includes(errorCode))return 'uncertain';
 if(!order)return state.busy||state.restoring?'connecting':'uncertain';
 if(order.completionSignalPending)return 'confirming';
 if(order.verificationState==='MISMATCH'||order.status==='NEEDS_REVIEW'||chapaDirectRequestRejected(order))return 'uncertain';
 if(order.providerStatus==='SUCCESS')return 'confirming';
 if(order.status==='BID_ACCEPTED'||order.status==='EXPIRED')return 'uncertain';
 if(bidPaymentAuthorizationError(order))return 'uncertain';
 // An owned verification read can report a pending Direct wallet charge before
 // the initiation response supplies its USSD reference. Neither proves approval.
 if(order.apiVersion==='v2'&&order.chargeType==='DIRECT'&&!order.authorizationReference&&
    ['SUBMITTING','PENDING','AUTH_NEEDED','VERIFYING'].includes(order.status)&&
    ['PENDING','AUTH_NEEDED'].includes(order.providerStatus??'')){
  const awaitsPhone=order.authType==='USSD'||!order.authType&&['telebirr','mpesa'].includes(order.paymentMethod??'');
  return awaitsPhone?'authorization':'connecting';
 }
 // Inline callbacks (including failure/network callbacks) are only hints.
 if(state.busy&&!order.authorizationReference&&['SUBMITTING','PENDING'].includes(order.status))return 'connecting';
 if(chapaAwaitingAuthorization(order))return 'authorization';
 // An owned pending provider payment stays processing through read failures,
 // backgrounding and expiry. Only the backend can establish its outcome.
 if(chapaApiCharge(order)&&['PENDING','AUTH_NEEDED','VERIFYING'].includes(order.status)&&order.providerStatus)return 'confirming';
 if(error||order.verificationState==='UNAVAILABLE'||state.paused||chapaPollingPaused(order,state.now))return 'uncertain';
 if(!order.authorizationReference&&['SUBMITTING','PENDING'].includes(order.status))return 'connecting';
 return 'confirming';
}

/** Never expose a draft or server-supplied full phone number in the summary. */
export function maskedBidPaymentPhone(phone:string|null|undefined){
 if(!phone)return null;
 const normalized=normalizePaymentPhone(phone);
 return maskPhoneDisplay(normalized??(/[•*xX]/.test(phone)?phone:null));
}
