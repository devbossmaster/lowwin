import nextEnv from '@next/env';
import {PrismaClient} from '@prisma/client';
import {runtimeDatabaseUrl} from '../src/lib/database-config';
import {chapaConfigurationFingerprint,chapaTransport,ChapaProviderError,isChapaHostedSessionReference,parseChapaEvidence} from '../src/modules/payments/chapa-provider';
import {matchesChapaMetadata} from '../src/modules/payments/chapa-metadata';
import {classifyChapaApiError} from '../src/lib/chapa-api-error';
import {chapaAmountDiagnostic} from '../src/modules/payments/chapa-amount-diagnostic';

/** Read-only: inspects one checkout and optionally GETs Chapa verification.
 * Never creates a checkout, processes a webhook, or applies a ledger credit. */
async function main(){
 const args=process.argv.slice(2),[flag,value,...rest]=args;
 if(!['--checkout','--merchant'].includes(flag)||!value||!(flag==='--checkout'?/^[a-f0-9-]{36}$/i:/^[A-Za-z0-9._-]{1,20}$/).test(value)||rest.some(arg=>arg!=='--provider')||rest.length>1)throw Error('Use --checkout <UUID> or --merchant <reference>, optionally --provider.');
 nextEnv.loadEnvConfig(process.cwd(),process.env.NODE_ENV!=='production',{info(){},error(){}});
 const db=new PrismaClient({datasourceUrl:runtimeDatabaseUrl(process.env.DATABASE_URL),log:[]});
 try{
  const order=await db.chapaCheckout.findFirst({where:flag==='--checkout'?{id:value}:{merchantReference:value}});
  if(!order){console.log(JSON.stringify({found:false}));return}
  const events=await db.chapaWebhookEvent.findMany({where:{checkoutId:order.id},select:{status:true,attempts:true,nextAttemptAt:true,completedAt:true},orderBy:{receivedAt:'desc'},take:5});
  const diagnosticCodes=new Set(['INVALID_FORMAT','INVALID_VALUE','MISSING_REQUIRED_FIELD','INVALID_STATE','NOT_FOUND','PROCESSING_FAILED','UNAUTHORIZED','FORBIDDEN','RATE_LIMITED','HTTP_ERROR']);
  const initialization=order.initializationErrorCode||order.initializationHttpStatus?{http:order.initializationHttpStatus,code:diagnosticCodes.has(order.initializationErrorCode??'')?order.initializationErrorCode:'HTTP_ERROR',category:classifyChapaApiError(order.initializationHttpStatus,order.initializationErrorCode)}:null;
  const unsupportedLegacy=order.flowVersion===3||!!order.initialization&&typeof order.initialization==='object'&&!Array.isArray(order.initialization)&&order.initialization.apiVersion==='v1';
  const report:Record<string,unknown>={found:true,checkoutId:order.id,apiVersion:unsupportedLegacy?'legacy':'v2',unsupportedLegacy,mode:order.mode,status:order.status,reason:order.reason,providerStatus:order.providerStatus,verificationState:order.verificationState,creditApplied:!!order.creditJournalId,credentialMatches:!unsupportedLegacy&&order.credentialFingerprint===chapaConfigurationFingerprint(),initialization,amounts:chapaAmountDiagnostic(order),nextCheckAt:order.nextCheckAt,leaseUntil:order.leaseUntil,events};
  report.savedReferences={authorization:!!order.authorizationReference,final:!!order.chapaReference};
  if(rest.includes('--provider')&&unsupportedLegacy){
   report.provider={skipped:true,code:'LEGACY_PAYMENT_UNSUPPORTED'};
  }else if(rest.includes('--provider')){
   const references=new Map<string,string>();
   if(order.authorizationReference)references.set(order.authorizationReference,'authorization');
   references.set(order.merchantReference,references.has(order.merchantReference)?'authorization-and-merchant':'merchant');
   const lookups:Record<string,unknown>={};
   for(const [reference,label] of references)try{
    const raw=await chapaTransport.lookup(reference),proof=parseChapaEvidence(raw);
    const amounts=chapaAmountDiagnostic(order,proof);
    if(proof)report.amounts=amounts;
    lookups[label]={evidenceValid:!!proof,...(proof?{
     status:proof.status,amountMatch:amounts.provider?.amountMatch,
     echo:{finalReference:!!proof.chapaReference,metadata:!!proof.meta,checkoutId:proof.meta?.checkout_id===order.id,payerPhone:!!proof.customer?.phone_number},
     matches:{merchant:proof.merchantReference===order.merchantReference,amount:!!amounts.provider?.amountMatch,currency:proof.currency===order.currency,mode:!proof.mode||proof.mode===order.mode,
      reference:!proof.chapaReference||!order.chapaReference||proof.chapaReference===order.chapaReference||isChapaHostedSessionReference(order.checkoutUrl,order.chapaReference,order.mode as 'test'|'live'),
      metadata:matchesChapaMetadata(order.initialization,proof.meta,order.id),method:proof.paymentMethod?proof.paymentMethod===order.paymentMethod:null},
    }:{})};
   }catch(error){lookups[label]=error instanceof ChapaProviderError?{http:error.httpStatus,code:error.providerCode}:{unavailable:true}}
   report.provider={lookups};
  }
  console.log(JSON.stringify(report,null,2));
 }finally{await db.$disconnect()}
}
const deadline=setTimeout(()=>{console.error(JSON.stringify({error:'DIAGNOSTIC_TIMEOUT'}));process.exit(1)},25000);
void main().catch(()=>{console.error(JSON.stringify({error:'CHECKOUT_DIAGNOSTIC_UNAVAILABLE',usage:'npx --no-install tsx scripts/check-chapa-checkout.ts --merchant <reference> [--provider]'}));process.exitCode=1}).finally(()=>clearTimeout(deadline));
