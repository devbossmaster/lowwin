import {channelPostKind} from '@/lib/channel-post';

export const retiredPreStartReminderKinds=['AUCTION_UPCOMING_ADDED','AUCTION_UPCOMING_1_HOUR','AUCTION_UPCOMING'] as const;
export const retiredEndingReminderKinds=['AUCTION_ENDING_3_DAYS','AUCTION_ENDING_2_DAYS','AUCTION_ENDING_12_HOURS','AUCTION_ENDING','AUCTION_ENDING_6_HOURS','AUCTION_ENDING_1_HOUR'] as const;

const minute=60_000;
const hour=60*minute;
export const auctionOpeningScanGraceMs=5*minute;
export const upcomingPublicationKind='AUCTION_UPCOMING_PUBLISHED';

/** The two current windows determine the only closing reminders eligible to send. */
export const endingReminders=[
 {kind:'AUCTION_ENDING_4_HOURS',key:'ending-4-hours',minMs:30*minute,maxMs:4*hour,thresholdAm:'4 ሰዓታት'},
 {kind:'AUCTION_ENDING_30_MINUTES',key:'ending-30-minutes',minMs:0,maxMs:30*minute,thresholdAm:'30 ደቂቃዎች'},
] as const;

export const automaticAuctionPromotionKinds=[
 'AUCTION_PUBLISHED',upcomingPublicationKind,
 ...endingReminders.map(reminder=>reminder.kind),
] as const;
export function isAutomaticAuctionPromotionKind(kind:string){
 return (automaticAuctionPromotionKinds as readonly string[]).includes(kind);
}

const activeAutomaticNotificationKinds=[
 'DEPOSIT_CREDITED',
 ...endingReminders.map(reminder=>reminder.kind),
 'AUCTION_ENDED','AUCTION_PUBLISHED',upcomingPublicationKind,
 'BID_ACCEPTED','WINNER_CONGRATULATIONS',
] as const;
/** Automatic kinds visible in the inbox, including previously sent reminders. */
export const automaticNotificationKinds=[...activeAutomaticNotificationKinds,...retiredPreStartReminderKinds,...retiredEndingReminderKinds] as const;
export const deliveryNotificationKinds=[...activeAutomaticNotificationKinds,'BROADCAST'] as const;
export const internalNotificationKinds=['GLOBAL_CAMPAIGN','AUCTION_FINALIZED','AUCTION_PARTICIPANTS','BROADCAST_DELETE','TELEGRAM_DELETE',channelPostKind] as const;
const permitted=new Set<string>([...deliveryNotificationKinds,...internalNotificationKinds]);
/** Retire delivery, never the financial records or historical outbox evidence. */
export const retiredNotificationKinds = [
 'CHAPA_PAYMENT_CONFIRMED','AUCTION_STARTING_SOON','AUCTION_NO_WINNER',
 'AUCTION_FALLBACK_WON','FULFILLMENT_UPDATED','AUCTION_CLOSED','AUCTION_WON',
 'AUCTION_CANCELLED','AUCTION_MINIMUM_CANCELLED','AUCTION_START','FAVORITE_ENDING',
 'AUCTION_RESULT','AUCTION_FEE_REFUNDED','CONTACT_CONFIRMED','PAYMENT_CREDITED','PAYMENT_VERIFIED',
 ...retiredPreStartReminderKinds,
 ...retiredEndingReminderKinds,
];
export const notificationRetired=(kind:string)=>!permitted.has(kind);

export const endingReminder=(kind:string)=>endingReminders.find(item=>item.kind===kind);
export function endingReminderCurrent(kind:string,endsAt:Date,now:Date){
 const reminder=endingReminder(kind),remaining=endsAt.getTime()-now.getTime();
 return !!reminder&&remaining>reminder.minMs&&remaining<=reminder.maxMs;
}
