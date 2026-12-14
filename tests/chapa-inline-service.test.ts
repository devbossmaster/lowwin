import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {Prisma,type ChapaCheckout,type PrismaClient} from '@prisma/client';
import type {ChapaInlineTransport} from '../src/modules/payments/chapa-inline-provider';
import {createInlineCheckout,findInlineCheckoutByKey} from '../src/modules/payments/chapa-inline';
import {chapaHash} from '../src/modules/payments/chapa-provider';

const spies=vi.hoisted(()=>({authorize:vi.fn(),eligible:vi.fn(),validateBatch:vi.fn(),verify:vi.fn(),get:vi.fn(),rate:vi.fn(),rateBatch:vi.fn()}));
vi.mock('../src/modules/auth/own-contact',()=>({decryptPhone:()=> '251911652904',encryptPhone:()=> 'encrypted-payer',phoneHash:(value:string)=>'hash:'+value}));
vi.mock('../src/lib/rate-limit',()=>({allowIdentityRequest:spies.rate,allowIdentityRequests:spies.rateBatch}));
vi.mock('../src/modules/auctions/batch',async original=>({
 ...await original<typeof import('../src/modules/auctions/batch')>(),
 batchLines:(batch:{lines:unknown})=>batch.lines,ownBatch:(batch:any)=>({id:batch.id,quoteHash:batch.quoteHash,auctionSlug:batch.auctionSlug,feeVersion:batch.feeVersion,lines:batch.lines,totalCents:String(batch.totalCents)}),validateBatchInTransaction:spies.validateBatch,
}));
vi.mock('../src/modules/payments/chapa',()=>({eligible:spies.eligible,ownChapaCheckout:(order:unknown)=>order,getChapaCheckout:spies.get,verifyChapaCheckout:spies.verify}));

const key='04b7c915-8010-4ea0-86d6-8ca2ea3b181e',batchId='560e2a63-b907-49df-9828-39869b66cffc',quoteHash='a'.repeat(64);
const lines=[{position:0,number:'4.25',grossFee:'50.00',discount:'0.00',netFee:'50.00'},{position:1,number:'324.00',grossFee:'50.00',discount:'0.00',netFee:'50.00'}];
const bid={key,purpose:'BID',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',batchId,quoteHash};
function fixture(){
 let order:ChapaCheckout|null=null,inTransaction=false,halted=false,bonusPolicy:any=null;const gates:string[]=[];
 const matches=(row:Record<string,any>|null,where:Record<string,any>):boolean=>!!row&&Object.entries(where).every(([key,value])=>key==='OR'?value.some((part:Record<string,any>)=>matches(row,part)):value instanceof Date?row[key] instanceof Date&&row[key].getTime()===value.getTime():value&&typeof value==='object'?'in'in value?value.in.includes(row[key]):'lte'in value?row[key] instanceof Date&&row[key].getTime()<=value.lte.getTime():false:row[key]===value);
 const batch={id:batchId,userId:'owner',quoteHash,status:'QUOTED',auctionId:1,auctionSlug:'test-auction',totalCents:10000n,grossCents:10000n,discountCents:0n,couponId:null,feeVersion:1,lines};
 const checkout={
  findUnique:vi.fn(async({where}:any)=>where.userId_key?order&&order.userId===where.userId_key.userId&&order.key===where.userId_key.key?order:null:where.batchId?order&&order.batchId===where.batchId?order:null:null),
  create:vi.fn(async({data}:any)=>{order={...data,creditJournalId:null,authorizationReference:null,providerRequestId:null,authType:null,checkoutUrl:null,providerStatus:null,verificationState:'UNVERIFIED',initializationErrorCode:null,initializationHttpStatus:null,createdAt:new Date()} as ChapaCheckout;return order}),
  updateManyAndReturn:vi.fn(async({where,data}:any)=>{if(!matches(order,where))return [];order={...order!,...data};return [order]}),
  updateMany:vi.fn(async({where,data}:any)=>{if(!matches(order,where))return {count:0};order={...order!,...data,attempts:typeof data.attempts==='object'?order!.attempts+data.attempts.increment:order!.attempts};return {count:1}}),
 };
 const transaction={
  chapaCheckout:checkout,
  adminAudit:{findFirst:vi.fn(async()=>{gates.push('maintenance-read');return halted?{action:'AUCTIONS_MAINTENANCE_HALTED'}:null})},
  $queryRaw:vi.fn(async(strings:TemplateStringsArray,...args:unknown[])=>{
   const sql=Prisma.sql(strings,...args).sql;
   if(sql.includes('to_regclass'))return [{ready:!!bonusPolicy}];
   if(sql.includes('WITH maintenance AS MATERIALIZED')){gates.push('maintenance-read','wallet-lock');return [{halted}]}
   if(sql.includes('DepositBonusPolicy'))return bonusPolicy?[{...bonusPolicy,now:new Date()}]:[];
   if(sql.includes('AS "paymentStarted"')&&sql.includes('FROM "BidBatchOrder"')){
    return args[0]===batch.id&&args[1]===batch.userId?[{...batch,paymentStarted:order?.batchId===batch.id}]:[];
   }
   gates.push('auction-lock');return [];
  }),
  $executeRaw:vi.fn(async(strings:TemplateStringsArray,...args:unknown[])=>{
   gates.push(Prisma.sql(strings,...args).sql.includes('pg_advisory_xact_lock_shared')?'maintenance-lock':'wallet-lock');
   return 1;
  }),
 };
 const db={...transaction,$transaction:vi.fn(async(operation:any)=>{inTransaction=true;try{return await operation(transaction)}finally{inTransaction=false}})} as unknown as PrismaClient;
 const methods=vi.fn(async()=>({status:'success',data:[{name:'telebirr',slug:'telebirr',can_process_payments:true,can_process_direct_charge:true,supported_currencies:{ETB:{default_min:100,default_max:1000000,countries:{ET:{is_enabled:true,min_amount:100,max_amount:1000000}}}}}]}));
 const inline=vi.fn(async(input:any)=>{expect(inTransaction).toBe(false);expect(order).not.toBeNull();expect(order!.amountCents).toBe(BigInt(input.amountCents));expect(order!.merchantReference).toBe(input.merchantReference);return {status:'success',data:{auth_type:'USSD',chapa_reference:'CHowned-reference',payment_status:'PENDING',request_id:'request-owned',expires_at:new Date(Date.now()+300000).toISOString()}}});
 const transport={inline,methods,create:vi.fn(),lookup:vi.fn(),validate:vi.fn()} as unknown as ChapaInlineTransport;
 spies.get.mockImplementation(async()=>order);spies.verify.mockImplementation(async()=>order);spies.validateBatch.mockResolvedValue({totalCents:10000n,lines});
 return {db,transport,inline,checkout,batch,transaction,gates,setBonusPolicy:(value:any)=>{bonusPolicy=value},setHalted:(value:boolean)=>{halted=value},order:()=>order,changeOrder:(patch:Partial<ChapaCheckout>)=>{order={...order!,...patch}}};
}
beforeEach(()=>{
 vi.clearAllMocks();spies.rate.mockResolvedValue(true);spies.rateBatch.mockResolvedValue(true);spies.eligible.mockResolvedValue({phoneCipher:'encrypted-contact',botId:'bot'});
 for(const [name,value] of Object.entries({APP_ENV:'local',NODE_ENV:'test',DATABASE_URL:'postgresql://local@127.0.0.1:55608/chapa_inline_test',CHAPA_MODE:'test',CHAPA_SCHEMA_READY:'true',MINI_APP_URL:'https://lowwin.test',BETTER_AUTH_URL:'https://lowwin.test',PAYMENT_GATEWAY:'CHAPA',CHAPA_ENABLED:'true',CHAPA_INLINE_ENABLED:'true',CHAPA_PRIVATE_KEY:'CHAPA_TEST_'+'a'.repeat(32),CHAPA_PUBLIC_KEY:'CHAPA_TEST_PUB_'+'b'.repeat(32),CHAPA_WEBHOOK_SECRET:'local-inline-webhook-secret-at-least-thirty-two-characters'}))vi.stubEnv(name,value);
});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks()});

describe('current Direct preparation round trips',()=>{
 const command={key,purpose:'TOP_UP',flow:'DIRECT',paymentMethod:'telebirr',phone:'0911652904',amount:'5.00'};
 const start=(f:ReturnType<typeof fixture>)=>createInlineCheckout(f.db,'owner',command,spies.authorize,f.transport,'DIRECT');
 it('overlaps schema readiness with owned-key lookup before any financial lock',async()=>{
  const f=fixture();let releaseLookup!:(value:null)=>void,releaseSchema!:(rows:Array<{ready:boolean}>)=>void;
  f.checkout.findUnique.mockImplementationOnce(()=>new Promise(resolve=>{releaseLookup=resolve}));
  f.transaction.$queryRaw.mockImplementationOnce(()=>new Promise(resolve=>{releaseSchema=resolve}));
  const pending=start(f);await vi.waitFor(()=>{expect(f.checkout.findUnique).toHaveBeenCalledOnce();expect(f.transaction.$queryRaw).toHaveBeenCalledOnce()});
  expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.transport.methods).not.toHaveBeenCalled();
  releaseSchema([{ready:false}]);releaseLookup(null);expect((await pending).order.status).toBe('AUTH_NEEDED');
 });
 it('does not let a failed readiness probe block the original owned authorization',async()=>{
  const f=fixture(),first=await start(f),now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now+31000);
  f.transaction.$queryRaw.mockRejectedValueOnce(Error('Rollout schema unavailable'));
  expect((await start(f)).order.id).toBe(first.order.id);expect(f.inline).toHaveBeenCalledOnce();expect(f.db.$transaction).toHaveBeenCalledOnce();expect(spies.rateBatch).toHaveBeenCalledOnce();
 });
 it('returns the original authorization while an independent readiness probe is still pending',async()=>{
  const f=fixture(),first=await start(f),now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now+31000);
  let release!:(rows:Array<{ready:boolean}>)=>void;f.transaction.$queryRaw.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
  const retained=await start(f);expect(retained.order.id).toBe(first.order.id);expect(f.inline).toHaveBeenCalledOnce();release([{ready:false}]);
 });
 it('keeps a failed readiness check authoritative for a genuinely new attempt',async()=>{
  const f=fixture();f.transaction.$queryRaw.mockRejectedValueOnce(Error('Rollout schema unavailable'));
  await expect(start(f)).rejects.toThrow('Rollout schema unavailable');expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('does not start readiness or capability work when recovering an original while creation is paused',async()=>{
  const f=fixture(),first=await start(f),reads=f.transaction.$queryRaw.mock.calls.length;
  vi.stubEnv('CHAPA_ENABLED','false');vi.stubEnv('CHAPA_RECOVERY_ENABLED','true');
  expect((await start(f)).order.id).toBe(first.order.id);expect(f.transaction.$queryRaw).toHaveBeenCalledTimes(reads);expect(f.inline).toHaveBeenCalledOnce();expect(f.transport.methods).toHaveBeenCalledOnce();
 });
 it('takes the maintenance barrier separately before the fresh maintenance read and wallet lock',async()=>{
  const f=fixture();await start(f);
  expect(f.gates).toEqual(['maintenance-lock','maintenance-read','wallet-lock']);expect(f.transaction.$executeRaw).toHaveBeenCalledOnce();expect(f.transaction.adminAudit.findFirst).not.toHaveBeenCalled();
  expect(f.transaction.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(f.transaction.$queryRaw.mock.invocationCallOrder[1]);
  expect(spies.authorize.mock.invocationCallOrder[0]).toBeGreaterThan(f.transaction.$queryRaw.mock.invocationCallOrder[1]);
 });
 it('retains maintenance rejection and consumes both original rate budgets before intent or provider work',async()=>{
  const halted=fixture();halted.setHalted(true);await expect(start(halted)).rejects.toMatchObject({code:'AUCTIONS_PAUSED'});expect(halted.inline).not.toHaveBeenCalled();expect(halted.checkout.create).not.toHaveBeenCalled();expect(spies.rateBatch).not.toHaveBeenCalled();
  const f=fixture();await start(f);
  expect(spies.rate).not.toHaveBeenCalled();expect(spies.rateBatch).toHaveBeenCalledExactlyOnceWith(f.transaction,[{scope:'chapa-inline-create',identity:'owner',maximum:24,windowMs:3600000},{scope:'chapa-inline-initialize',identity:f.order()!.id,maximum:5,windowMs:86400000}]);
  expect(spies.rateBatch.mock.invocationCallOrder[0]).toBeLessThan(f.checkout.create.mock.invocationCallOrder[0]);expect(f.inline).toHaveBeenCalledOnce();
 });
 it('does not create or dispatch if either batched budget is exhausted',async()=>{
  const f=fixture();spies.rateBatch.mockResolvedValueOnce(false);await expect(start(f)).rejects.toMatchObject({code:'RATE_LIMITED'});expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
});

describe('owned v2 Inline creation boundary',()=>{
 it.each(['0','1.00','4.99'])('rejects a fresh %s ETB top-up before method/provider calls or financial writes',async amount=>{
  const f=fixture();await expect(createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount},spies.authorize,f.transport)).rejects.toMatchObject({code:'INVALID_AMOUNT',status:422});
  expect(f.transport.methods).not.toHaveBeenCalled();expect(f.transaction.$queryRaw).not.toHaveBeenCalled();expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();expect(f.checkout.create).not.toHaveBeenCalled();
 });
 it('accepts exactly5ETB as500integer cents when merchant capabilities allow it',async()=>{
  const f=fixture(),result=await createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'5.00'},spies.authorize,f.transport);
  expect(result.order.amountCents).toBe(500n);expect(f.inline).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({amountCents:'500'}),'create');
 });
 it('keeps provider-specific minimums authoritative above the business minimum',async()=>{
  const f=fixture();vi.mocked(f.transport.methods).mockResolvedValue({status:'success',data:[{name:'telebirr',slug:'telebirr',can_process_payments:true,supported_currencies:{ETB:{countries:{ET:{is_enabled:true,min_amount:1000,max_amount:1000000}}}}}]});
  await expect(createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'5.00'},spies.authorize,f.transport)).rejects.toMatchObject({code:'METHOD_UNAVAILABLE'});
  expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('starts cold bonus readiness and method discovery together before opening financial locks',async()=>{
  const f=fixture();let releaseSchema!:(value:Array<{ready:boolean}>)=>void,releaseMethods!:(value:unknown)=>void;
  f.transaction.$queryRaw.mockImplementationOnce(()=>new Promise(resolve=>{releaseSchema=resolve}));
  const capabilities={status:'success',data:[{name:'telebirr',slug:'telebirr',can_process_payments:true,supported_currencies:{ETB:{countries:{ET:{is_enabled:true,min_amount:100,max_amount:1000000}}}}}]};
  vi.mocked(f.transport.methods).mockImplementationOnce(()=>new Promise(resolve=>{releaseMethods=resolve}));
  const pending=createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'5.00'},spies.authorize,f.transport);
  await vi.waitFor(()=>{expect(f.transaction.$queryRaw).toHaveBeenCalledOnce();expect(f.transport.methods).toHaveBeenCalledOnce()});
  expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
  releaseSchema([{ready:false}]);await Promise.resolve();expect(f.db.$transaction).not.toHaveBeenCalled();
  releaseMethods(capabilities);expect((await pending).order.status).toBe('AUTH_NEEDED');expect(f.db.$transaction).toHaveBeenCalledOnce();
 });
 it('rejects a discovered unavailable method before financial locks, eligibility and rate writes',async()=>{
  const f=fixture();vi.mocked(f.transport.methods).mockResolvedValue({status:'success',data:[]});
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'METHOD_UNAVAILABLE'});
  expect(f.db.$transaction).not.toHaveBeenCalled();expect(spies.authorize).not.toHaveBeenCalled();expect(spies.eligible).not.toHaveBeenCalled();expect(spies.rate).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it.each([{flow:'HOSTED',paymentMethod:'cbe-bank'},{flow:'INLINE',paymentMethod:'ebirr'}])('does not create a fresh retired-method or hosted request: %j',async selection=>{
  const f=fixture();vi.stubEnv('CHAPA_INLINE_CBE_BANK_ENABLED','true');
  await expect(createInlineCheckout(f.db,'owner',{...bid,...selection},spies.authorize,f.transport)).rejects.toMatchObject({code:'METHOD_UNAVAILABLE'});
  expect(f.transport.methods).not.toHaveBeenCalled();expect(f.db.$transaction).not.toHaveBeenCalled();expect(f.transport.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('preserves recovery of an existing owned sub5ETB intent instead of changing its historical amount',async()=>{
  const f=fixture(),body={key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'5.00'};
  await createInlineCheckout(f.db,'owner',body,spies.authorize,f.transport);
  const previous=f.order()!,original={...body,amount:'1.00'},requestHash=chapaHash(JSON.stringify({key,flow:'INLINE',paymentMethod:'telebirr',phone:'hash:+251911652904',purpose:'TOP_UP',amount:'1.00'}));
  f.changeOrder({amountCents:100n,requestHash,initialization:{...(previous.initialization as Record<string,unknown>),amountCents:'100'}});
  const recovered=await createInlineCheckout(f.db,'owner',original,spies.authorize,f.transport);
  expect(recovered.order.id).toBe(previous.id);expect(recovered.order.amountCents).toBe(100n);expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.inline).toHaveBeenCalledOnce();
 });
 it('rejects stale or unconfirmed bonus offers before persistence or any charge',async()=>{
  for(const approved of [{},{approvedDepositBonusVersion:1,approvedDepositBonusAmount:'10.00'},{approvedDepositBonusVersion:2,approvedDepositBonusAmount:'20.00'}]){
   const f=fixture();f.setBonusPolicy({enabled:true,percent:10,minCents:10000n,maxBonusCents:null,validityDays:7,endsAt:null,version:2});
   await expect(createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'100.00',...approved},spies.authorize,f.transport)).rejects.toMatchObject({code:'DEPOSIT_BONUS_CHANGED',status:409});
   expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
  }
 });
 it('freezes the confirmed bonus quote and replays it after a policy change',async()=>{
  const f=fixture();f.setBonusPolicy({enabled:true,percent:10,minCents:10000n,maxBonusCents:null,validityDays:7,endsAt:null,version:2});
  const intent={key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'100.00',approvedDepositBonusVersion:2,approvedDepositBonusAmount:'10.00'};
  const first=await createInlineCheckout(f.db,'owner',intent,spies.authorize,f.transport);expect(f.order()!.initialization).toMatchObject({depositBonus:{amountCents:'1000',policyVersion:2,validityDays:7}});
  f.setBonusPolicy({enabled:false,percent:100,minCents:10000n,maxBonusCents:null,validityDays:1,endsAt:null,version:3});
  expect((await createInlineCheckout(f.db,'owner',intent,spies.authorize,f.transport)).order.id).toBe(first.order.id);expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.inline).toHaveBeenCalledOnce();
 });
 it('commits exact quoted fees and immutable account/reference/key binding before HTTP',async()=>{
  const f=fixture(),result=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(spies.authorize).toHaveBeenCalledOnce();expect(spies.eligible).toHaveBeenCalledOnce();expect(spies.validateBatch).toHaveBeenCalledOnce();
  expect(f.inline).toHaveBeenCalledOnce();expect(f.inline.mock.calls[0][0]).toMatchObject({amountCents:'10000',phone:'251911652904',paymentMethod:'telebirr'});
  expect(result.order).toMatchObject({flowVersion:4,chargeType:'INLINE',amountCents:10000n,status:'AUTH_NEEDED',authorizationReference:'CHowned-reference',initialization:{apiVersion:'v2',flowVersion:4,flow:'INLINE',amountCents:'10000',publicKeyFingerprint:expect.stringMatching(/^[a-f0-9]{64}$/),webhookSignatureProfile:'raw_body',idempotencyKey:expect.stringMatching(/^lowwin-inline:/)}});
  expect(f.order()!.merchantReference).toHaveLength(20);expect(f.order()!.amountCents).not.toBe(32825n);
 });
 it('snapshots the configured signature profile truthfully without rewriting an original payment',async()=>{
  const f=fixture();vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','legacy_secret');
  await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);expect(f.order()!.initialization).toMatchObject({webhookSignatureProfile:'legacy_secret'});
  vi.stubEnv('CHAPA_WEBHOOK_SIGNATURE_PROFILE','raw_body');await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(f.order()!.initialization).toMatchObject({webhookSignatureProfile:'legacy_secret'});expect(f.inline).toHaveBeenCalledOnce();
 });
 it('acquires the real maintenance barrier, auction and wallet in order once before reauthorization and locked validation',async()=>{
  const f=fixture(),authorize=vi.fn(async()=>{expect(f.gates).toEqual(['maintenance-lock','maintenance-read','auction-lock','wallet-lock'])});
  await createInlineCheckout(f.db,'owner',bid,authorize,f.transport);
  expect(f.gates).toEqual(['maintenance-lock','maintenance-read','auction-lock','wallet-lock']);
  expect(authorize).toHaveBeenCalledOnce();expect(spies.validateBatch).toHaveBeenCalledExactlyOnceWith(f.transaction,'owner',f.batch.auctionSlug,['4.25','324.00'],1,undefined,true);
  expect(f.transaction.adminAudit.findFirst).toHaveBeenCalledOnce();expect(f.inline).toHaveBeenCalledOnce();
 });
 it('blocks fresh payments while maintenance is halted without persisting or dispatching a charge',async()=>{
  const f=fixture();f.setHalted(true);
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'AUCTIONS_PAUSED'});
  expect(f.gates).toEqual(['maintenance-lock','maintenance-read','auction-lock','wallet-lock']);expect(spies.authorize).toHaveBeenCalledOnce();expect(spies.validateBatch).not.toHaveBeenCalled();expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('allows a concurrently discovered original attempt to replay while maintenance is halted without redispatch',async()=>{
  const f=fixture(),first=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);f.setHalted(true);f.gates.length=0;
  // The outer lookup races a committed original; the locked lookup must still
  // recover that same owned intent before rejecting a new maintenance payment.
  f.checkout.findUnique.mockResolvedValueOnce(null);
  const replay=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(replay.order.id).toBe(first.order.id);expect(f.gates).toEqual(['maintenance-lock','maintenance-read','auction-lock','wallet-lock']);expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.inline).toHaveBeenCalledOnce();expect(spies.validateBatch).toHaveBeenCalledOnce();
 });
 it('keeps the maintenance barrier ahead of the wallet lock for deposits without introducing an auction lock',async()=>{
  const f=fixture();await createInlineCheckout(f.db,'owner',{key,purpose:'TOP_UP',flow:'INLINE',paymentMethod:'telebirr',phone:'0911652904',amount:'100.00'},spies.authorize,f.transport);
  expect(f.gates).toEqual(['maintenance-lock','maintenance-read','wallet-lock']);expect(spies.validateBatch).not.toHaveBeenCalled();expect(f.inline).toHaveBeenCalledOnce();
 });
 it('still rejects a batch already accepted by the internal wallet before external initialization',async()=>{
  const f=fixture();f.batch.status='ACCEPTED';
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'TERMS_CHANGED'});
  expect(spies.validateBatch).not.toHaveBeenCalled();expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('retains creation rate limits after lock consolidation',async()=>{
  const f=fixture();spies.rate.mockResolvedValueOnce(false);
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'RATE_LIMITED'});
  expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('returns the same accepted initialization for repeat Pay without dispatching twice',async()=>{
  const f=fixture();const first=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport),second=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(second.order.id).toBe(first.order.id);expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.inline).toHaveBeenCalledOnce();
 });
 it('returns an active original dispatch without financial locks, another retry token or provider call',async()=>{
  const f=fixture(),reply=f.inline.getMockImplementation()!;let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve});f.inline.mockImplementationOnce(async request=>{await waiting;return reply(request)});
  const original=createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  await vi.waitFor(()=>expect(f.inline).toHaveBeenCalledOnce());
  const transactions=vi.mocked(f.db.$transaction).mock.calls.length,rates=spies.rate.mock.calls.length;
  const duplicate=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(duplicate.order.id).toBe(f.order()!.id);expect(duplicate.order.status).toBe('SUBMITTING');
  expect(f.db.$transaction).toHaveBeenCalledTimes(transactions);expect(spies.rate).toHaveBeenCalledTimes(rates);expect(f.inline).toHaveBeenCalledOnce();
  release();expect((await original).order.status).toBe('AUTH_NEEDED');
 });
 it.each(['success','error'] as const)('fences a delayed original initialization %s after a successor owns the payment lease',async outcome=>{
  const f=fixture(),reply=f.inline.getMockImplementation()!;let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve});f.inline.mockImplementationOnce(async request=>{await waiting;if(outcome==='error')throw new TypeError('Delayed transport failure');return reply(request)});
  const original=createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);await vi.waitFor(()=>expect(f.inline).toHaveBeenCalledOnce());
  const originalLease=f.order()!.leaseUntil!,successorLease=new Date(originalLease.getTime()+60000);
  f.changeOrder({leaseUntil:successorLease,status:'PENDING',verificationState:'UNAVAILABLE'});release();
  const result=await original;expect(result.order).toMatchObject({status:'PENDING',verificationState:'UNAVAILABLE',authorizationReference:null,leaseUntil:successorLease});
  expect(f.checkout.updateManyAndReturn.mock.calls[0][0].where.leaseUntil).toEqual(originalLease);expect(f.inline).toHaveBeenCalledOnce();expect(f.checkout.create).toHaveBeenCalledOnce();
 });
 it('fences an expired recovery dispatch with its newly acquired lease rather than the old row snapshot',async()=>{
  const f=fixture();f.inline.mockRejectedValueOnce(new TypeError('Lost first reply'));await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  const stale=new Date(Date.now()-1000);f.changeOrder({leaseUntil:stale});
  const recovered=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport),claim=f.checkout.updateMany.mock.calls[0][0].data.leaseUntil;
  expect(claim.getTime()).toBeGreaterThan(stale.getTime());expect(f.checkout.updateManyAndReturn.mock.calls.at(-1)![0].where.leaseUntil).toEqual(claim);expect(recovered.order.status).toBe('AUTH_NEEDED');
 });
 it('may fill accepted authorization after verified waiting evidence without clearing a successor verification lease or evidence',async()=>{
  const f=fixture(),reply=f.inline.getMockImplementation()!;let release!:()=>void;
  const waiting=new Promise<void>(resolve=>{release=resolve});f.inline.mockImplementationOnce(async request=>{await waiting;return reply(request)});
  const original=createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);await vi.waitFor(()=>expect(f.inline).toHaveBeenCalledOnce());
  const successorLease=new Date(f.order()!.leaseUntil!.getTime()+60000);f.changeOrder({leaseUntil:successorLease,status:'PENDING',providerStatus:'PENDING',verificationState:'VERIFIED'});release();
  expect((await original).order).toMatchObject({leaseUntil:successorLease,status:'PENDING',providerStatus:'PENDING',verificationState:'VERIFIED',authorizationReference:'CHowned-reference'});
  const supplemental=f.checkout.updateManyAndReturn.mock.calls.at(-1)![0].data;
  for(const field of ['leaseUntil','status','providerStatus','verificationState','creditJournalId'])expect(supplemental).not.toHaveProperty(field);
 });
 it('does not consume the initialization budget when another request wins the recovery lease',async()=>{
  const f=fixture();f.inline.mockRejectedValueOnce(new TypeError('interrupted transport'));await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  const rates=spies.rate.mock.calls.length;f.checkout.updateMany.mockResolvedValueOnce({count:0});
  await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(spies.rate).toHaveBeenCalledTimes(rates);expect(f.inline).toHaveBeenCalledOnce();expect(f.checkout.create).toHaveBeenCalledOnce();
 });
 it('rejects an exhausted retry budget inside the claim transaction without dispatching',async()=>{
  const f=fixture();f.inline.mockRejectedValueOnce(new TypeError('interrupted transport'));await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  spies.rate.mockResolvedValueOnce(false);
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'RATE_LIMITED',status:429});
  expect(f.checkout.updateMany).toHaveBeenCalledOnce();expect(f.checkout.updateMany.mock.invocationCallOrder[0]).toBeLessThan(spies.rate.mock.invocationCallOrder.at(-1)!);expect(f.inline).toHaveBeenCalledOnce();
 });
 it('rejects changed payer details under the original key',async()=>{
  const f=fixture();await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  await expect(createInlineCheckout(f.db,'owner',{...bid,phone:'0911652905'},spies.authorize,f.transport)).rejects.toMatchObject({code:'KEY_REUSED'});expect(f.inline).toHaveBeenCalledOnce();
 });
 it('rejects changed quote pricing before persisting or initiating payment',async()=>{
  const f=fixture();spies.validateBatch.mockResolvedValue({totalCents:20000n,lines});
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'TERMS_CHANGED'});expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('does not persist or dispatch when the locked auction validation finds its deadline passed',async()=>{
  const f=fixture();spies.validateBatch.mockRejectedValueOnce(Object.assign(Error('Auction ended'),{code:'AUCTION_ENDED'}));
  await expect(createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport)).rejects.toMatchObject({code:'AUCTION_ENDED'});
  expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('does not initialize invalid phones or provider-prefix mismatches',async()=>{
  const f=fixture();await expect(createInlineCheckout(f.db,'owner',{...bid,paymentMethod:'mpesa'},spies.authorize,f.transport)).rejects.toMatchObject({code:'INVALID_PHONE'});expect(f.checkout.create).not.toHaveBeenCalled();expect(f.inline).not.toHaveBeenCalled();
 });
 it('recovers the owned key read-only and returns the same not-found result for another account',async()=>{
  const f=fixture();await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect((await findInlineCheckoutByKey(f.db,'owner',key)).id).toBe(f.order()!.id);await expect(findInlineCheckoutByKey(f.db,'other',key)).rejects.toMatchObject({code:'NOT_FOUND'});expect(f.inline).toHaveBeenCalledOnce();
 });
 it('keeps a timed-out initialization attached to its saved original operation',async()=>{
  const f=fixture();f.inline.mockRejectedValueOnce(new TypeError('interrupted transport'));const result=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(result.order).toMatchObject({status:'PENDING',verificationState:'UNAVAILABLE',reason:'PROVIDER_CONFIRMATION_REQUIRED'});expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.order()!.initialization).toHaveProperty('idempotencyKey');expect(f.inline).toHaveBeenCalledOnce();
 });
 it('retries an interrupted initialization using its exact original request without rediscovery or another intent',async()=>{
  const f=fixture();f.inline.mockRejectedValueOnce(new TypeError('interrupted transport'));
  const first=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport),request=f.inline.mock.calls[0][0];
  const recovered=await createInlineCheckout(f.db,'owner',bid,spies.authorize,f.transport);
  expect(recovered.order.id).toBe(first.order.id);expect(recovered.order.status).toBe('AUTH_NEEDED');expect(f.inline).toHaveBeenCalledTimes(2);expect(f.inline.mock.calls[1]).toEqual([request,'recover']);
  expect(f.checkout.create).toHaveBeenCalledOnce();expect(f.transport.methods).toHaveBeenCalledOnce();expect(spies.validateBatch).toHaveBeenCalledOnce();
 });
});
