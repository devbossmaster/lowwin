import {lowwinBanner} from './brand';
import {tutorialVideoId,tutorialVideoPath} from './tutorial-video-upload';
export type LearnMoreMedia={kind:'youtube';id:string;poster:string}|{kind:'local';src:string;poster:string};
export function resolveLearnMoreMedia(input:{youtube?:string;local?:string;poster?:string;uploadedId?:string}):LearnMoreMedia|null{
 const poster=lowwinBanner('am',input.poster&&/^\/(?:images\/[A-Za-z0-9/_-]+\.(?:webp|png|jpe?g)|api\/media\/[a-f0-9-]{36})$/.test(input.poster)?input.poster:null);
 if(input.uploadedId&&tutorialVideoId.test(input.uploadedId))return {kind:'local',src:tutorialVideoPath(input.uploadedId),poster};
 if(input.local&&/^\/videos\/[A-Za-z0-9/_-]+\.(?:mp4|webm)$/.test(input.local))return {kind:'local',src:input.local,poster};
 if(!input.youtube)return null;
 try{const url=new URL(input.youtube);if(url.protocol!=='https:'||url.username||url.password)return null;const id=url.hostname==='youtu.be'?url.pathname.slice(1):['youtube.com','www.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(url.hostname)?url.searchParams.get('v')??url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})$/)?.[1]:null;return id&&/^[A-Za-z0-9_-]{11}$/.test(id)?{kind:'youtube',id,poster}:null}catch{return null}
}
