import {Prisma,type PrismaClient,type Outbox} from '@prisma/client';
import {demoBidAllowed} from '../auctions/bids';
import {stagingDemoEnabled} from '../auctions/staging-demo';
import {formatEtb} from '@/lib/money';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {auctionMaintenanceHalted,lockAuctionMaintenance,readAuctionMaintenance} from '../auctions/maintenance';
import {broadcastMiniAppPath,broadcastButtonLabel} from '@/lib/broadcast-link';
import {resultRecipientIds} from './result-audience';
import {promotionNow,readAuctionPromotion,auctionPromotionIssue} from './auction-promotion';
import {auctionOpeningScanGraceMs,endingReminders,endingReminder,endingReminderCurrent,isAutomaticAuctionPromotionKind,notificationRetired,upcomingPublicationKind,upcomingReminder,upcomingReminderCurrent} from './policy';
import {auctionPromotionText} from './amharic-copy';
import {AUTOMATIC_PROMOTION_EXPIRED,DEADLINE_SUPERSEDED,campaignLockKey,campaignRootKey,campaignRetirement} from './campaign-control';
import {automaticBroadcastLifetimeMs,dueAuctionBroadcastMinute} from './auction-broadcast-schedule';

type Tx=Prisma.TransactionClient;
export const telegramKinds=['AUCTION_PUBLISHED',upcomingPublicationKind,upcomingReminder.kind,...endingReminders.map(r=>r.kind),'AUCTION_ENDED','DEPOSIT_CREDITED','BROADCAST'];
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
      NULL::timestamp AS "scheduledStartAt",a."endsAt" AS "scheduledEndsAt"
    FROM available a JOIN (VALUES ${endingWindows}) r(kind,prefix,minimum,maximum)
      ON a."endsAt">a.now+r.minimum*INTERVAL '1 millisecond' AND a."endsAt"<=a.now+r.maximum*INTERVAL '1 millisecond'
    WHERE a."startsAt"<=a.now
    UNION ALL
    SELECT a.id,a.now,a."autoPlanVersion",'AUCTION_PUBLISHED','global:published:'||a.id,NULL::timestamp,NULL::timestamp
    FROM available a JOIN "Category" pc ON pc.id=a."productCategoryId" AND pc.visible
    LEFT JOIN "Category" ac ON ac.id=a."categoryId"
    WHERE a."publishedAt"<a."startsAt" AND a."startsAt"<=a.now
      AND a."startsAt">a.now-${auctionOpeningScanGraceMs}*INTERVAL '1 millisecond'
      AND a."endsAt">a.now AND a.slug IS NOT NULL AND a."publicCode">0
      AND COALESCE(ac.visible,true)
    UNION ALL
    SELECT a.id,a.now,a."autoPlanVersion",${upcomingReminder.kind}::text,${upcomingReminder.keyPrefix}||a.id,a."startsAt",NULL::timestamp
    FROM available a JOIN "Category" pc ON pc.id=a."productCategoryId" AND pc.visible
    LEFT JOIN "Category" ac ON ac.id=a."categoryId"
    WHERE NOT a."isDemo" AND a."endsAt">a."startsAt" AND a.slug IS NOT NULL AND a."publicCode">0
      AND COALESCE(ac.visible,true)
      AND a."startsAt"<=a.now+${upcomingReminder.leadMs}*INTERVAL '1 millisecond'
      AND a."startsAt">a.now+${upcomingReminder.leadMs-upcomingReminder.scanGraceMs}*INTERVAL '1 millisecond'
      AND a."publishedAt"<=a."startsAt"-${upcomingReminder.leadMs}*INTERVAL '1 millisecond'
      AND NOT (
       a."publishedAt">=a."startsAt"-${upcomingReminder.leadMs+upcomingReminder.scanGraceMs}*INTERVAL '1 millisecond'
       AND EXISTS(SELECT 1 FROM "Outbox" o WHERE o.key='global:upcoming-published:'||a.id)
      )
   )
   INSERT INTO "Outbox" (id,key,kind,payload,"createdAt","nextAttemptAt")
   SELECT gen_random_uuid()::text,due.key,'GLOBAL_CAMPAIGN',jsonb_strip_nulls(jsonb_build_object(
    'auctionId',due.id,'deliveryKind',due.kind,'rootKey',due.key,'autoPlanVersion',due."autoPlanVersion",
    'audienceBefore',to_char(due.now,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scheduledStartAt',to_char(due."scheduledStartAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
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

/** Queue a due per-auction promotion as a durable Telegram campaign root. */
export async function scheduleAutomaticAuctionBroadcasts(client:PrismaClient){
 return client.$transaction(async tx=>{
  await lockAuctionMaintenance(tx);
  if((await readAuctionMaintenance(tx)).halted)return 0;
  const [scheduler]=await tx.$queryRaw<{locked:boolean}[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('lowwin:automatic-broadcast-scan',0)) AS locked`;
  if(!scheduler?.locked)return 0;
  const now=await promotionNow(tx);
  const where:Prisma.AuctionBroadcastPlanWhereInput={
   enabled:true,enabledAt:{not:null},
   OR:[{intervalMinutes:{not:null}},{dailyTimes:{isEmpty:false}}],
   auction:{is:{status:{in:['LIVE','SCHEDULED']},publishedAt:{not:null},endsAt:{gt:now},isDemo:false,testRunId:null,settlement:{is:null},result:{is:null}}},
  };
  let queued=0,cursor:string|undefined;
  for(;;){
   const plans=await tx.auctionBroadcastPlan.findMany({
    where:cursor?{...where,auctionId:{gt:cursor}}:where,
    select:{auctionId:true,enabled:true,intervalMinutes:true,dailyTimes:true,version:true,enabledAt:true},
    orderBy:{auctionId:'asc'},take:250,
   });
   if(!plans.length)break;
   cursor=plans.at(-1)!.auctionId;
   const due:{plan:(typeof plans)[number];scheduledAt:Date;key:string}[]=[];
   for(const plan of plans){
    const scheduledAt=dueAuctionBroadcastMinute(plan,now);
    if(!scheduledAt)continue;
    const key=`auto-auction-broadcast:${plan.auctionId}:v${plan.version}:${scheduledAt.toISOString()}`;
    due.push({plan,scheduledAt,key});
   }
   if(due.length){
    const existing=new Set((await tx.outbox.findMany({where:{key:{in:due.map(item=>item.key)}},select:{key:true}})).map(row=>row.key));
    const versions=Prisma.join(due.map(({plan})=>Prisma.sql`(${plan.auctionId}::text,${String(plan.version)}::text)`));
    // A slow fan-out stays one campaign per auction. Stale or disabled plans
    // never hold up the current version, and this check stays one DB round trip.
    const activeRows=await tx.$queryRaw<{auctionId:string;version:string}[]>`
     SELECT DISTINCT root.payload->>'auctionId' AS "auctionId",root.payload->>'autoPlanVersion' AS version
     FROM "Outbox" root
     WHERE root.kind='GLOBAL_CAMPAIGN' AND root.payload->>'rootKey'=root.key
      AND root.payload->>'automaticPromotion'='true'
      AND (root.payload->>'auctionId',root.payload->>'autoPlanVersion') IN (VALUES ${versions})
      AND root."createdAt">=(${new Date(now.getTime()-automaticBroadcastLifetimeMs).toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND COALESCE(root."lastError",'') NOT IN ('CAMPAIGN_STOPPED','SUPERSEDED_BY_DEADLINE_CHANGE','AUTOMATIC_PROMOTION_EXPIRED')
      AND (root.state='PENDING' OR root.state='SENT' AND EXISTS (
       SELECT 1 FROM "Outbox" delivery WHERE delivery.payload->>'rootKey'=root.key
        AND delivery."testRunId" IS NULL AND delivery.state='PENDING'))`;
    const active=new Set(activeRows.map(row=>`${row.auctionId}:${row.version}`));
    const candidates=due.filter(({plan,key})=>!existing.has(key)&&!active.has(`${plan.auctionId}:${plan.version}`));
    if(!candidates.length){if(plans.length<250)break;continue}
    const auctions=await tx.auction.findMany({
     where:{id:{in:candidates.map(({plan})=>plan.auctionId)}},
     select:{id:true,slug:true,publicCode:true,status:true,startsAt:true,endsAt:true,publishedAt:true,isDemo:true,testRunId:true,presentation:true,category:{select:{visible:true}},settlement:{select:{id:true}},result:{select:{id:true}},product:{select:{title:true,titleAm:true,visible:true,category:{select:{visible:true}},images:{orderBy:{sortOrder:'asc'},take:1,select:{path:true}}}}},
    });
    const auctionById=new Map(auctions.map(auction=>[auction.id,auction]));
    const campaigns:Prisma.OutboxCreateManyInput[]=[];
    for(const {plan,scheduledAt,key} of candidates){
     const auction=auctionById.get(plan.auctionId);
     if(auctionPromotionIssue(auction??null,now)||!auction?.startsAt||!auction.endsAt)continue;
     const presentation=auction.presentation as {titleAm?:unknown}|null;
     const title=promotionTitle(presentation?.titleAm)||promotionTitle(auction.product?.titleAm)||'LowWin';
     const imagePath=auctionNotificationImagePath(auction.presentation,auction.product?.images[0]?.path);
     const upcoming=auction.startsAt>now;
     const target=upcoming?auction.startsAt:auction.endsAt;
     const href=`/auctions/${auction.slug}`;
     const buttonLabel='View auction';
     const body=auctionPromotionText(title,target,now,upcoming?'starts':'ends');
     const payload:CampaignPayload={
      auctionId:plan.auctionId,body,promotionTitle:title,...(imagePath?{imagePath}:{}),href,buttonLabel,telegramOnly:true,
      automaticPromotion:true,planVersion:plan.version,
      scheduledEndsAt:auction.endsAt.toISOString(),
      scheduledExpiresAt:new Date(scheduledAt.getTime()+automaticBroadcastLifetimeMs).toISOString(),
      autoPlanVersion:plan.version,deliveryKind:'BROADCAST',audienceBefore:now.toISOString(),rootKey:key,
     };
     campaigns.push({key,kind:'GLOBAL_CAMPAIGN',payload:payload as Prisma.InputJsonObject});
    }
    if(campaigns.length)queued+=(await tx.outbox.createMany({data:campaigns,skipDuplicates:true})).count;
   }
   if(plans.length<250)break;
  }
  return queued;
 },{maxWait:5000,timeout:30000});
}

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
  // Publication freezes the product image in its durable root intent. Later
  // Winners-only banners/photos neither change queued messages nor resend them.
  if(p.imagePath!==undefined){base.imagePath=auctionNotificationImagePath({images:[{path:p.imagePath}]});base.imageId=auctionNotificationImageId({images:[{path:p.imagePath}]})}
  if(settlement.outcome==='CANCELLED'){
   const title=prefix+'ጨረታው ተሰርዟል / Auction cancelled',body=`የ${shortItem} ጨረታ ተሰርዟል። የተከፈሉ ክፍያዎች መመለሻ ሁኔታን በዋሌትዎ ይመልከቱ።\nThis auction was cancelled. Check your wallet for the committed refund status.`;
   return {...base,title,body,telegramCaption:`${title}\n\n${body}`,buttonLabel:'ዝርዝሩን ይመልከቱ',href:`/auctions/${a.slug}`};
  }
  const heading=prefix+'ጨረታው ተጠናቋል',body=`የ${shortItem} ጨረታ ተጠናቋል። ውጤቱን ለማየት ከታች ይጫኑ።`;
  return {...base,title:heading,body,telegramCaption:`${heading}\n\n${body}`,buttonLabel:'ውጤቱን ይመልከቱ',href:`/winners/${a.publicCode}`};
 }
 if(!['LIVE','SCHEDULED'].includes(a.status)||!a.product?.visible||!a.endsAt||a.endsAt<=now)return null;
 if(row.kind===upcomingPublicationKind||row.kind===upcomingReminder.kind){
  if(a.isDemo||a.settlement||!a.publicCode||!a.startsAt||a.startsAt<=now||a.endsAt<=a.startsAt||a.category?.visible===false||a.product.category?.visible===false)return null;
  const reminder=row.kind===upcomingReminder.kind;
  if(reminder?!upcomingReminderCurrent(a.startsAt,a.publishedAt,p.scheduledStartAt,now):a.startsAt.getTime()-a.publishedAt.getTime()<upcomingReminder.leadMs)return null;
  const title=reminder?'ጨረታው ሊጀምር ከ1 ቀን ያነሰ ጊዜ ቀርቷል':'አዲስ መጪ ጨረታ';
  const body=`${shortItem}\nየመክፈቻ ጊዜ፦ ${formatAddisTimestamp(a.startsAt,'am-ET')}`;
  return {...base,...action,title,body,telegramCaption:`⏰ ${title}\n\n${body}`};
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
