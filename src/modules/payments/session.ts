import type {ChapaCheckout,Prisma,PrismaClient} from '@prisma/client';
import {createHash,randomUUID} from 'node:crypto';
import {getCountedMiniSession,getMiniSession,localMiniPreview} from '../auth/mini-access';
import {contactBotId} from '../auth/own-contact';
import {runAtomicCashWalletCommand} from '../auctions/wallet-cash-command';
import {limitUserMutation,mutationRateError,PrivateApiError} from '../auth/private-api';
import {measureChapa} from './chapa-timing';
import {prepareAtomicDirectBid} from './chapa-direct-bid-prepare';
import {prepareAtomicDirectTopUp} from './chapa-direct-topup-prepare';
import {authorizeBidBatchQuote,authorizeCurrentDirectCreation,authorizeWalletBatch,type PaymentCreationBinding,type PaymentSessionAuthorizer} from './creation-eligibility';

// The normal mutation quota has already been applied. Lock only the unchanged
// owned checkout, then reserve the same one-per-window early return allowance
// as the transactional fallback. Never hold the lock during provider HTTP.
async function claimWalletReturn(client:PrismaClient,binding:PaymentCreationBinding,order:ChapaCheckout,lease:Date,windowMs:number){
 const key='app:chapa-wallet-return:'+createHash('sha256').update(order.id).digest('hex');
 const [claimed]=await client.$queryRaw<ChapaCheckout[]>`
  WITH eligible AS MATERIALIZED (
   SELECT c.id FROM "ChapaCheckout" c
   JOIN "session" s ON s."userId"=c."userId" JOIN "user" u ON u.id=s."userId"
   JOIN "TelegramOwnContact" contact ON contact."userId"=u.id AND contact."telegramId"=u."telegramId"
   WHERE c.id=${order.id} AND c."userId"=${binding.userId}
    AND s.id=${binding.sessionId} AND s.token=${binding.sessionToken}
    AND s."expiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND s."telegramAuthSource"=${binding.telegramAuthSource}
    AND s."telegramLaunchId"=${binding.telegramId} AND u."telegramId"=s."telegramLaunchId" AND u.role='member'
    AND contact."botId"=${binding.botId} AND contact."revokedAt" IS NULL
    AND NOT EXISTS (SELECT FROM "StaffMember" WHERE "userId"=u.id)
    AND c."flowVersion"=5 AND c."chargeType"='DIRECT' AND c."authType"='USSD'
    AND c."creditJournalId" IS NULL AND c.status=${order.status} AND c."authorizationReference"=${order.authorizationReference}
    AND c."updatedAt"=${order.updatedAt.toISOString()}::timestamp AND c."nextCheckAt"=${order.nextCheckAt.toISOString()}::timestamp
    AND c."verificationSignalVersion"=${order.verificationSignalVersion}
    AND c."expiresAt">clock_timestamp() AT TIME ZONE 'UTC'
    AND (c."leaseUntil" IS NULL OR c."leaseUntil"<=clock_timestamp() AT TIME ZONE 'UTC')
    AND (c."verificationRetryAfter" IS NULL OR c."verificationRetryAfter"<=clock_timestamp() AT TIME ZONE 'UTC')
   FOR UPDATE OF c
  ), reserved AS (
   INSERT INTO "rateLimit" AS r (id,key,count,"lastRequest")
   SELECT ${randomUUID()},${key},1,(extract(epoch FROM clock_timestamp())*1000)::bigint FROM eligible
   ON CONFLICT(key) DO UPDATE SET count=1,"lastRequest"=EXCLUDED."lastRequest"
    WHERE r."lastRequest"<EXCLUDED."lastRequest"-${windowMs}
   RETURNING key
  )
  UPDATE "ChapaCheckout" c SET "leaseUntil"=${lease.toISOString()}::timestamp,attempts=c.attempts+1,"updatedAt"=clock_timestamp() AT TIME ZONE 'UTC'
  FROM eligible,reserved WHERE c.id=eligible.id RETURNING c.*`;
 return claimed??null;
}
export type {PaymentSessionAuthorizer} from './creation-eligibility';

type PaymentIdentity=NonNullable<Awaited<ReturnType<typeof getMiniSession>>>;
async function paymentIdentity(request:Request){
 const current=await measureChapa('auth_session',()=>getMiniSession(request.headers));
 if(!current)throw new PrivateApiError(401,'Sign in through Telegram.');
 return current;
}

// Validate the signed cookie before opening a money transaction. Do not build
// a Better Auth adapter or refresh a session inside that transaction. Instead,
// re-read the authenticated session and its current binding in one DB query.
function paymentSession(request:Request,current:PaymentIdentity,preparation?:{directBidReady:boolean;directTopUpReady:boolean}){
 const preview=current.user.id==='lowin-local-test-user'&&localMiniPreview(request.headers);
 const telegramId=current.telegramId;
 if(!preview&&!telegramId)throw new PrivateApiError(401,'Sign in through Telegram.');
 const botId=preview?null:contactBotId();
 const boundSession=()=>({
  id:current.session.id,token:current.session.token,userId:current.user.id,expiresAt:{gt:new Date()},
  ...(!preview?{telegramLaunchId:telegramId,telegramAuthSource:current.session.telegramAuthSource}:{}),
 }) satisfies Prisma.SessionWhereInput;
 const boundMember={
  telegramId,staffMember:{is:null},ownContact:{is:{telegramId:telegramId!,botId:botId!,revokedAt:null}},
 } satisfies Prisma.UserWhereInput;
 const reauthorize:PaymentSessionAuthorizer=async(tx:Prisma.TransactionClient)=>{
  const valid=await tx.session.findFirst({where:{
   ...boundSession(),...(!preview?{user:{is:boundMember}}:{}),
  },select:{id:true}});
  if(!valid)throw new PrivateApiError(401,'Sign in through Telegram.');
 };
 if(!preview){
  const binding={sessionId:current.session.id,sessionToken:current.session.token,userId:current.user.id,telegramId:telegramId!,telegramAuthSource:current.session.telegramAuthSource,botId:botId!};
  reauthorize.directVerificationFilter=()=>({
   userId:binding.userId,user:{is:{...boundMember,sessions:{some:boundSession()}}},
  });
  reauthorize.claimWalletReturn=(client,order,lease,windowMs)=>claimWalletReturn(client,binding,order,lease,windowMs);
  reauthorize.forCurrentDirectCreate=(tx,userId,key,depositPrincipalCents)=>authorizeCurrentDirectCreation(tx,binding,userId,key,depositPrincipalCents);
  if(preparation?.directBidReady)reauthorize.forCurrentDirectBid=(client,userId,input)=>binding.botId===contactBotId()?prepareAtomicDirectBid(client,binding,userId,input):Promise.resolve(null);
  if(preparation?.directTopUpReady)reauthorize.forCurrentDirectTopUp=(client,userId,input)=>binding.botId===contactBotId()?prepareAtomicDirectTopUp(client,binding,userId,input):Promise.resolve(null);
  reauthorize.forWalletBatch=(tx,userId,key)=>authorizeWalletBatch(tx,binding,userId,key);
  reauthorize.forBidBatchQuote=(tx,userId,key)=>authorizeBidBatchQuote(tx,binding,userId,key);
  reauthorize.forWalletCashCommand=(client,userId,input)=>binding.botId===contactBotId()?runAtomicCashWalletCommand(client,binding,userId,input):Promise.resolve(null);
 }
 return {userId:current.user.id,reauthorize};
}

export async function requirePaymentSession(request:Request){
 const current=await paymentIdentity(request);
 await measureChapa('auth_limit',()=>limitUserMutation(request,current.user.id));
 return paymentSession(request,current);
}

/** Uses the same durable quota and still authorizes again under financial locks. */
export async function requireCountedPaymentSession(request:Request,options:{directKey?:string}={}){
 const result=await measureChapa('auth_session',()=>getCountedMiniSession(request.headers,options));
 if(!result)throw new PrivateApiError(401,'Sign in through Telegram.');
 if(!result.rateAllowed)throw mutationRateError();
 return {...paymentSession(request,result.identity,result),directOriginal:result.directOriginal};
}

/** Overlap only bounded read-only preparation with the unchanged durable quota.
 * A rejected read is captured immediately; it cannot bypass the limiter, mask
 * its error, start a money transaction, or expose data before authorization. */
export async function requirePaymentSessionWithRead<T>(request:Request,read:(userId:string)=>Promise<T>){
 const current=await paymentIdentity(request),session=paymentSession(request,current);
 const prepared=Promise.resolve().then(()=>read(session.userId)).then(value=>({ok:true as const,value}),error=>({ok:false as const,error}));
 await measureChapa('auth_limit',()=>limitUserMutation(request,session.userId));
 const result=await prepared;if(!result.ok)throw result.error;
 return {...session,prepared:result.value};
}
