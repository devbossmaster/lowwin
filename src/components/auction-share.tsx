'use client';
import {useEffect,useRef,useState} from 'react';
import {LoaderCircle,Share2,Send} from 'lucide-react';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import {useMiniNotice} from './mini-notice';
import {useTelegram} from './telegram-provider';
import {auctionShareLinks} from '@/lib/auction-share-link';
import {LOWWIN_TIKTOK_URL} from '@/lib/brand';
import styles from './auction-share.module.css';

function useAuctionShare(title:string,code:string){
 const {botUrl,environment}=useTelegram(),notice=useMiniNotice(),{language}=useMiniLocale(),am=language==='am';
 const [preparingCode,setPreparingCode]=useState<string|null>(null);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{
  active.current?.abort();
  active.current=null;
 },[code]);
 const links=()=>auctionShareLinks({botUrl,code,title,origin:window.location.origin});
 async function telegram(){
  if(active.current)return;
  const app=window.Telegram?.WebApp;
  if(environment==='mini'&&app?.shareMessage){
   const request=new AbortController();
   active.current=request;
   const timer=window.setTimeout(()=>request.abort(),7000);
   try{
    if(!app.isVersionAtLeast||app.isVersionAtLeast('8.0')){
     setPreparingCode(code);
     const response=await fetch('/api/auctions/telegram-share',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,language}),
      cache:'no-store',signal:request.signal,
     });
     const message=response.ok?await response.json():null;
     if(active.current!==request)return;
     if(!request.signal.aborted&&typeof message?.id==='string'&&message.id.length>0&&message.id.length<=512){
      app.shareMessage(message.id);
      return;
     }
    }
   }catch{
    // A removed card must never open the picker for a different auction.
    if(active.current!==request)return;
   }
   finally{
    window.clearTimeout(timer);
    if(active.current===request){active.current=null;setPreparingCode(null)}
   }
  }
  try{const url=links().telegram;if(app?.openTelegramLink)app.openTelegramLink(url);else window.open(url,'_blank','noopener,noreferrer')}
  catch{notice(am?'ማጋራት አልተቻለም። እንደገና ይሞክሩ።':'Could not share. Please retry.','error')}
 }
 return {telegram,preparing:preparingCode===code};
}
export function AuctionShare({title,code,iconOnly=false,className=''}:{title:string;code:string;iconOnly?:boolean;className?:string}){
 const share=useAuctionShare(title,code);
 const Icon=share.preparing?LoaderCircle:Share2;
 return <button type="button" className={`${styles.share} ${iconOnly?styles.iconOnly:''} ${className}`} onClick={share.telegram} disabled={share.preparing} aria-busy={share.preparing} data-auction-share><Icon size={16} aria-hidden="true"/><span className={iconOnly?'sr-only':undefined}><MiniPhrase en="Share" am="ያጋሩ"/></span></button>;
}
function TikTokIcon(){
 return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.7 2h-3.4v13.5a3 3 0 1 1-2.6-3V9a6.5 6.5 0 1 0 6 6.5V8.6a8.1 8.1 0 0 0 4.8 1.6V6.8A4.9 4.9 0 0 1 16.7 2Z"/></svg>;
}
export function AuctionShareOptions({title,code}:{title:string;code:string}){
 const share=useAuctionShare(title,code);
 const Icon=share.preparing?LoaderCircle:Send;
 return <section className={styles.options} data-auction-share-options><p><MiniPhrase en="Share & follow" am="ያጋሩና ይከተሉ"/></p><div><button type="button" onClick={share.telegram} disabled={share.preparing} aria-busy={share.preparing}><span><Icon size={18} aria-hidden="true"/></span>Telegram</button><a href={LOWWIN_TIKTOK_URL} target="_blank" rel="noopener noreferrer"><span><TikTokIcon/></span>TikTok</a></div></section>;
}
