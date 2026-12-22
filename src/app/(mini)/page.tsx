import {Suspense} from 'react';
import {headers} from 'next/headers';
import {HomePageContent,HomeDataSeed} from '@/components/home-page-content';
import {TikTokBrowserGuide} from '@/components/tiktok-browser-guide';
import {TIKTOK_BROWSER_GUIDE_HEADER} from '@/lib/tiktok-browser-guide';
import {homeAuctionHref} from '@/lib/home-filter-query';
import {publicHomeContent,publicHomeExperience} from '@/modules/admin/public-content';
import {parseHomeQuery} from '@/modules/auctions/browse-query';
import {publicTutorialMedia} from '@/lib/learn-more-media.server';
import {listHomeAuctions,listCategories,serverNow,type CatalogQuery} from '@/modules/auctions/catalog';
import {databaseErrorSummary} from '@/lib/database-error';
import {catalogProductPreview} from '@/lib/catalog-preview';
import {HomeAuctionImagePreload} from '@/components/catalog-image';
import {HomeDepositBanner,type HomeDepositOffer} from '@/components/home-deposit-banner';
import {db} from '@/lib/db';
import {getDepositBonusPolicy} from '@/modules/wallet/deposit-bonus';
import {currentDirectAvailability} from '@/modules/payments/chapa-current-direct-provider';
import {depositBonusPreview} from '@/lib/deposit-bonus-preview';
import {cachedPublicData} from '@/modules/cache/public-data';
export default async function Home({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const [params,request]=await Promise.all([searchParams,headers()]);
 if(request.get(TIKTOK_BROWSER_GUIDE_HEADER)==='1')return <TikTokBrowserGuide/>;
 const query=parseHomeQuery(params);
 const clock=serverNow();
 return <HomePageContent query={query} depositBanner={<Suspense fallback={null}><HomeDepositBonus/></Suspense>}>
  <Suspense fallback={null}><HomeShellData clock={clock}/></Suspense>
  <Suspense fallback={null}><HomeAuctionData query={query} clock={clock}/></Suspense>
 </HomePageContent>;
}
async function HomeDepositBonus(){
 if(!currentDirectAvailability().enabled)return null;
 try{
  const offer=await cachedPublicData<HomeDepositOffer|null>('home-deposit-bonus',30000,async()=>{
   const policy=await getDepositBonusPolicy(db);
   if(!depositBonusPreview(policy.minAmount,policy).qualifies)return null;
   const {percent,minAmount,endsAt,version}=policy;
   return {percent,minAmount,endsAt,version};
  });
  return offer&&<HomeDepositBanner offer={offer}/>;
 }catch(error){
  console.warn('home_deposit_offer_unavailable',databaseErrorSummary(error));
  return null;
 }
}
async function HomeShellData({clock}:{clock:Promise<Date>}){
 try{
 const [categories,managed,experience,now]=await Promise.all([clock.then(at=>listCategories(at)),publicHomeContent(),publicHomeExperience(),clock]);
 const media=await publicTutorialMedia(experience?.video);
 return <HomeDataSeed data={{initial:{categories,managed,experience,media,serverNow:now.toISOString()},error:false}}/>;
 }catch(error){console.warn('home_data_unavailable',databaseErrorSummary(error));return <HomeDataSeed data={{error:true}}/>}
}
async function HomeAuctionData({clock,query}:{clock:Promise<Date>;query:CatalogQuery}){
 const href=homeAuctionHref(query);
 try{
  const auctions=await listHomeAuctions(query,await clock);
  return <><HomeAuctionImagePreload src={auctions.items[0]?.product.images[0]?.path}/><HomeDataSeed data={{batch:{href,auctions:{...auctions,items:auctions.items.map(catalogProductPreview)}}}}/></>;
 }catch(error){
  console.warn('home_auctions_unavailable',databaseErrorSummary(error));
  return <HomeDataSeed data={{batch:{href,failed:true}}}/>;
 }
}
