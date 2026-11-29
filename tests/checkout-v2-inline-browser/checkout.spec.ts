import {expect,test,type Locator,type Page} from '@playwright/test';
import {continueToBidPayment,inlineFixture,openBid,selectBids,wakePayment,walletFixture} from './fixtures';

const resultClose=(dialog:Locator,am=false)=>dialog.locator('[data-payment-result-actions]').getByRole('button',{name:am?'ዝጋ':'Close',exact:true});
async function payWithTelebirr(dialog:Locator){
 await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();
 await dialog.locator('[data-payment-phone] input').fill('0911652904');
 await dialog.locator('[data-payment-action]').click();
}
async function submitTopUp(dialog:Locator){
 await dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]').fill('35');
 await dialog.locator('[data-payment-action]').click();
 await payWithTelebirr(dialog);
}
async function expectSharedAuthorization(dialog:Locator,heading='Waiting for authorization…'){
 await expect(dialog.locator('[data-payment-view="authorization"]')).toBeVisible();
 await expect(dialog.getByRole('heading',{name:heading,exact:true})).toBeVisible();
 await expect(dialog.locator('[data-payment-result-actions]')).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:/^(Check payment|Retry original request|Try again)$/})).toHaveCount(0);
 await expect(dialog.locator('[data-payment-support-reference]')).toHaveCount(0);
}

async function expectBrandFieldFocus(page:Page,input:Locator){
 const inspect=()=>input.evaluate(node=>{const field=getComputedStyle(node),parent=getComputedStyle(node.parentElement!);return {inputOutline:field.outlineWidth,inputShadow:field.boxShadow,parentOutlineStyle:parent.outlineStyle,parentShadow:parent.boxShadow,parentBorder:parent.borderTopColor}});
 const brand=await input.evaluate(node=>{
  const entry=!!node.closest('[data-bid-entry]'),probe=document.createElement('span');node.parentElement!.append(probe);
  probe.style.color=entry?'var(--action-primary)':'var(--brand-primary)';
  const primary=getComputedStyle(probe).color;
  probe.style.color=entry?'color-mix(in srgb, var(--action-primary) 14%, transparent)':'var(--brand-soft)';
  const soft=getComputedStyle(probe).color;probe.remove();return {primary,soft};
 });
 const expected={inputOutline:'0px',inputShadow:'none',parentOutlineStyle:'none',parentBorder:brand.primary};
 await input.click();await expect(input).toBeFocused();const current=await inspect();expect(current).toMatchObject(expected);expect(current.parentShadow).not.toBe('none');expect(current.parentShadow).toContain(brand.soft);
 await input.press('Tab');await page.keyboard.press('Shift+Tab');await expect(input).toBeFocused();expect(await input.evaluate(node=>node.matches(':focus-visible'))).toBe(true);const keyboard=await inspect();expect(keyboard).toMatchObject(expected);expect(keyboard.parentShadow).not.toBe('none');expect(keyboard.parentShadow).toContain(brand.soft);
}
async function expectNoCheckoutSocialLinks(surface:Locator){
 await expect(surface.getByRole('navigation')).toHaveCount(0);
 await expect(surface.locator('a[href*="t.me/"],a[href*="telegram.me/"],a[href*="tiktok.com/"]')).toHaveCount(0);
 await expect(surface.getByText('FOLLOW US',{exact:true})).toHaveCount(0);
}
async function expectSheetError(dialog:Locator,message:string|RegExp,{dismiss=true}:{dismiss?:boolean}={}){
 const notice=dialog.locator('[data-sheet-notices] [data-sonner-toast][data-type="error"]').filter({hasText:message});
 await expect(notice).toBeVisible();expect(await notice.evaluate(node=>!!node.closest('dialog[open]'))).toBe(true);
 if(dismiss){await notice.locator('[data-close-button]').focus();await notice.locator('[data-close-button]').press('Escape');await expect(notice).toHaveCount(0);await expect(dialog).toBeVisible();await expect(dialog.locator('[data-payment-action]')).toBeFocused()}
}

for(const am of [false,true])test(`current Direct accepts 100 consecutive numbers while enforcing decimal precision and the inclusive range cap ${am?'AM':'EN'}`,async({page},info)=>{
 const f=await inlineFixture(page,am),text=(en:string,translated:string)=>am?translated:en;
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await openBid(page,f.title),input=dialog.locator('[data-bid-step="entry"] input[inputmode="decimal"]').first();
  await input.fill('45.001');await expect(input).toHaveValue('');await expectSheetError(dialog,am?'ሁለት':'two decimals',{dismiss:false});await dialog.locator('[data-sheet-notices] [data-sonner-toast][data-type="error"] [data-close-button]').click();
  for(const number of ['45','45.01','45.02','45.03']){await input.fill(number);await dialog.locator('[data-bid-add]').click()}
  await expect(dialog.getByRole('button',{name:am?/ያስወግዱ$/:/^Remove /})).toHaveCount(4);
  await dialog.getByRole('button',{name:text('Clear all','ሁሉንም አጽዳ'),exact:true}).click();
  await dialog.getByRole('tab',{name:text('Range','ክልል'),exact:true}).click();const from=dialog.locator('[data-bid-range-from]'),to=dialog.locator('[data-bid-range-to]'),step=dialog.locator('[data-bid-range-step]');
  await from.fill('45');await to.fill('55');await step.fill('0.1');
  await expect(dialog.locator('[data-bid-range-error]')).toHaveText(text('Choose up to 100 different numbers.','እስከ 100 የተለያዩ ቁጥሮች ይምረጡ።'));await dialog.screenshot({path:info.outputPath(`range-101-limit-${am?'am':'en'}.png`)});await dialog.locator('[data-bid-add]').click();await expectSheetError(dialog,am?'እስከ 100':'Choose up to 100',{dismiss:false});await dialog.locator('[data-sheet-notices] [data-sonner-toast][data-type="error"] [data-close-button]').click();expect(f.quoteRequests).toHaveLength(0);expect(f.commands).toHaveLength(0);
  await to.fill('54.9');await expect(dialog.locator('[data-bid-range-preview]')).toContainText('100');await expect(dialog.locator('[data-bid-range-error]')).toHaveCount(0);
  await to.fill('45.99');await step.fill('0.01');await expect(dialog.locator('[data-bid-range-preview]')).toContainText('100');await dialog.locator('[data-bid-add]').click();
  await expect(dialog.getByRole('button',{name:am?/ያስወግዱ$/:/^Remove /})).toHaveCount(100);await expect(dialog.getByRole('button',{name:text('Remove 45.00','45.00 ያስወግዱ'),exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:text('Remove 45.99','45.99 ያስወግዱ'),exact:true})).toBeVisible();await expect(dialog.locator('[data-bid-total]')).toContainText('1,000.00');await dialog.screenshot({path:info.outputPath(`consecutive-100-entry-${am?'am':'en'}.png`)});
  await continueToBidPayment(dialog);await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();
  expect(f.commands).toHaveLength(1);expect(f.commands[0]).toMatchObject({flow:'DIRECT',purpose:'BID'});expect(f.quoteRequests).toHaveLength(1);const requested=f.quoteRequests[0] as {numbers:string[]};expect(requested.numbers).toHaveLength(100);expect(requested.numbers[0]).toBe('45.00');expect(requested.numbers.at(-1)).toBe('45.99');
  await dialog.screenshot({path:info.outputPath(`consecutive-100-direct-${am?'am':'en'}.png`)});f.acceptBids();await wakePayment(page);await expect(resultClose(dialog,am)).toBeVisible();await expect(dialog).toContainText(am?'100 ጨረታዎች':'100 bids accepted');expect(f.commands).toHaveLength(1);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

for(const am of [false,true])test(`v2 method selection preserves bid rules and exact fee totals ${am?'AM':'EN'}`,async({page},info)=>{
 const f=await inlineFixture(page,am);
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await openBid(page,f.title),input=dialog.locator('[data-bid-step="entry"] input[inputmode="decimal"]').first();
  await expectNoCheckoutSocialLinks(dialog.locator('[data-bid-step="entry"]'));await expectBrandFieldFocus(page,input);
  await input.fill('1.001');await expect(input).toHaveValue('');await input.fill('324');await dialog.locator('[data-bid-add]').click();await input.fill('324.0');await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,am?'ቀድሞ ቀርቧል':'already selected or submitted');expect(f.quoteRequests).toHaveLength(0);expect(f.commands).toHaveLength(0);await input.fill('326.25');await expect(dialog.locator('[data-bid-total]')).toContainText('20.00');
  await expect(dialog.getByRole('radio')).toHaveCount(0);await continueToBidPayment(dialog);await expect(dialog.getByRole('radio')).toHaveCount(4);await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,am?'የክፍያ መንገድ ይምረጡ':'Choose a payment method');expect(f.commands).toHaveLength(0);
  await dialog.getByRole('radio',{name:/^m-pesa$/i}).check();const phone=dialog.locator('[data-chapa-methods]').getByRole('textbox',{name:am?'የክፍያ ስልክ ቁጥር':'Payment phone number',exact:true});await expect(phone).toBeVisible();await expect(phone).toHaveValue('');await expect(phone).toHaveAttribute('placeholder','07XX XXX XXX');await expect(dialog.locator('[data-payment-phone]')).not.toContainText('+251');await dialog.locator('[data-chapa-methods]').screenshot({path:info.outputPath('payment-phone-example.png')});await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,am?'ሙሉ የኢትዮጵያ ሞባይል':'Enter a complete Ethiopian mobile number');expect(f.commands).toHaveLength(0);expect(await phone.evaluate(node=>{const first=node.closest('[data-chapa-methods]')?.querySelector('[data-provider]');return !!first&&!!(node.compareDocumentPosition(first)&Node.DOCUMENT_POSITION_FOLLOWING)})).toBe(true);await phone.fill('0911652904');await expect(phone).toHaveAttribute('aria-invalid','true');await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,am?'ለM-Pesa':'For M-Pesa');expect(f.commands).toHaveLength(0);expect(f.quoteRequests).toHaveLength(1);await expectBrandFieldFocus(page,phone);await phone.fill('+251 713 339 196');await expect(dialog.locator('[data-payment-action]')).toBeEnabled();await expectBrandFieldFocus(page,phone);
  expect(f.commands).toHaveLength(0);expect(f.sdkLoads).toHaveLength(0);await expect.poll(()=>dialog.locator('[data-chapa-methods] img').evaluateAll(images=>images.every(image=>(image as HTMLImageElement).complete&&(image as HTMLImageElement).naturalWidth>0))).toBe(true);expect(await dialog.locator('[data-sheet-body]').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);await dialog.screenshot({path:info.outputPath(`v2-inline-payment-${am?'am':'en'}.png`)});
  await dialog.getByRole('radio',{name:'LowWin Wallet',exact:true}).check();await expect(phone).toHaveCount(0);await expect(dialog.locator('[data-payment-action]')).toBeEnabled();expect(f.commands).toHaveLength(0);await expect(page.getByRole('dialog')).toHaveCount(1);
 }finally{await f.cleanup()}
});

test('v2 USSD uses one server attempt and succeeds only after accepted bids',async({page},info)=>{
 test.skip(info.project.name!=='360','One full same-attempt lifecycle.');const f=await inlineFixture(page);
 const ownedSnapshotReads:string[]=[];page.on('request',request=>{if(request.method()==='GET'&&/^\/api\/payments\/chapa\/checkouts\/[0-9a-f-]+$/.test(new URL(request.url()).pathname))ownedSnapshotReads.push(request.url())});
 try{
  // Install before application request timers exist. Fast-forward only settled
  // requests, so browser time cannot outrun the Node-side simulated provider.
  await page.clock.install();await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title,['4.25','5.50']);await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await expect(dialog.locator('[data-payment-action]')).toBeEnabled();
  const firstCheck=page.waitForResponse(response=>response.request().method()==='POST'&&/\/api\/payments\/chapa\/checkouts\/[0-9a-f-]+$/.test(new URL(response.url()).pathname)&&response.status()===200);
  await dialog.locator('[data-payment-action]').evaluate(node=>{(node as HTMLButtonElement).click();(node as HTMLButtonElement).click()});await expect.poll(()=>f.commands.length).toBe(1);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();await expect(dialog).toContainText('Approve the request on your phone when it appears. Your result will update here.');expect(f.commands[0]).toMatchObject({flow:'DIRECT',purpose:'BID',phone:'251911652904',paymentMethod:'telebirr'});expect(f.order().amountCents).toBe('2000');await firstCheck;
  await expect(page.locator('iframe[title="Lowwin payment connection"]')).toHaveCount(0);expect(f.sdkLoads).toHaveLength(0);const original=f.order().id,path=`/api/payments/chapa/checkouts/${original}`;
  const reply=(method:string,status=200)=>page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.request().method()===method&&response.status()===status);
  const pendingCheck=reply('POST');await page.clock.fastForward(95000);await pendingCheck;await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();expect(f.commands).toHaveLength(1);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'))});const count=f.checks.length;await page.clock.fastForward(60000);expect(f.checks).toHaveLength(count);
  // A known current Direct attempt goes straight to its owned verification.
  // A failed check backs off without a redundant GET or another charge.
  f.setUnavailable(true);const unavailable=reply('POST',503);await wakePayment(page);await unavailable;expect(f.checks).toHaveLength(count+1);await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toHaveCount(0);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();
  const wakeAndCheck=async()=>{await page.clock.fastForward(1000);const checked=reply('POST');await wakePayment(page);await checked};
  f.setUnavailable(false);f.setOrder({status:'PENDING',providerStatus:'PENDING',verificationState:'VERIFIED',authorizationReasonCode:'INSUFFICIENT_FUNDS'});await wakeAndCheck();await expect(dialog.locator('[data-payment-authorization-error="INSUFFICIENT_FUNDS"]')).toBeVisible();await expectSharedAuthorization(dialog);await expect(dialog.locator('[data-payment-inline-error]')).toHaveCount(0);await expect(dialog.locator('[data-payment-activity]')).toBeVisible();expect(f.commands).toHaveLength(1);
  f.setOrder({status:'PENDING',providerStatus:'SUCCESS',verificationState:'VERIFIED',authorizationReasonCode:null});await wakeAndCheck();await expect(dialog.locator('[data-payment-progress="confirming"]')).toBeVisible();await expectSharedAuthorization(dialog);await expect(resultClose(dialog)).toHaveCount(0);
  f.acceptBids();await page.clock.fastForward(1000);const accepted=reply('POST');await wakePayment(page);await accepted;await expect(resultClose(dialog)).toBeVisible();await expect(dialog).toContainText('2 bids accepted');expect(new Set(f.checks)).toEqual(new Set([original]));expect(f.maxActiveChecks()).toBeLessThanOrEqual(1);expect(f.commands).toHaveLength(1);expect(ownedSnapshotReads).toEqual([]);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('stalled Direct initialization observes the original after five seconds and confirms before the reply arrives',async({page})=>{
 const f=await inlineFixture(page),release=f.holdNextInitializationReply();let replied=false;
 page.on('response',response=>{if(new URL(response.url()).pathname==='/api/payments/chapa/direct/current'&&response.request().method()==='POST')replied=true});
 try{
  await page.clock.install();await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title,['4.25','5.50']);await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');
  await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(1);await expectSharedAuthorization(dialog,'Sending payment request…');
  await page.clock.fastForward(5000);await expect.poll(()=>f.resolutions.length).toBe(1);await expect.poll(()=>f.checks.length).toBeGreaterThan(0);
  expect(replied).toBe(false);expect(new Set(f.resolutions)).toEqual(new Set([f.commands[0].key]));
  f.setOrder({status:'PENDING',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await wakePayment(page);await expectSharedAuthorization(dialog);await expect(resultClose(dialog)).toHaveCount(0);
  f.acceptBids();await page.clock.fastForward(1000);await wakePayment(page);await expect(resultClose(dialog)).toBeVisible();await expect(dialog).toContainText('2 bids accepted');expect(replied).toBe(false);
  // The eventual initialization reply contains its older AUTH_NEEDED snapshot.
  release();await expect.poll(()=>replied).toBe(true);await expect(resultClose(dialog)).toBeVisible();await expect(dialog).toContainText('2 bids accepted');
  expect(f.commands).toHaveLength(1);expect(new Set(f.checks)).toEqual(new Set([f.order().id]));expect(f.maxActiveChecks()).toBeLessThanOrEqual(1);expect(f.unexpected).toHaveLength(0);expect(await f.db.chapaCheckout.count({where:{userId:f.user.id}})).toBe(0);
 }finally{release();await f.cleanup()}
});

test('wallet-app return discovers a stalled Direct top-up immediately and keeps newer OTP authorization locked',async({page})=>{
 const f=await inlineFixture(page);f.setAuthType('OTP');const release=f.holdNextInitializationReply();let releaseAuthorization!:()=>void,authorizing=false,replied=false;
 const authorizationGate=new Promise<void>(resolve=>{releaseAuthorization=resolve});
 page.on('response',response=>{if(new URL(response.url()).pathname==='/api/payments/chapa/direct/current'&&response.request().method()==='POST')replied=true});
 await page.route(/\/api\/payments\/chapa\/checkouts\/[^/]+\/authorize$/,async route=>{authorizing=true;await authorizationGate;return route.fallback()});
 try{
  await page.clock.install();await page.goto('/payments');await page.getByRole('button',{name:'Top up',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]').fill('35');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();await dialog.getByRole('radio',{name:'CBE Birr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(1);
  await expectSharedAuthorization(dialog,'Sending payment request…');expect(f.resolutions).toHaveLength(0);await wakePayment(page);const code=dialog.getByLabel('One-time code',{exact:true});await expect(code).toBeEnabled();expect(f.resolutions).toHaveLength(1);expect(replied).toBe(false);
  await code.fill('654321');await dialog.getByRole('button',{name:'Confirm code',exact:true}).click();await expect.poll(()=>authorizing).toBe(true);await expect(code).toBeDisabled();
  release();await expect.poll(()=>replied).toBe(true);await expect(code).toBeDisabled();expect(f.commands).toHaveLength(1);
  releaseAuthorization();await expect(code).toBeEnabled();expect(f.authorizations).toEqual([{otp:'654321'}]);
  f.setOrder({status:'PENDING',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await page.clock.fastForward(1000);await wakePayment(page);await expect(resultClose(dialog)).toHaveCount(0);
  f.setBalance('60.00');f.setOrder({status:'CREDITED',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await page.clock.fastForward(1000);await wakePayment(page);await expect(resultClose(dialog)).toBeVisible();
  expect(f.commands).toHaveLength(1);expect(new Set(f.resolutions)).toEqual(new Set([f.commands[0].key]));expect(f.maxActiveChecks()).toBeLessThanOrEqual(1);expect(f.unexpected).toHaveLength(0);expect(await f.db.chapaCheckout.count({where:{userId:f.user.id}})).toBe(0);
 }finally{release();releaseAuthorization();await f.cleanup()}
});

test('lost v2 initialization reply restores the original key without another initialization',async({page},info)=>{
 test.skip(info.project.name!=='360','One interrupted initialization check.');const f=await inlineFixture(page);f.interruptNextInitialization();f.delayOriginalDiscovery(1);
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));let dialog=await selectBids(page,f.title);await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');const started=Date.now();await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(1);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();const recoveryMs=Date.now()-started;expect(recoveryMs).toBeLessThan(5000);expect(f.resolutions.length).toBeGreaterThanOrEqual(2);await test.info().attach('synthetic-inline-lost-reply-recovery',{body:JSON.stringify({recoveryMs,initializations:f.commands.length,originalKeyReads:f.resolutions.length,physicalUssdMeasured:false}),contentType:'application/json'});await dialog.getByRole('button',{name:'Close',exact:true}).first().click();await expect(page.getByRole('dialog')).toHaveCount(0);dialog=await openBid(page,f.title);await expect(dialog.locator('[data-bid-step=entry]')).toBeVisible();await expect(dialog.locator('[data-bid-step=entry] input[inputmode="decimal"]').first()).toHaveValue('');await expect(dialog.getByRole('radio',{checked:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Remove 4.25',exact:true})).toHaveCount(0);await expect(dialog.locator('[data-bid-pending-payment]')).toHaveCount(0);await expect(dialog.locator('[data-payment-progress]')).toHaveCount(0);await dialog.locator('[data-bid-step=entry] input[inputmode="decimal"]').first().fill('4.25');await continueToBidPayment(dialog);await payWithTelebirr(dialog);await expect.poll(()=>f.checks.length).toBeGreaterThan(0);expect(new Set(f.resolutions)).toEqual(new Set([f.commands[0].key]));expect(f.commands).toHaveLength(1);expect(f.sdkLoads).toHaveLength(0);await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toHaveCount(0);f.setOrder({status:'CANCELLED',providerStatus:'CANCELLED',verificationState:'VERIFIED',providerReasonCode:'PAYMENT_CANCELLED'});await wakePayment(page);await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toBeVisible();expect(f.commands).toHaveLength(1);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('lost Direct response keeps waiting through a data drop and completes the original payment',async({page},info)=>{
 test.skip(info.project.name!=='360','One lost-response and reconnect lifecycle.');
 const f=await inlineFixture(page);
 try{
  f.interruptNextInitialization();
  let dataAvailable=false;
  await page.route(/\/api\/payments\/chapa\/direct\/current\?key=/,route=>dataAvailable?route.fallback():route.abort('internetdisconnected'));
  await page.clock.install();
  await page.goto('/payments');
  await page.getByRole('button',{name:'Top up',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await submitTopUp(dialog);
  await expect.poll(()=>f.commands.length).toBe(1);
  await expectSharedAuthorization(dialog);
  const panel=dialog.locator('[data-payment-panel="persistent"]');
  await page.clock.fastForward(35000);
  await expectSharedAuthorization(dialog);
  await expect(panel.locator('[data-payment-activity]')).toBeVisible();
  expect(f.checks).toHaveLength(0);

  dataAvailable=true;
  f.setOrder({status:'CREDITED',providerStatus:'SUCCESS',verificationState:'VERIFIED'});
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect(dialog.getByRole('heading',{name:'Wallet credited'})).toBeVisible();
  expect(f.resolutions).toContain(f.commands[0].key);
  expect(f.commands).toHaveLength(1);
  expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('top-up automatically discovers a lost initialization reply and waits for verified credit',async({page},info)=>{
 test.skip(info.project.name!=='360','One deposit lost-reply lifecycle.');const f=await inlineFixture(page);f.interruptNextInitialization();f.delayOriginalDiscovery(1);
 try{
  await page.goto('/payments');await page.getByRole('button',{name:'Top up',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]').fill('35');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');const started=Date.now();await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();const recoveryMs=Date.now()-started;expect(recoveryMs).toBeLessThan(5000);expect(f.commands).toHaveLength(1);expect(f.resolutions.length).toBeGreaterThanOrEqual(2);expect(new Set(f.resolutions)).toEqual(new Set([f.commands[0].key]));await expect(resultClose(dialog)).toHaveCount(0);await test.info().attach('synthetic-topup-lost-reply-recovery',{body:JSON.stringify({recoveryMs,initializations:f.commands.length,originalKeyReads:f.resolutions.length,physicalUssdMeasured:false}),contentType:'application/json'});f.setBalance('60.00');f.setOrder({status:'CREDITED',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await wakePayment(page);await expect(resultClose(dialog)).toBeVisible();expect(f.commands).toHaveLength(1);expect(f.maxActiveChecks()).toBeLessThanOrEqual(1);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('confirmed cancellation changes payment with the draft preserved before another explicit Pay',async({page},info)=>{
 test.skip(info.project.name!=='360','One terminal correction lifecycle.');const f=await inlineFixture(page);
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title);await dialog.getByRole('radio',{name:/^m-pesa$/i}).check();await dialog.getByRole('textbox',{name:'Payment phone number',exact:true}).fill('0713339196');await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(1);f.setOrder({status:'CANCELLED',providerStatus:'CANCELLED',verificationState:'VERIFIED',providerReasonCode:'PAYMENT_CANCELLED'});await wakePayment(page);await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Try again',exact:true}).click();await expect(dialog.locator('[data-payment-method-form]')).toBeVisible();await expect(dialog.getByRole('radio',{name:/^m-pesa$/i})).toBeChecked();await expect(dialog.getByRole('textbox',{name:'Payment phone number',exact:true})).toHaveValue('0713339196');await expect(dialog).toContainText('4.25');expect(f.commands).toHaveLength(1);await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(2);expect(f.commands[1].key).not.toBe(f.commands[0].key);expect(f.commands[1]).toMatchObject({phone:'251713339196',paymentMethod:'mpesa'});expect(f.sdkLoads).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('provider-requested OTP stays in the same modal and does not request a wallet PIN',async({page},info)=>{
 test.skip(info.project.name!=='360','One OTP authorization lifecycle.');const f=await inlineFixture(page);f.setAuthType('OTP');
 let releaseStatus!:()=>void,held=false;
 const gate=new Promise<void>(resolve=>{releaseStatus=resolve}),statusTitle='Delayed owned status '+f.title;
 await page.route(/\/api\/payments\/chapa\/checkouts\/[^/]+$/,async route=>{
  const before=f.order();
  if(route.request().method()==='POST'&&!held){
   held=true;await gate;
   // This harmless title lets the test observe the stale snapshot being
   // rendered, rather than racing the fetch/React commit with an assertion.
   return route.fulfill({json:{...before,auctionTitle:statusTitle}}).catch(()=>{});
  }
  return route.fulfill({json:f.order()});
 });
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title);await dialog.getByRole('radio',{name:'CBE Birr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await dialog.locator('[data-payment-action]').click();const code=dialog.getByLabel('One-time code',{exact:true});await expect(code).toBeVisible();await expect(dialog).toContainText('Never enter your wallet PIN here.');await expect.poll(()=>held).toBe(true);
  await code.fill('123456');f.rejectNextOtp();await dialog.getByRole('button',{name:'Confirm code',exact:true}).click();await expect(dialog.locator('[data-payment-reason]')).toContainText('That code was not accepted');
  releaseStatus();await expect(dialog).toContainText(statusTitle);await expect(dialog.locator('[data-payment-reason]')).toContainText('That code was not accepted');await expect(code).toHaveAttribute('aria-invalid','true');await expect(code).toBeVisible();await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toHaveCount(0);expect(f.commands).toHaveLength(1);
  await code.fill('654321');await dialog.getByRole('button',{name:'Confirm code',exact:true}).click();await expect.poll(()=>f.authorizations.length).toBe(2);await expect(dialog.locator('[data-payment-reason]')).toHaveCount(0);
  f.acceptBids();await wakePayment(page);await expect(resultClose(dialog)).toBeVisible();expect(f.commands).toHaveLength(1);expect(f.sdkLoads).toHaveLength(0);expect(f.unexpected).toHaveLength(0);
 }finally{releaseStatus();await f.cleanup()}
});

for(const am of [false,true])test(`top-up uses the same v2 form and waits for committed wallet credit ${am?'AM':'EN'}`,async({page},info)=>{
 const f=await inlineFixture(page,am);
 try{
  await page.goto('/payments');await page.getByRole('button',{name:am?'ገንዘብ ያስገቡ':'Top up',exact:true}).click();const dialog=page.getByRole('dialog'),amount=dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]');await expectNoCheckoutSocialLinks(dialog.locator('[data-wallet-top-up]'));await expectBrandFieldFocus(page,amount);await amount.fill('35');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();await expect(dialog.locator('[data-payment-method-form]')).toBeVisible();await expect(dialog.getByRole('radio',{name:am?'Lowwin ዋሌት':'LowWin Wallet',exact:true})).toHaveCount(0);await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();const phone=dialog.getByRole('textbox',{name:am?'የክፍያ ስልክ ቁጥር':'Payment phone number',exact:true});await expect(phone).toHaveValue('');await expect(phone).toHaveAttribute('placeholder','09XX XXX XXX');await expect(dialog.locator('[data-payment-phone]')).not.toContainText('+251');await dialog.locator('[data-chapa-methods]').screenshot({path:info.outputPath('payment-phone-example.png')});await phone.fill('123');await expect(phone).toHaveAttribute('aria-invalid','true');await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,am?'ሙሉ የኢትዮጵያ ሞባይል':'Enter a complete Ethiopian mobile number');expect(f.commands).toHaveLength(0);await expectBrandFieldFocus(page,phone);await phone.fill('0911652904');await expectBrandFieldFocus(page,phone);await dialog.screenshot({path:info.outputPath(`v2-topup-payment-${am?'am':'en'}.png`)});await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(1);expect(f.commands[0]).toMatchObject({purpose:'TOP_UP',amount:'35.00',flow:'DIRECT'});await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();f.setOrder({status:'PENDING',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await wakePayment(page);await expect(resultClose(dialog,am)).toHaveCount(0);await expect(page.locator('[data-transactions-balance]')).toHaveText('25.00 ETB');f.setBalance('60.00');f.setOrder({status:'CREDITED',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await wakePayment(page);await expect(resultClose(dialog,am)).toBeVisible();await resultClose(dialog,am).click();await expect(page.locator('[data-transactions-balance]')).toHaveText('60.00 ETB');expect(f.commands).toHaveLength(1);expect(f.sdkLoads).toHaveLength(0);expect(f.unexpected).toHaveLength(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }finally{await f.cleanup()}
});

test('new bid checkout limits selection to its four requested methods even when extra methods are configured',async({page},info)=>{
 test.skip(info.project.name!=='360','One method whitelist check.');const f=await inlineFixture(page);
 try{await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title);await expect(dialog.getByRole('radio')).toHaveCount(4);await expect(dialog.getByRole('radio',{name:'CBE Bank',exact:true})).toHaveCount(0);await expect(dialog.getByRole('radio',{name:'eBirr',exact:true})).toHaveCount(0);expect(f.commands).toHaveLength(0);expect(f.sdkLoads).toHaveLength(0);expect(f.unexpected).toHaveLength(0)}finally{await f.cleanup()}
});

test('wallet bidding stays atomic in the UI while v2 external methods are unavailable',async({page},info)=>{
 test.skip(info.project.name!=='360','One internal-wallet independence lifecycle.');const f=await inlineFixture(page),wallet=await walletFixture(page,f);
 try{
  await page.route('**/api/payments/chapa/direct/current/config',route=>route.fulfill({status:503,json:{code:'UNAVAILABLE',error:'Synthetic external outage'}}));
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title,['4.25','5.50']);await dialog.getByRole('radio',{name:'LowWin Wallet',exact:true}).check();await expect(dialog.getByRole('textbox',{name:'Payment phone number',exact:true})).toHaveCount(0);await expect(dialog.locator('[data-payment-action]')).toBeEnabled();await expect(dialog.locator('[data-bid-total]')).toContainText('20.00');await dialog.locator('[data-payment-action]').evaluate(node=>{(node as HTMLButtonElement).click();(node as HTMLButtonElement).click()});await expect(dialog.getByRole('button',{name:'Done',exact:true})).toBeVisible();await expect(dialog.locator('[data-wallet-bid-progress=success]')).toBeVisible();await expect(dialog).toContainText('Paid from wallet');await expect(page.locator('[data-header-balance]')).toContainText('5.00');expect(wallet.commands).toHaveLength(1);expect(wallet.debits()).toBe(1);expect(wallet.knownPosts).toHaveLength(0);expect(f.quoteRequests).toHaveLength(1);expect(f.commands).toHaveLength(0);expect(f.sdkLoads).toHaveLength(0);expect(f.checks).toHaveLength(0);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('owned-number and insufficient-wallet errors use dismissible sheet notices without starting payment',async({page},info)=>{
 test.skip(info.project.name!=='360','One owned-number and internal-balance validation lifecycle.');const f=await inlineFixture(page),wallet=await walletFixture(page,f,{initialBalance:'5.00'});
 try{
  await page.route(`**/api/auctions/${f.auction.slug}/bids`,async route=>{const response=await route.fetch(),state=await response.json();await route.fulfill({response,json:{...state,remainingSubmissions:99,ownBids:[{id:'synthetic-accepted-bid',amount:'4.25',acceptedAt:new Date().toISOString()}]}})});
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await openBid(page,f.title),input=dialog.locator('[data-bid-step=entry] input[inputmode="decimal"]').first();
  await input.fill('4.25');await expect(input).toHaveAttribute('aria-invalid','true');await expect(dialog.getByRole('radio')).toHaveCount(0);await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,'already selected or submitted');expect(wallet.commands).toHaveLength(0);expect(f.quoteRequests).toHaveLength(0);
  await input.fill('6.25');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-bid-step=payment]')).toBeVisible();await dialog.getByRole('radio',{name:'LowWin Wallet',exact:true}).check();await dialog.locator('[data-payment-action]').click();await expectSheetError(dialog,/Your LowWin Wallet has 5\.00 ETB/);expect(wallet.commands).toHaveLength(0);expect(wallet.debits()).toBe(0);expect(f.commands).toHaveLength(0);expect(f.quoteRequests).toHaveLength(1);await expect(dialog).toContainText('6.25');await expect(dialog.locator('[data-payment-progress]')).toHaveCount(0);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('server-side insufficient wallet balance shows a native notice and preserves the bid draft',async({page},info)=>{
 test.skip(info.project.name!=='360','One stale client-balance rejection lifecycle.');const f=await inlineFixture(page),wallet=await walletFixture(page,f),rejectedCommands:unknown[]=[];
 try{
  await page.route('**/api/payments/chapa/batches/wallet',route=>{
   if(route.request().method()!=='POST')return route.fallback();
   rejectedCommands.push(route.request().postDataJSON());return route.fulfill({status:409,json:{code:'INSUFFICIENT_POINTS',error:'Your Lowwin Wallet balance is too low.',wallet:{available:'5.00',required:'10.00',shortfall:'5.00',currency:'ETB'}}});
  });
  await page.goto('/telegram?next='+encodeURIComponent(f.home));const dialog=await selectBids(page,f.title),input=dialog.locator('[data-bid-step=entry] input[inputmode="decimal"]').first();await expect(dialog).toContainText('25.00 ETB');await dialog.getByRole('radio',{name:'LowWin Wallet',exact:true}).check();await dialog.locator('[data-payment-action]').click();
  const notice=dialog.locator('[data-sheet-notices] [data-sonner-toast][data-type="error"]');await expect(notice).toBeVisible();await expect(notice).toContainText('5.00');await expect(notice).toContainText('10.00');expect(await notice.evaluate(node=>!!node.closest('dialog[open]'))).toBe(true);
  expect(rejectedCommands).toHaveLength(1);expect(rejectedCommands[0]).toMatchObject({numbers:['4.25'],approvedTotal:'10.00'});expect(wallet.debits()).toBe(0);expect(wallet.commands).toHaveLength(0);expect(wallet.knownPosts).toHaveLength(0);expect(wallet.reads).toHaveLength(0);expect(f.commands).toHaveLength(0);expect(f.quoteRequests).toHaveLength(1);expect(f.sdkLoads).toHaveLength(0);
  await expect(dialog.locator('[data-bid-step=payment]')).toBeVisible();await expect(dialog).toContainText('4.25');await expect(dialog.getByRole('radio',{name:'LowWin Wallet',exact:true})).toBeChecked();await expect(dialog.locator('[data-payment-progress]')).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Done',exact:true})).toHaveCount(0);expect(await f.db.bid.count({where:{userId:f.user.id,auctionId:f.auction.id}})).toBe(0);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('top-up Try again reviews the preserved draft and Close reopens a blank entry without losing an unresolved original',async({page},info)=>{
 test.skip(info.project.name!=='360','One top-up retry and dismissal lifecycle.');const f=await inlineFixture(page);
 try{
  await page.goto('/payments');const open=async()=>{await page.getByRole('button',{name:'Top up',exact:true}).click();return page.getByRole('dialog')};let dialog=await open();
  await dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]').fill('35');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await dialog.locator('[data-payment-action]').click();await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();expect(f.commands).toHaveLength(1);
  f.setOrder({status:'CANCELLED',providerStatus:'CANCELLED',verificationState:'VERIFIED',providerReasonCode:'PAYMENT_CANCELLED'});await wakePayment(page);await dialog.getByRole('button',{name:'Try again',exact:true}).click();
  await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();await expect(dialog).toContainText('35.00');await expect(dialog.getByRole('radio',{name:'telebirr',exact:true})).toBeChecked();await expect(dialog.getByRole('textbox',{name:'Payment phone number',exact:true})).toHaveValue('0911652904');expect(f.commands).toHaveLength(1);await dialog.locator('[data-payment-action]').click();await expect.poll(()=>f.commands.length).toBe(2);expect(f.commands[1].key).not.toBe(f.commands[0].key);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();
  await dialog.locator('[data-sheet-close]').click();await expect(page.getByRole('dialog')).toHaveCount(0);dialog=await open();await expect(dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]')).toHaveValue('');await expect(dialog.getByRole('radio',{checked:true})).toHaveCount(0);await expect(dialog.locator('[data-payment-progress]')).toHaveCount(0);await expect(dialog.locator('[data-top-up-pending-payment]')).toHaveCount(0);expect(f.commands).toHaveLength(2);
  await submitTopUp(dialog);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();expect(f.commands).toHaveLength(2);expect(new Set(f.checks).has(f.order().id)).toBe(true);
  f.setOrder({status:'CANCELLED',providerStatus:'CANCELLED',verificationState:'VERIFIED',providerReasonCode:'PAYMENT_CANCELLED'});await wakePayment(page);await expect(dialog.getByRole('button',{name:'Try again',exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Close',exact:true}).last().click();await expect(page.getByRole('dialog')).toHaveCount(0);dialog=await open();await expect(dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]')).toHaveValue('');await expect(dialog.getByRole('radio',{checked:true})).toHaveCount(0);await expect(dialog.locator('[data-top-up-pending-payment]')).toHaveCount(0);await expect(dialog.locator('[data-payment-progress]')).toHaveCount(0);expect(f.commands).toHaveLength(2);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('Close from an embedded top-up dismisses the complete bid sheet and drops only its editable draft',async({page},info)=>{
 test.skip(info.project.name!=='360','One embedded top-up Close lifecycle.');const f=await inlineFixture(page);
 try{
  await page.goto('/telegram?next='+encodeURIComponent(f.home));let dialog=await selectBids(page,f.title,['4.25','5.50']);await dialog.getByRole('radio',{name:'LowWin Wallet',exact:true}).check();await dialog.getByRole('button',{name:'Add funds',exact:true}).first().click();await expect(dialog.locator('[data-wallet-top-up]')).toBeVisible();await dialog.locator('[data-sheet-close]').click();await expect(page.getByRole('dialog')).toHaveCount(0);
  dialog=await openBid(page,f.title);await expect(dialog.locator('[data-bid-step=entry] input[inputmode="decimal"]').first()).toHaveValue('');await expect(dialog.getByRole('radio',{checked:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:/^Remove /})).toHaveCount(0);await expect(dialog.locator('[data-wallet-top-up]')).toHaveCount(0);expect(f.commands).toHaveLength(0);expect(f.quoteRequests).toHaveLength(1);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});

test('Direct v5 reload restores its owned protocol and never initializes another top-up',async({page},info)=>{
 test.skip(info.project.name!=='360','One persisted Direct protocol recovery lifecycle.');const f=await inlineFixture(page);f.interruptNextInitialization();f.delayOriginalDiscovery(1000);
 try{
  await page.goto('/payments');await page.getByRole('button',{name:'Top up',exact:true}).click();let dialog=page.getByRole('dialog');await dialog.locator('[data-wallet-top-up] input[inputmode="decimal"]').fill('35');await dialog.locator('[data-payment-action]').click();await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();await dialog.locator('[data-payment-phone] input').fill('0911652904');await dialog.locator('[data-payment-action]').click();
  await expect.poll(()=>f.commands.length).toBe(1);await expect.poll(()=>f.resolutions.length).toBeGreaterThan(0);expect(f.commands[0].flow).toBe('DIRECT');expect(f.order()).toMatchObject({apiVersion:'v2',flowVersion:5,chargeType:'DIRECT'});const original=f.order().id,key=f.commands[0].key,beforeReload=f.resolutions.length;
  // Reload while the browser has only its opaque key, before any order ID or
  // authorization response can hide an incorrect persisted protocol.
  f.delayOriginalDiscovery(0);await page.reload();await page.getByRole('button',{name:'Top up',exact:true}).click();dialog=page.getByRole('dialog');await expect(dialog.locator('[data-top-up-pending-payment]')).toHaveCount(0);await submitTopUp(dialog);await expect(dialog.locator('[data-payment-progress="authorization"]')).toBeVisible();await expect.poll(()=>f.resolutions.length).toBeGreaterThan(beforeReload);
  expect(f.commands).toHaveLength(1);expect(f.order().id).toBe(original);expect(new Set(f.resolutions)).toEqual(new Set([key]));expect(new Set(f.discoveryPaths)).toEqual(new Set(['/api/payments/chapa/direct/current']));
  f.setBalance('60.00');f.setOrder({status:'CREDITED',providerStatus:'SUCCESS',verificationState:'VERIFIED'});await wakePayment(page);await expect(resultClose(dialog)).toBeVisible();expect(f.commands).toHaveLength(1);expect(f.unexpected).toHaveLength(0);
 }finally{await f.cleanup()}
});
