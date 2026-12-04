import {describe,it,expect,vi} from 'vitest';
import type {Prisma,Outbox} from '@prisma/client';
import {auctionNotificationImageId,campaignContent,expandCampaign,telegramKinds} from '../src/modules/notifications/campaigns';
import {endingReminders,endingReminderCurrent,retiredNotificationKinds,upcomingPublicationKind,upcomingReminder} from '../src/modules/notifications/policy';
import {notificationContent} from '../src/modules/notifications/service';
import {notificationCopy} from '../src/components/notification-copy';

const now=new Date('2026-11-14T09:00:00Z'),hour=3_600_000;
const startsAt=new Date(now.getTime()+24*hour),publishedAt=new Date(now.getTime()-60_000);
const row={kind:'AUCTION_PUBLISHED',payload:{auctionId:'auction-1',recipientUserId:'player-1'}};
const auction=(change:Record<string,unknown>={})=>({id:'auction-1',slug:'fixture-phone',publicCode:42,publishedAt,startsAt,endsAt:new Date(now.getTime()+3*24*hour),status:'SCHEDULED',isDemo:false,isSettlementFixture:false,testRunId:null,presentation:{title:'Fixture phone'},product:{title:'Old title',visible:true},result:null,settlement:null,...change});
const transaction=(a=auction())=>({auction:{findUnique:vi.fn(async()=>a)},$queryRaw:vi.fn(async()=>[{now}])}) as unknown as Prisma.TransactionClient;
const rootKey='global:published:auction-1';
const root=(kind:string):Outbox=>({id:'root-1',key:rootKey,kind:'GLOBAL_CAMPAIGN',createdAt:now,payload:{auctionId:'auction-1',deliveryKind:kind,audienceBefore:now.toISOString()},testRunId:null,state:'PENDING',attempts:0,nextAttemptAt:now,sentAt:null,lastError:null,leaseToken:null,leaseUntil:null,claimedAt:null,settlementId:null});

describe('live announcements and the four closing windows',()=>{
 it('prepares the publication announcement and the 24-hour reminder for a visible upcoming auction',async()=>{
  const published={...row,kind:upcomingPublicationKind};
  expect(await campaignContent(transaction(),published)).toMatchObject({title:'አዲስ መጪ ጨረታ',href:'/auctions/fixture-phone'});
  expect(await campaignContent(transaction(auction({startsAt:new Date(now.getTime()+hour)})),published)).toBeNull();
  const reminder={...row,kind:upcomingReminder.kind,payload:{...row.payload,scheduledStartAt:startsAt.toISOString()}};
  expect(await campaignContent(transaction(),reminder)).toMatchObject({title:expect.stringContaining('1 ቀን'),href:'/auctions/fixture-phone'});
  expect(await campaignContent(transaction(auction({startsAt:new Date(startsAt.getTime()+hour)})),reminder)).toBeNull();
 });
 it('only announces an auction after bidding opens',async()=>{
  const future=transaction();
  expect(await campaignContent(future,row)).toBeNull();
  const live=transaction(auction({status:'LIVE',startsAt:new Date(now.getTime()-hour)}));
  expect(await campaignContent(live,row)).toMatchObject({title:'🔥 አዲስ ጨረታ ተጀምሯል',href:'/auctions/fixture-phone'});
 });
 it.each(endingReminders)('accepts only the live $kind window',async reminder=>{
  const content=await campaignContent(transaction(auction({status:'LIVE',startsAt:new Date(now.getTime()-hour),endsAt:new Date(now.getTime()+reminder.maxMs)})),{...row,kind:reminder.kind});
  expect(content).toMatchObject({title:`ጨረታው ሊያበቃ ከ${reminder.thresholdAm} ያነሰ ጊዜ ቀርቷል`,body:'Fixture phone'});
  expect(notificationCopy(content!,'am').title).toBe(content?.title);
  for(const offset of [reminder.minMs,reminder.maxMs+1,-1])expect(endingReminderCurrent(reminder.kind,new Date(now.getTime()+offset),now)).toBe(false);
 });
 it('uses a short threshold instead of the exact countdown or clock',async()=>{
  const db=transaction(auction({status:'LIVE',startsAt:new Date(now.getTime()-hour),endsAt:new Date(now.getTime()+5*hour+13*60_000)}));
  const content=await campaignContent(db,{...row,kind:'AUCTION_ENDING_6_HOURS'});
  expect(content).toMatchObject({telegramCaption:'⌛ ጨረታው ሊያበቃ ከ6 ሰዓታት ያነሰ ጊዜ ቀርቷል\n\nFixture phone'});
 });
 it('keeps the 30-minute copy even in the final minute and skips the previous window',async()=>{
  const db=transaction(auction({status:'LIVE',startsAt:new Date(now.getTime()-hour),endsAt:new Date(now.getTime()+15_000)}));
  expect(await campaignContent(db,{...row,kind:'AUCTION_ENDING_30_MINUTES'})).toMatchObject({title:'ጨረታው ሊያበቃ ከ30 ደቂቃዎች ያነሰ ጊዜ ቀርቷል'});
  expect(await campaignContent(db,{...row,kind:'AUCTION_ENDING_1_HOUR'})).toBeNull();
 });
 it.each([0,1,hour/2,hour/2+1,hour,hour+1,6*hour,6*hour+1,24*hour,24*hour+1,48*hour,72*hour])('never catches up multiple closing notices at %i ms',offset=>{
  const matches=endingReminders.filter(r=>endingReminderCurrent(r.kind,new Date(now.getTime()+offset),now));
  expect(matches).toHaveLength(offset>0&&offset<=24*hour?1:0);
 });
 it.each([{status:'CANCELLED'},{status:'DRAFT'},{publishedAt:null},{startsAt:null},{endsAt:now},{product:{visible:false}},{isDemo:true},{testRunId:'private-test'},{result:{id:'historic-result'}},{settlement:{outcome:'WINNER'}}])('suppresses unavailable/private/finished auctions %j',async change=>{
  expect(await campaignContent(transaction(auction({startsAt:new Date(now.getTime()-hour),...change})),row)).toBeNull();
 });
 it('uses published product media and refuses an unrelated remote image',async()=>{
  const current='11111111-2222-4333-8444-555555555555',original='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const content=await campaignContent(transaction(auction({startsAt:new Date(now.getTime()-hour),presentation:{title:'Fixture phone',images:[{path:`/api/media/${current}`}]}})),row);
  expect(content?.imageId).toBe(current);expect(auctionNotificationImageId(null,`/api/media/${original}`)).toBe(original);
  expect(auctionNotificationImageId({images:[{path:'https://elsewhere.example/image.png'}]},`/api/media/${original}`)).toBeUndefined();
 });
 it.each(retiredNotificationKinds)('retires queued %s before fanout or private content reads',async kind=>{
  const update=vi.fn(),query=vi.fn(),tx={outbox:{update},$queryRaw:query} as unknown as Prisma.TransactionClient;
  expect(await expandCampaign(tx,root(kind))).toBe(0);expect(query).not.toHaveBeenCalled();expect(update).toHaveBeenCalledWith({where:{id:'root-1'},data:{state:'SKIPPED',lastError:'NOTIFICATION_RETIRED'}});
  expect(await notificationContent(tx,{...row,kind})).toBeNull();expect(telegramKinds).not.toContain(kind);
 });
 it('expands stable recipient keys with duplicate-safe replay',async()=>{
  const keys=new Set<string>(),createMany=vi.fn(async({data}:{data:Array<{key:string;kind:string}>})=>{let count=0;for(const job of data)if(!keys.has(job.key)){expect(job.kind).toBe(row.kind);keys.add(job.key);count++}return {count}});
  const query=vi.fn().mockResolvedValue([{id:'player-1'},{id:'player-2'}]);
  const tx={$queryRaw:query,$executeRaw:vi.fn(),outbox:{createMany,update:vi.fn(),findUnique:vi.fn(async()=>null)}} as unknown as Prisma.TransactionClient;
  await expandCampaign(tx,root(row.kind));await expandCampaign(tx,root(row.kind));
  expect([...keys]).toEqual([`${rootKey}:user:player-1`,`${rootKey}:user:player-2`]);
 });
});
