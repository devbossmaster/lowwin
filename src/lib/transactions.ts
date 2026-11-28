import {chapaConfirmed,type ChapaCheckoutView} from './chapa-client';
import {paymentSummaryLabel,paymentSummaryState,type PaymentSummaryState} from './payment-summary';

export type TransactionRow={
 id:string;source:'chapa'|'wallet';type:'TOP_UP'|'BID';title:string;titleAm:string|null;
 amount:string;direction:'incoming'|'outgoing'|'none';summary:PaymentSummaryState;
 paymentMethod:string|null;createdAt:string;updatedAt?:string;mode?:'test'|'live';fundsPreserved?:boolean;
};
export type TransactionsPage={items:TransactionRow[];page:number;nextPage:number|null};
export type WalletTransactionDetail={item:TransactionRow&{
 auctionCode:string|null;auctionSlug:string|null;bidNumber:string;grossFee:string;discountPoints:string;
 currency:'ETB';status:'BID_ACCEPTED';references:{bidId:string;journalId:string};
}};

export function transactionStatusLabel(summary:PaymentSummaryState,am=false){
 return summary==='checking'?(am?'ማረጋገጫን በመጠበቅ ላይ':'Pending confirmation'):paymentSummaryLabel(summary,am);
}

export function chapaTransactionRow(order:ChapaCheckoutView):TransactionRow{
 const completed=chapaConfirmed(order);
 return {
  id:order.id,source:'chapa',type:order.purpose,title:order.auctionTitle||'',titleAm:order.auctionTitleAm??null,
  amount:order.amount,paymentMethod:order.paymentMethod??null,mode:order.mode,createdAt:order.createdAt,updatedAt:order.updatedAt,fundsPreserved:order.fundsPreserved,
  direction:completed?(order.purpose==='TOP_UP'||order.fundsPreserved?'incoming':'outgoing'):'none',
  summary:paymentSummaryState({completed,providerStatus:order.providerStatus,verificationState:order.verificationState,
   completionSignalPending:order.completionSignalPending,reviewExhausted:order.status==='NEEDS_REVIEW'&&order.reason==='RECONCILIATION_EXHAUSTED',initializationRejected:order.reason==='INITIALIZATION_REJECTED'&&!order.authorizationReference&&!order.checkoutUrl}),
 };
}

export function transactionReceiptSummary(row:TransactionRow,order?:ChapaCheckoutView) {
 if(!order||order.id!==row.id||row.summary==='done')return row.summary;
 const detail=chapaTransactionRow(order).summary;
 if(detail==='done')return detail;
 if(row.updatedAt&&order.updatedAt&&Date.parse(order.updatedAt)<Date.parse(row.updatedAt))return row.summary;
 // Older clients may have cached a list without timestamps. A pending read
 // only reopens a failed receipt when Chapa has supplied new settlement evidence.
 if(row.summary==='failed'&&detail==='checking'&&!order.completionSignalPending&&order.providerStatus!=='SUCCESS')return row.summary;
 return detail;
}
