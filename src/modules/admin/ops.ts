import {arifPayAvailability} from '../payments/arifpay-provider';
import {peopleRead} from './people';
import {adjustPlayerCash,walletChange} from './wallet-adjustment';
import {broadcastHistory,stopBroadcast,resendBroadcast,deleteBroadcastMessages,broadcastTarget} from './broadcast-history';
import {deliveryQueue} from './workspace-read';
import {paymentHealth} from '../payments/service';
import {queueGlobal} from '../notifications/campaigns';
import {broadcastAudience} from '../notifications/result-audience';
import {queueNotificationDeletion} from '../notifications/broadcast-delete';
import {Prisma,type PrismaClient} from '@prisma/client';
import {z} from 'zod';
import {requireAdmin} from './boundary';
import {assertPermission,permissions,type Permission} from './permissions';
import {AdminError} from './errors';
import {digest} from './crypto';
import {openContact} from '../fulfillment/crypto';
import {emailAdapter} from './email';
import {randomUUID} from 'node:crypto';
import {broadcastMiniAppPath,broadcastButtonLabel} from '@/lib/broadcast-link';
import {demoBidAllowed,submitBidInTransaction} from '../auctions/bids';
import {stagingDemoEnabled} from '../auctions/staging-demo';
import {closeAuctionInTransaction} from '../auctions/settlement';
import {creditTestRunPoints} from '../wallet/ledger';
import {RULE_V3,V2_MIN_PARTICIPANTS,V2_FALLBACK_TERMS,V2_CANCELLATION_TERMS,V3_AMOUNT_TERMS} from '../auctions/rules';
import {winnerPhotoSchema} from './winner-photo';
import {winnerBannerSchema,saveWinnerBanner} from './winner-banner';
import {clearPublicDataCache} from '../cache/public-data';
import {measureAdmin} from './timing';
import {resultPublishSchema,readResultReview} from './result-publication';
import {auctionBroadcastDraft} from './auction-broadcast';
import {readAuctionPromotion} from '../notifications/auction-promotion';
import {centsToEtb,etbToCents} from '@/lib/admin-money';

const key=z.string().uuid(),reason=z.string().trim().min(5).max(500),uid=z.string().min(1).max(128);
const broadcastText=z.string().trim().min(1).max(700);
const broadcastLabel=z.string().trim().min(1).max(40).refine(v=>!/[\u0000-\u001f\u007f]/.test(v));
const purchaseCostEtb=z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/,'Enter a purchase cost in ETB with up to two decimal places.');
const deliveryInput={key,auctionId:z.string().uuid(),version:z.number().int().min(0),reason};
const schemas={
 auctionBroadcast:z.object({key,reason,auctionId:z.string().uuid(),draftHash:z.string().length(64),text:broadcastText.optional(),buttonLabel:broadcastLabel.optional(),imageId:z.string().uuid().nullable().optional(),confirmation:z.literal('SEND')}).strict(),
 auctionBroadcastSchedule:z.object({key,reason,auctionId:z.string().uuid(),version:z.number().int().min(0),enabled:z.boolean(),intervalMinutes:z.number().int().min(15).max(1440).nullable(),dailyTimes:z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)).max(12)}).strict().refine(value=>new Set(value.dailyTimes).size===value.dailyTimes.length,'Remove duplicate broadcast times.'),
 broadcast:z.object({key,reason,text:broadcastText,auctionCode:z.string().regex(/^[1-9]\d{0,8}$/).optional(),imageId:z.string().uuid().optional(),buttonLabel:broadcastLabel.optional(),miniAppPath:z.string().max(100).refine(v=>{try{broadcastMiniAppPath(v);return true}catch{return false}},'Choose a supported Mini App page.').optional(),confirmation:z.literal('SEND')}).strict(),
 suspend:z.object({key,userId:uid,suspended:z.boolean(),reason}).strict(),
 walletCredit:walletChange,walletDebit:walletChange,
 deliveryDone:z.object({...deliveryInput,purchaseCostEtb}).strict(),
 winnerPurchaseCost:z.object({...deliveryInput,purchaseCostEtb}).strict(),
 winnerPhoto:winnerPhotoSchema,
 winnerBanner:winnerBannerSchema,
 resultPublish:resultPublishSchema,
 broadcastStop:z.object({key,id:z.string().uuid(),reason}).strict(),
 broadcastResend:z.object({key,id:z.string().uuid(),resendId:key,reason,confirmation:z.literal('RESEND')}).strict(),
 broadcastDelete:z.object({key,id:z.string().uuid(),reason,confirmation:z.literal('DELETE')}).strict(),
 notificationDelete:z.object({key,id:z.string().uuid(),reason,confirmation:z.literal('DELETE')}).strict(),
 fulfillment:z.object({...deliveryInput,state:z.enum(['PENDING','CLAIMED','PACKING','SHIPPED','DELIVERED','DISPUTED']),tracking:z.string().trim().max(160),assignedTo:uid.nullable().optional(),purchaseCostEtb:purchaseCostEtb.optional()}).strict(),
 retry:z.object({key,id:z.string().uuid(),reason}).strict(),
 testStart:z.object({key,label:z.string().trim().min(3).max(80),reason}).strict(),
 testFinish:z.object({key,id:z.string().uuid(),reason}).strict(),
 testClean:z.object({key,id:z.string().uuid(),confirmation:z.literal('CLEAN TEST RUN'),reason}).strict(),
};
export type OpsAction=keyof typeof schemas;
const commandPermission:Record<OpsAction,Permission>={auctionBroadcast:'jobs',auctionBroadcastSchedule:'jobs',resultPublish:'audit',deliveryDone:'fulfillment',winnerPurchaseCost:'fulfillment',winnerPhoto:'fulfillment',winnerBanner:'fulfillment',broadcastStop:'jobs',broadcastResend:'jobs',broadcastDelete:'jobs',notificationDelete:'jobs',broadcast:'jobs',suspend:'support',walletCredit:'wallets',walletDebit:'wallets',fulfillment:'fulfillment',retry:'jobs',testStart:'settings',testFinish:'settings',testClean:'settings'};
export const sectionPermission:Record<string,Permission>={users:'support',results:'audit',fulfillment:'fulfillment',wallets:'wallets',notifications:'jobs',jobs:'jobs',analytics:'audit',audit:'audit',team:'team',settings:'settings'};
export const serialize=(v:unknown)=>JSON.parse(JSON.stringify(v,(_,x)=>typeof x==='bigint'?x.toString():x));
export function pageInput(params:URLSearchParams){return z.object({page:z.coerce.number().int().min(1).max(100000).default(1),q:z.string().trim().max(100).default(''),status:z.string().max(40).default(''),category:z.union([z.literal(''),z.string().uuid()]).default('')}).parse(Object.fromEntries(params))}
async function validateBroadcastImage(tx:Prisma.TransactionClient,imageId?:string|null){
 if(imageId&&!await tx.managedMedia.findFirst({where:{id:imageId,purpose:'CATALOG'},select:{id:true}}))throw new AdminError(422,'Upload a validated catalog image first. Winner photographs cannot be broadcast.');
}
export async function opsMutation(client:PrismaClient,headers:Headers,action:OpsAction,raw:unknown,staff?:Awaited<ReturnType<typeof requireAdmin>>){
 if(!Object.hasOwn(schemas,action))throw new AdminError(404,'Unknown staff command.');
 const actor=staff??await requireAdmin(client,headers);
 assertPermission(actor.role,commandPermission[action]);
 if(action==='resultPublish'||action==='winnerPhoto')throw new AdminError(410,'Results publish automatically. Only Winners banners can be edited.');
 const input=schemas[action].parse(raw),hash=digest(JSON.stringify({action,input}));
 if(action==='suspend'&&actor.role!=='OWNER')throw new AdminError(403,'Only the Owner can change bidding access.');
 const adjusting=action==='walletCredit'||action==='walletDebit';
 if(adjusting&&actor.role!=='OWNER')throw new AdminError(403,'Only an administrator can adjust wallets.');
 const result=await measureAdmin('transaction',()=>client.$transaction(async tx=>{
  // Auction -> wallet (for bidding policy) -> staff. Team lock serializes grants.
  if(action==='auctionBroadcast'||action==='auctionBroadcastSchedule'||action==='fulfillment'||action==='deliveryDone'||action==='winnerPurchaseCost'||action==='winnerBanner')await tx.$queryRaw`SELECT id FROM "Auction" WHERE id=${(input as {auctionId:string}).auctionId} FOR UPDATE`;
  if('userId' in input)await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet:${input.userId}`},0))`;
  const owner=await requireAdmin(tx,headers,{permission:commandPermission[action],lock:true});
  if(adjusting&&(owner.role!=='OWNER'||owner.id!==actor.id||owner.sessionId!==actor.sessionId))throw new AdminError(403,'Sign in again to adjust a wallet.');
  const operationKey=`${actor.id}:${input.key}`;await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`admin:${operationKey}`},0))`;
  const old=await tx.adminAudit.findUnique({where:{operationKey}});if(old){if(old.requestHash!==hash)throw new AdminError(409,'Idempotency key changed.');return (old.details as {receipt:unknown}).receipt}
  let receipt:Record<string,unknown>={},target='';
  if(action==='auctionBroadcast'){
   const d=schemas.auctionBroadcast.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can broadcast.');
   const preview=await auctionBroadcastDraft(tx,d.auctionId);
   if(preview.draftHash!==d.draftHash)throw new AdminError(409,'The auction changed. Reload its preview before sending.');
   await validateBroadcastImage(tx,d.imageId);
   const job=await queueGlobal(tx,`broadcast:${owner.id}:${d.key}`,'BROADCAST',{
    auctionId:d.auctionId,body:d.text??preview.text,href:preview.miniAppPath,
    buttonLabel:d.buttonLabel??preview.buttonLabel,telegramOnly:true,
    ...(d.text===undefined?{promotionTitle:preview.title}:{}),
    ...(d.imageId===undefined?{imagePath:preview.imagePath}:d.imageId?{imageId:d.imageId}:{}),
   });
   receipt={id:job.id,state:'PENDING'};target=job.id;
  }else if(action==='auctionBroadcastSchedule'){
   const d=schemas.auctionBroadcastSchedule.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can change automatic auction broadcasts.');
   const {issue}=await readAuctionPromotion(tx,d.auctionId,owner.now);if(issue)throw new AdminError(422,issue);
   const current=await tx.auctionBroadcastPlan.findUnique({where:{auctionId:d.auctionId},select:{version:true}});
   if((current?.version??0)!==d.version)throw new AdminError(409,'Automatic broadcast settings changed. Reload before saving.');
   const [{now}]=await tx.$queryRaw<{now:Date}[]>`SELECT date_trunc('minute',clock_timestamp() AT TIME ZONE 'UTC') AS now`;
   const plan=await tx.auctionBroadcastPlan.upsert({where:{auctionId:d.auctionId},
    create:{auctionId:d.auctionId,enabled:d.enabled,intervalMinutes:d.intervalMinutes,dailyTimes:[...d.dailyTimes].sort(),enabledAt:d.enabled?now:null,updatedAt:now,version:1},
    update:{enabled:d.enabled,intervalMinutes:d.intervalMinutes,dailyTimes:[...d.dailyTimes].sort(),enabledAt:d.enabled?now:null,updatedAt:now,version:{increment:1}},
   });
   receipt={auctionId:plan.auctionId,enabled:plan.enabled,intervalMinutes:plan.intervalMinutes,dailyTimes:plan.dailyTimes,version:plan.version,enabledAt:plan.enabledAt};target=plan.auctionId;
  }else if(action==='broadcast'){
   const d=schemas.broadcast.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can broadcast.');
   let href=broadcastMiniAppPath(d.miniAppPath??'/');
   if(d.auctionCode)href=`/auctions/${d.auctionCode}`;
   const destination=await broadcastTarget(tx,href);
   await validateBroadcastImage(tx,d.imageId);
   const job=await queueGlobal(tx,`broadcast:${owner.id}:${d.key}`,'BROADCAST',{body:d.text,...destination,buttonLabel:broadcastButtonLabel(d.buttonLabel),telegramOnly:true,...(d.imageId?{imageId:d.imageId}:{})});
   receipt={id:job.id,state:'PENDING'};target=job.id;
  }else if(action==='broadcastStop'){
   const d=schemas.broadcastStop.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can stop a public campaign.');receipt=await stopBroadcast(tx,d.id);target=d.id;
  }else if(action==='broadcastResend'){
   const d=schemas.broadcastResend.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can resend a broadcast.');receipt=await resendBroadcast(tx,d.id,`broadcast:${owner.id}:${d.resendId}`);target=d.id;
  }else if(action==='broadcastDelete'){
   const d=schemas.broadcastDelete.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can delete broadcast messages.');receipt=await deleteBroadcastMessages(tx,d.id);target=d.id;
  }else if(action==='notificationDelete'){
   const d=schemas.notificationDelete.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can delete Telegram notifications.');
   const deletion=await queueNotificationDeletion(tx,d.id);
   receipt={id:d.id,deletionJobId:deletion.id,deletionState:deletion.state};target=d.id;
  }else if(adjusting){
   const d=walletChange.parse(input);
   receipt=await adjustPlayerCash(tx,action,d,owner.id,hash);
   target=d.userId;
  }else if(action==='suspend'){
   const d=schemas.suspend.parse(input);if(await tx.staffMember.findUnique({where:{userId:d.userId}}))throw new AdminError(409,'Manage staff access through Team.');
   if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can change bidding access.');
   await tx.userRestriction.upsert({where:{userId:d.userId},create:{userId:d.userId,suspended:d.suspended,reason:d.reason},update:{suspended:d.suspended,reason:d.reason}});receipt={userId:d.userId,suspended:d.suspended};target=d.userId;
  }else if(action==='winnerBanner'){
   receipt=await saveWinnerBanner(tx,owner,schemas.winnerBanner.parse(input));target=(input as {auctionId:string}).auctionId;
  }else if(action==='deliveryDone'||action==='winnerPurchaseCost'){
   const d=schemas[action].parse(input);
   const [settled,previous]=await Promise.all([tx.auctionSettlement.findUnique({where:{auctionId:d.auctionId}}),tx.fulfillmentCase.findUnique({where:{auctionId:d.auctionId}})]);
   if(settled?.outcome!=='WINNER'||!settled.winnerUserId)throw new AdminError(409,'A settled winner is required.');
   if(owner.role!=='OWNER'&&previous?.assignedTo!==owner.id)throw new AdminError(403,'You may complete only your assigned deliveries.');
   if((previous?.version??0)!==d.version)throw new AdminError(409,'Delivery changed. Refresh the winner details.');
   if(action==='winnerPurchaseCost'&&previous?.state!=='DELIVERED')throw new AdminError(409,'Record the purchase cost when completing this delivery.');
   if(action==='deliveryDone'&&previous?.state==='DELIVERED')throw new AdminError(409,'This item is already delivered.');
   const purchaseCostCents=BigInt(etbToCents(d.purchaseCostEtb));
   const data={state:'DELIVERED',note:d.reason,purchaseCostCents,deliveredAt:owner.now,contactDeleteAt:new Date(owner.now.getTime()+30*86400000)};
   const row=action==='winnerPurchaseCost'
    ?await tx.fulfillmentCase.update({where:{auctionId:d.auctionId},data:{purchaseCostCents,version:{increment:1}}})
    :await tx.fulfillmentCase.upsert({where:{auctionId:d.auctionId},create:{auctionId:d.auctionId,userId:settled.winnerUserId,...data},update:{...data,version:{increment:1}}});
   receipt={auctionId:row.auctionId,state:row.state,version:row.version,deliveredAt:row.deliveredAt?.toISOString()??null,purchaseCostEtb:centsToEtb(purchaseCostCents)};target=row.auctionId;
  }else if(action==='fulfillment'){
   const d=schemas.fulfillment.parse(input),settled=await tx.auctionSettlement.findUnique({where:{auctionId:d.auctionId}});
   if(settled?.outcome!=='WINNER'||!settled.winnerUserId)throw new AdminError(409,'A settled winner is required.');
   const previous=await tx.fulfillmentCase.findUnique({where:{auctionId:d.auctionId}});
   if(owner.role!=='OWNER'&&(previous?.assignedTo!==owner.id||d.assignedTo!==undefined))throw new AdminError(403,'Only the Owner assigns cases; you may work only on your assignments.');
   if((previous?.version??0)!==d.version)throw new AdminError(409,'Fulfillment changed. Reload.');
   if(d.assignedTo){const staff=await tx.staffMember.findUnique({where:{userId:d.assignedTo}});if(!staff?.active||!permissions(staff.role).includes('fulfillment'))throw new AdminError(422,'Choose an active fulfillment staff member.');}
   const state=previous?.state??'PENDING',transitions:Record<string,string[]>={PENDING:['PENDING'],CLAIMED:['CLAIMED','PACKING','DISPUTED'],PACKING:['PACKING','SHIPPED','DISPUTED'],SHIPPED:['SHIPPED','DELIVERED','DISPUTED'],DELIVERED:['DELIVERED','DISPUTED'],DISPUTED:['DISPUTED','CLAIMED','PACKING','SHIPPED','DELIVERED']};
   if(!transitions[state].includes(d.state))throw new AdminError(409,'The winner must claim before packing; confirm each delivery step.');
   if(d.state==='SHIPPED'&&!d.tracking)throw new AdminError(422,'Record a shipment reference.');
   if(d.purchaseCostEtb!==undefined&&d.state!=='DELIVERED')throw new AdminError(422,'Record the purchase cost when completing this delivery.');
   const purchaseCostCents=d.purchaseCostEtb===undefined?previous?.purchaseCostCents:BigInt(etbToCents(d.purchaseCostEtb));
   if(d.state==='DELIVERED'&&state!=='DELIVERED'&&purchaseCostCents==null)throw new AdminError(422,'Enter the product purchase cost in ETB before marking it delivered.');
   const data={state:d.state,tracking:d.tracking,note:d.reason,...(d.assignedTo!==undefined?{assignedTo:d.assignedTo}:{}),...(d.state==='DELIVERED'?{deliveredAt:owner.now,contactDeleteAt:new Date(owner.now.getTime()+30*86400000),purchaseCostCents}:{})};
   const row=await tx.fulfillmentCase.upsert({where:{auctionId:d.auctionId},create:{auctionId:d.auctionId,userId:settled.winnerUserId,...data},update:{...data,version:{increment:1}}});
   receipt={auctionId:row.auctionId,state:row.state,version:row.version};target=row.auctionId;
  }else if(action==='testStart'){
   const d=schemas.testStart.parse(input);if(owner.role!=='OWNER')throw new AdminError(403,'Only the Owner can create a private test run.');if(!(demoBidAllowed()||stagingDemoEnabled()))throw new AdminError(409,'Private test runs require the isolated local test or pinned staging capability.');
   const category=await tx.category.findFirst({where:{visible:true,requiresEligibilityReview:false},orderBy:{id:'asc'}});if(!category)throw new AdminError(409,'Create one standard category before starting a test run.');
   const runId=randomUUID(),marker=runId.slice(0,8),now=owner.now,productId=randomUUID(),auctionId=randomUUID();
   await tx.testRun.create({data:{id:runId,state:'RUNNING',label:d.label,actorId:owner.id}});
   await tx.product.create({data:{id:productId,slug:`test-run-${marker}`,title:`TEST ${d.label}`,description:'Private disposable auction. No real item, payment, delivery or external notification.',condition:'TEST ONLY',categoryId:category.id,isDemo:true,visible:true,testRunId:runId,images:{create:{path:'/catalog/phone.svg',alt:'Private test auction illustration',sourceType:'ORIGINAL'}}}});
   await tx.auction.create({data:{id:auctionId,code:`TEST-${marker.toUpperCase()}`,slug:`test-run-${marker}`,productId,categoryId:category.id,status:'LIVE',startsAt:new Date(now.getTime()-60000),endsAt:new Date(now.getTime()+15*60000),publishedAt:now,isDemo:true,isSettlementFixture:true,testRunId:runId,fulfillmentSummary:'TEST ONLY · no delivery',fulfillmentRegion:'TEST ONLY',presentation:{title:`TEST ${d.label}`,description:'Private disposable auction. No real item or delivery.',condition:'TEST ONLY',images:[{path:'/catalog/phone.svg',alt:'Private test auction illustration',sourceType:'ORIGINAL'}]},terms:{create:{ruleVersion:RULE_V3,minParticipants:V2_MIN_PARTICIPANTS,minPoints:'1',maxPoints:'100',stepPoints:'0.01',entryFeePoints:'1',maxDistinctBids:100,noWinnerTerms:V2_FALLBACK_TERMS+' '+V3_AMOUNT_TERMS,cancellationTerms:V2_CANCELLATION_TERMS,fulfillmentSnapshot:'TEST ONLY',publishedEndsAt:new Date(now.getTime()+15*60000),maxExtensionMinutes:60,allowPaidShortening:true,shortenNoticeMinutes:5}},feeRevisions:{create:{version:1,feePoints:'1',effectiveAt:now,actorId:owner.id,reason:'Private test run initial fee'}}}});
   const actors=[];for(let index=0;index<2;index++){const userId=`demo-showcase-${marker}-${index}`;await tx.user.create({data:{id:userId,name:`TEST player ${index+1}`}});await tx.testRunActor.create({data:{testRunId:runId,userId,label:`Player ${index+1}`}});await creditTestRunPoints(tx,userId,'100',`demo-showcase:${runId}:${index}`);actors.push({userId,label:`Player ${index+1}`,balance:'100'})}
   await submitBidInTransaction(tx,{userId:actors[0].userId,auctionSlug:`test-run-${marker}`,amount:'1.01',feeVersion:1,key:randomUUID()});await submitBidInTransaction(tx,{userId:actors[1].userId,auctionSlug:`test-run-${marker}`,amount:'1.02',feeVersion:1,key:randomUUID()});
   await tx.notificationInbox.createMany({data:actors.map((testActor,index)=>({key:`test-run:${runId}:simulated:${index}`,userId:testActor.userId,kind:'TEST_SIMULATED',title:'TEST notification',body:'Simulated only. No Telegram message was sent.',href:`/auctions/test-run-${marker}`,testRunId:runId}))});
   receipt={id:runId,state:'RUNNING',auctionId,auctionCode:`TEST-${marker.toUpperCase()}`,actors,notifications:'SIMULATED'};target=runId;
  }else if(action==='testFinish'){
   const d=schemas.testFinish.parse(input);if(owner.role!=='OWNER'||!(demoBidAllowed()||stagingDemoEnabled()))throw new AdminError(403,'Private test capability is required.');const run=await tx.testRun.findUniqueOrThrow({where:{id:d.id},include:{auctions:true}});if(run.state!=='RUNNING')throw new AdminError(409,'Only a running test can be finished.');
   for(const auction of run.auctions){await tx.auction.update({where:{id:auction.id},data:{endsAt:new Date(owner.now.getTime()-1)}});await closeAuctionInTransaction(tx,auction.id)}await tx.testRun.update({where:{id:run.id},data:{state:'FINISHED',finishedAt:owner.now}});receipt={id:run.id,state:'FINISHED',auctions:run.auctions.length};target=run.id;
  }else if(action==='testClean'){
   const d=schemas.testClean.parse(input);if(owner.role!=='OWNER'||!(demoBidAllowed()||stagingDemoEnabled()))throw new AdminError(403,'Private test capability is required.');const run=await tx.testRun.findUniqueOrThrow({where:{id:d.id}});if(!['FINISHED','FAILED'].includes(run.state))throw new AdminError(409,'Finish the test run before cleanup.');await tx.$executeRaw`SELECT cleanup_test_run(${run.id})`;receipt={id:run.id,state:'CLEANED',deleted:true};target=run.id;
  }else if(action==='retry'){
   const d=schemas.retry.parse(input);await tx.$queryRaw`SELECT id FROM "Outbox" WHERE id=${d.id} FOR UPDATE`;
   const row=await tx.outbox.findUniqueOrThrow({where:{id:d.id}});if(row.state!=='FAILED')throw new AdminError(409,'Only terminal failed delivery can be retried.');
   if(row.lastError==='CHAT_BLOCKED'){const user=await tx.user.findUnique({where:{id:(row.payload as {recipientUserId:string}).recipientUserId},select:{telegramId:true}});const chat=user?.telegramId?await tx.botChat.findUnique({where:{telegramId:user.telegramId}}):null;if(!chat||chat.blocked)throw new AdminError(409,'The user must restart the private bot chat first.');}
   await tx.outbox.update({where:{id:d.id},data:{state:'PENDING',attempts:0,nextAttemptAt:owner.now,lastError:null}});receipt={id:d.id,state:'PENDING'};target=d.id;
  }
  await tx.adminAudit.create({data:{actorId:owner.id,action:`OPS_${action.toUpperCase()}`,target,operationKey,requestHash:hash,details:{sessionId:owner.sessionId,reason:input.reason,receipt:serialize(receipt)}}});return receipt;
 },{timeout:30000,maxWait:10000}));
 if(action==='winnerBanner')await measureAdmin('public_cache',clearPublicDataCache);
 return result;
}
export async function opsRead(client:PrismaClient,headers:Headers,path:string[],params:URLSearchParams){
 const section=path[0],permission=sectionPermission[section];if(!permission)throw new AdminError(404,'Admin resource not found.');
 const actor=await requireAdmin(client,headers,{permission}),{page,q,status}=pageInput(params),take=25,skip=(page-1)*take;
 const result=(items:unknown,total:number)=>serialize({items,total,page,totalPages:Math.ceil(total/take)});
 if(section==='fulfillment'&&path[1]==='staff'){if(actor.role!=='OWNER')throw new AdminError(403,'Only the Owner assigns deliveries.');const where:Prisma.StaffMemberWhereInput={active:true,role:{in:['OWNER','FULFILLMENT']},...(q?{user:{OR:[{name:{contains:q,mode:'insensitive'}},{email:{contains:q,mode:'insensitive'}}]}}:{})};return result(await client.staffMember.findMany({where,select:{userId:true,user:{select:{name:true,email:true}}},orderBy:{userId:'asc'},skip,take}),await client.staffMember.count({where}));}
 if(section==='team'){const where:Prisma.StaffMemberWhereInput=q?{user:{email:{contains:q,mode:'insensitive'}}}:{};return result(await client.staffMember.findMany({where,select:{userId:true,role:true,active:true,createdAt:true,user:{select:{email:true}}},orderBy:{userId:'asc'},skip,take}),await client.staffMember.count({where}))}
 if(section==='users')return serialize(await peopleRead(client,actor,path,{page,q,status}));
 if(section==='results'&&path[1])return serialize(await readResultReview(client,path[1],page,actor.now));
 if(section==='results'){const where:Prisma.AuctionSettlementWhereInput={publication:{is:{publishedAt:{lte:actor.now}}},auction:{status:{in:['CLOSED','CANCELLED']},testRunId:null,...(q?{OR:[{code:{contains:q,mode:'insensitive'}},{product:{title:{contains:q,mode:'insensitive'}}}]}:{})},...(status?{outcome:status}:{})};return result(await client.auctionSettlement.findMany({where,select:{ruleVersion:true,auctionId:true,outcome:true,completedAt:true,winningPoints:true,winner:{select:{id:true,name:true}},auction:{select:{code:true,isDemo:true,presentation:true,product:{select:{title:true,images:{select:{path:true,alt:true},take:1}}}}}},orderBy:[{completedAt:'desc'},{id:'asc'}],skip,take}),await client.auctionSettlement.count({where}))}
 if(section==='fulfillment'){
  if(path[1]){const row=await client.fulfillmentCase.findUnique({where:{auctionId:path[1]}});if(!row||actor.role!=='OWNER'&&row.assignedTo!==actor.id)throw new AdminError(404,'Assigned fulfillment not found.');const {contactCipher,purchaseCostCents,...safe}=row;await client.adminAudit.create({data:{actorId:actor.id,action:'FULFILLMENT_CONTACT_READ',target:row.auctionId,details:{}}});return {...safe,purchaseCostEtb:purchaseCostCents==null?null:centsToEtb(purchaseCostCents),contact:contactCipher?JSON.parse(openContact(contactCipher)):null}}
  return serialize(await peopleRead(client,actor,path,{page,q,status}));
 }
 if(section==='wallets'){
  if(path[1]==='operations'&&path[2]){const op=await client.operation.findUniqueOrThrow({where:{id:path[2]},select:{id:true,scope:true,createdAt:true,journal:{select:{id:true,kind:true,createdAt:true,postings:{select:{accountId:true,delta:true}}}}}});return serialize(op)}
  if(path[1]){const wallet=await client.wallet.findUniqueOrThrow({where:{id:path[1]},select:{id:true,userId:true,user:{select:{name:true}},accounts:{select:{id:true,kind:true,balance:true}},holds:{select:{auctionId:true,points:true}}}});const where={userId:wallet.userId};return serialize({...wallet,operations:await client.operation.findMany({where,select:{id:true,scope:true,createdAt:true},orderBy:[{createdAt:'desc'},{id:'asc'}],skip,take}),total:await client.operation.count({where}),page})}
  const where:Prisma.WalletWhereInput=q?{OR:[{userId:{contains:q}},{user:{name:{contains:q,mode:'insensitive'}}}]}:{};return result(await client.wallet.findMany({where,select:{id:true,userId:true,user:{select:{name:true}},accounts:{select:{kind:true,balance:true}},holds:{select:{points:true}}},orderBy:{id:'asc'},skip,take}),await client.wallet.count({where}));
 }
 if(section==='notifications'&&path[1]==='auction'&&path[2]){if(actor.role!=='OWNER')throw new AdminError(403,'Only the Owner can broadcast.');return serialize(await auctionBroadcastDraft(client,z.string().uuid().parse(path[2])))}
 if(section==='notifications'&&path[1]==='audience'&&path.length===2){if(actor.role!=='OWNER')throw new AdminError(403,'Only the Owner can view the broadcast audience.');return broadcastAudience(client,actor.now)}
 if(section==='notifications'){
  const source=params.get('source');
  return serialize(await broadcastHistory(client,{
   page,q,view:params.get('view')==='active'?'active':'history',
   source:source==='automatic'||source==='manual'?source:'all',
  }));
 }
 if(section==='jobs'){const where:Prisma.OutboxWhereInput={...(status?{state:status}:{}),...(q?{kind:{contains:q,mode:'insensitive'}}:{})};return result(await client.outbox.findMany({where,select:{id:true,kind:true,state:true,attempts:true,nextAttemptAt:true,lastError:true,createdAt:true,sentAt:true},orderBy:[{createdAt:'desc'},{id:'asc'}],skip,take}),await client.outbox.count({where}))}
 if(section==='audit'&&path[1]){const row=await client.adminAudit.findUniqueOrThrow({where:{id:path[1]},select:{id:true,actorId:true,action:true,target:true,createdAt:true,details:true}});const staff=await client.user.findUnique({where:{id:row.actorId},select:{name:true,email:true}});const detail=row.details as Record<string,unknown>;return serialize({...row,actorLabel:staff?.email??staff?.name??'Former staff member',details:{reason:typeof detail.reason==='string'?detail.reason:'No reason recorded'}})}
 if(section==='audit'){const where:Prisma.AdminAuditWhereInput={...(q?{action:{contains:q,mode:'insensitive'}}:{})};const rows=await client.adminAudit.findMany({where,select:{id:true,actorId:true,action:true,target:true,createdAt:true},orderBy:[{createdAt:'desc'},{id:'asc'}],skip,take});const actors=await client.user.findMany({where:{id:{in:rows.map(r=>r.actorId)}},select:{id:true,name:true,email:true}});return result(rows.map(r=>({...r,actorLabel:actors.find(a=>a.id===r.actorId)?.email??'Former staff member'})),await client.adminAudit.count({where}))}
 if(section==='analytics'){const from=params.get('from'),to=params.get('to');const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);const range={...(from?{gte:new Date(date.parse(from))}:{}),...(to?{lt:new Date(new Date(date.parse(to)).getTime()+86400000)}:{})};if(from&&to&&from>to)throw new AdminError(422,'Start date must precede end date.');return serialize({outcomes:await client.auctionSettlement.groupBy({by:['outcome'],where:{completedAt:range,auction:{testRunId:null}},_count:{id:true}}),participants:Number((await client.$queryRaw<{count:bigint}[]>(Prisma.sql`SELECT COUNT(DISTINCT b."userId") AS count FROM "Bid" b JOIN "Auction" a ON a.id=b."auctionId" WHERE a."testRunId" IS NULL ${from?Prisma.sql`AND b."acceptedAt">=${new Date(from)}`:Prisma.empty} ${to?Prisma.sql`AND b."acceptedAt"<${new Date(new Date(to).getTime()+86400000)}`:Prisma.empty}`))[0].count),acceptedBids:await client.bid.count({where:{acceptedAt:range,auction:{testRunId:null}}}),demoBids:await client.bid.count({where:{acceptedAt:range,auction:{testRunId:null,isDemo:true}}}),points:await client.ledgerAccount.groupBy({by:['kind'],_sum:{balance:true}}),delivery:await client.outbox.groupBy({by:['state'],where:{createdAt:range,testRunId:null},_count:{id:true}})})}
 if(section==='settings'){let email='Unavailable — configure a production provider';try{emailAdapter();email=process.env.EMAIL_TRANSPORT==='resend'?'Resend configured — delivery is not verified by this page':'Local test sink only'}catch{}return serialize({email,payments:arifPayAvailability().enabled?'ArifPay direct checkout enabled':arifPayAvailability().recoveryEnabled?'New ArifPay checkout paused; existing payments can still be verified':'ArifPay direct checkout and provider checks disabled',contactRetention:'Encrypted delivery contact is deleted 30 days after delivery. Resolve disputes before resuming deletion.',securityReview:'Independent staff-auth security review remains a release check.',testModeAvailable:actor.role==='OWNER'&&(demoBidAllowed()||stagingDemoEnabled()),testRuns:actor.role==='OWNER'?await client.testRun.findMany({orderBy:[{createdAt:'desc'},{id:'asc'}],take:10,include:{_count:{select:{auctions:true,actors:true,inbox:true,outbox:true}}}}):[]})}
 throw new AdminError(404,'Admin resource not found.');
}
