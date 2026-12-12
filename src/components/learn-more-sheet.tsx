'use client';
import {useLayoutEffect,useRef,type RefObject} from 'react';
import Image from 'next/image';
import {ArrowRight} from 'lucide-react';
import {AccountSheet} from './account-sheet';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import {TutorialContent,type TutorialProps} from './tutorial-content';
import {LOWWIN_BANNER_SRC,LOWWIN_BRAND_NAME,LOWWIN_HOME_BANNER_SRC} from '@/lib/brand';
import {BrandMark} from './brand-mark';
import styles from './tutorial.module.css';

export default function LearnMoreSheet({onClose,videoId,media,returnFocusRef,welcome=false,onStartGuide}:TutorialProps&{onClose:()=>void;videoId?:string|null;returnFocusRef?:RefObject<HTMLElement|null>;welcome?:boolean;onStartGuide?:()=>void}){
 const video=media??(videoId?{kind:'youtube' as const,id:videoId,poster:LOWWIN_BANNER_SRC.am}:null);
 const {language}=useMiniLocale();
 const guide=useRef<HTMLDivElement>(null),wasWelcome=useRef(welcome);
 useLayoutEffect(()=>{
  if(wasWelcome.current&&!welcome)guide.current?.closest('dialog')?.querySelector<HTMLButtonElement>('[data-sheet-close]')?.focus({preventScroll:true});
  wasWelcome.current=welcome;
 },[welcome]);
 return <AccountSheet title={<MiniPhrase en={welcome?'Welcome to LowWin':'How to play'} am={welcome?'እንኳን ወደ LowWin በደህና መጡ':'እንዴት መጫወት ይቻላል?'}/>} presentation={welcome?'centered':undefined} layout={welcome?'home-welcome':'tutorial'} onClose={onClose} returnFocusRef={returnFocusRef}>
  {welcome?<div className={styles.homeWelcome} data-home-welcome>
   <div className={styles.welcomeArtwork}>
    <Image src={LOWWIN_HOME_BANNER_SRC.am} alt="" fill sizes="(max-width:460px) calc(100vw - 32px), 428px" quality={80}/>
    <div className={styles.welcomeCopy}>
     <div className={styles.welcomeBrand}><BrandMark/><span>{LOWWIN_BRAND_NAME}</span></div>
     <p className={styles.welcomeHeadline} lang="am"><span>ትንሽ ዋጋ።</span><span>ትልቅ ድል።</span></p>
     <p className={styles.welcomeSupporting} lang="am">ዝቅተኛው ልዩ ያሸንፋል።</p>
    </div>
   </div>
   <div className={styles.welcomeActions}><button className={styles.watch} type="button" onClick={onStartGuide}>
    <MiniPhrase en="How to play" am="አጨዋወቱን ይወቁ"/><ArrowRight size={16} aria-hidden="true"/>
   </button></div>
  </div>:<div ref={guide} className={styles.quickGuide} lang={language}>
   <TutorialContent media={video}/>
   <p className={styles.quickGuideText}><MiniPhrase en="Choose a live auction, enter a number and pay the fee. The lowest unique number wins." am="ክፍት ጨረታ ይምረጡ፣ ቁጥር ያስገቡና ክፍያውን ይክፈሉ። ዝቅተኛው ልዩ ቁጥር ያሸንፋል።"/></p>
  </div>}
 </AccountSheet>;
}
