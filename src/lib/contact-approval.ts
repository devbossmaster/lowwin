export const CONTACT_APPROVAL_TIMEOUT_MS=30_000;

type ContactCheck = 'verified'|'pending'|'reopen'|'unavailable'|'invalid'|'limited';

/** A native approval is consent only. Check the bot's saved proof for this launch. */
export async function checkSharedContact(initData:string,request:AbortController):Promise<ContactCheck>{
 const timeout=setTimeout(()=>request.abort(),6000);
 try{
  const response=await fetch('/api/onboarding/contact',{
   method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({initData}),signal:request.signal,
  });
  if(response.status===401||response.status===403)return 'reopen';
  if(response.status===429)return 'limited';
  if(response.status===408||response.status>=500)return 'unavailable';
  if(!response.ok)return 'invalid';
  const result=await response.json();
  if(result?.verified===true)return 'verified';
  return result?.verified===false?'pending':'unavailable';
 }catch{
  return 'unavailable';
 }finally{clearTimeout(timeout)}
}

// Telegram may never answer its native contact popup. A late or duplicate
// callback must not restart a cancelled, retried or expired contact attempt.
export function watchContactApproval(onResult:(shared:boolean)=>void,onTimeout:()=>void){
 let pending=true;
 const timer=setTimeout(()=>{if(!pending)return;pending=false;onTimeout()},CONTACT_APPROVAL_TIMEOUT_MS);
 return {
  respond(shared:boolean){if(!pending)return;pending=false;clearTimeout(timer);onResult(shared)},
  cancel(){pending=false;clearTimeout(timer)},
 };
}
