import { catalogQuerySchema, getAuctionSummary, listAuctions,listHomeAuctions,listQuickAuctions } from '@/modules/auctions/catalog';
import {catalogProductPreview} from '@/lib/catalog-preview';
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const feed=params.view==='feed',quick=params.view==='quick';
  const parsed = catalogQuerySchema.safeParse({...params,...((params.view==='home'||feed)&&params.sort===undefined?{sort:'featured'}:{})});
  if (!parsed.success || ((quick||feed) && params.status!==undefined && !['live','upcoming'].includes(params.status))) return Response.json({error:'Invalid catalog query'}, {status:400,headers:{'Cache-Control':'no-store'}});
  try {
    if(params.view==='summary'){
      const {category,q}=parsed.data;
      return Response.json(await getAuctionSummary(undefined,{category,q}),{headers:{'Cache-Control':'no-store'}});
    }
    if(quick){
      const all=params.all==='1',data=await listQuickAuctions(params.status==='upcoming'?'upcoming':'live',all?null:parsed.data.page);
      const {items,total,serverNow}=data;
      return Response.json(all?{items,total,serverNow}:data,{headers:{'Cache-Control':'no-store'}});
    }
    const data=feed?await listHomeAuctions(parsed.data):params.view==='home'?await listAuctions({...parsed.data,status:'live'},undefined,10):params.view==='browse'?await listAuctions(parsed.data,undefined,10):await listAuctions(parsed.data);
    return Response.json({...data,items:data.items.map(catalogProductPreview)},{headers:{'Cache-Control':'no-store'}});
  } catch {
    return Response.json({error:'Auctions are temporarily unavailable. Please retry.'},{status:503,headers:{'Cache-Control':'no-store','Retry-After':'5'}});
  }
}
