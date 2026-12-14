import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {createHmac,randomUUID} from 'node:crypto';
type EventRow={id:string;checkoutId:string|null;merchantReference:string|null;mode:string;configurationFingerprint:string;bodyHash:string;status:string;attempts:number;nextAttemptAt:Date;leaseUntil:Date|null;completedAt:Date|null;receivedAt:Date};
const f=vi.hoisted(()=>({after:vi.fn(),user:vi.fn(),auth:vi.fn(),read:vi.fn(),list:vi.fn(),create:vi.fn(),process:vi.fn(),verify:vi.fn(),prepareVerify:vi.fn(),transaction:vi.fn(),event:vi.fn(),eventUpdate:vi.fn(),recent:vi.fn(),lock:vi.fn(),find:vi.fn(),update:vi.fn(),audit:vi.fn(),reauthorize:vi.fn(),submit:vi.fn(),enabled:false,hashes:new Set<string>(),rows:new Map<string,EventRow>()}));
vi.mock('next/server',()=>({after:f.after}));
vi.mock('../src/modules/payments/chapa-events',()=>({processChapaEvent:f.process}));
vi.mock('../src/lib/db',()=>({db:{$transaction:f.transaction}}));
vi.mock('../src/modules/auth/private-api',async original=>({...await original<typeof import('../src/modules/auth/private-api')>(),requireUser:f.user}));
vi.mock('../src/modules/payments/session',()=>({requirePaymentSession:f.auth,requirePaymentSessionWithRead:async(request:Request,load:(userId:string)=>Promise<unknown>)=>{const session=await f.auth(request);return {...session,prepared:await load(session.userId)}}}));
vi.mock('../src/modules/payments/chapa',()=>({createChapaCheckout:f.create,getChapaCheckout:f.read,listChapaCheckouts:f.list,verifyChapaCheckout:f.verify,prepareOwnedChapaVerification:f.prepareVerify,unsupportedLegacyChapaCheckout:(order:{flowVersion?:number;initialization?:{apiVersion?:string}})=>order.flowVersion===3||order.initialization?.apiVersion==='v1',walletBidsEnabled:()=>f.enabled,publicChapaAvailability:()=>({enabled:false,configured:false,mode:'test',walletBidsEnabled:f.enabled,minTopup:'1.00',maxTopup:'43200.00',reason:'Not configured'})}));
vi.mock('../src/modules/auctions/bids',async original=>({...await original<typeof import('../src/modules/auctions/bids')>(),submitBidInTransaction:f.submit}));
import {PrivateApiError} from '../src/modules/auth/private-api';
import {measureChapa} from '../src/modules/payments/chapa-timing';
import {ChapaError,chapaWebhookConfigurationFingerprint} from '../src/modules/payments/chapa-provider';
import {GET as availability} from '../src/app/api/payments/chapa/route';
import {GET as list,POST as create} from '../src/app/api/payments/chapa/checkouts/route';
import {GET as read,POST as verify} from '../src/app/api/payments/chapa/checkouts/[id]/route';
import {GET as callbackGet,POST as callbackPost} from '../src/app/api/payments/chapa/callback/route';
import {POST as webhook} from '../src/app/api/payments/chapa/webhook/route';
import {POST as bid} from '../src/app/api/auctions/[slug]/bids/route';
const origin='https://lowwin.test',id=randomUUID(),secret='local-signature-secret-thirty-two-characters',merchant='LW123456789012345678';
const request=(path:string,body?:unknown,from=origin)=>new Request(origin+path,{method:body===undefined?'GET':'POST',headers:{origin:from,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
const signed=(value:unknown,options:{signature?:string;bytes?:Uint8Array;signingSecret?:string}={})=>{const raw=options.bytes??Buffer.from(JSON.stringify(value));return new Request(origin+'/api/payments/chapa/webhook',{method:'POST',headers:{'content-type':'application/json','x-chapa-signature':options.signature??createHmac('sha256',options.signingSecret??secret).update(raw).digest('hex')},body:raw as BodyInit})};
const hint={webhook_type:'payment',event:'payment.success',status:'success',mode:'test',merchant_reference:merchant,chapa_reference:'CHtestreference',amount:'1000',currency:'ETB'};
const legacyProof=createHmac('sha256',secret).update(secret).digest('hex');
const legacySigned=(value:unknown,headers:Record<string,string>={'x-chapa-signature':legacyProof})=>new Request(origin+'/api/payments/chapa/webhook',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});
beforeEach(()=>{
 vi.clearAllMocks();f.after.mockImplementation((task:()=>Promise<void>)=>{void task()});f.hashes.clear();f.rows.clear();f.enabled=false;
 f.prepareVerify.mockImplementation(async(client:unknown,id:string,userId:string)=>(reauthorize:unknown)=>f.verify(client,id,userId,reauthorize));
 for(const [name,value] of Object.entries({APP_ENV:'local',NODE_ENV:'test',DATABASE_URL:'postgresql://nobody:synthetic@127.0.0.1:5432/chapa_test',BETTER_AUTH_URL:origin,MINI_APP_URL:origin,PAYMENT_GATEWAY:'CHAPA',CHAPA_ENABLED:'true',CHAPA_RECOVERY_ENABLED:'true',CHAPA_SCHEMA_READY:'true',CHAPA_MODE:'test',CHAPA_PRIVATE_KEY:'CHAPA_TEST_'+'a'.repeat(40),CHAPA_WEBHOOK_SECRET:secret,CHAPA_WEBHOOK_SIGNATURE_PROFILE:'raw_body',DEV_IDENTITY_ENABLED:'false',STAGING_DEMO_ENABLED:'false'}))vi.stubEnv(name,value);
 f.process.mockImplementation(async(_client:unknown,eventId:string)=>{const row=f.rows.get(eventId);if(row){row.nextAttemptAt=new Date(Date.now()+10000);row.attempts=1}return true});f.user.mockResolvedValue('owner-user');f.auth.mockResolvedValue({userId:'owner-user',reauthorize:f.reauthorize});f.reauthorize.mockResolvedValue(undefined);f.list.mockResolvedValue({items:[]});f.read.mockResolvedValue({id,status:'PENDING'});f.create.mockResolvedValue({id,status:'PENDING'});f.verify.mockResolvedValue({id,status:'PENDING'});
 f.event.mockImplementation(async({data}:{data:(Pick<EventRow,'id'|'mode'|'configurationFingerprint'|'bodyHash'|'status'>&Partial<EventRow>)[]})=>{const row=data[0],key=JSON.stringify([row.mode,row.configurationFingerprint,row.bodyHash]);if(f.hashes.has(key))return {count:0};f.hashes.add(key);f.rows.set(row.id,{checkoutId:null,merchantReference:null,...row,attempts:0,nextAttemptAt:new Date(),leaseUntil:null,completedAt:null,receivedAt:new Date()});return {count:1}});f.find.mockResolvedValue({id,merchantReference:merchant,mode:'test',chapaReference:'CHtestreference',amountCents:1000n,currency:'ETB'});f.update.mockResolvedValue({count:1});f.audit.mockResolvedValue({});f.submit.mockResolvedValue({bid:{id:'accepted'},wallet:{available:'10',held:'0'}});
 f.recent.mockImplementation(async({where}:any)=>{const row=[...f.rows.values()].find(row=>row.checkoutId===where.checkoutId&&row.merchantReference===where.merchantReference&&row.mode===where.mode&&row.configurationFingerprint===where.configurationFingerprint);return row?{id:row.id}:null});
 f.lock.mockImplementation(async(query:TemplateStringsArray,...values:unknown[])=>{if(query.join('').includes('"ChapaWebhookEvent"')){const row=f.rows.get(String(values[0]));return row?[{...row}]:[]}return [{creditJournalId:null}]});
 f.eventUpdate.mockImplementation(async({where,data}:any)=>{const row=f.rows.get(where.id);if(!row)return {count:0};Object.assign(row,data);return {count:1}});
 f.transaction.mockImplementation(async(run:(tx:unknown)=>Promise<unknown>)=>run({$queryRaw:f.lock,chapaWebhookEvent:{createMany:f.event,findFirst:f.recent,updateMany:f.eventUpdate},chapaCheckout:{findUnique:f.find,updateMany:f.update},adminAudit:{create:f.audit},auction:{findUnique:async()=>({terms:{ruleVersion:'lowest-unique-v4'}})}}));
 vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('Unexpected provider request'));
});
function existingLegacyEvent(patch:Partial<EventRow>={}){
 const row:EventRow={id:'canonical-legacy-event',checkoutId:id,merchantReference:merchant,mode:'test',configurationFingerprint:chapaWebhookConfigurationFingerprint(),bodyHash:'a'.repeat(64),status:'QUEUED',attempts:1,nextAttemptAt:new Date(Date.now()+10000),leaseUntil:null,completedAt:null,receivedAt:new Date(Date.now()-120000),...patch};
 f.rows.set(row.id,row);return row;
}
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks()});
describe('Chapa HTTP authorization and durable webhook boundary',()=>{
 it('uses private receipt verification even if a wallet-return hint is attached',async()=>{
  const receipt=request('/api/payments/chapa/checkouts/'+id,{});
  receipt.headers.set('X-Lowwin-Receipt-Check','1');receipt.headers.set('X-Lowwin-Wallet-Return','1');
  expect((await verify(receipt,{params:Promise.resolve({id})})).status).toBe(200);
  expect(f.prepareVerify).toHaveBeenCalledExactlyOnceWith(expect.anything(),id,'owner-user',undefined,'receipt');
 });
 it.each(['USER','SYSTEM'])('preserves exact-body-authenticated %s cancellation attribution without changing financial state',async cancelled_by=>{
  const event={...hint,event:'payment.cancelled',status:'cancelled',cancelled_by,reason:'PAYMENT_CANCELLED',payment_method:'telebirr',updated_at:'2026-11-17T10:00:00Z',message:'private diagnostic 251911111111'};
  expect((await webhook(signed(event))).status).toBe(200);
  expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:id,providerReasonCode:'PAYMENT_CANCELLED',cancelledBy:cancelled_by,paymentMethod:'telebirr',providerUpdatedAt:new Date('2026-11-17T10:00:00Z')});
  expect(JSON.stringify(f.event.mock.calls)).not.toContain('private diagnostic');expect(JSON.stringify(f.event.mock.calls)).not.toContain('251911111111');
  expect(f.update.mock.calls[0][0].data).toEqual({nextCheckAt:expect.any(Date)});
 });
 it('never preserves cancellation attribution or reasons from a reusable legacy-secret proof',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  expect((await webhook(legacySigned({...hint,event:'payment.cancelled',status:'cancelled',cancelled_by:'USER',reason:'INVALID_PIN'}))).status).toBe(200);
  const stored=f.event.mock.calls[0][0].data[0];expect(stored.providerReasonCode).toBeUndefined();expect(stored.cancelledBy).toBeUndefined();
 });
 it.each([{payment_method:'mpesa'},{meta:{lowwin_attempt:'some-other-attempt'}},{chapa_reference:'CHother'}])('does not queue feedback that conflicts with the frozen payment binding: %j',patch=>{
  return (async()=>{f.find.mockResolvedValue({id,merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,authorizationReference:hint.chapa_reference,paymentMethod:'telebirr',initialization:{},amountCents:1000n,currency:'ETB'});
   expect((await webhook(signed({...hint,event:'payment.failed',status:'failed',reason:'INVALID_PIN',...patch}))).status).toBe(200);
   expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:null,status:'IGNORED'});expect(f.event.mock.calls[0][0].data[0].providerReasonCode).toBeUndefined();expect(f.update).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
  })();
 });
 it('rejects a legacy-profile downgrade for a raw-body-pinned owned intent before every write',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  const order={id,flowVersion:4,initialization:{apiVersion:'v2',webhookSignatureProfile:'raw_body'},merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB',creditJournalId:null};f.find.mockResolvedValue(order);
  const response=await webhook(legacySigned(hint));expect(response.status).toBe(401);expect(await response.json()).toEqual({accepted:false,reason:'SIGNATURE_PROFILE_MISMATCH'});
  expect(f.event).not.toHaveBeenCalled();expect(f.eventUpdate).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();expect(f.lock).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();expect(order.creditJournalId).toBeNull();
 });
 it('upgrades exact raw-body authentication for a pinned intent while the merchant legacy profile remains selected',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');f.find.mockResolvedValue({id,flowVersion:4,initialization:{apiVersion:'v2',webhookSignatureProfile:'raw_body'},merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB',creditJournalId:null});
  expect((await webhook(signed(hint))).status).toBe(200);expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:id,status:'QUEUED'});expect(f.update).toHaveBeenCalledOnce();expect(f.verify).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it.each(['raw_body','legacy_secret'])('acknowledges an authenticated %s hint for retired history without queueing or mutating the payment',async profile=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE',profile);f.find.mockResolvedValue({id,flowVersion:3,initialization:{apiVersion:'v1'},merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB',creditJournalId:null});
  const response=await webhook(profile==='raw_body'?signed(hint):legacySigned(hint));expect(response.status).toBe(200);expect(await response.json()).toEqual({accepted:true});
  expect(f.update).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();expect(f.verify).not.toHaveBeenCalled();expect(f.submit).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
  if(profile==='raw_body')expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:null,status:'IGNORED'});else expect(f.event).not.toHaveBeenCalled();
 });
 it.each([
  {status:'NEEDS_REVIEW',verificationState:'MISMATCH',providerStatus:null,reason:'EVIDENCE_MISMATCH'},
  {status:'CANCELLED',verificationState:'VERIFIED',providerStatus:'CANCELLED',reason:'PROVIDER_CANCELLED'},
  {status:'PENDING',verificationState:'UNVERIFIED',providerStatus:null,reason:null},
 ])('queues a fresh notification without overwriting $status evidence',async evidence=>{
  const tasks:(()=>Promise<void>)[]=[];f.after.mockImplementation(task=>tasks.push(task));
  const order={id,merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB',creditJournalId:null,nextCheckAt:new Date(Date.now()+60000),...evidence};
  f.find.mockResolvedValue(order);f.update.mockImplementation(async({data}:any)=>{Object.assign(order,data);return {count:1}});
  expect((await webhook(signed(hint))).status).toBe(200);
  expect(order).toMatchObject(evidence);expect(order.nextCheckAt.getTime()).toBeLessThanOrEqual(Date.now());
  expect(tasks).toHaveLength(1);expect(f.process).not.toHaveBeenCalled();expect(f.hashes.size).toBe(1);
 });
 it.each(['telebirr','mpesa','cbebirr','awashbirr'])('durably accepts and deduplicates a %s combined failure hint without changing financial state',async payment_method=>{
  const tasks:(()=>Promise<void>)[]=[];f.after.mockImplementation(task=>tasks.push(task));
  const order={id,merchantReference:merchant,mode:'test',chapaReference:hint.chapa_reference,amountCents:10000n,currency:'ETB',status:'PENDING',creditJournalId:null};
  f.find.mockResolvedValue(order);
  const event={...hint,event:'payment.failed_or_cancelled',status:'failed_or_cancelled',payment_method,amount:10250,service_fee:250,reason:'private bank detail',customer:{phone_number:251911111111}};
  for(let index=0;index<2;index++){
   const response=await webhook(signed(event));expect(response.status).toBe(200);expect(await response.json()).toEqual({accepted:true});expect(response.headers.get('cache-control')).toContain('no-store');
  }
  expect(f.hashes.size).toBe(1);expect(tasks).toHaveLength(1);expect(f.process).not.toHaveBeenCalled();
  expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:id,event:'payment.failed_or_cancelled',status:'QUEUED'});
  expect(f.update).toHaveBeenCalledOnce();expect(f.update).toHaveBeenCalledWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});
  expect(order).toMatchObject({status:'PENDING',creditJournalId:null});
  for(const secretValue of ['private bank detail','251911111111',secret])expect(JSON.stringify(f.event.mock.calls)).not.toContain(secretValue);
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(f.submit).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
  await tasks[0]();expect(f.process).toHaveBeenCalledOnce();
 });
 it('rejects invalid combined-event authentication or a contradictory event/status pair before reading a checkout',async()=>{
  const event={...hint,event:'payment.failed_or_cancelled',status:'failed_or_cancelled'};
  expect((await webhook(signed(event,{signature:'a'.repeat(64)}))).status).toBe(401);
  for(const change of [{status:'success'},{status:'failed'},{status:'cancelled'},{event:'payment.success'},{event:'payment.failed'},{event:'payment.cancelled'}])expect((await webhook(signed({...event,...change}))).status).toBe(400);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.find).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('acknowledges durable receipt before scheduling provider verification after the response',async()=>{
  const tasks:(()=>Promise<void>)[]=[];f.after.mockImplementation(task=>tasks.push(task));
  const response=await webhook(signed(hint));
  expect(response.status).toBe(200);expect(await response.json()).toEqual({accepted:true});
  expect(f.event).toHaveBeenCalledOnce();expect(f.process).not.toHaveBeenCalled();expect(tasks).toHaveLength(1);
  await tasks[0]();expect(f.process).toHaveBeenCalledOnce();
  expect((await webhook(signed(hint))).status).toBe(200);expect(tasks).toHaveLength(1);
 });
 it('separates authentication, database and provider timings on private mutation responses',async()=>{
  f.create.mockImplementation(async()=>{await measureChapa('database',async()=>undefined);await measureChapa('initialize',async()=>undefined);return {id,status:'PENDING'}});
  const initialized=await create(request('/api/payments/chapa/checkouts',{key:randomUUID(),purpose:'TOP_UP',amount:'10.00'}));
  for(const phase of ['auth','database','initialize','checkout','total'])expect(initialized.headers.get('Server-Timing')).toMatch(new RegExp(`(?:^|, )${phase};dur=\\d+\\.\\d`));
  expect(initialized.headers.get('cache-control')).toContain('private, no-store');
  f.verify.mockImplementation(async()=>{await measureChapa('database',async()=>undefined);await measureChapa('verify',async()=>undefined);return {id,status:'PENDING'}});
  const checked=await verify(request('/api/payments/chapa/checkouts/'+id,{}),{params:Promise.resolve({id})});
  for(const phase of ['auth','database','verify','checkout','total'])expect(checked.headers.get('Server-Timing')).toMatch(new RegExp(`(?:^|, )${phase};dur=\\d+\\.\\d`));
  expect(checked.headers.get('Server-Timing')).not.toContain('initialize;');
  f.auth.mockRejectedValue(new PrivateApiError(401,'Sign in'));
  const denied=await verify(request('/api/payments/chapa/checkouts/'+id,{}),{params:Promise.resolve({id})});expect(denied.status).toBe(401);expect(denied.headers.get('Server-Timing')).toMatch(/^auth;dur=/);expect(denied.headers.get('Server-Timing')).not.toContain('verify;');expect(f.prepareVerify).toHaveBeenCalledExactlyOnceWith(expect.anything(),id,'owner-user',undefined,'poll');
 });
 it('keeps config/list/owned reads private and forwards authenticated ownership',async()=>{for(const response of [await availability(request('/api/payments/chapa')),await list(request('/api/payments/chapa/checkouts')),await read(request('/api/payments/chapa/checkouts/'+id),{params:Promise.resolve({id})})]){expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toContain('private, no-store');expect(response.headers.get('vary')).toBe('Cookie')}expect(f.read).toHaveBeenCalledWith(expect.anything(),'owner-user',id)});
 it('filters owned payment history by purpose while keeping default history and private responses',async()=>{
  for(const purpose of [undefined,'TOP_UP','BID']){
   const response=await list(request('/api/payments/chapa/checkouts'+(purpose?'?purpose='+purpose:'')));
   expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toContain('private, no-store');expect(response.headers.get('vary')).toBe('Cookie');
   expect(f.list).toHaveBeenLastCalledWith(expect.anything(),'owner-user',purpose,1,false);
  }
 });
 it('rejects invalid, repeated or identity-supplied history filters instead of broadening the query',async()=>{
  for(const query of ['purpose=OTHER','purpose=top_up','purpose=','purpose=TOP_UP&purpose=BID','purpose=TOP_UP&userId=other-user','userId=other-user']){
   const response=await list(request('/api/payments/chapa/checkouts?'+query));
   expect(response.status).toBe(422);expect(response.headers.get('cache-control')).toContain('private, no-store');expect(response.headers.get('vary')).toBe('Cookie');
  }
  expect(f.list).not.toHaveBeenCalled();
 });
 it('forwards only owned unaccepted bid subfilters and rejects ambiguous statuses',async()=>{
  for(const status of ['pending','failed','cancelled','review']){
   const response=await list(request('/api/payments/chapa/checkouts?purpose=BID&view=unaccepted&page=2&status='+status));
   expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toContain('private, no-store');expect(f.list).toHaveBeenLastCalledWith(expect.anything(),'owner-user','BID',2,true,status);
  }
  f.list.mockClear();
  for(const query of ['status=failed','purpose=TOP_UP&status=failed','purpose=BID&status=pending','purpose=BID&view=unaccepted&status=unknown','purpose=BID&view=unaccepted&status=failed&status=pending','purpose=BID&view=unaccepted&status=failed&userId=other'])expect((await list(request('/api/payments/chapa/checkouts?'+query))).status).toBe(422);
  expect(f.list).not.toHaveBeenCalled();
 });
 it('requires same-origin session authority for creation/verification and never trusts supplied user identity',async()=>{const body={key:randomUUID(),purpose:'TOP_UP',amount:'10.00'},r=await create(request('/api/payments/chapa/checkouts',body));expect(r.status).toBe(202);expect(f.create).toHaveBeenCalledWith(expect.anything(),'owner-user',body,f.reauthorize);expect((await verify(request('/api/payments/chapa/checkouts/'+id,{}),{params:Promise.resolve({id})})).status).toBe(200);expect(f.verify).toHaveBeenCalledWith(expect.anything(),id,'owner-user',f.reauthorize);expect((await create(request('/api/payments/chapa/checkouts',body,'https://other.test'))).status).toBe(403)});
 it('fails closed on missing sessions and owned resource mismatch',async()=>{f.user.mockRejectedValue(new PrivateApiError(401,'Sign in'));expect((await list(request('/api/payments/chapa/checkouts'))).status).toBe(401);f.auth.mockRejectedValue(new PrivateApiError(401,'Sign in'));expect((await create(request('/api/payments/chapa/checkouts',{}))).status).toBe(401);f.user.mockResolvedValue('other-user');f.read.mockRejectedValue(new ChapaError(404,'NOT_FOUND','Payment not found.'));expect((await read(request('/api/payments/chapa/checkouts/'+id),{params:Promise.resolve({id})})).status).toBe(404)});
 it('does not let unsigned callbacks/returns mutate or verify money',async()=>{expect((await callbackPost()).status).toBe(202);const redirect=await callbackGet(request('/api/payments/chapa/callback?checkout='+id+'&return=https://other.test'));expect(redirect.status).toBe(303);expect(redirect.headers.get('location')).toBe(origin+'/payments/chapa/return?checkout='+id);expect(f.transaction).not.toHaveBeenCalled();expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled()});
 it('rejects missing, malformed or invalid signatures before any event or checkout access',async()=>{
  for(const signature of ['', 'a'.repeat(64),'abc','sha256='+'a'.repeat(64),'x'.repeat(64)])expect((await webhook(signed(hint,{signature}))).status).toBe(401);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('never accepts Authorization-only or legacy secret proofs in place of the raw-body signature',async()=>{
  const legacy=createHmac('sha256',secret).update(secret).digest('hex');
  const alternatives:Record<string,string>[]=[{authorization:'Basic '+Buffer.from('old-operator:old-password').toString('base64')},{authorization:'Bearer synthetic-token'},{'chapa-signature':legacy},{'x-chapa-signature':legacy}];
  for(const headers of alternatives){
   const response=await webhook(new Request(origin+'/api/payments/chapa/webhook',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(hint)}));
   expect(response.status).toBe(401);expect(await response.json()).toEqual({accepted:false});
  }
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('rejects body tampering and a different signature secret before database access',async()=>{
  const raw=Buffer.from(JSON.stringify(hint)),signature=createHmac('sha256',secret).update(raw).digest('hex');
  for(const bytes of [Buffer.from(JSON.stringify({...hint,amount:'2000'})),Buffer.from(' '+raw.toString('utf8')),Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),raw])])expect((await webhook(signed(hint,{bytes,signature}))).status).toBe(401);
  expect((await webhook(signed(hint,{signingSecret:'another-independent-signature-secret-thirty-two-characters'}))).status).toBe(401);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('requires an independent signature secret even while creation is paused and recovery is enabled',async()=>{
  vi.stubEnv('CHAPA_ENABLED','false');vi.stubEnv('CHAPA_WEBHOOK_SECRET','');
  expect((await webhook(signed(hint))).status).toBe(503);expect(f.transaction).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('uses explicitly selected legacy proofs only to queue an existing unpaid attempt for v2 verification',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  const event={...hint,amount:1029,service_fee:29,customer:{phone_number:251911111111}};
  const response=await webhook(legacySigned(event));
  expect(response.status).toBe(200);expect(await response.json()).toEqual({accepted:true});expect(response.headers.get('cache-control')).toContain('no-store');
  expect(f.lock).toHaveBeenCalledTimes(1);expect(f.lock.mock.calls[0][0].join('')).toContain('FOR UPDATE');expect(f.lock.mock.calls[0].slice(1)).toEqual([id]);
  expect(f.recent).toHaveBeenCalledWith({where:{checkoutId:id,merchantReference:merchant,mode:'test',configurationFingerprint:expect.any(String)},orderBy:{receivedAt:'desc'},select:{id:true}});
  expect(f.event).toHaveBeenCalledTimes(1);expect(f.process).toHaveBeenCalledTimes(1);expect(f.update).toHaveBeenCalledTimes(1);
  expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:id,status:'QUEUED',event:'payment.success'});
  const persisted=JSON.stringify(f.event.mock.calls);for(const privateValue of [legacyProof,secret,'251911111111'])expect(persisted).not.toContain(privateValue);
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('coalesces alternate legacy bodies under the existing attempt lock instead of multiplying recovery work',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  for(const meta of [{note:'first'},{note:'changed-body'},{other:'another-body'}])expect((await webhook(legacySigned({...hint,meta}))).status).toBe(200);
  expect(f.lock.mock.calls.filter(call=>call[0].join('').includes('"ChapaCheckout"'))).toHaveLength(3);expect(f.recent).toHaveBeenCalledTimes(3);
  expect(f.event).toHaveBeenCalledTimes(1);expect(f.update).toHaveBeenCalledTimes(1);expect(f.process).toHaveBeenCalledTimes(1);expect(f.hashes.size).toBe(1);
  expect(f.lock.mock.invocationCallOrder[0]).toBeLessThan(f.recent.mock.invocationCallOrder[0]);expect(f.recent.mock.invocationCallOrder[0]).toBeLessThan(f.event.mock.invocationCallOrder[0]);
 });
 it('serializes concurrent changed-body legacy hints into one durable recovery job',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  let tail=Promise.resolve();
  f.transaction.mockImplementation(async(run:(tx:unknown)=>Promise<unknown>)=>{
   let release=()=>{};
   const lock=async(...args:unknown[])=>{
    if((args[0] as TemplateStringsArray).join('').includes('"ChapaWebhookEvent"'))return f.lock(...args);
    const prior=tail;tail=new Promise<void>(resolve=>{release=resolve});await prior;
    return f.lock(...args);
   };
   try{return await run({$queryRaw:lock,chapaWebhookEvent:{createMany:f.event,findFirst:f.recent,updateMany:f.eventUpdate},chapaCheckout:{findUnique:f.find,updateMany:f.update}})}finally{release()}
  });
  const responses=await Promise.all([0,1,2].map(sequence=>webhook(legacySigned({...hint,meta:{sequence}}))));
  expect(responses.map(response=>response.status)).toEqual([200,200,200]);
  expect(f.lock.mock.calls.filter(call=>call[0].join('').includes('"ChapaCheckout"'))).toHaveLength(3);expect(f.event).toHaveBeenCalledTimes(1);expect(f.hashes.size).toBe(1);
  expect(new Set(f.process.mock.calls.map(call=>call[1])).size).toBe(1);
 });
 it('coalesces an already queued future legacy check without changing its backoff',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');const prior=existingLegacyEvent(),before={...prior};
  expect((await webhook(legacySigned(hint))).status).toBe(200);
  expect(prior).toEqual(before);expect(f.event).not.toHaveBeenCalled();expect(f.eventUpdate).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('processes a due canonical queued legacy check instead of creating another job',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');const prior=existingLegacyEvent({nextAttemptAt:new Date(0)});
  expect((await webhook(legacySigned({...hint,meta:{changed:'body'}}))).status).toBe(200);
  expect(f.event).not.toHaveBeenCalled();expect(f.process).toHaveBeenCalledWith(expect.anything(),prior.id);expect(f.rows.size).toBe(1);
 });
 it('rearms a completed failed legacy event when a later success hint arrives inside the cooldown',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  const completedAt=new Date(Date.now()-5000),prior=existingLegacyEvent({status:'PROCESSED',attempts:2,completedAt,nextAttemptAt:new Date(0)}),identity={id:prior.id,bodyHash:prior.bodyHash,receivedAt:prior.receivedAt,merchantReference:prior.merchantReference,configurationFingerprint:prior.configurationFingerprint};
  expect((await webhook(legacySigned({...hint,meta:{later:'success'}}))).status).toBe(200);
  expect(prior).toMatchObject({...identity,status:'QUEUED',attempts:0,completedAt:null,leaseUntil:null});
  expect(prior.nextAttemptAt.getTime()).toBe(completedAt.getTime()+60000);expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();expect(f.rows.size).toBe(1);
 });
 it('rearms an exhausted legacy event with a bounded fresh retry budget after its cooldown',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');const prior=existingLegacyEvent({status:'NEEDS_VERIFICATION',attempts:5,nextAttemptAt:new Date(0),completedAt:new Date(Date.now()-120000)});
  expect((await webhook(legacySigned({...hint,meta:{later:'retry'}}))).status).toBe(200);
  expect(prior.status).toBe('QUEUED');expect(f.eventUpdate).toHaveBeenCalledWith({where:{id:prior.id},data:expect.objectContaining({status:'QUEUED',attempts:0,leaseUntil:null,completedAt:null})});
  expect(f.event).not.toHaveBeenCalled();expect(f.process).toHaveBeenCalledWith(expect.anything(),prior.id);expect(f.rows.size).toBe(1);
 });
 it('preserves an active lease while leaving a durable later-check marker on the canonical event',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');const leaseUntil=new Date(Date.now()+30000),prior=existingLegacyEvent({attempts:4,leaseUntil,nextAttemptAt:new Date(0)}),before=Date.now();
  expect((await webhook(legacySigned({...hint,meta:{during:'verification'}}))).status).toBe(200);
  expect(prior).toMatchObject({id:prior.id,status:'QUEUED',attempts:4,leaseUntil});expect(prior.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before+60000);
  expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();expect(f.rows.size).toBe(1);
 });
 it('does not persist unknown, mismatched or already credited legacy lookup hints',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  for(const stored of [null,{id,mode:'live',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB'},{id,mode:'test',chapaReference:'CHwrong',amountCents:1000n,currency:'ETB'}]){
   f.find.mockResolvedValue(stored);expect((await webhook(legacySigned(hint))).status).toBe(200);
  }
  f.find.mockResolvedValue({id,mode:'test',chapaReference:hint.chapa_reference,amountCents:1000n,currency:'ETB',creditJournalId:'prior-credit'});f.lock.mockResolvedValue([{creditJournalId:'prior-credit'}]);
  expect((await webhook(legacySigned(hint))).status).toBe(200);
  expect(f.event).not.toHaveBeenCalled();expect(f.recent).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('rechecks committed credit after taking the legacy attempt lock',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');f.lock.mockResolvedValue([{creditJournalId:'concurrent-credit'}]);
  expect((await webhook(legacySigned(hint))).status).toBe(200);
  expect(f.lock).toHaveBeenCalledTimes(1);expect(f.event).not.toHaveBeenCalled();expect(f.recent).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('requires explicit legacy environment and currency binding before queuing any hint',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  for(const change of [{mode:undefined},{mode:'live'},{currency:undefined},{currency:'USD'},{merchant_reference:undefined},{webhook_type:'refund',event:'payment.fully_refunded',status:'fully_refunded'}])expect((await webhook(legacySigned({...hint,...change}))).status).toBe(400);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('accepts documented dual headers using the primary legacy proof',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  const rawSignature=createHmac('sha256',secret).update(JSON.stringify(hint)).digest('hex');
  expect((await webhook(legacySigned(hint,{'chapa-signature':legacyProof,'x-chapa-signature':rawSignature}))).status).toBe(200);
  expect(f.process).toHaveBeenCalledTimes(1);expect(f.event).toHaveBeenCalledTimes(1);
 });
 it('rejects invalid primary legacy headers and never restores Basic Auth',async()=>{
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  const alternatives:Record<string,string>[]=[{authorization:'Basic '+Buffer.from('old:user').toString('base64')},{'x-chapa-signature':legacyProof,'chapa-signature':'a'.repeat(64)}];
  for(const headers of alternatives)expect((await webhook(legacySigned(hint,headers))).status).toBe(401);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.process).not.toHaveBeenCalled();
 });
 it('records, deduplicates and queues a signed fee-inclusive hosted event without trusting it as credit proof',async()=>{
  const event={...hint,amount:1029,service_fee:29,customer:{phone_number:251911111111}};
  for(let i=0;i<2;i++){const response=await webhook(signed(event));expect(response.status).toBe(200);expect(await response.json()).toEqual({accepted:true});expect(response.headers.get('cache-control')).toContain('no-store')}
  expect(f.process).toHaveBeenCalledTimes(1);expect(f.update).toHaveBeenCalledTimes(1);expect(f.event.mock.calls[0][0].data[0]).toMatchObject({checkoutId:id,status:'QUEUED'});
  expect(JSON.stringify(f.event.mock.calls)).not.toContain(secret);expect(JSON.stringify(f.event.mock.calls)).not.toContain('251911111111');expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
 });
 it('separates duplicate delivery scopes on secret rotation while rejecting the old signature',async()=>{
  for(let i=0;i<2;i++)expect((await webhook(signed(hint))).status).toBe(200);
  const rotated='rotated-independent-signature-secret-thirty-two-characters';vi.stubEnv('CHAPA_WEBHOOK_SECRET',rotated);
  expect((await webhook(signed(hint))).status).toBe(401);
  for(let i=0;i<2;i++)expect((await webhook(signed(hint,{signingSecret:rotated}))).status).toBe(200);
  expect(f.hashes.size).toBe(2);expect(f.process).toHaveBeenCalledTimes(2);expect(f.update).toHaveBeenCalledTimes(2);
  const first=f.event.mock.calls[0][0].data[0],afterRotation=f.event.mock.calls[2][0].data[0];
  expect(first.bodyHash).toBe(afterRotation.bodyHash);expect(first.configurationFingerprint).not.toBe(afterRotation.configurationFingerprint);
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('keeps fee-inclusive hints constrained by currency, reference and exact declared fee',async()=>{
  for(const change of [{service_fee:28},{service_fee:30},{currency:'USD'},{chapa_reference:'CHanother'}])expect((await webhook(signed({...hint,amount:1029,service_fee:29,...change}))).status).toBe(200);
  expect(f.process).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();
 });
 it('accepts signed null metadata only as an optional recovery hint and rejects malformed values',async()=>{
  expect((await webhook(signed({...hint,meta:null}))).status).toBe(200);expect(f.update).toHaveBeenCalledTimes(1);
  for(const meta of ['',[],123,false])expect((await webhook(signed({...hint,meta}))).status).toBe(400);
  expect(f.transaction).toHaveBeenCalledTimes(1);expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('verifies exact raw bytes including BOM, deduplicates delivery, and only queues an authoritative lookup',async()=>{const bytes=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(hint))]);for(let i=0;i<2;i++)expect((await webhook(signed(hint,{bytes}))).status).toBe(200);expect(f.update).toHaveBeenCalledTimes(1);expect(f.update).toHaveBeenCalledWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();const data=f.event.mock.calls[0][0].data[0];expect(data).toMatchObject({checkoutId:id,status:'QUEUED'});expect(f.process).toHaveBeenCalledTimes(1)});
 it('durably acknowledges and deduplicates authenticated null-merchant hints without locating or crediting a payment',async()=>{
  const event={...hint,merchant_reference:null,amount:1029};
  for(let i=0;i<2;i++)expect((await webhook(signed(event))).status).toBe(200);
  expect(f.hashes.size).toBe(1);expect(f.event).toHaveBeenCalledTimes(2);
  expect(f.event.mock.calls[0][0].data[0]).toMatchObject({merchantReference:undefined,chapaReference:hint.chapa_reference,mode:'test',event:'payment.success'});
  expect(f.find).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();expect(f.audit).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('rejects authenticated malformed merchant references before recording or looking up any event',async()=>{
  for(const merchant_reference of ['',[],{},123,false])expect((await webhook(signed({...hint,merchant_reference}))).status).toBe(400);
  expect(f.transaction).not.toHaveBeenCalled();expect(f.event).not.toHaveBeenCalled();expect(f.find).not.toHaveBeenCalled();expect(f.update).not.toHaveBeenCalled();
 });
 it.each(['FAILED','CANCELLED','EXPIRED','NEEDS_REVIEW'])('keeps verified %s status when an older payment event arrives',async status=>{
  const order={id,mode:'test',chapaReference:'CHtestreference',amountCents:1000n,currency:'ETB',status,creditJournalId:null,reason:'PAYMENT_NOT_COMPLETED'};
  f.find.mockResolvedValue(order);f.update.mockImplementation(async({where,data})=>{if(order.creditJournalId===where.creditJournalId)Object.assign(order,data);return {count:1}});
  expect((await webhook(signed({...hint,event:'payment.incomplete',status:'incomplete',updated_at:'2026-01-01T00:00:00Z'}))).status).toBe(200);
  expect(order).toMatchObject({status,creditJournalId:null,reason:'PAYMENT_NOT_COMPLETED',nextCheckAt:expect.any(Date)});
  expect(f.update).toHaveBeenCalledWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});
  expect(f.verify).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('includes webhook-queued terminal payments in bounded background verification without reclassifying them',async()=>{
  const {recoverChapaCheckouts}=await vi.importActual<typeof import('../src/modules/payments/chapa')>('../src/modules/payments/chapa');
  const findMany=vi.fn().mockResolvedValue([]),client={chapaCheckout:{findMany}};
  expect(await recoverChapaCheckouts(client as unknown as Parameters<typeof recoverChapaCheckouts>[0])).toEqual({checked:0});
  expect(findMany).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('rejects mode mismatch and never schedules amount/currency/reference mismatch',async()=>{expect((await webhook(signed({...hint,mode:'live'}))).status).toBe(400);expect(f.transaction).not.toHaveBeenCalled();for(const change of [{amount:'2000'},{currency:'USD'},{chapa_reference:'CHanother'}])expect((await webhook(signed({...hint,...change}))).status).toBe(200);expect(f.update).not.toHaveBeenCalled()});
 it('queues a signed Direct success with a new final reference only for the matching merchant payment',async()=>{
  f.find.mockResolvedValue({
   id,mode:'test',flowVersion:5,initialization:{apiVersion:'v2',flowVersion:5,flow:'DIRECT',webhookSignatureProfile:'raw_body'},
   authorizationReference:'CHauthorization',chapaReference:null,amountCents:1000n,currency:'ETB',paymentMethod:'telebirr',
  });
  const event={...hint,payment_method:'telebirr',currency:'ETB'};
  for(const change of [{amount:5000},{payment_method:'mpesa'},{event:'payment.pending',status:'pending'}]){
   expect((await webhook(signed({...event,...change}))).status).toBe(200);
  }
  expect(f.update).not.toHaveBeenCalled();
  expect((await webhook(signed(event))).status).toBe(200);
  expect(f.update).toHaveBeenCalledExactlyOnceWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});
  expect(f.event.mock.calls.at(-1)![0].data[0]).toMatchObject({checkoutId:id,status:'QUEUED'});
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();
 });
 it('queues the final payment reference for a historical TEST hosted session without trusting it as payment proof',async()=>{
  const session='TESTlegacySession123';
  f.find.mockResolvedValue({id,mode:'test',chapaReference:session,checkoutUrl:`https://checkout.chapa.global/test/payment/hosted/${session}`,amountCents:1000n,currency:'ETB'});
  expect((await webhook(signed(hint))).status).toBe(200);
  expect(f.update).toHaveBeenCalledWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it.each(['APW','APV','APQ','APU','APt'])('queues a historical LIVE %s session for server verification without applying webhook credit',async prefix=>{
  for(const [name,value] of Object.entries({APP_ENV:'production',NODE_ENV:'production',CHAPA_MODE:'live',CHAPA_PRIVATE_KEY:'CHAPA_LIVE_'+'a'.repeat(40),CHAPA_LIVE_ENABLED:'true',CHAPA_MERCHANT_REVIEWED:'true',DEV_POINTS_ENABLED:'false'}))vi.stubEnv(name,value);
  const session=prefix+'legacySession123';
  f.find.mockResolvedValue({id,mode:'live',chapaReference:session,checkoutUrl:`https://checkout.chapa.global/payment/hosted/${session}`,amountCents:1000n,currency:'ETB',status:'NEEDS_REVIEW',reason:'EVIDENCE_MISMATCH'});
  expect((await webhook(signed({...hint,mode:'live',amount:1029,service_fee:29}))).status).toBe(200);
  expect(f.update).toHaveBeenCalledWith({where:{id,creditJournalId:null},data:{nextCheckAt:expect.any(Date)}});
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it.each([
  {mode:'test',chapaReference:'CHdifferentFinal',checkoutUrl:'https://checkout.chapa.global/test/payment/hosted/TESTlegacySession123'},
  {mode:'test',chapaReference:'TESTlegacySession123',checkoutUrl:'https://checkout.chapa.global/test/payment/hosted/TESTdifferentSession'},
  {mode:'test',chapaReference:'TESTlegacySession123',checkoutUrl:'https://other.test/test/payment/hosted/TESTlegacySession123'},
 ])('does not use the historical TEST exception for a mismatched stored reference or environment: %o',async stored=>{
  f.find.mockResolvedValue({id,...stored,amountCents:1000n,currency:'ETB'});
  expect((await webhook(signed(hint))).status).toBe(200);expect(f.update).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('never applies the historical TEST reference exception to LIVE payments',async()=>{
  for(const [name,value] of Object.entries({APP_ENV:'production',NODE_ENV:'production',CHAPA_MODE:'live',CHAPA_PRIVATE_KEY:'CHAPA_LIVE_'+'a'.repeat(40),CHAPA_LIVE_ENABLED:'true',CHAPA_MERCHANT_REVIEWED:'true',DEV_POINTS_ENABLED:'false'}))vi.stubEnv(name,value);
  const session='TESTlegacySession123';f.find.mockResolvedValue({id,mode:'live',chapaReference:session,checkoutUrl:`https://checkout.chapa.global/test/payment/hosted/${session}`,amountCents:1000n,currency:'ETB'});
  expect((await webhook(signed({...hint,mode:'live'}))).status).toBe(200);expect(f.find).toHaveBeenCalledTimes(1);expect(f.update).not.toHaveBeenCalled();
  expect(f.verify).not.toHaveBeenCalled();expect(f.create).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('still requires matching webhook amount and currency for historical TEST session recovery',async()=>{
  const session='TESTlegacySession123';f.find.mockResolvedValue({id,mode:'test',chapaReference:session,checkoutUrl:`https://checkout.chapa.global/test/payment/hosted/${session}`,amountCents:1000n,currency:'ETB'});
  for(const change of [{amount:'2000'},{currency:'USD'}])expect((await webhook(signed({...hint,...change}))).status).toBe(200);
  expect(f.update).not.toHaveBeenCalled();expect(f.verify).not.toHaveBeenCalled();expect(globalThis.fetch).not.toHaveBeenCalled();
 });
 it('retains nonpayment events for staff review without changing wallets or checkout',async()=>{expect((await webhook(signed({...hint,webhook_type:'refund',event:'refund.success'}))).status).toBe(200);expect(f.event.mock.calls[0][0].data[0].status).toBe('IGNORED');expect(f.update).not.toHaveBeenCalled();expect(f.verify).not.toHaveBeenCalled()});
 it('enables wallet submission only explicitly and rejects client financial fields',async()=>{const context={params:Promise.resolve({slug:'real-auction'})},body={key:randomUUID(),amount:'3.60',feeVersion:1};expect((await bid(request('/api/auctions/real-auction/bids',body),context)).status).toBe(410);expect(f.submit).not.toHaveBeenCalled();f.enabled=true;expect((await bid(request('/api/auctions/real-auction/bids',{...body,userId:'other',feePoints:'0',balance:'99999'}),context)).status).toBe(422);expect(f.submit).not.toHaveBeenCalled();const response=await bid(request('/api/auctions/real-auction/bids',body),context);expect(response.status).toBe(200);expect(response.headers.get('Server-Timing')).toMatch(/auth;dur=.*checkout;dur=.*total;dur=/);expect(f.reauthorize).toHaveBeenCalledTimes(1);expect(f.submit).toHaveBeenCalledWith(expect.anything(),{...body,userId:'owner-user',auctionSlug:'real-auction'},process.env,{submissionFeeOnly:true})});
});
