import {Api} from 'grammy';
import {z} from 'zod';
import {db} from '@/lib/db';
import {getEnv} from '@/lib/env';
import {allowIdentityRequest} from '@/lib/rate-limit';
import {botReferralShareUrl} from '@/lib/referral-invite';
import {LOWWIN_HOME_BANNER_SRC} from '@/lib/brand';
import {referralShareCopy} from '@/lib/referral-share';
import {requireTelegramShareOwner} from '@/modules/auth/telegram-share';
import {PrivateApiError,privateError,privateHeaders,smallJson} from '@/modules/auth/private-api';
import {getReferralPolicy,referralSchemaReady} from '@/modules/referrals/service';

export const runtime='nodejs';
const requestBody=z.object({language:z.enum(['en','am'])}).strict();

export async function POST(request:Request){
 try{
  const {telegramId,userId}=await requireTelegramShareOwner(request);
  const {language}=requestBody.parse(await smallJson(request));
  if(!referralSchemaReady())throw new PrivateApiError(403,'Invitations are unavailable.');
  if(!await allowIdentityRequest(db,'telegram-referral-share',userId,8))throw new PrivateApiError(429,'Too many share requests. Please wait and retry.');

  // The signed owner and saved invite choose the recipient and referral URL.
  // The request supplies only the presentation language.
  const [policy,invite]=await Promise.all([
   getReferralPolicy(db),
   db.referralInvite.findUnique({where:{userId},select:{token:true}}),
  ]);
  const env=getEnv();
  const url=invite&&policy.enabled?botReferralShareUrl(invite.token,env.TELEGRAM_BOT_USERNAME):null;
  if(!url)throw new PrivateApiError(403,'Invitations are unavailable.');
  const photo=new URL(`/api/brand/welcome-banner/${language}.jpg`,env.MINI_APP_URL);
  photo.searchParams.set('art',LOWWIN_HOME_BANNER_SRC[language].split('/').at(-1)!);
  if(photo.protocol!=='https:')throw new PrivateApiError(503,'Telegram photo sharing is unavailable.');
  const copy=referralShareCopy[language];
  const prepared=await new Api(env.TELEGRAM_BOT_TOKEN,{timeoutSeconds:5}).savePreparedInlineMessage(telegramId,{
   type:'photo',id:'lowwin-invite-v2',photo_url:photo.href,thumbnail_url:photo.href,title:copy.title,caption:copy.caption,
   reply_markup:{inline_keyboard:[[{text:copy.button,url,style:'primary'}]]},
  },{allow_user_chats:true,allow_group_chats:true,allow_channel_chats:true});
  return Response.json({id:prepared.id},{headers:privateHeaders});
 }catch(error){return privateError(error)}
}
