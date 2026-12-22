'use client';

import { useEffect, useRef, useState } from 'react';
import { detectTelegramLaunchVisitor, type telegramLaunchLinks } from '@/lib/telegram-launch-links';

type LaunchLinks = ReturnType<typeof telegramLaunchLinks>;
type Visitor = ReturnType<typeof detectTelegramLaunchVisitor>;

function browserHref({ inTikTok, platform }: Visitor, webFallback: string, preferBrowser: boolean) {
  // A bio link can opt in even when TikTok omits its user-agent markers.
  if (platform === 'desktop' || (!inTikTok && !preferBrowser)) return null;
  // Open the same bridge in an external browser. Only the sanitized start tag travels with it.
  const destination = 'lowwin.shop/go' + new URL(webFallback).search;
  if (platform === 'ios') return `x-safari-https://${destination}`;
  return `intent://${destination}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(webFallback)};end`;
}

const primary = 'flex min-h-14 items-center justify-center gap-2 rounded-full bg-[#2563eb] px-4 text-base font-semibold text-white hover:bg-[#1d4ed8] active:bg-[#1e40af] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700';

export function TelegramLauncher({ links, initialVisitor, preferBrowser }: {
  links: LaunchLinks;
  initialVisitor: Visitor;
  preferBrowser: boolean;
}) {
  const { androidIntent, iosScheme, webFallback } = links;
  const [visitor, setVisitor] = useState(initialVisitor);
  const browser = browserHref(visitor, webFallback, preferBrowser);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const attempted = useRef<string | null>(null);

  useEffect(() => {
    const detected = detectTelegramLaunchVisitor(navigator.userAgent);
    setVisitor(detected);
    // TikTok can display an error over the page on an automatic app launch.
    if (browserHref(detected, webFallback, preferBrowser)) return;

    const target = detected.platform === 'android' ? androidIntent : webFallback;
    if (attempted.current === target) return;
    attempted.current = target;
    try {
      window.location.replace(target);
    } catch {
      // Both links stay available if the browser declines the handoff.
    }
  }, [androidIntent, webFallback, preferBrowser]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(webFallback);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }

  return (
    <>
      {browser && (
        <a href={browser} className={primary}>
          Open in browser
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 4h6v6M20 4 10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" />
          </svg>
        </a>
      )}
      <a href={iosScheme} className={browser
        ? 'mt-3 flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#f2f2f7] font-semibold focus-visible:outline-2 focus-visible:outline-blue-700'
        : primary}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path d="M21.8 3.5 18.5 20c-.2 1-1 1.2-1.8.6l-6-4.5 7.8-8.2c.4-.4 0-.7-.4-.4L7.7 14 2.5 12.3c-1.1-.4-1.1-1 .2-1.5L20.3 3c.9-.4 1.7-.3 1.5.5Z" />
        </svg>
        Open in Telegram
      </a>
      {browser && (
        <div className="mt-2 text-sm">
          <button type="button" onClick={copyLink} className="min-h-11 cursor-pointer px-4 font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-blue-700">
            Copy Telegram link
          </button>
          <div role="status">
            {copy === 'copied' && 'Link copied. Paste it into your browser.'}
            {copy === 'manual' && (
              <label className="block">
                Press and hold to copy the link.
                <input readOnly value={webFallback} onFocus={event => event.target.select()} className="mt-2 w-full rounded-lg border border-slate-300 p-2 text-base" />
              </label>
            )}
          </div>
        </div>
      )}
    </>
  );
}
