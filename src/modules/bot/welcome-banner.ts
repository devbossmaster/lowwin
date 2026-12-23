import {GrammyError,InputFile,type Api} from 'grammy';
import type {InlineKeyboardMarkup,ReplyKeyboardMarkup} from 'grammy/types';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {LOWWIN_CHRISTMAS_HERO_SRC} from '@/lib/brand';
import {defaultHomeCopy} from '@/components/home-copy';

type Language='en'|'am';
let artwork:Promise<Buffer>|undefined;
const banners=new Map<Language,Promise<Buffer>>();
type WelcomeApi=Pick<Api,'sendPhoto'|'sendMessage'>;
const telegramPhotos=new WeakMap<WelcomeApi,Map<Language,string>>();
const fontfile=resolve('public/fonts/NotoSansEthiopic-Bold.ttf');

// The public artwork path is versioned. Bump the layout version if rendering changes.
export const welcomePhotoKey=createHash('sha256').update(JSON.stringify([
 'welcome-am-v2',LOWWIN_CHRISTMAS_HERO_SRC,defaultHomeCopy.headlineAm,defaultHomeCopy.leadAm,
])).digest('hex');

async function renderWelcomeBanner(bytes:Buffer,language:Language){
 const {default:sharp}=await import('sharp');
 const {data,info}=await sharp(bytes).rotate().resize(1200).raw().toBuffer({resolveWithObject:true});
 const headline=(language==='am'?defaultHomeCopy.headlineAm:defaultHomeCopy.headline).replace(/([.።]) /,'$1\n');
 const lead=language==='am'?defaultHomeCopy.leadAm:defaultHomeCopy.lead.replace(' bid','\nbid');
 const typeface=language==='am'?{font:'Noto Sans Ethiopic Bold',fontfile}:{font:'sans-serif Bold'};
 const renderText=(copy:string,color:string,size:number)=>sharp({text:{
  ...typeface,text:`<span foreground="${color}">${copy}</span>`,font:`${typeface.font} ${size}`,width:380,rgba:true,
 }}).png().toBuffer({resolveWithObject:true});
 const [title,subtitle]=await Promise.all([renderText(headline,'#FFF9F1',57),renderText(lead,'#FFF4DA',33)]);
 const stroke=7;
 const opacity=await sharp(title.data).extractChannel('alpha').toColourspace('b-w').png().toBuffer();
 const mask=await sharp(opacity).extend({top:stroke,bottom:stroke,left:stroke,right:stroke,background:'#000000'}).png().toBuffer();
 const {data:alpha,info:dimensions}=await sharp(mask).erode(stroke-1).toColourspace('b-w').raw().toBuffer({resolveWithObject:true});
 const {width,height}=dimensions;
 const tinted=(background:string)=>sharp({create:{width,height,channels:3,background}})
  .joinChannel(alpha,{raw:{width,height,channels:1}}).png().toBuffer();
 const [outline,shadow]=await Promise.all([tinted('#C4134E'),tinted('#770626')]);
 const gap=27,left=48,top=Math.floor((info.height-title.info.height-subtitle.info.height-gap)/2)+10;
 const overlays=[
  {input:shadow,left:left-stroke,top:top-stroke+9},
  {input:outline,left:left-stroke,top:top-stroke},
  {input:title.data,left,top},
  {input:subtitle.data,left,top:top+title.info.height+gap},
 ];
 return sharp(data,{raw:{width:info.width,height:info.height,channels:info.channels}}).composite(overlays).jpeg({quality:85,mozjpeg:true}).toBuffer();
}

export function getWelcomeBanner(language:Language){
 let banner=banners.get(language);
 if(!banner){
  artwork??=readFile(resolve('public'+LOWWIN_CHRISTMAS_HERO_SRC)).catch(error=>{artwork=undefined;throw error});
  banner=artwork.then(bytes=>renderWelcomeBanner(bytes,language)).catch(error=>{banners.delete(language);throw error});
  banners.set(language,banner);
 }
 return banner;
}
export async function sendWelcomeBanner(api:WelcomeApi,chatId:string|number,caption:string,reply_markup:InlineKeyboardMarkup|ReplyKeyboardMarkup,language:Language='am',savedPhoto?:string|null){
 let photos=telegramPhotos.get(api);
 if(!photos){photos=new Map();telegramPhotos.set(api,photos)}
 const cachedPhoto=photos.get(language)??savedPhoto;
 if(cachedPhoto){
  try{await api.sendPhoto(chatId,cachedPhoto,{caption,reply_markup});return}
  catch(error){
   if(!(error instanceof GrammyError&&error.error_code===400))throw error;
   if(photos.get(language)===cachedPhoto)photos.delete(language);
  }
 }
 let photo:Buffer;
 try{photo=await getWelcomeBanner(language)}catch{await api.sendMessage(chatId,caption,{reply_markup});return}
 try{
  const message=await api.sendPhoto(chatId,new InputFile(photo,'lowwin-welcome.jpg'),{caption,reply_markup});
  const fileId=message.photo?.at(-1)?.file_id;
  if(fileId&&fileId.length<=512){
   photos.set(language,fileId);
   return fileId;
  }
 }
 catch(error){
  // A rejected photo has not delivered a message. Transport/permission errors
  // remain retryable through the existing durable bot-update handling.
  if(!(error instanceof GrammyError&&error.error_code===400))throw error;
  await api.sendMessage(chatId,caption,{reply_markup});
 }
}
