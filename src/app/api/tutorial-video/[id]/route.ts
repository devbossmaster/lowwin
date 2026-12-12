import {Prisma} from '@prisma/client';
import {db} from '@/lib/db';
import {TUTORIAL_VIDEO_TYPE,tutorialVideoId} from '@/lib/tutorial-video-upload';

export const runtime='nodejs';

function readRange(header:string,size:number){
 const match=/^bytes=(\d*)-(\d*)$/.exec(header);
 if(!match||(!match[1]&&!match[2]))return null;
 if(!match[1]){
  const tail=Number(match[2]);
  return Number.isSafeInteger(tail)&&tail>0?{start:Math.max(0,size-tail),end:size-1}:null;
 }
 const start=Number(match[1]),end=match[2]?Number(match[2]):size-1;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start)return null;
 return {start,end:Math.min(end,size-1)};
}

type Params={params:Promise<{id:string}>};
async function serve(request:Request,{params}:Params){
 const {id}=await params;
 const unavailable=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 if(!tutorialVideoId.test(id))return unavailable(404);
 try{return await db.$transaction(async tx=>{
  const [published]=await tx.$queryRaw<{size:number}[]>`
   SELECT octet_length(m.bytes)::int AS size FROM "ManagedMedia" m JOIN "SiteContent" c ON c.id='home'
   WHERE m.id=${id} AND m.purpose='TUTORIAL_VIDEO' AND m.mime=${TUTORIAL_VIDEO_TYPE}
     AND c.body #>> '{managedExperience,video,uploadedId}' = m.id
  `;
  if(!published)return unavailable(404);
  const size=published.size,rangeHeader=request.headers.get('range');
  const headers=new Headers({
   'Content-Type':TUTORIAL_VIDEO_TYPE,'Content-Disposition':'inline','X-Content-Type-Options':'nosniff',
   'Accept-Ranges':'bytes','Cache-Control':'public, no-cache',
  });
  const range=rangeHeader?readRange(rangeHeader,size):{start:0,end:size-1};
  if(!range){
   headers.set('Content-Range',`bytes */${size}`);
   return new Response(null,{status:416,headers});
  }
  const length=range.end-range.start+1,status=rangeHeader?206:200;
  headers.set('Content-Length',String(length));
  if(rangeHeader)headers.set('Content-Range',`bytes ${range.start}-${range.end}/${size}`);
  if(request.method==='HEAD')return new Response(null,{status,headers});
  const [asset]=await tx.$queryRaw<{bytes:Uint8Array}[]>`
   SELECT substring(bytes FROM ${range.start+1}::int FOR ${length}::int) AS bytes
   FROM "ManagedMedia" WHERE id=${id}
  `;
  return new Response(Uint8Array.from(asset.bytes),{status,headers});
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead})}
 catch{return unavailable(503)}
}

export const GET=serve;
export const HEAD=serve;
