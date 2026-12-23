import {TELEGRAM_CHANNEL_URL} from './telegram-community';

export const channelPostKind='TELEGRAM_CHANNEL_POST';
export const channelPostChat='@'+new URL(TELEGRAM_CHANNEL_URL).pathname.slice(1);
export const channelPostSecondaryOptions=['none','channel','bot'] as const;
export const legacyChannelPostSecondaryOptions=['group'] as const;
export type ChannelPostSecondary=typeof channelPostSecondaryOptions[number];
export type ChannelPostSecondaryPayload=ChannelPostSecondary|typeof legacyChannelPostSecondaryOptions[number];
export type ChannelPostDestination='home'|'auction';
export const channelPostSecondaryLabel={
  none:'No second button',
  channel:'ቴሌግራም ቻናላችንን ይቀላቀሉ',
  group:'ቴሌግራም ቻናላችንን ይቀላቀሉ',
  bot:'LowWin Bot',
} satisfies Record<ChannelPostSecondaryPayload,string>;

export function channelPostButtons(label:string,miniAppUrl:string,secondary:ChannelPostSecondaryPayload){
  const first={text:label,url:miniAppUrl,style:'success' as const};
  if(secondary==='none')return {inline_keyboard:[[first]]};
  const second={
    text:channelPostSecondaryLabel[secondary],
    url:secondary==='channel'||secondary==='group'?TELEGRAM_CHANNEL_URL:new URL(new URL(miniAppUrl).pathname,miniAppUrl).href,
    style:'primary' as const,
  };
  return {inline_keyboard:[[first],[second]]};
}
