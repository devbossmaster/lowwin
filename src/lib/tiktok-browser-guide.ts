import { detectTelegramLaunchVisitor } from './telegram-launch-links';

export const TIKTOK_BROWSER_GUIDE_HEADER = 'x-lowwin-tiktok-guide';

export function shouldShowTikTokBrowserGuide(request: Headers, search: URLSearchParams) {
  if ((request.get('sec-fetch-dest') ?? 'document') !== 'document' || request.has('rsc') ||
    request.has('next-router-prefetch') ||
    /prefetch|prerender/i.test(request.get('sec-purpose') ?? request.get('purpose') ?? '')) return false;

  if (['login', 'telegramLoginError', 'tgWebAppData', 'tgWebAppPlatform', 'startapp'].some(key => search.has(key))) return false;

  const userAgent = request.get('user-agent') ?? '';
  const { platform, inTikTok } = detectTelegramLaunchVisitor(userAgent);
  if (platform === 'desktop') return false;
  if (inTikTok || /com\.zhiliaoapp\.musically|com\.ss\.android\.ugc\.trill/i.test(userAgent)) return true;

  // Some versions omit TikTok's UA markers. Require a TikTok referrer and an
  // embedded browser signature so opening the link in Safari/Chrome clears the guide.
  const webView = platform === 'android' ? /;\s*wv\b/i.test(userAgent)
    : /\bAppleWebKit\//i.test(userAgent) && /\bMobile\//i.test(userAgent) &&
      !/\b(?:Safari|CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)\//i.test(userAgent);
  const referrer = request.get('referer') ?? '';
  return webView && /^https:\/\/(?:[a-z0-9-]+\.)*tiktok\.com(?:[/?#]|$)/i.test(referrer);
}
