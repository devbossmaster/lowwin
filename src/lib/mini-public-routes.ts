import {DEFAULT_TUTORIAL_VIDEO_PATH} from './tutorial-video-upload';

/** Home is the only public customer page. Its data feeds return preview DTOs. */
export function isPublicMiniPage(path:string){
 return path==='/';
}
export function isPublicMiniRead(path:string,method='GET'){
 if(method!=='GET'&&method!=='HEAD')return false;
 if(/^\/api\/brand\/auction-photo\/[1-9]\d{0,9}-[a-f0-9]{20}\.jpg$/.test(path))return true;
 return [DEFAULT_TUTORIAL_VIDEO_PATH,'/api/catalog/auctions','/api/catalog/categories','/api/catalog/activity','/api/results/recent-winners',
  '/api/brand/welcome-banner/en.jpg','/api/brand/welcome-banner/am.jpg'].includes(path);
}
/** Retained compatibility export: customer pages no longer bypass server auth. */
export function isMiniAccountShell(_path:string){return false}
