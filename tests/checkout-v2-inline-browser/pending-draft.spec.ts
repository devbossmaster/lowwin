import {randomUUID} from 'node:crypto';
import {expect,test,type Locator} from '@playwright/test';
import {inlineFixture,selectBids} from './fixtures';

for(const purpose of ['BID','TOP_UP'] as const){
 test(`an open ${purpose} permits a distinct draft and restores an overlapping one after reload`,async({page})=>{
  const fixture=await inlineFixture(page);
  const open=async(value:string)=>{
   if(purpose==='BID')return selectBids(page,fixture.title,[value]);
   await page.getByRole('button',{name:'Top up',exact:true}).click();
   const dialog=page.getByRole('dialog');
   await dialog.locator('[data-wallet-top-up] input[inputmode=decimal]').fill(value);
   await dialog.locator('[data-payment-action]').click();
   await expect(dialog.locator('[data-top-up-step=payment]')).toBeVisible();
   return dialog;
  };
  const pay=async(dialog:Locator)=>{
   await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();
   await dialog.locator('[data-payment-phone] input').fill('0911652904');
   await dialog.locator('[data-payment-action]').click();
   await expect(dialog.locator('[data-payment-progress=authorization]')).toBeVisible();
  };
  try{
   await page.goto(purpose==='BID'?'/telegram?next='+encodeURIComponent(fixture.home):'/payments');
   let dialog=await open('10.00');
   await pay(dialog);
   const first=fixture.order().id;
   await dialog.locator('[data-sheet-close]').click();
   dialog=await open('20.00');
   await pay(dialog);
   expect(fixture.commands).toHaveLength(2);
   expect(fixture.order().id).not.toBe(first);
   await page.reload();
   const archivedRead=page.waitForResponse(response=>new URL(response.url()).pathname===`/api/payments/chapa/checkouts/${first}`&&
    response.request().method()==='GET'&&response.ok());
   dialog=await open('10.00');
   // Checkout reads the archived attempt while the customer chooses a method.
   // Waiting here, before Pay, fails if the read is still on the click path.
   await archivedRead;
   expect(fixture.commands).toHaveLength(2);
   await pay(dialog);
   await expect.poll(()=>fixture.checks.at(-1)).toEqual(first);
   expect(fixture.commands).toHaveLength(2);
   expect(fixture.unexpected).toHaveLength(0);
  }finally{await fixture.cleanup()}
 });
}

test('a lost top-up command after a reload reuses its key only after an explicit Pay',async({page})=>{
 const fixture=await inlineFixture(page),key=randomUUID();
 try{
  await page.addInitScript(({owner,key})=>sessionStorage.setItem('lowwin:chapa-recovery:v1:'+owner+':topup',JSON.stringify({version:1,key,protocol:'direct'})),{owner:fixture.user.id,key});
  await page.goto('/payments');
  await page.getByRole('button',{name:'Top up',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.locator('[data-wallet-top-up] input[inputmode=decimal]').fill('20');
  await dialog.locator('[data-payment-action]').click();
  await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();
  await dialog.locator('[data-payment-phone] input').fill('0911652904');
  await expect.poll(()=>fixture.resolutions).toContain(key);
  expect(fixture.commands).toHaveLength(0);
  await dialog.locator('[data-payment-action]').click();
  await expect(dialog.locator('[data-payment-progress=authorization]')).toBeVisible();
  expect(fixture.commands).toHaveLength(1);
  expect(fixture.commands[0]).toMatchObject({key,amount:'20.00'});
 }finally{await fixture.cleanup()}
});

test('a late original wins a same-key conflict without attaching the edited top-up or charging again',async({page})=>{
 const fixture=await inlineFixture(page),attempts:Array<{key:string;amount:string}>=[];
 const enter=async(amount:string)=>{
  await page.getByRole('button',{name:'Top up',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.locator('[data-wallet-top-up] input[inputmode=decimal]').fill(amount);
  await dialog.locator('[data-payment-action]').click();
  await dialog.getByRole('radio',{name:'telebirr',exact:true}).check();
  await dialog.locator('[data-payment-phone] input').fill('0911652904');
  return dialog;
 };
 try{
  await page.goto('/payments');
  const first=await enter('10');
  await first.locator('[data-payment-action]').click();
  await expect(first.locator('[data-payment-progress=authorization]')).toBeVisible();
  const {key}=fixture.commands[0],originalId=fixture.order().id;
  await page.addInitScript(({owner,key})=>sessionStorage.setItem('lowwin:chapa-recovery:v1:'+owner+':topup',JSON.stringify({version:1,key,protocol:'direct'})),{owner:fixture.user.id,key});
  fixture.delayOriginalDiscovery(1000);
  await page.route(/\/api\/payments\/chapa\/direct\/current$/,route=>{
   attempts.push(route.request().postDataJSON());
   fixture.delayOriginalDiscovery(0);
   return route.fulfill({status:409,json:{code:'KEY_REUSED',error:'Changed operation details.'}});
  });
  await page.reload();
  const edited=await enter('20');
  await edited.locator('[data-payment-action]').click();
  const status=edited.locator('[data-payment-progress=authorization]');
  await expect(status).toBeVisible();
  await expect(status).toContainText('ETB 10.00');
  await expect(status).not.toContainText('ETB 20.00');
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({key,amount:'20.00'});
  expect(fixture.commands).toHaveLength(1);
  expect(fixture.order().id).toBe(originalId);
 }finally{await fixture.cleanup()}
});
