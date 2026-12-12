import type {CatalogQuery} from '@/modules/auctions/catalog';
/** Small catalog batch for callers such as the auction recommendations. */
export function catalogBatchUrl(query:CatalogQuery,page=query.page){
 return '/api/catalog/auctions?'+new URLSearchParams({view:query.status==='live'?'home':'browse',status:query.status,sort:query.sort,page:String(page),...(query.category?{category:query.category}:{}),...(query.q?{q:query.q}:{})});
}
export function catalogFeedUrl(query:CatalogQuery){
 return '/api/catalog/auctions?'+new URLSearchParams({view:'feed',status:query.status==='upcoming'?'upcoming':'live',sort:query.sort,...(query.category?{category:query.category}:{}),...(query.q?{q:query.q}:{})});
}
export function quickAuctionListUrl(status:'live'|'upcoming'){
 return `/api/catalog/auctions?view=quick&status=${status}&all=1`;
}
export function auctionSummaryUrl(filters?:Pick<CatalogQuery,'category'|'q'>){
 const params=new URLSearchParams({view:'summary'});
 if(filters?.category)params.set('category',filters.category);
 if(filters?.q)params.set('q',filters.q);
 return '/api/catalog/auctions?'+params;
}
export function winnersQueryUrl(page=1){return `/api/results/winners?page=${page}`}
export function recentWinnersQueryUrl(){return '/api/results/recent-winners'}
