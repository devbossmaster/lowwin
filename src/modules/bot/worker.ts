import {BotError,type Bot} from 'grammy';
import type {Update} from 'grammy/types';
import {Prisma,type PrismaClient} from '@prisma/client';
import {acceptOwnContact,contactBotId} from '../auth/own-contact';
import {TelegramRateDeferredError} from '../notifications/telegram-rate';

/** Contact proof is committed before any optional bot delivery. Ordinary bot
 * commands run after the inbox claim commits, avoiding nested DB queries and
 * Telegram HTTP while the contact transaction owns locks/connections. */
export async function processOneUpdate(client:PrismaClient,bot:Bot,updateId?:bigint){
 const claim=await client.$transaction(async tx=>{
  const rows=await tx.$queryRaw<Array<{updateId:bigint;payload:unknown;attempts:number;botId:string|null}>>`
   SELECT "updateId",payload,attempts,"botId" FROM "BotUpdate"
   WHERE "processedAt" IS NULL AND "nextAttemptAt"<=(clock_timestamp() AT TIME ZONE 'UTC') AND attempts<8
   ${updateId===undefined?Prisma.empty:Prisma.sql`AND "updateId"=${updateId}`}
   ORDER BY "updateId" FOR UPDATE SKIP LOCKED LIMIT 1`;
  const row=rows[0];if(!row)return null;
  const update=row.payload as Update,m='message' in update?update.message:undefined;
  // The private chat itself identifies the recipient of this service event.
  // Telegram can grant write access without a /start command or a contact share.
  if(m?.write_access_allowed&&m.chat?.type==='private'&&Number.isSafeInteger(m.chat.id)&&m.chat.id>0&&
    !m.forward_origin&&row.botId===contactBotId()){
   const chatId=String(m.chat.id);
   // A queued grant may predate a block already recorded by the sender.
   await tx.botChat.createMany({data:[{telegramId:chatId,chatId}],skipDuplicates:true});
   await tx.botUpdate.update({where:{updateId:row.updateId},data:{processedAt:new Date(),payload:{},lastError:null}});
   return {handled:true as const};
  }
  if(m?.chat.type==='private'&&m.from&&!m.from.is_bot&&m.from.id===m.chat.id&&!m.forward_origin&&(m.contact||m.text?.match(/^\/start(?:@[a-zA-Z0-9_]+)?(?:\s|$)/)&&m.entities?.some(e=>e.type==='bot_command'&&e.offset===0)))await tx.botChat.upsert({where:{telegramId:String(m.from.id)},create:{telegramId:String(m.from.id),chatId:String(m.chat.id)},update:{blocked:false}});
  const contact=await acceptOwnContact(tx,row.payload,row.botId,row.updateId);
  if(contact){
   if(contact==='VERIFIED')await tx.outbox.upsert({where:{key:`contact-confirmed:${row.botId}:${m!.from!.id}`},create:{key:`contact-confirmed:${row.botId}:${m!.from!.id}`,kind:'CONTACT_CONFIRMED',payload:{telegramId:String(m!.from!.id),botId:row.botId}},update:{}});
   await tx.botUpdate.update({where:{updateId:row.updateId},data:{processedAt:new Date(),payload:{},lastError:null}});
   return {handled:true as const};
  }
  // This lease is durable across worker restarts. A crashed delivery retries
  // after two minutes; no contact or financial action is replayed by it.
  const lease=new Date(Date.now()+120000);
  await tx.botUpdate.update({where:{updateId:row.updateId},data:{attempts:{increment:1},nextAttemptAt:lease,lastError:null}});
  return {handled:false as const,row,lease};
 },{maxWait:15000,timeout:15000});
 if(!claim)return false;if(claim.handled)return true;
 const {row,lease}=claim;
 await deliverClaimedCommand(client,row,lease,()=>bot.handleUpdate(row.payload as Update));
 return true;
}

/** The webhook and recovery worker finish only the lease they acquired. */
export async function deliverClaimedCommand(client:PrismaClient,row:{updateId:bigint;payload:unknown;attempts:number},lease:Date,send:()=>Promise<void>){
 try{
  await send();
 }catch(error){
  // grammY wraps middleware/API failures before handleUpdate rejects.
  const cause=error instanceof BotError?error.error:error;
  if(cause instanceof TelegramRateDeferredError){
   // Waiting for another worker's shared quota is not a provider attempt.
   await client.botUpdate.updateMany({where:{updateId:row.updateId,processedAt:null,nextAttemptAt:lease},data:{attempts:{decrement:1},nextAttemptAt:cause.retryAt,lastError:'Telegram command waiting for shared rate budget'}});
  }else{
   const failure=cause as {error_code?:number;parameters?:{retry_after?:number}},terminal=failure.error_code===400||failure.error_code===403;
   const seconds=failure.error_code===429?Math.max(1,Number(failure.parameters?.retry_after)||60):Math.min(3600,2**(row.attempts+1));
   await client.botUpdate.updateMany({where:{updateId:row.updateId,processedAt:null,nextAttemptAt:lease},data:terminal?{processedAt:new Date(),payload:{},lastError:failure.error_code===403?'Telegram command chat blocked':'Telegram command rejected'}:{nextAttemptAt:new Date(Date.now()+seconds*1000+Math.floor(Math.random()*250)),lastError:failure.error_code===429?'Telegram command rate limited':'Telegram command delivery failed'}});
   if(failure.error_code===403){const update=row.payload as Update,m='message' in update?update.message:undefined;if(m)await client.botChat.updateMany({where:{chatId:String(m.chat.id)},data:{blocked:true}})}
  }
  return;
 }
 await client.botUpdate.updateMany({where:{updateId:row.updateId,processedAt:null,nextAttemptAt:lease},data:{processedAt:new Date(),payload:{},lastError:null}});
}
