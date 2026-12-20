'use client';

import { useEffect, useRef, useState } from 'react';

function detectVisitor(userAgent: string) {
  let platform: 'android' | 'ios' | 'desktop' = 'desktop';
  if (/Android/i.test(userAgent)) platform = 'android';
  else if (/iPhone|iPad|iPod/i.test(userAgent)) platform = 'ios';

  return { platform, inTikTok: /musical_ly|BytedanceWebview|TikTok/i.test(userAgent) };
}

function telegramLinks(username: string, payload: string) {
  const webFallback = `https://t.me/${username}${payload ? `?start=${payload}` : ''}`;
  const destination = `resolve?domain=${username}${payload ? `&start=${payload}` : ''}`;
  return {
    webFallback,
    iosScheme: `tg://${destination}`,
    androidIntent: `intent://${destination}#Intent;scheme=tg;S.browser_fallback_url=${encodeURIComponent(webFallback)};end`,
  };
}

function replaceLocation(url: string) {
  try {
    window.location.replace(url);
  } catch {
    // The anchor remains available when the browser declines the handoff.
  }
}

export function TelegramLauncher({ username, payload, initialUserAgent }: {
  username: string;
  payload: string;
  initialUserAgent: string;
}) {
  const [userAgent, setUserAgent] = useState(initialUserAgent);
  const attempted = useRef<string | null>(null);
  const { webFallback, iosScheme, androidIntent } = telegramLinks(username, payload);
  const { platform, inTikTok } = detectVisitor(userAgent);
  const primaryHref = platform === 'android' ? androidIntent : platform === 'ios' ? iosScheme : webFallback;

  useEffect(() => {
    const browserAgent = navigator.userAgent;
    setUserAgent(browserAgent);
    const visitor = detectVisitor(browserAgent);
    if (visitor.platform === 'desktop' || (visitor.platform === 'ios' && visitor.inTikTok)) return;

    const target = visitor.platform === 'android' ? androidIntent : iosScheme;
    const launch = () => {
      if (attempted.current === target) return;
      attempted.current = target;
      replaceLocation(target);
    };

    if (visitor.platform === 'android') {
      launch();
      return;
    }

    const timer = window.setTimeout(() => {
      if (!document.hidden) replaceLocation(webFallback);
    }, 1500);
    const cancelFallback = () => window.clearTimeout(timer);
    const cancelWhenHidden = () => {
      if (document.hidden) cancelFallback();
    };
    document.addEventListener('visibilitychange', cancelWhenHidden);
    window.addEventListener('pagehide', cancelFallback);
    launch();

    return () => {
      cancelFallback();
      document.removeEventListener('visibilitychange', cancelWhenHidden);
      window.removeEventListener('pagehide', cancelFallback);
    };
  }, [androidIntent, iosScheme, webFallback]);

  return (
    <div className="w-full max-w-xs space-y-4 text-center">
      <a
        href={primaryHref}
        className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-blue-700 px-4 py-3 text-base font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        Open in Telegram
      </a>
      <a href={webFallback} className="inline-flex min-h-11 items-center text-sm text-slate-700 underline underline-offset-4">
        Continue on web
      </a>
      {inTikTok && (
        <p className="text-sm leading-relaxed text-slate-600">
          If Telegram doesn’t open, tap the top-right <strong>⋯</strong> menu and choose <strong>Open in browser</strong>.
        </p>
      )}
    </div>
  );
}
