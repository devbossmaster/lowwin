import {getWelcomeBanner} from '@/modules/bot/welcome-banner';

export const runtime='nodejs';

export async function GET(_request:Request,{params}:{params:Promise<{image:string}>}){
 const {image}=await params;
 const language=image==='am.jpg'?'am':image==='en.jpg'?'en':null;
 if(!language)return new Response(null,{status:404});
 const jpeg=await getWelcomeBanner(language);
 return new Response(Uint8Array.from(jpeg),{headers:{
  'Content-Type':'image/jpeg',
  'Cache-Control':'public, max-age=86400, stale-while-revalidate=86400',
 }});
}
