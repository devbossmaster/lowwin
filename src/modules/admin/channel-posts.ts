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
      select:{id:true,state:true,lastError:true,payload:true,createdAt:true,telegramMessage:{select:{messageId:true}}},
    }),
    client.outbox.count({where}),
  ]);
  return {page,total,totalPages:Math.ceil(total/size),items:rows.map(row=>{
    const post=channelPostPayload.safeParse(row.payload);
    const url=row.state==='SENT'&&row.telegramMessage?`${TELEGRAM_CHANNEL_URL}/${row.telegramMessage.messageId}`:null;
    return {
      id:row.id,state:row.state,error:row.lastError,createdAt:row.createdAt.toISOString(),url,
      caption:post.data?.caption??'',auctionCode:post.data?.auctionCode??null,
      destination:post.data?.destination??null,
    };
  })};
}
