import {campaignContent,scheduleAutomaticAuctionBroadcasts,scheduleGlobalAlerts,telegramKinds} from './campaigns';
import {Prisma,type Outbox,type PrismaClient} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import {InputFile} from 'grammy';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import sharp from 'sharp';
import {notificationRetired,endingReminders,retiredEndingReminderKinds,retiredPreStartReminderKinds,upcomingPublicationKind,upcomingReminder} from './policy';
import {privateNotificationContent} from './private-content';
import {telegramPhotoFrame} from './telegram-photo-frame';
import {CAMPAIGN_STOPPED,DEADLINE_SUPERSEDED} from './campaign-control';
type DB=Prisma.TransactionClient;
const notificationImage=resolve('public/notification.png');
const preparedPhotos=new Map<string,Promise<Buffer|null>>();

export function telegramCampaignText(kind:string,title:string,body:string,name?:string){
 if(kind==='BROADCAST')return body;
 const greeting=name?`ሰላም ${name}፣\n\n`:'';
 return `${greeting}${title}\n\n${body}`;
}

export async function notificationPhoto(tx:DB,imageId:string|undefined,defaultImagePath=notificationImage){
 if(!imageId)return existsSync(defaultImagePath)?new InputFile(defaultImagePath):null;
 let pending=preparedPhotos.get(imageId);
 if(!pending){
  pending=(async()=>{
   const media=await tx.managedMedia.findUnique({where:{id:imageId},select:{bytes:true}});
   if(!media)return null;
   const frame=await telegramPhotoFrame(sharp(Buffer.from(media.bytes),{limitInputPixels:16_000_000}).rotate().resize(900,900,{fit:'inside',withoutEnlargement:true}).png());
   return frame.data;
  })();
  if(preparedPhotos.size>=10)preparedPhotos.clear();
  preparedPhotos.set(imageId,pending);
 }
 let photo:Buffer|null;try{photo=await pending}catch(error){preparedPhotos.delete(imageId);throw error}
 if(!photo){preparedPhotos.delete(imageId);return null}
 return new InputFile(photo,'notification.png');
}
export async function notificationContent(tx:DB,row:Pick<Outbox,'kind'|'payload'>&Partial<Pick<Outbox,'key'>>){
 if(notificationRetired(row.kind))return null;
 if(['DEPOSIT_CREDITED','BID_ACCEPTED','WINNER_CONGRATULATIONS','AUCTION_FEE_REFUNDED'].includes(row.kind))return privateNotificationContent(tx,row);
 return telegramKinds.includes(row.kind)?campaignContent(tx,row):null;
}
export async function materializeAlert(tx:DB,row:Pick<Outbox,'key'|'kind'|'payload'>&Partial<Pick<Outbox,'testRunId'>>,prepared?:Awaited<ReturnType<typeof notificationContent>>){
 // Manual broadcasts remain Telegram-only. Retired rows stay as durable history.
 if(notificationRetired(row.kind)||row.kind==='BROADCAST')return;
 const content=prepared===undefined?await notificationContent(tx,row):prepared;if(!content)return;
 const preference=await tx.notificationPreference.findUnique({where:{userId:content.userId},select:{inApp:true}});
 if(preference?.inApp===false)return;

 await tx.notificationInbox.upsert({where:{key:row.key},create:{key:row.key,userId:content.userId,kind:content.kind,title:content.title,body:content.body,href:content.href,testRunId:row.testRunId},update:{}});
}
/** The payment transaction already has the receipt. Persist its durable
 * delivery and optional inbox copy together, respecting in-app preferences. */
export async function enqueuePaymentAlert(tx:DB,input:{key:string;kind:'BID_ACCEPTED'|'DEPOSIT_CREDITED';payload:Record<string,string>&{recipientUserId:string}},content:{title:string;body:string;href:string}|null){
 const {key,kind,payload}=input;
 if(!content||notificationRetired(kind)){
  await tx.outbox.create({data:input});
  return;
 }
 await tx.$executeRaw`
  WITH notice AS (
   INSERT INTO "Outbox" (id,key,kind,payload) VALUES (${randomUUID()},${key},${kind},${JSON.stringify(payload)}::jsonb)
   RETURNING key,kind
  )
  INSERT INTO "NotificationInbox" (id,key,"userId",kind,title,body,href)
  SELECT ${randomUUID()},n.key,${payload.recipientUserId},n.kind,${content.title},${content.body},${content.href}
  FROM notice n
  WHERE NOT EXISTS (SELECT 1 FROM "NotificationPreference" WHERE "userId"=${payload.recipientUserId} AND NOT "inApp")
  ON CONFLICT (key) DO NOTHING`;
}
export async function enqueueAlert(tx:DB,input:{key:string;kind:string;auctionId:string;userId:string;bidId?:string;batchId?:string}){
 const auction=await tx.auction.findUnique({where:{id:input.auctionId},select:{testRunId:true}});
 const row=await tx.outbox.create({data:{key:input.key,kind:input.kind,payload:{auctionId:input.auctionId,recipientUserId:input.userId,...(input.bidId?{bidId:input.bidId}:{}),...(input.batchId?{batchId:input.batchId}:{})},testRunId:auction?.testRunId}});
 await materializeAlert(tx,row);return row;
}
export async function scheduleAlerts(client:PrismaClient){
 const [standard,custom]=await Promise.all([scheduleGlobalAlerts(client),scheduleAutomaticAuctionBroadcasts(client)]);
 return standard+custom;
}
export {dispatchOne,dispatchBatch,expandPendingCampaigns} from './dispatch';

const endingKinds=[...endingReminders.map(reminder=>reminder.kind),...retiredEndingReminderKinds];
const promotionKinds=['AUCTION_PUBLISHED',upcomingPublicationKind,upcomingReminder.kind,...retiredPreStartReminderKinds,...endingKinds,'GLOBAL_CAMPAIGN'];
const safeDeleteWindowMs=47*60*60*1000;

async function retireAuctionNotifications(tx:DB,auctionId:string,now:Date,endingOnly:boolean){
 const jobKind=endingOnly
  ?Prisma.sql`(job.kind IN (${Prisma.join(endingKinds)}) OR job.payload->>'automaticPromotion'='true' OR
   (job.kind='GLOBAL_CAMPAIGN' AND (job.payload->>'deliveryKind' IN (${Prisma.join(endingKinds)}) OR job.payload->>'automaticPromotion'='true')))`
   :Prisma.sql`job.kind IN (${Prisma.join(promotionKinds)})`;
 const jobFilter=Prisma.sql`job.payload ? 'auctionId' AND job.payload->>'auctionId'=${auctionId} AND ${jobKind}`;
 const reason=endingOnly?DEADLINE_SUPERSEDED:'AUCTION_RETIRED';
 const retiredAt=Prisma.sql`(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
 const [summary]=await tx.$queryRaw<Array<{matched:number;skipped:number}>>(Prisma.sql`
  WITH jobs AS MATERIALIZED (
   SELECT job.id,job.key,(${endingOnly} AND job.kind='GLOBAL_CAMPAIGN' AND job.payload->>'rootKey'=job.key) AS root
   FROM "Outbox" job WHERE ${jobFilter}
  ), inbox_removed AS (
   DELETE FROM "NotificationInbox" inbox USING jobs WHERE inbox.key=jobs.key
  ), retired AS (
   UPDATE "Outbox" job
   SET state=CASE WHEN job.state='PENDING' AND (job."leaseUntil" IS NULL OR job."leaseUntil"<=${retiredAt}) THEN 'SKIPPED' ELSE job.state END,
       "lastError"=${reason},
       "leaseToken"=CASE WHEN job."leaseUntil" IS NULL OR job."leaseUntil"<=${retiredAt} THEN NULL ELSE job."leaseToken" END,
       "leaseUntil"=CASE WHEN job."leaseUntil"<=${retiredAt} THEN NULL ELSE job."leaseUntil" END
   FROM jobs WHERE job.id=jobs.id AND job."lastError" IS DISTINCT FROM ${CAMPAIGN_STOPPED}
    AND ((job.state='PENDING' AND (job."leaseUntil" IS NULL OR job."leaseUntil"<=${retiredAt}))
      OR (jobs.root AND job.state IN ('PENDING','SENT') AND job."lastError" IS DISTINCT FROM ${reason}))
   RETURNING job.state
  )
  SELECT (SELECT count(*) FROM jobs)::int AS matched,(SELECT count(*) FROM retired WHERE state='SKIPPED')::int AS skipped
 `);
 if(endingOnly&&!summary.matched)return {...summary,telegramDeletesQueued:0,telegramDeletesUnavailable:0};

 // Acknowledge delivered messages in bulk after the send jobs were retired.
 // This stays in the auction transaction so a rollback also rolls back deletion requests.
 const messageFilter=endingOnly
  ?Prisma.sql`message."outboxId" IN (SELECT job.id FROM "Outbox" job WHERE ${jobFilter})`
  :Prisma.sql`message."auctionId"=${auctionId}`;
 const oldestDeletable=Prisma.sql`(${new Date(now.getTime()-safeDeleteWindowMs).toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
 // Let the replacement reminder enter the send queue ahead of the cleanup wave.
 const deleteDue=endingOnly?Prisma.sql`${retiredAt}+interval '20 seconds'`:retiredAt;
 const [deletions]=await tx.$queryRaw<Array<{telegramDeletesQueued:number;telegramDeletesUnavailable:number}>>(Prisma.sql`
  WITH messages AS (
   UPDATE "TelegramMessage" message
   SET "deletionState"=CASE WHEN message."sentAt">${oldestDeletable} THEN 'QUEUED' ELSE 'UNAVAILABLE' END,
       "deletionError"=CASE WHEN message."sentAt">${oldestDeletable} THEN message."deletionError" ELSE 'TELEGRAM_DELETE_WINDOW_EXPIRED' END,
       "deletionRequestedAt"=${retiredAt}
   WHERE ${messageFilter} AND message."deletionState"='DELIVERED'
   RETURNING message.id,message."testRunId",message."deletionState"
  ), queued AS (
   INSERT INTO "Outbox" (id,key,kind,payload,"testRunId","createdAt","nextAttemptAt")
   SELECT gen_random_uuid()::text,'telegram-delete:'||id,'TELEGRAM_DELETE',jsonb_build_object('telegramMessageId',id),"testRunId",${retiredAt},${deleteDue}
   FROM messages WHERE "deletionState"='QUEUED'
   ON CONFLICT (key) DO NOTHING
  )
  SELECT count(*) FILTER (WHERE "deletionState"='QUEUED')::int AS "telegramDeletesQueued",
         count(*) FILTER (WHERE "deletionState"='UNAVAILABLE')::int AS "telegramDeletesUnavailable"
  FROM messages
 `);
 return {...summary,...deletions};
}

export async function retireAuctionPromotions(tx:DB,auctionId:string,now:Date){
 const {skipped,telegramDeletesQueued,telegramDeletesUnavailable}=await retireAuctionNotifications(tx,auctionId,now,false);
 return {pendingSkipped:skipped,telegramDeletesQueued,telegramDeletesUnavailable};
}

export async function retireAuctionEndingAlerts(tx:DB,auctionId:string,now:Date){
 const {matched,telegramDeletesQueued,telegramDeletesUnavailable}=await retireAuctionNotifications(tx,auctionId,now,true);
 return {endingAlertsRetired:matched,telegramDeletesQueued,telegramDeletesUnavailable};
}
