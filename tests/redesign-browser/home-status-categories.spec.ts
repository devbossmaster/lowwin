import {test,expect} from '../isolated-browser';
import {PrismaClient} from '@prisma/client';
import {randomUUID} from 'node:crypto';
import {bidAuction} from '../bid-fixtures';

test('Home filters live and upcoming auctions and moves only the category strip',async({page},info)=>{
 const db=new PrismaClient({datasourceUrl:process.env.TEST_DATABASE_URL});
 const suffix=randomUUID().slice(0,6),marker=`Home catalog ${suffix}`,am=info.project.name==='430';
 const categoryIds:string[]=[];
 try{
  for(const [index,name,nameAm] of [
   [0,'Electronics','ኤሌክትሮኒክስ'],[1,'Watches','ሰዓቶች'],[2,'Home appliances','የቤት መገልገያዎች'],
   [3,'Accessories','አክሰሰሪዎች'],[4,'Phones and tablets','ስልኮች እና ታብሌቶች'],[5,'Computer equipment','የኮምፒውተር ዕቃዎች'],
  ] as const){
   const startOffsetMs=index===1?3_600_000:index===4?5_400_000:-60_000;
   const auction=await bidAuction(db,{ruleVersion:'lowest-unique-v4',startOffsetMs,endDelayMs:7_200_000});
   categoryIds.push(auction.categoryId!);
   await db.category.update({where:{id:auction.categoryId!},data:{name:`${name} ${suffix}`,nameAm,sortOrder:index}});
   await db.product.update({where:{id:auction.productId!},data:{title:`${marker} ${name}`,images:{create:{path:'/catalog/accessory.svg',alt:name,sourceType:'ORIGINAL'}}}});
  }
  await page.emulateMedia({reducedMotion:am?'reduce':'no-preference'});
  if(am)await page.context().addCookies([{name:'lowwin-language',value:'am',domain:'localhost',path:'/'}]);
  await page.route('https://telegram.org/**',route=>route.fulfill({body:''}));
  await page.goto(`/?q=${encodeURIComponent(marker)}`,{timeout:120_000});
  const status=page.getByRole('navigation',{name:'Auction status'});
  const live=status.getByRole('link',{name:am?'ክፍት':'Live',exact:true});
  const upcoming=status.getByRole('link',{name:am?'የሚመጡ':'Upcoming',exact:true});
  const categories=page.getByRole('navigation',{name:'Auction categories'}),feed=page.locator('#discover-auctions');
  await expect(live).toHaveAttribute('aria-current','page');
  await expect(feed.locator('article')).toHaveCount(4);
  await expect(categories.getByRole('link')).toHaveCount(7);
  const scroll=()=>categories.evaluate(rail=>rail.scrollLeft);
  if(am){
   await page.waitForTimeout(400);
   expect(await scroll()).toBe(0);
  }else{
   await expect.poll(scroll).toBeGreaterThan(4);
   const start=await scroll();
   await expect.poll(scroll).toBeLessThan(start-3);
   await categories.getByRole('link',{name:'All',exact:true}).focus();
   const paused=await scroll();
   await page.waitForTimeout(400);
   expect(await scroll()).toBe(paused);
   const cycle=await categories.evaluate(rail=>{
    const [first,second]=Array.from(rail.children) as HTMLElement[];
    rail.scrollLeft=2;
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
    return second.offsetLeft-first.offsetLeft;
   });
   await expect.poll(scroll).toBeGreaterThan(cycle-28);
   const wrapped=await scroll();
   await expect.poll(scroll).toBeLessThan(wrapped-3);
  }
  await upcoming.click();
  await expect(upcoming).toHaveAttribute('aria-current','page');
  await expect(feed.locator('article')).toHaveCount(2);
  const firstUpcoming=feed.locator('article').first();
  await expect(firstUpcoming.getByRole('heading',{name:`${marker} Watches`})).toBeVisible();
  await expect(firstUpcoming.getByRole('link',{name:am?'ጨረታውን ይመልከቱ':'View auction'})).toBeVisible();
  await categories.getByRole('link',{name:am?'ሰዓቶች':`Watches ${suffix}`,exact:true}).click();
  await expect(page).toHaveURL(/status=upcoming&category=/);
  await page.reload();
  await expect(upcoming).toHaveAttribute('aria-current','page');
  await expect(feed.locator('article')).toHaveCount(1);
  await live.click();
  await expect(feed.locator('article')).toHaveCount(0);
  await expect(feed.getByText(am?'በዚህ ምድብ ክፍት ጨረታ ገና የለም። ሌላ ምድብ ይምረጡ ወይም በቅርቡ ይመለሱ።':'No live auctions in this category yet. Choose another category or check back soon.')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('home.png')});
 }finally{
  try{await db.category.updateMany({where:{id:{in:categoryIds}},data:{visible:false}})}finally{await db.$disconnect()}
 }
});
