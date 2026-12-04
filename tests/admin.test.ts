import {Prisma as MoneyPrisma} from '@prisma/client';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {PrismaClient} from '@prisma/client';
import {createServer,type Server} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {verifiedAdminFixture} from './admin-auth-fixture';
import {digest} from '../src/modules/admin/crypto';
import {emailAdapter} from '../src/modules/admin/email';
import {bidAuction,bidUser} from './bid-fixtures';
import {submitBid} from '../src/modules/auctions/bids';
import {reconcile} from '../src/modules/wallet/ledger';
import {TEST_TOKEN,signedLaunch} from './helpers';
const url=process.env.ADMIN_TEST_DATABASE_URL;
describe.skipIf(!url)('Master Guide Admin auction operations',()=>{
 let client:PrismaClient,sink:Server,handleAuth:typeof import('../src/modules/auth/handler').handleAuth,admin:typeof import('../src/app/api/admin/[...path]/route'),cookie='',ownerId='',auction:Awaited<ReturnType<typeof bidAuction>>,productId='',draftId='';
 const messages:{to:string;text:string}[]=[],password='Fixture-only-password-12345',email='owner@lowin.test';
 const request=(path:string,body?:unknown,session=cookie)=>new Request(`http://localhost:3000${path}`,{method:body===undefined?'GET':'POST',headers:{origin:'http://localhost:3000','content-type':'application/json',...(session?{cookie:session}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 async function auth(action:string,body:unknown,session=cookie){return handleAuth(request(`/api/auth/${action}`,body,session))}
 function takeCookie(r:Response){return r.headers.getSetCookie().find(c=>c.includes('session_token='))!.split(';')[0]}
 async function get(path:string,session=cookie){return admin.GET(request(`/api/admin/${path}`,undefined,session),{params:Promise.resolve({path:path.split('/')})})}
 async function cmd(action:string,input:unknown,session=cookie){return admin.POST(request('/api/admin/command',{action,input},session),{params:Promise.resolve({path:['command']})})}
 async function okay(response:Response){const body=await response.json();expect(response.status,JSON.stringify(body)).toBe(200);return body}
 beforeAll(async()=>{
  const target=new URL(url!);if(!['127.0.0.1','localhost'].includes(target.hostname)||!target.pathname.endsWith('_test'))throw Error('Loopback disposable DB required');
  sink=createServer(async(req,res)=>{let data='';for await(const part of req)data+=part;messages.push(JSON.parse(data));res.writeHead(204);res.end()});await new Promise<void>(resolve=>sink.listen(0,'127.0.0.1',resolve));
  Object.assign(process.env,{DATABASE_URL:url,DIRECT_URL:url,NODE_ENV:'test',APP_ENV:'local',DEV_POINTS_ENABLED:'true',DEV_IDENTITY_ENABLED:'false',BETTER_AUTH_URL:'http://localhost:3000',MINI_APP_URL:'http://localhost:3000',BETTER_AUTH_SECRET:'fixture-only-secret-at-least-thirty-two-characters',TELEGRAM_BOT_TOKEN:TEST_TOKEN,TELEGRAM_BOT_USERNAME:'lowin_fixture_bot',TELEGRAM_WEBHOOK_SECRET:'fixture-only-webhook-secret-thirty-two',EMAIL_TRANSPORT:'local-sink',EMAIL_SINK_URL:`http://127.0.0.1:${(sink.address() as {port:number}).port}`});
  if(process.env.LOWWIN_TEST_MIGRATIONS_READY!=='1')execFileSync(process.execPath,[createRequire(import.meta.url).resolve('prisma/build/index.js'),'migrate','deploy'],{env:process.env,stdio:'pipe'});client=new PrismaClient();({handleAuth}=await import('../src/modules/auth/handler'));admin=await import('../src/app/api/admin/[...path]/route');
 },60000);
 afterAll(async()=>{await client?.$disconnect();const {db}=await import('../src/lib/db');await db.$disconnect();await new Promise<void>(resolve=>sink?.close(()=>resolve()))});
 it('signs in an approved email administrator and denies guest, Telegram and browser-forged roles',async()=>{
  const approved=await verifiedAdminFixture(client,handleAuth,{email,password,origin:'http://localhost:3000'});cookie=approved.cookie;ownerId=approved.id;expect((await get('dashboard')).status).toBe(200);
  expect((await get('dashboard','')).status).toBe(401);const telegram=await handleAuth(request('/api/auth/telegram/miniapp/signin',{initData:signedLaunch()},''));expect(telegram.status).toBe(200);expect((await get('dashboard',takeCookie(telegram))).status).toBe(403);
  expect((await auth('sign-in/email',{email,password,role:'admin'},'')).status).toBe(400);expect((await auth('lowin/staff/login',{email,password},'')).status).toBe(404);
 });
 it('creates real inventory, validates and sanitizes images, rejects SVG and untrusted input',async()=>{
  const category=await okay(await cmd('category',{key:randomUUID(),version:0,name:'Admin test category',nameAm:'የአስተዳዳሪ ሙከራ ምድብ',slug:`admin-${randomUUID()}`,description:'DEMO category',descriptionAm:'የሙከራ ምድብ',visible:true,requiresEligibilityReview:false}));
  const bad=await cmd('media',{key:randomUUID(),mime:'image/png',data:Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),sourceType:'SUPPLIED',sourceCredit:'test',rightsConfirmed:true});expect(bad.status).toBe(422);
  const png=await sharp({create:{width:50,height:50,channels:3,background:'#184d3a'}}).png().toBuffer();const image=await okay(await cmd('media',{key:randomUUID(),mime:'image/png',data:png.toString('base64'),sourceType:'ORIGINAL',sourceCredit:'Original test pixels',rightsConfirmed:true}));
  const product=await okay(await cmd('product',{key:randomUUID(),version:0,title:'DEMO admin item',slug:`admin-${randomUUID()}`,description:'Isolated test inventory',condition:'New',categoryId:category.id,isDemo:true,visible:true,imageIds:[image.id]}));productId=product.id;
 });
 it('saves draft terms and serializes concurrent publication exactly once',async()=>{
  const draft=await okay(await cmd('draft',{key:randomUUID(),version:0,body:{productId,startsAt:new Date(Date.now()+36*3600000).toISOString(),endsAt:new Date(Date.now()+48*3600000).toISOString(),minPoints:'1',maxPoints:'100',stepPoints:'0.01',entryFeePoints:'2',fulfillmentSummary:'DEMO only',fulfillmentRegion:'Local',featured:false}}));draftId=draft.auctionId;
  const preview=await okay(await get(`auctions/${draftId}/preflight`));expect(preview.ready).toBe(true);const input={key:randomUUID(),auctionId:draftId,version:1};const results=await Promise.all([cmd('publish',input),cmd('publish',input)]);expect(await okay(results[0])).toEqual(await okay(results[1]));expect(await client.auctionTerms.count({where:{auctionId:draftId}})).toBe(1);expect(await client.adminAudit.count({where:{action:'PUBLISH',target:draftId}})).toBe(1);
  expect(await client.outbox.findUnique({where:{key:`global:published:${draftId}`}})).toBeNull();
 });
 it('opens immediately when requested and queues the edited catalog broadcast',async()=>{
  const owner=await verifiedAdminFixture(client,handleAuth,{email:'immediate@lowin.test',password,origin:'http://localhost:3000'});
  const category=await client.category.create({data:{name:'Immediate fixtures',slug:`immediate-${randomUUID()}`,description:'Isolated test'}});
  const image=await sharp({create:{width:48,height:48,channels:3,background:'#184d3a'}}).png().toBuffer();
  const media=await okay(await cmd('media',{key:randomUUID(),mime:'image/png',data:image.toString('base64')},owner.cookie));
  const product=await okay(await cmd('product',{key:randomUUID(),version:0,title:'Immediate fixture',slug:`immediate-${randomUUID()}`,description:'Isolated fixture',condition:'New',categoryId:category.id,isDemo:false,visible:true,imageIds:[media.id]},owner.cookie));
  const draft=await okay(await cmd('draft',{key:randomUUID(),version:0,body:{productId:product.id,startsAt:'2026-01-01T00:00:00Z',startOnPublish:true,endsAt:new Date(Date.now()+86400000).toISOString(),minPoints:'1',stepPoints:'0.01',entryFeePoints:'2',fulfillmentSummary:'Collect at the store',fulfillmentRegion:'Local'}},owner.cookie));
  expect(await okay(await get(`auctions/${draft.auctionId}/preflight`,owner.cookie))).toMatchObject({ready:true});
  await okay(await cmd('publish',{key:randomUUID(),auctionId:draft.auctionId,version:1},owner.cookie));
  const published=await client.auction.findUniqueOrThrow({where:{id:draft.auctionId}});
  expect(published.startsAt).toEqual(published.publishedAt);
  expect(await client.outbox.findUnique({where:{key:`global:published:${draft.auctionId}`}})).toMatchObject({payload:{deliveryKind:'AUCTION_PUBLISHED'}});
  const preview=await okay(await get(`notifications/auction/${draft.auctionId}`,owner.cookie));
  const input={key:randomUUID(),auctionId:draft.auctionId,draftHash:preview.draftHash,text:'ዛሬ ይጫረቱ።',buttonLabel:'ይጫረቱ',imageId:null,reason:'Reviewed edited auction promotion',confirmation:'SEND'};
  const queued=await okay(await cmd('auctionBroadcast',input,owner.cookie));
  expect(await okay(await cmd('auctionBroadcast',input,owner.cookie))).toEqual(queued);
  const root=await client.outbox.findUniqueOrThrow({where:{id:queued.id}});
  expect(root.payload).toMatchObject({body:input.text,buttonLabel:input.buttonLabel,href:`/auctions/${published.publicCode}`});
  expect(root.payload).not.toHaveProperty('promotionTitle');expect(root.payload).not.toHaveProperty('imagePath');
  expect((await cmd('auctionBroadcast',{...input,key:randomUUID(),imageId:randomUUID()},owner.cookie)).status).toBe(422);
  const withPhoto=await okay(await cmd('auctionBroadcast',{...input,key:randomUUID(),imageId:media.id},owner.cookie));
  expect(await client.outbox.findUnique({where:{id:withPhoto.id}})).toMatchObject({payload:{imageId:media.id,body:input.text}});
 });
 it.each([2,36])('only queues a publication announcement at 24 hours or more (%i hours)',async hours=>{
  const item=await bidAuction(client,{isDemo:false});
  await client.product.update({where:{id:item.productId!},data:{isDemo:false}});
  const product=await client.product.findUniqueOrThrow({where:{id:productId},include:{images:true}});
  await client.productImage.createMany({data:product.images.map(({id:_id,productId:_productId,...image})=>({...image,productId:item.productId!}))});
  const start=Date.now()+hours*3_600_000;
  const draft=await okay(await cmd('draft',{key:randomUUID(),version:0,body:{productId:item.productId,startsAt:new Date(start).toISOString(),endsAt:new Date(start+86_400_000).toISOString(),minPoints:'1',stepPoints:'0.01',entryFeePoints:'2',fulfillmentSummary:'Collect at the store',fulfillmentRegion:'Local'}}));
  await okay(await cmd('publish',{key:randomUUID(),auctionId:draft.auctionId,version:1}));
  const queued=await client.outbox.findUnique({where:{key:`global:upcoming-published:${draft.auctionId}`}});
  if(hours<24)expect(queued).toBeNull();
  else expect(queued).toMatchObject({payload:{deliveryKind:'AUCTION_UPCOMING_PUBLISHED',auctionId:draft.auctionId}});
 });
 it('preserves frozen published terms, inventory and DEMO identity',async()=>{
  await expect(client.auction.update({where:{id:draftId},data:{endsAt:new Date(Date.now()+200000)}})).rejects.toThrow();await expect(client.auctionTerms.update({where:{auctionId:draftId},data:{entryFeePoints:new MoneyPrisma.Decimal("99")}})).rejects.toThrow();await expect(client.auctionDraft.update({where:{auctionId:draftId},data:{version:99}})).rejects.toThrow();
  const p=await client.product.findUniqueOrThrow({where:{id:productId}});expect((await cmd('product',{key:randomUUID(),id:p.id,version:p.version,title:p.title,slug:p.slug,description:p.description,condition:p.condition,categoryId:p.categoryId,isDemo:false,visible:true,imageIds:[]})).status).toBe(409);
 });
 it('reports exact cancellation impact and retains the approved password session beyond 30 minutes',async()=>{
  auction=await bidAuction(client,{fee:3});const a=await bidUser(client),b=await bidUser(client);await submitBid(client,{userId:a,auctionSlug:auction.slug!,amount:'4',key:randomUUID()});await submitBid(client,{userId:b,auctionSlug:auction.slug!,amount:'9',key:randomUUID()});
  const impact=await okay(await get(`auctions/${auction.id}/impact`));expect(impact).toMatchObject({affectedBidders:2,heldPoints:'13',feeRefund:'6'});expect(impact.participants.map((p:{feeRefund:string})=>p.feeRefund)).toEqual(['3','3']);expect(JSON.stringify(impact)).not.toMatch(/amountFrequencies|winningBid|telegram/);
  expect((await get(`auctions/${auction.id}/proof`)).status).toBe(409);
  expect((await cmd('cancel',{key:randomUUID(),auctionId:auction.id,reason:'DEMO cancellation',confirmation:auction.code,impactHash:'0'.repeat(64)})).status).toBe(409);
  const grant=await client.staffSession.findFirstOrThrow({where:{authMethod:'email-password',session:{userId:ownerId}}});await client.staffSession.update({where:{sessionId:grant.sessionId},data:{credentialAt:new Date(Date.now()-40*60000)}});
  expect((await get('dashboard')).status).toBe(200);expect((await auth('lowin/staff/step-up',{code:'000000'})).status).toBe(404);
 });
 it('rolls cancellation back if its immutable audit cannot commit',async()=>{
  const impact=await okay(await get(`auctions/${auction.id}/impact`));
  await client.$executeRawUnsafe(`CREATE FUNCTION test_admin_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='CANCEL' THEN RAISE EXCEPTION 'forced audit failure'; END IF; RETURN NEW; END $$`);
  await client.$executeRawUnsafe(`CREATE TRIGGER test_admin_failure BEFORE INSERT ON "AdminAudit" FOR EACH ROW EXECUTE FUNCTION test_admin_failure()`);
  try{expect((await cmd('cancel',{key:randomUUID(),auctionId:auction.id,reason:'DEMO rollback',confirmation:auction.code,impactHash:impact.impactHash})).status).toBe(503);expect(await client.auctionSettlement.count({where:{auctionId:auction.id}})).toBe(0);expect((await okay(await get(`auctions/${auction.id}/impact`))).heldPoints).toBe('13');expect(await reconcile(client)).toEqual([])}finally{await client.$executeRawUnsafe('DROP TRIGGER test_admin_failure ON "AdminAudit"');await client.$executeRawUnsafe('DROP FUNCTION test_admin_failure()')}
 });
 it('refunds fees and releases holds exactly once under concurrent cancellation retries',async()=>{
  const impact=await okay(await get(`auctions/${auction.id}/impact`)),input={key:randomUUID(),auctionId:auction.id,reason:'DEMO cancellation',confirmation:auction.code,impactHash:impact.impactHash};
  const responses=await Promise.all([cmd('cancel',input),cmd('cancel',input)]);expect(await okay(responses[0])).toEqual(await okay(responses[1]));expect((await cmd('cancel',{...input,reason:'changed'})).status).toBe(409);expect(await client.auctionSettlement.count({where:{auctionId:auction.id}})).toBe(1);expect(await reconcile(client)).toEqual([]);
  const proof=await okay(await get(`auctions/${auction.id}/proof`));expect(proof.settlement.outcome).toBe('CANCELLED');expect(proof.journals.length).toBeGreaterThan(0);
 });
 it('keeps audit evidence immutable and rejects cross-origin mutation',async()=>{
  const row=await client.adminAudit.findFirstOrThrow();await expect(client.adminAudit.update({where:{id:row.id},data:{actorId:'forged'}})).rejects.toThrow();await expect(client.adminAudit.delete({where:{id:row.id}})).rejects.toThrow();await expect(client.$executeRawUnsafe('TRUNCATE "AdminAudit"')).rejects.toThrow();
  const r=new Request('http://localhost:3000/api/admin/command',{method:'POST',headers:{cookie,origin:'https://attacker.example','content-type':'application/json'},body:'{}'});expect((await admin.POST(r,{params:Promise.resolve({path:['command']})})).status).toBe(403);
 });
 it('serializes publish and cancel on the auction row with no partial final state',async()=>{
  const source=await client.auctionDraft.findUniqueOrThrow({where:{auctionId:draftId}});const draft=await okay(await cmd('draft',{key:randomUUID(),version:0,body:source.body}));const row=await client.auction.findUniqueOrThrow({where:{id:draft.auctionId}});
  const impact={auctionId:row.id,code:row.code,affectedBidders:0,acceptedBids:0,heldPoints:'0',feeRefund:'0',participants:[]};
  const responses=await Promise.all([cmd('publish',{key:randomUUID(),auctionId:row.id,version:1}),cmd('cancel',{key:randomUUID(),auctionId:row.id,reason:'DEMO race',confirmation:row.code,impactHash:digest(JSON.stringify(impact))})]);expect(responses[0].status).toBe(200);expect([200,409]).toContain(responses[1].status);const final=await client.auction.findUniqueOrThrow({where:{id:row.id},include:{settlement:true}});expect(final.status).toBe(final.settlement?'CANCELLED':'SCHEDULED');expect(await reconcile(client)).toEqual([]);
 });
 it('expires the administrator grant and requires a fresh approved password sign-in',async()=>{
  const grant=await client.staffSession.findFirstOrThrow({where:{authMethod:'email-password',session:{userId:ownerId}}});await client.staffSession.update({where:{sessionId:grant.sessionId},data:{expiresAt:new Date(Date.now()-1000)}});expect((await get('dashboard')).status).toBe(403);
  const login=await auth('sign-in/email',{email,password,rememberMe:false},'');await okay(login);cookie=takeCookie(login);expect((await get('dashboard')).status).toBe(200);
  const verified=await client.staffSession.findFirstOrThrow({where:{session:{userId:ownerId},authMethod:'email-password'},orderBy:{credentialAt:'desc'}});expect(verified.mfaAt).toBeNull();expect(verified.expiresAt.getTime()-verified.credentialAt.getTime()).toBeLessThanOrEqual(8*3600000);
 });
 it('fails closed for production email and reconciles all account/hold projections',async()=>{
  expect(()=>emailAdapter({...process.env,NODE_ENV:'production'})).toThrow();expect(()=>emailAdapter({...process.env,DATABASE_URL:'postgresql://u:secret@remote.example/prod'})).toThrow();expect(await reconcile(client)).toEqual([]);
 });
});
