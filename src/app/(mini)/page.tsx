import {Suspense} from 'react';
import {HomePageContent,HomeDataSeed} from '@/components/home-page-content';
import {homeAuctionHref} from '@/lib/home-filter-query';
import {publicHomeContent,publicHomeExperience} from '@/modules/admin/public-content';
import {parseHomeQuery} from '@/modules/auctions/browse-query';
import {publicTutorialMedia} from '@/lib/learn-more-media.server';
import {listHomeAuctions,listCategories,serverNow,type CatalogQuery} from '@/modules/auctions/catalog';
import {databaseErrorSummary} from '@/lib/database-error';
import {catalogProductPreview} from '@/lib/catalog-preview';
import {HomeAuctionImagePreload} from '@/components/catalog-image';
export default async function Home({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=await searchParams,query=parseHomeQuery(params);
 const clock=serverNow();
 return <HomePageContent query={query}>
  <Suspense fallback={null}><HomeShellData clock={clock}/></Suspense>
  <Suspense fallback={null}><HomeAuctionData query={query} clock={clock}/></Suspense>
 </HomePageContent>;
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
