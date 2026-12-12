'use client';

import {useEffect,useRef} from 'react';
import type {CreateTypes} from 'canvas-confetti';
import styles from './celebration.module.css';

export function WinnerCelebration({id}:{id:string}){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const target=canvas.current;
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  if(!target||motion.matches||document.hidden)return;

  let ended=false,confetti:CreateTypes|undefined,timer:ReturnType<typeof setInterval>|undefined;
  const stop=()=>{
   ended=true;clearTimeout(start);if(timer)clearInterval(timer);confetti?.reset();
  };
  const start=setTimeout(()=>{
   void import('canvas-confetti').then(({default:library})=>{
    if(ended||!target.isConnected||motion.matches||document.hidden)return;
    // The dialog is in the browser's top layer, so its own canvas can appear
    // above the artwork and remains inert to pointers and keyboard focus.
    confetti=library.create(target,{resize:true,disableForReducedMotion:true});
    const burst=()=>{
     if(!confetti||ended)return;
     const options={spread:62,startVelocity:18,ticks:42,gravity:.74,particleCount:7,scalar:.68,colors:['#2563eb','#1738b5','#73b6ff','#f4ca65']};
     void confetti({...options,angle:66,origin:{x:.16,y:.76}});
     void confetti({...options,angle:114,origin:{x:.84,y:.76}});
    };
    burst();timer=setInterval(burst,3000);
   }).catch(stop);
  },175);
  const visibility=()=>{if(document.hidden||motion.matches)stop()};
  document.addEventListener('visibilitychange',visibility);
  motion.addEventListener('change',visibility);
  return()=>{
   stop();document.removeEventListener('visibilitychange',visibility);motion.removeEventListener('change',visibility);
  };
 },[id]);
 return <canvas ref={canvas} className={styles.canvas} aria-hidden="true" data-winner-celebration/>;
}
