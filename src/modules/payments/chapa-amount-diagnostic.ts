import {centsToEtb} from '@/lib/money';
import {chapaVerificationAmountMatch,type ChapaEvidence} from './chapa-provider';
import {isCurrentDirectCheckout} from './chapa-current-protocol';

/** Read-only comparison using the same amount rule as settlement. A provider
 * amount can already include its fee, so display both fields as reported. */
export function chapaAmountDiagnostic(order:{amountCents:bigint;currency:string;serviceFeeCents:bigint|null;initialization:unknown;flowVersion?:number;chargeType?:string},proof:ChapaEvidence|null=null){
 const saved=order.initialization&&typeof order.initialization==='object'&&!Array.isArray(order.initialization)?Reflect.get(order.initialization,'amountCents'):null;
 const initialization=typeof saved==='string'&&/^(0|[1-9]\d*)$/.test(saved)?saved:null;
 return {
  storedPrincipal:{cents:String(order.amountCents),etb:centsToEtb(order.amountCents),currency:order.currency},
  initializationPrincipal:{cents:initialization,matchesStored:initialization===null?null:initialization===String(order.amountCents)},
  storedServiceFeeCents:order.serviceFeeCents===null?null:String(order.serviceFeeCents),
  provider:proof?{
   reportedAmount:{cents:proof.amountCents,etb:centsToEtb(BigInt(proof.amountCents)),currency:proof.currency},
   serviceFee:proof.serviceFeeCents===undefined?null:{cents:proof.serviceFeeCents,etb:centsToEtb(BigInt(proof.serviceFeeCents))},
   amountMatch:chapaVerificationAmountMatch(proof,order.amountCents,order.chargeType==='DIRECT'&&isCurrentDirectCheckout(order)),
   feePayer:'not_exposed_by_verification',
  }:null,
 };
}
