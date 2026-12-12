import {db} from '@/lib/db';
import {privateError,privateHeaders,requireUser} from '@/modules/auth/private-api';
import {contactBotId,decryptPhone,normalizePhone} from '@/modules/auth/own-contact';

export const runtime='nodejs';

/** Return only this signed-in user's still-verified Telegram contact on demand. */
export async function GET(request:Request){
 try{
  const userId=await requireUser(request);
  const botId=contactBotId();
  const contact=await db.telegramOwnContact.findUnique({
   where:{userId},
   select:{phoneCipher:true,botId:true,telegramId:true,revokedAt:true,user:{select:{telegramId:true}}},
  });
  if(!contact?.phoneCipher||contact.botId!==botId||contact.revokedAt||!contact.user||contact.telegramId!==contact.user.telegramId){
   return Response.json({userId,phone:null},{headers:privateHeaders});
  }
  return Response.json({userId,phone:normalizePhone(decryptPhone(contact.phoneCipher,contact.botId))},{headers:privateHeaders});
 }catch(error){
  return privateError(error);
 }
}
