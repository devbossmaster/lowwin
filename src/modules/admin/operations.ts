import {readOverview,readOverviewSummary,readOverviewAuctions,readOverviewLifetime,auctionList,displayAuctionStatus} from './workspace-read';
import {queueGlobal} from '../notifications/campaigns';
import {upcomingPublicationKind,upcomingReminder} from '../notifications/policy';
import {RULE_V5,V5_MAX_BID_NUMBER,V5_MAX_DISTINCT_BIDS,V5_NUMBER_TERMS,V2_MIN_PARTICIPANTS,V5_WINNER_TERMS,V5_CANCELLATION_TERMS,isSubmissionFeeOnly} from '../auctions/rules';
import { randomUUID } from 'node:crypto';
import { Prisma,type PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import {WINNER_IMAGE_HEIGHT,WINNER_IMAGE_WIDTH} from '@/lib/winner-image';
import { z } from 'zod';
import {opsRead,sectionPermission,pageInput} from './ops';
import {assertPermission,permissions,type StaffRole} from './permissions';
import { requireAdmin } from './boundary';
import { AdminError } from './errors';
import { digest } from './crypto';
import { cancelAuctionInTransaction } from '../auctions/settlement';
import { demoBidAllowed } from '../auctions/bids';
import { reconcile } from '../wallet/ledger';
import {clearPublicDataCache} from '../cache/public-data';
import {retireAuctionEndingAlerts,retireAuctionPromotions} from '../notifications/service';
import {workspaceRead} from './workspace';
import {experienceSchema,legalSchema} from './content-schema';
import {lockAuctionMaintenance,readAuctionMaintenance,sharedAuctionMaintenanceLock} from '../auctions/maintenance';
import {defaultHomeCopy} from '@/components/home-copy';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {measureAdmin} from './timing';
import {bidNumbersPublished} from './bid-publication';
import {lockHomeOrder,maxHomeOrder,moveHomeOrderOccupants} from './home-order';

const id=z.string().uuid(),key=z.string().uuid(),version=z.number().int().min(0),text=(n:number)=>z.string().trim().min(1).max(n);
const points=z.string().regex(/^(0|[1-9]\d{0,8})(?:\.\d{1,2})?$/),localized=(n:number)=>z.string().trim().max(n).optional().default('');
const homeOrder=z.number().int().min(1).max(maxHomeOrder).nullable();
export const draftBodySchema=z.object({productId:id,startsAt:z.iso.datetime(),startOnPublish:z.boolean().optional(),endsAt:z.iso.datetime(),minPoints:points,maxPoints:points.optional(),stepPoints:points,entryFeePoints:points,fulfillmentSummary:text(500),fulfillmentSummaryAm:localized(500),fulfillmentRegion:text(160),fulfillmentRegionAm:localized(160),featured:z.boolean().default(false),homeOrder:homeOrder.optional(),maxExtensionMinutes:z.number().int().min(0).max(43200).default(10080),allowPaidShortening:z.boolean().default(false),shortenNoticeMinutes:z.number().int().min(5).max(10080).default(1440)}).strict();
const schemas={
  category:z.object({key,id:id.optional(),version,name:text(80),nameAm:text(80),slug:text(80).regex(/^[a-z0-9-]+$/),description:text(600),descriptionAm:text(600),visible:z.boolean(),requiresEligibilityReview:z.boolean()}).strict(),
  product:z.object({key,id:id.optional(),version,title:text(120),titleAm:localized(120),slug:text(100).regex(/^[a-z0-9-]+$/),description:text(1500),descriptionAm:localized(1500),condition:text(100),conditionAm:localized(100),categoryId:id,isDemo:z.boolean(),visible:z.boolean(),imageIds:z.array(id).max(8),imagePaths:z.array(text(2048)).max(8).optional()}).strict(),
  media:z.object({key,mime:z.enum(['image/png','image/jpeg','image/webp']),data:z.string().max(2800000).regex(/^[A-Za-z0-9+/]+={0,2}$/),sourceType:z.enum(['ORIGINAL','LICENSED','SUPPLIED']).default('SUPPLIED'),sourceCredit:z.string().trim().max(300).default(''),purpose:z.enum(['CATALOG','WINNER_PHOTO','WINNER_BANNER']).default('CATALOG'),rightsConfirmed:z.literal(true).optional()}).strict(),
  content:z.object({key,id:z.enum(['home','faq','experience','terms','privacy']),version,body:z.unknown()}).strict(),
  draft:z.object({key,auctionId:id.optional(),version,body:draftBodySchema}).strict(),
  publish:z.object({key,auctionId:id,version}).strict(),
  fee:z.object({key,auctionId:id,version,feePoints:points,reason:text(1000)}).strict(),
  deadline:z.object({key,auctionId:id,version,endsAt:z.iso.datetime(),reason:text(1000),overrideConfirmation:z.string().min(1).max(100).optional()}).strict(),
  startTime:z.object({key,auctionId:id,version,startsAt:z.iso.datetime(),reason:text(1000)}).strict(),
  homeOrder:z.object({key,auctionId:id,version,homeOrder,featured:z.boolean().optional()}).strict(),
  presentation:z.object({key,auctionId:id,version,title:text(120),titleAm:localized(120),description:text(1500),descriptionAm:localized(1500),condition:text(100),conditionAm:localized(100),imageIds:z.array(id).min(1).max(8),reason:text(1000)}).strict(),
  replaceProduct:z.object({key,auctionId:id,version,productId:id,reason:text(1000),confirmation:text(100)}).strict(),
  deleteDraft:z.object({key,auctionId:id,confirmation:text(100),reason:text(1000)}).strict(),
  deleteUpcoming:z.object({key,auctionId:id,version,confirmation:text(100)}).strict(),
  deleteProduct:z.object({key,id,version,confirmation:text(120),reason:text(1000)}).strict(),
  removeCancelled:z.object({key,auctionId:id,version,confirmation:text(100),reason:text(1000)}).strict(),
  cancel:z.object({key,auctionId:id,reason:text(1000),confirmation:text(100),impactHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  replace:z.object({key,auctionId:id}).strict(),
};
export type AdminAction=keyof typeof schemas;
export const homeContentSchema=z.object({headline:text(90),lead:text(350),headlineAm:text(90).optional(),leadAm:text(350).optional()}).strict();
export const faqContentSchema=z.object({items:z.array(z.object({question:text(160),answer:text(1500),questionAm:text(160).optional(),answerAm:text(1500).optional()}).strict()).max(30)}).strict();
const asJson=(value:unknown)=>JSON.parse(JSON.stringify(value,(_key,item)=>typeof item==='bigint'?item.toString():item)) as Prisma.InputJsonValue;
async function lockAuction(tx:Prisma.TransactionClient,auctionId:string){const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "Auction" WHERE id=${auctionId} FOR UPDATE`;if(!rows.length)throw new AdminError(404,'Auction not found.')}
async function lockAuctionControl(tx:Prisma.TransactionClient,auctionId:string,allowMissing=false){
  // The row-locking SELECT only gets a row after the shared barrier returns.
  // Bound the wait for both locks when editing a published auction.
  const rows=await tx.$queryRaw<{id:string}[]>`
    WITH config AS MATERIALIZED (SELECT set_config('lock_timeout','2s',true)),
    barrier AS MATERIALIZED (SELECT ${sharedAuctionMaintenanceLock} FROM config)
    SELECT a.id FROM barrier CROSS JOIN "Auction" a WHERE a.id=${auctionId} FOR UPDATE OF a
  `;
  if(!rows.length&&!allowMissing)throw new AdminError(404,'Auction not found.');
}

async function lockProductEdit(tx:Prisma.TransactionClient,productId:string){
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${productId} FOR UPDATE NOWAIT`;
  // Publication and replacement lock the auction first. Fail promptly if one
  // of those writes, or a checkout, is already working on a linked auction.
  await tx.$queryRaw`
    SELECT id FROM "Auction" WHERE "productId"=${productId} AND "publishedAt" IS NOT NULL
      AND (presentation IS NULL OR (status IN ('SCHEDULED','LIVE') AND "endsAt">clock_timestamp() AT TIME ZONE 'UTC'))
    ORDER BY id FOR UPDATE NOWAIT
  `;
}

type CatalogPhoto={path:string;alt:string;sourceType:string;sourceCredit:string|null};
function productPresentation(product:{title:string;titleAm:string|null;description:string;descriptionAm:string|null;condition:string;conditionAm:string|null},images:CatalogPhoto[]){
  const {title,titleAm,description,descriptionAm,condition,conditionAm}=product;
  return {title,titleAm,description,descriptionAm,condition,conditionAm,images};
}

async function saveCatalogProduct(tx:Prisma.TransactionClient,data:z.infer<typeof schemas.product>,actorId:string,operationKey:string){
  const {key:_,id:productId,version:expected,imageIds,imagePaths,...fields}=data;
  const current=productId?await tx.product.findUnique({where:{id:productId},include:{images:{orderBy:[{sortOrder:'asc'},{id:'asc'}]}}}):null;
  if(productId&&!current)throw new AdminError(404,'Product not found.');
  if(current&&current.version!==expected)throw new AdminError(409,'Product changed. Reload before saving.');
  if(!current&&expected!==0)throw new AdminError(409,'New product must use version zero.');
  const paths=imagePaths??imageIds.map(id=>`/api/media/${id}`);
  if(new Set(paths).size!==paths.length)throw new AdminError(422,'Duplicate images are not allowed.');
  const oldImages=current?.images.map(({path,alt,sourceType,sourceCredit})=>({path,alt,sourceType,sourceCredit}))??[];
  const retained=new Map(oldImages.map(image=>[image.path,image]));
  const mediaIds=paths.filter(path=>!retained.has(path)).map(path=>path.replace(/^\/api\/media\//,''));
  if(mediaIds.some(mediaId=>!id.safeParse(mediaId).success))throw new AdminError(422,'Choose existing photos or upload catalog photos.');
  const media=await tx.managedMedia.findMany({where:{id:{in:mediaIds},purpose:'CATALOG'},select:{id:true,sourceType:true,sourceCredit:true}});
  const uploads=new Map(media.map(({id,...image})=>[`/api/media/${id}`,image]));
  const photos=paths.map(path=>{
    const existing=retained.get(path);
    if(existing)return existing;
    const uploaded=uploads.get(path);
    if(!uploaded)throw new AdminError(422,'Choose existing photos or upload catalog photos.');
    return {path,alt:fields.title,...uploaded};
  });
  const previousPresentation=current?productPresentation(current,oldImages):null;
  const presentation=productPresentation(fields,photos);
  const publicFieldsChanged=!!current&&(JSON.stringify(previousPresentation)!==JSON.stringify(presentation)||current.categoryId!==fields.categoryId);
  let updatedListings=0;
  if(current){
    if(current.isDemo&&!fields.isDemo)throw new AdminError(409,'DEMO inventory cannot become real inventory.');
    if(current.isDemo!==fields.isDemo&&await tx.auction.count({where:{productId:current.id,publishedAt:{not:null}}})){
      throw new AdminError(409,'Demo status cannot change after this product has been published.');
    }
    if(publicFieldsChanged){
      const [{now}]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS now`;
      const linked=await tx.auction.findMany({where:{productId:current.id,publishedAt:{not:null},OR:[
        {presentation:{equals:Prisma.DbNull}},
        {status:{in:['SCHEDULED','LIVE']},publishedAt:{lte:now},endsAt:{gt:now},settlement:{is:null},result:{is:null}},
      ]},select:{id:true,code:true,categoryId:true,presentation:true,controlVersion:true,status:true,publishedAt:true,endsAt:true,settlement:{select:{id:true}},result:{select:{id:true}}}});
      const active=linked.filter(auction=>['SCHEDULED','LIVE'].includes(auction.status)
        &&auction.publishedAt&&auction.publishedAt<=now&&auction.endsAt&&auction.endsAt>now&&!auction.settlement&&!auction.result);
      if(active.length&&!photos.length)throw new AdminError(422,'Keep at least one photo on products in live or upcoming auctions.');
      if(active.length&&active.some(auction=>auction.categoryId!==fields.categoryId)){
        await tx.$queryRaw`SELECT id FROM "Category" WHERE id=${fields.categoryId} FOR SHARE NOWAIT`;
        const category=await tx.category.findUnique({where:{id:fields.categoryId},select:{visible:true,requiresEligibilityReview:true}});
        if(!category?.visible||category.requiresEligibilityReview||!fields.visible)throw new AdminError(422,'Use a visible product and an eligible category for published listings.');
      }
      const legacyIds=linked.filter(auction=>auction.presentation===null).map(auction=>auction.id);
      if(legacyIds.length&&previousPresentation)await tx.auction.updateMany({
        where:{id:{in:legacyIds}},
        data:{presentation:asJson(previousPresentation)},
      });
      await tx.product.update({where:{id:current.id},data:{...fields,version:{increment:1}}});
      await saveProductPhotos(tx,current.id,oldImages,photos);
      for(const auction of active){
        const controlVersion=auction.controlVersion+1;
        await tx.auctionControlRevision.create({data:{
          auctionId:auction.id,version:controlVersion,kind:'PRESENTATION',actorId,
          operationKey:`${operationKey}:${auction.id}`,reason:'Catalog product updated',
          before:asJson({productId:current.id,categoryId:auction.categoryId,presentation:auction.presentation??previousPresentation}),
          after:asJson({productId:current.id,categoryId:fields.categoryId,presentation,confirmation:auction.code}),
        }});
        await tx.auction.update({where:{id:auction.id},data:{categoryId:fields.categoryId,presentation:asJson(presentation),controlVersion}});
      }
      updatedListings=active.length;
    }else{
      await tx.product.update({where:{id:current.id},data:{...fields,version:{increment:1}}});
    }
  }
  const target=current?.id??(await tx.product.create({data:fields})).id;
  if(!current)await saveProductPhotos(tx,target,[],photos);
  const product=await tx.product.findUniqueOrThrow({where:{id:target},include:{images:true}});
  return {...product,updatedListings};
}

async function saveProductPhotos(tx:Prisma.TransactionClient,productId:string,oldImages:CatalogPhoto[],photos:CatalogPhoto[]){
  if(JSON.stringify(oldImages)===JSON.stringify(photos))return;
  await tx.productImage.deleteMany({where:{productId}});
  if(photos.length)await tx.productImage.createMany({data:photos.map((image,sortOrder)=>({...image,productId,sortOrder}))});
}

async function deleteUpcomingAuction(tx:Prisma.TransactionClient,data:z.infer<typeof schemas.deleteUpcoming>,actorId:string,operationKey:string,requestHash:string){
  const [auction]=await tx.$queryRaw<Array<{
    id:string;code:string;publicCode:number;productId:string|null;controlVersion:number;startsAt:Date|null;eligible:boolean;now:Date;
  }>>`
    SELECT a.id,a.code,a."publicCode",a."productId",a."controlVersion",a."startsAt",
      public.can_delete_upcoming_auction(a) AS eligible,clock_timestamp() AS now
    FROM "Auction" a WHERE a.id=${data.auctionId}
  `;
  if(!auction)throw new AdminError(404,'Auction not found.');
  if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before deleting.');
  if(data.confirmation!==auction.code)throw new AdminError(422,'Type the exact auction code to delete it.');
  if(!auction.eligible)throw new AdminError(409,'Only upcoming auctions without bids, payment attempts or results can be deleted.');
  const retired=await retireAuctionPromotions(tx,auction.id,auction.now);
  const receipt={auctionId:auction.id,publicCode:auction.publicCode,deleted:true,...retired};
  await tx.adminAudit.create({data:{actorId,action:'DELETEUPCOMING',target:auction.id,operationKey,requestHash,
    details:{receipt:asJson(receipt),before:asJson({code:auction.code,productId:auction.productId,startsAt:auction.startsAt})},
  }});
  await tx.$executeRaw`DELETE FROM "Auction" WHERE id=${auction.id}`;
  return receipt;
}

async function replacePublishedAuctionProduct(tx:Prisma.TransactionClient,data:z.infer<typeof schemas.replaceProduct>,actorId:string,operationKey:string){
  const auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},select:{
    id:true,code:true,status:true,publishedAt:true,startsAt:true,endsAt:true,isDemo:true,controlVersion:true,acceptedBidCount:true,
    productId:true,categoryId:true,presentation:true,product:{select:{title:true}},
    settlement:{select:{id:true}},result:{select:{id:true}},
  }});
  if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before saving.');
  if(!auction.publishedAt||!auction.startsAt||!auction.endsAt||auction.endsAt<=auction.startsAt||!auction.productId||
    !['SCHEDULED','LIVE'].includes(auction.status)||auction.settlement||auction.result){
    throw new AdminError(409,'The product can only be replaced on a published auction that is still upcoming or live.');
  }
  if(data.confirmation!==auction.code)throw new AdminError(422,'Type the exact auction code to confirm the product replacement.');
  if(data.productId===auction.productId)throw new AdminError(422,'Choose a different product.');

  // Use the same product-then-category lock order as publication.
  const [lockedProduct]=await tx.$queryRaw<{categoryId:string}[]>`
    SELECT "categoryId" FROM "Product" WHERE id=${data.productId} FOR SHARE
  `;
  if(!lockedProduct)throw new AdminError(422,'Choose an available catalog product.');
  await tx.$queryRaw`SELECT id FROM "Category" WHERE id=${lockedProduct.categoryId} FOR SHARE`;
  const product=await tx.product.findUniqueOrThrow({where:{id:data.productId},select:{
    id:true,categoryId:true,isDemo:true,visible:true,title:true,titleAm:true,description:true,descriptionAm:true,condition:true,conditionAm:true,
    images:{orderBy:[{sortOrder:'asc'},{id:'asc'}],select:{id:true,path:true,alt:true,sourceType:true,sourceCredit:true}},
    category:{select:{name:true,nameAm:true,visible:true,requiresEligibilityReview:true}},
  }});
  if(!product.visible||!product.category.visible||product.category.requiresEligibilityReview||
    product.isDemo!==auction.isDemo||!product.images.length){
    throw new AdminError(422,'Choose a visible catalog product with a photo, matching demo status, and a category open for bidding.');
  }
  const [{now}]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS now`;
  if(auction.publishedAt>now||auction.endsAt<=now)throw new AdminError(409,'The product can only be replaced on a published auction that is still upcoming or live.');

  const {title,titleAm,description,descriptionAm,condition,conditionAm,images}=product;
  const presentation={title,titleAm,description,descriptionAm,condition,conditionAm,
    images:images.map(({path,alt,sourceType,sourceCredit})=>({path,alt,sourceType,sourceCredit}))};
  const controlVersion=auction.controlVersion+1;
  await tx.auctionControlRevision.create({data:{
    auctionId:auction.id,version:controlVersion,kind:'PRODUCT_REPLACEMENT',actorId,operationKey,reason:data.reason,
    before:asJson({productId:auction.productId,categoryId:auction.categoryId,productTitle:auction.product?.title,presentation:auction.presentation}),
    after:asJson({productId:product.id,categoryId:product.categoryId,productTitle:title,presentation,confirmation:data.confirmation}),
  }});
  await tx.auction.update({where:{id:auction.id},data:{
    productId:product.id,categoryId:product.categoryId,presentation:asJson(presentation),controlVersion,
  }});
  return {auctionId:auction.id,productId:product.id,categoryId:product.categoryId,product,presentation,controlVersion,acceptedBids:auction.acceptedBidCount};
}

type ScheduleSnapshot = {
  id:string; code:string; status:string; publishedAt:Date|null; startsAt:Date|null; endsAt:Date|null;
  controlVersion:number; acceptedBidCount:number; publishedEndsAt:Date|null;
  maxExtensionMinutes:number|null; allowPaidShortening:boolean|null; shortenNoticeMinutes:number|null;
  finalized:boolean; now:Date;
};

async function readScheduleForUpdate(tx:Prisma.TransactionClient,auctionId:string,expectedVersion:number) {
  // The caller holds the auction row lock. Take a fresh snapshot after waiting
  // for the locks, using the same database clock as the published-auction guard.
  const [auction]=await tx.$queryRaw<ScheduleSnapshot[]>`
    SELECT a.id,a.code,a.status,a."publishedAt",a."startsAt",a."endsAt",a."controlVersion",a."acceptedBidCount",
      terms."publishedEndsAt",terms."maxExtensionMinutes",terms."allowPaidShortening",terms."shortenNoticeMinutes",
      (settlement.id IS NOT NULL OR result.id IS NOT NULL) AS finalized,clock_timestamp() AS now
    FROM "Auction" a
    LEFT JOIN "AuctionTerms" terms ON terms."auctionId"=a.id
    LEFT JOIN "AuctionSettlement" settlement ON settlement."auctionId"=a.id
    LEFT JOIN "PublicAuctionResult" result ON result."auctionId"=a.id
    WHERE a.id=${auctionId}
  `;
  if(auction.controlVersion!==expectedVersion)throw new AdminError(409,'Auction controls changed. Reload before saving.');
  return auction;
}

async function advanceAuctionStart(tx:Prisma.TransactionClient,data:z.infer<typeof schemas.startTime>,actorId:string,operationKey:string) {
  const auction=await measureAdmin('start_time_read',()=>readScheduleForUpdate(tx,data.auctionId,data.version));
  const {startsAt,endsAt,now,publishedAt}=auction;
  if(!publishedAt||publishedAt>now||!['SCHEDULED','LIVE'].includes(auction.status)||!startsAt||startsAt<=now||
    !endsAt||endsAt<=startsAt||auction.acceptedBidCount!==0||auction.finalized) {
    throw new AdminError(409,'Start time can only change while the published auction is still upcoming.');
  }
  const next=new Date(data.startsAt);
  if(next<=now||next>=startsAt)throw new AdminError(422,'Choose a start time in the future that is earlier than the current start.');

  const controlVersion=auction.controlVersion+1;
  await measureAdmin('start_time_write',async()=>{
    await tx.auctionControlRevision.create({data:{
      auctionId:auction.id,version:controlVersion,kind:'START_TIME',actorId,operationKey,reason:data.reason,
      before:{startsAt:startsAt.toISOString()},after:{startsAt:next.toISOString()},
    }});
    await tx.auction.update({where:{id:auction.id},data:{startsAt:next,controlVersion}});
  });
  return {auctionId:auction.id,controlVersion,startsAt:next.toISOString()};
}

async function changeDeadline(tx:Prisma.TransactionClient, data:z.infer<typeof schemas.deadline>, actorId:string, operationKey:string) {
  const auction=await measureAdmin('deadline_read',()=>readScheduleForUpdate(tx,data.auctionId,data.version));
  const {endsAt:previous,startsAt,now,maxExtensionMinutes,shortenNoticeMinutes}=auction;
  if(maxExtensionMinutes===null||shortenNoticeMinutes===null||!auction.publishedAt||!startsAt||!previous||previous<=now||!['LIVE','SCHEDULED'].includes(auction.status)||auction.finalized)throw new AdminError(409,'The deadline can change only for an open, unsettled published auction.');

  const next=new Date(data.endsAt);
  if(next.getTime()===previous.getTime())throw new AdminError(422,'Enter a different deadline.');
  if(next.getTime()<now.getTime()+5*60000)throw new AdminError(422,'The new deadline must be at least five minutes in the future.');
  if(next<=startsAt)throw new AdminError(422,'The new deadline must be after the auction starts.');
  const publishedEnd=auction.publishedEndsAt??previous,maxEnd=new Date(publishedEnd.getTime()+maxExtensionMinutes*60000);
  if(next>maxEnd)throw new AdminError(422,`The published policy permits extension only until ${formatAddisTimestamp(maxEnd)}.`);
  const paidShortening=next<previous&&auction.acceptedBidCount>0;
  const paidShorteningOverride=paidShortening&&!auction.allowPaidShortening;
  if(paidShorteningOverride){
    if(data.overrideConfirmation===undefined)throw new AdminError(422,'The published policy does not permit shortening after bids. Use the one-time override to confirm.','DEADLINE_OVERRIDE_REQUIRED');
    if(data.overrideConfirmation!==auction.code)throw new AdminError(422,'Type the exact auction code to confirm this deadline override.','DEADLINE_OVERRIDE_CONFIRMATION');
  }else if(data.overrideConfirmation!==undefined){
    throw new AdminError(422,'A deadline override is only available for shortening that the published policy blocks.');
  }else if(paidShortening){
    if(next.getTime()<now.getTime()+shortenNoticeMinutes*60000)throw new AdminError(422,`Bidders must retain at least ${shortenNoticeMinutes} minutes of notice.`);
  }

  const controlVersion=auction.controlVersion+1,endsAt=next.toISOString();
  const override=paidShorteningOverride?{paidShorteningOverride:true}:{};
  await measureAdmin('deadline_write',async()=>{
    await tx.auctionControlRevision.create({data:{auctionId:auction.id,version:controlVersion,kind:'DEADLINE',before:{endsAt:previous.toISOString()},after:{endsAt,...(paidShorteningOverride?{...override,overrideConfirmation:auction.code}:{})},actorId,reason:data.reason,operationKey}});
    await tx.auction.update({where:{id:auction.id},data:{endsAt:next,controlVersion,nextCloseAttemptAt:null,closeErrorCode:null}});
  });
  const retired=await measureAdmin('deadline_alerts',()=>retireAuctionEndingAlerts(tx,auction.id,now));
  return {auctionId:auction.id,controlVersion,endsAt,...override,...retired};
}

export async function cancellationImpact(tx:Prisma.TransactionClient,auctionId:string) {
  const auction=await tx.auction.findUniqueOrThrow({where:{id:auctionId},select:{id:true,code:true,status:true,publishedAt:true,acceptedBidCount:true,terms:{select:{ruleVersion:true}},settlement:{select:{id:true}},result:{select:{id:true}}}});
  if(!auction.publishedAt||!['LIVE','SCHEDULED'].includes(auction.status)||auction.settlement||auction.result)throw new AdminError(409,'Only an unsettled published auction can be cancelled.');
  const [fees,holds]=await Promise.all([tx.bid.groupBy({by:['userId'],where:{auctionId},_sum:{feePoints:true},_count:{id:true}}),tx.auctionHold.findMany({where:{auctionId},select:{points:true,wallet:{select:{userId:true}}}})]);
  const funding=auction.terms?.ruleVersion===RULE_V5?await tx.$queryRaw<Array<{userId:string;cash:string;bonus:string}>>`SELECT "userId",sum(gross-discount-bonus)::text AS cash,sum(bonus)::text AS bonus FROM "AuctionBidFunding" WHERE "auctionId"=${auctionId} GROUP BY "userId"`:[];
  const byFunding=new Map(funding.map(row=>[row.userId,row]));
  const participants=new Map<string,{userId:string;heldPoints:string;feeRefund:string;bonusRefund?:string;acceptedBids:number}>();
  for(const row of fees)participants.set(row.userId,{userId:row.userId,heldPoints:'0',feeRefund:isSubmissionFeeOnly(auction.terms?.ruleVersion)?'0':(row._sum.feePoints??0n).toString(),acceptedBids:row._count.id});
  if(auction.terms?.ruleVersion===RULE_V5)for(const row of participants.values()){row.feeRefund=byFunding.get(row.userId)?.cash??'0';row.bonusRefund=byFunding.get(row.userId)?.bonus??'0'}
  for(const hold of holds){const previous=participants.get(hold.wallet.userId)??{userId:hold.wallet.userId,heldPoints:'0',feeRefund:'0',acceptedBids:0};previous.heldPoints=hold.points.toString();participants.set(previous.userId,previous)}
  const rows=[...participants.values()].sort((a,b)=>a.userId<b.userId?-1:a.userId>b.userId?1:0);
  const impact={auctionId,code:auction.code,affectedBidders:fees.length,acceptedBids:auction.acceptedBidCount,heldPoints:rows.reduce((sum,row)=>sum.add(row.heldPoints),new Prisma.Decimal(0)).toString(),feeRefund:rows.reduce((sum,row)=>sum.add(row.feeRefund),new Prisma.Decimal(0)).toString(),bonusRefund:rows.reduce((sum,row)=>sum.add(row.bonusRefund??'0'),new Prisma.Decimal(0)).toString(),participants:rows};
  return {...impact,impactHash:digest(JSON.stringify(impact))};
}
export async function publicationPreflight(tx:Prisma.TransactionClient,auctionId:string) {
  const auction=await tx.auction.findUniqueOrThrow({where:{id:auctionId},include:{draft:true}});
  if(auction.publishedAt||auction.status!=='DRAFT'||!auction.draft)throw new AdminError(409,'Only an unpublished draft can be edited or published.');
  const body=draftBodySchema.parse(auction.draft.body),product=await tx.product.findUnique({where:{id:body.productId},include:{category:true,images:{orderBy:{sortOrder:'asc'}}}});
  const [{now}]=await tx.$queryRaw<{now:Date}[]>`SELECT clock_timestamp() AS now`;
  const errors:string[]=[];
  if(auction.isDemo&&product&&!product.isDemo)errors.push('A DEMO replacement must retain DEMO inventory.');
  if(!product||!product.visible||!product.category.visible)errors.push('Choose a visible product and category.');
  if(!product?.images.length)errors.push('Attach at least one validated product image.');
  if(product?.category.requiresEligibilityReview)errors.push('This category requires an eligibility workflow that is not available yet.');
  if(product?.isDemo&&!demoBidAllowed(process.env))errors.push('DEMO publication requires an isolated local/test database.');
  const startsAt=body.startOnPublish?now:new Date(body.startsAt),endsAt=new Date(body.endsAt);
  if(!body.startOnPublish&&startsAt.getTime()<now.getTime()+60000)errors.push('Choose Start when published or schedule the start at least one minute ahead.');
  if(endsAt<=startsAt||endsAt.getTime()-startsAt.getTime()>30*86400000)errors.push('End must follow start, within 30 days.');
  const min=new Prisma.Decimal(body.minPoints),step=new Prisma.Decimal(body.stepPoints);
  if(!min.eq(1)||!step.eq('0.01'))errors.push('Minimum bid number must be 1.00 with 0.01 steps.');
  return {auction,body,product,errors,now,startsAt,endsAt};
}
function authorizeMedia(data:z.infer<typeof schemas.media>,role:StaffRole){
 if(data.purpose!=='WINNER_PHOTO'&&data.purpose!=='WINNER_BANNER')return;
 assertPermission(role,'fulfillment');
 if(role!=='OWNER'||data.rightsConfirmed!==true)throw new AdminError(403,'Only an administrator may upload an authorized winner photograph.');
}
async function prepareMedia(data:z.infer<typeof schemas.media>,role:StaffRole){
 authorizeMedia(data,role);
 const bytes=Buffer.from(data.data,'base64');
 if(bytes.length>2097152)throw new AdminError(422,'Images must be at most 2 MiB.');
 const actual=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
 if(actual!==data.mime)throw new AdminError(422,'Image content and declared type do not match. SVG and scripts are not accepted.');
 let clean:Buffer;
 try{
  const decoded=sharp(bytes,{limitInputPixels:16000000,animated:false}).rotate();
  if(data.purpose==='WINNER_BANNER'){
   const metadata=await sharp(bytes,{limitInputPixels:16000000}).metadata();
   if((metadata.pages??1)!==1)throw Error('Animated media is not supported');
   clean=await decoded.resize(WINNER_IMAGE_WIDTH,WINNER_IMAGE_HEIGHT,{fit:'cover',position:'centre'}).webp({quality:86,effort:5}).toBuffer();
  }else if(data.purpose==='WINNER_PHOTO'){
   clean=await decoded.resize(WINNER_IMAGE_WIDTH,WINNER_IMAGE_HEIGHT,{fit:'cover',position:'centre'}).png({compressionLevel:9}).toBuffer();
   if(clean.length>2097152)clean=await sharp(clean).png({palette:true,quality:90,compressionLevel:9,effort:7}).toBuffer();
  }else{
   clean=await decoded.resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  }
 }catch{throw new AdminError(422,'Image could not be decoded safely.')}
 if(clean.length>2097152)throw new AdminError(422,'Re-encoded image exceeds 2 MiB.');
 return clean;
}
export async function adminMutation(client:PrismaClient,headers:Headers,action:AdminAction,raw:unknown,staff?:Awaited<ReturnType<typeof requireAdmin>>) {
  if(!Object.hasOwn(schemas,action))throw new AdminError(404,'Unknown admin command.');
  const scheduleChange=action==='deadline'||action==='startTime';
  const boundedAuctionControl=scheduleChange||action==='replaceProduct'||action==='deleteUpcoming';
  const highRisk=boundedAuctionControl||['cancel','publish','fee','homeOrder','presentation','removeCancelled'].includes(action);
  const owner=staff??await requireAdmin(client,headers);
  const input=schemas[action].parse(raw),permission=action==='content'&&['terms','privacy'].includes(schemas.content.parse(input).id)?'settings':highRisk?'cancel':'catalog';
  assertPermission(owner.role,permission);
  const hash=digest(JSON.stringify({action,input}));
  // Image decoding can take seconds. Start it before opening the transaction and
  // keep its result behind the fresh authorization and idempotency checks.
  const mediaPreparation=action==='media'?
   await measureAdmin('media',()=>prepareMedia(schemas.media.parse(input),owner.role)).then(bytes=>({ok:true as const,bytes}),error=>({ok:false as const,error})):null;
  // All auction writes acquire the auction row BEFORE staff/idempotency and wallet
  // locks. The unchanged cancellation command then locks wallet keys in stable order.
  const receipt=await measureAdmin('transaction',()=>client.$transaction(async tx=>{
    let rankedAuctions:Awaited<ReturnType<typeof lockHomeOrder>>=[];
    if(boundedAuctionControl){
      await lockAuctionControl(tx,schemas[action].parse(input).auctionId,action==='deleteUpcoming');
    }else if(action==='homeOrder'){
      const placement=schemas.homeOrder.parse(input);
      rankedAuctions=await lockHomeOrder(tx,placement.auctionId,placement.homeOrder!==null);
    }else if(action==='publish'){
      rankedAuctions=await lockHomeOrder(tx,schemas.publish.parse(input).auctionId,true);
      if((await readAuctionMaintenance(tx)).halted)throw new AdminError(503,'Publication is paused for auction maintenance.');
    }else{
      await lockAuctionMaintenance(tx);
      if('auctionId' in input&&input.auctionId)await lockAuction(tx,input.auctionId);
      if(action==='product'){
        const {id:productId}=schemas.product.parse(input);
        if(productId)await lockProductEdit(tx,productId);
      }
    }
    const operationKey=`${owner.id}:${input.key}`;await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`admin:${operationKey}`},0))`;
    const actor=await requireAdmin(tx,headers,{lock:true,permission});
    const previous=await tx.adminAudit.findUnique({where:{operationKey}});
    if(previous){if(previous.requestHash!==hash)throw new AdminError(409,'Idempotency key was used with different input.');return (previous.details as {receipt:unknown}).receipt}
    let receipt:unknown,target='',contentBefore:unknown=undefined;
    if(action==='category'){
      const data=schemas.category.parse(input);const {key:_,id:categoryId,version:expected,...fields}=data;
      if(categoryId){await tx.$queryRaw`SELECT id FROM "Category" WHERE id=${categoryId} FOR UPDATE`;const current=await tx.category.findUniqueOrThrow({where:{id:categoryId}});if(current.version!==expected)throw new AdminError(409,'Category changed. Reload before saving.');if(await tx.auction.count({where:{categoryId,publishedAt:{not:null}}}))throw new AdminError(409,'Published inventory is frozen. Create a replacement category.');receipt=await tx.category.update({where:{id:categoryId},data:{...fields,version:{increment:1}}})}
      else {if(expected!==0)throw new AdminError(409,'New category must use version zero.');receipt=await tx.category.create({data:fields})}target=(receipt as {id:string}).id;
    }else if(action==='media'){
      const data=schemas.media.parse(input);
      authorizeMedia(data,actor.role);
      if(!mediaPreparation?.ok)throw mediaPreparation?.error??new Error('Missing prepared image.');
      const media=await tx.managedMedia.create({data:{bytes:Uint8Array.from(mediaPreparation.bytes),mime:data.purpose==='WINNER_BANNER'?'image/webp':'image/png',sourceType:data.sourceType,sourceCredit:data.sourceCredit,purpose:data.purpose},select:{id:true,mime:true,sourceType:true,sourceCredit:true,purpose:true}});target=media.id;receipt={...media,path:`/api/media/${media.id}`};
    }else if(action==='product'){
      const product=await saveCatalogProduct(tx,schemas.product.parse(input),actor.id,operationKey);
      target=product.id;receipt=product;
    }else if(action==='content'){
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin:content',0))`;
      const data=schemas.content.parse(input),body=data.id==='home'?homeContentSchema.parse(data.body):data.id==='faq'?faqContentSchema.parse(data.body):data.id==='experience'?experienceSchema.parse(data.body):legalSchema.parse(data.body),storageId=data.id==='faq'?'faq':'home',current=await tx.siteContent.findUnique({where:{id:storageId}});
      if((current?.version??0)!==data.version)throw new AdminError(409,'Content changed. Reload before saving.');
      contentBefore=current?{id:current.id,version:current.version,body:current.body}:null;
      // The production schema intentionally permits only home / faq rows.
      // Keep managed subdocuments inside home, preserving every other section.
      const previous=(current?.body??{}) as Record<string,unknown>,field=data.id==='experience'?'managedExperience':data.id==='terms'?'managedTerms':'managedPrivacy';
      const stored=data.id==='faq'?body:data.id==='home'?{...previous,...body}:{...previous,[field]:body};
      const saved=await tx.siteContent.upsert({where:{id:storageId},create:{id:storageId,body:asJson(stored)},update:{body:asJson(stored),version:{increment:1}}});receipt={id:data.id,version:saved.version,body,updatedAt:saved.updatedAt};target=data.id;
    }else if(action==='draft'){
      const data=schemas.draft.parse(input);
      if(data.auctionId){const auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{draft:true}});if(auction.publishedAt||auction.status!=='DRAFT')throw new AdminError(409,'Published auctions are immutable. Cancel and replace.');if(auction.draft?.version!==data.version)throw new AdminError(409,'Draft changed. Reload before saving.');await tx.auctionDraft.update({where:{auctionId:data.auctionId},data:{body:asJson(data.body),version:{increment:1}}});target=data.auctionId}
      else {if(data.version!==0)throw new AdminError(409,'New draft must use version zero.');const suffix=randomUUID().slice(0,12);const row=await tx.auction.create({data:{code:`LW-${suffix.toUpperCase()}`,slug:`lowin-${suffix}`,draft:{create:{body:asJson(data.body)}}}});target=row.id}
      receipt={auctionId:target,draft:await tx.auctionDraft.findUniqueOrThrow({where:{auctionId:target}})};
    }else if(action==='publish'){
      const data=schemas.publish.parse(input),draft=await tx.auctionDraft.findUniqueOrThrow({where:{auctionId:data.auctionId}}),body=draftBodySchema.parse(draft.body);
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${body.productId} FOR UPDATE`;
      const item=await tx.product.findUniqueOrThrow({where:{id:body.productId}});await tx.$queryRaw`SELECT id FROM "Category" WHERE id=${item.categoryId} FOR UPDATE`;
      const checked=await publicationPreflight(tx,data.auctionId);if(checked.auction.draft?.version!==data.version)throw new AdminError(409,'Draft changed. Repeat preflight.');if(checked.errors.length)throw new AdminError(422,checked.errors.join(' '));const p=checked.product!;
      const {startsAt,endsAt}=checked;
      const movedAuctions=await moveHomeOrderOccupants(tx,rankedAuctions,null,body.homeOrder??null,p.isDemo,actor.id,checked.now,operationKey);
      await tx.auctionTerms.create({data:{auctionId:data.auctionId,ruleVersion:RULE_V5,minParticipants:V2_MIN_PARTICIPANTS,minPoints:new Prisma.Decimal(body.minPoints),maxPoints:new Prisma.Decimal(V5_MAX_BID_NUMBER),stepPoints:new Prisma.Decimal(body.stepPoints),entryFeePoints:new Prisma.Decimal(body.entryFeePoints),maxDistinctBids:V5_MAX_DISTINCT_BIDS,noWinnerTerms:V5_WINNER_TERMS+" "+V5_NUMBER_TERMS,cancellationTerms:V5_CANCELLATION_TERMS,fulfillmentSnapshot:body.fulfillmentSummary,publishedEndsAt:endsAt,maxExtensionMinutes:body.maxExtensionMinutes,allowPaidShortening:body.allowPaidShortening,shortenNoticeMinutes:body.shortenNoticeMinutes}});
      await tx.auctionFeeRevision.create({data:{auctionId:data.auctionId,version:1,feePoints:new Prisma.Decimal(body.entryFeePoints),effectiveAt:checked.now,actorId:actor.id,reason:'Initial submission fee',operationKey:`${operationKey}:fee`}});
      const presentation={title:p.title,titleAm:p.titleAm,description:p.description,descriptionAm:p.descriptionAm,condition:p.condition,conditionAm:p.conditionAm,images:p.images.map(image=>({path:image.path,alt:image.alt,sourceType:image.sourceType,sourceCredit:image.sourceCredit}))};
      const auction=await tx.auction.update({where:{id:data.auctionId},data:{productId:p.id,categoryId:p.categoryId,isDemo:p.isDemo,isSettlementFixture:p.isDemo&&demoBidAllowed(process.env),startsAt,endsAt,publishedAt:checked.now,status:'SCHEDULED',featured:body.featured,homeOrder:body.homeOrder??null,fulfillmentSummary:body.fulfillmentSummary,fulfillmentSummaryAm:body.fulfillmentSummaryAm||null,fulfillmentRegion:body.fulfillmentRegion,fulfillmentRegionAm:body.fulfillmentRegionAm||null,presentation:asJson(presentation)}});target=auction.id;
      if(startsAt<=checked.now)await queueGlobal(tx,`global:published:${data.auctionId}`,'AUCTION_PUBLISHED',{auctionId:data.auctionId});
      else if(!auction.isDemo&&!auction.testRunId&&startsAt.getTime()-checked.now.getTime()>=upcomingReminder.leadMs){
        await queueGlobal(tx,`global:upcoming-published:${auction.id}`,upcomingPublicationKind,{auctionId:auction.id});
      }
      receipt={auctionId:target,code:auction.code,status:auction.status,isDemo:auction.isDemo,movedAuctions};
    }else if(action==='fee'){
      const data=schemas.fee.parse(input),auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{terms:true,feeRevisions:{orderBy:[{effectiveAt:'desc'},{version:'desc'}],take:1},settlement:{select:{id:true}},result:{select:{id:true}}}});
      if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before saving.');
      if(!auction.terms||!auction.publishedAt||!auction.endsAt||auction.endsAt<=actor.now||!['LIVE','SCHEDULED'].includes(auction.status)||auction.settlement||auction.result)throw new AdminError(409,'Fees can change only for an open, unsettled published auction.');
      const current=auction.feeRevisions[0];if(!current)throw new AdminError(409,'The published fee schedule is missing.');
      const nextFee=new Prisma.Decimal(data.feePoints);if(!isSubmissionFeeOnly(auction.terms.ruleVersion)&&!nextFee.isZero())throw new AdminError(422,'This auction uses legacy bid holds. Create a fee-only replacement before adding a submission fee.');if(nextFee.eq(current.feePoints))throw new AdminError(422,'Enter a different submission fee.');
      const nextVersion=current.version+1,controlVersion=auction.controlVersion+1;
      const revision=await tx.auctionFeeRevision.create({data:{auctionId:auction.id,version:nextVersion,feePoints:nextFee,effectiveAt:actor.now,actorId:actor.id,reason:data.reason,operationKey}});
      await tx.auctionControlRevision.create({data:{auctionId:auction.id,version:controlVersion,kind:'FEE',before:{version:current.version,feePoints:current.feePoints.toString()},after:{version:revision.version,feePoints:revision.feePoints.toString(),effectiveAt:actor.now.toISOString()},actorId:actor.id,reason:data.reason,operationKey}});
      await tx.auction.update({where:{id:auction.id},data:{controlVersion}});target=auction.id;receipt={auctionId:auction.id,controlVersion,feeVersion:revision.version,feePoints:revision.feePoints.toString(),effectiveAt:actor.now.toISOString()};
    }else if(action==='deadline'){
      const changed=await changeDeadline(tx,schemas.deadline.parse(input),actor.id,operationKey);
      target=changed.auctionId;receipt=changed;
    }else if(action==='startTime'){
      const changed=await advanceAuctionStart(tx,schemas.startTime.parse(input),actor.id,operationKey);
      target=changed.auctionId;receipt=changed;
    }else if(action==='homeOrder'){
      const data=schemas.homeOrder.parse(input);
      const auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},select:{
        id:true,homeOrder:true,featured:true,isDemo:true,controlVersion:true,status:true,publishedAt:true,endsAt:true,settlement:{select:{id:true}},result:{select:{id:true}},
      }});
      if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before saving.');
      if(!auction.publishedAt||!auction.endsAt||auction.endsAt<=actor.now||!['LIVE','SCHEDULED'].includes(auction.status)||auction.settlement||auction.result)throw new AdminError(409,'Home settings can change only for live or upcoming auctions.');
      const placement={homeOrder:data.homeOrder,featured:data.featured??auction.featured};
      const togglingFeatured=data.featured!==undefined&&placement.homeOrder===auction.homeOrder;
      const movedAuctions=togglingFeatured?[]:await moveHomeOrderOccupants(tx,rankedAuctions,auction.homeOrder,placement.homeOrder,auction.isDemo,actor.id,actor.now,operationKey);
      const controlVersion=auction.controlVersion+1;
      await tx.auctionControlRevision.create({data:{auctionId:auction.id,version:controlVersion,kind:'PRESENTATION',before:{homeOrder:auction.homeOrder,featured:auction.featured},after:placement,actorId:actor.id,reason:'Home settings updated',operationKey}});
      await tx.auction.update({where:{id:auction.id},data:{...placement,controlVersion}});
      target=auction.id;receipt={auctionId:auction.id,...placement,controlVersion,movedAuctions};
    }else if(action==='replaceProduct'){
      const result=await replacePublishedAuctionProduct(tx,schemas.replaceProduct.parse(input),actor.id,operationKey);
      target=result.auctionId;receipt=result;
    }else if(action==='presentation'){
      const data=schemas.presentation.parse(input),auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{product:{include:{images:{orderBy:{sortOrder:'asc'}}}},settlement:{select:{id:true}},result:{select:{id:true}}}});
      if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before saving.');
      if(!auction.publishedAt||!['LIVE','SCHEDULED'].includes(auction.status)||auction.settlement||auction.result||!auction.product)throw new AdminError(409,'Presentation can change only for an open, unsettled published auction.');
      if(new Set(data.imageIds).size!==data.imageIds.length)throw new AdminError(422,'Duplicate images are not allowed.');
      const media=await tx.managedMedia.findMany({where:{id:{in:data.imageIds},purpose:'CATALOG'},select:{id:true,sourceType:true,sourceCredit:true}});if(media.length!==data.imageIds.length)throw new AdminError(422,'Use uploaded catalog images; winner photographs cannot be reused.');
      const current=auction.presentation??{title:auction.product.title,titleAm:auction.product.titleAm,description:auction.product.description,descriptionAm:auction.product.descriptionAm,condition:auction.product.condition,conditionAm:auction.product.conditionAm,images:auction.product.images.map(image=>({path:image.path,alt:image.alt,sourceType:image.sourceType,sourceCredit:image.sourceCredit}))};
      const presentation={title:data.title,titleAm:data.titleAm||null,description:data.description,descriptionAm:data.descriptionAm||null,condition:data.condition,conditionAm:data.conditionAm||null,images:data.imageIds.map(mediaId=>{const image=media.find(item=>item.id===mediaId)!;return {path:`/api/media/${image.id}`,alt:data.title,sourceType:image.sourceType,sourceCredit:image.sourceCredit}})};
      const controlVersion=auction.controlVersion+1;
      await tx.auctionControlRevision.create({data:{auctionId:auction.id,version:controlVersion,kind:'PRESENTATION',before:asJson(current),after:asJson(presentation),actorId:actor.id,reason:data.reason,operationKey}});
      await tx.auction.update({where:{id:auction.id},data:{presentation:asJson(presentation),controlVersion}});target=auction.id;receipt={auctionId:auction.id,controlVersion,presentation};
    }else if(action==='deleteUpcoming'){
      return deleteUpcomingAuction(tx,schemas.deleteUpcoming.parse(input),actor.id,operationKey,hash);
    }else if(action==='deleteDraft'){
      const data=schemas.deleteDraft.parse(input),auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{draft:true,_count:{select:{bids:true,holds:true,feeRevisions:true,controlRevisions:true}}}});
      if(data.confirmation!==auction.code)throw new AdminError(422,'Type the exact auction code to delete this draft.');
      if(auction.status!=='DRAFT'||auction.publishedAt||!auction.draft||auction._count.bids||auction._count.holds||auction._count.feeRevisions||auction._count.controlRevisions)throw new AdminError(409,'Only an unused unpublished draft can be deleted.');
      await tx.auctionDraft.delete({where:{auctionId:auction.id}});await tx.auction.delete({where:{id:auction.id}});target=auction.id;receipt={auctionId:auction.id,deleted:true,reason:data.reason};
    }else if(action==='deleteProduct'){
      const data=schemas.deleteProduct.parse(input);await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${data.id} FOR UPDATE`;const product=await tx.product.findUniqueOrThrow({where:{id:data.id},include:{_count:{select:{auctions:true}}}});
      if(product.version!==data.version)throw new AdminError(409,'Product changed. Reload before deleting.');if(data.confirmation!==product.title)throw new AdminError(422,'Type the exact product title to delete it.');if(product._count.auctions)throw new AdminError(409,'Products linked to any auction remain as audit evidence. Hide the product or create a replacement.');
      await tx.productImage.deleteMany({where:{productId:product.id}});await tx.product.delete({where:{id:product.id}});target=product.id;receipt={productId:product.id,deleted:true,reason:data.reason};
    }else if(action==='removeCancelled'){
      const data=schemas.removeCancelled.parse(input),auction=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{settlement:{select:{outcome:true}}}});
      if(auction.controlVersion!==data.version)throw new AdminError(409,'Auction controls changed. Reload before saving.');if(data.confirmation!==auction.code)throw new AdminError(422,'Type the exact auction code to remove its public page.');if(auction.status!=='CANCELLED'||auction.settlement?.outcome!=='CANCELLED')throw new AdminError(409,'Only a committed cancelled auction can be removed from public discovery.');
      // Published rows must retain their slug under the deployed database guard.
      // Archive only an exclusive product; never hide a different live listing
      // or a finalized winner that happens to share its catalog product.
      if(!auction.productId)throw new AdminError(409,'The cancelled listing has no catalog product to archive.');
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${auction.productId} FOR UPDATE`;
      if(await tx.auction.count({where:{productId:auction.productId,id:{not:auction.id},publishedAt:{not:null},status:{not:'CANCELLED'}}}))throw new AdminError(409,'This product is shared with another published listing. Keep its history visible and review the catalog separately.');
      const controlVersion=auction.controlVersion+1;await tx.auctionControlRevision.create({data:{auctionId:auction.id,version:controlVersion,kind:'PRESENTATION',before:{publicSlug:auction.slug,featured:auction.featured},after:{publicSlug:auction.slug,featured:false,catalogArchived:true},actorId:actor.id,reason:data.reason,operationKey}});await tx.product.update({where:{id:auction.productId},data:{visible:false,version:{increment:1}}});await tx.auction.update({where:{id:auction.id},data:{featured:false,controlVersion}});target=auction.id;receipt={auctionId:auction.id,removedFromPublic:true,slugPreserved:true,reason:data.reason};
    }else if(action==='cancel'){
      const data=schemas.cancel.parse(input),impact=await cancellationImpact(tx,data.auctionId);
      if(data.confirmation!==impact.code)throw new AdminError(422,'Type the exact auction code to confirm cancellation.');
      if(data.impactHash!==impact.impactHash)throw new AdminError(409,'Cancellation impact changed. Review the new preview before confirming.');
      const settled=await cancelAuctionInTransaction(tx,{auctionId:data.auctionId,actor:{id:actor.id,permission:'auction:cancel'},reason:data.reason,key:data.key});
      const retired=await retireAuctionPromotions(tx,data.auctionId,actor.now);
      target=data.auctionId;receipt={auctionId:target,code:impact.code,status:settled.outcome,...(settled.ruleVersion===RULE_V5?{heldReleaseQueued:impact.heldPoints,feesQueued:impact.feeRefund,bonusQueued:impact.bonusRefund,refundStatus:'PENDING'}:{heldReleased:impact.heldPoints,feesRefunded:impact.feeRefund}),affectedBidders:impact.affectedBidders,...retired};
    }else if(action==='replace'){
      const data=schemas.replace.parse(input),original=await tx.auction.findUniqueOrThrow({where:{id:data.auctionId},include:{terms:true,draft:true}});
      if(original.status!=='CANCELLED'||!original.terms||!original.productId)throw new AdminError(409,'Cancel the published auction before creating its replacement.');
      const suffix=randomUUID().slice(0,12),now=actor.now,body={productId:original.productId,startsAt:new Date(now.getTime()+3600000).toISOString(),endsAt:new Date(now.getTime()+86400000).toISOString(),minPoints:original.terms.minPoints.toString(),stepPoints:original.terms.stepPoints.toString(),entryFeePoints:original.terms.entryFeePoints.toString(),fulfillmentSummary:original.fulfillmentSummary!,fulfillmentSummaryAm:original.fulfillmentSummaryAm??'',fulfillmentRegion:original.fulfillmentRegion!,fulfillmentRegionAm:original.fulfillmentRegionAm??'',featured:original.featured,homeOrder:original.homeOrder,maxExtensionMinutes:original.terms.maxExtensionMinutes,allowPaidShortening:original.terms.allowPaidShortening,shortenNoticeMinutes:original.terms.shortenNoticeMinutes};
      const replacement=await tx.auction.create({data:{code:`LW-${suffix.toUpperCase()}`,slug:`lowin-${suffix}`,isDemo:original.isDemo,draft:{create:{body}}}});target=replacement.id;receipt={auctionId:target,replaces:original.id};
    }
    await tx.adminAudit.create({data:{actorId:actor.id,action:action.toUpperCase(),target,operationKey,requestHash:hash,details:{receipt:asJson(receipt),...(contentBefore!==undefined?{before:asJson(contentBefore)}:{})}}});return receipt;
  },{timeout:boundedAuctionControl?12000:120000,maxWait:boundedAuctionControl?3000:15000,isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted})).catch(error=>{
    if((boundedAuctionControl||action==='product')&&error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2010'&&error.meta?.code==='55P03'){
      if(action==='product')throw new AdminError(409,'The product or a linked auction is busy. Try saving again.','AUCTION_PRODUCT_BUSY');
      if(action==='deleteUpcoming')throw new AdminError(409,'The auction is busy. Try deleting it again.','AUCTION_DELETE_BUSY');
      if(action==='startTime')throw new AdminError(409,'The auction is busy. Try saving the start time again.','START_TIME_BUSY');
      if(action==='replaceProduct')throw new AdminError(409,'The auction or product is busy. Try the replacement again.','AUCTION_PRODUCT_BUSY');
      throw new AdminError(409,'The auction is busy. Try saving the deadline again.','DEADLINE_BUSY');
    }
    if(action==='deleteUpcoming'&&error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2010'){
      if(error.meta?.code==='42883')throw new AdminError(503,'The database migration for deleting upcoming auctions has not been applied.','ADMIN_SCHEMA_NOT_READY');
      if(error.meta?.code==='23503'||error.meta?.code==='LW001')throw new AdminError(409,'This auction has started or has related bids, payments or results. Reload its details.');
    }
    if(action==='product'&&error instanceof Prisma.PrismaClientKnownRequestError){
      if(error.code==='P2002'&&Array.isArray(error.meta?.target)&&error.meta.target.includes('slug')){
        throw new AdminError(409,'That product URL slug is already in use. Choose another slug in URL settings.');
      }
      if(error.code==='P2003')throw new AdminError(409,'The product’s category is unavailable. Reload and choose a category.');
    }
    if((action==='replaceProduct'||action==='product')&&error instanceof Error
      &&/Published auction (schedule and identity are immutable|product replacement requires a matching current control revision)|auction_control_revision_check/.test(error.message)){
      throw new AdminError(409,'The database rejected the product change. Check the auction status and confirm the latest auction migrations are applied.','AUCTION_PRODUCT_REJECTED');
    }
    throw error;
  });
  if(boundedAuctionControl||['category','product','deleteProduct','content','publish','fee','homeOrder','presentation','removeCancelled','cancel'].includes(action))await measureAdmin('public_cache',clearPublicDataCache);
  return receipt;
}
export async function adminRead(client:PrismaClient,headers:Headers,path:string[],params=new URLSearchParams()) {
  if(path[0]==='workspace')return workspaceRead(client,headers,path[1],params);
  if(sectionPermission[path[0]])return opsRead(client,headers,path,params);
  const actor=await requireAdmin(client,headers);
  if(path[0]==='support')throw new AdminError(404,'Admin resource not found.');
  if(path[0]==='me')return {role:actor.role,permissions:permissions(actor.role),expiresAt:actor.expiresAt,mfaAt:actor.mfaAt};
  if(path[0]!=='dashboard'){const permission=path[0]==='reconciliation'||path[2]==='proof'?'audit':path[2]==='impact'?'cancel':'catalog';assertPermission(actor.role,permission)}
  if(path[0]==='dashboard'){
   if(path[1]==='summary')return readOverviewSummary(client,actor);
   if(path[1]==='auctions')return readOverviewAuctions(client,actor);
   if(path[1]==='lifetime'&&path.length===2)return readOverviewLifetime(client,actor);
   if(path.length>1)throw new AdminError(404,'Admin resource not found.');
   return readOverview(client,actor);
  }
  if(path[0]==='categories'){if(params.get('lookup')==='1')return client.category.findMany({select:{id:true,name:true},orderBy:[{name:'asc'},{id:'asc'}],take:250});if(params.get('list')==='1'){const {page,q,status}=pageInput(params);if(!['','VISIBLE','HIDDEN'].includes(status))throw new AdminError(422,'Choose a valid visibility.');const where:Prisma.CategoryWhereInput={...(q?{OR:[{name:{contains:q,mode:'insensitive'}},{nameAm:{contains:q,mode:'insensitive'}}]}:{}),...(status?{visible:status==='VISIBLE'}:{})};const [items,total]=await Promise.all([client.category.findMany({where,orderBy:[{name:'asc'},{id:'asc'}],take:25,skip:(page-1)*25}),client.category.count({where})]);return {items,total,page,totalPages:Math.ceil(total/25)}}return client.category.findMany({orderBy:[{name:'asc'},{id:'asc'}]})}
  if(path[0]==='products'&&path[1])return client.product.findUniqueOrThrow({where:{id:id.parse(path[1])},include:{images:{orderBy:[{sortOrder:'asc'},{id:'asc'}]},category:{select:{name:true}},_count:{select:{auctions:{where:{publishedAt:{not:null}}}}}}});
  if(path[0]==='products'){const {page,q,status,category}=pageInput(params),lookup=params.get('lookup')==='1',replacement=params.get('replacement');
    if(replacement!==null&&(!lookup||(replacement!=='live'&&replacement!=='demo')))throw new AdminError(422,'Choose a valid replacement product type.');
    const where:Prisma.ProductWhereInput={
      ...(q?{OR:[{title:{contains:q,mode:'insensitive'}},{titleAm:{contains:q,mode:'insensitive'}}]}:{}),
      ...(category?{categoryId:category}:{}),...(status==='VISIBLE'?{visible:true}:status==='HIDDEN'?{visible:false}:{}),
      ...(replacement?{visible:true,isDemo:replacement==='demo',images:{some:{}},category:{is:{visible:true,requiresEligibilityReview:false}}}:{}),
    };
    const select:Prisma.ProductSelect={id:true,title:true,titleAm:true,condition:true,isDemo:true,visible:true,categoryId:true,category:{select:{name:true}},images:{select:{path:true,alt:true},orderBy:[{sortOrder:'asc' as const},{id:'asc' as const}],take:1},_count:{select:{images:true,auctions:{where:{publishedAt:{not:null}}}}}};
    const [items,total]=await Promise.all([client.product.findMany({where,select,orderBy:[{title:'asc'},{id:'asc'}],take:25,skip:(page-1)*25}),lookup?Promise.resolve(null):client.product.count({where})]);return {items,total,page,totalPages:total===null?null:Math.ceil(total/25)}}
  if(path[0]==='content'){const rows=await client.siteContent.findMany(),home=rows.find(r=>r.id==='home'),body=(home?.body??{}) as Record<string,unknown>,copy={headline:body.headline,lead:body.lead,headlineAm:body.headlineAm,leadAm:body.leadAm},parsed=homeContentSchema.safeParse(copy),base={version:home?.version??0,updatedAt:home?.updatedAt??null};return [{id:'home',...base,body:parsed.success?parsed.data:defaultHomeCopy},...(rows.find(r=>r.id==='faq')?[rows.find(r=>r.id==='faq')!]:[]),...(['experience','terms','privacy'] as const).map(id=>({id,...base,body:body[id==='experience'?'managedExperience':id==='terms'?'managedTerms':'managedPrivacy']??null}))]}
  if(path[0]==='reconciliation')return {drift:asJson(await reconcile(client)),checkedAt:actor.now.toISOString()};
  if(path[0]==='auctions'&&!path[1])return auctionList(client,actor.now,pageInput(params));
  if(path[0]==='auctions'&&path[1]){
    const auctionId=id.parse(path[1]);
    if(path[2]==='impact')return client.$transaction(async tx=>{await lockAuction(tx,auctionId);await requireAdmin(tx,headers);return cancellationImpact(tx,auctionId)});
    if(path[2]==='preflight')return client.$transaction(async tx=>{const {auction,body,product,errors,now}=await publicationPreflight(tx,auctionId);return {auctionId,code:auction.code,version:auction.draft!.version,body,product,errors,serverNow:now.toISOString(),ready:errors.length===0}});
    if(path[2]==='proof'){
      const settlement=await client.auctionSettlement.findUnique({where:{auctionId},include:{publication:{select:{publishedAt:true}},movements:true,winner:{select:{id:true,name:true}},auction:{select:{status:true,code:true,slug:true,presentation:true,product:{select:{title:true,images:{select:{path:true,alt:true},take:1}}}}}}});
      if(!settlement||!bidNumbersPublished({status:settlement.auction.status,settlement},actor.now))throw new AdminError(409,'Proof and participant journals are available after the result is published.');
      const operationIds=settlement.movements.flatMap(m=>[m.chargeOperationId,m.releaseOperationId,m.refundOperationId].filter((value):value is string=>!!value));
      const [journals,holds,wallets]=await Promise.all([client.journal.findMany({where:{operationId:{in:operationIds}},include:{postings:{include:{account:{select:{name:true,kind:true}}}}}}),client.auctionHold.findMany({where:{auctionId}}),client.wallet.findMany({where:{id:{in:settlement.movements.map(m=>m.walletId)}},select:{id:true,accounts:{select:{kind:true,balance:true}}}})]);
      const participants=await client.user.findMany({where:{id:{in:settlement.movements.map(m=>m.userId)}},select:{id:true,name:true}});
      return asJson({settlement,journals,holds,wallets,participants});
    }
    if(path[2])throw new AdminError(404,'Admin resource not found.');
    const auction=await client.auction.findUniqueOrThrow({where:{id:auctionId},select:{id:true,code:true,slug:true,status:true,isDemo:true,startsAt:true,endsAt:true,publishedAt:true,featured:true,homeOrder:true,controlVersion:true,presentation:true,fulfillmentSummary:true,fulfillmentSummaryAm:true,fulfillmentRegion:true,fulfillmentRegionAm:true,closeErrorCode:true,closeAttempts:true,nextCloseAttemptAt:true,product:{include:{images:true,category:true}},terms:true,broadcastPlan:true,feeRevisions:{orderBy:[{effectiveAt:'desc'},{version:'desc'}]},controlRevisions:{orderBy:[{createdAt:'desc'},{version:'desc'}]},draft:true,settlement:{select:{ruleVersion:true,outcome:true,completedAt:true,publication:{select:{publishedAt:true}},winningPoints:true,decision:true,winner:{select:{id:true,name:true}}}},result:{select:{outcome:true,isDemo:true}}}});
    const counts=await client.$queryRaw<{participants:bigint;bids:bigint}[]>`SELECT COUNT(DISTINCT "userId") AS participants, COUNT(*) AS bids FROM "Bid" WHERE "auctionId"=${auctionId}`;
    const settlement=auction.settlement?{...auction.settlement,winningPoints:bidNumbersPublished(auction,actor.now)?auction.settlement.winningPoints:null}:null;
    const displayStatus=displayAuctionStatus(auction,actor.now);
    const broadcastPlan=auction.broadcastPlan??{auctionId,enabled:true,intervalMinutes:null,dailyTimes:[],version:0,enabledAt:null,updatedAt:null};
    let nextUniqueBids:null|{currentAmount:string|null;participantCount:number;alternatives:string[]} = null;
    if(displayStatus==='LIVE'&&!auction.isDemo&&auction.terms?.ruleVersion===RULE_V5&&auction.endsAt){
      const [projection]=await client.$queryRaw<{currentAmount:string|null;participantCount:number;alternatives:string[]}[]>`
        WITH eligible AS MATERIALIZED (
          SELECT amount,"userId" FROM "Bid"
          WHERE "auctionId"=${auctionId}
            AND "acceptedAt"<(${auction.endsAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            AND "acceptedAt"<=(${actor.now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        ), frequencies AS (
          SELECT amount,COUNT(*)::int AS bids FROM eligible GROUP BY amount
        ), participation AS (
          SELECT COUNT(DISTINCT "userId")::int AS count FROM eligible
        ), leader AS (
          SELECT MIN(f.amount) AS amount FROM frequencies f CROSS JOIN participation p
          WHERE f.bids=1 AND p.count>=${auction.terms.minParticipants}
        ), alternatives AS (
          SELECT f.amount FROM frequencies f CROSS JOIN leader l
          WHERE f.bids=1 AND (l.amount IS NULL OR f.amount>l.amount)
          ORDER BY f.amount ASC LIMIT 15
        )
        SELECT (SELECT amount::text FROM leader) AS "currentAmount",
          (SELECT count FROM participation) AS "participantCount",
          COALESCE((SELECT array_agg(amount::text ORDER BY amount) FROM alternatives),ARRAY[]::text[]) AS alternatives
      `;
      nextUniqueBids=projection;
    }
    return asJson({...auction,broadcastPlan,settlement,nextUniqueBids,displayStatus,participants:Number(counts[0].participants),acceptedBids:Number(counts[0].bids),serverNow:actor.now.toISOString()});
  }
  throw new AdminError(404,'Admin resource not found.');
}
