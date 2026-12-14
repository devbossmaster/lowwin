import {getMiniSession} from './mini-access';
import {PrivateApiError,requireMutationOrigin} from './private-api';

/** Telegram binds prepared messages to the signed Mini App user. */
export async function requireTelegramShareOwner(request:Request){
 requireMutationOrigin(request);
 const session=await getMiniSession(request.headers);
 if(!session)throw new PrivateApiError(401,'Sign in through Telegram.');
 if(session.session.telegramAuthSource!=='MINI_APP'||!session.telegramId||session.session.telegramLaunchId!==session.telegramId)throw new PrivateApiError(403,'Open LowWin in Telegram to prepare a chat message.');
 const telegramId=Number(session.telegramId);
 if(!Number.isSafeInteger(telegramId)||telegramId<1)throw new PrivateApiError(403,'Telegram account unavailable.');
 return {telegramId,userId:session.user.id};
}
