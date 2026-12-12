import {test,expect} from '@playwright/test';
import {PrismaClient} from '@prisma/client';
import {randomInt,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {bidAuction} from '../bid-fixtures';
import {verifyFixtureContact} from '../contact-fixtures';
import {signedLaunch} from '../helpers';
import {creditDevelopmentPoints,reconcile} from '../../src/modules/wallet/ledger';
import {fixture} from './fixtures';

test('Home-only toolbar, compact headers, owned balance and in-app Back',async({page},info)=>{
 const db=new PrismaClient({datasourceUrl:process.env.TEST_DATABASE_URL}),dir='test-results/customer-headers/screenshots';mkdirSync(dir,{recursive:true});
 const errors:string[]=[],payments:string[]=[];let walletReads=0,signins=0,holdWallet=false,releaseWallet:(()=>void)|null=null;
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.url().includes('/api/auth/telegram/miniapp/signin'))signins++;if(r.method()==='POST'&&/\/api\/(?:payments\/(?:chapa|arifpay)|auctions\/[^/]+\/bids)/.test(r.url()))payments.push(r.url())});
 await page.route('**/api/wallet',async route=>{walletReads++;if(holdWallet){holdWallet=false;await new Promise<void>(resolve=>{releaseWallet=resolve})}await route.continue()});
 const title='QA customer headers '+randomUUID().slice(0,7),telegramId=randomInt(8000000000,8900000000);
 try{
  const auctions=[];for(let i=0;i<3;i++){const a=await bidAuction(db,{fee:10,ruleVersion:'lowest-unique-v4',isDemo:false,endDelayMs:3*86400000});await db.product.update({where:{id:a.productId!},data:{title:title+' '+i,titleAm:'የLowwin የሙከራ ማዳመጫ '+i,description:'Synthetic UI fixture.\nBattery: Long listening sessions\nWireless headphones for a clear product preview.',descriptionAm:'የገጽ ንድፍ ሙከራ ዕቃ።\nባትሪ፦ ለረጅም ጊዜ የሚቆይ\nየማዳመጫ ምስል ሙከራ።',images:{create:[{path:'/images/lowwin-demo-headphones.webp',alt:'Synthetic Lowwin headphones',sourceType:'ORIGINAL',sortOrder:0},{path:'/images/lowwin-demo-headphones.webp',alt:'Second synthetic product view',sourceType:'ORIGINAL',sortOrder:1}]}}});auctions.push(a)}
  await verifyFixtureContact(db,telegramId);const user=await db.user.findUniqueOrThrow({where:{telegramId:String(telegramId)}});Object.assign(process.env,{NODE_ENV:'test',DEV_POINTS_ENABLED:'true'});await creditDevelopmentPoints(db,user.id,'250','header-check-'+randomUUID());process.env.DEV_POINTS_ENABLED='false';
  await page.route('https://telegram.org/**',r=>r.fulfill({body:''}));await page.addInitScript(launch=>{window.Telegram={WebApp:{initData:launch,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){}}}},signedLaunch({user:JSON.stringify({id:telegramId,first_name:'Header QA'})},process.env.TELEGRAM_BOT_TOKEN));
  await page.goto('/telegram?next='+encodeURIComponent('/winners'));const nav=page.getByRole('navigation',{name:'Your navigation'}),header=page.locator('[data-customer-page-header]');await expect(nav).toBeVisible();
  await expect(header).toHaveCount(1);await expect(page.getByRole('banner',{name:'Mini App header'})).toHaveCount(0);await header.getByRole('button',{name:'Back',exact:true}).click();await expect(page).toHaveURL(/\/$/);await expect(page.getByRole('banner',{name:'Mini App header'})).toBeVisible();await expect(header).toHaveCount(0);await expect(page.locator('[data-header-balance]')).toContainText('250.00');
  const capture=async(name:string)=>{await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`${dir}/${name}-${info.project.name}.png`,animations:'disabled'})};
  const go=async(name:string)=>{const link=nav.getByRole('link',{name,exact:true});await link.click();await expect(link).toHaveAttribute('aria-current','page');await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)};
  const initialSignins=signins;await page.clock.install();
  for(const language of ['en','am'] as const){
   const am=language==='am',languageName=am?'ቋንቋ: አማርኛ':'Language: English';
   if(am){
    await page.getByRole('button',{name:'Language: English',exact:true}).click();
    const english=page.getByRole('menuitemradio',{name:'English',exact:true}),amharic=page.getByRole('menuitemradio',{name:'አማርኛ',exact:true});
    await expect(english.locator('[data-language-flag="en"]')).toBeVisible();
    await expect(amharic.locator('[data-language-flag="am"]')).toBeVisible();
    await amharic.click();
   }
   await expect(page.getByRole('button',{name:languageName,exact:true}).locator(`[data-language-flag="${language}"]`)).toBeVisible();
   await capture('home-'+language);await page.evaluate(()=>window.scrollTo(0,220));await go(am?'አሸናፊዎች':'Winners');await expect(header).toHaveCount(1);await expect(header.getByRole('heading',{name:am?'አሸናፊዎች':'Winners',exact:true})).toBeVisible();await expect(page.getByRole('banner',{name:'Mini App header'})).toHaveCount(0);await expect(page.getByRole('heading',{level:1})).toHaveCount(1);
   await expect(header.getByRole('button',{name:languageName,exact:true}).locator(`[data-language-flag="${language}"]`)).toBeVisible();
   const center=await header.locator('h1').boundingBox();expect(Math.abs(center!.x+center!.width/2-page.viewportSize()!.width/2)).toBeLessThan(2);await capture('winners-'+language);
   const beforeAway=walletReads;await page.clock.fastForward(61000);expect(walletReads).toBe(beforeAway);await page.clock.resume();
   await go(am?'ጨረታዎቼ':'My Bids');await expect(page.getByRole('heading',{level:1})).toHaveCount(1);await header.getByRole('button',{name:am?'ተመለስ':'Back',exact:true}).click();await expect(page).toHaveURL(/\/winners$/);await go(am?'ጨረታዎቼ':'My Bids');await capture('my-bids-'+language);await go(am?'መገለጫ':'Profile');await expect(page.getByRole('heading',{level:1})).toHaveCount(1);await expect(page.locator('[data-profile-ready]')).toBeVisible();await capture('profile-'+language);
   const beforeReturn=walletReads;holdWallet=true;await go(am?'መነሻ':'Home');await expect(page.locator('[data-header-balance]')).toContainText('250.00');await expect.poll(()=>walletReads).toBe(beforeReturn+1);if(releaseWallet){(releaseWallet as ()=>void)();releaseWallet=null}await expect(page.locator('[data-header-balance]')).toContainText('250.00');await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(100);expect(walletReads).toBe(beforeReturn+1);
   await page.locator('#discover-auctions .auction-card-art').first().click();await expect(header).toHaveCount(1);await expect(page.getByRole('banner',{name:'Mini App header'})).toHaveCount(0);await expect(page.locator('[data-countdown-unit]')).toHaveCount(4);const image=page.getByRole('region',{name:am?'የዕቃው ፎቶዎች':'Product photos'}).locator('img').first(),box=await image.boundingBox();expect(Math.abs(box!.width/box!.height-2.3)).toBeLessThan(.04);await capture('auction-'+language);
   const bid=page.locator('#bid-review').getByRole('button');await bid.click();const sheet=page.getByRole('dialog',{name:am?'ጨረታዎን ያቅርቡ':'Place your bid',exact:true});await expect(sheet).toBeVisible();await expect(sheet.getByRole('textbox',{name:am?'የጨረታ መጠንዎ':'Your bid amount',exact:true})).toBeVisible();await expect(sheet.locator('img[src="/images/chapa-logo.svg"]')).toBeVisible();await expect(sheet.getByRole('radio',{name:'Online payment',exact:true})).toBeVisible();await capture('bid-payment-'+language);await sheet.getByRole('link',{name:am?'ወደ ዋሌት ገንዘብ ያስገቡ':'Top up wallet',exact:true}).click();await expect(page.getByRole('dialog',{name:am?'ወደ ዋሌት ገንዘብ ያስገቡ':'Top up wallet',exact:true})).toBeVisible();await page.keyboard.press('Escape');await page.keyboard.press('Escape');await expect(sheet).toHaveCount(0);await header.getByRole('button',{name:am?'ተመለስ':'Back',exact:true}).click();await expect(page).toHaveURL(/\/$/);
  }
  expect(errors).toEqual([]);expect(payments).toEqual([]);expect(signins).toBe(initialSignins);expect(await reconcile(db)).toEqual([]);writeFileSync(`${dir}/evidence-${info.project.name}.json`,JSON.stringify({languages:['en','am'],directEntryFallback:true,oneHeaderPerPage:true,centeredTitles:true,inAppBack:true,homePollingStops:true,warmBalanceRetained:true,oneWalletRefreshOnReturn:true,providersPreserved:true,initialSignins,signinsAfterNavigation:signins,liveBidModal:true,generatedImageAspect:2.3,financialMutations:payments.length,errors},null,2));
 }finally{if(releaseWallet)(releaseWallet as ()=>void)();await db.$disconnect()}
});

test('Home tutorial opens from the first header icon and Affiliate stays accessible',async({page})=>{
 const f=await fixture(page,false);
 let policyReads=0;
 try{
  await page.addInitScript(()=>localStorage.setItem('lowwin:home-welcome:v1','seen'));
  await page.route('**/api/referrals**',route=>{
   if(new URL(route.request().url()).searchParams.get('view')==='policy'){
    policyReads++;
    return route.fulfill({json:{configured:true,enabled:true,rewardEtb:'25.00'}});
   }
   return route.fulfill({json:{configured:true,enabled:true,rewardEtb:'25.00',shareUrl:'https://t.me/LowWinBot?start=ref_sample',webShareUrl:'https://lowwin.shop/?ref=sample',counts:{signedUp:0,qualified:0,earned:0},totalEarnedEtb:'0.00',recentInvites:[]}});
  });
  const header=page.getByRole('banner',{name:'Mini App header'});
  const affiliate=header.getByRole('link',{name:'Affiliate',exact:true});
  const tutorialButton=header.getByRole('button',{name:'Watch how LowWin works',exact:true});
  const tutorialTip=header.getByRole('complementary',{name:'Video guide'});
  await page.goto('/telegram?next='+encodeURIComponent(f.home));
  await expect(affiliate).toHaveAttribute('href','/affiliate');
  await expect(header.getByRole('navigation').getByRole('button').first()).toHaveAccessibleName('Watch how LowWin works');
  await tutorialButton.click();
  const tutorial=page.getByRole('dialog',{name:'How to play',exact:true});
  await expect(tutorial).toBeVisible();
  if(await tutorial.locator('[data-tutorial-video]').count()){
   await expect(tutorial.getByRole('button',{name:'Watch how it works'})).toBeVisible();
   await expect(tutorial.locator('video, iframe')).toHaveCount(0);
  }else await expect(tutorial.locator('[data-tutorial-video-empty]')).toBeVisible();
  await tutorial.getByRole('button',{name:'Close',exact:true}).click();
  await expect(tutorialButton).toBeFocused();
  await expect(tutorialTip).toHaveCount(0);
  await page.reload();
  await expect(tutorialButton).toBeVisible();
  await expect(tutorialTip).toHaveCount(0);
  expect(policyReads).toBe(0);
  await affiliate.click();
  await expect(page).toHaveURL(/\/affiliate$/);
 }finally{await f.db.$disconnect()}
});
