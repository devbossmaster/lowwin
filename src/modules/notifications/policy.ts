export const retiredPreStartReminderKinds=['AUCTION_UPCOMING_ADDED','AUCTION_UPCOMING_1_HOUR'] as const;
export const retiredEndingReminderKinds=['AUCTION_ENDING_3_DAYS','AUCTION_ENDING_2_DAYS','AUCTION_ENDING_12_HOURS'] as const;

const minute=60_000;
const hour=60*minute;
export const auctionOpeningScanGraceMs=5*minute;
export const upcomingPublicationKind='AUCTION_UPCOMING_PUBLISHED';
export const upcomingReminder={kind:'AUCTION_UPCOMING',keyPrefix:'global:starts-24-hours:',leadMs:24*hour,scanGraceMs:5*minute,deliveryGraceMs:hour} as const;

export function upcomingReminderCurrent(startsAt:Date,publishedAt:Date,scheduledStartAt:string|undefined,now:Date){
 if(startsAt.toISOString()!==scheduledStartAt)return false;
 const dueAt=startsAt.getTime()-upcomingReminder.leadMs;
 return publishedAt.getTime()<=dueAt&&now.getTime()>=dueAt&&now.getTime()<dueAt+upcomingReminder.deliveryGraceMs;
}

/** The current window determines the one closing reminder eligible to send. */
export const endingReminders=[
 {kind:'AUCTION_ENDING',key:'ending',minMs:6*hour,maxMs:24*hour,thresholdAm:'1 ቀን'},
 {kind:'AUCTION_ENDING_6_HOURS',key:'ending-6-hours',minMs:hour,maxMs:6*hour,thresholdAm:'6 ሰዓታት'},
 {kind:'AUCTION_ENDING_1_HOUR',key:'ending-1-hour',minMs:30*minute,maxMs:hour,thresholdAm:'1 ሰዓት'},
 {kind:'AUCTION_ENDING_30_MINUTES',key:'ending-30-minutes',minMs:0,maxMs:30*minute,thresholdAm:'30 ደቂቃዎች'},
] as const;

export const automaticAuctionPromotionKinds=[
 'AUCTION_PUBLISHED',upcomingPublicationKind,upcomingReminder.kind,
 ...endingReminders.map(reminder=>reminder.kind),
] as const;
export function isAutomaticAuctionPromotionKind(kind:string){
 return (automaticAuctionPromotionKinds as readonly string[]).includes(kind);
}

const activeAutomaticNotificationKinds=[
 'DEPOSIT_CREDITED',
 ...endingReminders.map(reminder=>reminder.kind),
 'AUCTION_ENDED','AUCTION_PUBLISHED',upcomingPublicationKind,upcomingReminder.kind,
 'BID_ACCEPTED','WINNER_CONGRATULATIONS','AUCTION_FEE_REFUNDED',
] as const;
/** Automatic kinds visible in the inbox, including previously sent reminders. */
export const automaticNotificationKinds=[...activeAutomaticNotificationKinds,...retiredPreStartReminderKinds,...retiredEndingReminderKinds] as const;
export const deliveryNotificationKinds=[...activeAutomaticNotificationKinds,'BROADCAST'] as const;
export const internalNotificationKinds=['GLOBAL_CAMPAIGN','AUCTION_FINALIZED','AUCTION_PARTICIPANTS','BROADCAST_DELETE','TELEGRAM_DELETE'] as const;
const permitted=new Set<string>([...deliveryNotificationKinds,...internalNotificationKinds]);
/** Retire delivery, never the financial records or historical outbox evidence. */
export const retiredNotificationKinds = [
 'CHAPA_PAYMENT_CONFIRMED','AUCTION_STARTING_SOON','AUCTION_NO_WINNER',
 'AUCTION_FALLBACK_WON','FULFILLMENT_UPDATED','AUCTION_CLOSED','AUCTION_WON',
 'AUCTION_CANCELLED','AUCTION_MINIMUM_CANCELLED','AUCTION_START','FAVORITE_ENDING',
 'AUCTION_RESULT','CONTACT_CONFIRMED','PAYMENT_CREDITED','PAYMENT_VERIFIED',
 ...retiredPreStartReminderKinds,
 ...retiredEndingReminderKinds,
];
export const notificationRetired=(kind:string)=>!permitted.has(kind);

export const endingReminder=(kind:string)=>endingReminders.find(item=>item.kind===kind);
export function endingReminderCurrent(kind:string,endsAt:Date,now:Date){
 const reminder=endingReminder(kind),remaining=endsAt.getTime()-now.getTime();
 return !!reminder&&remaining>reminder.minMs&&remaining<=reminder.maxMs;
}
