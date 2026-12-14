import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {PrismaClient} from '@prisma/client';
import {makeSignature} from 'better-auth/crypto';
import {execFileSync} from 'node:child_process';
import {randomInt,randomUUID} from 'node:crypto';
import {reconcile} from '../src/modules/wallet/ledger';
import {getWalletHistory} from '../src/modules/wallet/history';
import {adjustAuctionHoldInTransaction} from '../src/modules/wallet/holds';
import {walletChange} from '../src/modules/admin/wallet-adjustment';
import {TEST_TOKEN} from './helpers';

const fields={userId:'target',key:randomUUID(),amount:'12.30',reason:'Customer correction',expectedCashCents:'0',revision:'0'};
it.each(['0','0.00','-1','1e2','+1','0.001','NaN','1,000',''])('rejects invalid cash adjustment %s',amount=>{
 expect(walletChange.safeParse({...fields,amount}).success).toBe(false);
});
const database=process.env.WALLET_ADJUSTMENT_TEST_DATABASE_URL;
describe.skipIf(!database)('Administrator wallet adjustments on isolated PostgreSQL',()=>{
 const origin='https://lowwin.test',secret='fixture-wallet-action-secret-at-least-thirty-two-characters';
 let db:PrismaClient,route:typeof import('../src/app/api/admin/[...path]/route'),ownerCookie:string,playerCookie:string;

 async function session(role:'admin'|'member'){
  const userId=randomUUID(),sessionId=randomUUID(),token=randomUUID(),expiresAt=new Date(Date.now()+3_600_000);
  const telegramId=role==='member'?String(randomInt(9463000000,9464000000)):null;
  await db.user.create({data:{id:userId,name:'Fixture account',email:`fixture-${userId}@lowwin.test`,role,emailVerified:true,telegramId}});
  await db.session.create({data:{id:sessionId,userId,token,expiresAt,telegramLaunchId:telegramId}});
  if(role==='admin'){
   await db.staffMember.create({data:{userId,recoveryHashes:[]}});
   await db.staffSession.create({data:{sessionId,credentialAt:new Date(),expiresAt,authMethod:'email-password'}});
  }
  return '__Secure-better-auth.session_token='+encodeURIComponent(token+'.'+await makeSignature(token,secret));
 }

 beforeAll(async()=>{
  const target=new URL(database!);
  if(target.hostname!=='127.0.0.1'||!target.pathname.endsWith('_test'))throw Error('Disposable loopback test database required');
  Object.assign(process.env,{APP_ENV:'local',DATABASE_URL:database,DIRECT_URL:database,BETTER_AUTH_URL:origin,MINI_APP_URL:origin,
   BETTER_AUTH_SECRET:secret,TELEGRAM_BOT_TOKEN:TEST_TOKEN,TELEGRAM_BOT_USERNAME:'lowwin_fixture_bot',TELEGRAM_WEBHOOK_SECRET:'fixture-only-webhook-secret-thirty-two',
   PHONE_CONTACT_KEY_ID:'local-fixture',PHONE_CONTACT_KEYS:JSON.stringify({'local-fixture':'e'.repeat(64)}),PHONE_CONTACT_HASH_KEY:'f'.repeat(64),DEV_IDENTITY_ENABLED:'false',DEV_POINTS_ENABLED:'false',REFERRAL_REWARDS_SCHEMA_READY:'false'});
  execFileSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'],{stdio:'pipe'});
  db=new PrismaClient({datasourceUrl:database});
  route=await import('../src/app/api/admin/[...path]/route');
  ownerCookie=await session('admin');
  playerCookie=await session('member');
 },60000);

 afterAll(async()=>{
  if(!db)return;
  await db.$disconnect();
  await (await import('../src/lib/db')).db.$disconnect();
 });

 async function player(){
  const id=randomUUID();
  await db.user.create({data:{id,name:'Sample player',email:id+'@lowwin.test',telegramId:String(randomInt(9363000000,9364000000))}});
  return id;
 }
 async function read(id:string){
  const res=await route.GET(new Request(origin+'/api/admin/users/'+id,{headers:{cookie:ownerCookie}}),{params:Promise.resolve({path:['users',id]})});
  expect(res.status).toBe(200);
  const {wallet}=await res.json();
  return {expectedCashCents:wallet.cashCents,revision:wallet.revision};
 }
 function post(action:string,input:Record<string,unknown>,cookie=ownerCookie,site=origin){
  return route.POST(new Request(origin+'/api/admin/command',{method:'POST',headers:{cookie,origin:site,'content-type':'application/json'},body:JSON.stringify({action,input})}),{params:Promise.resolve({path:['command']})});
 }
 it('denies players, missing sessions, foreign origins, invalid amounts and admin targets',async()=>{
  const input={...fields,userId:await player()};
  expect((await post('walletCredit',input,'')).status).toBe(401);
  expect((await post('walletCredit',input,playerCookie)).status).toBe(403);
  expect((await post('walletDebit',input,ownerCookie,'https://foreign.test')).status).toBe(403);
  expect((await post('walletCredit',{...input,amount:'0'})).status).toBe(422);
  expect((await post('walletCredit',{...input,reason:' '})).status).toBe(422);
  const admin=await db.user.findFirstOrThrow({where:{role:'admin'}});
  expect((await post('walletCredit',{...input,userId:admin.id})).status).toBe(403);
  expect(await db.operation.count({where:{userId:input.userId}})).toBe(0);
 });
 it('protects held funds and rejects an old approval even after cash returns to the same value',async()=>{
  const userId=await player(),auction=await db.auction.create({data:{code:randomUUID()}});
  expect((await post('walletCredit',{...fields,key:randomUUID(),userId})).status).toBe(200);
  const previous=await read(userId);
  const hold=(direction:'RESERVE'|'RELEASE')=>db.$transaction(tx=>adjustAuctionHoldInTransaction(tx,{
   userId,auctionId:auction.id,direction,points:'10',key:randomUUID(),reference:'test-hold',
  }));
  await hold('RESERVE');
  const held=await read(userId);
  expect(held.expectedCashCents).toBe('230');
  expect((await post('walletDebit',{...fields,...held,key:randomUUID(),userId,amount:'2.31'})).status).toBe(409);
  await hold('RELEASE');
  expect((await read(userId)).expectedCashCents).toBe(previous.expectedCashCents);
  expect((await post('walletDebit',{...fields,...previous,key:randomUUID(),userId})).status).toBe(409);
  expect(await reconcile(db)).toEqual([]);
 });
 it('creates a cash wallet, retries safely, records signed history and rejects stale or excessive debits',async()=>{
  const userId=await player(),input={...fields,userId,...await read(userId)};
  const responses=await Promise.all([post('walletCredit',input),post('walletCredit',input)]);
  expect(responses.map(r=>r.status)).toEqual([200,200]);
  const receipt=await responses[0].json();
  expect(receipt).toMatchObject({userId,beforeCents:'0',afterCents:'1230',kind:'WALLET_CREDIT'});
  expect(await responses[1].json()).toEqual(receipt);
  expect((await post('walletDebit',input)).status).toBe(409);
  expect((await post('walletCredit',{...input,key:randomUUID()})).status).toBe(409);
  const current=await read(userId);
  expect(current.expectedCashCents).toBe('1230');
  expect((await post('walletDebit',{...input,key:randomUUID(),...current,amount:'12.31'})).status).toBe(409);
  const debit={...input,...current,key:randomUUID(),amount:'8.02'};
  const results=await Promise.all([post('walletDebit',debit),post('walletDebit',{...debit,key:randomUUID()})]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect((await read(userId)).expectedCashCents).toBe('428');
  const audit=await db.adminAudit.findMany({where:{target:userId,operationKey:{not:null}}});
  expect(audit).toHaveLength(2);
  expect(audit.every(row=>row.action.startsWith('OPS_WALLET')&&!!row.actorId)).toBe(true);
  expect(audit.find(row=>row.action==='OPS_WALLETCREDIT')?.details).toMatchObject({receipt,reason:input.reason});
  const history=await getWalletHistory(db,userId);
  expect(history.items.map(row=>[row.kind,Number(row.delta)])).toEqual([['ADJUSTMENT',-8.02],['ADJUSTMENT',12.3]]);
  expect(await db.chapaCheckout.count({where:{userId}})).toBe(0);
  expect(await db.depositBonusLot.count({where:{userId}})).toBe(0);
  expect(await reconcile(db)).toEqual([]);
 });
});
