import type {Prisma,PrismaClient} from '@prisma/client';
import {z} from 'zod';
import {channelPostKind} from '@/lib/channel-post';
import {TELEGRAM_CHANNEL_URL} from '@/lib/telegram-community';
import {channelAuctionCode,channelPostFields,channelPostMiniAppUrl,channelPostPayload} from '../notifications/channel-post-payload';
import {requireAdmin} from './boundary';
import {AdminError} from './errors';
import {auctionBroadcastDraft} from './auction-broadcast';
import {digest} from './crypto';
import {lockAuctionMaintenance,readAuctionMaintenance} from '../auctions/maintenance';
import {telegramMessageDeletable} from '../notifications/broadcast-delete';

export async function requireChannelPostAdmin(client:Prisma.TransactionClient,headers:Headers,lock=false){
  const actor=await requireAdmin(client,headers,{permission:'jobs',lock});
  if(actor.role!=='OWNER')throw new AdminError(403,'Only the Owner can manage channel posts.');
  return actor;
}

export async function loadChannelAuction(client:Prisma.TransactionClient,code:string){
  const auction=await client.auction.findUnique({
    where:{publicCode:Number(channelAuctionCode.parse(code))},
    select:{id:true,presentation:true,product:{select:{title:true}}},
  });
  if(!auction)throw new AdminError(404,'Auction not found. Enter its public number.');
  const draft=await auctionBroadcastDraft(client,auction.id);
  const presentation=auction.presentation as {title?:string}|null;
  return {...draft,title:presentation?.title||auction.product?.title||draft.title};
}

async function prepareChannelPost(client:Prisma.TransactionClient,input:z.infer<typeof channelPostFields>){
  if(input.destination==='auction'&&!input.auctionCode)throw new AdminError(422,'Load an auction for the first button.');
  if(input.imageId&&!await client.managedMedia.findFirst({where:{id:input.imageId,purpose:'CATALOG'},select:{id:true}})){
    throw new AdminError(422,'Upload a validated catalog image first. Winner photographs cannot be used in channel posts.');
  }
  const auction=input.auctionCode?await loadChannelAuction(client,input.auctionCode):null;
  const miniAppUrl=channelPostMiniAppUrl(input.destination,input.auctionCode);
  if(!miniAppUrl)throw new AdminError(503,'Configure the LowWin Telegram bot before posting.');
  const payload={
    ...input,auctionId:auction?.id??null,imagePath:input.imageId?`/api/media/${input.imageId}`:auction?.imagePath??null,
    auctionSnapshot:auction?.draftHash??null,miniAppUrl,
  };
  return {payload,previewHash:digest(JSON.stringify(payload))};
}

export function previewChannelPost(client:PrismaClient,raw:unknown){
  return prepareChannelPost(client,channelPostFields.parse(raw));
}

const confirmation=channelPostFields.extend({
  key:z.uuid(),previewHash:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
const postAction=z.object({id:z.uuid(),key:z.uuid(),reason:z.string().trim().min(5).max(500)}).strict();
const safeRetryErrors=new Set(['CHANNEL_POST_PERMISSION_REQUIRED','CHANNEL_POST_REJECTED','CHANNEL_POST_PREPARATION_FAILED','RATE_LIMIT']);

export async function queueChannelPost(client:PrismaClient,headers:Headers,raw:unknown){
  const {key,previewHash,...input}=confirmation.parse(raw);
  const operationKey=`channel-post:${key}`;
  const requestHash=digest(JSON.stringify({input,previewHash}));
  return client.$transaction(async tx=>{
    await lockAuctionMaintenance(tx);
    const actor=await requireChannelPostAdmin(tx,headers,true);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey},0))`;
    const prior=await tx.adminAudit.findUnique({where:{operationKey}});
    if(prior){
      if(prior.actorId!==actor.id||prior.requestHash!==requestHash)throw new AdminError(409,'This post key was used for different content.');
      return {id:prior.target};
    }
    if((await readAuctionMaintenance(tx)).halted)throw new AdminError(503,'Channel posting is paused during maintenance.');
    const reviewed=await prepareChannelPost(tx,input);
    if(reviewed.previewHash!==previewHash)throw new AdminError(409,'The auction or button changed. Review the post again.');
    const post=await tx.outbox.create({
      data:{key:operationKey,kind:channelPostKind,payload:reviewed.payload},
      select:{id:true},
    });
    await tx.adminAudit.create({data:{
      actorId:actor.id,action:'QUEUE_TELEGRAM_CHANNEL_POST',target:post.id,operationKey,requestHash,
      details:{auctionId:reviewed.payload.auctionId,imageId:reviewed.payload.imageId??null,channel:TELEGRAM_CHANNEL_URL},
    }});
    return post;
  });
}

export async function channelPostHistory(client:PrismaClient,page:number){
  const size=25,where={kind:channelPostKind,testRunId:null};
  const [rows,total]=await Promise.all([
    client.outbox.findMany({
      where,skip:(page-1)*size,take:size,orderBy:[{createdAt:'desc'},{id:'desc'}],
      select:{id:true,state:true,lastError:true,payload:true,createdAt:true,telegramMessage:{select:{messageId:true,sentAt:true,deletionState:true,deletionError:true}}},
    }),
    client.outbox.count({where}),
  ]);
  return {page,total,totalPages:Math.ceil(total/size),items:rows.map(row=>{
    const post=channelPostPayload.safeParse(row.payload);
    const message=row.telegramMessage,now=new Date();
    const url=row.state==='SENT'&&message&&message.deletionState!=='DELETED'?`${TELEGRAM_CHANNEL_URL}/${message.messageId}`:null;
    const canDeleteMessage=!!message&&telegramMessageDeletable(message.sentAt,now)&&['DELIVERED','FAILED','UNAVAILABLE'].includes(message.deletionState);
    const uncertain=row.lastError==='CHANNEL_POST_UNCONFIRMED'||row.lastError==='CHANNEL_POST_SENDING';
    return {
      id:row.id,state:row.state,error:row.lastError,createdAt:row.createdAt.toISOString(),url,
      caption:post.data?.caption??'',auctionCode:post.data?.auctionCode??null,
      destination:post.data?.destination??null,
      hasTelegramMessage:!!message,
      deleted:row.lastError==='CHANNEL_POST_DELETED'||message?.deletionState==='DELETED',
      resendable:row.lastError==='CHANNEL_POST_DELETED'||message?.deletionState==='DELETED',
      retryable:row.state==='FAILED'&&!message&&safeRetryErrors.has(row.lastError??''),
      deletable:message?canDeleteMessage:row.state!=='SENT'&&!uncertain&&row.lastError!=='CHANNEL_POST_DELETED',
      deletionState:message?.deletionState??null,
      deletionError:message?.deletionError??null,
      deletionExpired:!!message&&!telegramMessageDeletable(message.sentAt,now)&&message.deletionState==='DELIVERED',
    };
  })};
}

export async function retryChannelPost(client:PrismaClient,headers:Headers,raw:unknown){
  const input=postAction.parse(raw),operationKey=`channel-post-retry:${input.key}`;
  const requestHash=digest(JSON.stringify(input));
  return client.$transaction(async tx=>{
    await lockAuctionMaintenance(tx);
    const actor=await requireChannelPostAdmin(tx,headers,true);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey},0))`;
    const prior=await tx.adminAudit.findUnique({where:{operationKey}});
    if(prior){
      if(prior.actorId!==actor.id||prior.requestHash!==requestHash)throw new AdminError(409,'This channel post action key was used for different content.');
      return (prior.details as {receipt:unknown}).receipt;
    }
    await tx.$queryRaw`SELECT id FROM "Outbox" WHERE id=${input.id} FOR UPDATE`;
    const row=await tx.outbox.findUnique({where:{id:input.id}});
    if(!row||row.kind!==channelPostKind||row.testRunId)throw new AdminError(404,'Channel post not found.');
    if((await readAuctionMaintenance(tx)).halted)throw new AdminError(503,'Channel posting is paused during maintenance.');
    if(row.state!=='FAILED'||!safeRetryErrors.has(row.lastError??''))throw new AdminError(409,'This channel post is not safe to retry. Check the channel if Telegram delivery was uncertain.');
    if(await tx.telegramMessage.findUnique({where:{outboxId:row.id},select:{id:true}}))throw new AdminError(409,'Telegram already recorded this post. Delete it from the channel before posting again.');
    const updated=await tx.outbox.update({where:{id:row.id},data:{
      state:'PENDING',attempts:0,nextAttemptAt:actor.now,lastError:null,leaseToken:null,leaseUntil:null,claimedAt:null,sentAt:null,
    },select:{id:true,state:true}});
    const receipt={id:updated.id,state:updated.state};
    await tx.adminAudit.create({data:{actorId:actor.id,action:'RETRY_TELEGRAM_CHANNEL_POST',target:row.id,operationKey,requestHash,details:{reason:input.reason,receipt}}});
    return receipt;
  },{timeout:30000,maxWait:10000});
}

export async function deleteChannelPost(client:PrismaClient,headers:Headers,raw:unknown){
  const input=postAction.parse(raw),operationKey=`channel-post-delete:${input.key}`;
  const requestHash=digest(JSON.stringify(input));
  return client.$transaction(async tx=>{
    const actor=await requireChannelPostAdmin(tx,headers,true);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey},0))`;
    const prior=await tx.adminAudit.findUnique({where:{operationKey}});
    if(prior){
      if(prior.actorId!==actor.id||prior.requestHash!==requestHash)throw new AdminError(409,'This channel post action key was used for different content.');
      return (prior.details as {receipt:unknown}).receipt;
    }
    await tx.$queryRaw`SELECT id FROM "Outbox" WHERE id=${input.id} FOR UPDATE`;
    const row=await tx.outbox.findUnique({where:{id:input.id}});
    if(!row||row.kind!==channelPostKind||row.testRunId)throw new AdminError(404,'Channel post not found.');
    let receipt:{id:string;state:string;telegram:boolean};
    const message=await tx.telegramMessage.findUnique({where:{outboxId:row.id}});
    if(message){
      await tx.$queryRaw`SELECT id FROM "TelegramMessage" WHERE id=${message.id} FOR UPDATE`;
      const current=await tx.telegramMessage.findUniqueOrThrow({where:{id:message.id}});
      if(current.deletionState==='DELETED')receipt={id:row.id,state:'DELETED',telegram:true};
      else if(current.deletionState==='QUEUED')receipt={id:row.id,state:'QUEUED',telegram:true};
      else if(!telegramMessageDeletable(current.sentAt,actor.now)){
        await tx.telegramMessage.update({where:{id:current.id},data:{deletionState:'UNAVAILABLE',deletionRequestedAt:actor.now,deletionError:'TELEGRAM_DELETE_WINDOW_EXPIRED'}});
        receipt={id:row.id,state:'UNAVAILABLE',telegram:true};
      }else if(!['DELIVERED','FAILED','UNAVAILABLE'].includes(current.deletionState)){
        throw new AdminError(409,'Telegram no longer allows this post to be deleted.');
      }else{
        const deleteKey=`telegram-delete:${current.id}`;
        const job=await tx.outbox.findUnique({where:{key:deleteKey},select:{id:true,state:true}});
        if(job?.state==='PENDING'){
          receipt={id:row.id,state:'QUEUED',telegram:true};
        }else if(job?.state==='FAILED'){
          await tx.outbox.update({where:{id:job.id},data:{state:'PENDING',attempts:0,nextAttemptAt:actor.now,lastError:null,leaseToken:null,leaseUntil:null,claimedAt:null,sentAt:null}});
          receipt={id:row.id,state:'QUEUED',telegram:true};
        }else if(job){
          throw new AdminError(409,'Telegram deletion could not be queued again. Refresh the delivery history.');
        }else{
          await tx.outbox.create({data:{key:deleteKey,kind:'TELEGRAM_DELETE',payload:{telegramMessageId:current.id}}});
          receipt={id:row.id,state:'QUEUED',telegram:true};
        }
        await tx.telegramMessage.update({where:{id:current.id},data:{deletionState:'QUEUED',deletionRequestedAt:actor.now,deletionError:null}});
      }
    }else{
      if(row.state==='SENT'||row.lastError==='CHANNEL_POST_UNCONFIRMED'||row.lastError==='CHANNEL_POST_SENDING'){
        throw new AdminError(409,'Telegram delivery is uncertain. Check the channel before deleting or retrying this post.');
      }
      if(row.lastError==='CHANNEL_POST_DELETED')receipt={id:row.id,state:'DELETED',telegram:false};
      else{
        await tx.outbox.update({where:{id:row.id},data:{state:'SKIPPED',lastError:'CHANNEL_POST_DELETED',leaseToken:null,leaseUntil:null,claimedAt:null,nextAttemptAt:actor.now,sentAt:null}});
        receipt={id:row.id,state:'DELETED',telegram:false};
      }
    }
    await tx.adminAudit.create({data:{actorId:actor.id,action:'DELETE_TELEGRAM_CHANNEL_POST',target:row.id,operationKey,requestHash,details:{reason:input.reason,receipt}}});
    return receipt;
  },{timeout:30000,maxWait:10000});
}

export async function resendChannelPost(client:PrismaClient,headers:Headers,raw:unknown){
  const input=postAction.parse(raw),operationKey=`channel-post-resend:${input.key}`;
  const requestHash=digest(JSON.stringify(input));
  return client.$transaction(async tx=>{
    await lockAuctionMaintenance(tx);
    const actor=await requireChannelPostAdmin(tx,headers,true);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey},0))`;
    const prior=await tx.adminAudit.findUnique({where:{operationKey}});
    if(prior){
      if(prior.actorId!==actor.id||prior.requestHash!==requestHash)throw new AdminError(409,'This channel post action key was used for different content.');
      return (prior.details as {receipt:unknown}).receipt;
    }
    await tx.$queryRaw`SELECT id FROM "Outbox" WHERE id=${input.id} FOR UPDATE`;
    const row=await tx.outbox.findUnique({where:{id:input.id}});
    if(!row||row.kind!==channelPostKind||row.testRunId)throw new AdminError(404,'Channel post not found.');
    if((await readAuctionMaintenance(tx)).halted)throw new AdminError(503,'Channel posting is paused during maintenance.');
    const message=await tx.telegramMessage.findUnique({where:{outboxId:row.id},select:{deletionState:true}});
    if(row.lastError!=='CHANNEL_POST_DELETED'&&message?.deletionState!=='DELETED')throw new AdminError(409,'Only a deleted channel post can be resent.');
    const post=channelPostPayload.safeParse(row.payload);
    if(!post.success)throw new AdminError(409,'This post can no longer be resent because its saved content is invalid.');
    const queued=await tx.outbox.create({
      data:{key:`channel-post-resend:${actor.id}:${input.key}`,kind:channelPostKind,payload:post.data as Prisma.InputJsonValue},
      select:{id:true,state:true},
    });
    const receipt={id:queued.id,state:queued.state};
    await tx.adminAudit.create({data:{actorId:actor.id,action:'RESEND_TELEGRAM_CHANNEL_POST',target:row.id,operationKey,requestHash,details:{reason:input.reason,receipt}}});
    return receipt;
  },{timeout:30000,maxWait:10000});
}
