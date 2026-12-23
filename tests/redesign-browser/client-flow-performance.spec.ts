import {test,expect} from '../isolated-browser';
import {PrismaClient} from '@prisma/client';
import {randomInt,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {bidAuction} from '../bid-fixtures';
import {verifyFixtureContact} from '../contact-fixtures';
import {contactBotId,decryptPhone} from '../../src/modules/auth/own-contact';
import {signedLaunch,ENGLISH_UI_STATE} from '../helpers';
import {richFinalResult} from '../result-fixtures';
import {miniQueryPolicy} from '../../src/components/mini-query-policy';
import {LOWWIN_CHRISTMAS_HERO_SRC} from '../../src/lib/brand';

test('focused first/repeat sheet and navigation request measurements',async({browser,extraHTTPHeaders},info)=>{
 test.setTimeout(480000);
 const database=process.env.TEST_DATABASE_URL!,u=new URL(database);if(u.hostname!=='127.0.0.1'||!u.pathname.endsWith('_test'))throw Error('Disposable loopback _test database required');
 const db=new PrismaClient({datasourceUrl:database}),phase=process.env.CLIENT_FLOW_PHASE??'after',root=process.env.CLIENT_FLOW_REPORT_DIR??'test-results/client-flow';mkdirSync(root,{recursive:true});
 const report:Record<string,unknown>={phase,width:info.project.name,mode:'optimized Next webpack build, HTTPS loopback',sdk:'signed local Telegram fixture; external SDK blocked via CDP',observationOnly:true};
 try{
  if(!await db.publicAuctionResult.count({where:{isDemo:false,outcome:'WINNER'}}))await richFinalResult(db);
  // Reuse committed accepted test records; do not submit a bid or payment.
  const restricted=await db.userRestriction.findMany({where:{suspended:true},select:{userId:true}});
  const candidates=await db.user.findMany({where:{id:{notIn:restricted.map(row=>row.userId)},telegramId:{not:null},ownContact:{is:{revokedAt:null,botId:contactBotId()}},staffMember:{is:null},bids:{some:{}}},include:{ownContact:true,_count:{select:{bids:true}}},orderBy:{bids:{_count:'desc'}},take:30});
  const existing=candidates.find(user=>{try{decryptPhone(user.ownContact!.phoneCipher,contactBotId());return true}catch{return false}});
  const telegramId=existing?Number(existing.telegramId):randomInt(8000000000,8900000000);if(!existing)await verifyFixtureContact(db,telegramId);
  report.acceptedFixtureRecords=existing?existing._count.bids:0;
  const marker='QA client flow '+randomUUID().slice(0,7);let slug='';
  for(let index=0;index<12;index++){const a=await bidAuction(db,{fee:10,ruleVersion:'lowest-unique-v4',isDemo:false,endDelayMs:3600000});if(!index)slug=a.slug!;await db.product.update({where:{id:a.productId!},data:{title:`${marker} ${String(index).padStart(2,'0')}`,titleAm:`የሙከራ ዕቃ ${index}`,images:{create:{path:'/images/lowwin-demo-headphones.webp',alt:'Explicit QA preview product',sourceType:'ORIGINAL'}}}})}
  for(const slow of [false,true]){
   const context=await browser.newContext({baseURL:process.env.BETTER_AUTH_URL,ignoreHTTPSErrors:true,viewport:info.project.use.viewport,storageState:ENGLISH_UI_STATE,extraHTTPHeaders});
   const page=await context.newPage();page.setDefaultTimeout(45000);const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');await cdp.send('Network.setBlockedURLs',{urls:['https://telegram.org/*']});
   if(slow)await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:125000,uploadThroughput:64000});
   await page.addInitScript(({launch})=>{window.Telegram={WebApp:{initData:launch,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){}}};},{launch:signedLaunch({user:JSON.stringify({id:telegramId,first_name:'Client flow QA'})},process.env.TELEGRAM_BOT_TOKEN)});
   type RequestRow={path:string;method:string;kind:string;startedMs:number;durationMs?:number;status?:number;cacheControl?:string;transferBytes?:number};
   const started=performance.now(),requests:RequestRow[]=[],active=new Map<object,RequestRow>(),inFlight=new Map<string,number>(),duplicates:string[]=[],errors:string[]=[],financialPosts:string[]=[];
   const key=(url:string)=>{const parsed=new URL(url);parsed.searchParams.delete('_rsc');parsed.searchParams.sort();return parsed.pathname+parsed.search};
   page.on('pageerror',error=>errors.push(error.message));
   page.on('request',request=>{const path=key(request.url()),row={path,method:request.method(),kind:request.resourceType(),startedMs:Math.round(performance.now()-started)};requests.push(row);active.set(request,row);if(path.startsWith('/api/')){const k=request.method()+':'+path,n=(inFlight.get(k)??0)+1;inFlight.set(k,n);if(n>1)duplicates.push(k)}if(request.method()==='POST'&&/\/api\/(?:auctions\/[^/]+\/bids|payments\/|wallet\/top-ups)/.test(path))financialPosts.push(path)});
   page.on('response',response=>{const row=active.get(response.request());if(row){row.status=response.status();if(row.path.startsWith('/api/'))row.cacheControl=response.headers()['cache-control']??''}});
   const finish=(request:import('@playwright/test').Request)=>{const row=active.get(request);if(!row)return;row.durationMs=Math.round(performance.now()-started-row.startedMs);active.delete(request);void request.sizes().then(size=>{row.transferBytes=size.responseBodySize+size.responseHeadersSize}).catch(()=>{});if(row.path.startsWith('/api/')){const k=request.method()+':'+row.path;inFlight.set(k,Math.max(0,(inFlight.get(k)??1)-1))}};page.on('requestfinished',finish);page.on('requestfailed',finish);
   const counts=(rows:RequestRow[])=>({requests:rows.length,transferredBytes:rows.reduce((sum,row)=>sum+(row.transferBytes??0),0),requestsWithRecordedBytes:rows.filter(row=>row.transferBytes!==undefined).length,api:rows.filter(r=>r.path.startsWith('/api/')).map(r=>({path:r.path,method:r.method,durationMs:r.durationMs,status:r.status,cacheControl:r.cacheControl,transferBytes:r.transferBytes})),scripts:rows.filter(r=>r.kind==='script').length,images:rows.filter(r=>r.kind==='image').length,rsc:rows.filter(r=>r.kind==='fetch'&&!r.path.startsWith('/api/')).length});
   await page.goto('/telegram?next='+encodeURIComponent('/?q='+encodeURIComponent(marker)),{waitUntil:'domcontentloaded'});const nav=page.getByRole('navigation',{name:'Your navigation'});await expect(nav).toBeVisible();await expect(page.locator('#discover-auctions .auction-card')).toHaveCount(phase==='before'?10:12);await page.evaluate(()=>document.fonts.ready);const firstHomeMs=Math.round(performance.now()-started);await page.waitForTimeout(600);
   const mode:Record<string,unknown>={firstHomeMs,initialRequests:counts(requests.slice()),network:slow?'CDP latency150ms, 125KB/s down, 64KB/s up':'normal loopback'};
   if(phase!=='before'){
    const hero=page.locator('section[aria-labelledby="home-headline"]'),actions=hero.locator('button,a');
    await expect(hero.getByRole('button',{name:'How it works?',exact:true})).toBeVisible();await expect(hero.getByRole('link',{name:'Winners',exact:true})).toHaveAttribute('href','/winners');
    const geometry=await actions.evaluateAll(nodes=>nodes.map(node=>{const box=node.getBoundingClientRect(),parent=node.closest('section')!.getBoundingClientRect();return {x:box.x,y:box.y,right:box.right,bottom:box.bottom,width:box.width,height:box.height,inside:box.left>=parent.left&&box.right<=parent.right+1&&box.top>=parent.top&&box.bottom<=parent.bottom+1,textFits:node.scrollWidth<=node.clientWidth+1}}));expect(geometry).toHaveLength(2);for(const box of geometry){expect(box.inside).toBe(true);expect(box.textFits).toBe(true);expect(box.height).toBeGreaterThanOrEqual(44)}expect(Math.min(geometry[0].right,geometry[1].right)-Math.max(geometry[0].x,geometry[1].x)>0&&Math.min(geometry[0].bottom,geometry[1].bottom)-Math.max(geometry[0].y,geometry[1].y)>0).toBe(false);
    const firstImage=page.locator('#discover-auctions .auction-card img').first(),lowerImage=page.locator('#discover-auctions .auction-card img').last();await expect(firstImage).toHaveAttribute('loading','eager');await expect(firstImage).toHaveAttribute('fetchpriority','high');await expect(lowerImage).toHaveAttribute('loading','lazy');expect(await firstImage.getAttribute('src')).toContain('/_next/image');mode.heroButtons={nonoverlap:true,insideBanner:true};mode.catalogImages={first:'optimized eager/high',lower:'lazy'};
   }
   const browseRuns=[];let loadedBrowseRows=10;
   for(let attempt=0;attempt<2;attempt++){
    const index=requests.length,began=performance.now();await page.getByRole('navigation',{name:'Your navigation'}).getByRole('button',{name:/^Browse auctions/}).click();const browserSheet=page.getByRole('dialog',{name:'Auctions',exact:true});await expect(browserSheet).toBeVisible();const visibleMs=Math.round(performance.now()-began);
    if(!attempt&&phase!=='before'){
     await expect.poll(()=>browserSheet.locator('[data-auction-code]').count()).toBeGreaterThanOrEqual(12);
     loadedBrowseRows=await browserSheet.locator('[data-auction-code]').count();
    }
    await expect(browserSheet.locator('[data-auction-code]')).toHaveCount(loadedBrowseRows);const completeDataMs=Math.round(performance.now()-began);
    if(!attempt&&phase==='before'){await browserSheet.getByRole('button',{name:'Load more',exact:true}).click();await expect.poll(()=>browserSheet.locator('[data-auction-code]').count()).toBeGreaterThan(10);loadedBrowseRows=await browserSheet.locator('[data-auction-code]').count();expect(loadedBrowseRows).toBeLessThanOrEqual(20)}
    await page.waitForTimeout(150);browseRuns.push({attempt:attempt+1,visibleMs,completeDataMs,rows:loadedBrowseRows,...counts(requests.slice(index))});await page.keyboard.press('Escape');await expect(browserSheet).toHaveCount(0);
   }
   mode.auctionBrowsing=browseRuns;
   const resultRuns=[],winner=page.locator('#recent-winners').getByRole('button',{name:/^Result:/}).first();
   await expect(winner).toBeVisible();
   for(let attempt=0;attempt<2;attempt++){
    const index=requests.length,began=performance.now();await winner.click();const result=page.getByRole('dialog',{name:'Auction result',exact:true});await expect(result).toBeVisible();const visibleMs=Math.round(performance.now()-began);const breakdown=result.locator('[data-result-breakdown]');if(await breakdown.count())await breakdown.scrollIntoViewIfNeeded();await expect(result.locator('[data-result-amount]').first()).toBeVisible();const completeDataMs=Math.round(performance.now()-began);await page.waitForTimeout(150);resultRuns.push({attempt:attempt+1,visibleMs,completeDataMs,...counts(requests.slice(index))});await page.keyboard.press('Escape');await expect(result).toHaveCount(0);
   }
   mode.resultSheets=resultRuns;
   const card=page.locator('#discover-auctions .auction-card').first(),sheetRuns=[];
   for(let attempt=0;attempt<3;attempt++){
    await card.scrollIntoViewIfNeeded();const index=requests.length,began=performance.now();await card.getByRole('button',{name:'Place a bid',exact:true}).click();const dialog=page.getByRole('dialog',{name:/^Place your bid/});await expect(dialog).toBeVisible();const visibleMs=Math.round(performance.now()-began);await expect(dialog.getByRole('textbox',{name:'Your bid number',exact:true})).toBeVisible();if(phase==='before')await expect(dialog.locator('fieldset')).toBeVisible();else await expect(dialog.locator('[data-bid-entry]')).toBeVisible();const completeDataMs=Math.round(performance.now()-began);await page.waitForTimeout(120);sheetRuns.push({attempt:attempt+1,visibleMs,completeDataMs,...counts(requests.slice(index))});if(phase!=='before'&&!slow&&!attempt)await page.screenshot({path:`${root}/after-auction-sheet-${info.project.name}.png`});await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
   }
   mode.sheetRuns=sheetRuns;
   if(phase==='before')await page.getByRole('button',{name:'Load more',exact:true}).click();await expect(page.locator('#discover-auctions .auction-card')).toHaveCount(12);await page.locator('#discover-auctions .auction-card').nth(8).scrollIntoViewIfNeeded();
   const homeBefore={url:new URL(page.url()).pathname+new URL(page.url()).search,cards:await page.locator('#discover-auctions .auction-card').count(),scrollY:await page.evaluate(()=>Math.round(scrollY))};mode.homeBefore=homeBefore;
   const routes=[];
   for(let round=1;round<=2;round++)for(const destination of ['Winners','My Bids','Profile','Home']){
    const link=nav.getByRole('link',{name:destination==='Profile'?'Me':destination,exact:true}),intentStart=requests.length;await link.hover();await page.waitForTimeout(120);const intent=counts(requests.slice(intentStart)),index=requests.length,began=performance.now();await link.click();
    if(destination==='Home')await page.locator('#home-headline').waitFor({state:'attached'});else await expect(page.getByRole('heading',{name:destination,exact:true}).first()).toBeVisible();const visibleMs=Math.round(performance.now()-began);await expect(page.locator('.customer-loading')).toHaveCount(0);if(phase!=='before'&&destination==='Winners')await expect(page.locator('[data-winners-ready="true"]')).toBeVisible();await page.waitForTimeout(150);const completeDataMs=Math.round(performance.now()-began);const navigationReads=counts(requests.slice(index));routes.push({round,destination,visibleMs,completeDataMs,intent,...navigationReads});
    if(phase!=='before'&&destination==='Winners'){
     const dedicated=requests.slice(intentStart).filter(row=>row.path.startsWith('/api/results/winners')&&row.method==='GET');
     const previous=requests.slice(0,intentStart).reverse().find(row=>row.path==='/api/results/winners?page=1'&&row.method==='GET'&&row.status===200&&row.durationMs!==undefined);
     const stillFresh=previous&&performance.now()-started-previous.startedMs-previous.durationMs!<miniQueryPolicy(previous.path).staleMs;
     expect(dedicated.length).toBeLessThanOrEqual(stillFresh?0:1);for(const row of dedicated){expect(row.status).toBe(200);expect(row.cacheControl).toContain('private');expect(row.cacheControl).toContain('no-store')}
     expect(await page.locator('[data-winners-ready="true"]').textContent()).not.toContain(marker);if(!slow&&round===1)await page.screenshot({path:`${root}/after-winners-${info.project.name}-en.png`});
    }
    if(destination==='My Bids'){const groups=page.locator('[data-bid-auction]');if(await groups.count()){const detailIndex=requests.length,detailBegan=performance.now();await groups.first().getByRole('button',{name:/^Open auction:/}).click();const detail=page.getByRole('dialog',{name:'Place your bid',exact:true});await expect(detail).toBeVisible();routes.push({round,destination:'My Bids detail',visibleMs:Math.round(performance.now()-detailBegan),...counts(requests.slice(detailIndex))});await page.keyboard.press('Escape');await expect(detail).toHaveCount(0)}}
    if(destination==='Home'){if(phase!=='before')await expect.poll(async()=>Math.abs((await page.evaluate(()=>scrollY))-homeBefore.scrollY),{timeout:5000}).toBeLessThan(80);const home={url:new URL(page.url()).pathname+new URL(page.url()).search,cards:await page.locator('#discover-auctions .auction-card').count(),scrollY:await page.evaluate(()=>Math.round(scrollY))};if(phase!=='before'){expect(home.url).toBe(homeBefore.url);expect(home.cards).toBe(homeBefore.cards)}routes.push({round,destination:'Home state',...home,filtersPreserved:home.url===homeBefore.url,batchesPreserved:home.cards===homeBefore.cards,scrollDelta:Math.abs(home.scrollY-homeBefore.scrollY)})}
   }
   mode.navigation=routes;const idleStart=requests.length;await page.waitForTimeout(5000);mode.backgroundWindow={durationMs:5000,...counts(requests.slice(idleStart))};
   mode.resources=await page.evaluate(()=>performance.getEntriesByType('resource').filter(entry=>{const p=new URL(entry.name).pathname;return p.includes('/_next/static/')||p.includes('/images/')||p.includes('/fonts/')}).map(entry=>({path:new URL(entry.name).pathname,durationMs:Math.round(entry.duration),transferBytes:(entry as PerformanceResourceTiming).transferSize})));
   mode.concurrentApiDuplicates=duplicates;mode.financialPosts=financialPosts;mode.errors=errors;mode.allRequests=counts(requests);await page.screenshot({path:`${root}/${phase}-${info.project.name}-${slow?'slow':'normal'}.png`});
   if(phase!=='before'&&!slow){await page.evaluate(async()=>{await document.fonts.ready;scrollTo({top:0,behavior:'instant'})});await expect.poll(()=>page.locator('section[aria-labelledby="home-headline"] img').evaluate((image:HTMLImageElement)=>image.complete&&image.naturalWidth>0)).toBe(true);await page.screenshot({path:`${root}/after-home-${info.project.name}-en.png`});await page.getByRole('button',{name:'Language: English',exact:true}).click();await page.getByRole('menuitemradio',{name:'አማርኛ',exact:true}).click();await expect.poll(()=>page.locator('section[aria-labelledby="home-headline"] img').evaluate((image:HTMLImageElement,path)=>image.complete&&image.naturalWidth>0&&decodeURIComponent(image.currentSrc).includes(path),LOWWIN_CHRISTMAS_HERO_SRC)).toBe(true);await page.evaluate(async()=>{await document.fonts.ready;scrollTo({top:0,behavior:'instant'})});const buttons=await page.locator('section[aria-labelledby="home-headline"] button,section[aria-labelledby="home-headline"] a').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,textFits:node.scrollWidth<=node.clientWidth+1}}));expect(buttons.every(b=>b.textFits)).toBe(true);expect(Math.min(buttons[0].right,buttons[1].right)>Math.max(buttons[0].left,buttons[1].left)&&Math.min(buttons[0].bottom,buttons[1].bottom)>Math.max(buttons[0].top,buttons[1].top)).toBe(false);await page.screenshot({path:`${root}/after-home-${info.project.name}-am.png`})}
   if(phase!=='before'){
    const response=await context.request.get('/api/results/winners?page=1');expect(response.status()).toBe(200);expect(response.headers()['cache-control']).toContain('private');expect(response.headers()['cache-control']).toContain('no-store');const winners=await response.json(),serialized=JSON.stringify(winners);expect(serialized).not.toContain(marker);expect(serialized).not.toMatch(/phoneCipher|phoneHash|telegramId|winnerUserId|ownContact/);expect(serialized).not.toMatch(/\+\d{8,15}/);expect(winners.items.length).toBeLessThanOrEqual(12);for(const item of winners.items){expect(item.status).toBe('closed');expect(item.result.source).toBe('SETTLED');expect(item.result.outcome).toBe('WINNER');if(item.result.winnerPhoneMasked!==null)expect(item.result.winnerPhoneMasked).toMatch(/^\d{3,7}\*{3}\d{2}$/)}
    let pagination=winners.totalPages>1?'not repeated in slow profile':'one page';
    if(!slow&&winners.totalPages>1){
     // Deliberately outside timed/request-count observations. Establish a fresh
     // page-one sample before checking a return from page two; aged data may
     // legitimately refresh in the background after the normal cache lifetime.
     await nav.locator('a[href^="/winners"]').click();const list=page.locator('[data-winners-ready="true"]'),pager=page.getByRole('navigation',{name:'Winner pages'});await expect(list).toBeVisible();await expect(pager.locator('span')).toHaveText(`1 / ${winners.totalPages}`);await page.waitForTimeout(600);await page.screenshot({path:`${root}/after-winners-${info.project.name}-am.png`});
     await pager.locator('button').last().click();await expect(pager.locator('span')).toHaveText(`2 / ${winners.totalPages}`);await expect(list).toBeVisible();const secondResponse=await context.request.get('/api/results/winners?page=2'),second=await secondResponse.json();expect(secondResponse.status()).toBe(200);expect(second.items.length).toBeLessThanOrEqual(12);const firstCodes=new Set(winners.items.map((item:{code:string})=>item.code));expect(second.items.some((item:{code:string})=>firstCodes.has(item.code))).toBe(false);if(second.items.length)await expect(list).toContainText(second.items[0].code);
     const returnIndex=requests.length;await pager.locator('button').first().click();await expect(pager.locator('span')).toHaveText(`1 / ${winners.totalPages}`);await expect(list).toBeVisible();await page.waitForTimeout(150);expect(requests.slice(returnIndex).filter(row=>row.method==='GET'&&row.path.startsWith('/api/results/winners'))).toHaveLength(0);pagination='12 per page; disjoint IDs; cached page-one return';
    }
    mode.winnersBoundary={authenticatedStatus:200,cacheControl:response.headers()['cache-control'],liveFixtureExcluded:true,settledWinnersOnly:true,rawWinnerPhonesOmitted:true,maskedContactAllowed:true,total:winners.total,totalPages:winners.totalPages,pageSize:12,pagination,freshRepeatDedicatedGets:0};
   }
   expect(financialPosts).toEqual([]);report[slow?'slow':'normal']=mode;await context.close();
  }
  if(phase!=='before'){const anonymous=await browser.newContext({baseURL:process.env.BETTER_AUTH_URL,ignoreHTTPSErrors:true});const winnersResponse=await anonymous.request.get('/api/results/winners?page=1',{maxRedirects:0});expect(winnersResponse.status()).toBe(401);report.anonymousWinnersStatus=winnersResponse.status();const assets=[];for(const path of [LOWWIN_CHRISTMAS_HERO_SRC,'/images/lowwin-family-home-blue-20261118.webp','/images/lowwin-family-home-blue-mobile-20261118.webp']){const response=await anonymous.request.get(path,{maxRedirects:0});expect(response.status()).toBe(200);expect(response.headers()['content-type']).toContain('image/webp');assets.push({path,status:response.status()})}report.heroPublicAssets=assets;await anonymous.close()}
  writeFileSync(`${root}/${phase}-${info.project.name}.json`,JSON.stringify(report,null,2)+'\n');
 }finally{await db.$disconnect()}
});
