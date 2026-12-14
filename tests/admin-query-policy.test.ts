import {describe,it,expect} from 'vitest';
import {AdminPrefetchBudget,adminAuctionView,adminMutationResources,adminResourceMatches,adminResourcePath,adminRouteResources} from '../src/lib/admin-query-policy';
describe('private admin cache policy',()=>{
 it.each(['walletCredit','walletDebit'])('refreshes player balances and audit after %s',action=>{
  expect(adminMutationResources(action)).toEqual(['workspace/players','users','audit']);
 });
 it('deduplicates equivalent filters while keeping pages and values distinct',()=>{expect(adminResourcePath('products?status=VISIBLE&page=2&q=power')).toBe(adminResourcePath('products?q=power&page=2&status=VISIBLE'));expect(adminResourcePath('products?page=1')).not.toBe(adminResourcePath('products?page=2'));expect(()=>adminResourcePath('https://foreign.test/users')).toThrow();expect(()=>adminResourcePath('users#private')).toThrow()});
 it('invalidates only affected business read models',()=>{expect(adminMutationResources('suspend')).toEqual(['workspace/players','users']);expect(adminMutationResources('broadcast')).not.toContain('dashboard');expect(adminMutationResources('product')).not.toContain('workspace/transactions');expect(adminResourceMatches('workspace/players/example?tab=wallet','workspace/players')).toBe(true);expect(adminResourceMatches('workspace/players-private','workspace/players')).toBe(false);expect(adminMutationResources('unrecognized')).toEqual([])});
 it('refreshes catalog and auction views after replacing a published product',()=>{expect(adminMutationResources('replaceProduct')).toEqual(['auctions','products','dashboard/auctions'])});
 it('bounds intent warming and never repeats across identity lifetimes',()=>{const budget=new AdminPrefetchBudget();expect(budget.allow('one','/admin/users',10000)).toBe(true);expect(budget.allow('one','/admin/users',10001)).toBe(false);for(let n=0;n<3;n++)expect(budget.allow('one',`/admin/test${n}`,10002+n)).toBe(true);expect(budget.allow('one','/admin/extra',10005)).toBe(false);expect(budget.allow('two','/admin/users',20001)).toBe(true);budget.reset();expect(budget.allow('one','/admin/users',20002)).toBe(true)});
 it('reconciles confirmed provider checks without invalidating previews or unrelated catalog forms',()=>{expect(adminMutationResources('check','chapa')).toContain('workspace/transactions');expect(adminMutationResources('check','chapa')).toContain('dashboard');expect(adminMutationResources('check','chapa')).not.toContain('products');expect(adminMutationResources('add-funds','payments')).toContain('workspace/players');expect(adminMutationResources('preview-policy','payments')).toEqual([]);expect(adminMutationResources('save-policy','referrals')).toEqual(['referrals','workspace/referrals'])});
 it('warms exact bounded resources and leaves financial queues to their own filters',()=>{expect(adminRouteResources('/admin')).toEqual(['dashboard/summary','dashboard/auctions']);expect(adminRouteResources('/admin/users?page=3&q=amy')[0]).toContain('page=3');expect(adminRouteResources('/admin/payments')).toEqual([]);expect(adminRouteResources('https://external.test/admin')).toEqual([])});
 it('resolves Live and Upcoming tabs and their warmed resource consistently',()=>{
  expect(adminAuctionView('', 'LIVE').id).toBe('live');
  expect(adminAuctionView('in-progress', 'UPCOMING').id).toBe('upcoming');
  expect(adminRouteResources('/admin/auctions?view=upcoming&page=2')[0]).toBe('auctions?status=UPCOMING&q=&category=&page=2');
  expect(adminRouteResources('/admin/auctions?status=LIVE')[0]).toContain('status=LIVE');
  expect(adminRouteResources('/admin/auctions?status=FAILED')[0]).toContain('status=FAILED');
 });
});
