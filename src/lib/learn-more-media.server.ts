import {stat} from 'node:fs/promises';
import {join} from 'node:path';
import {cache} from 'react';
import {resolveLearnMoreMedia} from './learn-more-media';
import {DEFAULT_TUTORIAL_VIDEO_PATH} from './tutorial-video-upload';

const hasBundledTutorial=cache(async()=>{
 const file=await stat(join(process.cwd(),'public',DEFAULT_TUTORIAL_VIDEO_PATH.slice(1))).catch(()=>null);
 return !!file?.isFile()&&file.size>0;
});

export async function publicTutorialMedia(saved?:Parameters<typeof resolveLearnMoreMedia>[0]){
 const poster=saved?.poster||process.env.LOWIN_HOW_TO_POSTER_PATH;
 const managed=resolveLearnMoreMedia({...saved,poster});
 if(managed)return managed;
 const configured=resolveLearnMoreMedia({
  youtube:process.env.LOWIN_YOUTUBE_URL,local:process.env.LOWIN_HOW_TO_VIDEO_PATH,poster,
 });
 if(configured)return configured;
 return await hasBundledTutorial()?resolveLearnMoreMedia({local:DEFAULT_TUTORIAL_VIDEO_PATH,poster}):null;
}
