import type {PrismaClient} from '@prisma/client';
import {GrammyError,type Bot} from 'grammy';
import {channelPostButtons,channelPostChat} from '@/lib/channel-post';
import {auctionBroadcastDraft} from '../admin/auction-broadcast';
import {AdminError} from '../admin/errors';
import {auctionPhoto} from './auction-photo';
import {channelPostPayload} from './channel-post-payload';
import {type ClaimedNotification,finishClaim} from './leases';
import {beforeNotificationSend,DeliveryGate} from './send-gate';
import {TelegramRateDeferredError,withTelegramSendPolicy} from './telegram-rate';

const sending='CHANNEL_POST_SENDING';
const deliveryUnknown='CHANNEL_POST_UNCONFIRMED';

export async function dispatchChannelPost(client:PrismaClient,bot:Pick<Bot,'api'>,row:ClaimedNotification,shouldContinue:()=>boolean){
  // Telegram has no idempotency key for new posts. If a worker stopped during
  // the send, report the uncertain result so an operator can check the channel.
  if(row.lastError===sending){
    await finishClaim(client,row,{state:'FAILED',lastError:deliveryUnknown});
    return;
  }
  const parsed=channelPostPayload.safeParse(row.payload);
  if(row.testRunId||!parsed.success){
    await finishClaim(client,row,{state:'SKIPPED',lastError:'CHANNEL_POST_INVALID'});
    return;
  }
  const post=parsed.data;
  let requestStarted=false;
  let messageId:number;
  try{
    const photo=post.imagePath?await auctionPhoto(client,post.imagePath):null;
    if(post.imagePath&&!photo)throw new DeliveryGate('CHANNEL_POST_IMAGE_UNAVAILABLE',false);
    const reply_markup=channelPostButtons(post.buttonLabel,post.miniAppUrl,post.secondary);
    const sent=await withTelegramSendPolicy<{message_id:number}>({
      priority:'bulk',
      beforeSend:async()=>{
        if(post.auctionId){
          const current=await auctionBroadcastDraft(client,post.auctionId).catch(error=>{
            if(error instanceof AdminError)throw new DeliveryGate('AUCTION_RETIRED',false);
            throw error;
          });
          if(current.draftHash!==post.auctionSnapshot||current.auctionCode!==post.auctionCode){
            throw new DeliveryGate('CHANNEL_POST_AUCTION_CHANGED',false);
          }
        }
        await beforeNotificationSend(client,row,shouldContinue);
        const started=await client.outbox.updateMany({
          where:{id:row.id,state:'PENDING',leaseToken:row.leaseToken},
          data:{lastError:sending},
        });
        if(!started.count)throw new DeliveryGate('CLAIM_REPLACED',true);
        requestStarted=true;
      },
    },()=>photo
      ?bot.api.sendPhoto(channelPostChat,photo,{caption:post.caption,reply_markup})
      :bot.api.sendMessage(channelPostChat,post.caption,{reply_markup,link_preview_options:{is_disabled:true}}));
    messageId=sent.message_id;
  }catch(error){
    if(error instanceof DeliveryGate){
      await finishClaim(client,row,{
        state:error.retry?'PENDING':'SKIPPED',lastError:error.reason,nextAttemptAt:new Date(Date.now()+1000),
      });
    }else if(error instanceof TelegramRateDeferredError){
      await finishClaim(client,row,{state:'PENDING',lastError:'RATE_BUDGET_WAIT',nextAttemptAt:error.retryAt});
    }else if(error instanceof GrammyError&&error.error_code===429){
      const attempts=row.attempts+1;
      const retryAfter=Math.min(2_147_483_647,Math.max(1,error.parameters?.retry_after??60));
      await finishClaim(client,row,{
        state:attempts>=8?'FAILED':'PENDING',attempts,lastError:'RATE_LIMIT',
        nextAttemptAt:new Date(Date.now()+retryAfter*1000),
      });
    }else{
      const reason=error instanceof GrammyError&&error.error_code===403?'CHANNEL_POST_PERMISSION_REQUIRED'
        :error instanceof GrammyError&&error.error_code===400?'CHANNEL_POST_REJECTED'
        :requestStarted?deliveryUnknown:'CHANNEL_POST_PREPARATION_FAILED';
      await finishClaim(client,row,{state:'FAILED',lastError:reason});
    }
    return;
  }
  if(!Number.isSafeInteger(messageId)||messageId<=0){
    await finishClaim(client,row,{state:'FAILED',lastError:deliveryUnknown});
    return;
  }
  // If acknowledgement cannot commit, preserve the sending marker and let a
  // later claim report an uncertain result. It must never re-post.
  await finishClaim(client,row,{state:'SENT',sentAt:new Date(),lastError:null,attempts:{increment:1}},{
    chatId:channelPostChat,messageId,auctionId:post.auctionId??undefined,
  });
}
