import {z} from 'zod';
import {auctionMiniAppLink} from '@/lib/auction-share-link';
import {configuredTelegramBot} from '@/lib/telegram-bot-launch';
import {channelPostSecondaryOptions,legacyChannelPostSecondaryOptions} from '@/lib/channel-post';

export const channelAuctionCode=z.string().regex(/^[1-9]\d{0,9}$/).refine(value=>Number(value)<=2147483647);
export const channelPostFields=z.object({
  auctionCode:channelAuctionCode.nullable(),
  caption:z.string().trim().min(1).max(700),
  imageId:z.uuid().nullable().optional(),
  buttonLabel:z.string().trim().min(1).max(40).regex(/^[^\u0000-\u001f\u007f]+$/),
  destination:z.enum(['home','auction']),
  secondary:z.enum(channelPostSecondaryOptions),
}).strict();
export const channelPostPayload=channelPostFields.extend({
  secondary:z.enum([...channelPostSecondaryOptions,...legacyChannelPostSecondaryOptions]),
  auctionId:z.uuid().nullable(),
  imagePath:z.string().nullable(),
  miniAppUrl:z.string().regex(/^https:\/\/t\.me\/[A-Za-z0-9_]+bot\?startapp(?:=auction_[1-9]\d{0,9})?$/i),
  auctionSnapshot:z.string().nullable(),
}).strict().refine(post=>post.destination==='home'
  ?post.miniAppUrl.endsWith('?startapp')
  :!!post.auctionCode&&post.miniAppUrl.endsWith(`?startapp=auction_${post.auctionCode}`));

export function channelPostMiniAppUrl(destination:'home'|'auction',auctionCode:string|null){
  const bot=configuredTelegramBot();
  if(!bot)return null;
  if(destination==='home')return `https://t.me/${bot.username}?startapp`;
  return auctionCode?auctionMiniAppLink(bot.href,auctionCode):null;
}
