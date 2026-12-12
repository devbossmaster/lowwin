'use client';
import type {LearnMoreMedia} from '@/lib/learn-more-media';
import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import {ArrowLeft,CircleCheck,Gavel,Play,Ticket} from 'lucide-react';
import {lowwinHomeBanner,publicBrandRasters} from '@/lib/brand';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import {TutorialVideo} from './tutorial-video';
import styles from './tutorial.module.css';
export type TutorialProps={media?:LearnMoreMedia|null;intro?:{en:string;am:string}};
const guideSteps=[
 {Icon:Gavel,title:'Choose an auction and a number',titleAm:'ጨረታና ቁጥር ይምረጡ',body:'Open a live auction and pick the number you want to enter.',bodyAm:'ክፍት ጨረታ ይክፈቱ እና ለመጫረት የሚፈልጉትን ቁጥር ይምረጡ።'},
 {Icon:Ticket,title:'Pay the entry fee',titleAm:'የመግቢያ ክፍያውን ይክፈሉ',body:'Review the fee for each number, then pay to submit your entry.',bodyAm:'የእያንዳንዱን ቁጥር ክፍያ ይመልከቱ እና ጨረታዎን ለማስገባት ይክፈሉ።'},
 {Icon:CircleCheck,title:'Check the result',titleAm:'ውጤቱን ይመልከቱ',body:'After closing, the lowest number entered exactly once wins.',bodyAm:'ጨረታው ሲዘጋ አንድ ጊዜ ብቻ የቀረበው ዝቅተኛ ቁጥር ያሸንፋል።'},
];

export function TutorialContent({media,intro,guide=false}:TutorialProps&{guide?:boolean}){
 return guide?<TutorialGuide media={media} intro={intro}/>:<div className={styles.content}><TutorialVideo media={media??null}/></div>;
}

function TutorialGuide({media,intro}:TutorialProps){
 const {language}=useMiniLocale();
 const [playing,setPlaying]=useState(false),[posterFailed,setPosterFailed]=useState(false);
 const play=useRef<HTMLButtonElement>(null),back=useRef<HTMLButtonElement>(null),returnFocus=useRef(false);
 const poster=lowwinHomeBanner(language,posterFailed?null:media?.poster);
 const customIntro=intro?.[language]?.trim();
 useEffect(()=>{
  if(playing)back.current?.focus();
  else if(returnFocus.current){returnFocus.current=false;play.current?.focus()}
 },[playing]);
 if(media&&playing)return <div className={styles.guidePlayer}>
  <button type="button" ref={back} className={styles.backToGuide} onClick={()=>{returnFocus.current=true;setPlaying(false)}}>
   <ArrowLeft size={16} aria-hidden="true"/><MiniPhrase en="Back to guide" am="ወደ መመሪያው ይመለሱ"/>
  </button>
  <TutorialVideo media={media} startPlaying/>
 </div>;
 return <div className={styles.guide} data-tutorial-guide>
  <div className={styles.guideBanner} data-tutorial-video={media?true:undefined}>
   <Image src={poster} unoptimized={!publicBrandRasters.has(poster)} alt="" fill sizes="(max-width:480px) calc(100vw - 68px), 392px" quality={75} onError={()=>setPosterFailed(true)}/>
  </div>
  {customIntro&&<p className={styles.guideIntro}>{customIntro}</p>}
  <ol className={styles.guideSteps} role="list">
   {guideSteps.map(({Icon,title,titleAm,body,bodyAm})=><li key={title}>
    <span className={styles.stepIcon}><Icon size={16} aria-hidden="true"/></span>
    <div><strong><MiniPhrase en={title} am={titleAm}/></strong><p><MiniPhrase en={body} am={bodyAm}/></p></div>
   </li>)}
  </ol>
  <p className={styles.guideNote}><MiniPhrase en="If no number is unique, the auction is cancelled and paid fees return to your Lowwin wallet." am="ብቸኛ ቁጥር ከሌለ ጨረታው ይሰረዛል፣ የከፈሉት ክፍያም ወደ Lowwin ዋሌትዎ ይመለሳል።"/></p>
  {media&&<button type="button" ref={play} className={styles.watch} onClick={()=>setPlaying(true)} aria-label={language==='am'?'እንዴት እንደሚሠራ ይመልከቱ':'Watch how it works'}>
   <Play size={15} fill="currentColor" aria-hidden="true"/><MiniPhrase en="Watch tutorial" am="ቪዲዮውን ይመልከቱ"/>
  </button>}
 </div>;
}
