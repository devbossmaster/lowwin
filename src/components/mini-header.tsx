'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useId,useRef} from 'react';
import {CircleHelp,CirclePlay,Gift,LogIn,Play,Plus,Wallet,X} from 'lucide-react';
import {AlertBell} from './alert-bell';
import {WalletTopUpTrigger} from './wallet-top-up-trigger';
import {WalletOverviewTrigger} from './wallet-overview-trigger';
import {useTelegram} from './telegram-provider';
import {usePrivateQuery} from './private-query';
import {centsToEtb,etbToCents} from '@/lib/money';
import type {WalletBalance} from '@/modules/wallet/balance';
import {useMiniLocale} from './mini-locale';
import {MiniLanguageMenu} from './mini-language-menu';
import styles from './mini-header.module.css';
import {LOWWIN_BRAND_NAME} from '@/lib/brand';
import {BrandMark} from './brand-mark';
import {MiniAccountAction} from './mini-account-action';
import {IntentPrefetchLink} from './intent-prefetch-link';

const TUTORIAL_TIP_DURATION_MS=4000;

export function MiniHeader({showTutorialTip,onOpenTutorial,onDismissTutorialTip}:{showTutorialTip:boolean;onOpenTutorial:(trigger:HTMLButtonElement)=>void;onDismissTutorialTip:()=>void}){
 const {language}=useMiniLocale();
 const {status,me,queryIdentity,openRegistration,environment}=useTelegram(),am=language==='am',path=usePathname();
 // This account is set only after the server confirms registration. A contact
 // sharing callback must never make a guest eligible for private wallet reads.
 const registered=status==='authenticated'&&!!me&&!!queryIdentity;
 const wallet=usePrivateQuery<WalletBalance>('/api/wallet',{enabled:registered&&path==='/',freshnessMs:15000,pollMs:60000});
 const tutorialTipId=useId();
 const tutorialButton=useRef<HTMLButtonElement>(null);
 const tipCloseButton=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!showTutorialTip||path!=='/')return;
  let timer:number|undefined;
  function scheduleDismissal(){
   window.clearTimeout(timer);
   if(document.hidden)return;
   timer=window.setTimeout(()=>{
    if(document.activeElement===tipCloseButton.current)tutorialButton.current?.focus({preventScroll:true});
    onDismissTutorialTip();
   },TUTORIAL_TIP_DURATION_MS);
  }
  scheduleDismissal();
  document.addEventListener('visibilitychange',scheduleDismissal);
  return()=>{
   window.clearTimeout(timer);
   document.removeEventListener('visibilitychange',scheduleDismissal);
  };
 },[showTutorialTip,path,onDismissTutorialTip]);
 let amount:string|null=null;
 try{if(wallet.data)amount=centsToEtb(etbToCents(wallet.data.available))}catch{/* Unavailable amounts are never displayed as zero. */}
 if(path!=='/')return null;
 return <header className={styles.header} role="banner" aria-label="Mini App header" data-home-header data-registered={registered||undefined}>
  <Link href="/" className={styles.brand} aria-label={am?'LowWin መነሻ':'LowWin Home'}><BrandMark/><span className={styles.brandName}>{LOWWIN_BRAND_NAME}</span></Link>
  <div className={styles.accountControls} data-header-account-controls>
  {registered?<div className={styles.balancePill} data-long-balance={amount!==null&&amount.length>6||undefined}>
   <WalletOverviewTrigger ariaBusy={amount===null||undefined} className={styles.balance} ariaLabel={`${am?'ዋሌት':'Wallet'}${amount!==null?`, ${amount} ETB`:''}`} title={amount!==null?`${amount} ETB`:am?'ቀሪ ሂሳቡን ለማየት ዋሌትን ይክፈቱ':'Open Wallet to check your balance'}><Wallet size={14} strokeWidth={1.75} aria-hidden="true"/><span data-header-balance aria-busy={amount===null||undefined}><span className={styles.balanceAmount}>{amount??<span className={styles.balancePlaceholder} aria-label={am?'ሂሳብ በመጫን ላይ':'Loading balance'}/>}</span><small>ETB</small></span></WalletOverviewTrigger>
   <WalletTopUpTrigger className={styles.addFunds} ariaLabel={am?'ገንዘብ ያስገቡ':'Deposit'}><Plus size={15} strokeWidth={1.75} aria-hidden="true"/></WalletTopUpTrigger>
  </div>:environment==='mini'?<MiniAccountAction className={styles.login}/>:status==='loading'||environment==='detecting'?<span className={styles.restoring} role="status" aria-label={am?'መለያ በማስመለስ ላይ':'Restoring account'}><span/></span>:<button className={styles.login} type="button" onClick={openRegistration}><LogIn size={14} aria-hidden="true"/>{am?'ይግቡ':'Log in'}</button>}
  <nav className={styles.actions} aria-label={am?'የመለያ ቁጥጥሮች':'Account controls'}>
  <div className={styles.tutorialAnchor} data-tip-visible={showTutorialTip||undefined}>
   <button ref={tutorialButton} type="button" className={`${styles.icon} ${styles.tutorialButton}`} aria-haspopup="dialog"
    aria-label={am?'LowWin እንዴት እንደሚሠራ ይመልከቱ':'Watch how LowWin works'} aria-describedby={showTutorialTip?tutorialTipId:undefined}
    onClick={event=>onOpenTutorial(event.currentTarget)}>
    <CircleHelp aria-hidden="true"/><span className={styles.playBadge} aria-hidden="true"><Play size={11} fill="currentColor"/></span>
   </button>
  </div>
  <AlertBell className={styles.icon}/>
  {registered&&<IntentPrefetchLink href="/affiliate" className={styles.affiliate}>
   <Gift size={17} strokeWidth={1.8} aria-hidden="true"/>
   <span>{am?'ግብዣ':'Affiliate'}</span>
  </IntentPrefetchLink>}
  <MiniLanguageMenu/>
  {showTutorialTip&&<aside className={styles.tutorialTip} aria-label={am?'የቪዲዮ መመሪያ':'Video guide'}>
   <span className={styles.tutorialTipIcon} aria-hidden="true"><CirclePlay size={31} strokeWidth={2.1}/></span>
   <p id={tutorialTipId} className={styles.tutorialTipCopy}>{am?'LowWin እንዴት እንደሚሠራ በዝርዝር ለማወቅ ቪዲዮውን ይመልከቱ።':'Watch the video to see how LowWin works, step by step.'}</p>
   <button ref={tipCloseButton} type="button" className={styles.tutorialTipClose} aria-label={am?'የቪዲዮ ጥቆማውን ዝጋ':'Dismiss video tip'} onClick={()=>{onDismissTutorialTip();tutorialButton.current?.focus({preventScroll:true})}}><X size={19} aria-hidden="true"/></button>
  </aside>}
  </nav>
  </div>
 </header>;
}
