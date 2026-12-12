'use client';
import {useLayoutEffect,useRef,type RefObject} from 'react';
import Image from 'next/image';
import {ArrowRight} from 'lucide-react';
import {AccountSheet} from './account-sheet';
import {MiniPhrase} from './mini-locale';
import {TutorialContent,type TutorialProps} from './tutorial-content';
import {LOWWIN_BANNER_SRC,LOWWIN_BRAND_NAME} from '@/lib/brand';
import {BrandMark} from './brand-mark';
import styles from './tutorial.module.css';

export default function LearnMoreSheet({onClose,videoId,media,intro,returnFocusRef,welcome=false,onStartGuide}:TutorialProps&{onClose:()=>void;videoId?:string|null;returnFocusRef?:RefObject<HTMLElement|null>;welcome?:boolean;onStartGuide?:()=>void}){
 const video=media??(videoId?{kind:'youtube' as const,id:videoId,poster:LOWWIN_BANNER_SRC.am}:null);
 const guide=useRef<HTMLDivElement>(null),wasWelcome=useRef(welcome);
 useLayoutEffect(()=>{
  if(wasWelcome.current&&!welcome)guide.current?.closest('dialog')?.querySelector<HTMLButtonElement>('[data-sheet-close]')?.focus({preventScroll:true});
  wasWelcome.current=welcome;
 },[welcome]);
 return <AccountSheet title={<MiniPhrase en={welcome?'Welcome to LowWin':'How LowWin works'} am={welcome?'እንኳን ወደ LowWin በደህና መጡ':'LowWin እንዴት ይሠራል'}/>} presentation="centered" layout={welcome?'home-welcome':'tutorial'} onClose={onClose} returnFocusRef={returnFocusRef}>
  {welcome?<div className={styles.homeWelcome} data-home-welcome>
   <div className={styles.welcomeArtwork}>
    <Image src="/images/lowwin-blue-black-prizes-20261118.webp" alt="" fill sizes="(max-width:460px) calc(100vw - 32px), 428px" quality={80}/>
    <div className={styles.welcomeCopy}>
     <div className={styles.welcomeBrand}><BrandMark/><span>{LOWWIN_BRAND_NAME}</span></div>
     <p className={styles.welcomeHeadline} lang="am">ዝቅተኛው ልዩ ያሸንፋል።</p>
    </div>
   </div>
   <div className={styles.welcomeActions}><button className={styles.watch} type="button" onClick={onStartGuide}>
    <MiniPhrase en="How to play" am="እንዴት ይጫወታሉ?"/><ArrowRight size={16} aria-hidden="true"/>
   </button></div>
  </div>:<div ref={guide}><TutorialContent media={video} intro={intro} guide/></div>}
 </AccountSheet>;
}
