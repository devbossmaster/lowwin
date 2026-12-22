import {Prisma,type PrismaClient,type Outbox} from '@prisma/client';
import {demoBidAllowed} from '../auctions/bids';
import {stagingDemoEnabled} from '../auctions/staging-demo';
import {formatEtb} from '@/lib/money';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {auctionMaintenanceHalted,lockAuctionMaintenance,readAuctionMaintenance} from '../auctions/maintenance';
import {broadcastMiniAppPath,broadcastButtonLabel} from '@/lib/broadcast-link';
import {resultRecipientIds} from './result-audience';
import {promotionNow,readAuctionPromotion,auctionPromotionIssue} from './auction-promotion';
import {endingReminders,endingReminder,endingReminderCurrent,isAutomaticAuctionPromotionKind,notificationRetired,upcomingPublicationKind} from './policy';
import {auctionPromotionText} from './amharic-copy';
import {AUTOMATIC_PROMOTION_EXPIRED,DEADLINE_SUPERSEDED,campaignLockKey,campaignRootKey,campaignRetirement} from './campaign-control';
import {automaticBroadcastLifetimeMs} from './auction-broadcast-schedule';

type Tx=Prisma.TransactionClient;
export const telegramKinds=['AUCTION_PUBLISHED',upcomingPublicationKind,...endingReminders.map(r=>r.kind),'AUCTION_ENDED','DEPOSIT_CREDITED','BROADCAST'];
/** Only a published product's own local image may accompany its auction alert. */
export function auctionNotificationImagePath(presentation:unknown,productPath?:string){
 const image=typeof presentation==='object'&&presentation!==null&&'images' in presentation&&Array.isArray(presentation.images)?presentation.images[0]:null;
 const path=typeof image?.path==='string'?image.path:productPath;
 if(!path||path.includes('..'))return undefined;
 return /^\/api\/media\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(path)||/^\/(?:images|products)\/[A-Za-z0-9/_-]+\.(?:webp|png|jpe?g)$/i.test(path)?path:undefined;
}
export function auctionNotificationImageId(presentation:unknown,productPath?:string){
 return /^\/api\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(auctionNotificationImagePath(presentation,productPath)??'')?.[1];
}
export type CampaignPayload={auctionId?:string;settlementId?:string;recipientUserId?:string;intentId?:string;body?:string;promotionTitle?:string;imageId?:string;imagePath?:string;href?:string;buttonLabel?:string;telegramOnly?:boolean;parentCampaignId?:string;cursor?:string;audienceBefore?:string;rootKey?:string;deliveryKind?:string;scheduledStartAt?:string;scheduledEndsAt?:string;scheduledExpiresAt?:string;automaticPromotion?:boolean;planVersion?:number;autoPlanVersion?:number};
export async function queueGlobal(tx:Tx,key:string,kind:string,payload:CampaignPayload){
 const now=await promotionNow(tx);
 const auction=payload.auctionId?await tx.auction.findUnique({where:{id:payload.auctionId},select:{testRunId:true,broadcastPlan:{select:{version:true}}}}):null;
 const automatic=payload.automaticPromotion===true||isAutomaticAuctionPromotionKind(kind);
 const autoPlanVersion=automatic?(payload.planVersion??auction?.broadcastPlan?.version??0):undefined;
 return tx.outbox.upsert({where:{key},create:{key,kind:'GLOBAL_CAMPAIGN',payload:{...payload,...(autoPlanVersion===undefined?{}:{autoPlanVersion}),deliveryKind:kind,audienceBefore:now.toISOString(),rootKey:key},...(auction?.testRunId?{testRun:{connect:{id:auction.testRunId}}}:{})},update:{}});
}
/** Each immutable batch records its cursor in a NEW intent. Recipients are
 * bounded by the event time; retrying a page cannot add duplicate deliveries. */
export async function expandCampaign(tx:Tx,row:Outbox,campaignLockHeld=false){
 const p=row.payload as CampaignPayload;
 async function skip(reason:string){
  await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:reason}});
  return 0;
 }
 if(p.automaticPromotion===true&&p.deliveryKind==='BROADCAST')return skip('AUTOMATIC_PROMOTION_RETIRED');
 if(notificationRetired(p.deliveryKind??row.kind)){await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:'NOTIFICATION_RETIRED'}});return 0}
 const deliveryKind=p.deliveryKind??row.kind;
 if(p.automaticPromotion){
  const expiry=p.scheduledExpiresAt?Date.parse(p.scheduledExpiresAt):Date.parse(p.audienceBefore??row.createdAt.toISOString())+automaticBroadcastLifetimeMs;
  if(expiry<=(await promotionNow(tx)).getTime())return skip(AUTOMATIC_PROMOTION_EXPIRED);
 }
 if(p.auctionId&&p.scheduledEndsAt){
  const auction=await tx.auction.findUnique({where:{id:p.auctionId},select:{endsAt:true}});
  if(auction?.endsAt?.toISOString()!==p.scheduledEndsAt)return skip(DEADLINE_SUPERSEDED);
 }
 if(p.auctionId&&(p.automaticPromotion===true||isAutomaticAuctionPromotionKind(deliveryKind))){
  const plan=await tx.auctionBroadcastPlan.findUnique({where:{auctionId:p.auctionId},select:{enabled:true,version:true}});
  if((plan&&!plan.enabled)||(p.automaticPromotion===true&&((plan&&plan.version!==(p.autoPlanVersion??0))||(!plan&&(p.autoPlanVersion??0)!==0)))){
   await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:'AUTOMATIC_PROMOTION_DISABLED'}});return 0;
  }
 }
 let rootKey=p.rootKey??row.key,before=new Date(p.audienceBefore??row.createdAt.toISOString()),resultSettlementId:string|undefined;
 const campaignKey=campaignRootKey(row);
 if(campaignKey){
  if(!campaignLockHeld)await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${campaignLockKey(campaignKey)},0))`;
  const reason=await campaignRetirement(tx,campaignKey);
  if(reason)return skip(reason);
 }
 if(p.deliveryKind==='BROADCAST'&&p.auctionId&&(await readAuctionPromotion(tx,p.auctionId)).issue){await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:'AUCTION_RETIRED'}});return 0}
 // Publication is the authority for every outcome. Canonical settlement keys
 // prevent duplicate logical announcements from legacy/retried root intents.
 if(row.kind==='AUCTION_FINALIZED'||p.deliveryKind==='AUCTION_ENDED'){
  const settlement=p.auctionId?await tx.auctionSettlement.findUnique({where:{auctionId:p.auctionId},select:{id:true,outcome:true,publication:{select:{publishedAt:true}}}}):null;
  if(!settlement?.publication||p.settlementId&&p.settlementId!==settlement.id||row.settlementId&&row.settlementId!==settlement.id){await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:'RESULT_NOT_PUBLISHED'}});return 0}
  if(settlement.outcome==='CANCELLED')return skip('CANCELLATION_NOTICE_RETIRED');
  rootKey=`settlement:${settlement.id}:ended`;resultSettlementId=settlement.id;before=settlement.publication.publishedAt;
 }
 // Only reachable non-staff recipients enter fan-out. A later block or role
 // change is rechecked again immediately before the external delivery.
 const users=await resultRecipientIds(tx,before,p.cursor);
 const kind=row.kind==='AUCTION_FINALIZED'?'AUCTION_ENDED':p.deliveryKind;
 if(!kind||!telegramKinds.includes(kind))throw Error('Unknown campaign kind');
 const {cursor:_cursor,audienceBefore:_before,rootKey:_root,deliveryKind:_kind,...content}=p;
 if(users.length)await tx.outbox.createMany({data:users.map(user=>({key:`${rootKey}:user:${user.id}`,kind,payload:{...content,...(resultSettlementId?{settlementId:resultSettlementId}:{}),rootKey,recipientUserId:user.id},settlementId:resultSettlementId,testRunId:row.testRunId})),skipDuplicates:true});
 if(users.length===250){const cursor=users.at(-1)!.id;await tx.outbox.upsert({where:{key:`${rootKey}:after:${cursor}`},create:{key:`${rootKey}:after:${cursor}`,kind:'GLOBAL_CAMPAIGN',payload:{...p,...(resultSettlementId?{settlementId:resultSettlementId}:{}),deliveryKind:kind,rootKey,audienceBefore:before.toISOString(),cursor},settlementId:resultSettlementId,testRunId:row.testRunId},update:{}})}
 await tx.outbox.update({where:{id:row.id},data:{state:'SENT',sentAt:new Date()}});
 return users.length;
}
const reminderWindows=(reminders:readonly {kind:string;key:string;minMs:number;maxMs:number}[])=>Prisma.join(reminders.map(reminder=>
 Prisma.sql`(${reminder.kind}::text,${reminder.key}::text,${reminder.minMs}::bigint,${reminder.maxMs}::bigint)`));
const endingWindows=reminderWindows(endingReminders);

export async function scheduleGlobalAlerts(client:PrismaClient){
 return client.$transaction(async tx=>{
  // Take the shared maintenance barrier first so the scan observes any halt
  // that committed while the worker waited for the lock.
  await lockAuctionMaintenance(tx);
  return tx.$executeRaw`
   WITH stamp AS MATERIALIZED (
    SELECT date_trunc('milliseconds',clock_timestamp() AT TIME ZONE 'UTC') AS now
    WHERE NOT ${auctionMaintenanceHalted}
   ), available AS NOT MATERIALIZED (
    SELECT a.id,a."startsAt",a."endsAt",a."publishedAt",a."controlVersion",a.slug,a."publicCode",a."categoryId",a."isDemo",p."categoryId" AS "productCategoryId",COALESCE(plan.version,0) AS "autoPlanVersion",stamp.now
    FROM stamp JOIN "Auction" a ON a."publishedAt"<=stamp.now
    JOIN "Product" p ON p.id=a."productId" AND p.visible
    LEFT JOIN "AuctionBroadcastPlan" plan ON plan."auctionId"=a.id
    WHERE a.status IN ('LIVE','SCHEDULED') AND a."testRunId" IS NULL
     AND COALESCE(plan.enabled,true)
     AND (NOT a."isDemo" OR (a."isSettlementFixture" AND ${demoBidAllowed()||stagingDemoEnabled()}))
     AND NOT EXISTS(SELECT 1 FROM "AuctionSettlement" s WHERE s."auctionId"=a.id)
     AND NOT EXISTS(SELECT 1 FROM "PublicAuctionResult" r WHERE r."auctionId"=a.id)
   ), due AS (
    SELECT a.id,a.now,a."autoPlanVersion",r.kind,'global:'||r.prefix||':'||a.id||':v'||a."controlVersion" AS key,
      a."endsAt" AS "scheduledEndsAt"
    FROM available a JOIN (VALUES ${endingWindows}) r(kind,prefix,minimum,maximum)
      ON a."endsAt">a.now+r.minimum*INTERVAL '1 millisecond' AND a."endsAt"<=a.now+r.maximum*INTERVAL '1 millisecond'
    WHERE a."startsAt"<=a.now
   )
   INSERT INTO "Outbox" (id,key,kind,payload,"createdAt","nextAttemptAt")
   SELECT gen_random_uuid()::text,due.key,'GLOBAL_CAMPAIGN',jsonb_strip_nulls(jsonb_build_object(
    'auctionId',due.id,'deliveryKind',due.kind,'rootKey',due.key,'autoPlanVersion',due."autoPlanVersion",
    'audienceBefore',to_char(due.now,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scheduledEndsAt',to_char(due."scheduledEndsAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
   )),due.now,due.now
   FROM due WHERE NOT EXISTS(SELECT 1 FROM "Outbox" existing WHERE existing.key=due.key)
   ORDER BY due.key ON CONFLICT (key) DO NOTHING
  `;
 },{maxWait:5000,timeout:30000});
}

function promotionTitle(value:unknown){
 if(typeof value!=='string')return '';
 const title=value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120);
 return /\p{Script=Ethiopic}/u.test(title)?title:'';
}

/** Automatic auction notices use only the publication and closing-window policy. */

export async function campaignContent(tx:Tx,row:Pick<Outbox,'kind'|'payload'>){
 const p=row.payload as CampaignPayload;if(!p.recipientUserId||!telegramKinds.includes(row.kind))return null;
 const base={userId:p.recipientUserId,kind:row.kind,imageId:undefined as string|undefined,imagePath:undefined as string|undefined,fallbackImagePath:undefined as string|undefined};
 if(row.kind==='BROADCAST'){
  if(!p.body||!p.href)return null;
  let body=p.body;
  let preparedSchedule:{startsAt:string;endsAt:string}|undefined;
  // A product promotion must still refer to a visible, published auction.
  if(p.auctionId){
   const promotion=await readAuctionPromotion(tx,p.auctionId);
   const auction=promotion.auction;
   if(promotion.issue||!auction?.startsAt||!auction.endsAt)return null;
   if(p.promotionTitle){
    const upcoming=auction.startsAt>promotion.now;
    body=auctionPromotionText(p.promotionTitle,upcoming?auction.startsAt:auction.endsAt,promotion.now,upcoming?'starts':'ends');
    if(p.automaticPromotion)preparedSchedule={startsAt:auction.startsAt.toISOString(),endsAt:auction.endsAt.toISOString()};
   }
  }
  let href:string,buttonLabel:string;try{href=broadcastMiniAppPath(p.href);buttonLabel=broadcastButtonLabel(p.buttonLabel)}catch{return null}
  return {...base,title:'የLowWin መረጃ',body,href,imageId:p.imageId,imagePath:p.imagePath,buttonLabel,preparedSchedule};
 }
 if(row.kind==='DEPOSIT_CREDITED'){
  if(!p.intentId)return null;
  const t=await tx.topUpIntent.findUnique({where:{id:p.intentId},select:{userId:true,status:true,points:true,provider:true}});
  if(!t||t.userId!==p.recipientUserId||t.status!=='CREDITED')return null;
  if(t.provider==='ADMIN_CREDIT')return {...base,title:'ገንዘብ ተጨምሯል',body:`የLowWin አስተዳዳሪ ${formatEtb(t.points)} ወደ ዋሌትዎ ጨምሯል።`,href:'/wallet',buttonLabel:'ዋሌቴን ይመልከቱ'};
  return {...base,title:'ገንዘቡ ገብቷል',body:`${formatEtb(t.points)} ወደ ዋሌትዎ ገብቷል።`,href:'/wallet',buttonLabel:'ዋሌቴን ይመልከቱ'};
 }
 if(!p.auctionId)return null;
 const a=await tx.auction.findUnique({where:{id:p.auctionId},select:{slug:true,publicCode:true,publishedAt:true,startsAt:true,endsAt:true,status:true,isDemo:true,isSettlementFixture:true,testRunId:true,presentation:true,category:{select:{visible:true}},product:{select:{title:true,titleAm:true,visible:true,category:{select:{visible:true}},images:{orderBy:{sortOrder:'asc'},take:1,select:{path:true}}}},result:{select:{id:true}},settlement:{select:{id:true,outcome:true,completedAt:true,publication:{select:{publishedAt:true}}}}}});
 if(!a?.publishedAt||!a.slug||a.result||a.testRunId||a.isDemo&&(!a.isSettlementFixture||!(demoBidAllowed()||stagingDemoEnabled())))return null;
 const now=await promotionNow(tx);
 if(a.publishedAt>now)return null;
 const presentation=a.presentation as {title?:unknown;titleAm?:unknown;images?:{path?:unknown}[]}|null;
 const title=typeof presentation?.titleAm==='string'&&presentation.titleAm.trim()?presentation.titleAm:a.product?.titleAm|| (typeof presentation?.title==='string'?presentation.title:a.product?.title);
 base.imagePath=auctionNotificationImagePath(presentation,a.product?.images?.[0]?.path);
 base.imageId=auctionNotificationImageId(presentation,a.product?.images?.[0]?.path);
 const prefix=a.isDemo?'ማሳያ · ':'',shortItem=(title??'ጨረታ').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,120);
 const action={buttonLabel:'ጨረታውን ይመልከቱ',href:`/auctions/${a.slug}`};
 if(row.kind==='AUCTION_ENDED'){
  const settlement=a.settlement;
  if(!settlement?.publication||settlement.publication.publishedAt>now||settlement.completedAt>now||!a.endsAt||a.endsAt>now||!['CLOSED','CANCELLED'].includes(a.status)||p.settlementId&&p.settlementId!==settlement.id||a.publicCode===null)return null;
  if(settlement.outcome==='CANCELLED')return null;
  // Publication freezes the product image in its durable root intent. Later
  // Winners-only banners/photos neither change queued messages nor resend them.
  if(p.imagePath!==undefined){base.imagePath=auctionNotificationImagePath({images:[{path:p.imagePath}]});base.imageId=auctionNotificationImageId({images:[{path:p.imagePath}]})}
  const heading=prefix+'ጨረታው ተጠናቋል',body=`የ${shortItem} ጨረታ ተጠናቋል። ውጤቱን ለማየት ከታች ይጫኑ።`;
  return {...base,title:heading,body,telegramCaption:`${heading}\n\n${body}`,buttonLabel:'ውጤቱን ይመልከቱ',href:`/winners/${a.publicCode}`};
 }
 if(!['LIVE','SCHEDULED'].includes(a.status)||!a.product?.visible||!a.endsAt||a.endsAt<=now)return null;
 if(row.kind===upcomingPublicationKind){
  if(a.isDemo||a.settlement||!a.publicCode||!a.startsAt||a.endsAt<=a.startsAt||a.category?.visible===false||a.product.category?.visible===false)return null;
  const upcoming=a.startsAt>now,title=upcoming?'አዲስ መጪ ጨረታ':'🔥 አዲስ ጨረታ ተጀምሯል';
  const body=upcoming?`${shortItem}\nየመክፈቻ ጊዜ፦ ${formatAddisTimestamp(a.startsAt,'am-ET')}`:`${shortItem}\nዕቃውንና የጨረታውን ውሎች ይመልከቱ።`;
  return {...base,...action,title,body,telegramCaption:`${upcoming?'⏰ ':'🔥 '}${title}\n\n${body}`};
 }
 const reminder=endingReminder(row.kind);
 if(reminder){
  if(a.settlement||!a.startsAt||a.startsAt>now||!endingReminderCurrent(row.kind,a.endsAt,now))return null;
  const title=`${prefix}ጨረታው ሊያበቃ ከ${reminder.thresholdAm} ያነሰ ጊዜ ቀርቷል`;
  const body=shortItem;
  return {...base,...action,title,body,telegramCaption:`⌛ ${title}\n\n${body}`};
 }
 if(row.kind==='AUCTION_PUBLISHED'){
  if(a.settlement||!a.startsAt||a.startsAt>now||a.category?.visible===false||a.product.category?.visible===false)return null;
  return {...base,...action,title:prefix+'🔥 አዲስ ጨረታ ተጀምሯል',body:`${shortItem}\nዕቃውንና የጨረታውን ውሎች ይመልከቱ።`,telegramCaption:`🔥 ${prefix}አዲስ ጨረታ ተጀምሯል\n\nሰላም {name}፣\n${shortItem}\nጨረታውን ለመቀላቀል ከታች ይጫኑ።`};
 }
 return null;
}
