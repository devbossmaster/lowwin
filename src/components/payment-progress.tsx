'use client';

import Link from 'next/link';
import {useEffect,useId,useState} from 'react';
import {ArrowUpRight,Check,Clock3,LoaderCircle,TriangleAlert} from 'lucide-react';
import type {BidBatchReceipt} from '@/lib/bid-batch-client';
import {bidPaymentAuthorizationError,bidPaymentConnectionDelayed,bidPaymentCanRetry,bidPaymentCanRetryOriginal,bidPaymentProgressPhase,maskedBidPaymentPhone,type BidPaymentProgressPhase} from '@/lib/bid-payment-progress';
import {chapaPaymentReasonMessage,chapaRequestReasonMessage} from '@/lib/chapa-payment-reason';
import {formatEtb} from '@/lib/money';
import {chapaCurrentInline,chapaDirectRequestRejected,chapaOriginalKeyUrl,chapaCheckoutUrl} from '@/lib/chapa-client';
import {prepareChapaNavigation} from '@/lib/chapa-navigation';
import {AccountSheetFooter} from './account-sheet';
import {ChapaPaymentStatus,useChapaPayment,useChapaPaymentClock} from './chapa-payment';
import {useMiniLocale} from './mini-locale';
import styles from './bid-payment-progress.module.css';

export type BidPaymentSummary={auctionTitle:string;auctionTitleAm?:string|null;numbers:string[];total:string|null;provider:string|null;phone:string|null};
export type PaymentProgressProps={purpose?:'BID'|'TOP_UP';footerPortal?:boolean;payment:ReturnType<typeof useChapaPayment>;summary:BidPaymentSummary;preparing?:boolean;walletRetry?:boolean;receipt?:BidBatchReceipt|null;error?:string;onRetry?:()=>void;onChangePayment?:()=>void;onEditPayment?:()=>void;onClose?:()=>void;onRetryWallet?:()=>void;onRetryOriginal?:()=>void};
const providerNames:Record<string,string>={telebirr:'telebirr',cbebirr:'CBE Birr',mpesa:'M-Pesa',ebirr:'eBirr','cbe-bank':'CBE Bank',wallet:'LowWin Wallet'};
const providerImages:Record<string,string>={telebirr:'/icons/payments/telebirr.jpg',cbebirr:'/icons/payments/cbebirr.svg',mpesa:'/icons/payments/mpesa.png',ebirr:'/payments/ebirr.svg','cbe-bank':'/payments/cbe-bank.webp'};

/** Shared bid/deposit presentation. Every action reuses the original payment
 * hook; this surface never creates an operation key or a polling loop. */
export default function PaymentProgress({purpose='BID',footerPortal=true,payment,summary,preparing=false,walletRetry=false,receipt,error='',onRetry,onChangePayment,onEditPayment,onClose,onRetryWallet,onRetryOriginal}:PaymentProgressProps){
 const {language}=useMiniLocale(),am=language==='am',text=(en:string,translated:string)=>am?translated:en;
 const id=useId(),[otp,setOtp]=useState(''),order=payment.order;
 const [openedAt]=useState(()=>Date.now());
 const foregroundDeadline=Math.min(openedAt,Date.parse(order?.createdAt??'')||openedAt)+30000;
 const now=useChapaPaymentClock(order,foregroundDeadline);
 const deposit=purpose==='TOP_UP';
 const phase=bidPaymentProgressPhase({...payment,preparing,walletRetry,hasReceipt:!deposit&&!!receipt,now});
 const busy=preparing||payment.busy||payment.restoring;
 const legacy=order?.apiVersion==='legacy',legacyRecovery=legacy&&order.legacyRecoveryAvailable===true;
 const currentDirect=order
  ?order.apiVersion==='v2'&&order.chargeType==='DIRECT'
  :payment.directAttempt?.apiVersion==='v2'&&payment.directAttempt.kind==='direct'||payment.started&&payment.recoveryProtocol==='direct';
 const currentInline=!!order&&chapaCurrentInline(order),hosted=currentInline&&order?.chargeType==='HOSTED';
 const approvalOpen=Date.parse(order?.expiresAt??'')>now;
 const otpNeeded=phase==='authorization'&&order?.authType==='OTP'&&!!order.authorizationReference&&approvalOpen;
 const finished=phase==='success'||phase==='preserved';
 const completionPending=!finished&&order?.completionSignalPending===true;
 const terminal=phase==='terminal';
 const authorizationError=bidPaymentAuthorizationError(order);
 const numbers=receipt?.batch.lines.map(line=>line.number)??(order?.batchNumbers?.length?order.batchNumbers:order?.batch?.lines.map(line=>line.number))??(order?.bidNumber?[order.bidNumber]:summary.numbers);
 const total=receipt?.batch.total??order?.amount??summary.total;
 const provider=order?.paymentMethod??summary.provider;
 const internalWallet=!deposit&&(provider==='wallet'||!!receipt||walletRetry);
 const providerName=provider==='wallet'?text('LowWin Wallet','LowWin ዋሌት'):provider?providerNames[provider]??text('Payment provider','የክፍያ አቅራቢ'):text('Payment provider','የክፍያ አቅራቢ');
 const phone=maskedBidPaymentPhone(order?.payerPhoneMasked??summary.phone);
 const title=order?.auctionTitle
  ?text(order.auctionTitle,order.auctionTitleAm||order.auctionTitle)
  :text(summary.auctionTitle,summary.auctionTitleAm||summary.auctionTitle);
 const initializationRejected=order?.reason==='INITIALIZATION_REJECTED'&&chapaDirectRequestRejected(order);
 const insufficientBalance=terminal&&initializationRejected&&order?.initializationReasonCode==='INSUFFICIENT_FUNDS';
 const safeReason=order&&!completionPending?chapaPaymentReasonMessage(order,am)??(initializationRejected?chapaRequestReasonMessage(order.initializationReasonCode,am):null):null;
 const requestReason=completionPending?null:chapaRequestReasonMessage(payment.errorCode,am);
 const invalidOtp=otpNeeded&&(payment.errorCode==='INVALID_OTP'||order?.authorizationReasonCode==='INVALID_OTP');
 const reasonMessage=!finished?(invalidOtp?text('That code was not accepted. Check the code and try again.','ኮዱ አልተቀበለም። ኮዱን ያረጋግጡና እንደገና ይሞክሩ።'):safeReason??chapaRequestReasonMessage(authorizationError,am)??requestReason):null;
 const connectionDelayed=!finished&&!terminal&&!authorizationError&&!invalidOtp&&!requestReason&&bidPaymentConnectionDelayed({...payment,error:payment.error||error,now});
 const supportReference=order?.merchantReference??order?.id??payment.directAttempt?.key;
 const retryAction=onChangePayment??onRetry;
 const showRetry=terminal&&!!retryAction&&bidPaymentCanRetry(order)&&payment.canStartAgain;
 const safeRetry=showRetry&&!busy;
 const retryLabel=insufficientBalance&&onChangePayment?text('Change payment method','የክፍያ መንገድ ይቀይሩ'):text('Try again','እንደገና ይሞክሩ');
 const canRetryOriginal=phase==='uncertain'&&!authorizationError&&!busy&&!!payment.directAttempt&&bidPaymentCanRetryOriginal(order);
 // A slow display clock is not a reason to ask the customer to verify. The
 // existing poller owns active checks; expose recovery only when it is paused
 // or the original request has an uncertain outcome.
 const hostedUrl=hosted&&!completionPending&&!finished&&!terminal&&order.providerStatus!=='SUCCESS'&&order.verificationState!=='MISMATCH'&&Date.parse(order.expiresAt)>now?chapaCheckoutUrl(order.checkoutUrl):null;
 const canCheck=(hosted||phase==='uncertain'||payment.paused&&(phase==='confirming'||phase==='authorization'&&!otpNeeded))&&(!!order||payment.started&&(!payment.directAttempt||!!chapaOriginalKeyUrl(payment.directAttempt))&&!walletRetry)&&!finished&&!terminal;
 const editableRejection=!order&&!payment.started&&!busy&&!!(error||payment.error)&&!!onEditPayment;
 const simpleDirect=!legacy&&!hosted&&!internalWallet;
 const terminalReason=simpleDirect&&terminal?safeReason:null;
 const result=finished||terminal||editableRejection;
 const normalWaiting=!finished&&!terminal&&!otpNeeded&&!canCheck&&!hostedUrl&&!editableRejection&&!(phase==='uncertain'&&walletRetry&&onRetryWallet)&&!!onClose;
 const headings:Record<BidPaymentProgressPhase,[string,string]>={
  preparing:['Sending payment request…','የክፍያ ጥያቄን በመላክ ላይ…'],
  connecting:['Sending payment request…','የክፍያ ጥያቄን በመላክ ላይ…'],
  authorization:[otpNeeded?'Enter your verification code':'Waiting for authorization…',otpNeeded?'የማረጋገጫ ኮዱን ያስገቡ':'የክፍያ ፈቃድን በመጠባበቅ ላይ…'],
  confirming:['Confirming your payment','ክፍያዎን በማረጋገጥ ላይ'],
  success:[deposit?'Wallet credited':numbers.length===1?'Bid accepted':`${numbers.length} bids accepted`,deposit?'ገንዘቡ በዋሌትዎ ገብቷል':numbers.length===1?'ጨረታዎ ተቀብሏል':`${numbers.length} ጨረታዎች ተቀብለዋል`],
  preserved:['Payment saved to your wallet','ክፍያው በዋሌትዎ ገብቷል'],
  terminal:[order?.reason==='INITIALIZATION_REJECTED'?'Payment could not start':order?.status==='CANCELLED'?'Payment cancelled':order?.status==='EXPIRED'?'Payment expired':'Payment not completed',order?.reason==='INITIALIZATION_REJECTED'?'ክፍያው ሊጀመር አልቻለም':order?.status==='CANCELLED'?'ክፍያው ተሰርዟል':order?.status==='EXPIRED'?'የክፍያው ጊዜ አልፏል':'ክፍያው አልተጠናቀቀም'],
  uncertain:[order?.status==='NEEDS_REVIEW'||order?.verificationState==='MISMATCH'?'Payment needs review':'Payment is processing…',order?.status==='NEEDS_REVIEW'||order?.verificationState==='MISMATCH'?'ክፍያው ማረጋገጥ ያስፈልገዋል':'ክፍያው በመካሄድ ላይ ነው…'],
 };
 const messages:Record<BidPaymentProgressPhase,[string,string]>={
  preparing:['Waiting for LowWin to confirm your request.','LowWin ጥያቄዎን እስኪያረጋግጥ እየጠበቅን ነው።'],
  connecting:['Contacting your provider about this payment.','ስለዚህ ክፍያ ከክፍያ አቅራቢዎ ጋር በመገናኘት ላይ ነን።'],
  authorization:[otpNeeded?'Use the one-time code from your provider. Never enter your wallet PIN here.':'Approve the payment request on your phone.',otpNeeded?'ከክፍያ አቅራቢዎ የተላከውን ኮድ ያስገቡ። የዋሌት PIN እዚህ አያስገቡ።':'በስልክዎ የመጣውን የክፍያ ጥያቄ ያጽድቁ።'],
  confirming:[order?.providerStatus==='SUCCESS'?(deposit?'Payment received. We are confirming your wallet credit.':'Payment received. Waiting for LowWin to accept your bids.'):'Waiting for your provider’s confirmation. This page updates automatically.',order?.providerStatus==='SUCCESS'?(deposit?'ክፍያዎ ደርሷል። የዋሌት ገቢዎን በማረጋገጥ ላይ ነን።':'ክፍያዎ ደርሷል። LowWin ጨረታዎችዎን እስኪቀበል እየጠበቅን ነው።'):'የክፍያ አቅራቢዎን ማረጋገጫ በመጠባበቅ ላይ ነን። ይህ ገጽ በራሱ ይዘምናል።'],
  success:[deposit?'Your available balance has been updated.':'Your bids are ready in My Bids.',deposit?'ለመጠቀም የሚችሉት ቀሪ ሂሳብ ተዘምኗል።':'ጨረታዎችዎን በእኔ ጨረታዎች ማየት ይችላሉ።'],
  preserved:['Your bids were not accepted. The payment is available in your LowWin wallet.','ጨረታዎችዎ አልተቀበሉም። ክፍያው በLowWin ዋሌትዎ ውስጥ ይገኛል።'],
  terminal:[order?.status==='INCOMPLETE'?'Payment authorization was not completed.':order?.status==='BLOCKED'?'Your provider blocked this payment. Contact your provider for help.':order?.status==='CANCELLED'?'This payment was cancelled.':order?.status==='EXPIRED'?'Your provider’s payment authorization expired.':order?.status==='FAILED'?'Your provider could not complete this payment.':deposit?'Try again to review your amount and payment details.':'Try again to review your bids and payment details.',order?.status==='INCOMPLETE'?'የክፍያ ፈቃዱ አልተጠናቀቀም።':order?.status==='BLOCKED'?'የክፍያ አቅራቢዎ ይህን ክፍያ አግዶታል። እርዳታ ለማግኘት አቅራቢዎን ያነጋግሩ።':order?.status==='CANCELLED'?'ይህ ክፍያ ተሰርዟል።':order?.status==='EXPIRED'?'የክፍያ አቅራቢዎ የክፍያ ፈቃድ ጊዜ አልፏል።':order?.status==='FAILED'?'የክፍያ አቅራቢዎ ይህን ክፍያ ማጠናቀቅ አልቻለም።':deposit?'መጠኑንና የክፍያ ዝርዝሮችዎን ለማየት እንደገና ይሞክሩ።':'ጨረታዎችዎንና የክፍያ ዝርዝሮችዎን ለማየት እንደገና ይሞክሩ።'],
  uncertain:[walletRetry?'Confirm the result by retrying the original payment.':'We are still checking the original payment. Please do not pay again yet.',walletRetry?'የመጀመሪያውን ክፍያ እንደገና በመሞከር ውጤቱን ያረጋግጡ።':'የጀመሩትን ክፍያ እያረጋገጥን ነው። እስከዚያው ድረስ እንደገና አይክፈሉ።'],
 };
 if(authorizationError&&!terminal)headings[phase]=['Payment authorization stopped','የክፍያ ፈቃዱ ቆሟል'];
 if(completionPending&&order?.providerStatus!=='SUCCESS')messages.confirming=['We are still checking the original payment. Please do not pay again yet.','የጀመሩትን ክፍያ እያረጋገጥን ነው። እስከዚያው ድረስ እንደገና አይክፈሉ።'];
 if(internalWallet&&!finished){
  if(preparing||busy){headings[phase]=['Paying from your wallet…','ከዋሌትዎ በመክፈል ላይ…'];messages[phase]=['Accepting your selected bids.','የመረጧቸውን ጨረታዎች በመቀበል ላይ ነን።']}
  else if(walletRetry){headings[phase]=['Confirm your wallet payment','የዋሌት ክፍያዎን ያረጋግጡ'];messages[phase]=['Retry the original request to retrieve its result. This will not create a second debit.','ውጤቱን ለማግኘት የመጀመሪያውን ጥያቄ ይድገሙ። ሁለተኛ ክፍያ አይፈጥርም።']}
 }
 if(currentInline&&hostedUrl&&!finished&&!terminal){headings[phase]=['Complete your payment','ክፍያዎን ያጠናቅቁ'];messages[phase]=['Complete payment on the secure payment page. Your status updates automatically.','ክፍያውን በተጠበቀው የክፍያ ገጽ ያጠናቅቁ። ውጤቱ በራሱ ይዘምናል።']}
 if(legacyRecovery&&phase==='uncertain'){headings.uncertain=['Checking your previous payment','የቀድሞ ክፍያዎን እያረጋገጥን ነው'];messages.uncertain=['We are checking the original payment. Please do not pay again yet.','የጀመሩትን ክፍያ እያረጋገጥን ነው። እስከዚያው ድረስ እንደገና አይክፈሉ።']}
 const reviewIssue=!completionPending&&(order?.verificationState==='MISMATCH'||order?.status==='NEEDS_REVIEW');
 const steadyPending=simpleDirect&&!result;
 const promptUnconfirmed=currentDirect&&phase==='uncertain'&&!reviewIssue&&!completionPending&&
  !order?.authorizationReference&&order?.providerStatus!=='SUCCESS'&&!busy;
 const waitingForPhone=currentDirect&&phase==='authorization'&&order?.authType!=='OTP'&&approvalOpen;
 const confirmingApproval=currentDirect&&phase==='confirming'&&!connectionDelayed&&
  (completionPending||order?.providerStatus==='SUCCESS');
 // The display timer can surface a stalled request. It cannot cut short an
 // open phone approval or replace an active confirmation after approval.
 const delayed=steadyPending&&!otpNeeded&&!waitingForPhone&&!confirmingApproval&&
  (now>=foregroundDeadline||connectionDelayed||phase==='uncertain'&&!preparing||reviewIssue||payment.paused);
 const showManualCheck=delayed&&canCheck&&!reviewIssue;
 const hasPrimaryAction=showRetry||editableRejection||otpNeeded||showManualCheck;
 const showClose=(result||delayed)&&(!onClose||!hasPrimaryAction);
 const inlineIssue=reasonMessage??(editableRejection?error||payment.error:null);
 if(steadyPending&&phase==='authorization'&&!otpNeeded&&!delayed){
  messages.authorization=['Approve the request on your phone when it appears. Your result will update here.','ጥያቄው በስልክዎ ሲታይ ያጽድቁ። ውጤቱ እዚህ ይታያል።'];
 }
 if(currentDirect&&delayed&&!authorizationError){
  headings[phase]=reviewIssue?['Payment needs review','ክፍያው ማረጋገጥ ያስፈልገዋል']:['Confirmation pending','ማረጋገጫ በመጠባበቅ ላይ'];
  messages[phase]=['Please do not pay again. You can close this window and check Transactions for updates.','እንደገና አይክፈሉ። ይህን መስኮት ዘግተው የክፍያዎን ሁኔታ በግብይቶች ውስጥ ማየት ይችላሉ።'];
  if(promptUnconfirmed){
   headings[phase]=['Payment request not yet confirmed','የክፍያ ጥያቄው ገና አልተረጋገጠም'];
   messages[phase]=['We’re checking whether your provider received the request. Please don’t start another payment.','አቅራቢው ጥያቄውን መቀበሉን እያረጋገጥን ነው። እባክዎ ሌላ ክፍያ አይጀምሩ።'];
  }
 }else if(delayed&&!reviewIssue&&!authorizationError){
  headings[phase]=['Confirmation pending','ማረጋገጫ በመጠባበቅ ላይ'];
  if(phase==='authorization'&&order&&now<Date.parse(order.expiresAt))headings.authorization=['Waiting for authorization…','የክፍያ ፈቃድን በመጠባበቅ ላይ…'];
  messages[phase]=order?['You can close this window. Your result will appear in Transactions.','ይህን መስኮት መዝጋት ይችላሉ። ውጤቱ በግብይቶች ውስጥ ይታያል።']:['You can close this window and return when you’re connected.','ይህን መስኮት ይዝጉና ግንኙነትዎ ሲመለስ ይመለሱ።'];
 }
 if(simpleDirect&&editableRejection){
  headings[phase]=['Payment could not start','ክፍያው ሊጀመር አልቻለም'];
  messages[phase]=['Review your payment details and try again.','የክፍያ ዝርዝሮችዎን ያረጋግጡና እንደገና ይሞክሩ።'];
 }
 if(simpleDirect&&insufficientBalance)headings[phase]=['Insufficient funds','በቂ ቀሪ ሂሳብ የለም'];
 useEffect(()=>{setOtp('')},[order?.id]);
 useEffect(()=>{
  payment.markPresented('feedback');
  if(phase==='authorization')payment.markPresented('authorization');
  if(phase==='success'||phase==='preserved')payment.markPresented('confirmed');
 },[phase,payment.markPresented]);

 if((order?.unsupportedLegacy||legacy&&!legacyRecovery||payment.errorCode==='LEGACY_PAYMENT_UNSUPPORTED'&&!legacyRecovery)&&!finished)return <section className={styles.progress} data-payment-progress="legacy-read-only" role="status">
  <div className={styles.stateIcon} data-tone="attention"><TriangleAlert size={25} aria-hidden="true"/></div>
  <h3>{text('Historical payment','የቆየ ክፍያ')}</h3>
  <p>{text('This payment is read-only. Its recorded status is available in Transactions. Contact support if it still needs review.','ይህ ክፍያ ለማየት ብቻ ነው። የተመዘገበውን ሁኔታ በግብይቶች ይመልከቱ። ማረጋገጥ ካስፈለገው እርዳታ ይጠይቁ።')}</p>
  {supportReference&&<p className={styles.connection} data-payment-support-reference>{text('Support reference','የእርዳታ መለያ')}: {supportReference}</p>}
  <div className={styles.actions}><Link className={styles.primary} href="/payments" onClick={onClose}>{text('Transactions','ግብይቶች')}</Link>{onClose&&<button type="button" className={styles.outline} onClick={onClose}>{text('Close','ዝጋ')}</button>}</div>
 </section>;

 // Keep historical hosted recovery on its established shared path.
 if(order&&!legacy&&!currentInline&&order.chargeType!=='DIRECT')return <ChapaPaymentStatus payment={payment} onNavigate={onClose} onStartAgain={onRetry} readOnly={!bidPaymentCanRetry(order)}/>;

 const renderActions=(actions:React.ReactNode)=>footerPortal?<AccountSheetFooter>{actions}</AccountSheetFooter>:actions;
 return <>
  <section className={styles.progress} data-payment-panel="persistent" data-payment-view={simpleDirect?result?'result':'authorization':undefined} data-payment-progress={phase} data-bid-payment-progress={!deposit?phase:undefined} data-wallet-payment-progress={deposit?phase:undefined} data-direct-approval={phase==='authorization'?otpNeeded?'otp':'phone':phase==='connecting'?'connecting':phase==='confirming'?'confirming':undefined} data-payment-state={terminal?'failed':phase==='success'?'confirmed':phase==='uncertain'?'pending':phase} data-payment-authorization-error={authorizationError??undefined} aria-labelledby={`${id}-heading`}>
   <div className={styles.status} data-tone={terminal||editableRejection?'error':finished?'success':'pending'}>
    <div className={styles.stateIcon} aria-hidden="true">{finished?<Check size={27}/>:terminal||editableRejection?<TriangleAlert size={26}/>:delayed?<Clock3 size={27}/>:<LoaderCircle className={styles.spin} size={27} data-bid-submitting={phase==='preparing'||undefined}/>}</div>
    <div role={terminalReason?'alert':'status'} aria-live={terminalReason?'assertive':'polite'} aria-atomic="true"><h3 id={`${id}-heading`}>{text(...headings[phase])}</h3><p data-payment-reason={terminalReason?true:undefined}>{terminalReason??text(...messages[phase])}</p></div>
   </div>
   {steadyPending&&!delayed&&<div className={styles.activity} data-payment-activity aria-hidden="true"><span/></div>}
   {inlineIssue&&(!simpleDirect||otpNeeded||editableRejection||authorizationError)&&<p className={styles.inlineError} role="alert" data-payment-reason data-payment-inline-error>{inlineIssue}</p>}
   {!simpleDirect&&connectionDelayed&&<p className={styles.connection} role="status" data-payment-connection>{text('We’re still checking the original payment. Do not pay again.','የመጀመሪያውን ክፍያ እያረጋገጥን ነው። እንደገና አይክፈሉ።')}</p>}
   {!simpleDirect&&!finished&&(phase==='uncertain'||connectionDelayed||completionPending)&&supportReference&&<p className={styles.connection} data-payment-support-reference>{text('Support reference','የእርዳታ መለያ')}: {supportReference}</p>}
   <dl className={styles.summary}>
    {!steadyPending&&!deposit&&<><div><dt>{text('Auction','ጨረታ')}</dt><dd className={styles.auction}>{title}</dd></div><div><dt>{text(numbers.length===1?'Your bid amount':'Bid count',numbers.length===1?'የጨረታ መጠንዎ':'የጨረታ ብዛት')}</dt><dd>{numbers.length===1?numbers[0]:numbers.length?text(`${numbers.length} selected`,`${numbers.length} ተመርጠዋል`):'—'}</dd></div></>}
    <div className={styles.total}><dt>{text(finished?'Paid':'Total payable',finished?'የተከፈለ':'ጠቅላላ ክፍያ')}</dt><dd>{total===null?'—':formatEtb(total)}</dd></div>
    {deposit&&finished&&order?.depositBonus?.credited&&<><div className={styles.bonusCredit} data-deposit-bonus-credited><dt>{text('Bidding bonus credited','የጨረታ ጉርሻ ገብቷል')}</dt><dd>+{formatEtb(order.depositBonus.amount)}</dd></div><div className={styles.total}><dt>{text('Total wallet credit','ጠቅላላ የዋሌት ገቢ')}</dt><dd>{formatEtb(order.depositBonus.totalCredit)}</dd></div></>}
    <div><dt>{text('Payment method','የክፍያ መንገድ')}</dt><dd><span className={styles.provider}>{provider&&providerImages[provider]&&<img src={providerImages[provider]} width={24} height={22} alt=""/>}{providerName}</span>{phone&&<span className={styles.phone}>{phone}</span>}</dd></div>
    {(terminal||delayed)&&order?.merchantReference&&<div data-payment-support-reference><dt>{text('Payment reference','የክፍያ መለያ')}</dt><dd dir="ltr">{order.merchantReference}</dd></div>}
   </dl>
   {otpNeeded&&<form className={styles.otp} id={`${id}-otp-form`} onSubmit={event=>{event.preventDefault();if(busy||!/^\d{4,10}$/.test(otp))return;const code=otp;setOtp('');void payment.authorize(code)}}>
    <label htmlFor={`${id}-otp`}>{text('One-time code','የአንድ ጊዜ ኮድ')}</label>
    <input id={`${id}-otp`} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={otp} disabled={busy} aria-invalid={invalidOtp||undefined} onChange={event=>{if(/^\d{0,10}$/.test(event.target.value))setOtp(event.target.value)}}/>
   </form>}
   {order?.mode==='test'&&<p className={styles.security}>{text('Test payment','የሙከራ ክፍያ')}</p>}
  </section>
  {simpleDirect?((hasPrimaryAction||showClose)&&renderActions(<div className={styles.actions} data-payment-result-actions={result||undefined}>
   {showRetry&&<button type="button" className={styles.primary} disabled={busy} onClick={retryAction}>{retryLabel}</button>}
   {editableRejection&&<button type="button" className={styles.primary} onClick={onEditPayment}>{text('Try again','እንደገና ይሞክሩ')}</button>}
   {otpNeeded&&<button type="submit" form={`${id}-otp-form`} className={styles.primary} disabled={busy||!/^\d{4,10}$/.test(otp)}>{payment.busy&&<LoaderCircle className={styles.spin} size={17} aria-hidden="true"/>}{text('Confirm code','ኮዱን ያረጋግጡ')}</button>}
   {showManualCheck&&<button type="button" className={styles.primary} disabled={busy} onClick={()=>void payment.check()}>{text(busy?'Checking payment…':'Check payment status',busy?'ክፍያው በማረጋገጥ ላይ…':'የክፍያውን ሁኔታ ያረጋግጡ')}</button>}
   {showClose&&(onClose?<button type="button" className={styles.primary} onClick={onClose}>{text('Close','ዝጋ')}</button>:<Link className={hasPrimaryAction?styles.outline:styles.primary} href={delayed?'/payments':deposit?'/profile#wallet':'/my-bids'}>{text('Close','ዝጋ')}</Link>)}
  </div>)):!normalWaiting&&renderActions(<div className={styles.actions}>
   {finished&&(onClose?<button type="button" className={styles.primary} onClick={onClose}>{text('Done','ተጠናቋል')}</button>:<Link className={styles.primary} href={deposit?'/profile#wallet':'/my-bids'}>{text('Done','ተጠናቋል')}</Link>)}
   {terminal&&retryAction&&<button type="button" className={styles.primary} disabled={!safeRetry} onClick={retryAction}>{retryLabel}</button>}
   {hostedUrl&&phase!=='uncertain'&&<button type="button" className={styles.primary} onClick={()=>{const navigation=prepareChapaNavigation();try{navigation.open(hostedUrl)}finally{navigation.cancel()}}}>{text('Open payment page','የክፍያ ገጹን ይክፈቱ')}<ArrowUpRight size={16} aria-hidden="true"/></button>}
   {otpNeeded&&<button type="submit" form={`${id}-otp-form`} className={styles.primary} disabled={busy||!/^\d{4,10}$/.test(otp)}>{payment.busy&&<LoaderCircle className={styles.spin} size={17} aria-hidden="true"/>}{text('Confirm code','ኮዱን ያረጋግጡ')}</button>}
   {phase==='uncertain'&&walletRetry&&onRetryWallet&&<button type="button" className={styles.primary} disabled={busy} onClick={onRetryWallet}>{busy&&<LoaderCircle className={styles.spin} size={17} aria-hidden="true"/>}{text('Retry original payment','የመጀመሪያውን ክፍያ ይድገሙ')}</button>}
   {canCheck&&<button type="button" className={hostedUrl&&phase!=='uncertain'?styles.outline:styles.primary} disabled={busy} onClick={()=>void payment.check()}>{busy&&<LoaderCircle className={styles.spin} size={17} aria-hidden="true"/>}{text(busy?'Checking payment':hosted?'Check payment status':'Check payment',busy?'ክፍያውን በማረጋገጥ ላይ':hosted?'የክፍያውን ሁኔታ ያረጋግጡ':'ክፍያውን ያረጋግጡ')}</button>}
   {canRetryOriginal&&<button type="button" className={styles.outline} onClick={onRetryOriginal??(()=>void payment.createDirect(payment.directAttempt!))}>{text('Retry original request','የመጀመሪያውን ጥያቄ ይድገሙ')}</button>}
   {editableRejection&&<button type="button" className={styles.primary} onClick={onEditPayment}>{text('Review payment details','የክፍያ ዝርዝሮችን ይመልከቱ')}</button>}
   {!normalWaiting&&!finished&&(onClose?<button type="button" className={styles.outline} onClick={onClose}>{text('Close','ዝጋ')}</button>:<Link className={styles.outline} href={deposit?'/profile#wallet':'/my-bids'}>{text('Close','ዝጋ')}</Link>)}
  </div>)}
 </>;
}
