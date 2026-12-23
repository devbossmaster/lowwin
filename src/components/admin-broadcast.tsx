'use client';
import {useEffect,useRef,useState} from 'react';
import {Send,Megaphone,AlertCircle} from 'lucide-react';
import {adminRequest,useAdminQuery} from './admin-query';
import {AdminActionToast,notifyAdminAction} from './admin-action-toast';
import {TELEGRAM_CHANNEL_BUTTON} from '@/lib/telegram-community';
import type {BroadcastAudience} from '@/modules/notifications/result-audience';
import styles from './admin-broadcast.module.css';

const command=<T,>(action:string,input:unknown)=>adminRequest<T>('command',{action,input});
const acceptedImage=['image/jpeg','image/png','image/webp'];
const imageInputError='Choose a JPEG, PNG or WebP image up to 2 MiB.';
export type BroadcastDraft={id:string;text:string;auctionCode:string;imageId:string|null;buttonLabel?:string;miniAppPath?:string;auctionId?:string;draftHash?:string;imagePath?:string|null;title?:string;upcoming?:boolean};
const destinations=[['/','Home'],['/my-bids','My bids'],['/winners','Winners'],['/profile','Profile']];
export function AdminBroadcast({initial,onQueued}:{initial?:BroadcastDraft;onQueued?:()=>void}){
 const initialPath=initial?.miniAppPath||(initial?.auctionCode?`/auctions/${initial.auctionCode}`:'/');
 const linkedCode=/^\/auctions\/([1-9]\d{0,8})$/.exec(initialPath)?.[1];
 const [text,setText]=useState(initial?.text??''),[buttonLabel,setButtonLabel]=useState(initial?.buttonLabel??'Open Lowwin');
 const [destination,setDestination]=useState(linkedCode?'auction':destinations.some(([path])=>path===initialPath)?initialPath:'/');
 const [auctionCode,setAuctionCode]=useState(linkedCode??initial?.auctionCode??'');
 const [file,setFile]=useState<File|null>(null),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[queued,setQueued]=useState(false),[key,setKey]=useState(''),[imageId,setImageId]=useState<string|undefined>(initial?.imageId??undefined),[preview,setPreview]=useState<string|undefined>(),pending=useRef(false),imageInput=useRef<HTMLInputElement>(null);
 const [productImage,setProductImage]=useState(initial?.imagePath??undefined);
 const audienceQuery=useAdminQuery<BroadcastAudience>('notifications/audience',{enabled:review});
 const audience=audienceQuery.data;
 const invalidImage=!!file&&(!acceptedImage.includes(file.type)||file.size===0||file.size>2097152);
 const opensAuction=destination==='auction',invalidDestination=opensAuction&&!/^[1-9]\d{0,8}$/.test(auctionCode);
 const miniAppPath=opensAuction?`/auctions/${auctionCode}`:destination;
 const destinationLabel=opensAuction?(auctionCode?`Auction #${auctionCode}`:'Auction details'):destinations.find(([path])=>path===destination)?.[1];
 useEffect(()=>{if(!file||invalidImage){setPreview(imageId?`/api/media/${imageId}`:productImage);return}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url)},[file,invalidImage,imageId,productImage]);
 const change=()=>{setKey('');setReview(false);setQueued(false);setError('')};
 function selectImage(next:File|null,useProduct=false){
  setFile(next);setImageId(undefined);setProductImage(useProduct?initial?.imagePath??undefined:undefined);change();
  if(!next&&imageInput.current)imageInput.current.value='';
 }
 async function send(){
  if(pending.current||invalidImage||invalidDestination||!text.trim()||!buttonLabel.trim())return;pending.current=true;setBusy(true);setError('');const requestKey=key||crypto.randomUUID();setKey(requestKey);
  try{
   let media=imageId;
   if(file&&!media){
    const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Image could not be read.'));reader.readAsDataURL(file)});
    const uploaded=await command<{id:string}>('media',{key:crypto.randomUUID(),mime:file.type,data,sourceType:'SUPPLIED',sourceCredit:'Administrator supplied broadcast image',rightsConfirmed:true});media=uploaded.id;setImageId(media);
   }
   if(initial?.auctionId){
    await command('auctionBroadcast',{key:requestKey,auctionId:initial.auctionId,draftHash:initial.draftHash,
     ...(text.trim()!==initial.text.trim()?{text}:{}),buttonLabel,...(opensAuction?{}:{destination:'home'}),...(productImage?{}:{imageId:media??null}),
     reason:'Administrator reviewed auction promotion',confirmation:'SEND'});
   }else{
    await command('broadcast',{key:requestKey,text,buttonLabel,miniAppPath,...(media?{imageId:media}:{}),reason:'Administrator reviewed Telegram broadcast',confirmation:'SEND'});
   }
   notifyAdminAction('Broadcast queued for Telegram.');setQueued(true);setReview(false);onQueued?.();
  }catch(e){setError(e instanceof Error?e.message:'Broadcast could not be queued.')}finally{pending.current=false;setBusy(false)}
 }
 return <div className={styles.layout}>
  <section className={`admin-form ${styles.composer}`} aria-label="Compose broadcast">
   <div className={styles.heading}><Megaphone size={20}/><h2>{initial?.auctionId?(initial.upcoming?'Promote upcoming auction':'Promote this auction'):'New message'}</h2></div>
   {initial?.auctionId&&<p className={styles.auctionTitle}>{initial.title}</p>}
   <label>Message<textarea value={text} maxLength={700} rows={5} disabled={busy||queued} placeholder="What would you like players to know?" onChange={e=>{setText(e.target.value);change()}}/><small>{text.length}/700 · Use {'{name}'} to greet each player by name.</small></label>
   <details className={styles.options}><summary>Image &amp; button</summary>
    <label>Image<input ref={imageInput} type="file" accept={acceptedImage.join(',')} disabled={busy||queued} onChange={e=>{const next=e.target.files?.[0];if(next)selectImage(next)}}/><small>JPEG, PNG or WebP up to 2 MiB</small></label>
    <div className="admin-actions">
     {(productImage||file||imageId)&&<button type="button" className="admin-text-button" disabled={busy||queued} onClick={()=>selectImage(null)}>Remove image</button>}
     {initial?.imagePath&&!productImage&&<button type="button" className="admin-text-button" disabled={busy||queued} onClick={()=>selectImage(null,true)}>Use product photo</button>}
    </div>
    <div className="admin-two">
     <label>Button text<input value={buttonLabel} disabled={busy||queued} maxLength={40} onChange={e=>{setButtonLabel(e.target.value);change()}}/></label>
     <label>First button opens<select value={destination} disabled={busy||queued} onChange={e=>{setDestination(e.target.value);change()}}>
      {destinations.filter(([path])=>!initial?.auctionId||path==='/').map(([path,label])=><option key={path} value={path}>{label}</option>)}
      <option value="auction">{initial?.auctionId?`Auction #${initial.auctionCode}`:'Auction details'}</option>
     </select></label>
    </div>
    {opensAuction&&!initial?.auctionId&&<label>Public auction number<input value={auctionCode} inputMode="numeric" maxLength={9} disabled={busy||queued} onChange={e=>{setAuctionCode(e.target.value.replace(/\D/g,''));change()}}/><small>Use the number displayed on the public auction.</small></label>}
   </details>
   <p className={styles.help}>Sends to players who started the bot or granted it permission to message them.</p>
   {review?<div className={styles.confirm}>
    <p>Send this message to all eligible Telegram recipients?</p>
    {audience?<div className={styles.audience} aria-label="Current Telegram audience">
     <p><strong>{audience.eligible.toLocaleString()} currently eligible</strong> of {audience.registered.toLocaleString()} Telegram-linked accounts</p>
     <dl>{([
      ['noChat','No confirmed bot chat'],['blocked','Blocked bot'],['optedOut','Opted out'],['staff','Staff'],
     ] as const).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{audience[key].toLocaleString()}</dd></div>)}</dl>
     {audience.noChatWithWebLogin>0&&<small>{audience.noChatWithWebLogin.toLocaleString()} of the accounts without a confirmed bot chat have used website sign-in.</small>}
    </div>:<p role="status" className={styles.help}>{audienceQuery.error?'Audience count unavailable.':'Checking the current Telegram audience…'}</p>}
    <div className="admin-actions"><button disabled={busy||queued} onClick={()=>void send()}><Send size={16}/>{busy?'Queuing…':'Send to players'}</button><button className="secondary" disabled={busy} onClick={()=>setReview(false)}>Back</button></div>
   </div>:<button disabled={busy||invalidImage||invalidDestination||!text.trim()||!buttonLabel.trim()||queued} onClick={()=>setReview(true)}><Send size={16}/>Review &amp; send</button>}
   {invalidImage&&<p role="alert" className={styles.error}><AlertCircle size={16} aria-hidden="true"/>{imageInputError}</p>}<AdminActionToast message={error} kind="error"/>
  </section>
  <aside className={styles.preview} aria-label="Broadcast preview"><h2>Telegram preview</h2><div className={styles.message}>{preview&&<img src={preview} alt="Broadcast product preview"/>}<p>{text?text.replaceAll('{name}','Abebe'):'Your message will appear here.'}</p><span>{buttonLabel||'Open LowWin'}</span><span lang="am">{TELEGRAM_CHANNEL_BUTTON.text}</span></div><p className={styles.help}>First button opens {destinationLabel}.</p></aside>
 </div>;
}
