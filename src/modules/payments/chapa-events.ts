import type {PrismaClient} from '@prisma/client';
import {chapaAvailability,chapaTransport,type ChapaTransport} from './chapa-provider';
import {unsupportedLegacyChapaCheckout,verifyChapaWebhookCheckout} from './chapa';
import {chapaLegacyRecoveryAvailability} from './chapa-legacy-recovery';
import {chapaCompletionStatus} from './chapa-verification-policy';

function recoveryModes(){const current=chapaAvailability(),legacy=chapaLegacyRecoveryAvailability();return [...new Set([...(current.recoveryEnabled?[current.mode]:[]),...(legacy.recoveryEnabled?[legacy.mode]:[])])]}
function reconcilesEvent(event:string,providerStatus:string|null){
 if(!providerStatus)return false;
 if(event==='payment.failed_or_cancelled')return providerStatus==='FAILED'||providerStatus==='CANCELLED';
 return event===`payment.${providerStatus.toLowerCase()}`;
}

/** Only durable authenticated delivery hints enter this queue. A configured
 * legacy proof is not payload integrity; only the original-version private lookup can establish funds.
 * No pending-checkout scan or initialization is performed by this worker. */
export async function processChapaEvent(client:PrismaClient,id:string,transport:ChapaTransport=chapaTransport){
 const modes=recoveryModes();if(!modes.length)return false;
 const now=new Date(),lease=new Date(Date.now()+30000);
 const [event]=await client.chapaWebhookEvent.updateManyAndReturn({where:{id,mode:{in:modes},status:'QUEUED',attempts:{lt:5},nextAttemptAt:{lte:now},OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]},data:{leaseUntil:lease,attempts:{increment:1}}});
 if(!event)return false;
 let verified=false,credited=false,unsupportedLegacy=false;
 try{
  if(!event.checkoutId){verified=true;return true}
  const current=await client.chapaCheckout.findUniqueOrThrow({where:{id:event.checkoutId}});
  if(current.creditJournalId){verified=credited=true;return true}
  if(unsupportedLegacyChapaCheckout(current)){unsupportedLegacy=true;return false}
  // An in-flight verifier must still receive this durable signal. Its fenced
  // coordinator retains a deferred check rather than dropping this delivery.
  // New pinned intents require exact-body authentication. Historical reusable
  // secret hints still trigger private verification without retaining trusted
  // terminal metadata from a payload whose integrity was not established.
  const pinned=current.initialization&&typeof current.initialization==='object'&&!Array.isArray(current.initialization)&&(current.initialization as Record<string,unknown>).webhookSignatureProfile==='raw_body';
  const completion=pinned?chapaCompletionStatus(event.event.startsWith('payment.')?event.event.slice(8).toUpperCase():null):null;
  const differentReference=completion==='SUCCESS'&&!!current.authorizationReference&&
   !!event.chapaReference&&event.chapaReference!==current.authorizationReference;
  const verification=differentReference
   ?await verifyChapaWebhookCheckout(client,current,transport,completion,'webhook-merchant')
   :await verifyChapaWebhookCheckout(client,current,transport,completion??undefined);
  const result=await client.chapaCheckout.findUniqueOrThrow({where:{id:current.id}});
  // A verified but still pending payment needs another bounded lookup. An early
  // provider read must not consume the only notification before SUCCESS exists.
  const terminal=result.providerStatus&&['SUCCESS','FAILED','CANCELLED','INCOMPLETE','EXPIRED','BLOCKED'].includes(result.providerStatus);
  credited=!!result.creditJournalId;
  // A lookup outage preserves the last verified outcome. It cannot establish
  // that this newer event was reconciled; retain its durable retry instead.
  const unavailable=verification&&'verificationUnavailable'in verification&&verification.verificationUnavailable===true;
  // A success delivery can outrun a provider replica still returning FAILED.
  // That older terminal response cannot consume the newer completion signal.
  // A committed credit ends every hint. A different private terminal outcome
  // can also resolve it once the latest generation has a fresh acknowledgement.
  const fresh=result.verificationCompletionStatus===null&&result.verificationHandledSignalVersion>=result.verificationSignalVersion&&!!result.lastPrivateCheckAt&&result.lastPrivateCheckAt>=event.receivedAt;
  const matches=reconcilesEvent(event.event,result.providerStatus);
  // A matching private read can finish an intermediate event without finishing
  // the payment. Its checkout already has the next reconciliation scheduled.
  const intermediate=fresh&&matches&&(event.event==='payment.pending'||event.event==='payment.auth_needed');
  verified=credited||!unavailable&&result.verificationState==='VERIFIED'&&!result.leaseUntil&&(!!terminal&&(matches||fresh)||intermediate);
  return verified;
 }catch{return false}
 finally{
  const where={id,status:'QUEUED',leaseUntil:lease};
  if(unsupportedLegacy){
   // An unconfigured original version remains available for staff review.
   // Never replace its verification with the active version's transport.
   await client.chapaWebhookEvent.updateMany({where,data:{leaseUntil:null,status:'NEEDS_VERIFICATION',completedAt:null}});
  }else{
   const completed=await client.chapaWebhookEvent.updateMany({where:{...where,...(!credited?{nextAttemptAt:event.nextAttemptAt}:{})},data:{leaseUntil:null,status:verified?'PROCESSED':event.attempts>=5?'NEEDS_VERIFICATION':'QUEUED',completedAt:verified?new Date():null,nextAttemptAt:new Date(Date.now()+Math.min(300000,5000*2**event.attempts))}});
   if(!credited&&!completed.count){
    // A later hint changed the due time while provider HTTP was in flight.
    // Release only our lease and retain that one deferred authoritative check.
    await client.chapaWebhookEvent.updateMany({where,data:{leaseUntil:null,status:'QUEUED',attempts:0,completedAt:null}});
   }
  }
 }
}
export async function processChapaEvents(client:PrismaClient,limit=20,transport:ChapaTransport=chapaTransport){
 const modes=recoveryModes();if(!modes.length)return {checked:0};
 const rows=await client.chapaWebhookEvent.findMany({where:{mode:{in:modes},status:'QUEUED',attempts:{lt:5},nextAttemptAt:{lte:new Date()},OR:[{leaseUntil:null},{leaseUntil:{lte:new Date()}}]},orderBy:[{nextAttemptAt:'asc'},{id:'asc'}],take:Math.max(1,Math.min(20,limit)),select:{id:true,checkoutId:true}});
 // Keep each checkout's delivery order. An unrelated slow provider lookup
 // should not block the rest of this batch. Each job still claims its lease.
 const groups=new Map<string,string[]>();
 for(const row of rows){
  const key=row.checkoutId??row.id;
  const group=groups.get(key);
  if(group)group.push(row.id);else groups.set(key,[row.id]);
 }
 const queue=groups.values();
 let checked=0,failed=false;
 async function consume(){
  for(const ids of queue){
   for(const id of ids){
    try{await processChapaEvent(client,id,transport);checked++}
    catch{failed=true;break}
   }
  }
 }
 await Promise.all(Array.from({length:Math.min(3,groups.size)},consume));
 if(failed)throw Error('Payment event processing unavailable');
 return {checked};
}
