import {afterEach,describe,expect,it,vi} from 'vitest';
import type {Outbox} from '@prisma/client';
import {createHash} from 'node:crypto';
import {statSync} from 'node:fs';
import {InputFile} from 'grammy';
import sharp from 'sharp';
import {dispatchBatch} from '../src/modules/notifications/dispatch';
import {notificationDispatchFixture} from './notification-dispatch-fixture';
import {TELEGRAM_CHANNEL_BUTTON} from '../src/lib/telegram-community';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs()});
describe('immutable broadcast preparation across worker batches',()=>{
 it('uploads the clean photo when a previous broadcast cached the same upload with an overlay',async()=>{
  vi.stubEnv('MINI_APP_URL','https://lowwin.test');vi.stubEnv('TELEGRAM_BOT_TOKEN','123456789:fixture-only');
  const now=new Date(),imageId='broadcast-overlay-regression';
  const row:Outbox={id:'broadcast-photo',key:'broadcast:photo:player',kind:'BROADCAST',payload:{recipientUserId:'player',body:'Reviewed announcement',href:'/',imageId},createdAt:now,nextAttemptAt:new Date(0),state:'PENDING',attempts:0,sentAt:null,lastError:null,leaseToken:null,leaseUntil:null,claimedAt:null,settlementId:null,testRunId:null};
  const f=notificationDispatchFixture([row],now),{mtimeMs,size}=statSync('public/notification.png');
  const legacyKey=createHash('sha256').update(`notification:${imageId}:${mtimeMs}:${size}`).digest('hex');
  const findUnique=vi.fn(async({where}:{where:{botId_contentKey:{contentKey:string}}})=>
   where.botId_contentKey.contentKey===legacyKey?{fileId:'old-file-with-overlay'}:null);
  Object.assign(f.tx.telegramMediaCache,{findUnique});
  const bytes=await sharp({create:{width:80,height:100,channels:3,background:'#ffffff'}}).png().toBuffer();
  Object.assign(f.tx,{managedMedia:{findUnique:vi.fn(async()=>({bytes}))}});
  const sendPhoto=vi.fn(async()=>({message_id:1,photo:[{file_id:'clean-file'}]}));
  await dispatchBatch(f.client,{api:{sendPhoto}} as never,{limit:1});
  expect(findUnique).toHaveBeenCalledOnce();
  expect(sendPhoto).toHaveBeenCalledWith('900000001',expect.any(InputFile),expect.objectContaining({caption:'Reviewed announcement'}));
  expect(row.state).toBe('SENT');
 });
 it('models a 60-second window with one content read and a fresh final gate per actual send',async()=>{
  vi.stubEnv('MINI_APP_URL','https://lowwin.test');vi.stubEnv('TELEGRAM_BOT_TOKEN','123456789:fixture-only');
  const now=new Date(),jobs:Outbox[]=[],f=notificationDispatchFixture(jobs,now);
  const read=vi.fn(async()=>({status:'SCHEDULED',publicCode:42,slug:'fixture',publishedAt:new Date(now.getTime()-1000),startsAt:new Date(now.getTime()-1000),endsAt:new Date(now.getTime()+86400000),isDemo:false,testRunId:null,settlement:null,result:null,product:{visible:true}}));
  Object.assign(f.tx,{auction:{findUnique:read}});
  const send=vi.fn(async(_chat:string,_content:unknown,_options:unknown)=>({message_id:1})),bot={api:{sendMessage:send,sendPhoto:send}};
  let elapsed=0;vi.spyOn(performance,'now').mockImplementation(()=>elapsed);
  const make=(index:number)=>({id:'cache-'+index,key:'broadcast:cache:user:'+index,kind:'BROADCAST',payload:{auctionId:'auction',rootKey:'broadcast:cache',recipientUserId:'player-'+index,body:'Reviewed public promotion',href:'/auctions/42',buttonLabel:'View auction'},createdAt:now,nextAttemptAt:new Date(0),state:'PENDING',attempts:0,sentAt:null,lastError:null,leaseToken:null,leaseUntil:null,claimedAt:null,settlementId:null,testRunId:null}) as Outbox;
  for(let i=0;i<720;i++){elapsed=i*(60_000/720);jobs.push(make(i));expect(await dispatchBatch(f.client,bot as never,{limit:1,concurrency:1})).toBe(1)}
  expect(send).toHaveBeenCalledTimes(720);expect(read).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][2]).toMatchObject({reply_markup:{inline_keyboard:[[{text:'View auction',web_app:{url:'https://lowwin.test/auctions/42'}}],[TELEGRAM_CHANNEL_BUTTON]]}});
  const gates=()=>f.tx.$queryRaw.mock.calls.filter(([sql])=>('strings'in sql?sql.strings:sql).join('').includes('ELSE NULL END AS reason')).length;
  expect(gates()).toBe(720);
  elapsed=60_001;jobs.push(make(720));await dispatchBatch(f.client,bot as never,{limit:1,concurrency:1});
  expect(read).toHaveBeenCalledTimes(2);expect(gates()).toBe(721);
 },20000);
});
