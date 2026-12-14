import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {isPublicMiniRead} from '@/lib/mini-public-routes';

const f=vi.hoisted(()=>({session:vi.fn(),limit:vi.fn(),auction:vi.fn(),prepare:vi.fn(),media:vi.fn()}));
vi.mock('grammy',()=>({Api:class {savePreparedInlineMessage=f.prepare}}));
vi.mock('@/lib/db',()=>({db:{managedMedia:{findUnique:f.media}}}));
vi.mock('@/lib/env',()=>({getEnv:()=>({
 TELEGRAM_BOT_TOKEN:'4000000:fixture_fake_bot_token',TELEGRAM_BOT_USERNAME:'LowWinBot',MINI_APP_URL:'https://lowwin.test',
})}));
vi.mock('@/lib/rate-limit',()=>({allowIdentityRequest:f.limit}));
vi.mock('@/modules/auth/mini-access',()=>({getMiniSession:f.session}));
vi.mock('@/modules/auctions/catalog',()=>({getAuction:f.auction}));
import {POST} from '@/app/api/auctions/telegram-share/route';
import {GET} from '@/app/api/brand/auction-photo/[image]/route';

const owner={session:{telegramAuthSource:'MINI_APP',telegramLaunchId:'41000000'},telegramId:'41000000',user:{id:'owner-user'}};
const auction={
 code:'19',status:'live',product:{title:'Wireless headphones',titleAm:'የጆሮ ማዳመጫ',images:[{path:'/images/lowwin-demo-headphones.webp'}]},
 startsAt:'2026-12-14T12:00:00Z',endsAt:'2026-12-16T19:30:00Z',terms:{entryFeePoints:'50.00'},
};
function post(body:unknown={code:'19',language:'en'},origin='https://lowwin.test'){
 return POST(new Request('https://lowwin.test/api/auctions/telegram-share',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body),
 }));
}
function photo(url:string){
 const image=new URL(url).pathname.split('/').at(-1)!;
 return GET(new Request(url),{params:Promise.resolve({image})});
}
beforeEach(()=>{
 vi.resetAllMocks();
 vi.stubEnv('BETTER_AUTH_URL','https://lowwin.test');
 f.session.mockResolvedValue(owner);
 f.limit.mockResolvedValue(true);
 f.auction.mockResolvedValue(auction);
 f.prepare.mockResolvedValue({id:'prepared-19'});
});
afterEach(()=>vi.unstubAllEnvs());

describe('auction chat preview',()=>{
 it('prepares a JPEG, current fee, local deadline and the direct auction button for every chat type',async()=>{
  const response=await post();
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({id:'prepared-19'});
  expect(f.limit).toHaveBeenCalledWith(expect.anything(),'telegram-auction-share','owner-user',12);
  expect(f.auction).toHaveBeenCalledWith('19');
  expect(f.prepare).toHaveBeenCalledExactlyOnceWith(41000000,expect.objectContaining({
   type:'photo',title:'Wireless headphones',
   reply_markup:{inline_keyboard:[[{text:'View auction',url:'https://t.me/LowWinBot?startapp=auction_19'}]]},
  }),{allow_user_chats:true,allow_bot_chats:true,allow_group_chats:true,allow_channel_chats:true});
  const message=f.prepare.mock.calls[0][1];
  expect(message.caption).toContain('Fee per bid · ETB 50\nCloses · 16 Dec 2026, 10:30 PM EAT');
  expect(message.photo_url).toMatch(/^https:\/\/lowwin\.test\/api\/brand\/auction-photo\/19-[a-f0-9]{20}\.jpg$/);
  expect(message.thumbnail_url).toBe(message.photo_url);
  const path=new URL(message.photo_url).pathname;
  expect(isPublicMiniRead(path)).toBe(true);
  expect(isPublicMiniRead(path,'POST')).toBe(false);
  const result=await photo(message.photo_url);
  expect(result.headers.get('content-type')).toBe('image/jpeg');
  const bytes=await result.arrayBuffer();
  expect(bytes.byteLength).toBeLessThan(5_000_000);
  expect((await sharp(Buffer.from(bytes)).metadata()).format).toBe('jpeg');
 });
 it('uses the Amharic upcoming card and never serves a replacement through an older photo URL',async()=>{
  const id=randomUUID();
  f.auction.mockResolvedValueOnce({...auction,status:'upcoming',product:{...auction.product,images:[{path:'/api/media/'+id}]}});
  const bytes=await sharp({create:{width:80,height:60,channels:3,background:'blue'}}).png().toBuffer();
  f.media.mockResolvedValue({bytes});
  expect((await post({code:'19',language:'am'})).status).toBe(200);
  expect(f.media).toHaveBeenCalledWith({where:{id,purpose:'CATALOG'},select:{bytes:true}});
  const message=f.prepare.mock.calls[0][1];
  expect(message.caption).toContain('የጆሮ ማዳመጫ');
  expect(message.caption).toContain('የሚጀምረው');
  expect(message.reply_markup.inline_keyboard[0][0].text).toBe('ጨረታውን ይመልከቱ');
  expect((await photo(message.photo_url)).status).toBe(404);
 });
 it('rejects cross-origin requests, unsigned sessions, swapped accounts and injected content',async()=>{
  expect((await post({},'https://other.test')).status).toBe(403);
  f.session.mockResolvedValueOnce(null).mockResolvedValueOnce({...owner,telegramId:'5555'});
  expect((await post()).status).toBe(401);
  expect((await post()).status).toBe(403);
  expect((await post({code:'19',language:'en',url:'https://other.test',telegramId:1})).status).toBe(422);
  expect((await post({code:'2147483648',language:'en'})).status).toBe(422);
  expect(f.auction).not.toHaveBeenCalled();
  expect(f.prepare).not.toHaveBeenCalled();
 });
 it('blocks throttled, missing, closed and unsafe photo previews',async()=>{
  f.limit.mockResolvedValueOnce(false);
  expect((await post()).status).toBe(429);
  expect(f.auction).not.toHaveBeenCalled();
  for(const row of [null,{...auction,status:'closed'},{...auction,product:{images:[{path:'https://other.test/file.png'}]}}]){
   f.auction.mockResolvedValueOnce(row);
   expect((await post()).status).toBe(404);
  }
  expect((await photo('https://lowwin.test/api/brand/auction-photo/arbitrary.jpg')).status).toBe(404);
  expect(f.prepare).not.toHaveBeenCalled();
 });
});
