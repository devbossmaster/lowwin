const minuteMs=60_000;
const addisOffsetMs=3*60*minuteMs;

export type AuctionBroadcastSchedulePlan={
 enabled:boolean;
 intervalMinutes:number|null;
 dailyTimes:string[];
 enabledAt:Date|null;
 version:number;
};

/** Return the current minute only; the durable campaign key makes worker polls idempotent. */
export function dueAuctionBroadcastMinute(plan:AuctionBroadcastSchedulePlan,now:Date){
 if(!plan.enabled||!plan.enabledAt)return null;
 const minute=Math.floor(now.getTime()/minuteMs)*minuteMs;
 if(minute<plan.enabledAt.getTime())return null;

 const interval=plan.intervalMinutes;
 if(interval){
  const elapsedMinutes=Math.floor((minute-plan.enabledAt.getTime())/minuteMs);
  if(elapsedMinutes>0&&elapsedMinutes%interval===0)return new Date(minute);
 }

 if(plan.dailyTimes.length){
  const addis=new Date(minute+addisOffsetMs);
  const time=`${String(addis.getUTCHours()).padStart(2,'0')}:${String(addis.getUTCMinutes()).padStart(2,'0')}`;
  if(plan.dailyTimes.includes(time))return new Date(minute);
 }
 return null;
}
