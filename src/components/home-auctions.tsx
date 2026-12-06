'use client';
import {HomeFilterLink as Link} from './home-filter-link';
import {useEffect,useRef} from 'react';
import {ArrowDownUp} from 'lucide-react';
import type {CatalogQuery,listHomeAuctions} from '@/modules/auctions/catalog';
import {AuctionCard} from './auction-card';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import {usePublicQuery} from './public-query';
import {readPublicQuery,seedPublicQuery} from './public-query-cache';
import {catalogFeedUrl} from '@/lib/catalog-query';
import {homeAuctionHref} from '@/lib/home-filter-query';
import {CatalogSkeleton} from './mini-route-skeleton';
import styles from './home-banner.module.css';
type Feed=Awaited<ReturnType<typeof listHomeAuctions>>;
export function HomeAuctions({initial,awaitingInitial,query}:{initial?:Feed;awaitingInitial?:boolean;query:CatalogQuery}){
 const {language}=useMiniLocale(),sortRow=useRef<HTMLElement>(null);
 const url=catalogFeedUrl(query);
 const feed=usePublicQuery<Feed>(url,{initialData:initial,enabled:!awaitingInitial});
 useEffect(()=>{
  if(!initial)return;
  const saved=readPublicQuery<Feed>(url);
  if(!saved||Date.parse(initial.serverNow)>Date.parse(saved.value.serverNow))seedPublicQuery(url,initial);
 },[initial,url]);
 useEffect(()=>{const row=sortRow.current,selected=row?.querySelector<HTMLElement>('[aria-current="page"]');if(!row||!selected)return;const left=selected.getBoundingClientRect().left-row.getBoundingClientRect().left;if(left<16)row.scrollLeft+=left-16;else if(left+selected.offsetWidth>row.clientWidth-16)row.scrollLeft+=left+selected.offsetWidth-row.clientWidth+16},[query.sort,language]);
 const data=feed.data&&(!initial||feed.data.serverNow>=initial.serverNow)?feed.data:initial;
 const observedAt=data===feed.data?feed.updatedAt:undefined;
 const initialLoading=!data&&!feed.error;
 const upcoming=query.status==='upcoming';
 const sorts=[
  ['featured','Default','መደበኛ'],
  ['ending',upcoming?'Starts soon':'Ends soon',upcoming?'በቅርቡ የሚጀምር':'በቅርቡ የሚዘጋ'],
  ['newest','New','አዲስ'],['fee-low','Lowest fee','ዝቅተኛ ክፍያ'],['fee-high','Highest fee','ከፍተኛ ክፍያ'],
 ] as const;
 return <section id="discover-auctions" tabIndex={-1} className={`${styles.section} ${styles.homeFeed}`}>
  <h2 className={styles.feedTitle}><MiniPhrase en={upcoming?'Upcoming auctions':'Live auctions'} am={upcoming?'የሚመጡ ጨረታዎች':'ክፍት ጨረታዎች'}/></h2>
  <nav ref={sortRow} className={styles.sortChips} aria-label="Auction sorting">{sorts.map(([value,en,am])=><Link key={value} aria-current={query.sort===value?'page':undefined} href={homeAuctionHref(query,{sort:value})}>{value==='featured'&&<ArrowDownUp size={11} aria-hidden="true"/>}<span><MiniPhrase en={en} am={am}/></span></Link>)}</nav>
  <div className={styles.list} aria-busy={initialLoading||feed.fetching}>
   {initialLoading&&<CatalogSkeleton/>}
   {data?.items.map((item,index)=><AuctionCard key={item.code} auction={item} homeCard priority={index===0} serverNow={data.serverNow} serverObservedAt={observedAt}/>)}
  </div>
  {!feed.error&&data?.items.length===0&&<p className={styles.empty}><MiniPhrase
   en={upcoming?'No upcoming auctions in this category yet.':'No live auctions in this category yet. Choose another category or check back soon.'}
   am={upcoming?'በዚህ ምድብ የሚመጣ ጨረታ ገና የለም።':'በዚህ ምድብ ክፍት ጨረታ ገና የለም። ሌላ ምድብ ይምረጡ ወይም በቅርቡ ይመለሱ።'}
  /></p>}
  {feed.error&&<div role="alert" className={styles.unavailable}><p><MiniPhrase en="Could not load auctions." am="ጨረታዎችን ማምጣት አልተቻለም።"/></p><button type="button" className={styles.homeRetry} onClick={feed.reload}><MiniPhrase en="Retry" am="እንደገና ይሞክሩ"/></button></div>}
 </section>;
}
