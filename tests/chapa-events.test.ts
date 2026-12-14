import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PrismaClient} from '@prisma/client';

const f=vi.hoisted(()=>({enabled:true,legacyEnabled:false,verify:vi.fn()}));
vi.mock('../src/modules/payments/chapa-provider',()=>({chapaAvailability:()=>({recoveryEnabled:f.enabled,mode:'test'}),chapaTransport:{create:vi.fn(),lookup:vi.fn(),methods:vi.fn()}}));
vi.mock('../src/modules/payments/chapa-legacy-recovery',()=>({chapaLegacyRecoveryAvailability:()=>({recoveryEnabled:f.legacyEnabled,mode:'test'})}));
vi.mock('../src/modules/payments/chapa',()=>({verifyChapaWebhookCheckout:f.verify,unsupportedLegacyChapaCheckout:(order:{flowVersion?:number})=>order.flowVersion===3&&!f.legacyEnabled}));
import {processChapaEvent,processChapaEvents} from '../src/modules/payments/chapa-events';

const start=new Date('2026-10-29T12:00:00Z');
function fixture(attempts=0){
 const event={id:'durable-event',checkoutId:'owned-checkout',mode:'test',status:'QUEUED',attempts,nextAttemptAt:new Date(0),leaseUntil:null as Date|null,completedAt:null as Date|null,receivedAt:new Date(start.getTime()-120000),event:'payment.success'};
 const checkout={id:'owned-checkout',flowVersion:4,initialization:{webhookSignatureProfile:'raw_body' as string|undefined},creditJournalId:null as string|null,leaseUntil:null as Date|null,providerStatus:'PENDING',verificationState:'UNVERIFIED',status:'PENDING'};
 const claim=vi.fn(async({where,data}:any)=>{
  if(where.status!==event.status||event.attempts>=where.attempts.lt||event.nextAttemptAt>new Date()||event.leaseUntil&&event.leaseUntil>new Date())return [];
  event.attempts+=data.attempts.increment;event.leaseUntil=data.leaseUntil;
  return [{...event}];
 });
 const updateMany=vi.fn(async({where,data}:any)=>{
  if(where.status!==event.status)return {count:0};
  if(where.leaseUntil?.getTime()!==event.leaseUntil?.getTime())return {count:0};
  if(where.nextAttemptAt&&where.nextAttemptAt.getTime()!==event.nextAttemptAt.getTime())return {count:0};
  Object.assign(event,data);return {count:1};
 });
 const findMany=vi.fn(async()=>[{id:event.id}]);
 const client={chapaWebhookEvent:{updateMany,updateManyAndReturn:claim,findMany},chapaCheckout:{findUniqueOrThrow:vi.fn(async()=>({...checkout}))}};
 return {event,checkout,updateMany,findMany,claim,client:client as unknown as PrismaClient};
}

beforeEach(()=>{f.enabled=true;f.legacyEnabled=false;vi.clearAllMocks();vi.useFakeTimers();vi.setSystemTime(start);f.verify.mockResolvedValue(undefined)});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()});

describe('durable Chapa event confirmation',()=>{
 it.each(['payment.pending','payment.auth_needed'])('keeps %s as a generic reconciliation hint without retaining a terminal completion',async event=>{
  const state=fixture();state.event.event=event;
  await processChapaEvent(state.client,state.event.id);expect(f.verify).toHaveBeenCalledWith(state.client,state.checkout,expect.anything(),undefined);
 });
 it.each(['PENDING','AUTH_NEEDED'])('finishes a matching %s event after a fresh private response while leaving the checkout unpaid',async status=>{
  const state=fixture();state.event.event=`payment.${status.toLowerCase()}`;
  f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{status,providerStatus:status,verificationState:'VERIFIED',verificationCompletionStatus:null,verificationSignalVersion:2,verificationHandledSignalVersion:2,lastPrivateCheckAt:new Date(start)})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);
  expect(state.event.status).toBe('PROCESSED');expect(state.checkout.creditJournalId).toBeNull();
 });
 it('does not retain terminal payload metadata for an unpinned historical signature profile',async()=>{
  const state=fixture();state.checkout.initialization.webhookSignatureProfile=undefined;
  await processChapaEvent(state.client,state.event.id);expect(f.verify).toHaveBeenCalledWith(state.client,state.checkout,expect.anything(),undefined);
 });
 it('uses original-version verification for configured historical recovery even when v2 is paused',async()=>{
  f.enabled=false;f.legacyEnabled=true;const state=fixture();state.checkout.flowVersion=3;
  f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'legacy-credit'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(f.verify).toHaveBeenCalledOnce();expect(state.event.status).toBe('PROCESSED');expect(state.checkout.creditJournalId).toBe('legacy-credit');
 });
 it('retains unsupported historical attempts for staff review without provider verification or false settlement',async()=>{
  const state=fixture();state.checkout.flowVersion=3;
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  expect(state.event.status).toBe('NEEDS_VERIFICATION');expect(state.event.completedAt).toBeNull();expect(state.event.leaseUntil).toBeNull();
  expect(state.checkout).toMatchObject({status:'PENDING',verificationState:'UNVERIFIED',creditJournalId:null});expect(f.verify).not.toHaveBeenCalled();
 });
 it.each(['PENDING','FAILED','SUCCESS'])('uses merchant verification rather than a combined failure hint for authoritative %s',async status=>{
  const state=fixture();state.event.event='payment.failed_or_cancelled';
  f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:status,verificationState:'VERIFIED',status:status==='SUCCESS'?'CREDITED':status,...(status==='SUCCESS'?{creditJournalId:'canonical-credit'}:{})})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(status!=='PENDING');
  expect(state.event.status).toBe(status==='PENDING'?'QUEUED':'PROCESSED');
  expect(state.checkout.creditJournalId).toBe(status==='SUCCESS'?'canonical-credit':null);
  expect(f.verify).toHaveBeenCalledOnce();
  if(status!=='PENDING'){expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledOnce()}
 });
 it.each(['PENDING','AUTH_NEEDED'])('keeps verified %s responses queued until a final result instead of trusting the success hint',async status=>{
  const state=fixture();f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:status,verificationState:'VERIFIED',status})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  expect(f.verify).toHaveBeenCalledWith(state.client,expect.objectContaining({id:state.checkout.id}),expect.anything(),'SUCCESS');
  expect(state.checkout.creditJournalId).toBeNull();expect(state.event).toMatchObject({status:'QUEUED',attempts:1,completedAt:null,leaseUntil:null});
  expect(state.event.nextAttemptAt.getTime()).toBeGreaterThan(start.getTime());
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledTimes(1);
 });
 it('retries a due pending result and processes its later committed credit once',async()=>{
  const state=fixture();let calls=0;
  f.verify.mockImplementation(async()=>{calls++;Object.assign(state.checkout,calls===1?{providerStatus:'PENDING',verificationState:'VERIFIED'}:{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'canonical-credit'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  vi.setSystemTime(state.event.nextAttemptAt);
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(f.verify).toHaveBeenCalledTimes(2);
  expect(state.event).toMatchObject({status:'PROCESSED',attempts:2,leaseUntil:null,completedAt:expect.any(Date)});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledTimes(2);
 });
 it('retains a hint that arrived during provider HTTP even when the earlier lookup returns a verified failure',async()=>{
  const state=fixture(),deferred=new Date(start.getTime()+60000);
  f.verify.mockImplementation(async()=>{
   // A new legacy delivery coalesced into the claimed canonical job.
   state.event.nextAttemptAt=deferred;
   Object.assign(state.checkout,{providerStatus:'FAILED',verificationState:'VERIFIED',status:'FAILED'});
  });
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  expect(state.event).toMatchObject({status:'QUEUED',attempts:0,nextAttemptAt:deferred,leaseUntil:null,completedAt:null});
  expect(state.updateMany.mock.calls).toEqual(expect.arrayContaining([[expect.objectContaining({where:expect.objectContaining({nextAttemptAt:new Date(0)}),data:expect.objectContaining({status:'QUEUED'})})]]));
  expect(state.checkout.creditJournalId).toBeNull();
  vi.setSystemTime(deferred);
  f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'later-canonical-credit'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(state.event.status).toBe('PROCESSED');expect(f.verify).toHaveBeenCalledTimes(2);
 });
 it('preserves a deferred hint that arrives just after the atomic lease claim on the final attempt',async()=>{
  const state=fixture(4),deferred=new Date(start.getTime()+60000);
  const claim=state.claim.getMockImplementation()!;
  state.claim.mockImplementationOnce(async args=>{
   const claimed=await claim(args);
   state.event.nextAttemptAt=deferred;
   return claimed;
  });
  f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:'FAILED',verificationState:'VERIFIED',status:'FAILED'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  expect(state.event).toMatchObject({status:'QUEUED',attempts:0,nextAttemptAt:deferred,leaseUntil:null,completedAt:null});
  expect(state.checkout.creditJournalId).toBeNull();
 });
 it('finishes a committed credit despite a concurrent later hint so no duplicate fulfillment is scheduled',async()=>{
  const state=fixture();
  f.verify.mockImplementation(async()=>{
   state.event.nextAttemptAt=new Date(start.getTime()+60000);
   Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'canonical-credit'});
  });
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);
  expect(state.event).toMatchObject({status:'PROCESSED',attempts:1,leaseUntil:null,completedAt:expect.any(Date)});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledTimes(1);
 });
 it('allows only one concurrent worker to verify a claimed canonical event',async()=>{
  const state=fixture();let finish=()=>{};
  f.verify.mockImplementation(()=>new Promise<void>(resolve=>{finish=()=>{Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'canonical-credit'});resolve()}}));
  const first=processChapaEvent(state.client,state.event.id);
  await vi.waitFor(()=>expect(f.verify).toHaveBeenCalledTimes(1));
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
  finish();expect(await first).toBe(true);expect(f.verify).toHaveBeenCalledTimes(1);expect(state.event.status).toBe('PROCESSED');
 });
 it.each(['FAILED','CANCELLED','INCOMPLETE','EXPIRED','BLOCKED'])('completes a server-verified terminal %s without claiming a credit',async status=>{
  const state=fixture();state.event.event=`payment.${status.toLowerCase()}`;f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:status,verificationState:'VERIFIED',status})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);
  expect(state.event.status).toBe('PROCESSED');expect(state.checkout.creditJournalId).toBeNull();
 });
 it.each(['FAILED','CANCELLED','INCOMPLETE','EXPIRED','BLOCKED'])('retains a newer success hint when an available private replica still reports %s',async status=>{
  const state=fixture();f.verify.mockImplementationOnce(async()=>{Object.assign(state.checkout,{providerStatus:status,verificationState:'VERIFIED',status})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(state.event).toMatchObject({status:'QUEUED',attempts:1,completedAt:null,leaseUntil:null});expect(state.checkout.creditJournalId).toBeNull();
  vi.setSystemTime(state.event.nextAttemptAt);f.verify.mockImplementationOnce(async()=>{Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'VERIFIED',status:'CREDITED',creditJournalId:'late-authoritative-credit'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(state.event.status).toBe('PROCESSED');expect(f.verify).toHaveBeenCalledTimes(2);
 });
 it('consumes an old success event after a fresh private terminal lookup acknowledged its latest generation',async()=>{
  const state=fixture();f.verify.mockImplementationOnce(async()=>{Object.assign(state.checkout,{providerStatus:'FAILED',verificationState:'VERIFIED',status:'FAILED',verificationCompletionStatus:null,verificationSignalVersion:2,verificationHandledSignalVersion:2,lastPrivateCheckAt:new Date(start)})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(state.event.status).toBe('PROCESSED');expect(state.checkout.creditJournalId).toBeNull();
 });
 it.each(['completion-pending','unhandled-generation','older-private-read'])('retains a contradictory terminal event while %s prevents a fresh acknowledgement',async condition=>{
  const state=fixture();f.verify.mockImplementationOnce(async()=>{Object.assign(state.checkout,{providerStatus:'FAILED',verificationState:'VERIFIED',status:'FAILED',verificationCompletionStatus:condition==='completion-pending'?'SUCCESS':null,verificationSignalVersion:2,verificationHandledSignalVersion:condition==='unhandled-generation'?1:2,lastPrivateCheckAt:condition==='older-private-read'?new Date(state.event.receivedAt.getTime()-1):new Date(start)})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(state.event.status).toBe('QUEUED');expect(state.event.completedAt).toBeNull();
 });
 it('finishes a late paid bid with preserved wallet funds without pretending the bid was accepted',async()=>{
  const state=fixture();Object.assign(state.checkout,{status:'NEEDS_REVIEW',providerStatus:'SUCCESS',verificationState:'VERIFIED',creditJournalId:'existing-credit'});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(f.verify).not.toHaveBeenCalled();expect(state.checkout.status).toBe('NEEDS_REVIEW');expect(state.event.status).toBe('PROCESSED');
 });
 it('keeps provider failures retryable and stops at the existing bounded attempt limit',async()=>{
  for(const attempts of [0,4]){
   const state=fixture(attempts);f.verify.mockRejectedValueOnce(Error('private provider failure'));
   expect(await processChapaEvent(state.client,state.event.id)).toBe(false);
   expect(state.event).toMatchObject({status:attempts===4?'NEEDS_VERIFICATION':'QUEUED',attempts:attempts+1,completedAt:null,leaseUntil:null});
   expect(state.checkout.creditJournalId).toBeNull();
  }
  const state=fixture(5);const prior=f.verify.mock.calls.length;
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledTimes(prior);
 });
 it('retains a newer success hint when a lookup outage preserves an earlier verified terminal state',async()=>{
  const state=fixture();Object.assign(state.checkout,{status:'INCOMPLETE',providerStatus:'INCOMPLETE',verificationState:'VERIFIED'});f.verify.mockResolvedValueOnce({verificationUnavailable:true});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(state.event).toMatchObject({status:'QUEUED',attempts:1,completedAt:null});expect(state.checkout).toMatchObject({status:'INCOMPLETE',verificationState:'VERIFIED',creditJournalId:null});
  vi.setSystemTime(state.event.nextAttemptAt);f.verify.mockImplementationOnce(async()=>{Object.assign(state.checkout,{status:'CREDITED',providerStatus:'SUCCESS',creditJournalId:'late-credit'});return {verificationUnavailable:false}});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(true);expect(state.event.status).toBe('PROCESSED');expect(f.verify).toHaveBeenCalledTimes(2);
 });
 it('does not complete mismatched evidence solely because the webhook claimed success',async()=>{
  const state=fixture();f.verify.mockImplementation(async()=>{Object.assign(state.checkout,{providerStatus:'SUCCESS',verificationState:'MISMATCH',status:'NEEDS_REVIEW'})});
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(state.event.status).toBe('QUEUED');expect(state.checkout.creditJournalId).toBeNull();
 });
 it('passes a delivery into the fenced coordinator during an active lease and skips a disabled worker',async()=>{
  const state=fixture();state.checkout.leaseUntil=new Date(start.getTime()+20000);
  expect(await processChapaEvent(state.client,state.event.id)).toBe(false);expect(f.verify).toHaveBeenCalledWith(state.client,state.checkout,expect.anything(),'SUCCESS');expect(state.event.status).toBe('QUEUED');
  f.enabled=false;
  expect(await processChapaEvents(state.client)).toEqual({checked:0});expect(state.findMany).not.toHaveBeenCalled();
 });
 it('keeps a slow checkout from blocking others while serializing its own events and limiting concurrency',async()=>{
  const rows=['a','a','b','c','d'].map((checkoutId,index)=>({id:String(index),checkoutId}));
  const started:string[]=[],release:Array<()=>void>=[];
  const claim=vi.fn(async({where}:{where:{id:string}})=>{
   started.push(where.id);
   await new Promise<void>(resolve=>release[Number(where.id)]=resolve);
   return [];
  });
  const client={chapaWebhookEvent:{findMany:async()=>rows,updateManyAndReturn:claim}} as unknown as PrismaClient;
  const batch=processChapaEvents(client);
  await vi.advanceTimersByTimeAsync(0);
  expect(started).toEqual(['0','2','3']);
  release[2]();await vi.advanceTimersByTimeAsync(0);
  expect(started).toEqual(['0','2','3','4']);
  release[0]();await vi.advanceTimersByTimeAsync(0);
  expect(started).toEqual(['0','2','3','4','1']);
  release[1]();release[3]();release[4]();
  expect(await batch).toEqual({checked:5});
 });
 it('continues processing other checkouts after a database error and reports the batch failure',async()=>{
  const rows=['a','a','b','c','d'].map((checkoutId,index)=>({id:String(index),checkoutId}));
  const claim=vi.fn(async({where}:{where:{id:string}})=>{
   if(where.id==='0')throw Error('private details');
   return [];
  });
  const client={chapaWebhookEvent:{findMany:async()=>rows,updateManyAndReturn:claim}} as unknown as PrismaClient;
  await expect(processChapaEvents(client)).rejects.toThrow('Payment event processing unavailable');
  expect(claim.mock.calls.map(([arg])=>arg.where.id)).toEqual(['0','2','3','4']);
 });
 it('keeps batch processing limited to due queued events and at most twenty jobs',async()=>{
  const state=fixture();Object.assign(state.checkout,{creditJournalId:'existing-credit'});
  expect(await processChapaEvents(state.client,1000)).toEqual({checked:1});
  expect(state.findMany).toHaveBeenCalledWith({where:{mode:{in:['test']},status:'QUEUED',attempts:{lt:5},nextAttemptAt:{lte:expect.any(Date)},OR:[{leaseUntil:null},{leaseUntil:{lte:expect.any(Date)}}]},orderBy:[{nextAttemptAt:'asc'},{id:'asc'}],take:20,select:{id:true,checkoutId:true}});
 });
});
