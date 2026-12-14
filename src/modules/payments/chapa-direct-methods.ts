import {z} from 'zod';
import {ChapaError,chapaAvailability,chapaTransport,type ChapaTransport} from './chapa-provider';
export const directMethodOrder=['telebirr','mpesa','cbebirr'] as const;
const amount=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const schema=z.object({status:z.literal('success'),data:z.array(z.object({name:z.string().min(1).max(120),slug:z.string().regex(/^[a-z0-9_-]{1,80}$/),can_process_payments:z.boolean(),can_process_direct_charge:z.boolean(),supported_currencies:z.record(z.string(),z.object({default_min:amount.optional(),default_max:amount.optional(),countries:z.record(z.string(),z.object({is_enabled:z.boolean(),min_amount:amount.optional(),max_amount:amount.optional()}))}))})).max(100)});
export type DirectMethod={slug:string;name:string;minimumCents:string;maximumCents:string;minAmountCents:string;maxAmountCents:string};
export function parseDirectMethods(raw:unknown,allowEbirr=false):DirectMethod[]|null{const p=schema.safeParse(raw);if(!p.success)return null;const order:string[]=[...directMethodOrder,...(allowEbirr?['ebirr']:[])],result:DirectMethod[]=[];for(const slug of order){const m=p.data.data.find(item=>item.slug===slug);if(!m?.can_process_payments||!m.can_process_direct_charge)continue;const currency=m.supported_currencies.ETB,country=currency?.countries.ET,min=country?.min_amount??currency?.default_min,max=country?.max_amount??currency?.default_max;if(!country?.is_enabled||min===undefined||max===undefined||max<Math.max(100,min))continue;result.push({slug:m.slug,name:m.name,minimumCents:String(Math.max(100,min)),maximumCents:String(max),minAmountCents:String(Math.max(100,min)),maxAmountCents:String(max)})}return result}
const backgroundRefreshCooldownMs=10000;
const catalogLifetimeMs=300000;
const refreshLeadMs=60000;
export function createDirectMethodCatalog(transport:ChapaTransport=chapaTransport,{keepWarm=false}={}){
 type Pending={key:string;promise:Promise<DirectMethod[]>};
 type CatalogEntry={key:string;until:number;methods:DirectMethod[];refreshAfter:number};
 let cached:CatalogEntry|null=null,pending:Pending|null=null;
 let warmAttempt:{key:string;until:number}|null=null;
 let recentUseUntil=0,refreshTimer:ReturnType<typeof setTimeout>|undefined;
 const configuration=()=>{const health=chapaAvailability(),allowEbirr=process.env.CHAPA_DIRECT_EBIRR_ENABLED==='true';return {enabled:health.enabled,allowEbirr,key:`${health.mode}:${health.credentialFingerprint}:${allowEbirr}`}};
 const stillCurrent=(key:string)=>{const current=configuration();if(!current.enabled||current.key!==key)throw new ChapaError(503,'CONFIGURATION_CHANGED','Payment configuration changed. Reload payment methods before paying.')};
 async function refresh(config:ReturnType<typeof configuration>){
  if(pending?.key===config.key)return pending.promise;
  const promise=transport.methods().then(raw=>{
   // Bind capabilities to the initiating configuration and the current flight.
   const found=parseDirectMethods(raw,config.allowEbirr);
   if(!found)throw new ChapaError(503,'METHODS_UNAVAILABLE','Payment methods could not be confirmed. Try again.');
   stillCurrent(config.key);
   if(pending===request){
    cached={key:config.key,until:Date.now()+catalogLifetimeMs,methods:found,refreshAfter:0};
    clearTimeout(refreshTimer);refreshTimer=undefined;
    scheduleRefresh(config,cached);
   }
   return found;
  }).finally(()=>{if(pending===request)pending=null});
  const request={key:config.key,promise};
  pending=request;
  return promise;
 }
 function refreshInBackground(config:ReturnType<typeof configuration>,entry:CatalogEntry){
  if(pending?.key===config.key||Date.now()<entry.refreshAfter)return;
  entry.refreshAfter=Infinity;
  void refresh(config).catch(()=>{
   if(cached===entry){entry.refreshAfter=Date.now()+backgroundRefreshCooldownMs;scheduleRefresh(config,entry)}
  });
 }
 // Keep the live web process warm while it is handling checkouts. The timer
 // only fetches capabilities. An outage never extends the last valid entry.
 function scheduleRefresh(config:ReturnType<typeof configuration>,entry:CatalogEntry){
  if(!keepWarm||refreshTimer)return;
  const due=Math.max(Date.now(),entry.until-refreshLeadMs,entry.refreshAfter);
  if(due>=Math.min(recentUseUntil,entry.until))return;
  refreshTimer=setTimeout(()=>{
   refreshTimer=undefined;
   const current=configuration();
   if(current.enabled&&current.key===entry.key&&cached===entry&&Date.now()<Math.min(recentUseUntil,entry.until))refreshInBackground(config,entry);
  },due-Date.now());
  refreshTimer.unref?.();
 }
 function noteUse(config:ReturnType<typeof configuration>){
  if(!keepWarm)return;
  recentUseUntil=Date.now()+catalogLifetimeMs;
  if(cached?.key===config.key)scheduleRefresh(config,cached);
 }
 return {peek(slug:string){
  const config=configuration();
  if(config.enabled&&cached?.key===config.key&&cached.until>Date.now()){
   noteUse(config);
   return cached.methods.find(method=>method.slug===slug);
  }
 },warm(){
  const config=configuration(),now=Date.now();
  if(!config.enabled||cached?.key===config.key&&cached.until>now||pending?.key===config.key||warmAttempt?.key===config.key&&warmAttempt.until>now)return;
  // Checkout still authorizes its session and quota before using a catalog.
  // A failed speculative read is bounded and does not block an owned replay.
  warmAttempt={key:config.key,until:now+backgroundRefreshCooldownMs};
  void refresh(config).catch(()=>{});
 },async get(amountCents?:bigint,{refreshSoon=false}:{refreshSoon?:boolean}={}){
  const config=configuration();if(!config.enabled)throw new ChapaError(503,'PAYMENT_UNAVAILABLE','Online payments are unavailable.');
  noteUse(config);
  const now=Date.now();
  let methods:DirectMethod[];
  if(cached?.key===config.key&&cached.until>now){
   methods=cached.methods;
   // A later config read can retry a failed refresh during the last minute
   // of validity. The old entry still expires at its original deadline.
   if(refreshSoon&&cached.until-now<=refreshLeadMs)refreshInBackground(config,cached);
  }else{
   methods=await refresh(config);
   stillCurrent(config.key);
  }
  return methods.filter(m=>amountCents===undefined||amountCents>=BigInt(m.minimumCents)&&amountCents<=BigInt(m.maximumCents));
 }};
}
// Next can load the wallet, configuration and payment routes in different
// bundles in one process. Share only the merchant capabilities and their
// in-flight read. The catalog checks the current configuration on every use.
const shared=globalThis as typeof globalThis&{lowwinDirectMethodsV2?:ReturnType<typeof createDirectMethodCatalog>};
export const directMethodCatalog=shared.lowwinDirectMethodsV2??=createDirectMethodCatalog(chapaTransport,{keepWarm:true});
