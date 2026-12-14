'use client';
import {LOWWIN_LOGO_SRC} from '@/lib/brand';
import {useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {useTelegram} from './telegram-provider';
import {Button} from './ui/button';
import {TelegramBotLink} from './telegram-bot-link';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import styles from './telegram-entry.module.css';

export default function TelegramEntryRecovery(){
  const {botUrl,environment,error,needsReopen,retry,status}=useTelegram();
  const {language}=useMiniLocale();
  const [handedOff,setHandedOff]=useState(false);
  const reopen=needsReopen||(environment==='mini'&&status==='guest');
  const reconnect=!!error&&!reopen;
  const englishMessage=error||(reopen?'Open the bot, then tap Open Lowwin to start again.':'Continue through our Telegram bot.');
  const amharicMessage=reopen?'ቦቱን ይክፈቱ፣ ከዚያ Lowwinን ይክፈቱ የሚለውን ቁልፍ ይጫኑ።':
    reconnect?'ግንኙነቱ ተቋርጧል። እንደገና ይሞክሩ።':'በTelegram ቦታችን ይቀጥሉ።';
  return <main id="main" className={`telegram-entry ${styles.screen}`} aria-labelledby="telegram-recovery-heading">
    <img src={LOWWIN_LOGO_SRC} data-lowwin-logo alt="" width={80} height={80} className={styles.logo}/>
    <h1 id="telegram-recovery-heading"><MiniPhrase en={reopen?'Reopen Lowwin':reconnect?'Reconnect to Lowwin':'Open Lowwin'} am={reopen?'Lowwinን እንደገና ይክፈቱ':reconnect?'Lowwinን እንደገና ያገናኙ':'Lowwinን ይክፈቱ'}/></h1>
    <p role={error?'alert':undefined}>{language==='am'?amharicMessage:englishMessage}</p>
    <div className={styles.actions}>
      {reconnect&&<Button onClick={retry} className={styles.primary}><RotateCcw size={16} aria-hidden="true"/><MiniPhrase en="Retry connection" am="እንደገና ይሞክሩ"/></Button>}
      {botUrl&&reconnect&&<TelegramBotLink className={styles.bot} href={botUrl} onHandoff={()=>setHandedOff(true)}><MiniPhrase en="Reopen from the bot" am="ከቦቱ እንደገና ይክፈቱ"/></TelegramBotLink>}
      {botUrl&&!reconnect&&<Button asChild className={styles.primary}><TelegramBotLink href={botUrl} onHandoff={()=>setHandedOff(true)}><MiniPhrase en={reopen?'Reopen from the bot':'Continue with the bot'} am={reopen?'ከቦቱ እንደገና ይክፈቱ':'በቦቱ ይቀጥሉ'}/></TelegramBotLink></Button>}
      {!botUrl&&!reconnect&&<p role="status"><MiniPhrase en="The bot is unavailable. Please try again later." am="ቦቱ ለጊዜው አይገኝም። ቆይተው ይሞክሩ።"/></p>}
    </div>
    {handedOff&&<p role="status" className={styles.handoff}><MiniPhrase en="If this screen stays open, close it with the × at the top, then tap Open Lowwin in the bot." am="ይህ ገጽ ክፍት ከሆነ ከላይ ያለውን × ይጫኑ፤ ከዚያ ቦቱ ውስጥ Lowwinን ይክፈቱ።"/></p>}
  </main>;
}
