'use client';
import {getImageProps} from 'next/image';
import Link from 'next/link';
import type {RefObject} from 'react';
import {ArrowRight,Send} from 'lucide-react';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import styles from './home-banner.module.css';
import type {HomeExperience} from '@/modules/admin/content-schema';
import {LOWWIN_CHRISTMAS_HERO_SRC,LOWWIN_HOME_BANNER_SRC,lowwinHomeBanner,publicBrandRasters} from '@/lib/brand';
type Copy={headline:string;headlineAm:string;lead:string;leadAm:string};
export function HomeHero({copy,experience,onOpenTutorial,tutorialButtonRef}:{copy:Copy;experience?:HomeExperience|null;onOpenTutorial?:(trigger:HTMLButtonElement)=>void;tutorialButtonRef?:RefObject<HTMLButtonElement|null>}){
 const {language}=useMiniLocale();
 const headline=language==='am'?copy.headlineAm:copy.headline;
 const lead=language==='am'?copy.leadAm:copy.lead;
 const headlineParts=headline.match(/^(.+?[.!።])\s+([\s\S]+)$/);
 const leadParts=lead.match(/^(The lowest unique|ዝቅተኛና ያልተደገመ)\s+([\s\S]+)$/);
 const configuredBanner=language==='am'?experience?.bannerAm:experience?.bannerEn;
 const artwork=lowwinHomeBanner(language,configuredBanner);
 const holiday=artwork===LOWWIN_HOME_BANNER_SRC[language]||artwork===LOWWIN_CHRISTMAS_HERO_SRC;
 const banner=holiday?LOWWIN_CHRISTMAS_HERO_SRC:artwork;
 const alt=holiday?(language==='am'?'በወርቃማ የገና ማስጌጫዎች መካከል በግ፣ ቴሌቪዥን እና ስማርት ስልኮች':'A ram in a red scarf, a television and smartphones against gold Christmas decorations'):'';
 const {props:image}=getImageProps({alt,quality:75,loading:'eager',fetchPriority:'high',src:banner,unoptimized:!publicBrandRasters.has(banner),width:1840,height:800,sizes:'(max-width: 460px) 100vw, 460px'});
 return <section className={`relative overflow-hidden ${styles.banner} ${styles.artworkBanner}${holiday?` ${styles.christmas}`:''}`} aria-labelledby="home-headline" lang={language} data-home-hero>
   <div className={styles.bannerMain}>
   <div className={styles.bannerArtwork} data-hero-artwork><img {...image}/></div>
   {holiday&&<span className={styles.botBadge} lang="en"><Send size={12} aria-hidden="true"/>@LowWinBot</span>}
   <div className={styles.bannerCopy} data-hero-copy><h1 id="home-headline">{headlineParts?<><span>{headlineParts[1]}</span>{' '}<span className={styles.headlineAccent}>{headlineParts[2]}</span></>:headline}</h1><p>{leadParts?<><span>{leadParts[1]}</span>{' '}<span>{leadParts[2]}</span></>:lead}</p></div>
   <div className={styles.introActions}>
    <button ref={tutorialButtonRef} className={styles.liveAction} type="button" aria-haspopup="dialog" onClick={event=>onOpenTutorial?.(event.currentTarget)}><MiniPhrase en="How it works?" am="እንዴት ይሠራል?"/><ArrowRight size={16}/></button>
    <Link href="/winners"><MiniPhrase en="Winners" am="አሸናፊዎች"/><ArrowRight size={15}/></Link>
   </div>
   </div>
  </section>;
}
