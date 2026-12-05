import {randomUUID} from 'node:crypto';
import type {Prisma,PrismaClient} from '@prisma/client';
import type {Account as AuthAccount,User as AuthUser} from 'better-auth';
import {APIError} from 'better-auth/api';
import {db} from '@/lib/db';
import {attributeNewReferralInTransaction} from '../referrals/service';
import {contactBotId,encryptPhone,normalizePhone,phoneHash} from './own-contact';
import {telegramPhotoUrl} from './telegram-validation';
import {measureTelegramAuth} from './telegram-timing';
import {rememberTelegramReferralFallback} from './telegram-oidc-referral';
import {TELEGRAM_LOGIN_PROVIDER} from './telegram-login';

const issuer='https://oauth.telegram.org';

/** Only pass claims from the upstream plugin's verified OIDC profile mapper.
 * This application policy does not replace its JWT, state, nonce or PKCE checks. */
export type VerifiedTelegramOIDCProfile={
 iss:string;aud:string;sub:string;id?:string|number;name?:string;
 given_name?:string;family_name?:string;preferred_username?:string;
 picture?:string;phone_number?:string;phone_number_verified?:boolean;
};
export type TelegramOIDCOwner={
 kind:'owned';
 account:AuthAccount;
 user:Omit<AuthUser,'email'>&{email:string|null;role:string;telegramId:string;telegramUsername:string|null};
};

function reject(code:'invalid'|'contact_required'|'conflict'):never{
 const message=code==='contact_required'?'Share your phone number to finish signing in.':code==='conflict'?'This Telegram account needs support before it can sign in.':'Telegram identity could not be confirmed.';
 throw new APIError('FORBIDDEN',{code,message});
}

function telegramIdentity(claims:VerifiedTelegramOIDCProfile,clientId:string){
 const telegramId=typeof claims.id==='number'&&Number.isSafeInteger(claims.id)&&claims.id>0?String(claims.id):claims.id;
 if(contactBotId()!==clientId||claims.iss!==issuer||claims.aud!==clientId||typeof telegramId!=='string'||!/^[1-9]\d{0,19}$/.test(telegramId)||typeof claims.sub!=='string'||!claims.sub.trim()||claims.sub.length>200||/[\u0000-\u001f\u007f]/.test(claims.sub))reject('invalid');
 return telegramId;
}

function profileName(claims:VerifiedTelegramOIDCProfile){
 const supplied=(typeof claims.name==='string'?claims.name:'')||[claims.given_name,claims.family_name].filter((value):value is string=>typeof value==='string').join(' ')||(typeof claims.preferred_username==='string'?claims.preferred_username:'')||'LowWin player';
 return supplied.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,200)||'LowWin player';
}

async function readOIDCIdentity(client:Prisma.TransactionClient,telegramId:string,botId:string,subject:string){
 const [row]=await client.$queryRaw<Array<{
  userId:string|null;role:string|null;staffId:string|null;userContactId:string|null;
  canonicalId:string|null;canonicalUserId:string|null;canonicalTelegramId:string|null;
  oidcId:string|null;oidcUserId:string|null;oidcTelegramId:string|null;
  legacyId:string|null;legacyUserId:string|null;legacyTelegramId:string|null;
  contactId:string|null;contactUserId:string|null;revokedAt:Date|null;
  userName:string|null;email:string|null;emailVerified:boolean|null;image:string|null;telegramUsername:string|null;
  userCreatedAt:Date|null;userUpdatedAt:Date|null;oidcCreatedAt:Date|null;oidcUpdatedAt:Date|null;
 }>>`SELECT u.id AS "userId",u.role,m."userId" AS "staffId",uc.id AS "userContactId",
  a.id AS "canonicalId",a."userId" AS "canonicalUserId",a."telegramId" AS "canonicalTelegramId",
  o.id AS "oidcId",o."userId" AS "oidcUserId",o."telegramId" AS "oidcTelegramId",
  l.id AS "legacyId",l."userId" AS "legacyUserId",l."telegramId" AS "legacyTelegramId",
  c.id AS "contactId",c."userId" AS "contactUserId",c."revokedAt",
  u.name AS "userName",u.email,u."emailVerified",u.image,u."telegramUsername",
  u."createdAt" AS "userCreatedAt",u."updatedAt" AS "userUpdatedAt",
  o."createdAt" AS "oidcCreatedAt",o."updatedAt" AS "oidcUpdatedAt"
  FROM (SELECT 1) seed LEFT JOIN "user" u ON u."telegramId"=${telegramId}
  LEFT JOIN "StaffMember" m ON m."userId"=u.id
  LEFT JOIN "TelegramOwnContact" uc ON uc."userId"=u.id
  LEFT JOIN "account" a ON a."providerId"='telegram' AND a."accountId"=${telegramId}
  LEFT JOIN "account" o ON o."providerId"='telegram-oidc' AND o."accountId"=${subject}
  LEFT JOIN "account" l ON l."providerId"='telegram-oidc' AND l."accountId"=${`${botId}:${subject}`}
  LEFT JOIN "TelegramOwnContact" c ON c."botId"=${botId} AND c."telegramId"=${telegramId}`;
 if(!row)reject('invalid');
 const existing=row.userId?{id:row.userId}:null;
 const canonical=row.canonicalId?{userId:row.canonicalUserId,telegramId:row.canonicalTelegramId}:null;
 const oidc=row.oidcId?{userId:row.oidcUserId,telegramId:row.oidcTelegramId}:null;
 const legacy=row.legacyId?{userId:row.legacyUserId,telegramId:row.legacyTelegramId}:null;
 const contact=row.contactId?{id:row.contactId,userId:row.contactUserId,revokedAt:row.revokedAt}:null;
 const accountConflict=[canonical,oidc,legacy].some(account=>account&&(account.userId!==existing?.id||account.telegramId!==null&&account.telegramId!==telegramId));
 const conflicting=Boolean(accountConflict
  ||existing&&(row.role!=='member'||row.staffId||row.userContactId&&row.userContactId!==contact?.id)
  ||contact&&(contact.revokedAt||contact.userId&&contact.userId!==existing?.id));
 // Only hand off an owner when every binding is already valid. The session
 // insert still checks current ownership, role and verified contact.
 let owner:TelegramOIDCOwner|undefined;
 if(!conflicting&&row.userId&&row.role==='member'&&canonical&&row.oidcId&&oidc?.telegramId===telegramId&&contact?.userId===row.userId
    &&row.userName!==null&&row.emailVerified!==null&&row.userCreatedAt&&row.userUpdatedAt&&row.oidcCreatedAt&&row.oidcUpdatedAt){
  owner={
   kind:'owned',
   account:{id:row.oidcId,userId:row.userId,providerId:TELEGRAM_LOGIN_PROVIDER,accountId:subject,createdAt:row.oidcCreatedAt,updatedAt:row.oidcUpdatedAt},
   user:{
    id:row.userId,name:row.userName,email:row.email,emailVerified:row.emailVerified,image:row.image,role:row.role,
    telegramId,telegramUsername:row.telegramUsername,createdAt:row.userCreatedAt,updatedAt:row.userUpdatedAt,
   },
  };
 }
 return {existing,canonical,oidc,contact,conflicting,owner};
}

/** Prepare LowWin's canonical identity before upstream Better Auth looks up the
 * OIDC account. Its original `sub` is the upstream account key. An older
 * bot-prefixed binding is checked and retained without moving accounts.
 *
 * This commits identity/contact policy only. Better Auth remains responsible
 * for the OAuth callback and session issuance after the mapper returns. */
export async function prepareTelegramOIDCIdentity(claims:VerifiedTelegramOIDCProfile,settings:{clientId:string;websiteReferralCode?:string|null},client:PrismaClient=db):Promise<{profile:{name:string;image?:string};owner?:TelegramOIDCOwner}>{
 const telegramId=telegramIdentity(claims,settings.clientId),botId=settings.clientId;
 const name=profileName(claims),image=telegramPhotoUrl(claims.picture),username=typeof claims.preferred_username==='string'&&/^[A-Za-z0-9_]{1,64}$/.test(claims.preferred_username)?claims.preferred_username:null;
 const profile={name,...(image?{image}:{})};
 const current=await measureTelegramAuth('oidc_bound_lookup',()=>readOIDCIdentity(client,telegramId,botId,claims.sub));
 if(current.owner)return {profile,owner:current.owner};

 let consentedPhone:string|null=null;
 if(claims.phone_number_verified===true&&typeof claims.phone_number==='string'){
  try{consentedPhone=normalizePhone(claims.phone_number)}catch{}
 }
 await measureTelegramAuth('oidc_transaction',()=>client.$transaction(async tx=>{
  // Match bot contact registration and Mini App sign-in lock ordering.
  // MATERIALIZED dependencies retain that order in one database round trip.
  // Promise.all inside a transaction still uses one connection sequentially.
  await measureTelegramAuth('oidc_locks',()=>tx.$executeRaw`
   WITH identity_lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(hashtextextended(${`telegram:${telegramId}`},0))),
   contact_lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(hashtextextended(${`own-contact:${botId}:${telegramId}`},0)) FROM identity_lock)
   SELECT pg_advisory_xact_lock(hashtextextended(${`telegram-oidc:${botId}:${claims.sub}`},0)) FROM contact_lock`);
  const {existing,canonical,oidc,contact,conflicting}=await measureTelegramAuth('oidc_lookup',()=>readOIDCIdentity(tx,telegramId,botId,claims.sub));
  if(conflicting)reject('conflict');
  let protectedPhone:{phoneHash:string;phoneCipher:string;lastFour:string}|null=null;
  if(!contact){
   if(!consentedPhone){
    if(!existing)rememberTelegramReferralFallback(settings.websiteReferralCode);
    reject('contact_required');
   }
   const hash=phoneHash(consentedPhone);
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`phone:${hash}`},0))`;
   const owner=await tx.telegramOwnContact.findUnique({where:{phoneHash:hash},select:{telegramId:true,botId:true}});
   if(owner&&(owner.telegramId!==telegramId||owner.botId!==botId))reject('conflict');
   protectedPhone={phoneHash:hash,phoneCipher:encryptPhone(consentedPhone,botId),lastFour:consentedPhone.slice(-4)};
  }
  const user=existing??await tx.user.create({data:{id:randomUUID(),name,image,telegramId,telegramUsername:username,role:'member'},select:{id:true}});
  if(!contact&&protectedPhone)await tx.telegramOwnContact.create({data:{telegramId,botId,userId:user.id,...protectedPhone,verifiedAt:new Date(),sourceUpdateId:null,verificationSource:'TELEGRAM_OIDC',oidcIssuer:issuer,oidcSubject:claims.sub}});
  else if(contact&&!contact.userId)await tx.telegramOwnContact.update({where:{id:contact.id},data:{userId:user.id}});
  const newAccounts:Prisma.AccountCreateManyInput[]=[];
  if(!canonical)newAccounts.push({id:randomUUID(),providerId:'telegram',accountId:telegramId,userId:user.id,telegramId,telegramUsername:username});
  if(!oidc)newAccounts.push({id:randomUUID(),providerId:'telegram-oidc',accountId:claims.sub,userId:user.id,telegramId});
  // The owner and both bindings were checked under the same identity locks.
  // Fail the whole transaction on a conflict instead of skipping either row.
  if(newAccounts.length)await measureTelegramAuth('oidc_bindings',()=>tx.account.createMany({data:newAccounts}));
  await attributeNewReferralInTransaction(tx,user.id,telegramId,{newAccount:!existing,websiteReferralCode:settings.websiteReferralCode});
 },{maxWait:10000,timeout:20000}));
 return {profile};
}
