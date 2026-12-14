import type {Prisma} from '@prisma/client';
import {InputFile} from 'grammy';
import {existsSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import sharp from 'sharp';
import {auctionNotificationImagePath} from './campaigns';
import {telegramPhotoFrame} from './telegram-photo-frame';

const photos=new Map<string,Promise<Buffer|null>>();
/** Reuse the displayed product's JPEG for Telegram uploads and share cards.
 * Never use private winner photos, video uploads or a generic banner. */
export async function auctionPhotoJpeg(tx:Prisma.TransactionClient,path:string){
 if(auctionNotificationImagePath({images:[{path}]})!==path)return null;
 const mediaId=/^\/api\/media\/([^/]+)$/.exec(path)?.[1];
 const localPath=mediaId?null:resolve('public','.'+path);
 if(localPath&&(!existsSync(localPath)||!statSync(localPath).isFile()))return null;
 const key=mediaId?'media:'+mediaId:`${localPath}:${statSync(localPath!).mtimeMs}`;
 let pending=photos.get(key);
 if(!pending){
  pending=(async()=>{
   const media=mediaId?await tx.managedMedia.findUnique({where:{id:mediaId,purpose:'CATALOG'},select:{bytes:true}}):null;
   if(mediaId&&!media)return null;
   try{return (await telegramPhotoFrame(sharp(media?Buffer.from(media.bytes):localPath!,{limitInputPixels:32_000_000}).rotate().resize({width:1840,height:1840,fit:'inside',withoutEnlargement:true}).jpeg({quality:88}))).data}
   catch{return null}
  })();
  if(photos.size>=10)photos.delete(photos.keys().next().value!);
  photos.set(key,pending);
 }
 const photo=await pending;if(!photo){photos.delete(key);return null}
 return photo;
}
export async function auctionPhoto(tx:Prisma.TransactionClient,path:string){
 const photo=await auctionPhotoJpeg(tx,path);
 return photo?new InputFile(photo,'auction.jpg'):null;
}
