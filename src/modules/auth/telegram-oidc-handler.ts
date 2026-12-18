import {createAuth} from './server';
import {browserLoginConfig,telegramLoginSettings,telegramLoginRequestOrigin,telegramLoginDestination,telegramLoginFailure,TELEGRAM_LOGIN_PROVIDER,TELEGRAM_BROWSER_RESTORE_COOKIE} from './telegram-login';
import {failedTelegramAuthPhase,measureTelegramAuth,timedTelegramAuthResponse} from './telegram-timing';
import {databaseErrorSummary} from '@/lib/database-error';
import {REFERRAL_BOT_RECOVERY_PARAMETER,WEBSITE_REFERRAL_PARAMETER} from '@/lib/referral-invite';
import {WEBSITE_REFERRAL_COOKIE} from '../referrals/website-cookie';
import {withTelegramReferralFallback} from './telegram-oidc-referral';

const headers={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
/** HTTP boundary only: protocol state, PKCE, JWT validation and cookies belong
 * to the installed Telegram plugin and Better Auth's standard social routes. */
export function handleTelegramOIDC(request:Request,path:string){
 const callback=path==='/callback/'+TELEGRAM_LOGIN_PROVIDER;
 return timedTelegramAuthResponse(()=>handleTelegramOIDCRequest(request,path)).catch(error=>{
  const summary=databaseErrorSummary(error),settings=telegramLoginSettings();
  console.warn('telegram_login_unavailable',{stage:failedTelegramAuthPhase()??(callback?'callback_boundary':'start_boundary'),provider:TELEGRAM_LOGIN_PROVIDER,code:summary.code,kind:summary.kind,...(summary.sqlState?{sqlState:summary.sqlState}:{}),...(summary.reason?{reason:summary.reason}:{})});
  return callback&&settings?loginError(settings.origin,'unavailable'):Response.json({error:'Telegram sign-in is temporarily unavailable.'},{status:503,headers});
 });
}
async function handleTelegramOIDCRequest(request:Request,path:string){
 if(path==='/telegram/config')return Response.json(browserLoginConfig(),{headers});
 const settings=telegramLoginSettings();
 if(!settings)return Response.json({error:'Telegram sign-in is not configured.'},{status:503,headers});
 if(!telegramLoginRequestOrigin(request,settings.origin))return Response.json({error:'Invalid login request.'},{status:400,headers});
 const callback=path==='/callback/'+TELEGRAM_LOGIN_PROVIDER;
 const secure=settings.origin.startsWith('https:');
 const cookiePrefix=`${secure?'__Secure-':''}better-auth.`;
 const dontRememberCookie=`${cookiePrefix}dont_remember`;
 let clearDontRemember=false;
 if(!callback){
  if(request.method!=='POST'||request.headers.get('origin')!==settings.origin)return Response.json({error:'Invalid origin.'},{status:403,headers});
  let body:Record<string,unknown>;
  try{body=await request.json()}catch{return Response.json({error:'Invalid login request.'},{status:400,headers})}
  if(!body||typeof body!=='object'||Array.isArray(body))return Response.json({error:'Invalid login request.'},{status:400,headers});
  const suppliedDestination=telegramLoginDestination(body.callbackURL??'/',settings.origin);
  if(body.provider!==TELEGRAM_LOGIN_PROVIDER||!suppliedDestination||Object.keys(body).some(key=>!['provider','callbackURL','errorCallbackURL','newUserCallbackURL','disableRedirect'].includes(key)))return Response.json({error:'Invalid login request.'},{status:400,headers});
  const destinationUrl=new URL(suppliedDestination,settings.origin);
  for(const parameter of [WEBSITE_REFERRAL_PARAMETER,REFERRAL_BOT_RECOVERY_PARAMETER])if(destinationUrl.searchParams.has(parameter))destinationUrl.searchParams.delete(parameter);
  const destination=destinationUrl.pathname+destinationUrl.search+destinationUrl.hash;
  const errorUrl=new URL('/',settings.origin);errorUrl.searchParams.set('login','1');errorUrl.searchParams.set('next',destination);
  const proposed=telegramLoginDestination(body.errorCallbackURL,settings.origin);
  if(proposed){const lang=new URL(proposed,settings.origin).searchParams.get('lang');if(lang==='en'||lang==='am')errorUrl.searchParams.set('lang',lang)}
  const normalized={provider:TELEGRAM_LOGIN_PROVIDER,callbackURL:settings.origin+destination,newUserCallbackURL:settings.origin+destination,errorCallbackURL:errorUrl.href,disableRedirect:true};
  request=new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify(normalized)});
 }else{
  const query=new URL(request.url).searchParams;
  if(request.method!=='GET'||query.getAll('state').length!==1||query.getAll('code').length>1||query.getAll('error').length>1)return loginError(settings.origin,'invalid');
  // Staff password login uses a session-only preference. A new Telegram web
  // login must get its own one-hour cookie even in the same browser.
  const cookies=request.headers.get('cookie')?.split(';')??[];
  const loginCookies=cookies.filter(value=>!value.trimStart().startsWith(`${dontRememberCookie}=`));
  clearDontRemember=loginCookies.length!==cookies.length;
  if(clearDontRemember){
   const requestHeaders=new Headers(request.headers);requestHeaders.set('cookie',loginCookies.join(';'));
   request=new Request(request.url,{method:request.method,headers:requestHeaders,signal:request.signal,redirect:request.redirect});
  }
 }
 try{
  const authenticate=()=>measureTelegramAuth(callback?'oidc_callback':'oidc_start',()=>createAuth().handler(request));
  const {result:response,referral}=callback?await withTelegramReferralFallback(authenticate):{result:await authenticate(),referral:null};
  const output=new Headers(response.headers);
  for(const [key,value]of Object.entries(headers))output.set(key,value);
  if(callback)return measureTelegramAuth('oidc_redirect',async()=>{
   const location=response.headers.get('location');
   if(!location){
    let code:string|null=null;
    try{const error=await response.json() as {code?:unknown};if(typeof error.code==='string')code=error.code}catch{}
    const failure=telegramLoginFailure(code);
    return loginError(settings.origin,failure,output,undefined,null,failure==='contact_required'?referral:null);
   }
   if(response.status>=500)return loginError(settings.origin,'unavailable',output);
   const target=new URL(location,settings.origin);
   if(target.origin!==settings.origin)return loginError(settings.origin,'invalid',output);
   if(target.searchParams.has('error')){
    const next=telegramLoginDestination(target.searchParams.get('next'),settings.origin)??'/';
    const code=telegramLoginFailure(target.searchParams.get('error'));
    return loginError(settings.origin,code,output,next,target.searchParams.get('lang'),code==='contact_required'?referral:null);
   }
   if(!telegramLoginDestination(target.href,settings.origin))return loginError(settings.origin,'invalid',output);
   const sessionCookiePrefix=`${cookiePrefix}session_token=`;
   const sessionCookie=output.getSetCookie().filter(value=>value.startsWith(sessionCookiePrefix)).at(-1);
   // The marker chooses the initial rendering path. It carries no account data
   // and the destination still verifies the signed session cookie on the server.
   if(sessionCookie?.slice(sessionCookiePrefix.length).split(';',1)[0]&&!/;\s*max-age=0(?:;|$)/i.test(sessionCookie)){
    if(clearDontRemember)output.append('Set-Cookie',`${dontRememberCookie}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure?'; Secure':''}`);
    output.append('Set-Cookie',`${TELEGRAM_BROWSER_RESTORE_COOKIE}=1; Path=/; Max-Age=300; HttpOnly; SameSite=Lax${secure?'; Secure':''}`);
    if(request.headers.get('cookie')?.includes(`${WEBSITE_REFERRAL_COOKIE}=`))output.append('Set-Cookie',`${WEBSITE_REFERRAL_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure?'; Secure':''}`);
   }
   return new Response(null,{status:303,headers:output});
  });
  if(!response.ok)return Response.json({error:'Telegram sign-in is temporarily unavailable.'},{status:response.status===429?429:503,headers:output});
  const result=await response.json() as {url?:unknown};
  if(typeof result.url!=='string'||new URL(result.url).origin!=='https://oauth.telegram.org'||new URL(result.url).pathname!=='/auth')throw Error('Unexpected authorization destination');
  return Response.json({url:result.url,redirect:true},{headers:output});
 }catch(error){
  const summary=databaseErrorSummary(error);
  console.warn('telegram_login_unavailable',{stage:failedTelegramAuthPhase()??(callback?'callback':'start'),provider:TELEGRAM_LOGIN_PROVIDER,code:summary.code,kind:summary.kind,...(summary.sqlState?{sqlState:summary.sqlState}:{}),...(summary.reason?{reason:summary.reason}:{})});
  return callback?loginError(settings.origin,'unavailable'):Response.json({error:'Telegram sign-in is temporarily unavailable.'},{status:503,headers});
 }
}
function loginError(origin:string,code:string,existing?:Headers,next='/',language:string|null=null,referral:string|null=null){
 const target=new URL('/',origin);target.searchParams.set('telegramLoginError',code);target.searchParams.set('next',next);if(language==='am'||language==='en')target.searchParams.set('lang',language);
 if(referral)target.searchParams.set(REFERRAL_BOT_RECOVERY_PARAMETER,referral);
 const output=new Headers(existing);for(const [key,value]of Object.entries(headers))output.set(key,value);output.set('Location',target.href);
 return new Response(null,{status:303,headers:output});
}
