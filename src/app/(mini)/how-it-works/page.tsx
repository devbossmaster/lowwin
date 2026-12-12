import type {Metadata} from 'next';
import {TutorialContent} from '@/components/tutorial-content';
import {publicHomeExperience} from '@/modules/admin/public-content';
import {publicTutorialMedia} from '@/lib/learn-more-media.server';
import {requireCustomerPage} from '@/modules/auth/customer-page';
import styles from '@/components/tutorial.module.css';
export const metadata:Metadata={title:'How Lowwin works'};
export default async function HowItWorks(){
 await requireCustomerPage('/how-it-works');
 const experience=await publicHomeExperience().catch(()=>null);
 const media=await publicTutorialMedia(experience?.video);
 return <article className={styles.page}><TutorialContent media={media} intro={experience?{en:experience.learnIntroEn,am:experience.learnIntroAm}:undefined}/></article>;
}
