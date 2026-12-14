import {AsyncLocalStorage} from 'node:async_hooks';

type Phase='auth'|'auth_session'|'auth_limit'|'reauthorize'|'eligibility'|'intent'|'transaction_wait'|'checkout'|'database'|'locks'|'pricing'|'schema'|'credit'|'fulfill'|'cash_command'|'lookup'|'capabilities'|'prepare'|'persist'|'initialize'|'validate'|'verify_claim'|'verify'|'dispatch'|'settle';
type VerificationOutcome={checkoutStatus:string;savedProviderStatus:string|null;verificationState:string};
type Timing={started:number;phases:Map<Phase,number>;authType?:'OTP'|'USSD';verificationOutcome?:VerificationOutcome};
const requestTiming=new AsyncLocalStorage<Timing>();

/** Request-scoped durations only: no identifiers, queries or provider data. */
export async function measureChapa<T>(phase:Phase,operation:()=>Promise<T>):Promise<T>{
 const timing=requestTiming.getStore();if(!timing)return operation();
 const started=performance.now();
 try{return await operation()}finally{timing.phases.set(phase,(timing.phases.get(phase)??0)+performance.now()-started)}
}

/** Elapsed preparation until actual provider dispatch, not a separate delay.
 * No payment, identity, phone, key or authorization data enters timing. */
export function markChapaDispatch(){
 const timing=requestTiming.getStore();
 if(timing&&!timing.phases.has('dispatch'))timing.phases.set('dispatch',performance.now()-timing.started);
}

/** Transaction acquisition plus BEGIN round trips, not pure pool-wait time. */
export function markChapaTransactionStarted(queuedAt:number){
 const timing=requestTiming.getStore();
 if(timing)timing.phases.set('transaction_wait',(timing.phases.get('transaction_wait')??0)+Math.max(0,performance.now()-queuedAt));
}

/** Log only the provider's documented authentication mode, never OTP data. */
export function markChapaAuthType(authType:'OTP'|'USSD'){
 const timing=requestTiming.getStore();
 if(timing)timing.authType=authType;
}

export function markChapaVerificationOutcome(outcome:VerificationOutcome){
 const timing=requestTiming.getStore();
 if(timing)timing.verificationOutcome=outcome;
}

export async function timedChapaResponse(operation:()=>Promise<Response>,slowOperation?:'initialize'|'verify'|'authorize'){
 const timing:Timing={started:performance.now(),phases:new Map()};
 return requestTiming.run(timing,async()=>{
  const response=await operation();
  const values=[...timing.phases].map(([phase,duration])=>`${phase};dur=${duration.toFixed(1)}`);
  const total=performance.now()-timing.started;
  values.push(`total;dur=${total.toFixed(1)}`);
  if(slowOperation&&process.env.APP_ENV==='production'&&total>=2500&&
     (timing.phases.has('auth')||timing.phases.has('dispatch'))){
   console.info('chapa_slow_request',{operation:slowOperation,httpStatus:response.status,totalMs:Math.round(total),
    stagesMs:Object.fromEntries([...timing.phases].map(([phase,duration])=>[phase,Math.round(duration)])),
    ...(timing.authType?{authType:timing.authType}:{}),...timing.verificationOutcome});
  }
  response.headers.set('Server-Timing',values.join(', '));return response;
 });
}
