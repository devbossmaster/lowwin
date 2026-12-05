import {beforeEach,describe,it,expect,vi} from 'vitest';
import type {PrismaClient} from '@prisma/client';
import {auctionList,readOverviewSummary,readOverviewAuctions,readOverviewLifetime} from '../src/modules/admin/workspace-read';
const now=new Date('2026-11-10T10:00:00Z');
describe('progressive minimal admin Overview',()=>{
 beforeEach(()=>vi.stubEnv('CHAPA_SCHEMA_READY','true'));
 it('keeps landing counts independent of the daily receipt total',async()=>{
  const $queryRaw=vi.fn()
   .mockResolvedValueOnce([{auctions:2,players:1683,deliveries:0,newMembers:8}])
   .mockRejectedValueOnce(Error('receipt read unavailable'))
   .mockResolvedValueOnce([{count:11}])
   .mockResolvedValueOnce([{paidEtb:'173.50'}]);
  const value=await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'owner',role:'OWNER',now});
  expect(value).toMatchObject({
   auctions:{state:'ready',count:2},players:{state:'ready',count:1683},walletPaidBids:{state:'ready',count:11},
   deliveries:{state:'ready',count:0},daily:{newMembers:{state:'ready',count:8},money:{state:'error'},bidFees:{state:'ready',paidEtb:'173.50'}},
  });
  expect($queryRaw).toHaveBeenCalledTimes(4);
  const [counts,receipts,walletBids,bidFees]=$queryRaw.mock.calls.map(([query])=>query);
  expect(counts.text).not.toMatch(/Journal|Posting|LedgerAccount|biddersToday/);
  expect(counts.values).toContain('2026-11-09T21:00:00.000Z');
  expect(receipts.text).toContain('"Journal"');
  expect(receipts.text).not.toMatch(/Posting|LedgerAccount/);
  expect(receipts.values).toContain(now.toISOString());
  expect(walletBids.values).toEqual(['2026-11-09T21:00:00.000Z',now.toISOString()]);
  expect(walletBids.text).toContain('j.kind=\'BID_FEE\'');
  expect(walletBids.text).toContain('w."userId"=b."userId"');
  expect(walletBids.text).toContain('p.delta<0');
  expect(walletBids.text).toContain("c.receipt->'bids' @>");
  expect(walletBids.text).toContain('"ArifPayCheckout"');
  expect(bidFees.values).toEqual(['2026-11-09T21:00:00.000Z',now.toISOString()]);
  expect(bidFees.text).toContain('"AuctionBidFunding"');
  expect(bidFees.text).toContain('f.gross-f.discount-f.bonus');
 });
 it('keeps credited promotional funds out of the incoming deposits and payments totals',async()=>{
  const $queryRaw=vi.fn()
   .mockResolvedValueOnce([{auctions:1,players:2,deliveries:0,newMembers:1}])
   .mockResolvedValueOnce([{depositCents:'10000',depositBonusCents:'1000',successfulPayments:2,paymentCents:'15000'}])
   .mockResolvedValueOnce([{count:1}])
   .mockResolvedValueOnce([{paidEtb:'80.00'}]);
  const value=await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'owner',role:'OWNER',now});
  expect(value.daily).toMatchObject({money:{state:'ready',depositEtb:'100.00',depositBonusEtb:'10.00',successfulPayments:2,paymentEtb:'150.00'},bidFees:{state:'ready',paidEtb:'80.00'}});
  const receipt=$queryRaw.mock.calls[1][0];
  expect(receipt.text).toContain("bonus_journal.kind='DEPOSIT_BONUS'");
  expect(receipt.text).toContain("bonus.result->>'principalJournalId'=j.id");
  expect(receipt.text).toContain('COALESCE(SUM(cents),0)::text AS "paymentCents"');
 });
 it('does not query unauthorized information or expose an assumed zero on errors',async()=>{const $queryRaw=vi.fn().mockResolvedValue([{auctions:0}]);expect(await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'catalog',role:'CATALOG_MANAGER',now})).toEqual({serverNow:now.toISOString(),auctions:{state:'ready',count:0}});expect($queryRaw.mock.calls[0][0].text).not.toMatch(/"user"|ChapaCheckout|FulfillmentCase/);$queryRaw.mockRejectedValue(Error('offline'));expect((await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'catalog',role:'CATALOG_MANAGER',now})).auctions).toEqual({state:'error'})});
 it('retains schema gating and assignee restrictions',async()=>{vi.stubEnv('CHAPA_SCHEMA_READY','false');const $queryRaw=vi.fn().mockResolvedValue([{players:4,newMembers:1}]);const support=await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'support',role:'SUPPORT',now});expect(support.walletPaidBids).toEqual({state:'error'});expect(support.daily).toEqual({newMembers:{state:'ready',count:1}});expect($queryRaw).toHaveBeenCalledTimes(1);expect($queryRaw.mock.calls[0][0].text).not.toContain('ChapaCheckout');$queryRaw.mockResolvedValue([{deliveries:1}]);const delivery=await readOverviewSummary({$queryRaw} as unknown as PrismaClient,{id:'delivery-staff',role:'FULFILLMENT',now});expect(delivery.walletPaidBids).toBeUndefined();expect($queryRaw.mock.calls.at(-1)![0].values).toContain('delivery-staff')});
 it('loads just five active rows independently and rejects non-catalog callers',async()=>{const $queryRaw=vi.fn().mockResolvedValue([]),db={$queryRaw} as unknown as PrismaClient;expect(await readOverviewAuctions(db,{role:'OWNER',now})).toEqual({serverNow:now.toISOString(),items:[]});expect($queryRaw.mock.calls[0][0].text).toContain('LIMIT 5');expect($queryRaw.mock.calls[0][0].text).not.toContain('SELECT a.*');await expect(readOverviewAuctions(db,{role:'SUPPORT',now})).rejects.toThrow('permission');expect($queryRaw).toHaveBeenCalledTimes(1)});
 it('returns ledger-backed lifetime figures only to staff with wallet access',async()=>{
  const $queryRaw=vi.fn().mockResolvedValue([{
   paidBidFeesEtb:'162.50',refundedBidFeesEtb:'12.50',netBidRevenueEtb:'150.00',purchaseCostsEtb:'25.60',auctionProfitEtb:'109.15',missingPurchaseCosts:1,depositBonusCents:'1025',referralRewardCents:'500',
  }]);
  const db={$queryRaw} as unknown as PrismaClient;
  await expect(readOverviewLifetime(db,{role:'CATALOG_MANAGER',now})).rejects.toThrow('permission');
  expect($queryRaw).not.toHaveBeenCalled();
  expect(await readOverviewLifetime(db,{role:'OWNER',now})).toEqual({
   paidBidFeesEtb:'162.50',refundedBidFeesEtb:'12.50',netBidRevenueEtb:'150.00',purchaseCostsEtb:'25.60',auctionProfitEtb:'109.15',missingPurchaseCosts:1,depositBonusEtb:'10.25',referralRewardsEtb:'5.00',
  });
  const [query]=$queryRaw.mock.calls[0];
  expect(query.text).toContain("status='COMPLETED'");
  expect(query.text).toContain("c.mode='live'");
  expect(query.text).toContain('r."creditedAt"<=');
  expect(query.text).toContain('fees.paid-refunds.refunded');
 });
 it.each(['LIVE','UPCOMING'])('filters %s auctions and applies newest-first ordering before paging',async status=>{
  const findMany=vi.fn().mockResolvedValue([]),count=vi.fn().mockResolvedValue(28);
  await auctionList({auction:{findMany,count}} as unknown as PrismaClient,now,{page:2,status,includeCategories:false});
  const [selection]=findMany.mock.calls[0];
  expect(selection.where.startsAt).toEqual(status==='LIVE'?{lte:now}:{gt:now});
  expect(selection.where.endsAt).toEqual({gt:now});
  expect(selection.orderBy).toEqual([{publishedAt:{sort:'desc',nulls:'last'}},{publicCode:'desc'}]);
  expect(selection.skip).toBe(25);
  expect(count).toHaveBeenCalledWith({where:selection.where});
 });
});
