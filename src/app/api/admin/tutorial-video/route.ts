import {adminHeaders} from '@/modules/admin/boundary';
import {AdminError} from '@/modules/admin/errors';
import {publishTutorialVideo,readTutorialVideoSettings} from '@/modules/admin/tutorial-video';
import {PrivateApiError,requireMutationOrigin} from '@/modules/auth/private-api';
import {RequestBodyError} from '@/lib/request-body';
import {databaseErrorSummary} from '@/lib/database-error';

export const runtime='nodejs';

function failure(error:unknown){
 if(error instanceof AdminError||error instanceof PrivateApiError||error instanceof RequestBodyError){
  return Response.json({error:error.message},{status:error.status,headers:adminHeaders});
 }
 const {code,kind}=databaseErrorSummary(error);
 console.error('tutorial_video_admin_failed',{code,kind});
 return Response.json({error:'The video settings are temporarily unavailable.'},{status:503,headers:adminHeaders});
}

export async function GET(request:Request){
 try{return Response.json(await readTutorialVideoSettings(request.headers),{headers:adminHeaders})}
 catch(error){return failure(error)}
}

export async function POST(request:Request){
 try{
  requireMutationOrigin(request);
  return Response.json(await publishTutorialVideo(request),{status:201,headers:adminHeaders});
 }catch(error){return failure(error)}
}
