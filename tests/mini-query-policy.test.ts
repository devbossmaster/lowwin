import {describe,expect,it} from 'vitest';
import {MINI_QUERY_POLICIES,miniQueryPolicy,matchesPrivateResource} from '../src/components/mini-query-policy';
import {catalogBatchUrl,catalogFeedUrl,quickAuctionListUrl,winnersQueryUrl} from '../src/lib/catalog-query';

describe('Mini App resource contracts',()=>{
 it('uses distinct public cache keys for full feeds, the compact list, and legacy batches',()=>{
  const query={status:'live',sort:'newest',page:1,q:''} as const;
  expect(catalogFeedUrl(query)).toBe(catalogFeedUrl({...query,page:2}));
  expect(catalogFeedUrl({...query,q:'phone'})).not.toBe(catalogFeedUrl(query));
  expect(catalogFeedUrl({...query,status:'upcoming'})).not.toBe(catalogFeedUrl(query));
  expect(catalogFeedUrl(query)).not.toBe(catalogBatchUrl(query));
  expect(quickAuctionListUrl('live')).toBe('/api/catalog/auctions?view=quick&status=live&all=1');
  expect(quickAuctionListUrl('upcoming')).not.toBe(quickAuctionListUrl('live'));
 });
 it('gives live financial data shorter finite freshness than immutable results',()=>{
  expect(miniQueryPolicy('/api/wallet').staleMs).toBeLessThan(miniQueryPolicy('/api/results/42/breakdown?page=1').staleMs);
  for(const policy of Object.values(MINI_QUERY_POLICIES)){expect(Number.isFinite(policy.staleMs)).toBe(true);expect(policy.retainMs).toBeGreaterThan(policy.staleMs)}
  expect(miniQueryPolicy('/api/wallet').refreshOnResume).toBe(true);expect(miniQueryPolicy('/api/catalog/auctions/item').refreshOnResume).toBe(true);
  expect(miniQueryPolicy('/api/my-bids?view=finished&page=1').refreshOnResume).toBe(false);
  expect(miniQueryPolicy('/api/my-bids?view=live&page=1').staleMs).toBeLessThan(miniQueryPolicy('/api/my-bids?view=finished&page=1').staleMs);
 });
 it('shares matching catalog projections without mixing status or filtered pages',()=>{
  const query={status:'live',sort:'code',page:1,q:'phone',category:'electronics'} as const;
  expect(catalogBatchUrl(query)).toBe(catalogBatchUrl({...query,page:2},1));
  expect(catalogBatchUrl(query,2)).not.toBe(catalogBatchUrl(query,1));
  expect(catalogBatchUrl({...query,status:'upcoming'})).not.toBe(catalogBatchUrl(query));
  expect(winnersQueryUrl()).toBe(winnersQueryUrl(1));
 });
 it('invalidates an exact resource family without overmatching similar slugs',()=>{
  expect(matchesPrivateResource('/api/auctions/phone/bids?page=2#language=am','/api/auctions/phone')).toBe(true);
  expect(matchesPrivateResource('/api/auctions/phone-case/bids','/api/auctions/phone')).toBe(false);
  expect(matchesPrivateResource('/api/results/winners?page=1','/api/wallet')).toBe(false);
 });
});
