import {z} from 'zod';
import {db} from '@/lib/db';
import {databaseErrorSummary} from '@/lib/database-error';
import {adminHeaders} from '@/modules/admin/boundary';
import {AdminError} from '@/modules/admin/errors';
import {
  channelPostHistory,deleteChannelPost,loadChannelAuction,previewChannelPost,queueChannelPost,requireChannelPostAdmin,resendChannelPost,retryChannelPost,
} from '@/modules/admin/channel-posts';
import {PrivateApiError,requireMutationOrigin,smallJson} from '@/modules/auth/private-api';

export const runtime='nodejs';
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:adminHeaders});
const command=z.object({action:z.enum(['preview','publish','retry','delete','resend']),input:z.unknown()}).strict();

function failure(error:unknown){
  if(error instanceof AdminError)return json({error:error.message,code:error.code},error.status);
  if(error instanceof PrivateApiError)return json({error:error.message},error.status);
  if(error instanceof z.ZodError||error instanceof SyntaxError)return json({error:'Check the auction number, caption and button settings.'},422);
  console.error('admin_channel_post_error',databaseErrorSummary(error));
  return json({error:'Channel posts are temporarily unavailable. Try again.'},503);
}

export async function GET(request:Request){
  try{
    await requireChannelPostAdmin(db,request.headers);
    const params=new URL(request.url).searchParams;
    const auction=params.get('auction');
    if(auction!==null)return json(await loadChannelAuction(db,auction));
    const page=z.coerce.number().int().min(1).max(1000).parse(params.get('page')??1);
    return json(await channelPostHistory(db,page));
  }catch(error){return failure(error)}
}

export async function POST(request:Request){
  try{
    requireMutationOrigin(request);
    await requireChannelPostAdmin(db,request.headers);
    const {action,input}=command.parse(await smallJson(request));
    if(action==='preview')return json(await previewChannelPost(db,input));
    if(action==='publish')return json(await queueChannelPost(db,request.headers,input),202);
    if(action==='retry')return json(await retryChannelPost(db,request.headers,input),202);
    if(action==='delete')return json(await deleteChannelPost(db,request.headers,input),202);
    return json(await resendChannelPost(db,request.headers,input),202);
  }catch(error){return failure(error)}
}
