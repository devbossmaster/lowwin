import {shareableAuction} from '@/modules/auctions/telegram-share';

export const runtime='nodejs';

export async function GET(_request:Request,{params}:{params:Promise<{image:string}>}){
 const {image}=await params;
 const code=/^([1-9]\d{0,9})-[a-f0-9]{20}\.jpg$/.exec(image)?.[1];
 const card=code&&await shareableAuction(code,image);
 if(!card)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 return new Response(Uint8Array.from(card.jpeg),{headers:{
  'Content-Type':'image/jpeg','Content-Length':String(card.jpeg.byteLength),
  'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=60',
 }});
}
