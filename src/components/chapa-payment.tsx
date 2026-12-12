'use client';
import Link from 'next/link';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,Clock3,LoaderCircle,TriangleAlert} from 'lucide-react';
import {useTelegram} from './telegram-provider';
import {useMiniLocale} from './mini-locale';
import {confirmedChapaQueryScopes,getMiniQueryClient,invalidatePrivateQueries,isPrivateQueryIdentity,loadPrivateJson,PrivateQueryError,seedPrivateQuery,subscribePrivateQueries} from './private-query-cache';
import {acceptChapaSnapshot,clearChapaAttempts,chapaApiCharge,chapaCurrentInline,chapaCurrentV2,chapaOriginalKeyUrl,chapaOriginalRecoveryUrl,chapaCanResumeCheckout,chapaCheckoutUrl,chapaConfirmed,chapaDirectRequestRejected,chapaRecoverable,chapaPollingDeadline,chapaPollingPaused,chapaRestorePollingId,chapaRetainOtpError,chapaUuid,ChapaClientError,requestChapaJson,type ChapaAttempt,type ChapaCheckoutView,type ChapaIntent} from '@/lib/chapa-client';
import {CHAPA_LONG_WAIT_MS,chapaLongWait,chapaPaymentPhase} from '@/lib/chapa-status';
import {chapaPaymentReasonMessage,chapaRequestReasonMessage} from '@/lib/chapa-payment-reason';
import {formatBidFee,formatEtb} from '@/lib/money';
import {prepareChapaNavigation} from '@/lib/chapa-navigation';
import {retainChapaObserver,stopChapaObservers,type ChapaVerificationTrigger} from '@/lib/chapa-observer';
import {CHAPA_DIRECT_DISCOVERY_DELAY_MS,startChapaOriginalPolling} from '@/lib/chapa-original-polling';
import {chapaStatusLabel} from '@/lib/chapa-status-label';
import {chapaDirectCreationRejected} from '@/lib/chapa-direct-request';
import {bidPaymentCanRetry,maskedBidPaymentPhone,overlapsChapaCheckout,type CheckoutSelection} from '@/lib/bid-payment-progress';
import {clearChapaOriginalAttempt,clearSettledChapaOriginalAttempt,readChapaOriginalAttempt,retainChapaOriginalAttempt} from '@/lib/chapa-original-attempt';
import {chapaRecoveryStorage,checkoutHistoryIds,recordCheckoutHistoryId,readChapaRecoveryPointer,retainChapaRecoveryPointer,clearChapaRecoveryPointer} from '@/lib/chapa-recovery-pointer';
import {retainPaymentRetryDraft} from '@/lib/payment-retry-draft';
export {chapaStatusLabel} from '@/lib/chapa-status-label';
import type {BidBatchQuote,ChapaDirectIntent} from '@/lib/bid-batch-client';
import {beginPaymentUiTiming,type PaymentUiTiming} from '@/lib/payment-ui-timing';
import styles from './bid-payment-sheet.module.css';

type Snapshot={identity:string|null;attempt:ChapaAttempt|null;directAttempt:ChapaDirectIntent|null;recoveryKey:string|null;recoveryProtocol:'inline'|'direct';recoveryId:string|null;order:ChapaCheckoutView|null;error:string;errorCode:string|null;busy:boolean;restoring:boolean;paused:boolean;active:boolean;handoff:'idle'|'opening'|'opened'|'failed'};
/** Restores explicit return IDs or an account-scoped opaque original pointer.
 * Browser storage is never payment evidence or a payload to charge again. */
export function useChapaPayment(scope:string,initialId?:string,{retainOriginal=false}:{retainOriginal?:boolean}={}){
 const {queryIdentity,refreshMe,me}=useTelegram(),{language}=useMiniLocale(),ownerId=me?.user.id;
 const retained=()=>retainOriginal&&!initialId&&queryIdentity&&isPrivateQueryIdentity(queryIdentity)?readChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope):null;
 const empty=(restore=true):Snapshot=>{const saved=restore?retained():null,pointer=restore&&retainOriginal&&!initialId&&ownerId?readChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope):null,recoveryId=restore?initialId??saved?.orderId??pointer?.orderId??null:null,recoveryKey=saved?.intent.apiVersion==='v2'&&['inline','direct'].includes(saved.intent.kind??'')?saved.intent.key:pointer?.key??null,recoveryProtocol=saved?.intent.kind==='direct'?'direct':pointer?.protocol??'inline',retired=!!saved?.intent.apiVersion&&String(saved.intent.apiVersion)!=='v2';return {identity:queryIdentity,attempt:null,directAttempt:saved?.intent??null,recoveryKey,recoveryProtocol,recoveryId,order:null,error:retired&&!recoveryId?'This historical payment is read-only. View Transactions for its recorded status.':'',errorCode:retired&&!recoveryId?'LEGACY_PAYMENT_UNSUPPORTED':null,busy:false,restoring:!!recoveryId,paused:false,active:!!recoveryId||!!saved||!!recoveryKey,handoff:'idle'}};
 const [snapshot,setSnapshot]=useState<Snapshot>(()=>empty()),state=snapshot.identity===queryIdentity?snapshot:empty(),stateRef=useRef(state);stateRef.current=state;
 const epoch=useRef(0),controllers=useRef(new Set<AbortController>()),locked=useRef(false),invalidated=useRef<string|null>(null);
 const pendingCreation=useRef<{key:string;released:boolean;onOwned:()=>void}|null>(null);
 const pendingWalletReturn=useRef<{key:string;at:number}|null>(null);
 const uiTiming=useRef<PaymentUiTiming|null>(null);
 const beginTiming=useCallback((fresh=false)=>{if(fresh||!uiTiming.current)uiTiming.current=beginPaymentUiTiming()},[]);
 const markPresented=useCallback((stage:'feedback'|'authorization'|'confirmed')=>{uiTiming.current?.mark(stage);if(stage==='confirmed')uiTiming.current?.mark('code-confirmed')},[]);
 const current=useCallback((version:number)=>version===epoch.current&&isPrivateQueryIdentity(queryIdentity),[queryIdentity]);
 const update=useCallback((value:Partial<Snapshot>)=>{stateRef.current={...stateRef.current,...value};setSnapshot(s=>s.identity===queryIdentity?{...s,...value}:s)},[queryIdentity]);
 const receive=useCallback((snapshot:ChapaCheckoutView)=>{
  const previous=stateRef.current.order;
  // Verification can return the payment row without the auction join.
  const order=!snapshot.auctionTitle&&previous?.id===snapshot.id&&previous.auctionTitle
   ?{...snapshot,auctionTitle:previous.auctionTitle,auctionTitleAm:previous.auctionTitleAm}
   :snapshot;
  if(scope==='topup'&&order.purpose!=='TOP_UP'||scope.startsWith('bid:')&&(order.purpose!=='BID'||order.auctionSlug!==scope.slice(4)))throw new ChapaClientError('Payment not found.',404,'NOT_FOUND');
  if(!acceptChapaSnapshot(previous,order))return;
  const recoveryKey=stateRef.current.recoveryKey;
  if(retainOriginal&&ownerId&&recoveryKey){
   if(chapaConfirmed(order)||bidPaymentCanRetry(order))clearChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope,{key:recoveryKey});
   else retainChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope,{version:1,key:recoveryKey,orderId:order.id,...(stateRef.current.recoveryProtocol==='direct'?{protocol:'direct'}:{})});
  }
  else if(retainOriginal&&ownerId&&(chapaConfirmed(order)||bidPaymentCanRetry(order)))clearChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope,{orderId:order.id});
  if(queryIdentity&&stateRef.current.directAttempt)retainPaymentRetryDraft(getMiniQueryClient(),queryIdentity,order.id,stateRef.current.directAttempt);
  if(retainOriginal&&queryIdentity){
   const intent=stateRef.current.directAttempt;
   if(chapaConfirmed(order)||bidPaymentCanRetry(order))clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,intent?{intentKey:intent.key}:{orderId:order.id});
   else if(intent)retainChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,intent,order.id);
  }
  const keepOtpError=chapaRetainOtpError(previous,order,stateRef.current.errorCode);
  update({order,recoveryId:order.id,...(keepOtpError?{}:{error:'',errorCode:null}),restoring:false});const confirmedScopes=confirmedChapaQueryScopes(order),scopes=confirmedScopes??(!chapaRecoverable(order)?['/api/payments/chapa/checkouts','/api/my-bids','/api/transactions']:null),revision=`${order.id}:${confirmedScopes?'confirmed':order.status}`;
  if(queryIdentity&&scopes&&invalidated.current!==revision){invalidated.current=revision;invalidatePrivateQueries(queryIdentity,scopes);if(confirmedScopes)void refreshMe().catch(()=>{})}
  if(queryIdentity&&isPrivateQueryIdentity(queryIdentity))seedPrivateQuery(queryIdentity,`/api/payments/chapa/checkouts/${order.id}`,order);
 },[scope,update,queryIdentity,refreshMe,retainOriginal,ownerId]);
 const run=useCallback(async(url:string,options:RequestInit={})=>{
  const version=epoch.current,controller=new AbortController();controllers.current.add(controller);
  try{const order=await requestChapaJson<ChapaCheckoutView>(url,options,controller.signal);if(!current(version))return null;receive(order);return order}finally{controllers.current.delete(controller)}
 },[current,receive]);
 // Manual recovery and the single observer share one owned status request.
 // This does not replay initialization or bypass the server verification lease.
 const statusRead=useRef<{id:string;trigger?:ChapaVerificationTrigger;request:Promise<ChapaCheckoutView|null>}|null>(null);
 const originalRead=useRef<{url:string;request:Promise<ChapaCheckoutView>}|null>(null);
 const readOriginal=useCallback((url:string)=>{
  if(originalRead.current?.url===url)return originalRead.current.request;
  // Manual Check can join discovery. The hook/account owns this controller:
  // pausing one observer must not cancel another caller awaiting that read.
  const controller=new AbortController();controllers.current.add(controller);
  const request=requestChapaJson<ChapaCheckoutView>(url,{},controller.signal),flight={url,request};originalRead.current=flight;
  const release=()=>{controllers.current.delete(controller);if(originalRead.current===flight)originalRead.current=null};
  void request.then(release,release);return request;
 },[]);
 const verifyOwned=useCallback(function verify(id:string,trigger?:ChapaVerificationTrigger):Promise<ChapaCheckoutView|null>{
  const previous=statusRead.current;
  if(previous?.id===id){
   if(!trigger||previous.trigger===trigger)return previous.request;
   const version=epoch.current;
   // Manual Verify may own the current POST. Wait for that result; preserve
   // a queued return hint only if the same account still needs verification.
   return previous.request.then(order=>order&&current(version)&&chapaRecoverable(order)&&!chapaConfirmed(order)?verify(id,trigger):order);
  }
  const request=run(`/api/payments/chapa/checkouts/${id}`,{method:'POST',...(trigger?{headers:{'X-Lowwin-Wallet-Return':'1'}}:{})});
  const flight={id,trigger,request};statusRead.current=flight;
  const release=()=>{if(statusRead.current===flight)statusRead.current=null};void request.then(release,release);
  return request;
 },[run,current]);
 useEffect(()=>{
  try{clearChapaAttempts(window.sessionStorage)}catch{}
  const version=++epoch.current;locked.current=false;pendingCreation.current=null;pendingWalletReturn.current=null;statusRead.current=null;originalRead.current=null;invalidated.current=null;uiTiming.current=null;const next=empty();stateRef.current=next;setSnapshot(next);
  // Missing-ID originals use the one bounded key observer below. Issuing a
  // separate restore GET here would overlap discovery and misread a pre-commit
  // 404 as an authoritative missing payment.
  const restoreUrl=next.recoveryId&&chapaUuid.test(next.recoveryId)?`/api/payments/chapa/checkouts/${next.recoveryId.toLowerCase()}`:null;
  if(queryIdentity&&restoreUrl)void loadPrivateJson<ChapaCheckoutView>(queryIdentity,restoreUrl,{freshnessMs:5000}).then(order=>{if(current(version))receive(order)}).catch(cause=>{if(current(version))update({restoring:false,errorCode:cause instanceof ChapaClientError?cause.code:cause instanceof PrivateQueryError?({401:'UNAUTHORIZED',403:'FORBIDDEN',404:'NOT_FOUND'}[cause.status]??'UNAVAILABLE'):'UNAVAILABLE',error:language==='am'?'የክፍያውን ሁኔታ ማምጣት አልተቻለም።':'Payment status could not load. Try again.'})});
  const unsubscribe=subscribePrivateQueries(event=>{if(event.kind==='authorization'||event.kind==='session'&&event.identity!==queryIdentity){epoch.current++;statusRead.current=null;pendingWalletReturn.current=null;controllers.current.forEach(c=>c.abort());if(queryIdentity)stopChapaObservers(queryIdentity)}});
  return()=>{
   const last=stateRef.current;
   if(retainOriginal&&queryIdentity&&last.identity===queryIdentity)clearSettledChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,last.order,last.directAttempt?.key);
   epoch.current++;controllers.current.forEach(c=>c.abort());controllers.current.clear();unsubscribe();
  };
 },[queryIdentity,scope,initialId,retainOriginal,ownerId]);
 const orderId=state.order?.id??chapaRestorePollingId(state),confirmed=!!state.order&&chapaConfirmed(state.order),waiting=state.order?chapaRecoverable(state.order)&&!chapaDirectRequestRejected(state.order):!!orderId;
 const observeDirect=!!state.order&&(chapaApiCharge(state.order)||chapaCurrentV2(state.order))||state.directAttempt?.apiVersion==='v2'&&['inline','direct'].includes(state.directAttempt.kind??'');
 const pollingDeadline=state.order?chapaPollingDeadline(state.order):null;
 useEffect(()=>{
  if(!orderId||!isPrivateQueryIdentity(queryIdentity)||confirmed||!waiting||state.restoring&&!state.order)return;
  const version=epoch.current;
  const returned=pendingWalletReturn.current;
  const initialWalletReturnAt=returned&&returned.key===stateRef.current.directAttempt?.key?returned.at:undefined;
  pendingWalletReturn.current=null;
  // A single observer receives committed SSE snapshots and keeps bounded
  // verification as fallback. Reconnect/resume reads only this owned attempt.
  return retainChapaObserver(queryIdentity!,orderId,{
   initialOrder:state.order,
   initialWalletReturnAt,
   readSnapshot:()=>run(`/api/payments/chapa/checkouts/${orderId}`),verify:trigger=>verifyOwned(orderId,trigger),
   onSnapshot:order=>{if(current(version))receive(order)},isCurrent:()=>current(version),
   onPause:()=>update({paused:true}),
   deadlineAt:pollingDeadline,
   observeDirect,
   onResume:()=>update({paused:false}),
   onError:cause=>update({error:cause instanceof ChapaClientError?cause.message:'Could not reach payment confirmation. We will retry automatically.',errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE'}),
  });
 },[orderId,queryIdentity,confirmed,waiting,pollingDeadline,observeDirect,state.restoring,verifyOwned,update,run,current,receive]);
 const discoverWhileCreating=state.busy&&state.directAttempt?.apiVersion==='v2'&&state.directAttempt.kind==='direct'&&state.directAttempt.flow==='DIRECT';
 const originalUrl=!orderId&&state.active&&(!state.busy||discoverWhileCreating)&&!state.restoring?chapaOriginalKeyUrl(state.directAttempt)??chapaOriginalRecoveryUrl(state.recoveryKey,state.recoveryProtocol):null;
 // Start following the saved order if the creation response is still in
 // flight. Discovery only reads this operation's server-owned key.
 const originalDelay=discoverWhileCreating?CHAPA_DIRECT_DISCOVERY_DELAY_MS:0;
 const creatingDirectKey=discoverWhileCreating?state.directAttempt?.key:undefined;
 useEffect(()=>{
  if(!originalUrl||!isPrivateQueryIdentity(queryIdentity))return;
  const version=epoch.current;
  const read=(signal:AbortSignal)=>creatingDirectKey?requestChapaJson<ChapaCheckoutView>(originalUrl,{},signal):readOriginal(originalUrl);
  return startChapaOriginalPolling(read,order=>{if(current(version)){
   receive(order);
   // A signed owned response can reach us before the original HTTP reply. The
   // saved operation now owns observation/OTP; release only its creation token.
   const creation=pendingCreation.current;
   if(creation&&creation.key===stateRef.current.directAttempt?.key&&stateRef.current.order?.id===order.id&&order.apiVersion==='v2'&&order.flowVersion===5&&order.chargeType==='DIRECT'){
    creation.released=true;locked.current=false;update({busy:false});creation.onOwned();
   }
  }},document,{
   initialDelayMs:originalDelay,
   telegram:creatingDirectKey?window.Telegram?.WebApp:undefined,
   onWalletReturn:creatingDirectKey?at=>{pendingWalletReturn.current={key:creatingDirectKey,at}}:undefined,
   isCurrent:()=>current(version),onPause:()=>update({paused:true}),onResume:()=>update({paused:false}),
   onError:cause=>{if(current(version))update({error:cause instanceof ChapaClientError?cause.message:'Could not reach payment confirmation. We will retry automatically.',errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE'})},
  });
 },[originalUrl,originalDelay,creatingDirectKey,queryIdentity,current,receive,readOriginal,update]);
 const create=useCallback(async(intent:ChapaIntent)=>{
  if(!queryIdentity||locked.current||!isPrivateQueryIdentity(queryIdentity))return;
  const version=epoch.current,next=stateRef.current.attempt??{version:1 as const,intent};locked.current=true;update({attempt:next,busy:true,active:true,error:'',errorCode:null,paused:false,handoff:'opening'});const navigation=prepareChapaNavigation();
  try{const order=await run('/api/payments/chapa/checkouts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(next.intent)});if(current(version)&&order){update({attempt:{...next,orderId:order.id}});const eligible=!chapaConfirmed(order)&&order.providerStatus!=='SUCCESS'&&Date.parse(order.expiresAt)>Date.now()&&['SUBMITTING','PENDING','AUTH_NEEDED'].includes(order.status);update({handoff:eligible&&navigation.open(order.checkoutUrl)?'opened':eligible?'failed':'idle'});invalidatePrivateQueries(queryIdentity,['/api/payments/chapa/checkouts','/api/my-bids','/api/transactions'])}}
  catch(cause){if(current(version))update({errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE',error:language==='am'?'ግንኙነቱ ተቋርጧል። ይህንኑ ጥያቄ እንደገና ይሞክሩ ወይም ግብይቶችን ይመልከቱ።':cause instanceof ChapaClientError?cause.message:'Connection interrupted. Retry this request or view Transactions.'})}
  finally{navigation.cancel();if(current(version)){locked.current=false;update({busy:false,handoff:stateRef.current.handoff==='opening'?'failed':stateRef.current.handoff})}}
 },[queryIdentity,current,update,run,language]);
 const createInline=useCallback(async(intent:ChapaDirectIntent,{preserveTiming=false,bidQuote,reuseMissingKey=false}:{preserveTiming?:boolean;bidQuote?:BidBatchQuote;reuseMissingKey?:boolean}={})=>{
  if(!queryIdentity||locked.current||!isPrivateQueryIdentity(queryIdentity))return;
  const previous=stateRef.current;
  const reuseKey=reuseMissingKey&&!previous.order&&!previous.recoveryId&&previous.recoveryProtocol==='direct'&&intent.kind==='direct'?previous.recoveryKey:null;
  if(reuseMissingKey&&!reuseKey)return;
  const version=epoch.current,next=reuseKey?{...intent,key:reuseKey}:previous.directAttempt??intent;
  if(next.apiVersion!=='v2'||!(next.kind==='inline'&&['INLINE','HOSTED'].includes(next.flow??'')||next.kind==='direct'&&next.flow==='DIRECT')||next.purpose==='BID'&&!('batchId'in next))return;
  if(stateRef.current.order&&(chapaConfirmed(stateRef.current.order)||!chapaRecoverable(stateRef.current.order)))return;
  // Reload recovery contains only an opaque pointer, never a reconstructed
  // charge payload. Observe that original before allowing another operation.
  if(!reuseKey&&stateRef.current.active&&!stateRef.current.directAttempt&&(stateRef.current.recoveryKey||stateRef.current.recoveryId||stateRef.current.order))return;
  if(retainOriginal&&ownerId&&!retainChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope,{version:1,key:next.key,...(next.kind==='direct'?{protocol:'direct'}:{}),...(stateRef.current.order?{orderId:stateRef.current.order.id}:{})})){
   const existing=readChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope);
   if(existing)update({order:null,directAttempt:null,recoveryKey:existing.key,recoveryProtocol:existing.protocol??'inline',recoveryId:existing.orderId??null,restoring:false,active:true});
   return;
  }
  // An original command can commit between the key lookup and this POST.
  // Bind the edited draft only once the server confirms it matches this key.
  if(retainOriginal&&!reuseKey)retainChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,next,stateRef.current.order?.id??stateRef.current.recoveryId??undefined,bidQuote);
  beginTiming(!preserveTiming);locked.current=true;update({directAttempt:reuseKey?null:next,recoveryKey:next.key,recoveryProtocol:next.kind==='direct'?'direct':'inline',busy:true,active:true,error:'',errorCode:null,paused:false});
  let onOwned=()=>{};const observed=new Promise<void>(resolve=>{onOwned=resolve});
  const creation=next.kind==='direct'?{key:next.key,released:false,onOwned}:null;if(creation)pendingCreation.current=creation;
  const navigation=next.flow==='HOSTED'?prepareChapaNavigation():null,controller=new AbortController();controllers.current.add(controller);
  const response=(async()=>{try{
   const {apiVersion:_,kind:__,...body}=next;
   uiTiming.current?.mark('request');
   const endpoint=next.kind==='direct'?'/api/payments/chapa/direct/current':'/api/payments/chapa/inline';
   const result=await requestChapaJson<{order:ChapaCheckoutView}>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},controller.signal);
   if(!current(version))return;
   if(reuseKey){
    if(retainOriginal)retainChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,next,result.order.id,bidQuote);
    update({directAttempt:next});
   }
   receive(result.order);
   // receive() already invalidates confirmed/terminal outcomes exactly once.
   // A newly outstanding attempt only needs its history rows refreshed here.
   if(chapaRecoverable(result.order))invalidatePrivateQueries(queryIdentity,['/api/payments/chapa/checkouts','/api/my-bids','/api/transactions']);
   if(navigation&&!chapaConfirmed(result.order)&&chapaRecoverable(result.order))update({handoff:navigation.open(result.order.checkoutUrl)?'opened':'failed'});
  }catch(cause){if(current(version)&&!creation?.released){
   const rejected=!previous.active&&!reuseKey&&!stateRef.current.order&&chapaDirectCreationRejected(cause);
   if(rejected&&retainOriginal)clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,{intentKey:next.key});
   if(rejected&&retainOriginal&&ownerId)clearChapaRecoveryPointer(chapaRecoveryStorage(),ownerId,scope,{key:next.key});
   update({...(rejected?{active:false,directAttempt:null,recoveryKey:null}:{}),errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE',error:cause instanceof ChapaClientError?cause.message:language==='am'?'የመጀመሪያውን ክፍያ እየፈተሽን ነው። እንደገና አይክፈሉ።':'We are checking the original payment. Do not pay again.'});
  }}finally{navigation?.cancel();controllers.current.delete(controller);if(pendingCreation.current===creation)pendingCreation.current=null;if(current(version)&&!creation?.released){locked.current=false;update({busy:false})}}})();
  // Keep the original response handled without holding the caller's preparing
  // state once its authenticated owned resource can be observed independently.
  if(creation)await Promise.race([response,observed]);else await response;
 },[queryIdentity,current,update,receive,scope,retainOriginal,beginTiming,language,ownerId]);
 // Historical direct charges retain their original operation and v2 endpoint.
 // before HTTP; an interrupted response must retry that same operation/key.
 const createDirect=useCallback(async(intent:ChapaDirectIntent)=>{
  if(intent.apiVersion&&String(intent.apiVersion)!=='v2'){update({active:true,errorCode:'LEGACY_PAYMENT_UNSUPPORTED',error:'This historical payment is read-only. View Transactions for its recorded status.'});return}
  if(intent.apiVersion==='v2'&&['inline','direct'].includes(intent.kind??''))return createInline(intent);
  if(!queryIdentity||locked.current||!isPrivateQueryIdentity(queryIdentity))return;
  const version=epoch.current,next=stateRef.current.directAttempt??intent;
  if(stateRef.current.order&&(stateRef.current.order.unsupportedLegacy||stateRef.current.order.apiVersion==='legacy'||stateRef.current.order.authorizationReference||chapaConfirmed(stateRef.current.order)||!['SUBMITTING','PENDING'].includes(stateRef.current.order.status)))return;
  if(retainOriginal)retainChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,next,stateRef.current.order?.id??stateRef.current.recoveryId??undefined);
  if(!stateRef.current.directAttempt)beginTiming(true);locked.current=true;update({directAttempt:next,busy:true,active:true,error:'',errorCode:null,paused:false});
  try{
   uiTiming.current?.mark('request');
   if(next.purpose==='BID'&&'auctionSlug'in next){
    const controller=new AbortController();controllers.current.add(controller);
    try{
     const result=await requestChapaJson<{kind:'payment';order:ChapaCheckoutView}|{kind:'quote';quote:BidBatchQuote}>('/api/payments/chapa/direct/bid',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)},controller.signal);
     if(!current(version))return;
     if(result.kind==='quote'){
      if(result.quote.auctionSlug!==scope.slice(4))throw new ChapaClientError('Payment not found.',404,'NOT_FOUND');
      if(retainOriginal)clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,{intentKey:next.key});update({active:false,directAttempt:null,error:'',errorCode:null});return result.quote;
     }
     receive(result.order);invalidatePrivateQueries(queryIdentity,['/api/payments/chapa/checkouts','/api/my-bids','/api/transactions']);
    }finally{controllers.current.delete(controller)}
   }else{const order=await run('/api/payments/chapa/direct',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)});if(current(version)&&order)invalidatePrivateQueries(queryIdentity,['/api/payments/chapa/checkouts','/api/my-bids','/api/transactions'])}
  }
  catch(cause){if(current(version)){const rejected=chapaDirectCreationRejected(cause);if(rejected&&retainOriginal)clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,{intentKey:next.key});update({...(rejected?{active:false,directAttempt:null}:{}),errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE',error:cause instanceof ChapaClientError?cause.message:language==='am'?'ይህ ክፍያ ገና አልተረጋገጠም። በግብይቶች ይመልከቱ።':"We haven't confirmed this payment yet. Retry the original request or check Transactions."})}}
  finally{if(current(version)){locked.current=false;update({busy:false})}}
 },[queryIdentity,current,update,run,language,beginTiming,receive,scope,retainOriginal,createInline]);
 const authorize=useCallback(async(otp?:string)=>{
  const order=stateRef.current.order;if(!order||!chapaApiCharge(order)||locked.current||!queryIdentity||!isPrivateQueryIdentity(queryIdentity))return;
  if(order.authType==='OTP'&&(!otp||!/^\d{4,10}$/.test(otp)))return;
  const version=epoch.current;locked.current=true;update({busy:true,error:'',errorCode:null});
  if(order.authType==='OTP')uiTiming.current?.codeSubmitted();
  try{await run(`/api/payments/chapa/checkouts/${order.id}/authorize`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(order.authType==='OTP'?{otp}:{})})}
  catch(cause){if(current(version))update({errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE',error:cause instanceof ChapaClientError?(chapaRequestReasonMessage(cause.code,language==='am')??cause.message):language==='am'?'ፈቃዱን ማረጋገጥ አልተቻለም። የክፍያውን ሁኔታ ይመልከቱ።':'Authorization could not be confirmed. Check the original payment status before trying again.'})}
  finally{if(current(version)){locked.current=false;update({busy:false})}}
 },[queryIdentity,current,update,run,language]);
 const check=useCallback(async()=>{
  const id=stateRef.current.order?.id??stateRef.current.recoveryId??initialId,recoveryUrl=chapaOriginalKeyUrl(stateRef.current.directAttempt)??chapaOriginalRecoveryUrl(stateRef.current.recoveryKey,stateRef.current.recoveryProtocol);if((!id&&!recoveryUrl)||locked.current||!queryIdentity||!isPrivateQueryIdentity(queryIdentity))return;
  const version=epoch.current;locked.current=true;update({busy:true,error:'',errorCode:null});try{if(id)return await verifyOwned(id);const order=await readOriginal(recoveryUrl!);if(!current(version))return null;receive(order);return order}catch(cause){if(current(version))update({errorCode:cause instanceof ChapaClientError?cause.code:'UNAVAILABLE',error:language==='am'?'ማረጋገጥ አልተቻለም። የመጨረሻው ሁኔታ ተጠብቋል።':'Verification is unavailable. The last known payment status is preserved.'});return null}finally{if(current(version)){locked.current=false;update({busy:false,restoring:false})}}
 },[queryIdentity,initialId,current,update,verifyOwned,readOriginal,receive,language]);
 // A failed read is not permission to drop an unresolved immutable command.
 const canStartAgain=!state.busy&&!state.restoring&&state.active&&!!state.order&&(bidPaymentCanRetry(state.order)||state.order.purpose==='TOP_UP'&&state.order.status==='CREDITED'&&chapaConfirmed(state.order));
 const startAgain=()=>{
  const latest=stateRef.current,order=latest.order;
  if(latest.identity!==queryIdentity||!isPrivateQueryIdentity(queryIdentity)||locked.current||latest.busy||latest.restoring||!latest.active||!order||!bidPaymentCanRetry(order)&&!(order.purpose==='TOP_UP'&&order.status==='CREDITED'&&chapaConfirmed(order)))return false;
  if(retainOriginal&&queryIdentity)clearSettledChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,order,latest.directAttempt?.key);
  epoch.current++;controllers.current.forEach(c=>c.abort());controllers.current.clear();statusRead.current=null;originalRead.current=null;pendingWalletReturn.current=null;invalidated.current=null;uiTiming.current=null;
  const next=empty(false);stateRef.current=next;setSnapshot(next);return true;
 };
 const readArchivedCheckout=useCallback(async(id:string)=>{
  if(!queryIdentity)throw new ChapaClientError('Sign in through Telegram.',401,'UNAUTHORIZED');
  const order=await loadPrivateJson<ChapaCheckoutView>(queryIdentity,`/api/payments/chapa/checkouts/${id}`,{freshnessMs:60000});
  if(order.id!==id||(scope==='topup'?order.purpose!=='TOP_UP':order.purpose!=='BID'||order.auctionSlug!==scope.slice(4)))throw new ChapaClientError('Payment not found.',404,'NOT_FOUND');
  return order;
 },[queryIdentity,scope]);
 const warmRecovery=useCallback(()=>{
  if(!ownerId||!queryIdentity||!isPrivateQueryIdentity(queryIdentity))return;
  // Only known IDs in this checkout are eligible. Pay still applies the
  // same guard, using the shared read or joining it if still in flight.
  try{
   const ids=checkoutHistoryIds(chapaRecoveryStorage(),ownerId,scope);
   for(const id of ids.slice(-4))void readArchivedCheckout(id).catch(()=>{});
  }catch{/* The explicit Pay path reports invalid recovery data. */}
 },[ownerId,queryIdentity,scope,readArchivedCheckout]);
 // A single auction can have several independent selections awaiting their
 // provider. Reopen overlapping payments, while keeping unrelated orders in
 // Transactions. A new session with no pointers does no extra network work.
 const recoverSelection=async(selection:CheckoutSelection,external=true):Promise<'new'|'original'|'reuse-key'|'interrupted'>=>{
  if(!ownerId||!queryIdentity||!isPrivateQueryIdentity(queryIdentity))return 'interrupted';
  const version=epoch.current,storage=chapaRecoveryStorage(),ids=checkoutHistoryIds(storage,ownerId,scope);
  let latest=stateRef.current,missingDirectKey=false;
  if(latest.active&&!latest.order){
   const url=latest.recoveryId?`/api/payments/chapa/checkouts/${latest.recoveryId}`:chapaOriginalRecoveryUrl(latest.recoveryKey,latest.recoveryProtocol);
   if(!url)return 'original';
   try{const owned=await readOriginal(url);if(!current(version))return 'interrupted';receive(owned);latest=stateRef.current}
   catch(cause){
    if(!current(version))return 'interrupted';
    // An explicit Pay can safely compete with a lost Direct POST only under
    // its original unique operation key. A media/network error proves nothing.
    missingDirectKey=external&&!latest.busy&&!latest.recoveryId&&!!latest.recoveryKey&&latest.recoveryProtocol==='direct'&&cause instanceof ChapaClientError&&cause.status===404;
    if(!missingDirectKey)return 'original';
   }
  }
  const primary=latest.order;
  const settled=(order:ChapaCheckoutView)=>chapaConfirmed(order)||bidPaymentCanRetry(order);
  if(primary&&!settled(primary)&&overlapsChapaCheckout(primary,selection))return 'original';
  const others=await Promise.all(ids.filter(id=>id!==primary?.id).map(readArchivedCheckout));
  if(!current(version))return 'interrupted';
  for(const order of others){
   if(settled(order))recordCheckoutHistoryId(storage,ownerId,scope,order.id,false);
  }
  const matching=others.find(order=>!settled(order)&&overlapsChapaCheckout(order,selection));
  if(primary){
   if(!settled(primary))recordCheckoutHistoryId(storage,ownerId,scope,primary.id,true);
   else if(ids.includes(primary.id))recordCheckoutHistoryId(storage,ownerId,scope,primary.id,false);
   if(latest.recoveryKey)clearChapaRecoveryPointer(storage,ownerId,scope,{key:latest.recoveryKey});
   clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,latest.directAttempt?{intentKey:latest.directAttempt.key}:{orderId:primary.id});
  }
  if(missingDirectKey&&!matching)return 'reuse-key';
  if(missingDirectKey&&matching&&latest.directAttempt){
   // Only the primary key is persisted. Observe the matching archived order
   // without attaching its snapshot to the unrelated original key.
   clearChapaOriginalAttempt(getMiniQueryClient(),queryIdentity,scope,{intentKey:latest.directAttempt.key});
  }
  if(primary||matching){
   ++epoch.current;controllers.current.forEach(c=>c.abort());locked.current=false;pendingCreation.current?.onOwned();pendingCreation.current=null;statusRead.current=null;originalRead.current=null;invalidated.current=null;pendingWalletReturn.current=null;
   const next=empty(false);stateRef.current=next;setSnapshot(next);
   if(matching){update({active:true,recoveryId:matching.id});receive(matching);return 'original'}
  }
  return 'new';
 };
 return {...state,opening:state.handoff==='opening',started:state.active,create,createInline,createDirect,authorize,check,canStartAgain,startAgain,recoverSelection,warmRecovery,beginTiming,markPresented};
}
/** One-shot health hints never change the accepted provider authorization. */
export function useChapaPaymentClock(order:ChapaCheckoutView|null,foregroundDeadline?:number){
 const [now,setNow]=useState(()=>Date.now()),deadline=order?chapaPollingDeadline(order):null;
 const waitingSince=order&&!chapaApiCharge(order)&&!chapaCurrentInline(order)?Date.parse(order.createdAt)+CHAPA_LONG_WAIT_MS:NaN;
 useEffect(()=>{
  const refresh=()=>setNow(Date.now());refresh();
  const timers=[deadline,waitingSince,foregroundDeadline].filter((value):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>Date.now()).map(value=>setTimeout(refresh,Math.max(0,value-Date.now()+1)));
  document.addEventListener('visibilitychange',refresh);window.addEventListener('focus',refresh);
  return()=>{timers.forEach(clearTimeout);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh)};
 },[order?.id,deadline,waitingSince,foregroundDeadline]);
 return now;
}
export function ChapaPaymentStatus({payment,onNavigate,onStartAgain,readOnly=false}:{payment:ReturnType<typeof useChapaPayment>;onNavigate?:()=>void;onStartAgain?:()=>void;readOnly?:boolean}){
 const {language}=useMiniLocale(),am=language==='am',text=(en:string,translated:string)=>am?translated:en,order=payment.order;
 const phone=maskedBidPaymentPhone(order?.payerPhoneMasked);
 const now=useChapaPaymentClock(order);
 const phase=chapaPaymentPhase({...payment,now}),finished=phase==='confirmed'||phase==='preserved',checkingPaused=!!order&&chapaPollingPaused(order,now);
 const providerReason=order?chapaPaymentReasonMessage(order,am):null;
 const initializationCopy={
  request:['Checkout could not start. Check the phone number, payment method and amount before trying again.','ክፍያው ሊጀመር አልቻለም። እንደገና ከመሞከርዎ በፊት የስልክ ቁጥሩን፣ የክፍያ መንገዱንና መጠኑን ያረጋግጡ።'],
  reference:['The original payment needs confirmation. Keep its reference and do not pay again if you were debited.','የመጀመሪያው ክፍያ ማረጋገጫ ይፈልጋል። ማጣቀሻውን ያስቀምጡ፤ ገንዘብ ከተቀነሰብዎ ድጋሚ አይክፈሉ።'],
  state:['The original payment needs confirmation. Keep its reference and do not pay again if you were debited.','የመጀመሪያው ክፍያ ማረጋገጫ ይፈልጋል። ማጣቀሻውን ያስቀምጡ፤ ገንዘብ ከተቀነሰብዎ ድጋሚ አይክፈሉ።'],
  configuration:['Checkout is currently unavailable. Keep this payment reference while we resolve it.','ክፍያ ለጊዜው አይገኝም። ችግሩ እስኪፈታ ድረስ የክፍያውን ማጣቀሻ ያስቀምጡ።'],
  temporary:['Checkout is temporarily unavailable. Retry the original request to continue the same payment.','ክፍያ ለጊዜው አይገኝም። ያንኑ ክፍያ ለመቀጠል የመጀመሪያውን ጥያቄ እንደገና ይሞክሩ።'],
 } as const;
 const initializationRejected=phase==='review'&&!!order&&(order.reason==='INITIALIZATION_REJECTED'||chapaDirectRequestRejected(order))&&order.providerStatus!=='SUCCESS';
 const initializationMessage=order&&!order.completionSignalPending&&!finished&&!order.checkoutUrl&&order.providerStatus!=='SUCCESS'&&(phase!=='review'||initializationRejected)&&order.verificationState!=='MISMATCH'&&['SUBMITTING','PENDING','NEEDS_REVIEW'].includes(order.status)&&order.initializationIssue?initializationCopy[order.initializationIssue]?.[am?1:0]:null;
 const longWait=!providerReason&&!initializationMessage&&chapaLongWait(order,now)&&['authorization','confirming','applying','pending','unavailable'].includes(phase);
 const spinning=!longWait&&['opening','restoring','confirming','applying'].includes(phase);
 const attention=['review','failed','unavailable','interrupted','preserved','access'].includes(phase);
 const headings:Record<typeof phase,[string,string]>={
  access:['Reopen your Lowwin account','የLowwin መለያዎን እንደገና ይክፈቱ'],
  opening:['Opening checkout…','ክፍያ በመክፈት ላይ…'],restoring:['Opening your payment…','ክፍያዎን በመክፈት ላይ…'],
  confirmed:[order?.purpose==='BID'?'Bid accepted':'Wallet credited',order?.purpose==='BID'?'ጨረታው ተቀብሏል':'ዋሌት ገብቷል'],
  preserved:['Payment saved to your wallet','ክፍያው በዋሌትዎ ገብቷል'],
  review:[initializationRejected?'Checkout could not start':'Payment needs review',initializationRejected?'ክፍያው ሊጀመር አልቻለም':'ክፍያው ማረጋገጥ ያስፈልገዋል'],
  failed:[order?chapaStatusLabel(order):'Payment not completed',order?chapaStatusLabel(order,true):'ክፍያው አልተጠናቀቀም'],
  unavailable:['Confirmation delayed','ማረጋገጫው ዘግይቷል'],interrupted:['Checkout interrupted','ክፍያው ተቋርጧል'],
  pending:['Still waiting for confirmation','ማረጋገጫን በመጠባበቅ ላይ'],
  applying:['Applying your payment…','ክፍያዎ በመተግበር ላይ…'],
  authorization:['Complete your payment','ክፍያውን ያጠናቅቁ'],
  confirming:['Confirming your payment…','ክፍያዎን በማረጋገጥ ላይ…'],
 };
 const messages:Record<typeof phase,[string,string]>={
  access:['Open Lowwin from your Telegram bot using the account that started this checkout.','ክፍያውን በጀመሩበት መለያ ከTelegram ቦትዎ Lowwinን ይክፈቱ።'],
  opening:['Enter your details on the secure checkout page.','የክፍያ መረጃዎን በክፍያ ገጹ ያስገባሉ።'],
  restoring:['Restoring the original checkout.','የመጀመሪያውን ክፍያ በመክፈት ላይ።'],
  confirmed:[order?.purpose==='BID'?'Your bid is in My Bids.':'Your updated balance is ready to use.',order?.purpose==='BID'?'ጨረታዎን በእኔ ጨረታዎች ማየት ይችላሉ።':'የዘመነውን ቀሪ ሂሳብዎን መጠቀም ይችላሉ።'],
  preserved:['This bid could not be accepted. Your payment is available in your wallet.','ጨረታው አልተቀበለም። ክፍያዎ በዋሌትዎ ውስጥ ይገኛል።'],
  review:['We could not safely apply this payment yet. Keep its reference in Transactions. Please do not pay it again.','ይህን ክፍያ ማረጋገጥ አልተቻለም። ማጣቀሻው በግብይቶች ተቀምጧል። እባክዎ ድጋሚ አይክፈሉ።'],
  failed:[order?.status==='EXPIRED'?'This checkout was not completed. You can start a new one.':'The payment provider reports that this payment was not completed. You can start a new checkout.',order?.status==='EXPIRED'?'ይህ ክፍያ አልተጠናቀቀም። አዲስ መጀመር ይችላሉ።':'የክፍያ አቅራቢው ክፍያው እንዳልተጠናቀቀ አሳውቋል። አዲስ ክፍያ መጀመር ይችላሉ።'],
  unavailable:['We’ll retry automatically while this window is open. Your last payment status is saved. Please do not pay again.','ይህ መስኮት ክፍት ሆኖ በራሱ እንደገና ይሞክራል። የመጨረሻው ሁኔታ ተቀምጧል። ድጋሚ አይክፈሉ።'],
  interrupted:['Retry the same request to recover your checkout.','ክፍያዎን ለመቀጠል ያንኑ ጥያቄ እንደገና ይሞክሩ።'],
  pending:['This payment is still awaiting confirmation. Its status is saved in Transactions and refreshes when you return to Lowwin. If you already paid, please do not pay again.','ክፍያው በግብይቶች ተቀምጧል። ወደ Lowwin ሲመለሱ ማረጋገጡ ይቀጥላል። ከከፈሉ እባክዎ ድጋሚ አይክፈሉ።'],
  applying:['Your payment is confirmed. We’re updating your Lowwin account automatically.','ክፍያው ተረጋግጧል። የLowwin መለያዎ በራሱ በመዘመን ላይ ነው።'],
  authorization:['Finish the authorization on the checkout page. Your result will appear here automatically.','ፈቃዱን በክፍያ ገጹ ያጠናቅቁ። ውጤቱ እዚህ በራሱ ይታያል።'],
  confirming:['Waiting for payment confirmation. Your result updates automatically. If you already paid, please do not pay again.','የክፍያ ማረጋገጫ በመጠባበቅ ላይ። ውጤቱ እዚህ በራሱ ይታያል። ይህን መስኮት መዝጋት ይችላሉ።'],
 };
 const url=order&&!order.completionSignalPending&&!finished&&['PENDING','AUTH_NEEDED'].includes(order.status)&&!['review','unavailable','applying','access'].includes(phase)&&(payment.handoff==='failed'||!payment.attempt)&&Date.parse(order.expiresAt)>now?chapaCheckoutUrl(order.checkoutUrl):null;
 const retryOriginal=!payment.busy&&chapaCanResumeCheckout(payment.attempt,order);
 return <section className={`${styles.paymentStatus} ${styles.smoothPaymentStatus}${longWait?' '+styles.longPaymentWait:''}`} data-payment-state={phase} data-payment-long-wait={longWait||undefined}>
  <div className={styles.paymentStatusIcon} data-tone={attention?'attention':finished?'success':'pending'}>{longWait?<Clock3 size={32} aria-hidden="true"/>:spinning?<LoaderCircle className={styles.paymentSpinner} size={26} aria-hidden="true"/>:attention?<TriangleAlert size={25} aria-hidden="true"/>:finished?<Check size={26} aria-hidden="true"/>:<Clock3 size={26} aria-hidden="true"/>}</div>
  <div role="status" aria-live="polite" aria-atomic="true"><h3>{longWait?text('This is taking a bit longer','ይህ ትንሽ እየዘገየ ነው'):headings[phase][am?1:0]}</h3></div>
  {order&&!longWait&&<p className={styles.paymentTotal}>{order.purpose==='BID'?formatBidFee(order.amount):formatEtb(order.amount)}{order.mode==='test'&&<span>{text('Test payment','የሙከራ ክፍያ')}</span>}</p>}
  <p className={styles.statusMessage}>{longWait?text(`Your payment has not been confirmed yet. You don’t need to wait here—check ${order?.purpose==='BID'?'My Bids':'Transactions'} in a moment. We’ll notify you when it’s confirmed. If you already paid, please don’t pay again.`,`ክፍያዎ ገና አልተረጋገጠም። እዚህ መጠበቅ አያስፈልግም፤ በጥቂት ጊዜ የጨረታዎን ወይም የግብይትዎን ሁኔታ ይመልከቱ። ሲረጋገጥ እናሳውቅዎታለን። ከከፈሉ ድጋሚ አይክፈሉ።`):providerReason??initializationMessage??messages[phase][am?1:0]}</p>
  {order&&<dl className={styles.paymentSummary}>{order.auctionTitle?<div><dt>{text('Auction','ጨረታ')}</dt><dd>{am?order.auctionTitleAm||order.auctionTitle:order.auctionTitle}</dd></div>:<div><dt>{text('For','ለ')}</dt><dd>{text(order.purpose==='TOP_UP'?'Wallet top-up':'Bid submission',order.purpose==='TOP_UP'?'የዋሌት ገቢ':'ጨረታ ማቅረቢያ')}</dd></div>}{order.bidNumber&&<div><dt>{text('Your bid amount','የጨረታ መጠንዎ')}</dt><dd>{order.bidNumber}</dd></div>}<div><dt>{text(order.purpose==='BID'?(finished?'Fee paid':'Submission fee'):'Top-up amount',order.purpose==='BID'?'የማስገቢያ ክፍያ':'የዋሌት ገቢ መጠን')}</dt><dd>{order.purpose==='BID'?formatBidFee(order.amount):formatEtb(order.amount)}</dd></div><div><dt>{text(finished?'Paid with':'Payment method',finished?'የተከፈለበት':'የክፍያ መንገድ')}</dt><dd>{order.paymentMethod||text('Online payment','የመስመር ላይ ክፍያ')}</dd></div></dl>}
  {!finished&&payment.error&&<p className={styles.statusError} role="alert">{text('Payment confirmation is temporarily unavailable. Your last payment status is saved.','የክፍያ ማረጋገጫ ለጊዜው አይገኝም። የመጨረሻው የክፍያ ሁኔታ ተቀምጧል።')}</p>}
  <div className={styles.statusActions}>
   {longWait&&<><Link className={styles.payButton} href={order?.purpose==='BID'?'/my-bids':'/payments'} onClick={onNavigate}>{text(order?.purpose==='BID'?'Go to My Bids':'View Transactions',order?.purpose==='BID'?'የእኔ ጨረታዎች':'ግብይቶችን ይመልከቱ')}</Link>{onNavigate&&<button type="button" className={styles.checkPayment} onClick={onNavigate}>{text('Close','ዝጋ')}</button>}</>}
   {finished&&(onNavigate?<button type="button" className={styles.payButton} onClick={onNavigate}>{text('Done','ተጠናቋል')}</button>:<Link className={styles.payButton} href={order?.status==='BID_ACCEPTED'?'/my-bids':'/profile#wallet'}>{text(order?.status==='BID_ACCEPTED'?'View My Bids':'Back to wallet',order?.status==='BID_ACCEPTED'?'የእኔ ጨረታዎች':'ወደ ዋሌት')}</Link>)}
   {url&&<a className={longWait?styles.checkPayment:styles.payButton} href={url} target="_blank" rel="noopener noreferrer" onClick={event=>{event.preventDefault();const nav=prepareChapaNavigation();try{nav.open(url)}finally{nav.cancel()}}}>{text('Continue checkout','ክፍያውን ይቀጥሉ')}<ArrowUpRight size={16} aria-hidden="true"/></a>}
   {retryOriginal&&<button type="button" className={styles.checkPayment} onClick={()=>void payment.create(payment.attempt!.intent)}>{text('Retry original request','የመጀመሪያውን ጥያቄ ይድገሙ')}</button>}
   {!order&&!payment.attempt&&!payment.restoring&&!payment.busy&&<button type="button" className={styles.checkPayment} onClick={()=>void payment.check()}>{text('Try opening again','እንደገና ክፈት')}</button>}
   {!readOnly&&payment.canStartAgain&&(finished||!order?.completionSignalPending)&&(!longWait||checkingPaused)&&<button type="button" className={styles.checkPayment} onClick={onStartAgain??payment.startAgain}>{text(finished?'Top up again':'Start new checkout',finished?'እንደገና ገንዘብ ያስገቡ':'አዲስ ክፍያ ይጀምሩ')}</button>}
  </div>
  {!finished&&order&&phase!=='failed'&&(!longWait||checkingPaused)&&<small className={styles.savedPaymentNote}>{text('Starting another checkout does not cancel this payment.','ሌላ ክፍያ መጀመር ይህን ክፍያ አይሰርዝም።')}</small>}
  {order&&<details className={styles.paymentDetails}><summary>{text('Payment details','የክፍያ ዝርዝሮች')}</summary><small className={styles.paymentReference}>{order.merchantReference??order.id}</small><p>{text('Payment status','የክፍያ ሁኔታ')}: {chapaStatusLabel(order,am)}</p>{order.paymentMethod&&<p>{text('Method','መንገድ')}: {order.paymentMethod}</p>}{phone&&<p>{text('Payment phone','የክፍያ ስልክ')}: {phone}</p>}{!!order.batchNumbers?.length&&<p>{text('Bid amounts','የጨረታ መጠኖች')}: {order.batchNumbers.join(' · ')}</p>}{order.purpose==='BID'&&<p>{text('Fulfillment','የጨረታ ሁኔታ')}: {order.status==='BID_ACCEPTED'&&order.receipt?text('All selected bids accepted','ሁሉም የተመረጡ ጨረታዎች ተቀብለዋል'):order.fundsPreserved?text('Funds in wallet; bids not accepted','ገንዘቡ በዋሌት ገብቷል፤ ጨረታዎች አልተቀበሉም'):text('Bids not accepted yet','ጨረታዎች ገና አልተቀበሉም')}</p>}</details>}
  <div className={styles.links}><Link href="/payments" prefetch={false} onClick={onNavigate}>{text('View Transactions','ግብይቶችን ይመልከቱ')}</Link>{order?.status==='BID_ACCEPTED'&&<Link href="/my-bids" onClick={onNavigate}>{text('My Bids','የእኔ ጨረታዎች')}</Link>}</div>
 </section>;
}
