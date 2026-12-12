import type {Prisma} from '@prisma/client';
import {db} from '@/lib/db';
import {mp4VideoDimensions} from '@/lib/mp4-video-dimensions';
import {readRequestBytes} from '@/lib/request-body';
import {TUTORIAL_VIDEO_LIMIT,TUTORIAL_VIDEO_TYPE,tutorialVideoPath} from '@/lib/tutorial-video-upload';
import {clearPublicDataCache} from '@/modules/cache/public-data';
import {requireAdmin} from './boundary';
import {experienceSchema} from './content-schema';
import {AdminError} from './errors';

function readExperience(body:Prisma.JsonValue|undefined){
 const raw=body&&typeof body==='object'&&!Array.isArray(body)?body:{};
 const experience=experienceSchema.safeParse(raw.managedExperience);
 if(!experience.success&&raw.managedExperience!==undefined){
  throw new AdminError(409,'The saved Home guide settings could not be read.');
 }
 return {raw,experience:experience.success?experience.data:experienceSchema.parse({video:{},socials:[]})};
}

export async function readTutorialVideoSettings(headers:Headers){
 await requireAdmin(db,headers,{permission:'settings'});
 const home=await db.siteContent.findUnique({where:{id:'home'},select:{body:true,version:true}});
 const {experience}=readExperience(home?.body);
 const id=experience.video.uploadedId;
 return {version:home?.version??0,src:id?tutorialVideoPath(id):null};
}

export async function publishTutorialVideo(request:Request){
 await requireAdmin(db,request.headers,{permission:'settings'});
 const expectedVersion=request.headers.get('x-tutorial-version')??'';
 if(!/^\d{1,10}$/.test(expectedVersion))throw new AdminError(422,'Reload the guide settings before publishing.');
 if(request.headers.get('content-type')!==TUTORIAL_VIDEO_TYPE)throw new AdminError(415,'Choose an MP4 video.');
 const bytes=Buffer.from(await readRequestBytes(request,TUTORIAL_VIDEO_LIMIT,90000));
 const dimensions=mp4VideoDimensions(bytes);
 if(!dimensions)throw new AdminError(422,'No video track could be read. Export the tutorial as a portrait MP4 and try again.');
 if(dimensions.height<=dimensions.width)throw new AdminError(422,'Choose a portrait video. The height must be greater than the width.');
 const result=await db.$transaction(async tx=>{
  const actor=await requireAdmin(tx,request.headers,{permission:'settings',lock:true});
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin:content',0))`;
  const current=await tx.siteContent.findUnique({where:{id:'home'}});
  const version=current?.version??0;
  if(Number(expectedVersion)!==version)throw new AdminError(409,'The guide settings changed. Refresh this section before publishing.');
  const {raw,experience}=readExperience(current?.body);
  const asset=await tx.managedMedia.create({
   data:{bytes,mime:TUTORIAL_VIDEO_TYPE,purpose:'TUTORIAL_VIDEO',sourceType:'SUPPLIED',sourceCredit:'Lowwin tutorial upload'},
   select:{id:true},
  });
  const body={...raw,managedExperience:{...experience,video:{...experience.video,uploadedId:asset.id}}};
  const saved=await tx.siteContent.upsert({
   where:{id:'home'},
   create:{id:'home',body},
   update:{body,version:{increment:1}},
   select:{version:true},
  });
  await tx.adminAudit.create({data:{
   actorId:actor.id,action:'TUTORIAL_VIDEO_PUBLISH',target:asset.id,
   details:{version:saved.version,previousVideoId:experience.video.uploadedId??null,bytes:bytes.length,...dimensions},
  }});
  return {version:saved.version,src:tutorialVideoPath(asset.id)};
 },{timeout:20000});
 await clearPublicDataCache().catch(()=>{});
 return result;
}
