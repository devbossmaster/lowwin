import {expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {fixture,pending} from '../chapa-browser/fixtures';
import type {BidBatchQuote} from '../../src/lib/bid-batch-client';
import type {BidBatchReceipt} from '../../src/lib/bid-batch-client';
import type {WalletBidCommand} from '../../src/lib/wallet-bid-command';
import type {ChapaCheckoutView} from '../../src/lib/chapa-client';
import type {BidReceipt} from '../../src/modules/auctions/bids';
import {etbToCents} from '../../src/lib/money';
import {HOME_WELCOME_SEEN_KEY} from '../../src/lib/home-welcome';

export type InlineCommand={key:string;purpose:'BID'|'TOP_UP';amount?:string;batchId?:string;quoteHash?:string;flow:'DIRECT'|'INLINE'|'HOSTED';paymentMethod:string;phone:string};

/** Real loopback account/authentication UI with synthetic owned payment state.
 * The historical fixture name is retained; current initiation is Direct v5.
 * Every provider HTTP origin is intercepted; these fixtures cannot charge. */
export async function inlineFixture(page:Page,am=false){
 const f=await fixture(page,am,undefined,'lowest-unique-v5'),commands:InlineCommand[]=[],quotes:BidBatchQuote[]=[],quoteRequests:unknown[]=[],checks:string[]=[],resolutions:string[]=[],discoveryPaths:string[]=[],authorizations:Array<{otp?:string}>=[],sdkLoads:string[]=[],unexpected:string[]=[],owned=new Map<string,ChapaCheckoutView>();
 let order:ChapaCheckoutView|null=null,fee=1000,available='25.00',unavailable=false,interrupt=false,missingDiscoveries=0,maxChecks=0,authType:'USSD'|'OTP'='USSD',invalidOtp=false;
 let initializationReplyGate:Promise<void>|null=null;
 const activeChecks=new Set<import('@playwright/test').Request>();
 // Browser fake-clock timeouts can abort a status fetch before this Node-side
 // 30ms route delay finishes. Such abandoned handlers are not live requests.
 page.on('requestfailed',request=>activeChecks.delete(request));
 const title=am?'የሙከራ 45W 20,000mAh ፓወር ባንክ — '+f.title:f.title;
 if(am)await f.db.product.update({where:{id:f.auction.productId!},data:{titleAm:title}});
 await page.addInitScript(key=>localStorage.setItem(key,'seen'),HOME_WELCOME_SEEN_KEY);
 await page.route(/https:\/\/(?:api|checkout)\.chapa\.(?:co|global)\//,route=>{unexpected.push(route.request().url());return route.abort()});
 await page.route('https://inline.chapaservices.net/**',route=>{unexpected.push(route.request().url());return route.abort()});
 await page.route('**/vendor/chapa-inline-v1*.js',route=>{sdkLoads.push(route.request().url());return route.abort()});
 await page.route('**/api/wallet',route=>route.fulfill({json:{available,held:'0.00',revision:'0',currency:'ETB',bidsEnabled:true,topUp:{enabled:true,reason:null}}}));
 await page.route('**/api/transactions?*',route=>route.fulfill({json:{items:[],page:1,nextPage:null}}));
 await page.route(/\/api\/payments\/chapa\/(?:inline|direct\/current)\/config$/,route=>route.fulfill({json:{apiVersion:'v2',flow:'DIRECT',flowVersion:5,enabled:true,configured:true,mode:'test',minTopup:'1.00',maxTopup:'43200.00',methods:[{name:'telebirr',slug:'telebirr'},{name:'CBE Birr',slug:'cbebirr'},{name:'M-Pesa',slug:'mpesa'}],phone:'251911652904',cbeBankEnabled:true,cbeGuideUrl:'/test-assets/cbe-guide.mp4'}}));
 await page.route('**/test-assets/cbe-guide.mp4',route=>route.fulfill({contentType:'video/mp4',body:Buffer.from([])}));
 await page.route('**/api/payments/chapa/batches/quote',route=>{
  quoteRequests.push(route.request().postDataJSON());
  const numbers=route.request().postDataJSON().numbers as string[],total=fee*numbers.length;
  const quote:BidBatchQuote={id:randomUUID(),quoteHash:'b'.repeat(64),auctionSlug:f.auction.slug!,feeVersion:1,ruleVersion:'lowest-unique-v5',lines:numbers.map((number,position)=>({position,number,grossFee:(fee/100).toFixed(2),discount:'0.00',netFee:(fee/100).toFixed(2)})),entryCount:numbers.length,total:(total/100).toFixed(2),totalCents:String(total),grossTotal:(total/100).toFixed(2),discountTotal:'0.00',status:'QUOTED'};
  quotes.push(quote);return route.fulfill({json:quote});
 });
 await page.route(/\/api\/payments\/chapa\/(?:inline|direct\/current)$/,async route=>{
  const command=route.request().postDataJSON() as InlineCommand;commands.push(command);
  const previous=owned.get(command.key);if(previous)return route.fulfill({json:{order:previous}});
  const quote=quotes.find(item=>item.id===command.batchId),amount=command.purpose==='BID'?quote!.total:command.amount!,id=randomUUID(),reference='CHfixture'+id.replaceAll('-','').slice(0,10);
  order={...pending(command.purpose==='BID'?{key:command.key,purpose:'BID',auctionSlug:quote!.auctionSlug,amount:quote!.lines[0].number,feeVersion:quote!.feeVersion}:{key:command.key,purpose:'TOP_UP',amount},id),apiVersion:'v2',flowVersion:command.flow==='DIRECT'?5:4,chargeType:command.flow==='DIRECT'?'DIRECT':command.flow==='HOSTED'?'HOSTED':'INLINE',amount,amountCents:String(etbToCents(amount)),merchantReference:'LW'+id.replaceAll('-','').slice(0,18),status:command.flow==='HOSTED'?'PENDING':'AUTH_NEEDED',providerStatus:null,verificationState:'UNVERIFIED',reason:null,checkoutUrl:command.flow==='HOSTED'?'https://checkout.chapa.global/owned-'+id:null,authType:command.flow==='HOSTED'?null:authType,authorizationReference:command.flow==='HOSTED'?null:reference,paymentMethod:command.paymentMethod,payerPhoneMasked:'251*****'+command.phone.slice(-4),pollAfterMs:2000,...(quote?{batch:quote,batchNumbers:quote.lines.map(line=>line.number)}:{})};
  owned.set(command.key,order);const initialized=order,gate=initializationReplyGate;initializationReplyGate=null;if(gate)await gate;if(interrupt){interrupt=false;return route.abort('failed')}return route.fulfill({json:{order:initialized}});
 });
 await page.route(/\/api\/payments\/chapa\/(?:inline|direct\/current)\?key=/,route=>{if(route.request().method()!=='GET'){unexpected.push(route.request().url());return route.abort()}const url=new URL(route.request().url()),key=url.searchParams.get('key')??'';resolutions.push(key);discoveryPaths.push(url.pathname);if(missingDiscoveries>0){missingDiscoveries--;return route.fulfill({status:404,json:{code:'NOT_FOUND',error:'Payment not found.'}})}const saved=owned.get(key),candidate=saved&&order?.id===saved.id?order:saved,result=candidate&&candidate.flowVersion===(url.pathname.endsWith('/direct/current')?5:4)?candidate:null;return route.fulfill(result?{json:result}:{status:404,json:{code:'NOT_FOUND',error:'Payment not found.'}})});
 await page.route('**/api/payments/chapa/checkouts/**',async route=>{
  const request=route.request(),isCheck=request.method()==='POST';if(isCheck){activeChecks.add(request);maxChecks=Math.max(maxChecks,activeChecks.size);checks.push(new URL(request.url()).pathname.split('/').at(-1)!)}
  const id=new URL(request.url()).pathname.split('/').at(-1);
  const selected=order?.id===id?order:[...owned.values()].find(value=>value.id===id);
  try{await new Promise(resolve=>setTimeout(resolve,30));return await route.fulfill(unavailable?{status:503,json:{code:'UNAVAILABLE',error:'Synthetic connection interruption'}}:selected?{json:selected}:{status:404,json:{code:'NOT_FOUND'}})}finally{if(isCheck)activeChecks.delete(request)}
 });
 await page.route(/\/api\/payments\/chapa\/checkouts\/[^/]+\/authorize$/,route=>{
  const body=route.request().postDataJSON() as {otp?:string};authorizations.push(body);
  if(invalidOtp){invalidOtp=false;return route.fulfill({status:422,json:{code:'INVALID_OTP',error:'The code was not accepted.'}})}
  return route.fulfill({json:order});
 });
 const setOrder=(next:Partial<ChapaCheckoutView>)=>{if(!order)throw Error('Owned fixture attempt is missing');order={...order,...next}};
 const acceptBids=()=>{
  if(!order?.batch)throw Error('Owned bid quote is missing');const quote=order.batch,acceptedAt=new Date().toISOString(),ownBids=quote.lines.map(line=>({id:randomUUID(),amount:line.number,acceptedAt}));
  const receipts:BidReceipt[]=quote.lines.map((line,index)=>({bid:{...ownBids[index],auctionCode:String(f.auction.publicCode),auctionSlug:quote.auctionSlug,termsVersion:quote.feeVersion,feePoints:line.grossFee},hold:{previousMax:'0.00',newMax:'0.00',extraReserved:'0.00'},charge:{feePoints:line.grossFee,discountPoints:line.discount,netFeePoints:line.netFee,newlyUnavailable:line.netFee},wallet:{available,held:'0.00'},remainingSubmissions:100-ownBids.length,ownBids}));
  setOrder({status:'BID_ACCEPTED',providerStatus:'SUCCESS',verificationState:'VERIFIED',receipt:receipts[0],receipts,batch:{...quote,status:'ACCEPTED'}});
 };
 return {...f,title,commands,quotes,quoteRequests,checks,resolutions,discoveryPaths,authorizations,sdkLoads,unexpected,setOrder,acceptBids,order:()=>{if(!order)throw Error('Owned fixture attempt is missing');return order},setBalance:(next:string)=>{available=next},setUnavailable:(value:boolean)=>{unavailable=value},setFee:(value:number)=>{fee=value},setAuthType:(value:'USSD'|'OTP')=>{authType=value},rejectNextOtp:()=>{invalidOtp=true},interruptNextInitialization:()=>{interrupt=true},holdNextInitializationReply:()=>{let release!:()=>void;initializationReplyGate=new Promise<void>(resolve=>{release=resolve});return release},delayOriginalDiscovery:(reads:number)=>{missingDiscoveries=Math.max(0,Math.floor(reads))},maxActiveChecks:()=>maxChecks,cleanup:async()=>{await f.db.product.update({where:{id:f.auction.productId!},data:{visible:false}});await f.db.$disconnect()}};
}

/** Synthetic atomic wallet adapter for browser UX only. Provider counters stay
 * separate; GET observes a receipt and never creates a debit. */
export async function walletFixture(page:Page,f:Awaited<ReturnType<typeof inlineFixture>>,{responseGate,commitGate,interruptReply=false,fee=1000,initialBalance='25.00'}:{responseGate?:Promise<void>;commitGate?:Promise<void>;interruptReply?:boolean;fee?:number;initialBalance?:string}={}){
 const commands:WalletBidCommand[]=[],knownPosts:string[]=[],reads:string[]=[],operations=new Map<string,{input:WalletBidCommand;quote:BidBatchQuote;receipt:BidBatchReceipt|null}>();let available=initialBalance,debits=0;
 const makeQuote=(input:WalletBidCommand):BidBatchQuote=>{const total=fee*input.numbers.length;return {id:randomUUID(),quoteHash:'c'.repeat(64),auctionSlug:input.auctionSlug,feeVersion:input.feeVersion,ruleVersion:'lowest-unique-v5',lines:input.numbers.map((number,position)=>({position,number,grossFee:(fee/100).toFixed(2),discount:'0.00',netFee:(fee/100).toFixed(2)})),entryCount:input.numbers.length,total:(total/100).toFixed(2),totalCents:String(total),grossTotal:(total/100).toFixed(2),discountTotal:'0.00',status:'QUOTED'}};
 const commit=(operation:{quote:BidBatchQuote;receipt:BidBatchReceipt|null})=>{
  if(operation.receipt)return operation.receipt;
  debits++;available=((Number(available)*100-Number(operation.quote.totalCents))/100).toFixed(2);f.setBalance(available);const acceptedAt=new Date().toISOString(),quote=operation.quote,accepted=quote.lines.map(line=>({bid:{id:randomUUID(),auctionCode:String(f.auction.publicCode),auctionSlug:quote.auctionSlug,amount:line.number,acceptedAt,termsVersion:quote.feeVersion,feePoints:line.grossFee},charge:{feePoints:line.grossFee,discountPoints:line.discount,netFeePoints:line.netFee,newlyUnavailable:line.netFee}}));
  operation.receipt={batch:{...quote,status:'ACCEPTED'},receipts:accepted,wallet:{available,held:'0.00',revision:String(debits)},payment:{method:'wallet',gateway:'INTERNAL_WALLET',total:quote.total,acceptedBidIds:accepted.map(({bid})=>bid.id)}};return operation.receipt;
 };
 const pending=(batchId:string|null)=>({kind:'pending',status:'PENDING',batchId,pollAfterMs:1000});
 await page.route('**/api/wallet',route=>route.fulfill({json:{available,held:'0.00',revision:String(debits),currency:'ETB',bidsEnabled:true,topUp:{enabled:true,reason:null}}}));
 await page.route(/\/api\/payments\/chapa\/batches\/wallet(?:\?.*)?$/,async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==='GET'){reads.push(url.href);const operation=operations.get(url.searchParams.get('key')??'');return route.fulfill(operation?.receipt?{json:{kind:'receipt',receipt:operation.receipt}}:{status:202,json:pending(operation?.quote.id??null)})}
  const input=req.postDataJSON() as WalletBidCommand;commands.push(input);let operation=operations.get(input.key);
  if(operation&&JSON.stringify(operation.input)!==JSON.stringify(input))return route.fulfill({status:409,json:{code:'KEY_REUSED',error:'Changed operation details.'}});
  if(!operation){operation={input,quote:makeQuote(input),receipt:null};operations.set(input.key,operation);f.quotes.push(operation.quote)}
  if(input.approvedTotal!==operation.quote.total)return route.fulfill({json:{kind:'quote',quote:operation.quote}});
  if(commitGate)await commitGate;const receipt=commit(operation);if(responseGate)await responseGate;
  if(interruptReply){interruptReply=false;return route.abort('failed')}
  try{return await route.fulfill({json:{kind:'receipt',receipt}})}catch{/* A closed WebView can interrupt the response after fixture commit. */}
 });
 await page.route(/\/api\/payments\/chapa\/batches\/[^/]+\/wallet(?:\?.*)?$/,route=>{
  const req=route.request(),url=new URL(req.url()),id=url.pathname.split('/').at(-2)!;
  let operation=[...operations.values()].find(item=>item.quote.id===id);
  // Switching from an external method can reuse its owned, uncharged quote.
  // The real wallet adapter supports this same existing-batch command.
  if(!operation&&req.method()==='POST'){
   const quote=f.quotes.find(item=>item.id===id&&item.quoteHash===req.postDataJSON().quoteHash);
   if(quote){operation={input:{key:quote.id,auctionSlug:quote.auctionSlug,numbers:quote.lines.map(line=>line.number),feeVersion:quote.feeVersion,approvedTotal:quote.total},quote,receipt:null};operations.set(quote.id,operation)}
  }
  if(req.method()==='GET'){reads.push(url.href);return route.fulfill(operation?.receipt?{json:{kind:'receipt',receipt:operation.receipt}}:{status:202,json:pending(operation?.quote.id??null)})}
  knownPosts.push(id);if(!operation||req.postDataJSON().quoteHash!==operation.quote.quoteHash)return route.fulfill({status:404,json:{code:'NOT_FOUND',error:'Owned quote not found.'}});
  return route.fulfill({json:commit(operation)});
 });
 return {commands,knownPosts,reads,operations,debits:()=>debits,available:()=>available};
}

export async function openBid(page:Page,title:string){await page.locator('.auction-card').filter({hasText:title}).locator('button.card-action').click();return page.getByRole('dialog')}
/** Handles the optional multiple-bid review without submitting any payment. */
export async function continueToBidPayment(dialog:import('@playwright/test').Locator){
 await dialog.locator('[data-payment-action]').click();
 await expect(dialog.locator('[data-bid-step=review],[data-bid-step=payment]')).toBeVisible();
 if(await dialog.locator('[data-bid-step=review]').isVisible())await dialog.locator('[data-payment-action]').click();
 await expect(dialog.locator('[data-bid-step=payment]')).toBeVisible();
}
export async function selectBids(page:Page,title:string,numbers=['4.25'],_am=false){const dialog=await openBid(page,title),input=dialog.locator('[data-bid-step="entry"] input[inputmode="decimal"]').first();for(const number of numbers){await input.fill(number);if(numbers.length>1)await dialog.locator('[data-bid-add]').click()}await expect(dialog.getByRole('radio')).toHaveCount(0);await continueToBidPayment(dialog);await expect(dialog.locator('[data-payment-method-form]')).toBeVisible();return dialog}
export async function wakePayment(page:Page){await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('online'))})}
