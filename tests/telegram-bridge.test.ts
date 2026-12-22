import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GoPage, { metadata } from '../src/app/go/page';

const browser = vi.hoisted(() => ({ userAgent: '', effects: [] as Array<() => void> }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': browser.userAgent }) }));
vi.mock('react', async (load) => ({
  ...await load<typeof import('react')>(),
  useEffect: (effect: () => void) => browser.effects.push(effect),
}));

async function render(query: Record<string, string | string[]> = {}) {
  return renderToStaticMarkup(await GoPage({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  browser.effects.length = 0;
  browser.userAgent = 'iPhone TikTok';
  vi.stubEnv('NEXT_PUBLIC_TELEGRAM_BOT_USERNAME', undefined);
  vi.stubEnv('NEXT_PUBLIC_DEFAULT_START_PARAM', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('LowWin Telegram bridge', () => {
  it('serves the browser button and Telegram links before JavaScript, even without configuration', async () => {
    const html = await render();
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(html).toContain('href="tg://resolve?domain=LowWinBot"');
    expect(html).toContain('href="https://t.me/LowWinBot"');
    expect(html).toContain('Open in Telegram');
    expect(html).toContain('Open on Web / Download');
    expect(html).toContain('href="x-safari-https://lowwin.shop/go"');
    expect(html).toContain('Open in browser');
    expect(html).toContain('Copy Telegram link');
    expect(html).not.toContain('•••');
  });

  it('sanitizes start before src, caps it at 64 and keeps the configured defaults optional', async () => {
    vi.stubEnv('NEXT_PUBLIC_TELEGRAM_BOT_USERNAME', 'ExampleBot');
    vi.stubEnv('NEXT_PUBLIC_DEFAULT_START_PARAM', 'default!');
    browser.userAgent = 'iPhone Safari';
    const html = await render({ start: ['a_-?B#&' + '9'.repeat(90), 'ignored'], src: 'video1' });
    const tag = 'a_-B' + '9'.repeat(60);
    expect(html).toContain(`href="tg://resolve?domain=ExampleBot&amp;start=${tag}"`);
    expect(html).toContain(`href="https://t.me/ExampleBot?start=${tag}"`);
    expect(html).not.toContain('Open in browser');
    expect(await render({ start: '!@', src: 'video 1' })).toContain('?start=video1"');
    expect(await render()).toContain('?start=default"');
  });

  it('attempts the official app once in external Android browsers with an encoded HTTPS fallback', async () => {
    const userAgent = 'Android Chrome';
    browser.userAgent = userAgent;
    const replace = vi.fn(() => { throw new Error('Blocked by WebView'); });
    vi.stubGlobal('navigator', { userAgent });
    vi.stubGlobal('window', { location: { replace } });
    const html = await render({ src: 'video-1' });
    const web = 'https://t.me/LowWinBot?start=video-1';
    expect(html).toContain(`href="${web}"`);
    expect(html).toContain('href="tg://resolve?domain=LowWinBot&amp;start=video-1"');
    browser.effects[0]();
    browser.effects[0]();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(`intent://resolve?domain=LowWinBot&start=video-1#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=${encodeURIComponent(web)};end`);
  });

  it.each(['iPhone TikTok', 'iPad BytedanceWebview', 'iPod musical_ly', 'iPhone ByteLocale', 'Android TikTok'])('waits for a browser tap in %s and preserves only the sanitized tag', async userAgent => {
    browser.userAgent = userAgent;
    const location = { href: '', replace: vi.fn() };
    vi.stubGlobal('navigator', { userAgent });
    vi.stubGlobal('window', { location });
    const html = await render({ src: 'vi deo-1!', next: 'https://example.com' });
    const web = 'https://t.me/LowWinBot?start=video-1';
    const href = userAgent.startsWith('Android')
      ? `intent://lowwin.shop/go?start=video-1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(web)};end`
      : 'x-safari-https://lowwin.shop/go?start=video-1';
    expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain('example.com');
    expect(html.indexOf('Open in browser')).toBeLessThan(html.indexOf('Open in Telegram'));
    browser.effects[0]();
    expect(location.href).toBe('');
    expect(location.replace).not.toHaveBeenCalled();
  });

  it('honors the actual TikTok webview if the initial request showed a desktop browser', async () => {
    browser.userAgent = 'desktop';
    const location = { href: '', replace: vi.fn() };
    vi.stubGlobal('navigator', { userAgent: 'Android TikTok' });
    vi.stubGlobal('window', { location });
    await render();
    browser.effects[0]();
    expect(location.href).toBe('');
    expect(location.replace).not.toHaveBeenCalled();
  });

  it.each(['iPhone Safari', 'Android Chrome'])('shows a browser-first bio link without TikTok markers on %s and drops that flag on handoff', async userAgent => {
    browser.userAgent = userAgent;
    const replace = vi.fn();
    vi.stubGlobal('navigator', { userAgent });
    vi.stubGlobal('window', { location: { replace } });
    const html = await render({ browser: '1', start: 'tiktok_bio' });
    expect(html).toContain('Open in browser');
    expect(html).toContain('lowwin.shop/go?start=tiktok_bio');
    expect(html).not.toContain('browser=1');
    browser.effects[0]();
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(['iPhone Safari', 'desktop', 'desktop TikTok'])('redirects %s to HTTPS without an empty tag', async userAgent => {
    const replace = vi.fn();
    vi.stubGlobal('navigator', { userAgent });
    vi.stubGlobal('window', { location: { replace } });
    await render({ src: '!@' });
    browser.effects[0]();
    expect(replace).toHaveBeenCalledWith('https://t.me/LowWinBot');
  });
});
