'use client';

import {useEffect,useState} from 'react';
import {ArrowRight,Gift,X} from 'lucide-react';
import {useMiniLocale} from './mini-locale';
import {WalletTopUpTrigger} from './wallet-top-up-trigger';
import styles from './home-deposit-banner.module.css';

export type HomeDepositOffer={percent:number;minAmount:string;endsAt:string|null;version:number};
const dismissalKey='lowwin:home-deposit-bonus';

export function HomeDepositBanner({offer}:{offer:HomeDepositOffer}){
 const {language}=useMiniLocale(),am=language==='am';
 const [visible,setVisible]=useState(false);
 const version=String(offer.version);
 useEffect(()=>{
  let dismissed=false;
  try{dismissed=sessionStorage.getItem(dismissalKey)===version}catch{/* The banner remains dismissible for this visit. */}
  const remaining=offer.endsAt?Date.parse(offer.endsAt)-Date.now():Infinity;
  setVisible(!dismissed&&remaining>0);
  if(dismissed||remaining<=0||remaining>2147483647)return;
  const timer=window.setTimeout(()=>setVisible(false),remaining);
  return()=>window.clearTimeout(timer);
 },[offer.endsAt,version]);
 if(!visible)return null;

 const dismiss=()=>{
  setVisible(false);
  try{sessionStorage.setItem(dismissalKey,version)}catch{/* In-memory dismissal still applies. */}
 };
 const minimum=offer.minAmount.replace(/\.00$/,'');
 const depositLabel=am?'አሁን ያስገቡ':'Deposit now';
 return <aside className={styles.banner} aria-label={am?'የገቢ ቦነስ':'Deposit bonus'}>
  <div className={styles.strip}>
   <span className={styles.rate}><Gift size={12} aria-hidden="true"/>{offer.percent}% {am?'ቦነስ':'bonus'}</span>
   <span className={styles.copy}>{am?`ከ${minimum} ብር ጀምሮ ሲያስገቡ`:`From ETB ${minimum}`}</span>
   <WalletTopUpTrigger className={styles.deposit} ariaLabel={depositLabel}>
    <span>{depositLabel}<ArrowRight size={12} strokeWidth={2.5} aria-hidden="true"/></span>
   </WalletTopUpTrigger>
   <button type="button" className={styles.dismiss} aria-label={am?'የቦነስ መልዕክቱን ዝጋ':'Dismiss deposit bonus'} onClick={dismiss}><X size={15} aria-hidden="true"/></button>
  </div>
 </aside>;
}
