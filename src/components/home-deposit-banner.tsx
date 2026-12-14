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
 const depositLabel=am?'ያስገቡ':'Deposit';
 return <aside className={styles.banner} aria-label={am?'የገቢ ቦነስ':'Deposit bonus'}>
  <span className={styles.rate}><Gift size={15} aria-hidden="true"/>+{offer.percent}%</span>
  <div className={styles.copy}>
   <strong>{am?'የገቢ ቦነስ':'Deposit bonus'}</strong>
   <span>{am?`ከ ${minimum} ብር ጀምሮ`:`From ${minimum} ETB`}</span>
  </div>
  <WalletTopUpTrigger className={styles.deposit} ariaLabel={depositLabel}>
   {depositLabel}<ArrowRight size={14} aria-hidden="true"/>
  </WalletTopUpTrigger>
  <button type="button" className={styles.dismiss} aria-label={am?'የቦነስ መልዕክቱን ዝጋ':'Dismiss deposit bonus'} onClick={dismiss}><X size={16} aria-hidden="true"/></button>
 </aside>;
}
