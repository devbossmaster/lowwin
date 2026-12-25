'use client';
import {useEffect,useRef,useState} from 'react';
import {LoaderCircle,Phone} from 'lucide-react';
import {LOWWIN_LOGO_SRC} from '@/lib/brand';
import {useTelegram} from './telegram-provider';
import {TelegramBotLink} from './telegram-bot-link';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import {checkSharedContact,watchContactApproval} from '@/lib/contact-approval';
import styles from './contact-gate.module.css';

/** Gate the Mini App until the bot has verified contact for this signed launch. */
export function ContactGate(){
 const {status,finishContact,botUrl}=useTelegram();
 const {language}=useMiniLocale(),am=language==='am';
 const [phase,setPhase]=useState<'ready'|'approval'|'confirming'|'declined'|'unsupported'|'error'|'retry'|'reopen'>('ready');
 const [error,setError]=useState('');
 const alive=useRef(true),generation=useRef(0),timer=useRef<ReturnType<typeof setTimeout>|null>(null),approval=useRef<ReturnType<typeof watchContactApproval>|null>(null),controller=useRef<AbortController|null>(null);
 const automaticLaunch=useRef<string|null>(null);
 function clear(){if(timer.current)clearTimeout(timer.current);timer.current=null;approval.current?.cancel();approval.current=null;controller.current?.abort();controller.current=null}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;clear()}},[]);
 function current(attempt:number){return alive.current&&attempt===generation.current}
 function reopen(){
  setPhase('reopen');setError(am?'ከTelegram መለያዎ እንደገና Lowwinን ይክፈቱ።':'Reopen Lowwin from your Telegram account.');
 }
 function active(attempt:number,initData:string){
  if(!current(attempt))return false;
  if(window.Telegram?.WebApp?.initData===initData)return true;
  reopen();return false;
 }
 // Sign-in also checks stored contact proof under the Telegram identity lock.
 // If status polling is down or throttled, stop polling that endpoint entirely.
 async function signIn(attempt:number,initData:string,retries=0):Promise<void>{
  if(!active(attempt,initData))return;
  const status=await finishContact(initData);
  if(status!=='contact-required'||!active(attempt,initData))return;
  if(retries<2){
   timer.current=setTimeout(()=>void signIn(attempt,initData,retries+1),retries===0?750:2000);
   return;
  }
  setPhase('retry');
  setError(am?'ማረጋገጥ ለጊዜው አልተቻለም። እንደገና ያረጋግጡ።':'Your contact is still pending. You can check again without sharing it again.');
 }
 async function poll(attempt:number,initData:string,count=0,failures=0):Promise<void>{
  if(!active(attempt,initData))return;
  const request=new AbortController();
  controller.current=request;
  const result=await checkSharedContact(initData,request);
  if(!active(attempt,initData))return;
  controller.current=null;
  if(result==='reopen')return reopen();
  if(result==='invalid')return reopen();
  if(result==='verified'||result==='limited'||(result==='unavailable'&&failures>=1))return signIn(attempt,initData);
  if(count>=14){
   setPhase('error');
   setError(am?'የTelegram ማረጋገጫ ገና አልደረሰም። ትንሽ ቆይተው እንደገና ይሞክሩ።':'Telegram has not confirmed your contact yet. Wait a moment and try again.');
   return;
  }
  const delay=result==='unavailable'?300:Math.min(1500,150+count*250);
  timer.current=setTimeout(()=>void poll(attempt,initData,count+1,result==='unavailable'?failures+1:0),delay);
 }
 function checkAgain(){
  const launch=automaticLaunch.current;
  if(!launch||window.Telegram?.WebApp?.initData!==launch)return reopen();
  clear();setError('');setPhase('confirming');void signIn(++generation.current,launch);
 }
 function shareContact(){
  if(approval.current||phase==='confirming'||status!=='contact-required')return;
  const app=window.Telegram?.WebApp;
  const initData=app?.initData;
  if(!initData)return;
  automaticLaunch.current=initData;
  const attempt=++generation.current;clear();setError('');
  if(!app?.requestContact||app.isVersionAtLeast&&!app.isVersionAtLeast('6.9')){setPhase('unsupported');return}
  setPhase('approval');
  approval.current=watchContactApproval(shared=>{
   if(!current(attempt))return;approval.current=null;
   if(!shared){setPhase('declined');return}
   setPhase('confirming');void poll(attempt,initData);
  },()=>{if(current(attempt)){approval.current=null;setPhase('error');setError(am?'ማረጋገጫው ዘግይቷል። እንደገና ይሞክሩ።':'Telegram confirmation timed out. Please retry.')}});
  try{app.requestContact(approval.current.respond)}catch{approval.current?.cancel();approval.current=null;setPhase('unsupported')}
 }
 useEffect(()=>{
  const launch=window.Telegram?.WebApp?.initData;
  if(!launch||status!=='contact-required'||automaticLaunch.current===launch)return;
  // Wait for the contact screen to commit. Cleanup cancels React's replay.
  const request=setTimeout(()=>{if(!alive.current||automaticLaunch.current===launch)return;automaticLaunch.current=launch;shareContact()},0);
  return()=>clearTimeout(request);
 },[status]);
 if(status!=='contact-required')return null;
 const busy=phase==='approval'||phase==='confirming';
 return <main id="main" className={`telegram-entry ${styles.screen}`} aria-labelledby="contact-heading">
  <img src={LOWWIN_LOGO_SRC} alt="Lowwin" width={56} height={56} data-lowwin-logo/>
  <h1 id="contact-heading"><MiniPhrase en="Share your Telegram contact" am="የTelegram ስልክ ቁጥርዎን ያጋሩ"/></h1>
  <p><MiniPhrase en="Share your own number through Telegram to finish registration and open Lowwin." am="ምዝገባዎን ለማጠናቀቅ እና Lowwinን ለመክፈት የራስዎን ስልክ ቁጥር በTelegram ያጋሩ።"/></p>
  {phase==='declined'&&<p role="status"><MiniPhrase en="Contact sharing was cancelled. Tap Share contact to try again." am="ስልክ ቁጥር ማጋራት ተሰርዟል። እንደገና ለመሞከር የማጋራት ቁልፉን ይጫኑ።"/></p>}
  {error&&<p className={styles.error} role="alert">{error}</p>}
  {phase==='unsupported'&&<p role="status"><MiniPhrase en="Update Telegram, then open Lowwin from the bot to share your contact." am="Telegramን ያዘምኑ፣ ከዚያ ስልክ ቁጥርዎን ለማጋራት Lowwinን ከቦቱ ይክፈቱ።"/></p>}
  {phase!=='unsupported'&&phase!=='reopen'&&<button type="button" className="primary-button" onClick={phase==='retry'?checkAgain:shareContact} disabled={busy} aria-live="polite">
   {busy?<LoaderCircle aria-hidden="true" className={styles.spin} size={18}/>:<Phone aria-hidden="true" size={18}/>}
   {phase==='retry'?<MiniPhrase en="Check again" am="እንደገና ያረጋግጡ"/>:<MiniPhrase en={phase==='confirming'?'Confirming your contact':phase==='approval'?'Approve in Telegram':'Share contact'} am={phase==='confirming'?'ስልክ ቁጥርዎ በማረጋገጥ ላይ':phase==='approval'?'በTelegram ያጽድቁ':'ስልክ ቁጥርዎን ያጋሩ'}/>}
  </button>}
  {botUrl&&(phase==='unsupported'||phase==='reopen')&&<TelegramBotLink className="primary-button" href={botUrl}><MiniPhrase en="Open in Telegram" am="በTelegram ይክፈቱ"/></TelegramBotLink>}
 </main>;
}
