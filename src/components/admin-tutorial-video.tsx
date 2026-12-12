'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {TUTORIAL_VIDEO_LIMIT,TUTORIAL_VIDEO_TYPE} from '@/lib/tutorial-video-upload';
import {useAdminAccess} from './admin-shell';
import {ErrorNotice,useAdminRead} from './admin-ui';

type Settings={version:number;src:string|null};
const resource='tutorial-video';

export function AdminTutorialVideo(){
 const access=useAdminAccess();
 return access.permissions.includes('settings')?<TutorialVideoUpload identity={access.cacheIdentity??'isolated-admin-fixture'}/>:null;
}

function TutorialVideoUpload({identity}:{identity:string}){
 const query=useAdminRead<Settings>(resource),client=useQueryClient();
 const input=useRef<HTMLInputElement>(null),inFlight=useRef(false);
 const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<{file:File;url:string}|null>(null),[busy,setBusy]=useState(false);
 const [dimensions,setDimensions]=useState<{file:File;width:number;height:number}|null>(null);
 const [error,setError]=useState(''),[message,setMessage]=useState('');
 useEffect(()=>{
  if(!file){setPreview(null);return}
  const url=URL.createObjectURL(file);
  setPreview({file,url});
  return()=>URL.revokeObjectURL(url);
 },[file]);
 function choose(selected:File|undefined){
  setError('');setMessage('');setFile(null);setDimensions(null);
  if(!selected)return;
  if(!selected.name.toLowerCase().endsWith('.mp4')||selected.type&&selected.type!==TUTORIAL_VIDEO_TYPE){
   setError('Choose an MP4 video.');return;
  }
  if(!selected.size||selected.size>TUTORIAL_VIDEO_LIMIT){
   setError('Choose an MP4 video no larger than 8 MiB.');return;
  }
  setFile(selected);
 }
 const verifiedPortrait=!!dimensions&&dimensions.file===file&&dimensions.height>dimensions.width&&dimensions.width>0;
 async function publish(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!file||!query.data||!verifiedPortrait||inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');setMessage('');
  try{
   const response=await fetch('/api/admin/'+resource,{
    method:'POST',body:file,cache:'no-store',
    headers:{'Content-Type':TUTORIAL_VIDEO_TYPE,'x-lowwin-admin-workspace':identity,'x-tutorial-version':String(query.data.version)},
   });
   const result=await response.json().catch(()=>null);
   if(!response.ok||!result){
    if(response.status===409)query.reload();
    throw Error(response.status===413?'The server rejected the video size. Choose a smaller MP4.':result?.error??'Could not publish the tutorial video. Try again.');
   }
   const key=['admin',identity,resource];
   await client.cancelQueries({queryKey:key,exact:true});
   client.setQueryData<Settings>(key,result);
   setFile(null);
   if(input.current)input.current.value='';
   setMessage('Tutorial video published.');
  }catch(failure){setError(failure instanceof Error?failure.message:'Could not publish the tutorial video.')}
  finally{inFlight.current=false;setBusy(false)}
 }
 return <section className="admin-panel admin-tutorial-upload" aria-labelledby="tutorial-upload-title">
  <h2 id="tutorial-upload-title">How to Play video</h2>
  <p>This video plays in the customer guide on Home.</p>
  {query.data?.src&&<a href={query.data.src} target="_blank" rel="noreferrer">Watch the published video</a>}
  <ErrorNotice error={query.error} retry={query.reload}/>
  <form className="admin-form" onSubmit={publish}>
   <label>Choose portrait MP4 video
    <input ref={input} type="file" accept=".mp4,video/mp4" disabled={busy} onChange={event=>choose(event.target.files?.[0])}/>
   </label>
   <small>Portrait only, up to 8 MiB. Recommended: 9:16 (720 × 1280) with H.264.</small>
   {file&&preview?.file===file&&<video key={preview.url} src={preview.url} aria-label="Selected tutorial preview" controls playsInline preload="metadata"
    onLoadedMetadata={event=>{
     const {videoWidth:width,videoHeight:height}=event.currentTarget;
     setDimensions({file,width,height});
     setError(width>0&&height>width?'':'Choose a portrait video. The height must be greater than the width.');
    }}
    onError={()=>{setDimensions(null);setError('This video could not be previewed. Export it as an H.264 MP4 and try again.')}}/>}
   {verifiedPortrait&&<small role="status">{dimensions.width} × {dimensions.height} · Portrait</small>}
   <div className="admin-actions"><button type="submit" disabled={busy||query.fetching||!verifiedPortrait||!query.data}>{busy?'Publishing…':query.data?.src?'Publish replacement':'Publish video'}</button></div>
  </form>
  <ErrorNotice error={error} inline/>
  {message&&<p role="status">{message}</p>}
 </section>;
}
