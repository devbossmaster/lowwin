'use client';

import { useEffect, useRef, useState } from 'react';
import { useMiniLocale } from '@/components/mini-locale';

export function GoToTelegram({ bot, autoOpen }: {
  bot: { username: string; href: string } | null;
  autoOpen: boolean;
}) {
  const { language } = useMiniLocale();
  const text = (en: string, am: string) => language === 'am' ? am : en;
  const attempted = useRef(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const href = bot?.href;

  useEffect(() => {
    if (!autoOpen || !href || attempted.current) return;
    attempted.current = true;
    try {
      window.location.assign(href);
    } catch {
      // The manual link and username remain available if navigation is denied.
    }
  }, [autoOpen, href]);

  if (!bot) return <p>{text('The Telegram bot link is unavailable right now.', 'የቴሌግራም ቦት ማስፈንጠሪያው ለጊዜው አይገኝም።')}</p>;

  const handle = `@${bot.username}`;
  async function copyUsername() {
    try {
      await navigator.clipboard.writeText(handle);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
  }

  return (
    <>
      <a href={bot.href} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
        {text('Open in Telegram', 'በቴሌግራም ይክፈቱ')}
      </a>
      <p className="text-sm leading-relaxed text-slate-600">
        {text('If the link stays in TikTok, use ⋯ → Open in browser, or search for this username in Telegram.', 'ማስፈንጠሪያው በቲክቶክ ውስጥ ከቀረ፣ ⋯ → Open in browser ይምረጡ ወይም ይህን መጠቀሚያ ስም በቴሌግራም ውስጥ ይፈልጉ።')}
      </p>
      <div className="grid justify-items-center gap-1">
        <p className="break-all font-semibold select-all" dir="ltr">{handle}</p>
        <button type="button" onClick={copyUsername} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700">
          {text('Copy username', 'መጠቀሚያ ስሙን ቅዳ')}
        </button>
        <p role="status" className="text-sm text-slate-600">
          {copyStatus === 'copied' && text('Username copied.', 'መጠቀሚያ ስሙ ተቀድቷል።')}
          {copyStatus === 'failed' && text('Press and hold the username to copy it.', 'ለመቅዳት መጠቀሚያ ስሙን ተጭነው ይያዙ።')}
        </p>
      </div>
    </>
  );
}
