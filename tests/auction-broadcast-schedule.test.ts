import {describe,expect,it} from 'vitest';
import {dueAuctionBroadcastMinute} from '../src/modules/notifications/auction-broadcast-schedule';

const plan=(change:Record<string,unknown>={})=>({
 enabled:true,intervalMinutes:5,dailyTimes:[],enabledAt:new Date('2026-12-12T00:00:30.000Z'),version:1,...change,
});

describe('automatic auction broadcast schedule',()=>{
 it('keeps interval slots aligned to the exact enable time',()=>{
  expect(dueAuctionBroadcastMinute(plan(),new Date('2026-12-12T00:05:29.000Z'))).toBeNull();
  expect(dueAuctionBroadcastMinute(plan(),new Date('2026-12-12T00:05:30.000Z')))
   .toEqual(new Date('2026-12-12T00:05:30.000Z'));
 });

 it('recovers one recent missed slot and avoids stacking older slots',()=>{
  expect(dueAuctionBroadcastMinute(plan(),new Date('2026-12-12T00:07:29.000Z')))
   .toEqual(new Date('2026-12-12T00:05:30.000Z'));
  expect(dueAuctionBroadcastMinute(plan(),new Date('2026-12-12T00:07:30.000Z'))).toBeNull();
  expect(dueAuctionBroadcastMinute(plan(),new Date('2026-12-12T00:11:00.000Z')))
   .toEqual(new Date('2026-12-12T00:10:30.000Z'));
 });

 it('uses Addis Ababa local time for daily slots',()=>{
  const daily=plan({intervalMinutes:null,dailyTimes:['10:30']});
  expect(dueAuctionBroadcastMinute(daily,new Date('2026-12-12T07:31:00.000Z')))
   .toEqual(new Date('2026-12-12T07:30:00.000Z'));
  expect(dueAuctionBroadcastMinute(daily,new Date('2026-12-12T07:32:00.000Z'))).toBeNull();
 });

 it('ignores disabled, future-enabled, and unscheduled plans',()=>{
  const now=new Date('2026-12-12T07:30:30.000Z');
  expect(dueAuctionBroadcastMinute(plan({enabled:false}),now)).toBeNull();
  expect(dueAuctionBroadcastMinute(plan({enabledAt:new Date(now.getTime()+1)}),now)).toBeNull();
  expect(dueAuctionBroadcastMinute(plan({intervalMinutes:null}),now)).toBeNull();
 });
});
