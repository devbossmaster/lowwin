'use client';

import {Suspense,useCallback,useEffect,useRef,useState,type MouseEvent} from 'react';
import {usePathname,useSearchParams} from 'next/navigation';
import {CalendarDays,ChevronRight,Clock3,Gavel,RefreshCw,Search,Ticket} from 'lucide-react';
import type {getAuctionSummary,listQuickAuctions} from '@/modules/auctions/catalog';
import {formatBidFee} from '@/lib/money';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {auctionSummaryUrl,quickAuctionListUrl} from '@/lib/catalog-query';
import {AccountSheet} from './account-sheet';
import {AuctionCountdown} from './auction-countdown';
import {CatalogImage} from './catalog-image';
import {IntentPrefetchLink} from './intent-prefetch-link';
import {useMiniLocale} from './mini-locale';
import {usePublicQuery} from './public-query';
import {prefetchPublicQuery,publicQueryKey} from './public-query-cache';
import {useQueryClient} from '@tanstack/react-query';
import {useTelegram} from './telegram-provider';
import {prefetchAuctionIntent} from './mini-prefetch';
import BidSheet from './bid-sheet';
import styles from './auction-browser-sheet.module.css';
import headerStyles from './header-panels.module.css';

type Mode='live'|'upcoming';
type Inventory=Pick<Awaited<ReturnType<typeof listQuickAuctions>>,'items'|'total'|'serverNow'>;
const summaryUrl=auctionSummaryUrl();

/** Close only after navigation commits, so sheet cleanup cannot unwind Link.push. */
function SheetRouteObserver({onNavigate}:{onNavigate:()=>void}){
 const path=usePathname(),search=useSearchParams(),route=path+'?'+search.toString(),initial=useRef(route);
 useEffect(()=>{if(route!==initial.current)onNavigate()},[route,onNavigate]);
 return null;
}

export function AuctionQuickList({className,showLabel=false}:{className?:string;showLabel?:boolean}){
 return <PlayerAuctionBrowser className={className} showLabel={showLabel}/>;
}
function PlayerAuctionBrowser({className,showLabel}:{className?:string;showLabel:boolean}){
 const {language}=useMiniLocale(),am=language==='am',text=(en:string,translated:string)=>am?translated:en;
 const {queryIdentity}=useTelegram(),path=usePathname(),client=useQueryClient();
 const [open,setOpen]=useState(false),[mode,setMode]=useState<Mode>('live');
 const [selected,setSelected]=useState<{auction:Inventory['items'][number];serverNow:string}|null>(null);
 const trigger=useRef<HTMLButtonElement>(null),viewport=useRef<HTMLDivElement>(null),scroll=useRef({live:0,upcoming:0});
 const summary=usePublicQuery<Awaited<ReturnType<typeof getAuctionSummary>>>(summaryUrl,{freshnessMs:30000,pollMs:60000});
 const url=quickAuctionListUrl(mode),query=usePublicQuery<Inventory>(url,{enabled:open});
 const data=query.data,loading=!data&&!query.error,busy=query.fetching||loading,hasData=!!data;
 const refreshElapsed=useCallback(()=>{
  void client.invalidateQueries({queryKey:publicQueryKey(url),exact:true},{cancelRefetch:false});
  void client.invalidateQueries({queryKey:publicQueryKey(summaryUrl),exact:true},{cancelRefetch:false});
 },[client,url]);
 const count=summary.data?.totalLive;
 useEffect(()=>{setOpen(false);setSelected(null)},[path]);
 useEffect(()=>{
  if(!open||!viewport.current)return;
  const element=viewport.current,position=scroll.current[mode];
  // Restore after the native modal has opened and assigned its initial focus.
  const frame=requestAnimationFrame(()=>{element.scrollTop=position});
  return()=>cancelAnimationFrame(frame);
 },[open,mode,hasData]);
 function warm(next:Mode){
  const connection=(navigator as Navigator&{connection?:{saveData?:boolean;effectiveType?:string}}).connection;
  if(connection?.saveData||['slow-2g','2g'].includes(connection?.effectiveType??''))return;
  void prefetchPublicQuery(quickAuctionListUrl(next));
 }
 function show(){
  setOpen(true);warm(mode);
 }
 function close(){
  // A final scroll event can still be queued when Escape or Back dismisses us.
  if(viewport.current)scroll.current[mode]=viewport.current.scrollTop;
  setOpen(false);
 }
 function refresh(){
  scroll.current[mode]=0;if(viewport.current)viewport.current.scrollTop=0;
  query.reload();summary.reload();
 }
 function dismissCurrentLink(event:MouseEvent<HTMLAnchorElement>,href:string){
  const destination=new URL(href,location.href),current=new URL(location.href);destination.searchParams.sort();current.searchParams.sort();
  if(destination.pathname===current.pathname&&destination.search===current.search){event.preventDefault();close()}
 }
 return <div>
  <button ref={trigger} className={`${headerStyles.trigger} ${className??''}`} type="button" aria-label={`${text('Browse auctions','ጨረታዎችን ይመልከቱ')}${count!==undefined?`, ${count} ${text('live','ክፍት')}`:''}`} aria-haspopup="dialog" aria-expanded={open} onPointerEnter={()=>warm(mode)} onFocus={()=>warm(mode)} onTouchStart={()=>warm(mode)} onClick={show}><Gavel size={17} strokeWidth={1.75} aria-hidden="true"/>{showLabel&&<span>{text('Auctions','ጨረታዎች')}</span>}{count!==undefined&&<span className={headerStyles.badge} data-live-auction-indicator aria-hidden="true">{count>99?'99+':count}</span>}</button>
  {open&&<AccountSheet title={text('Auctions','ጨረታዎች')} onClose={close} returnFocusRef={trigger} layout="auction-browser" headerActions={<button type="button" aria-label={text('Refresh auctions','ጨረታዎችን አድስ')} disabled={query.fetching} onClick={refresh}><RefreshCw size={18} aria-hidden="true"/></button>} footer={<IntentPrefetchLink className={styles.browseAll} href="/" onClick={event=>dismissCurrentLink(event,'/')}><Search size={16} aria-hidden="true"/>{text('Browse all auctions','ሁሉንም ጨረታዎች ይመልከቱ')}</IntentPrefetchLink>}>
   <Suspense fallback={null}><SheetRouteObserver onNavigate={close}/></Suspense>
   <div className={styles.panel}>
    <div className={styles.tabs} role="tablist" aria-label={text('Auction status','የጨረታ ሁኔታ')}>{(['live','upcoming'] as const).map(value=><button key={value} type="button" role="tab" id={`quick-${value}`} aria-controls="quick-auction-panel" aria-selected={mode===value} tabIndex={mode===value?0:-1} onPointerEnter={()=>warm(value)} onFocus={()=>warm(value)} onTouchStart={()=>warm(value)} onClick={()=>setMode(value)} onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?'live':event.key==='End'?'upcoming':mode==='live'?'upcoming':'live';setMode(next);document.getElementById(`quick-${next}`)?.focus()}}}>{value==='live'?<Gavel size={15} aria-hidden="true"/>:<Clock3 size={15} aria-hidden="true"/>}{text(value==='live'?'Live':'Upcoming',value==='live'?'ክፍት':'የሚመጡ')}<span>{data&&mode===value?data.total:value==='live'?summary.data?.totalLive??'—':summary.data?.totalUpcoming??'—'}</span></button>)}</div>
    <p className={styles.caption} role="status">{query.error?text(data?'Showing saved auctions. Refresh failed.':'Could not load auctions. Please retry.',data?'የተቀመጡ ጨረታዎች ይታያሉ። ማደስ አልተሳካም።':'ጨረታዎችን ማምጣት አልተቻለም። እንደገና ይሞክሩ።'):query.fetching&&data?text('Updating auctions…','ጨረታዎች በማደስ ላይ…'):text('Schedules shown in Addis Ababa time','ጊዜዎች በአዲስ አበባ ሰዓት ናቸው')}</p>
    <div ref={viewport} className={styles.viewport} id="quick-auction-panel" role="tabpanel" aria-labelledby={`quick-${mode}`} aria-busy={busy} tabIndex={0} onScroll={event=>{scroll.current[mode]=event.currentTarget.scrollTop}}>
     {loading&&<div className={styles.loading} role="status" aria-label={text('Loading auctions','ጨረታዎች በመጫን ላይ')}>{[1,2,3].map(item=><div key={item} className={styles.placeholder} aria-hidden="true"><span/><div><i/><i/><i/></div></div>)}</div>}
     {data?.items.map(item=>{
      const title=am?(item.product.titleAm?.trim()||item.product.title):item.product.title;
      const now=data.serverNow;
      const date=mode==='upcoming'?item.startsAt:item.endsAt;
      const content=<>
       <span className={styles.image}><CatalogImage src={item.product.images[0]?.path} alt="" sizes="(max-width:375px) 138px, (max-width:480px) 176px, 194px"/></span>
       <span className={styles.details}>
        <span className={styles.heading}><strong>{title}</strong>{mode==='live'&&<ChevronRight size={16} aria-hidden="true"/>}</span>
        <span className={styles.date}>
         <CalendarDays size={13} aria-hidden="true"/>
         <time dateTime={date}>{formatAddisTimestamp(date,am?'am-ET':'en-GB','compact')}</time>
         {item.isDemo&&<small>DEMO</small>}
        </span>
        <span className={styles.facts}>
         <span className={styles.fee}>{formatBidFee(item.terms.entryFeePoints)}</span>
         {mode==='live'&&<span className={styles.bidCount}><Ticket size={12} aria-hidden="true"/>{item.bidCount.toLocaleString(am?'am-ET':'en-ET')} {text('bids','ጨረታዎች')}</span>}
         <span className={styles.timer}><Clock3 size={12} aria-hidden="true"/><AuctionCountdown target={date} serverNow={now} observedAt={query.updatedAt} label={mode==='upcoming'?'Starts':'Ends'} variant="inline" onElapsed={refreshElapsed}/></span>
        </span>
       </span>
      </>;return mode==='live'?<button type="button" key={item.code} className={styles.row} data-auction-code={item.code} data-auction-status={item.status} aria-label={text(`Bid on ${title}`,`${title} ላይ ይጫረቱ`)} onPointerEnter={()=>prefetchAuctionIntent(queryIdentity,item.slug,{details:true})} onFocus={()=>prefetchAuctionIntent(queryIdentity,item.slug,{details:true})} onTouchStart={()=>prefetchAuctionIntent(queryIdentity,item.slug,{details:true})} onClick={()=>setSelected({auction:item,serverNow:now})}>{content}</button>:<article key={item.code} className={styles.row} data-auction-code={item.code} data-auction-status={item.status}>{content}</article>})}
     {data?.items.length===0&&<div className={styles.empty}><Gavel size={25} aria-hidden="true"/><h3>{text(mode==='live'?'No live auctions right now':'No upcoming auctions yet',mode==='live'?'አሁን ክፍት ጨረታ የለም':'ገና የሚመጣ ጨረታ የለም')}</h3><p>{text('New auctions will appear here.','አዲስ ጨረታዎች እዚህ ይታያሉ።')}</p></div>}
     {query.error&&<button type="button" className={styles.retry} disabled={query.fetching} onClick={query.reload}>{text('Retry','እንደገና ይሞክሩ')}</button>}
    </div>
   </div>
  </AccountSheet>}
  {open&&selected&&<BidSheet key={selected.auction.slug} auction={selected.auction} serverNow={selected.serverNow} onClose={()=>setSelected(null)}/>}
 </div>;
}
