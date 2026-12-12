import {resultExplanation} from './rules';
import { Prisma } from '@prisma/client';
import {legacyTermsInEtb} from '@/lib/money';
import { z } from 'zod';
import { db } from '@/lib/db';
import {cachedPublicData} from '@/modules/cache/public-data';
import {previewTestRunFilter,stagingDemoEnabled} from './staging-demo';
import {maskedResultContact,safeResultIdentity} from './result-identity';
import {readAuctionPresentation} from './presentation';

// SQL selection and DTO mapping are independent allowlists. Never select the
// settlement proof, participant movements, winning user/bid IDs or raw bids here.
// Contact ciphertext is read only to apply the server masking policy; it and
// unrestricted user records never enter the DTO/cache. Public identity fields
// pass a separate allowlist that rejects phone/email-looking display names.
export const publicAuctionSelect = {
  slug:true,code:true,publicCode:true,status:true,publishedAt:true,startsAt:true,endsAt:true,featured:true,isDemo:true,acceptedBidCount:true,publicViewCount:true,presentation:true,controlVersion:true,
  fulfillmentSummary:true,fulfillmentSummaryAm:true,fulfillmentRegion:true,fulfillmentRegionAm:true,
  product:{select:{title:true,titleAm:true,description:true,descriptionAm:true,condition:true,conditionAm:true,images:{orderBy:{sortOrder:'asc'},select:{path:true,alt:true,sourceType:true,sourceCredit:true}}}},
  category:{select:{slug:true,name:true,nameAm:true}},
  terms:{select:{version:true,ruleVersion:true,minParticipants:true,minPoints:true,maxPoints:true,stepPoints:true,entryFeePoints:true,maxDistinctBids:true,noWinnerTerms:true,cancellationTerms:true,fulfillmentSnapshot:true}},
  feeRevisions:{orderBy:[{effectiveAt:'desc' as const},{version:'desc' as const}],take:1,select:{version:true,feePoints:true}},
  result:{select:{outcome:true,winningPoints:true,explanation:true,isDemo:true,closedAt:true,publishedAt:true}},
  winnerPresentation:{select:{imageId:true,consentConfirmedAt:true,image:{select:{purpose:true}},presentationMode:true,bannerImageId:true,bannerConsentConfirmedAt:true,version:true,bannerImage:{select:{purpose:true}}}},
  settlement:{select:{publication:{select:{publishedAt:true}},decision:true,outcome:true,winningPoints:true,completedAt:true,acceptedCount:true,winner:{select:{name:true,telegramUsername:true,ownContact:{select:{botId:true,phoneCipher:true,revokedAt:true}}}}}},
} satisfies Prisma.AuctionSelect;
type AuctionRow = Prisma.AuctionGetPayload<{ select: typeof publicAuctionSelect }>;
const publicAuctionDetailSelect = {
  ...publicAuctionSelect,
  controlRevisions:{where:{kind:'PRODUCT_REPLACEMENT'},orderBy:{version:'desc'},take:1,select:{createdAt:true}},
} satisfies Prisma.AuctionSelect;
export const catalogQuerySchema = z.object({
  q: z.string().trim().max(80).optional().default(''),
  status: z.enum(['all','live','upcoming','closing','closed']).optional().default('all'),
  category: z.preprocess(value=>value===''?undefined:value,z.string().regex(/^[a-z0-9-]{1,80}$/).optional()),
  sort: z.enum(['featured','code','ending','newest','title','fee-low','fee-high']).optional().default('code'),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
});
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;
export type CatalogAuction = ReturnType<typeof toPublicAuction>;

export async function serverNow() {
  const timestamp=await cachedPublicData('public-clock',1000,async()=>{
    const rows = await db.$queryRaw<{now: Date}[]>`SELECT now() AS now`;
    return rows[0].now.toISOString();
  });
  return new Date(timestamp);
}
export function effectiveStatus(row: Pick<AuctionRow,'status'|'startsAt'|'endsAt'>, now: Date) {
  if (row.status === 'CANCELLED') return 'cancelled' as const;
  if (row.status === 'CLOSED') return 'closed' as const;
  if (row.endsAt && row.endsAt <= now) return 'closing' as const;
  if (row.startsAt && row.startsAt > now) return 'upcoming' as const;
  return 'live' as const;
}
export function publicWhere(now: Date,raw:Record<string,string|undefined>=process.env): Prisma.AuctionWhereInput {
  return { publishedAt: { lte: now }, status: { in: ['SCHEDULED','LIVE','CLOSED','CANCELLED'] }, slug: { not: null },...previewTestRunFilter(raw),
    product: { is: { visible: true, category: { visible: true } } }, category: { is: { visible: true } }, terms: { isNot: null } };
}
function publicTestRunSql(){return stagingDemoEnabled()?Prisma.sql`(a."testRunId" IS NULL OR (a."isDemo"=true AND a."testRunId" IS NOT NULL))`:Prisma.sql`a."testRunId" IS NULL`}
function statusWhere(status: CatalogQuery['status'], now: Date): Prisma.AuctionWhereInput {
  if (status === 'live') return {status:{in:['SCHEDULED','LIVE']},startsAt:{lte:now},endsAt:{gt:now}};
  if (status === 'upcoming') return {status:{in:['SCHEDULED','LIVE']},startsAt:{gt:now}};
  if (status === 'closing') return {status:{in:['SCHEDULED','LIVE']},endsAt:{lte:now}};
  // A passed deadline is part of the closed browsing section even while the
  // settlement worker is still preparing the authoritative result.
  if (status === 'closed') return {OR:[
    {status:{in:['CLOSED','CANCELLED']}},
    {status:{in:['SCHEDULED','LIVE']},endsAt:{lte:now}},
  ]};
  return {};
}
export function toPublicAuction(row: AuctionRow & {controlRevisions?:{createdAt:Date}[]}, now: Date) {
  const status = effectiveStatus(row,now);
  const product=readAuctionPresentation(row.presentation)??row.product!;
  const settled=row.settlement?.publication&&row.settlement.publication.publishedAt<=now?row.settlement:null;
  const result=settled&&['closed','cancelled'].includes(status)?{
    outcome:settled.outcome,winningPoints:settled.winningPoints?.toString()??null,
    decision:settled.decision,explanation:resultExplanation(settled.outcome,settled.decision,row.terms?.ruleVersion),
    isDemo:row.isDemo,closedAt:settled.completedAt.toISOString(),source:'SETTLED' as const,
    demoLabel:row.isDemo?'DEMO · settled test':null,publishedAt:settled.publication!.publishedAt.toISOString(),winnerDisplay:settled.outcome==='WINNER'?safeResultIdentity(settled.winner).displayName:null,winnerUsername:settled.outcome==='WINNER'?safeResultIdentity(settled.winner).username:null,
    winnerPhoneMasked:settled.outcome==='WINNER'?maskedResultContact(settled.winner?.ownContact):null,
    acceptedBidCount:settled.acceptedCount,
    winnerPhotoPath:!row.isDemo&&settled.outcome==='WINNER'&&row.winnerPresentation?.presentationMode==='PHOTO'&&row.winnerPresentation.imageId&&row.winnerPresentation.image?.purpose==='WINNER_PHOTO'&&row.winnerPresentation.consentConfirmedAt&&row.winnerPresentation.consentConfirmedAt<=now?`/api/media/${row.winnerPresentation.imageId}`:null,
    winnerBannerPath:!row.isDemo&&settled.outcome==='WINNER'&&row.winnerPresentation?.presentationMode==='BANNER'&&row.winnerPresentation.bannerImageId&&row.winnerPresentation.bannerImage?.purpose==='WINNER_BANNER'&&row.winnerPresentation.bannerConsentConfirmedAt&&row.winnerPresentation.bannerConsentConfirmedAt<=now?`/api/media/${row.winnerPresentation.bannerImageId}`:null,
    winnerBannerVersion:row.winnerPresentation?.version??0,
  }:status==='closed'&&row.result&&row.result.publishedAt<=now?{
    outcome:row.result.outcome,winningPoints:row.result.winningPoints?.toString()??null,
    decision:null,explanation:legacyTermsInEtb(row.result.explanation),isDemo:row.result.isDemo,closedAt:row.result.closedAt.toISOString(),source:'ILLUSTRATIVE' as const,
    demoLabel:'DEMO example',publishedAt:row.result.publishedAt.toISOString(),winnerDisplay:null,winnerUsername:null,winnerPhoneMasked:null,
    acceptedBidCount:null,
    winnerPhotoPath:null,
    winnerBannerPath:null,winnerBannerVersion:0,
  }:null;
  return {
    slug:row.slug!,code:row.publicCode.toString(),status,publishedAt:row.publishedAt!.toISOString(),featured:row.featured,isDemo:row.isDemo,bidCount:row.acceptedBidCount,
    viewCount:row.publicViewCount.toString(),...(row.controlVersion===undefined?{}:{presentationVersion:row.controlVersion}),
    ...(row.controlRevisions?.[0]?{prizeUpdatedAt:row.controlRevisions[0].createdAt.toISOString()}:{}),
    startsAt:row.startsAt!.toISOString(),endsAt:row.endsAt!.toISOString(),
    product:{title:product.title,titleAm:product.titleAm??null,description:product.description,descriptionAm:product.descriptionAm??null,condition:product.condition,conditionAm:product.conditionAm??null,
      images:product.images.map(image=>({path:image.path,alt:image.alt,sourceType:image.sourceType,sourceCredit:image.sourceCredit??null}))},
    category:{slug:row.category!.slug,name:row.category!.name,nameAm:row.category!.nameAm},
    fulfillment:{summary:row.fulfillmentSummary!,summaryAm:row.fulfillmentSummaryAm,region:row.fulfillmentRegion!,regionAm:row.fulfillmentRegionAm},
    terms:{version:row.feeRevisions[0]?.version??row.terms!.version,ruleVersion:row.terms!.ruleVersion,minParticipants:row.terms!.minParticipants,minPoints:row.terms!.minPoints.toString(),maxPoints:row.terms!.maxPoints?.toString()??null,stepPoints:row.terms!.stepPoints.toString(),entryFeePoints:(row.feeRevisions[0]?.feePoints??row.terms!.entryFeePoints).toString(),maxDistinctBids:row.terms!.maxDistinctBids,noWinnerTerms:legacyTermsInEtb(row.terms!.noWinnerTerms),cancellationTerms:legacyTermsInEtb(row.terms!.cancellationTerms),fulfillmentSnapshot:row.terms!.fulfillmentSnapshot},
    result,
  };
}
function catalogWhere(query:CatalogQuery,at:Date):Prisma.AuctionWhereInput {
  const searchedPublicCode=/^[1-9]\d*$/.test(query.q)&&Number.isSafeInteger(Number(query.q))?Number(query.q):null;
  const where: Prisma.AuctionWhereInput = {AND:[publicWhere(at),{status:{not:'CANCELLED'}},statusWhere(query.status,at),
    query.category?{category:{is:{slug:query.category}}}:{},
    query.q?{OR:[{code:{contains:query.q,mode:'insensitive'}},{product:{is:{OR:[{title:{contains:query.q,mode:'insensitive'}},{titleAm:{contains:query.q,mode:'insensitive'}}]}}},{presentation:{path:['title'],string_contains:query.q}},{presentation:{path:['titleAm'],string_contains:query.q}},...(searchedPublicCode?[{publicCode:searchedPublicCode}]:[])]}:{}]};
  return where;
}
// Tab counts never load product images, terms, fees or settlement relations.
export async function countAuctions(input:CatalogQuery,now?:Date){
 const query=catalogQuerySchema.parse(input);
 const {page:_,sort:__,...filters}=query;
 return cachedPublicData(`auction-count:${JSON.stringify(filters)}:${now?.toISOString()??'current'}`,3000,async()=>{
  const at=now??await serverNow();
  return db.auction.count({where:catalogWhere(query,at)});
 });
}
export async function listAuctions(input: CatalogQuery, now?: Date, pageSize: number|null = 6) {
  const query = catalogQuerySchema.parse(input);
  return cachedPublicData(`auctions:${pageSize}:${JSON.stringify(query)}:${now?.toISOString()??'current'}`,3000,async()=>{
  const at=now??await serverNow();
  const where=catalogWhere(query,at);
  const offset=pageSize===null?0:(query.page-1)*pageSize;
  const pagination:Pick<Prisma.AuctionFindManyArgs,'skip'|'take'>=pageSize===null?{}:{skip:offset,take:pageSize};
  const sqlWindow=pageSize===null?Prisma.empty:Prisma.sql`LIMIT ${pageSize} OFFSET ${offset}`;
  const count=()=>pageSize===null?undefined:db.auction.count({where});
  // Prisma timestamps are UTC without a zone. Bind ISO text explicitly so
  // a non-UTC database session cannot shift raw SQL deadlines by hours.
  const sqlAt=at.toISOString();
  const orderBy: Prisma.AuctionOrderByWithRelationInput[] = query.sort==='featured'&&query.status==='upcoming'
    ? [{startsAt:'asc'},{id:'asc'}]
    : query.sort==='featured' ? [
    ...(query.status==='live' ? [{homeOrder:{sort:'asc',nulls:'last'}}] as const : []),
    {featured:'desc'},
    ...(query.status==='live' ? [{endsAt:'asc'}] as const : []),
    {publishedAt:'desc'},{publicCode:'desc'},{id:'asc'},
  ] : query.sort==='code' ? [{publicCode:'asc'}]
    : query.sort==='newest' ? [{publishedAt:'desc'},{id:'asc'}]
    : query.sort==='title' ? [{product:{title:'asc'}},{id:'asc'}]
    : query.status==='closed' ? [{endsAt:'desc'},{id:'asc'}]
    : query.status==='upcoming' ? [{startsAt:'asc'},{id:'asc'}]
    : [{endsAt:'asc'},{id:'asc'}];
  let rows: AuctionRow[];
  let total: number|undefined;
  if(query.sort==='fee-low'||query.sort==='fee-high'){
    const category=query.category?Prisma.sql`AND c.slug=${query.category}`:Prisma.empty;
    const status=query.status==='live'?Prisma.sql`AND a.status IN ('SCHEDULED','LIVE') AND a."startsAt"<=${sqlAt}::timestamp AND a."endsAt">${sqlAt}::timestamp`
      :query.status==='upcoming'?Prisma.sql`AND a.status IN ('SCHEDULED','LIVE') AND a."startsAt">${sqlAt}::timestamp`
      :query.status==='closing'?Prisma.sql`AND a.status IN ('SCHEDULED','LIVE') AND a."endsAt"<=${sqlAt}::timestamp`
      :query.status==='closed'?Prisma.sql`AND (a.status='CLOSED' OR a."endsAt"<=${sqlAt}::timestamp)`:Prisma.empty;
    const pattern=`%${query.q}%`;
    const search=query.q?Prisma.sql`AND (p.title ILIKE ${pattern} OR p."titleAm" ILIKE ${pattern}
      OR a.presentation->>'title' LIKE ${pattern} OR a.presentation->>'titleAm' LIKE ${pattern}
      OR a.code ILIKE ${pattern} OR a."publicCode"::text=${query.q})`:Prisma.empty;
    const direction=query.sort==='fee-low'?Prisma.sql`ASC`:Prisma.sql`DESC`;
    // Sort the exact fee displayed by the public DTO, including its latest
    // published revision, before pagination. No private bid/ledger fields enter.
    const [ids,matched]=await Promise.all([db.$queryRaw<{id:string}[]>`
      SELECT a.id FROM "Auction" a
      JOIN "Product" p ON p.id=a."productId"
      JOIN "Category" pc ON pc.id=p."categoryId"
      JOIN "Category" c ON c.id=a."categoryId"
      JOIN "AuctionTerms" t ON t."auctionId"=a.id
      LEFT JOIN LATERAL (SELECT r."feePoints" FROM "AuctionFeeRevision" r
        WHERE r."auctionId"=a.id ORDER BY r."effectiveAt" DESC,r.version DESC LIMIT 1) fee ON true
      WHERE a."publishedAt"<=${sqlAt}::timestamp AND a.status IN ('SCHEDULED','LIVE','CLOSED')
        AND ${publicTestRunSql()} AND a.slug IS NOT NULL AND p.visible AND pc.visible AND c.visible
        ${category} ${status} ${search}
      ORDER BY COALESCE(fee."feePoints",t."entryFeePoints") ${direction},a.id ASC
      ${sqlWindow}`,count()]);
    const found=ids.length?await db.auction.findMany({where:{id:{in:ids.map(item=>item.id)}},select:{...publicAuctionSelect,id:true}}):[];
    const byId=new Map(found.map(item=>[item.id,item]));
    rows=ids.map(item=>byId.get(item.id)!).filter(Boolean);
    total=matched;
  }else if (query.status==='all' && query.sort==='ending') {
    // One database-ordered page: active end times, future start times, then recent closes.
    const categoryFilter=query.category?Prisma.sql`AND c.slug = ${query.category}`:Prisma.empty;
    const searchFilter=query.q?Prisma.sql`AND (COALESCE(a.presentation->>'title',p.title) ILIKE ${`%${query.q}%`} OR COALESCE(a.presentation->>'titleAm',p."titleAm") ILIKE ${`%${query.q}%`} OR a.code ILIKE ${`%${query.q}%`} OR a."publicCode"::text = ${query.q})`:Prisma.empty;
    const ids=await db.$queryRaw<{id:string}[]>`
      SELECT a.id FROM "Auction" a
      JOIN "Product" p ON p.id = a."productId"
      JOIN "Category" pc ON pc.id = p."categoryId"
      JOIN "Category" c ON c.id = a."categoryId"
      JOIN "AuctionTerms" t ON t."auctionId" = a.id
      WHERE a."publishedAt" <= ${sqlAt}::timestamp AND a.status IN ('SCHEDULED','LIVE','CLOSED') AND ${publicTestRunSql()}
        AND a.slug IS NOT NULL AND p.visible AND pc.visible AND c.visible ${categoryFilter} ${searchFilter}
      ORDER BY CASE WHEN a.status IN ('CLOSED','CANCELLED') OR a."endsAt" <= ${sqlAt}::timestamp THEN 2
                    WHEN a."startsAt" > ${sqlAt}::timestamp THEN 1 ELSE 0 END,
               CASE WHEN a.status IN ('SCHEDULED','LIVE') AND a."startsAt" <= ${sqlAt}::timestamp AND a."endsAt" > ${sqlAt}::timestamp THEN a."endsAt" END ASC,
               CASE WHEN a."startsAt" > ${sqlAt}::timestamp THEN a."startsAt" END ASC,
               CASE WHEN a.status IN ('CLOSED','CANCELLED') OR a."endsAt" <= ${sqlAt}::timestamp THEN a."endsAt" END DESC,
               a.id ASC
      ${sqlWindow}`;
    const found=ids.length?await db.auction.findMany({where:{id:{in:ids.map(item=>item.id)}},select:{...publicAuctionSelect,id:true}}):[];
    const byId=new Map(found.map(item=>[item.id,item]));
    rows=ids.map(item=>byId.get(item.id)!).filter(Boolean);
    total=await count();
  } else [rows,total] = await Promise.all([db.auction.findMany({where,select:publicAuctionSelect,orderBy,...pagination}),count()]);
  const matched=total??rows.length;
  return {items:rows.map(row=>toPublicAuction(row,at)),total:matched,page:pageSize===null?1:query.page,pageSize:pageSize??matched,totalPages:pageSize===null?Number(matched>0):Math.ceil(matched/pageSize),serverNow:at.toISOString()};
  });
}
export async function listHomeAuctions(input:CatalogQuery,now?:Date){
  const {items,total,serverNow}=await listAuctions({...input,status:input.status==='upcoming'?'upcoming':'live',page:1},now,null);
  return {items,total,serverNow};
}
export async function getAuction(slug: string, now?: Date) {
  return cachedPublicData(`auction:${slug}:${now?.toISOString()??'current'}`,3000,async()=>{
  const at=now??await serverNow();
  const code=/^[1-9]\d{0,9}$/.test(slug)?Number(slug):null;
  const identifier=code!==null&&code<=2147483647?{publicCode:code}:{slug};
  const row = await db.auction.findFirst({where:{AND:[publicWhere(at),identifier]},select:publicAuctionDetailSelect});
  return row?toPublicAuction(row,at):null;
  });
}
export type QuickAuctionStatus='live'|'upcoming';
// The header needs a thumbnail, actual schedule and displayed fee, not full
// descriptions, rule snapshots, settlement relations or any submitted amounts.
export async function listQuickAuctions(status:QuickAuctionStatus='live',page:number|null=1,now?:Date) {
  return cachedPublicData(`quick-auctions:nearest:${status}:${page}:${now?.toISOString()??'current'}`,3000,async()=>{
  const at=now??await serverNow(),pageSize=10;
  const where=catalogWhere(catalogQuerySchema.parse({status,page:page??1}),at);
  const orderBy:Prisma.AuctionOrderByWithRelationInput[]=status==='upcoming'
    ?[{startsAt:'asc'},{id:'asc'}]
    :[{endsAt:'asc'},{id:'asc'}];
  const [rows,count]=await Promise.all([
    db.auction.findMany({where,orderBy,...(page===null?{}:{skip:(page-1)*pageSize,take:pageSize}),
      select:{slug:true,publicCode:true,status:true,startsAt:true,endsAt:true,isDemo:true,acceptedBidCount:true,presentation:true,
        product:{select:{title:true,titleAm:true,images:{orderBy:{sortOrder:'asc'},take:1,select:{path:true,alt:true}}}},
        terms:{select:{version:true,ruleVersion:true,entryFeePoints:true}},
        feeRevisions:{orderBy:[{effectiveAt:'desc'},{version:'desc'}],take:1,select:{version:true,feePoints:true}},
      }}),
    page===null?undefined:db.auction.count({where})
  ]);
  const total=count??rows.length;
  return {items:rows.map(row=>{const override=readAuctionPresentation(row.presentation);return {
    slug:row.slug!,code:String(row.publicCode),status:effectiveStatus(row,at),startsAt:row.startsAt!.toISOString(),endsAt:row.endsAt!.toISOString(),isDemo:row.isDemo,bidCount:row.acceptedBidCount,
    product:override?{title:override.title,titleAm:override.titleAm??null,images:override.images.slice(0,1).map(image=>({path:image.path,alt:image.alt}))}:row.product!,
    terms:{version:row.feeRevisions[0]?.version??row.terms!.version,ruleVersion:row.terms!.ruleVersion,entryFeePoints:(row.feeRevisions[0]?.feePoints??row.terms!.entryFeePoints).toString()},
  }}),total,page:page??1,pageSize:page===null?total:pageSize,totalPages:page===null?Number(total>0):Math.ceil(total/pageSize),serverNow:at.toISOString()};
  });
}
// Keep existing callers compatible while the header moves to Live / Upcoming.
export async function listQuickLiveAuctions(page=1){return listQuickAuctions('live',page)}

// One bounded aggregate, with the same publication/visibility/terms and tagged
// preview boundary as catalogWhere. No product cards or private records load.
export async function getAuctionSummary(now?:Date,filters?:Pick<CatalogQuery,'category'|'q'>){
  if(filters?.category||filters?.q){
    const at=now??await serverNow();
    const query=catalogQuerySchema.parse(filters);
    const [totalLive,totalUpcoming]=await Promise.all([
      countAuctions({...query,status:'live'},at),
      countAuctions({...query,status:'upcoming'},at),
    ]);
    return {totalLive,totalUpcoming,serverNow:at.toISOString()};
  }
  return cachedPublicData(`auction-summary:${now?.toISOString()??'current'}`,3000,async()=>{
    const at=now?Prisma.sql`${now.toISOString()}::timestamp`:Prisma.sql`CURRENT_TIMESTAMP AT TIME ZONE 'UTC'`;
    const clock=now?Prisma.sql`${now.toISOString()}::timestamptz`:Prisma.sql`CURRENT_TIMESTAMP`;
    const rows=await db.$queryRaw<{totalLive:number;totalUpcoming:number;serverNow:Date}[]>`
      SELECT count(*) FILTER (WHERE a."startsAt"<=(${at}) AND a."endsAt">(${at}))::int AS "totalLive",
        count(*) FILTER (WHERE a."startsAt">(${at}))::int AS "totalUpcoming",${clock} AS "serverNow"
      FROM "Auction" a
      JOIN "Product" p ON p.id=a."productId"
      JOIN "Category" pc ON pc.id=p."categoryId"
      JOIN "Category" c ON c.id=a."categoryId"
      JOIN "AuctionTerms" t ON t."auctionId"=a.id
      WHERE a."publishedAt"<=(${at}) AND a.status IN ('SCHEDULED','LIVE') AND a.slug IS NOT NULL
        AND ${publicTestRunSql()} AND p.visible AND pc.visible AND c.visible`;
    const row=rows[0];
    return {totalLive:row.totalLive,totalUpcoming:row.totalUpcoming,serverNow:row.serverNow.toISOString()};
  });
}
export async function listCategories(now?: Date) {
  return cachedPublicData(`categories:${now?.toISOString()??'current'}`,5000,async()=>{
  now ??= await serverNow();
  const sqlNow=now.toISOString();
  // Aggregate in PostgreSQL instead of transferring every auction for each page.
  // Match public catalog listings: visible product/category, published, and not cancelled.
  const rows=await db.$queryRaw<{slug:string;name:string;nameAm:string|null;description:string;descriptionAm:string|null;requiresEligibilityReview:boolean;all:number;live:number;upcoming:number;closed:number}[]>`
    SELECT c.slug,c.name,c."nameAm",c.description,c."descriptionAm",c."requiresEligibilityReview",
      count(a.id)::int AS all,
      count(a.id) FILTER (WHERE a.status IN ('SCHEDULED','LIVE') AND a."startsAt"<=${sqlNow}::timestamp AND a."endsAt">${sqlNow}::timestamp)::int AS live,
      count(a.id) FILTER (WHERE a.status IN ('SCHEDULED','LIVE') AND a."startsAt">${sqlNow}::timestamp AND a."endsAt">${sqlNow}::timestamp)::int AS upcoming,
      count(a.id) FILTER (WHERE a.status = 'CLOSED' OR (a.status IN ('SCHEDULED','LIVE') AND a."endsAt"<=${sqlNow}::timestamp))::int AS closed
    FROM "Category" c
    LEFT JOIN ("Auction" a
      JOIN "Product" p ON p.id=a."productId" AND p.visible
      JOIN "Category" pc ON pc.id=p."categoryId" AND pc.visible
      JOIN "AuctionTerms" t ON t."auctionId"=a.id)
      ON a."categoryId"=c.id AND a."publishedAt"<=${sqlNow}::timestamp AND ${publicTestRunSql()}
        AND a.slug IS NOT NULL AND a.status IN ('SCHEDULED','LIVE','CLOSED')
    WHERE c.visible GROUP BY c.id HAVING count(a.id)>0 ORDER BY c."sortOrder",c.name`;
  return rows.map(({all,live,upcoming,closed,...category})=>({...category,counts:{all,live,upcoming,closed}}));
  });
}
export async function getCategory(slug: string, now?: Date) {
  const categories=await listCategories(now);
  return categories.find(category=>category.slug===slug)??null;
}
export async function listResults(page = 1, now?: Date) {
  return cachedPublicData(`legacy-results:${page}:${now?.toISOString()??'current'}`,5000,async()=>{
  const at=now??await serverNow();
  const where: Prisma.AuctionWhereInput = {AND:[publicWhere(at),statusWhere('closed',at),{result:{is:{publishedAt:{lte:at}}}}]};
  const [rows,total]=await db.$transaction([db.auction.findMany({where,select:publicAuctionSelect,orderBy:[{endsAt:'desc'},{id:'asc'}],skip:(page-1)*6,take:6}),db.auction.count({where})]);
  return {items:rows.map(row=>toPublicAuction(row,at)),total,page,totalPages:Math.ceil(total/6)};
  });
}
export async function getResult(code: string, now?: Date) {
  return cachedPublicData(`legacy-result:${code}:${now?.toISOString()??'current'}`,5000,async()=>{
  const at=now??await serverNow();
  const row=await db.auction.findFirst({where:{AND:[publicWhere(at),statusWhere('closed',at),{code,result:{is:{publishedAt:{lte:at}}}}]},select:publicAuctionSelect});
  return row?toPublicAuction(row,at):null;
  });
}
