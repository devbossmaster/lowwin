'use client';
import {useEffect,useRef,useState} from 'react';
import {Send} from 'lucide-react';
import {
  channelPostChat,channelPostSecondaryLabel,channelPostSecondaryOptions,
  type ChannelPostDestination,type ChannelPostSecondary,
} from '@/lib/channel-post';
import {TELEGRAM_CHANNEL_URL} from '@/lib/telegram-community';
import type {channelPostHistory,loadChannelAuction,previewChannelPost} from '@/modules/admin/channel-posts';
import {AdminLink,adminRequest} from './admin-query';
import {AdminHeading,Empty,ErrorNotice,Pagination,Status,eat,useAdminRead,useQueueParams} from './admin-ui';
import {useAdminAccess} from './admin-shell';
import styles from './admin-broadcast.module.css';

type Auction=Awaited<ReturnType<typeof loadChannelAuction>>;
type Preview=Awaited<ReturnType<typeof previewChannelPost>>;
type History=Awaited<ReturnType<typeof channelPostHistory>>;
const endpoint='notifications/channel';
const errors:Record<string,string>={
  CHANNEL_POST_SENDING:'Sending to Telegram.',
  CHANNEL_POST_UNCONFIRMED:'Delivery could not be confirmed. Check the channel before posting again.',
  CHANNEL_POST_PERMISSION_REQUIRED:'Give the bot permission to post messages in the channel.',
  CHANNEL_POST_REJECTED:'Telegram rejected the post. Check the channel and the bot’s posting permission.',
  CHANNEL_POST_PREPARATION_FAILED:'The post could not be prepared. Review the caption and auction photo before trying again.',
  CHANNEL_POST_IMAGE_UNAVAILABLE:'The auction photo is unavailable.',
  CHANNEL_POST_AUCTION_CHANGED:'The auction changed after review. Preview a new post.',
  AUCTION_RETIRED:'The auction is no longer available to players.',
  RATE_LIMIT:'Telegram rate limited the post.',
  RATE_BUDGET_WAIT:'Waiting for Telegram delivery capacity.',
  MAINTENANCE_PAUSED:'Posting is paused during maintenance.',
  WORKER_STOPPING:'Waiting for the notification worker.',
};

export function AdminChannelPosts(){
  const owner=useAdminAccess().role==='OWNER';
  const queue=useQueueParams();
  const history=useAdminRead<History>(`${endpoint}?page=${queue.page}`,{enabled:owner});
  const hasPending=history.data?.items.some(post=>post.state==='PENDING'||post.deletionState==='QUEUED');
  const reload=useRef(history.reload);reload.current=history.reload;
  const [actionBusy,setActionBusy]=useState<string|null>(null),[actionError,setActionError]=useState('');
  const actionPending=useRef(false);
  useEffect(()=>{
    if(!hasPending)return;
    const interval=window.setInterval(()=>{if(document.visibilityState==='visible')reload.current()},4000);
    return ()=>window.clearInterval(interval);
  },[hasPending]);
  async function runPostAction(action:'retry'|'delete'|'resend',post:History['items'][number]){
    if(actionPending.current)return;
    if(action==='delete'&&post.hasTelegramMessage&&!window.confirm('Delete this post from the LowWin Telegram channel?'))return;
    if(action==='resend'&&!window.confirm('Resend this post to the LowWin Telegram channel?'))return;
    actionPending.current=true;setActionBusy(post.id);setActionError('');
    try{
      const reason=action==='retry'?'Administrator retried a failed channel post':action==='delete'?'Administrator deleted a channel post':'Administrator resent a deleted channel post';
      await adminRequest(endpoint,{action,input:{id:post.id,key:crypto.randomUUID(),reason}});
      history.reload();
    }catch(error){setActionError(error instanceof Error?error.message:'The channel post action could not be completed. Refresh and try again.')}
    finally{actionPending.current=false;setActionBusy(null)}
  }
  return <>
    <AdminHeading title="Channel posts" description="Preview and publish to the LowWin Telegram channel." refresh={owner?history.reload:undefined}/>
    <nav className={styles.areas} aria-label="Broadcast areas">
      <AdminLink className="admin-button secondary" href="/admin/notifications">Broadcast to players</AdminLink>
      <AdminLink className="admin-button" href="/admin/notifications/channel" aria-current="page">Channel posts</AdminLink>
    </nav>
    {owner?<ChannelComposer onQueued={()=>{queue.set({page:'1'});history.reload()}}/>:<Empty title="Channel posting requires Owner access"/>}
    {owner&&<section aria-labelledby="channel-history-title" className={styles.channelHistory}>
      <h2 id="channel-history-title">Delivery history</h2>
      <ErrorNotice error={history.error} retry={history.reload}/>
      <ErrorNotice error={actionError} inline/>
      {!history.data&&history.loading&&<p role="status">Loading posts…</p>}
      {history.data&&<>
        <div className="admin-table-wrap master-table" role="region" tabIndex={0} aria-label="Channel post history">
          <table><thead><tr><th>Post</th><th>Button opens</th><th>Status</th><th>Created</th><th>Telegram</th><th>Actions</th></tr></thead>
            <tbody>{history.data.items.map(post=><tr key={post.id}>
              <td><p className="master-message-excerpt">{post.caption}</p></td>
              <td>{post.destination==='auction'?`Auction #${post.auctionCode}`:'LowWin Home'}</td>
              <td>{post.deleted?<Status value="DELETED"/>:<Status value={post.state}/>} {post.deletionState==='QUEUED'&&<small>Deleting from Telegram…</small>}
                {post.deletionState==='UNAVAILABLE'&&<small>Telegram could not delete this post.</small>}
                {post.deletionExpired&&<small>Telegram allows deleting channel posts for 48 hours.</small>}
                {post.error&&post.error!=='CHANNEL_POST_DELETED'&&<small>{errors[post.error]??'The post could not be delivered.'}</small>}</td>
              <td>{eat(post.createdAt)}</td>
              <td>{post.url?<a href={post.url} target="_blank" rel="noopener noreferrer">View post</a>:'—'}</td>
              <td><div className="admin-actions">
                {post.retryable&&<button type="button" className="secondary" disabled={actionBusy!==null} onClick={()=>void runPostAction('retry',post)}>{actionBusy===post.id?'Retrying…':'Retry'}</button>}
                {post.deletable&&<button type="button" className="secondary" disabled={actionBusy!==null} onClick={()=>void runPostAction('delete',post)}>{actionBusy===post.id?'Deleting…':post.hasTelegramMessage?'Delete post':'Delete'}</button>}
                {post.resendable&&<button type="button" className="secondary" disabled={actionBusy!==null} onClick={()=>void runPostAction('resend',post)}>{actionBusy===post.id?'Resending…':'Resend'}</button>}
                {!post.deletable&&!post.deleted&&post.error==='CHANNEL_POST_UNCONFIRMED'&&<small>Check the channel before retrying or deleting.</small>}
              </div></td>
            </tr>)}</tbody>
          </table>
          {!history.data.items.length&&<Empty title="No channel posts yet"/>}
        </div>
        <Pagination {...history.data} onPage={page=>queue.set({page:String(page)})}/>
      </>}
    </section>}
  </>;
}

function ChannelComposer({onQueued}:{onQueued:()=>void}){
  const [auction,setAuction]=useState<Auction|null>(null),[code,setCode]=useState('');
  const [caption,setCaption]=useState(''),[buttonLabel,setButtonLabel]=useState('Open LowWin');
  const [file,setFile]=useState<File|null>(null),[imageId,setImageId]=useState<string|null>(null),[filePreview,setFilePreview]=useState<string|null>(null);
  const [destination,setDestination]=useState<ChannelPostDestination>('home');
  const [secondary,setSecondary]=useState<ChannelPostSecondary>('channel');
  const [review,setReview]=useState<(Preview&{key:string})|null>(null),[queued,setQueued]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=useRef(false),imageInput=useRef<HTMLInputElement>(null);
  const invalidImage=!!file&&(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size===0||file.size>2097152);
  const fields={auctionCode:auction?.auctionCode??null,caption,buttonLabel,destination,secondary,imageId};
  const preview=review?.payload??fields,photo=filePreview??review?.payload.imagePath??auction?.imagePath;
  const lock=busy||!!review||queued;

  useEffect(()=>{
    if(!file){setFilePreview(null);return}
    const url=URL.createObjectURL(file);setFilePreview(url);return()=>URL.revokeObjectURL(url);
  },[file]);

  async function perform(operation:()=>Promise<void>){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{await operation()}catch(cause){setError(cause instanceof Error?cause.message:'Could not complete the request.')}
    finally{pending.current=false;setBusy(false)}
  }

  const load=()=>perform(async()=>{
    const loaded=await adminRequest<Auction>(`${endpoint}?${new URLSearchParams({auction:code.trim()})}`,undefined);
    setAuction(loaded);setCaption(loaded.text);setDestination('auction');setButtonLabel('ጨረታውን ይመልከቱ');setFile(null);setImageId(null);
    if(imageInput.current)imageInput.current.value='';
  });
  const reviewPost=()=>perform(async()=>{
    let selectedImageId=imageId;
    if(file&&!selectedImageId){
      const data=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]??'');reader.onerror=()=>reject(Error('Image could not be read.'));reader.readAsDataURL(file);
      });
      const uploaded=await adminRequest<{id:string}>('command',{action:'media',input:{key:crypto.randomUUID(),mime:file.type,data,sourceType:'SUPPLIED',sourceCredit:'Administrator supplied channel post image',rightsConfirmed:true}});
      selectedImageId=uploaded.id;setImageId(uploaded.id);
    }
    const prepared=await adminRequest<Preview>(endpoint,{action:'preview',input:{...fields,imageId:selectedImageId}});
    setReview({...prepared,key:crypto.randomUUID()});
  });
  const publish=()=>perform(async()=>{
    if(!review)return;
    await adminRequest(endpoint,{action:'publish',input:{...fields,key:review.key,previewHash:review.previewHash}});
    setQueued(true);setReview(null);onQueued();
  });
  function reset(){
    setQueued(false);setAuction(null);setCode('');setCaption('');setButtonLabel('Open LowWin');setFile(null);setImageId(null);setDestination('home');setSecondary('channel');setError('');
    if(imageInput.current)imageInput.current.value='';
  }

  return <div className={styles.layout}>
    <section className={`admin-form ${styles.composer}`} aria-label="Compose channel post">
      <div className={styles.heading}><Send size={20} aria-hidden="true"/><h2>New channel post</h2></div>
      <p className={styles.help}>Publishing to <a href={TELEGRAM_CHANNEL_URL} target="_blank" rel="noopener noreferrer">{channelPostChat}</a></p>
      <form className={styles.channelLookup} onSubmit={event=>{event.preventDefault();void load()}}>
        <label>Auction public number<input value={code} onChange={event=>setCode(event.target.value)} disabled={lock} inputMode="numeric"
          pattern="[1-9][0-9]{0,9}" maxLength={10} required placeholder="e.g. 123"/></label>
        <button className="secondary" type="submit" disabled={lock||!code}>Load auction</button>
      </form>
      {auction&&<div className="admin-actions"><strong>{auction.title} · #{auction.auctionCode}</strong>
        <button type="button" className="admin-text-button" disabled={lock} onClick={()=>{setAuction(null);setDestination('home')}}>Remove auction</button>
      </div>}
      <label>Photo (optional)<input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" disabled={lock}
        onChange={event=>{const next=event.target.files?.[0]??null;setFile(next);setImageId(null);setError('')}}/>
        <small>JPEG, PNG or WebP up to 2 MiB. If you loaded an auction, its photo is used unless you upload another.</small>
      </label>
      {(file||imageId)&&<button type="button" className="admin-text-button" disabled={lock} onClick={()=>{
        setFile(null);setImageId(null);if(imageInput.current)imageInput.current.value='';
      }}>Remove uploaded photo</button>}
      {invalidImage&&<p role="alert">Choose a JPEG, PNG or WebP image up to 2 MiB.</p>}
      <label>Caption<textarea value={caption} onChange={event=>setCaption(event.target.value)} maxLength={700} rows={5} disabled={lock}/>
        <small>{caption.length}/700</small>
      </label>
      <label>First button text<input value={buttonLabel} maxLength={40} disabled={lock} onChange={event=>setButtonLabel(event.target.value)}/></label>
      <label>First button opens<select value={destination} disabled={lock} onChange={event=>setDestination(event.target.value as ChannelPostDestination)}>
        <option value="home">LowWin Home</option>
        <option value="auction" disabled={!auction}>{auction?`Auction #${auction.auctionCode} details`:'Load an auction first'}</option>
      </select></label>
      <label>Second button<select value={secondary} disabled={lock} onChange={event=>setSecondary(event.target.value as ChannelPostSecondary)}>
        {channelPostSecondaryOptions.map(choice=><option key={choice} value={choice}>{channelPostSecondaryLabel[choice]}</option>)}
      </select></label>
      <ErrorNotice error={error} inline/>
      {queued?<div className={styles.confirm}><p role="status">Post queued. Check Delivery history for its Telegram link.</p>
        <button type="button" className="secondary" onClick={reset}>New post</button>
      </div>:review?<div className={styles.confirm}>
        <p>Publish this post to all subscribers of {channelPostChat}?</p>
        <div className="admin-actions">
          <button type="button" disabled={busy} onClick={()=>void publish()}>{busy?'Queuing…':'Publish to channel'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={()=>{setReview(null);setError('')}}>Edit</button>
        </div>
      </div>:<button type="button" disabled={busy||invalidImage||!caption.trim()||!buttonLabel.trim()} onClick={()=>void reviewPost()}>{busy?'Preparing preview…':'Review post'}</button>}
    </section>
    <aside className={styles.preview} aria-label="Telegram channel preview">
      <h2>Telegram preview · {channelPostChat}</h2>
      <div className={styles.message}>
        {photo&&<img src={photo} alt="Auction photo"/>}
        <p>{preview.caption||'Your caption will appear here.'}</p>
        <span className={styles.channelPrimary}>{preview.buttonLabel||'Open LowWin'}</span>
        {preview.secondary!=='none'&&<span>{channelPostSecondaryLabel[preview.secondary]}</span>}
      </div>
      <p className={styles.help}>Opens {preview.destination==='auction'?`auction #${preview.auctionCode}`:'LowWin Home'}.</p>
      {review&&<a href={review.payload.miniAppUrl} target="_blank" rel="noopener noreferrer">Open button destination</a>}
    </aside>
  </div>;
}
