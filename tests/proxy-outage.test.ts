import {beforeEach,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const access=vi.hoisted(()=>({getMiniSession:vi.fn(),localMiniPreview:vi.fn(()=>false)}));
vi.mock('../src/modules/auth/mini-access',()=>access);
import {proxy} from '../src/proxy';
beforeEach(()=>{vi.clearAllMocks();access.getMiniSession.mockReset()});
describe('private access during database outages',()=>{
  it('serves the homepage guide to TikTok webviews without a session check',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    const visitors:Record<string,string>[]=[
      {'user-agent':'iPhone musical_ly'},
      {'user-agent':'Android BytedanceWebview'},
      {'user-agent':'Android TikTok'},
      {'user-agent':'iPhone ByteLocale'},
      {'user-agent':'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 Chrome/133.0.0.0','referer':'https://www.tiktok.com/'},
      {'user-agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148','referer':'https://www.tiktok.com/'},
    ];
    for(const headers of visitors){
      const response=await proxy(new NextRequest('https://localhost/?src=bio',{headers}));
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(response.headers.get('x-middleware-request-x-lowwin-tiktok-guide')).toBe('1');
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(access.getMiniSession).not.toHaveBeenCalled();
  });
  it('serves the normal home in external browsers even with a TikTok referrer',async()=>{
    for(const userAgent of [
      'iPhone AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      'iPhone AppleWebKit/605.1.15 CriOS/134.0 Mobile/15E148',
      'Android AppleWebKit/537.36 Chrome/133.0.0.0 Mobile Safari/537.36',
      'Desktop Chrome',
    ]){
      const response=await proxy(new NextRequest('https://localhost/',{headers:{'user-agent':userAgent,referer:'https://www.tiktok.com/'}}));
      expect(response.headers.get('x-middleware-next')).toBe('1');
      expect(response.headers.has('x-middleware-request-x-lowwin-tiktok-guide')).toBe(false);
    }
  });
  it('leaves authentication, Mini App launches and prefetched requests out of the guide',async()=>{
    const headers={'user-agent':'Android TikTok'};
    for(const path of ['/?login=1','/?telegramLoginError=expired','/?tgWebAppPlatform=android']){
      expect((await proxy(new NextRequest('https://localhost'+path,{headers}))).headers.has('x-middleware-request-x-lowwin-tiktok-guide')).toBe(false);
    }
    const preload=await proxy(new NextRequest('https://localhost/',{headers:{...headers,'sec-purpose':'prefetch'}}));
    expect(preload.headers.has('x-middleware-request-x-lowwin-tiktok-guide')).toBe(false);
    expect((await proxy(new NextRequest('https://localhost/',{headers:{'x-lowwin-tiktok-guide':'1'}}))).status).toBe(400);
  });
  it('serves only the three public guide illustrations without authentication',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    for(const name of ['choose-number','pay-entry','winning-result'])for(const method of ['GET','HEAD'])expect((await proxy(new NextRequest(`http://localhost/images/how-it-works/${name}.svg`,{method}))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/images/how-it-works/private.svg','/images/how-it-works/choose-number.svg/private'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(307);
  });
  it('serves the exact self-hosted fonts without widening private asset access',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    const files=['inter-latin-variable.woff2','noto-sans-ethiopic-variable.woff2','dm-sans-latin-variable.woff2','outfit-latin-variable.woff2'];
    for(const filename of files)for(const method of ['GET','HEAD'])expect((await proxy(new NextRequest(`http://localhost/fonts/${filename}`,{method}))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();
    access.getMiniSession.mockResolvedValue(null);
    for(const path of [...files.map(filename=>`/fonts/${filename}/private`),'/fonts/private-inter.woff2'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(307);
  });
  it('serves the public November hero during an auth outage without exposing nearby private paths',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    for(const method of ['GET','HEAD'])expect((await proxy(new NextRequest('http://localhost/images/lowwin-violet-hero-20261113.webp',{method}))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();
    access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/images/lowwin-violet-hero-20261113.webp/private','/images/private-winner.webp'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(307);
  });
  it('serves only the approved CBE video without database auth, including range requests',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    for(const method of ['GET','HEAD'])expect((await proxy(new NextRequest('http://localhost/video/cbe-bank-payment.mp4',{method,headers:{Range:'bytes=0-1023'}}))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/video/private.mp4','/video/cbe-bank-payment.mp4/private'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(307);
  });
  it('serves the exact public Chapa logo without a database lookup',async()=>{access.getMiniSession.mockRejectedValue(Error('Database unavailable'));expect((await proxy(new NextRequest('http://localhost/images/chapa-logo.svg'))).headers.get('x-middleware-next')).toBe('1');expect(access.getMiniSession).not.toHaveBeenCalled();access.getMiniSession.mockResolvedValue(null);expect((await proxy(new NextRequest('http://localhost/images/chapa-logo.svg/private'))).status).toBe(307)});
  it('leaves only exact Chapa callbacks public and delegates private checkout auth to its handlers',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Database unavailable'));
    for(const path of ['/api/payments/chapa/callback','/api/payments/chapa/webhook','/api/payments/chapa','/api/payments/chapa/checkouts','/api/payments/chapa/checkouts/11111111-1111-4111-a111-111111111111'])expect((await proxy(new NextRequest('http://localhost'+path))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();
    expect((await proxy(new NextRequest('http://localhost/payments/chapa/return'))).status).toBe(503);
    access.getMiniSession.mockResolvedValue(null);
    expect((await proxy(new NextRequest('http://localhost/payments/chapa/return'))).status).toBe(307);
    for(const path of ['/api/payments/chapa/webhook/extra','/api/payments/chapa/callback/extra','/api/payments/chapa/checkouts/not-a-uuid','/api/payments/chapa/checkouts/11111111-1111-4111-a111-111111111111/extra'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(401);
  });
  it('requires registered identity for a result deep link and preserves a safe return on Home',async()=>{
    access.getMiniSession.mockResolvedValue(null);
    const response=await proxy(new NextRequest('https://localhost/winners/123?view=all'));
    const location=new URL(response.headers.get('location')!);expect(response.status).toBe(307);expect(location.pathname).toBe('/');expect(location.searchParams.get('login')).toBe('1');expect(location.searchParams.get('next')).toBe('/winners/123?view=all');expect(access.getMiniSession).toHaveBeenCalledTimes(1);
  });
  it('delegates exact direct-charge routes to their session-guarded handlers without a duplicate auth read',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Private authentication is unavailable'));
    const id='11111111-1111-4111-a111-111111111111';
    for(const path of ['/api/payments/chapa/direct','/api/payments/chapa/methods?amountCents=1000','/api/payments/chapa/batches/quote',`/api/payments/chapa/batches/${id}/wallet`,`/api/payments/chapa/checkouts/${id}/authorize`])expect((await proxy(new NextRequest('http://localhost'+path))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/api/payments/chapa/direct/extra','/api/payments/chapa/batches/not-a-uuid/wallet',`/api/payments/chapa/checkouts/${id}/authorize/extra`])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(401);
  });
  it.each([
    ['/api/payments/chapa/direct/current','GET'],
    ['/api/payments/chapa/direct/current','POST'],
    ['/api/payments/chapa/direct/current/config','GET'],
    ['/api/payments/chapa/direct/bid','POST'],
    ['/api/payments/chapa/checkouts/11111111-1111-4111-a111-111111111111/events','GET'],
    ['/api/payments/chapa/batches/wallet?key=11111111-1111-4111-a111-111111111111','GET'],
    ['/api/payments/chapa/batches/wallet','POST'],
  ])('delegates %s %s to its fresh owner-authenticated handler without a Proxy database read',async(path,method)=>{
    access.getMiniSession.mockRejectedValue(Error('Proxy must not open another session lookup'));
    expect((await proxy(new NextRequest('http://localhost'+path,{method}))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();
  });
  it.each([
    '/api/payments/chapa/direct/current/extra',
    '/api/payments/chapa/direct/current/config/extra',
    '/api/payments/chapa/direct/currently',
    '/api/payments/chapa/direct/current/configuration',
    '/api/payments/chapa/direct/bid/extra',
    '/api/payments/chapa/checkouts/11111111-1111-4111-a111-111111111111/events/extra',
    '/api/payments/chapa/checkouts/not-a-uuid/events',
    '/api/payments/chapa/batches/wallet/extra',
  ])('keeps neighboring payment path %s behind Proxy authentication',async path=>{
    access.getMiniSession.mockResolvedValue(null);
    expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(401);
    expect(access.getMiniSession).toHaveBeenCalledOnce();
  });
  it('does not run database auth for known public assets or already guarded APIs',async()=>{
    access.getMiniSession.mockRejectedValue(new Error('Private authentication is unavailable'));
    for(const path of ['/logo.png','/banner11.png','/images/lowin-family-hero.webp','/fonts/dm-sans-latin-400.woff2','/fonts/dm-sans-latin-500.woff2','/fonts/dm-sans-latin-600.woff2','/fonts/dm-sans-latin-700.woff2','/fonts/noto-sans-ethiopic-variable.woff2','/api/payments/arifpay','/api/payments/arifpay/checkouts','/api/payments/arifpay/checkouts/11111111-1111-4111-a111-111111111111','/api/payments/arifpay/webhook','/api/media/11111111-1111-4111-a111-111111111111','/fonts/poppins-latin-400.woff2','/api/favorites','/api/favorites/phone','/api/my-bids','/api/alerts?summary=1','/api/auctions/phone/bids','/api/payments/verify-et/webhook']){
      expect((await proxy(new NextRequest(`http://localhost${path}`))).headers.get('x-middleware-next')).toBe('1');
    }
    expect(access.getMiniSession).not.toHaveBeenCalled();
  });
  it('delegates only exact transaction routes to their owner-guarded handlers',async()=>{
    access.getMiniSession.mockRejectedValue(Error('Private authentication is unavailable'));
    for(const path of ['/api/transactions?type=BID','/api/transactions/wallet/11111111-1111-4111-a111-111111111111'])expect((await proxy(new NextRequest('http://localhost'+path))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/api/transactions/extra','/api/transactions/wallet/not-an-id','/api/transactions/wallet/11111111-1111-4111-a111-111111111111/extra'])expect((await proxy(new NextRequest('http://localhost'+path))).status).toBe(401);
  });
  it('keeps unmatched API paths and private media protected',async()=>{
    access.getMiniSession.mockResolvedValue(null);
    for(const path of ['/api/favorites/phone/private','/api/media/123','/private.png','/images/private.webp','/images/lowin-family-hero.webp/private','/fonts/private.woff2','/fonts/dm-sans-latin-400.woff2/private','/api/payments/arifpay/checkouts/11111111-1111-4111-a111-111111111111/private','/api/payments/arifpay/webhook/private','/api/payments/verify-et/webhook/extra','/webhooks/verify','/webhooks/verify/extra','/webhooks/other'])expect((await proxy(new NextRequest(`http://localhost${path}`))).status).toBe(path.startsWith('/api/')?401:307);
  });
  it('keeps an unavailable session check closed and tells APIs to retry',async()=>{
    access.getMiniSession.mockRejectedValue({code:'P1001'});
    const response=await proxy(new NextRequest('http://localhost/api/private-unknown'));
    expect(response.status).toBe(503);expect(response.headers.get('retry-after')).toBe('5');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({error:'Connection interrupted. Please retry.'});
  });
  it('still denies unauthenticated API requests',async()=>{
    access.getMiniSession.mockResolvedValue(null);
    expect((await proxy(new NextRequest('http://localhost/api/private-unknown'))).status).toBe(401);
  });
  it('offers retry without a sign-in redirect during an outage',async()=>{
    access.getMiniSession.mockRejectedValue({code:'P1001'});
    const response=await proxy(new NextRequest('http://localhost/private-unknown'));
    expect(response.status).toBe(503);expect(response.headers.get('location')).toBeNull();expect(await response.text()).toContain('Retry');
  });
  it('allows a verified session and leaves public entry available without database work',async()=>{
    access.getMiniSession.mockResolvedValue({user:{id:'verified'}});
    expect((await proxy(new NextRequest('http://localhost/api/results'))).headers.get('x-middleware-next')).toBe('1');
    access.getMiniSession.mockClear();
    expect((await proxy(new NextRequest('http://localhost/telegram'))).headers.get('x-middleware-next')).toBe('1');
    expect(access.getMiniSession).not.toHaveBeenCalled();
  });
});
