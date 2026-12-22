export type TelegramLaunchPlatform = 'android' | 'ios' | 'desktop';

export function detectTelegramLaunchVisitor(userAgent: string) {
  let platform: TelegramLaunchPlatform = 'desktop';
  if (/Android/i.test(userAgent)) platform = 'android';
  else if (/iPhone|iPad|iPod/i.test(userAgent)) platform = 'ios';

  return { platform, inTikTok: /musical_ly|BytedanceWebview|TikTok|ByteLocale/i.test(userAgent) };
}

export function telegramLaunchLinks(username: string, payload: string, androidClient: 'any' | 'official' = 'any') {
  const webFallback = `https://t.me/${username}${payload ? `?start=${payload}` : ''}`;
  const destination = `resolve?domain=${username}${payload ? `&start=${payload}` : ''}`;
  const appPackage = androidClient === 'official' ? 'package=org.telegram.messenger;' : '';
  return {
    webFallback,
    iosScheme: `tg://${destination}`,
    androidIntent: `intent://${destination}#Intent;scheme=tg;${appPackage}S.browser_fallback_url=${encodeURIComponent(webFallback)};end`,
  };
}
