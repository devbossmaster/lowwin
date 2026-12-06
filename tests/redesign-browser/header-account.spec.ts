import {test,expect} from '../isolated-browser';
import {PrismaClient} from '@prisma/client';
import {randomInt,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {signedLaunch} from '../helpers';
import {verifyFixtureContact} from '../contact-fixtures';
import {creditDevelopmentPoints,reconcile} from '../../src/modules/wallet/ledger';
import {bidAuction} from '../bid-fixtures';

test('account header: real balance, wallet sheet, profile avatar, language and unread updates',async({page},info)=>{
 page.setDefaultTimeout(30000);
 const database=process.env.TEST_DATABASE_URL!,target=new URL(database);if(target.hostname!=='127.0.0.1'||!target.pathname.endsWith('_test'))throw Error('Disposable loopback database required');
 const db=new PrismaClient({datasourceUrl:database}),name='Abebe With A Very Long Telegram Display Name',root=process.env.HEADER_CAPTURE_DIR??'test-results/header-captures';mkdirSync(root,{recursive:true});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));let failAvatar=false;
 try{
  const id=randomInt(9800000000,9900000000);await verifyFixtureContact(db,id);
  const finalHour=await bidAuction(db,{isDemo:false,endDelayMs:30*60_000});
  await page.route('https://telegram.org/**',route=>route.fulfill({body:''}));
  await page.route('https://header-avatar.example.test/**',route=>route.fulfill(failAvatar?{status:404,body:''}:{contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4uUj9PwAGXAKS+wdFZgAAAABJRU5ErkJggg==','base64')}));
  await page.addInitScript(({data})=>{window.Telegram={WebApp:{initData:data,ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){}}};},{data:signedLaunch({user:JSON.stringify({id,first_name:name,photo_url:'https://header-avatar.example.test/avatar.png'})},process.env.TELEGRAM_BOT_TOKEN)});
  await page.goto('/');await expect(page.locator('#home-headline')).toBeVisible();const header=page.getByRole('banner',{name:'Mini App header'}),balance=header.getByRole('link',{name:'Wallet, 0.00 ETB',exact:true});
  await expect(header.getByRole('button',{name:/^Browse auctions/})).toHaveCount(0);
  const urgentCard=page.locator('.auction-card').filter({has:page.locator(`a[href="/auctions/${finalHour.publicCode}"]`)});
  const urgentTimer=urgentCard.locator('[data-countdown-final-hour]'),art=urgentCard.locator('.auction-card-art');
  await expect(urgentTimer).toHaveAccessibleName(/^Final hour\./);
  await expect(urgentTimer.locator('[data-countdown-tile]').first()).toHaveCSS('color','rgb(255, 255, 255)');
  await art.scrollIntoViewIfNeeded();
  await expect.poll(()=>art.evaluate(node=>getComputedStyle(node,'::before').animationPlayState)).toBe('running');
  await page.emulateMedia({reducedMotion:'reduce'});
  expect(await art.evaluate(node=>getComputedStyle(node,'::before').animationName)).toBe('none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.locator('#home-headline').scrollIntoViewIfNeeded();
  await expect(header.locator('[data-header-balance]')).toHaveText('0.00ETB');await expect(balance).toHaveAttribute('href','/profile#wallet');await expect(balance).toHaveCSS('color','rgb(255, 255, 255)');
  const capsule=await balance.locator('..').evaluate(node=>{const shape=getComputedStyle(node,'::before'),box=node.getBoundingClientRect();return {height:box.height-parseFloat(shape.top)-parseFloat(shape.bottom),color:shape.backgroundColor}});expect(capsule.height).toBe(28);expect(capsule.color).toBe('rgb(37, 99, 235)');
  await header.screenshot({path:root+'/header-'+info.project.name+'-zero.png'});
  const user=await db.user.findUniqueOrThrow({where:{telegramId:String(id)}});expect(user.image).toBe('https://header-avatar.example.test/avatar.png');
  await db.playerProfile.upsert({where:{userId:user.id},create:{userId:user.id,displayName:name,bio:''},update:{displayName:name}});
  Object.assign(process.env,{DEV_POINTS_ENABLED:'true',NODE_ENV:'test'});await creditDevelopmentPoints(db,user.id,'1234.50','header-fixture-'+randomUUID());await page.evaluate(()=>window.dispatchEvent(new Event('lowin-wallet-updated')));
  await expect(header.locator('[data-header-balance]')).toHaveText('1234.50ETB');await expect(header.locator('[data-long-balance]')).toHaveAttribute('data-long-balance','true');
  const brand=header.getByRole('link',{name:'LowWin Home',exact:true});await expect(brand).toHaveText('LowWin');await expect(brand.locator('img')).toBeVisible();
  const visibleControls=header.locator('a:visible,button:visible');for(const control of await visibleControls.all()){const box=await control.boundingBox();expect(box!.width).toBeGreaterThanOrEqual(44);expect(box!.height).toBeGreaterThanOrEqual(44)}
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const centers=await visibleControls.evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return r.top+r.height/2}));expect(Math.max(...centers)-Math.min(...centers)).toBeLessThanOrEqual(1);
  expect(await header.locator('[data-header-balance] > span').evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);await header.screenshot({path:root+'/header-'+info.project.name+'-en.png'});
  await db.notificationInbox.create({data:{key:'header-alert-'+randomUUID(),userId:user.id,kind:'BID_ACCEPTED',title:'ማሳወቂያ / Header notification fixture',body:'Local test only',href:'/my-bids'}});await page.evaluate(()=>window.dispatchEvent(new Event('lowin-alerts')));
  const notifications=header.getByRole('button',{name:/^Notifications/});await expect(notifications).toHaveAccessibleName('Notifications, 1 unread');await notifications.click();await expect(page.getByRole('dialog',{name:'Notifications'})).toContainText('Header notification fixture');await page.keyboard.press('Escape');await expect(notifications).toBeFocused();
  const walletTrigger=header.getByRole('link',{name:'Wallet, 1234.50 ETB',exact:true});await walletTrigger.click();const wallet=page.getByRole('dialog',{name:'Wallet',exact:true});await expect(wallet.locator('[data-wallet-overview-balance]')).toHaveText('1234.50 ETB');await expect(wallet.getByRole('button',{name:'Add funds',exact:true})).toBeVisible();await expect(wallet.getByRole('link',{name:'Transactions',exact:true})).toHaveAttribute('href','/payments');expect(new URL(page.url()).pathname).toBe('/');await page.keyboard.press('Escape');await expect(walletTrigger).toBeFocused();
  const deposit=header.getByRole('link',{name:'Deposit',exact:true});await deposit.click();const topUp=page.getByRole('dialog',{name:'Add funds',exact:true});await expect(topUp).toBeVisible();await expect(topUp.locator('[data-payment-action]')).toHaveText('Continue to payment');await expect(topUp.locator('[data-wallet-top-up] input[inputmode="decimal"]')).toHaveValue('');await page.keyboard.press('Escape');await expect(topUp).toHaveCount(0);await expect(deposit).toBeFocused();
  const navigation=page.getByRole('navigation',{name:'Your navigation',exact:true});await navigation.getByRole('link',{name:'Me',exact:true}).click();await expect(page).toHaveURL(/\/profile$/);await expect(header).toHaveCount(0);const account=page.getByRole('region',{name:'Your account',exact:true});await expect(account.getByRole('heading',{name,exact:true})).toBeVisible();const avatar=account.locator('img');await expect.poll(()=>avatar.evaluate((image:HTMLImageElement)=>image.complete&&image.naturalWidth>0)).toBe(true);
  failAvatar=true;await page.reload();await expect(account.locator('img')).toHaveCount(0);await expect(account).toContainText('AW');await page.screenshot({path:root+'/profile-'+info.project.name+'-fallback.png'});
  await navigation.getByRole('link',{name:'Home',exact:true}).click();await expect(header).toBeVisible();await page.getByRole('navigation',{name:'Your navigation'}).getByRole('button',{name:/^Browse auctions/}).click();await page.getByRole('dialog',{name:'Auctions',exact:true}).getByRole('link',{name:'Browse all auctions',exact:true}).click();await expect(page.getByRole('dialog',{name:'Auctions',exact:true})).toHaveCount(0);await expect(header).toBeVisible();expect(new URL(page.url()).pathname).toBe('/');
  const language=header.getByRole('button',{name:'Language: English',exact:true});await language.focus();await page.keyboard.press('ArrowDown');await expect(page.getByRole('menuitemradio',{name:'English',exact:true})).toBeFocused();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(page.locator('html')).toHaveAttribute('lang','am');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await header.screenshot({path:root+'/header-'+info.project.name+'-am.png'});await header.getByRole('button',{name:'ቋንቋ: አማርኛ',exact:true}).click();await page.getByRole('menuitemradio',{name:'English',exact:true}).click();
  await page.route('**/api/wallet',route=>route.fulfill({status:503,json:{error:'Unavailable'}}));await page.evaluate(()=>window.dispatchEvent(new Event('lowin-wallet-updated')));await expect(header.locator('[data-header-balance]')).toHaveText('1234.50ETB');await page.unroute('**/api/wallet');await page.evaluate(()=>window.dispatchEvent(new Event('lowin-wallet-updated')));await expect(header.locator('[data-header-balance]')).toHaveText('1234.50ETB');expect(await reconcile(db)).toEqual([]);expect(errors).toEqual([]);
 }finally{await db.$disconnect()}
});
