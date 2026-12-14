'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {useRouter,useSearchParams} from 'next/navigation';
import {skipToken,useQuery,useQueryClient} from '@tanstack/react-query';
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import {ArrowRight,CalendarClock,Radio} from 'lucide-react';
import type {CatalogQuery,getAuctionSummary,listHomeAuctions,listCategories} from '@/modules/auctions/catalog';
import type {publicHomeContent,publicHomeExperience} from '@/modules/admin/public-content';
import type {resolveLearnMoreMedia} from '@/lib/learn-more-media';
import {auctionSummaryUrl,catalogFeedUrl,recentWinnersQueryUrl} from '@/lib/catalog-query';
import {homeAuctionHref,homeFilterQuery} from '@/lib/home-filter-query';
import {homeWelcomeSeen,markHomeWelcomeSeen} from '@/lib/home-welcome';
import {HomeHero} from './home-hero';
import {MiniHeader} from './mini-header';
import {HomeCategories} from './home-categories';
import {HomeAuctions} from './home-auctions';
import {HomeFilterLink} from './home-filter-link';
import {HomeHowItWorks} from './home-how-it-works';
import {HomeFooter} from './home-footer';
import {resolveHomeCopy} from './home-copy';
import {MiniPhrase} from './mini-locale';
import {WinnersClientList,type WinnersData} from './winners-client-list';
import {readPublicQuery,seedPublicQuery} from './public-query-cache';
import {usePublicQuery} from './public-query';
import {useTelegram} from './telegram-provider';

import {MiniRouteSkeleton} from './mini-route-skeleton';
import styles from './home-banner.module.css';

type Shell={managed:Awaited<ReturnType<typeof publicHomeContent>>;experience:Awaited<ReturnType<typeof publicHomeExperience>>;media:ReturnType<typeof resolveLearnMoreMedia>;serverNow:string};
type AuctionCounts=Awaited<ReturnType<typeof getAuctionSummary>>;
export type HomeData=Shell&{categories:Awaited<ReturnType<typeof listCategories>>;auctions:Awaited<ReturnType<typeof listHomeAuctions>>};
type StreamedHome={initial?:Omit<HomeData,'auctions'>;error?:boolean;batch?:{href:string;auctions?:HomeData['auctions'];failed?:boolean}};
const HomeDataContext=createContext<((data:StreamedHome)=>void)|null>(null);
const LearnMoreSheet=dynamic(()=>import('./learn-more-sheet'),{loading:()=>null});
const tutorialTipDismissedKey='lowwin-tutorial-tip-dismissed';
/** Server data updates the mounted Home, keeping open header sheets and focus. */
export function HomeDataSeed({data}:{data:StreamedHome}){
 const receive=useContext(HomeDataContext);useEffect(()=>{receive?.(data)},[receive,data]);return null;
}
export function HomePageContent({query:seedQuery,depositBanner,children}:{query:CatalogQuery;depositBanner?:ReactNode;children:ReactNode}){
 const query=homeFilterQuery(useSearchParams());
 const [{initial,error,batch},setStreamed]=useState<StreamedHome>({}),router=useRouter();
 const receive=useCallback((data:StreamedHome)=>setStreamed(previous=>({...previous,...data})),[]);
 const client=useQueryClient();
 const key=['lowin-public','home-shell'] as const;
 const shell=useQuery<Shell>({queryKey:key,queryFn:skipToken,enabled:false,staleTime:60000,gcTime:600000,initialData:initial?{managed:initial.managed,experience:initial.experience,media:initial.media,serverNow:initial.serverNow}:undefined});
 useEffect(()=>{if(!initial)return;const saved=client.getQueryData<Shell>(key);if(!saved||Date.parse(saved.serverNow)<Date.parse(initial.serverNow))client.setQueryData<Shell>(key,{managed:initial.managed,experience:initial.experience,media:initial.media,serverNow:initial.serverNow})},[initial,client,key.join('|')]);
 const categories=initial?.categories??readPublicQuery<HomeData['categories']>('/api/catalog/categories')?.value;
 const href=homeAuctionHref(query),currentBatch=batch?.href===href?batch:undefined;
 const auctions=currentBatch?.auctions??readPublicQuery<HomeData['auctions']>(catalogFeedUrl(query))?.value;
 const winners=readPublicQuery<WinnersData>(recentWinnersQueryUrl())?.value;
 const view=initial??shell.data;
 const ready=!!view&&!!categories;
 const {status,registrationOpen,verifyingTelegram,needsReopen}=useTelegram();
 const [tutorial,setTutorial]=useState<'welcome'|'guide'|null>(null);
 const [tutorialTipDismissed,setTutorialTipDismissed]=useState<boolean|null>(null);
 const [welcomeChecked,setWelcomeChecked]=useState(false);
 const welcomed=useRef(false);
 const heroTutorialButton=useRef<HTMLButtonElement>(null);
 const tutorialTrigger=useRef<HTMLButtonElement|null>(null);
 const canShowWelcomeUI=!registrationOpen&&!verifyingTelegram&&!needsReopen&&['guest','authenticated'].includes(status);
 useEffect(()=>{
  try{setTutorialTipDismissed(sessionStorage.getItem(tutorialTipDismissedKey)==='1')}
  catch{setTutorialTipDismissed(false)}
 },[]);
 useEffect(()=>{
  if((!ready&&!error)||!canShowWelcomeUI)return;
  if(tutorial||welcomed.current||homeWelcomeSeen()){setWelcomeChecked(true);return}
  const search=new URLSearchParams(location.search);
  if([...search.keys()].some(key=>!['status','category','sort','q','search'].includes(key))){setWelcomeChecked(true);return}
  const timer=window.setTimeout(()=>{
   if(!document.hidden&&!document.querySelector('dialog[open]')&&!homeWelcomeSeen()&&!welcomed.current){
    welcomed.current=true;
    markHomeWelcomeSeen();
    tutorialTrigger.current=heroTutorialButton.current;
    setTutorial('welcome');
   }
   setWelcomeChecked(true);
  },550);
  return()=>window.clearTimeout(timer);
 },[ready,error,tutorial,canShowWelcomeUI]);
 const dismissTutorialTip=useCallback(()=>{
  setTutorialTipDismissed(true);
  try{sessionStorage.setItem(tutorialTipDismissedKey,'1')}catch{/* This mount still remembers the dismissal. */}
 },[]);
 function openTutorial(trigger?:HTMLButtonElement){
  welcomed.current=true;
  markHomeWelcomeSeen();
  dismissTutorialTip();
  if(trigger)tutorialTrigger.current=trigger;
  setTutorial('guide');
 }
 const summary=usePublicQuery<AuctionCounts>(auctionSummaryUrl(query),{enabled:!!view&&!!categories,freshnessMs:30000,pollMs:60000});
 useEffect(()=>{if(initial)seedPublicQuery('/api/catalog/categories',initial.categories)},[initial]);
 const content=<HomePageSections view={view} categories={categories} auctions={auctions} counts={summary.data??undefined} winners={winners} query={query} error={!!error} auctionError={currentBatch?.failed} awaitingAuctions={!currentBatch&&!auctions&&href===homeAuctionHref(seedQuery)} onRetry={()=>router.refresh()} onOpenTutorial={openTutorial} tutorialButtonRef={heroTutorialButton}/>;
 return <>
  <div className="home-header-slot" hidden={!ready&&!error}>
   {depositBanner}
   <MiniHeader showTutorialTip={ready&&!!view?.media&&welcomeChecked&&!tutorial&&canShowWelcomeUI&&tutorialTipDismissed===false}
    onOpenTutorial={openTutorial} onDismissTutorialTip={dismissTutorialTip}/>
  </div>
  {content}
  {tutorial&&<LearnMoreSheet welcome={tutorial==='welcome'} onStartGuide={()=>openTutorial()} onClose={()=>setTutorial(null)} media={view?.media??null} returnFocusRef={tutorialTrigger}/>}
  <HomeDataContext.Provider value={receive}>{children}</HomeDataContext.Provider>
 </>;
}

/** The public shell remains useful during an outage. Missing resources are
 * unavailable, never empty results; only successful server data enters caches. */
export function HomePageSections({view,categories,auctions,counts,winners,query,error,auctionError,awaitingAuctions,onRetry,onOpenTutorial,tutorialButtonRef}:{view?:Shell;categories?:HomeData['categories'];auctions?:HomeData['auctions'];counts?:AuctionCounts;winners?:WinnersData;query:CatalogQuery;error:boolean;auctionError?:boolean;awaitingAuctions?:boolean;onRetry:()=>void;onOpenTutorial?:(trigger:HTMLButtonElement)=>void;tutorialButtonRef?:RefObject<HTMLButtonElement|null>}){
 if((!view||!categories)&&!error)return <MiniRouteSkeleton path="/"/>;
 const upcoming=query.status==='upcoming';
 // The streamed category snapshot already includes both totals for unsearched feeds.
 const categoryCounts=query.q?undefined:categories
  ?.filter(category=>!query.category||category.slug===query.category)
  .reduce((total,category)=>({totalLive:total.totalLive+category.counts.live,totalUpcoming:total.totalUpcoming+category.counts.upcoming}),{totalLive:0,totalUpcoming:0});
 const liveCount=counts?.totalLive??categoryCounts?.totalLive??0;
 const upcomingCount=counts?.totalUpcoming??categoryCounts?.totalUpcoming??0;
 return <>{error&&<div role="status" className={styles.homeNotice}><p><MiniPhrase en="Home could not refresh. Please try again." am="መነሻውን ማደስ አልተቻለም። እንደገና ይሞክሩ።"/></p><HomeRetry onRetry={onRetry}/></div>}
  <HomeHero copy={resolveHomeCopy(view?.managed??null)} experience={view?.experience??null} onOpenTutorial={onOpenTutorial} tutorialButtonRef={tutorialButtonRef}/>
  <nav className={styles.auctionStatusTabs} aria-label="Auction status">
   <HomeFilterLink href={homeAuctionHref(query,{status:'live'})} aria-current={!upcoming?'page':undefined}>
    <Radio size={16} aria-hidden="true"/><MiniPhrase en="Live" am="ክፍት"/>
    {liveCount>0&&<span className={styles.statusCount}>{liveCount}</span>}
   </HomeFilterLink>
   <HomeFilterLink href={homeAuctionHref(query,{status:'upcoming'})} aria-current={upcoming?'page':undefined}>
    <CalendarClock size={16} aria-hidden="true"/><MiniPhrase en="Upcoming" am="የሚመጡ"/>
    {upcomingCount>0&&<span className={styles.statusCount}>{upcomingCount}</span>}
   </HomeFilterLink>
  </nav>
  {categories&&<HomeCategories categories={categories} query={query} home/>}
  {(error||auctionError)&&!auctions?<section id="discover-auctions" tabIndex={-1} className={styles.section} data-home-unavailable="auctions"><div className={styles.heading}><h2><MiniPhrase en={upcoming?'Upcoming auctions':'Live auctions'} am={upcoming?'የሚመጡ ጨረታዎች':'ክፍት ጨረታዎች'}/></h2></div><div className={styles.unavailable}><p><MiniPhrase en={upcoming?'Upcoming auctions are temporarily unavailable.':'Live auctions are temporarily unavailable.'} am={upcoming?'የሚመጡ ጨረታዎችን ለጊዜው ማምጣት አልተቻለም።':'ክፍት ጨረታዎችን ለጊዜው ማምጣት አልተቻለም።'}/></p><HomeRetry onRetry={onRetry}/></div></section>:<HomeAuctions initial={auctions} awaitingInitial={awaitingAuctions} query={query}/>}
  <section id="recent-winners" tabIndex={-1} className={styles.winnersSection} style={{scrollMarginTop:20}}><div className={styles.heading}><h2><MiniPhrase en="Recent winners" am="የቅርብ አሸናፊዎች"/></h2><Link href="/winners"><MiniPhrase en="View all" am="ሁሉንም ይመልከቱ"/><ArrowRight/></Link></div>{error&&!winners?<div className={styles.unavailableWinners} data-home-unavailable="winners"><div className={styles.unavailable}><p><MiniPhrase en="Recent winners are temporarily unavailable." am="የቅርብ አሸናፊዎችን ለጊዜው ማምጣት አልተቻለም።"/></p><HomeRetry onRetry={onRetry}/></div></div>:<WinnersClientList initial={winners} carousel/>}</section>
  <HomeHowItWorks media={view?.media??null} experience={view?.experience??null}/><HomeFooter/>
 </>;
}
function HomeRetry({onRetry}:{onRetry:()=>void}){return <button type="button" className={styles.homeRetry} onClick={onRetry}><MiniPhrase en="Retry" am="እንደገና ይሞክሩ"/></button>}
