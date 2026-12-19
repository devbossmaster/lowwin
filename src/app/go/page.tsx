import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { userAgent } from 'next/server';
import { MiniPhrase } from '@/components/mini-locale';

const botUsername = 'LowWinBot';
const botAddress = `t.me/${botUsername}`;
const botUrl = `https://${botAddress}`;
const appDestination = `resolve?domain=${botUsername}`;
const browserDestination = 'lowwin.shop/go?open=web';
const androidFallback = `S.browser_fallback_url=${encodeURIComponent(botUrl)}`;
const telegramLink = { href: botUrl, en: 'Open in Telegram', am: 'በቴሌግራም ይክፈቱ' };

const mobileLinks = {
  Android: {
    app: { ...telegramLink, href: `intent://${appDestination}#Intent;scheme=tg;${androidFallback};end` },
    browser: {
      href: `intent://${browserDestination}#Intent;scheme=https;action=android.intent.action.VIEW;${androidFallback};end`,
      en: 'Open in browser',
      am: 'በአሳሽ ይክፈቱ',
    },
  },
  iOS: {
    app: { ...telegramLink, href: `tg://${appDestination}` },
    browser: { href: `googlechromes://${botAddress}`, en: 'Open in Chrome', am: 'በChrome ይክፈቱ' },
  },
};

export const metadata: Metadata = {
  title: 'Open in Telegram',
  robots: { index: false },
};

async function goLink(mode: string | string[] | undefined) {
  if (mode !== 'app' && mode !== 'browser') return telegramLink;

  const { os } = userAgent({ headers: await headers() });
  return os.name === 'Android' || os.name === 'iOS' ? mobileLinks[os.name][mode] : telegramLink;
}

export default async function GoPage({ searchParams }: {
  searchParams: Promise<{ open?: string | string[] }>;
}) {
  const { open } = await searchParams;
  if (open === 'web') redirect(botUrl);
  const { href, en, am } = await goLink(open);

  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-10">
      <a
        href={href}
        className="inline-flex min-h-12 w-full max-w-xs items-center justify-center rounded-xl bg-blue-700 px-4 py-3 text-center font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        <MiniPhrase en={en} am={am} />
      </a>
    </main>
  );
}
