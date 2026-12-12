const minuteMs=60_000;
const addisOffsetMs=3*60*minuteMs;
const dayMs=24*60*minuteMs;
const scanGraceMs=2*minuteMs;
export const automaticBroadcastLifetimeMs=30*minuteMs;

export type AuctionBroadcastSchedulePlan={
 enabled:boolean;
 intervalMinutes:number|null;
 dailyTimes:string[];
 enabledAt:Date|null;
 version:number;
};

/** Recover a short missed scan by selecting only the latest eligible slot. */
export function dueAuctionBroadcastMinute(plan:AuctionBroadcastSchedulePlan,now:Date){
 if(!plan.enabled||!plan.enabledAt)return null;
 const current=now.getTime();
 const enabledAt=plan.enabledAt.getTime();
 if(current<enabledAt)return null;
 let latest=-Infinity;
 const interval=plan.intervalMinutes;
 if(interval&&interval>0){
  const span=interval*minuteMs,slots=Math.floor((current-enabledAt)/span);
  if(slots>0)latest=enabledAt+slots*span;
 }
 const addisMidnight=Math.floor((current+addisOffsetMs)/dayMs)*dayMs-addisOffsetMs;
 for(const time of plan.dailyTimes){
  if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))continue;
  const [hours,minutes]=time.split(':').map(Number);
  const today=addisMidnight+(hours*60+minutes)*minuteMs;
  const slot=today<=current?today:today-dayMs;
  if(slot>=enabledAt)latest=Math.max(latest,slot);
 }
 return current-latest<scanGraceMs?new Date(latest):null;
}
