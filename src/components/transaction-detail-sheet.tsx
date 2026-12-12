'use client';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {Check,Clock3,Copy,LoaderCircle,TriangleAlert} from 'lucide-react';
import {AccountSheet} from './account-sheet';
import {AuctionRefundNotice} from './auction-refund-notice';
import {useMiniLocale} from './mini-locale';
import {useTelegram} from './telegram-provider';
import {confirmedChapaQueryScopes,invalidatePrivateQueries,isPrivateQueryIdentity,readPrivateQuery,seedPrivateQuery} from './private-query-cache';
import {usePrivateQuery} from './private-query';
import {maskedBidPaymentPhone} from '@/lib/bid-payment-progress';
import {chapaPaymentReasonMessage,chapaRequestReasonMessage} from '@/lib/chapa-payment-reason';
import {acceptChapaSnapshot,requestChapaJson,type ChapaCheckoutView} from '@/lib/chapa-client';
import {formatBidFee,formatEtb} from '@/lib/money';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {chapaTransactionRow,transactionReceiptSummary,transactionStatusLabel,type TransactionRow,type WalletTransactionDetail} from '@/lib/transactions';
import styles from './transactions-page.module.css';
type Props={row:TransactionRow;trigger:RefObject<HTMLElement|null>;onClose:()=>void};
export default function TransactionDetails(props:Props){return props.row.source==='chapa'?<ChapaDetails {...props}/>:<WalletDetails {...props}/>}
export function ChapaTransactionDetails({order,onClose,trigger}:{order:ChapaCheckoutView;onClose:()=>void;trigger:RefObject<HTMLElement|null>}) {
 return <ChapaDetails row={chapaTransactionRow(order)} initialOrder={order} onClose={onClose} trigger={trigger}/>;
}
function ChapaDetails({row,trigger,onClose,initialOrder}:Props&{initialOrder?:ChapaCheckoutView}){

 const {language}=useMiniLocale(),am=language==='am',t=(en:string,a:string)=>am?a:en;
 const {queryIdentity}=useTelegram();
 const url='/api/payments/chapa/checkouts/'+encodeURIComponent(row.id);
 const query=usePrivateQuery<ChapaCheckoutView>(url,{freshnessMs:3000,cancelOnUnmount:true});
 const order=query.data?.id===row.id&&acceptChapaSnapshot(initialOrder??null,query.data)?query.data:initialOrder;
 const summary=transactionReceiptSummary(row,order);
 const canCheck=summary==='checking'||summary==='under_review';
 const [copied,setCopied]=useState(false),[checking,setChecking]=useState(false),[checkError,setCheckError]=useState(false);
 const request=useRef<AbortController|null>(null);
 const previousSummary=useRef(row.summary);
 useEffect(()=>()=>{request.current?.abort()},[url,queryIdentity]);
 useEffect(()=>{
  if(summary!=='checking')return;
  const timer=window.setInterval(()=>{if(document.visibilityState==='visible'&&navigator.onLine)query.reload()},5000);
  const stop=window.setTimeout(()=>clearInterval(timer),60000);
  return()=>{clearInterval(timer);clearTimeout(stop)};
 },[summary,query.reload]);
 useEffect(()=>{
  if(!order||!queryIdentity||previousSummary.current===summary)return;
  previousSummary.current=summary;
  invalidatePrivateQueries(queryIdentity,confirmedChapaQueryScopes(order)??['/api/transactions','/api/payments/chapa/checkouts','/api/my-bids']);
 },[order,queryIdentity,summary]);
 async function checkReceipt(){
  if(!canCheck||request.current||!queryIdentity||!isPrivateQueryIdentity(queryIdentity))return;
  const controller=new AbortController();request.current=controller;setChecking(true);setCheckError(false);
  try{
   const next=await requestChapaJson<ChapaCheckoutView>(url,{method:'POST',headers:{'X-Lowwin-Receipt-Check':'1'}},controller.signal);
   if(controller.signal.aborted||next.id!==row.id||!isPrivateQueryIdentity(queryIdentity))return;
   const previous=readPrivateQuery<ChapaCheckoutView>(queryIdentity,url)?.value??order??null;
   if(acceptChapaSnapshot(previous,next))seedPrivateQuery(queryIdentity,url,next);
  }catch{
   if(!controller.signal.aborted&&isPrivateQueryIdentity(queryIdentity))setCheckError(true);
  }finally{
   if(request.current===controller)request.current=null;
   if(!controller.signal.aborted)setChecking(false);
  }
 }
 const reference=order?.merchantReference??order?.id,phone=maskedBidPaymentPhone(order?.payerPhoneMasked);
 const reason=order&&(summary==='failed'?chapaPaymentReasonMessage(order,am):summary==='not_started'?chapaRequestReasonMessage(order.initializationReasonCode,am):null);
 return <AccountSheet size="payment" title={t('Transaction details','የግብይት ዝርዝር')} onClose={onClose} returnFocusRef={trigger}>
  <div className={styles.detail} data-transaction-detail>
   <div className={styles.detailHero} data-summary={summary}><span className={styles.detailIcon}>{summary==='done'?<Check size={23}/>:summary==='failed'||summary==='not_started'?<TriangleAlert size={23}/>:<Clock3 size={23}/>}</span><p>{row.type==='TOP_UP'?t('Wallet top-up','የዋሌት ገቢ'):t('Bid submission fee','የጨረታ ማቅረቢያ ክፍያ')}</p><strong>{formatEtb(order?.amount??row.amount)}</strong><span className={styles.detailStatus}>{transactionStatusLabel(summary,am)}</span></div>
   {(order?.mode??row.mode)==='test'&&<p className={styles.testMode}>{t('Test payment · no live funds','የሙከራ ክፍያ · እውነተኛ ገንዘብ አይደለም')}</p>}
   <dl className={styles.information}>
    <Info label={t('Amount','መጠን')} value={formatEtb(order?.amount??row.amount)}/>
    <Info label={t('Payment method','የክፍያ መንገድ')} value={order?.paymentMethod??row.paymentMethod??'—'}/>
    <Info label={t('Gateway','የክፍያ መተላለፊያ')} value="Chapa"/>
    {phone&&<Info label={t('Payment phone','የክፍያ ስልክ')} value={phone}/>}
    {row.type==='BID'&&<Info label={t('Auction','ጨረታ')} value={(am?order?.auctionTitleAm||row.titleAm||order?.auctionTitle:order?.auctionTitle)||row.title}/>}
    {order?.purpose==='BID'&&(order.batchNumbers?.length||order.bidNumber)?<Info label={t('Bid numbers','የጨረታ ቁጥሮች')} value={order.batchNumbers?.join(' · ')||order.bidNumber}/>:null}
    <Info label={t('Created','የተጀመረበት')} value={formatDate(order?.createdAt??row.createdAt,am)}/>
    {order?.updatedAt&&<Info label={t('Updated','የታደሰበት')} value={formatDate(order.updatedAt,am)}/>}
    {order?.fundsPreserved&&<Info label={t('Saved to wallet','በዋሌት የተቀመጠ')} value={formatEtb(order.amount)}/>}
    {reference&&<Info label={t('Reference','ማጣቀሻ')} value={<button className={styles.copy} type="button" aria-label={t('Copy reference','ማጣቀሻውን ቅዳ')} onClick={()=>void navigator.clipboard.writeText(reference).then(()=>setCopied(true)).catch(()=>setCopied(false))}><span>{reference}</span>{copied?<Check size={16}/>:<Copy size={16}/>}</button>}/>}
   </dl>
   {order?.purpose==='BID'&&order.status==='BID_ACCEPTED'&&order.auctionCode&&<AuctionRefundNotice code={order.auctionCode}/>}
   {reason&&<p className={styles.failure} role="status"><TriangleAlert size={16}/>{reason}</p>}
   {summary==='checking'&&<p className={styles.notice}>{t(order?.providerStatus==='SUCCESS'?'LowWin is recording your payment.':'You can close this receipt. It will update when Chapa confirms the outcome.',order?.providerStatus==='SUCCESS'?'LowWin ክፍያዎን በመመዝገብ ላይ ነው።':'ይህን ደረሰኝ መዝጋት ይችላሉ። Chapa የክፍያውን ውጤት ሲያረጋግጥ እዚህ ይታያል።')}</p>}
   {order?.fundsPreserved&&<p className={styles.notice}>{t('The bid was not accepted. The verified payment was saved to your wallet.','ጨረታው አልተቀበለም። የተረጋገጠው ክፍያ በዋሌትዎ ተቀምጧል።')}</p>}
   {summary==='under_review'&&<p className={styles.notice}>{t('We’re waiting for a verified result from Chapa. Check this payment again here or contact support with the reference.','ከChapa የተረጋገጠ ውጤት እየጠበቅን ነው። ክፍያውን እዚህ ይፈትሹ ወይም ማጣቀሻውን ይዘው ድጋፍ ይጠይቁ።')}</p>}
   {(checkError||query.error)&&<p className={styles.failure} role="status"><TriangleAlert size={16}/>{t('Could not refresh this receipt. Showing its last known status.','ይህን ደረሰኝ ማደስ አልተቻለም። በመጨረሻ የተመዘገበው ሁኔታ ይታያል።')}</p>}
   <div className={styles.detailActions}>
    {canCheck&&<button type="button" className={styles.primary} onClick={()=>void checkReceipt()} disabled={checking}>{checking?<LoaderCircle size={17} className={styles.spin}/>:null}{t('Check payment','ክፍያውን ያረጋግጡ')}</button>}
    <button type="button" className={summary==='done'?styles.primary:styles.secondary} onClick={onClose}>{t(summary==='done'?'Done':'Close',summary==='done'?'ተጠናቋል':'ዝጋ')}</button>
   </div>
  </div>
 </AccountSheet>;
}
function WalletDetails({row,trigger,onClose}:Props){
 const {language}=useMiniLocale(),am=language==='am',t=(en:string,a:string)=>am?a:en,query=usePrivateQuery<WalletTransactionDetail>(`/api/transactions/wallet/${row.id}`),item=query.data?.item;
 const [copied,setCopied]=useState(false);
 return <AccountSheet size="payment" title={t('Transaction details','የግብይት ዝርዝር')} onClose={onClose} returnFocusRef={trigger}><div className={styles.detail}>
  <div className={styles.detailHero} data-summary="done"><span className={styles.detailIcon}><Check size={23}/></span><p>{t('Bid submission fee','የጨረታ ማቅረቢያ ክፍያ')}</p><strong>{formatEtb(row.amount)}</strong><span className={styles.detailStatus}>{t('Done','ተጠናቋል')}</span></div>
  <dl className={styles.information}><Info label={t('Amount','መጠን')} value={formatEtb(item?.amount??row.amount)}/><Info label={t('Payment method','የክፍያ መንገድ')} value={t('Lowwin Wallet','Lowwin ዋሌት')}/><Info label={t('Auction','ጨረታ')} value={am?row.titleAm||row.title:row.title}/>{item&&<Info label={t('Chosen number','የተመረጠ ቁጥር')} value={item.bidNumber}/>}<Info label={t('Created','የተጀመረበት')} value={formatDate(row.createdAt,am)}/>{item&&item.discountPoints!=='0'&&<><Info label={t('Submission fee','የማቅረቢያ ክፍያ')} value={formatBidFee(item.grossFee)}/><Info label={t('Coupon discount','የኩፖን ቅናሽ')} value={formatEtb(item.discountPoints)}/></>}{item&&<Info label={t('Reference','ማጣቀሻ')} value={<button className={styles.copy} type="button" aria-label={t('Copy reference','ማጣቀሻውን ቅዳ')} onClick={()=>void navigator.clipboard.writeText(item.references.journalId).then(()=>setCopied(true))}><span>{item.references.journalId}</span>{copied?<Check size={16}/>:<Copy size={16}/>}</button>}/>}</dl>
  {item?.auctionCode&&<AuctionRefundNotice code={item.auctionCode}/>}
  {query.error&&<p className={styles.notice}>{t('Extra details could not load.','ተጨማሪ ዝርዝሩን ማምጣት አልተቻለም።')} <button type="button" onClick={query.reload}>{t('Retry','እንደገና')}</button></p>}
  <button type="button" className={styles.primary} onClick={onClose}>{t('Done','ተጠናቋል')}</button>
 </div></AccountSheet>;
}
function Info({label,value}:{label:string;value:React.ReactNode}){return <div><dt>{label}</dt><dd>{value}</dd></div>}
function formatDate(value:string,am:boolean){return formatAddisTimestamp(value,am?'am-ET':'en-GB')}
