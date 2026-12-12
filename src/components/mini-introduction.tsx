import {publicHomeExperience} from '@/modules/admin/public-content';
import {publicTutorialMedia} from '@/lib/learn-more-media.server';
import {FirstVisitIntroduction} from './first-visit-introduction';

/** Stream public onboarding separately so it cannot delay account verification. */
export async function MiniIntroduction(){
 let experience:Awaited<ReturnType<typeof publicHomeExperience>>=null;
 try{experience=await publicHomeExperience()}catch{/* The short guide works during a public-content outage. */}
 const media=await publicTutorialMedia(experience?.video);
 return <FirstVisitIntroduction media={media} intro={experience?{en:experience.learnIntroEn,am:experience.learnIntroAm}:undefined}/>;
}
