import {centsToEtb,etbToCents} from './money';
import type {BidReceipt} from '@/modules/auctions/bids';
import {V5_MAX_DISTINCT_BIDS} from '@/modules/auctions/rules';

export type BidBatchLine={position:number;number:string;grossFee:string;discount:string;netFee:string};
export type BidBatchQuote={id:string;quoteHash:string;auctionSlug:string;feeVersion:number;ruleVersion:string;lines:BidBatchLine[];entryCount:number;total:string;totalCents:string;grossTotal:string;discountTotal:string;status:string};
export type BidBatchReceipt={batch:BidBatchQuote;receipts:Array<Pick<BidReceipt,'bid'|'charge'>>;wallet?:{available:string;held:string;revision?:string};payment?:{method:'wallet';gateway:'INTERNAL_WALLET';total:string;acceptedBidIds:string[]}};
/** Display only. The server quote is authoritative before payment. */
export function previewBidFees(entryCount:number,entryFeePoints:string){
 if(!Number.isSafeInteger(entryCount)||entryCount<0||entryCount>V5_MAX_DISTINCT_BIDS)throw new RangeError(`Choose between zero and ${V5_MAX_DISTINCT_BIDS} entries.`);
 const fee=etbToCents(entryFeePoints);
 if(fee<0n)throw new RangeError('The submission fee must be nonnegative.');
 const total=fee*BigInt(entryCount),amount=centsToEtb(total);
 return {entryCount,grossTotal:amount,total:amount,totalCents:String(total)};
}
export type BidDraftRules={minPoints:string;maxPoints:string|null;stepPoints:string;remainingSubmissions:number;ownBids:readonly {amount:string}[]};
export type BidDraftError='precision'|'range'|'duplicate'|'limit';
export function normalizeBidDraft(value:string):string|null{
 if(!/^(0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(value))return null;
 try{return centsToEtb(etbToCents(value))}catch{return null}
}
/** Validate the complete selection, including accepted amounts, before preview.
 * This is feedback only; the server rechecks the immutable order at settlement. */
export function validateBidDraft(values:readonly string[],rules:BidDraftRules):{numbers:string[];error:BidDraftError|null}{
 const numbers:string[]=[],seen=new Set<string>(),accepted=rules.ownBids.map(b=>etbToCents(b.amount));
 if(values.length>Math.min(rules.remainingSubmissions,V5_MAX_DISTINCT_BIDS))return {numbers:[],error:'limit'};
 for(const raw of values){
  const number=normalizeBidDraft(raw);if(number===null)return {numbers:[],error:'precision'};
  const value=etbToCents(number),min=etbToCents(rules.minPoints),max=rules.maxPoints===null?null:etbToCents(rules.maxPoints),step=etbToCents(rules.stepPoints);
  if(value<min||max!==null&&value>max||step<=0n||(value-min)%step!==0n)return {numbers:[],error:'range'};
  if(seen.has(number)||accepted.includes(value))return {numbers:[],error:'duplicate'};
  seen.add(number);accepted.push(value);numbers.push(number);
 }
 return {numbers,error:null};
}

export type DirectPaymentMethod={slug:string;name:string;minAmountCents?:string;maxAmountCents?:string};
export type DirectPaymentMethods={methods:DirectPaymentMethod[];paymentPhone?:string|null};
// Legacy persisted attempts keep their original request fields for replay only.
export type ChapaDirectBidIntent={key:string;paymentMethod:string;phone:string;purpose:'BID';auctionSlug:string;numbers:string[];feeVersion:number;couponId?:string;approvedTotal:string};
export type ChapaDirectIntent=({key:string;paymentMethod:string;phone:string;purpose:'TOP_UP';amount:string;approvedDepositBonusVersion?:number;approvedDepositBonusAmount?:string}|{key:string;paymentMethod:string;phone:string;purpose:'BID';batchId:string;quoteHash:string}|ChapaDirectBidIntent)&{apiVersion?:'v2';kind?:'inline'|'direct';flow?:'INLINE'|'HOSTED'|'DIRECT'};
export {normalizePaymentPhone} from './payment-phone';
