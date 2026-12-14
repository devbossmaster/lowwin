import {Api} from 'grammy';
import {z} from 'zod';
import {db} from '@/lib/db';
import {getEnv} from '@/lib/env';
import {auctionMiniAppLink} from '@/lib/auction-share-link';
import {allowIdentityRequest} from '@/lib/rate-limit';
import {requireTelegramShareOwner} from '@/modules/auth/telegram-share';
import {PrivateApiError,privateError,privateHeaders,smallJson} from '@/modules/auth/private-api';
import {auctionShareCopy,shareableAuction} from '@/modules/auctions/telegram-share';

export const runtime='nodejs';
const requestBody=z.object({code:z.string().regex(/^[1-9]\d{0,9}$/),language:z.enum(['en','am'])}).strict();

export async function POST(request:Request){
 try{
  const {telegramId,userId}=await requireTelegramShareOwner(request);
  const {code,language}=requestBody.parse(await smallJson(request));
  if(!await allowIdentityRequest(db,'telegram-auction-share',userId,12))throw new PrivateApiError(429,'Please wait before sharing again.');
  const env=getEnv();
  const url=auctionMiniAppLink('https://t.me/'+env.TELEGRAM_BOT_USERNAME,code);
  if(!url)throw new PrivateApiError(422,'Invalid auction.');
  const card=await shareableAuction(code);
  if(!card)throw new PrivateApiError(404,'Auction preview unavailable.');
  const photo=new URL('/api/brand/auction-photo/'+card.image,env.MINI_APP_URL);
  if(photo.protocol!=='https:')throw new PrivateApiError(503,'Telegram photo sharing is unavailable.');
  const {title,caption,button}=auctionShareCopy(card,language);
  const prepared=await new Api(env.TELEGRAM_BOT_TOKEN,{timeoutSeconds:5}).savePreparedInlineMessage(telegramId,{
   type:'photo',id:`auction-${language}-${card.image}`,photo_url:photo.href,thumbnail_url:photo.href,title,caption,
   reply_markup:{inline_keyboard:[[{text:button,url}]]},
  },{allow_user_chats:true,allow_bot_chats:true,allow_group_chats:true,allow_channel_chats:true});
  return Response.json({id:prepared.id},{headers:privateHeaders});
 }catch(error){return privateError(error)}
}
