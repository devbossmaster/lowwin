import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { LOWWIN_ICON_SRC } from '@/lib/brand';
import { detectTelegramLaunchVisitor, telegramLaunchLinks } from '@/lib/telegram-launch-links';
import { TelegramLauncher } from './telegram-launcher';

const BOT_USERNAME = 'LowWinBot';

export const metadata: Metadata = {
  title: 'Open in Telegram',
  robots: { index: false, follow: false },
};

type QueryValue = string | string[] | undefined;

function sanitizeStart(value: QueryValue) {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) ?? '';
}

export default async function GoPage({ searchParams }: {
  searchParams: Promise<{ start?: QueryValue; src?: QueryValue; browser?: QueryValue }>;
}) {
  const [{ start, src, browser }, requestHeaders] = await Promise.all([searchParams, headers()]);
  const configured = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim() ?? '';
  const username = /^[A-Za-z0-9_]{5,32}$/.test(configured) ? configured : BOT_USERNAME;
  const payload = sanitizeStart(start) || sanitizeStart(src) || sanitizeStart(process.env.NEXT_PUBLIC_DEFAULT_START_PARAM);
  const links = telegramLaunchLinks(username, payload, 'official');
  const visitor = detectTelegramLaunchVisitor(requestHeaders.get('user-agent') ?? '');

  return (
    <main id="main" lang="en" className="grid min-h-dvh place-items-center bg-[#f2f2f7] px-4 py-8 text-center text-[#16202c]">
      <section aria-labelledby="bot-name" className="w-full max-w-sm rounded-3xl bg-white px-5 py-7 shadow-sm sm:px-7">
        <img src={LOWWIN_ICON_SRC} alt="" width={72} height={72} className="mx-auto rounded-2xl" />
        <h1 id="bot-name" className="pt-3 pb-6 text-xl! [font-family:inherit]! [overflow-wrap:anywhere]">
          @{username}
        </h1>
        <TelegramLauncher links={links} initialVisitor={visitor} preferBrowser={browser === '1'} />
        <a href={links.webFallback} className="mt-3 block rounded-lg py-2 text-sm leading-5 text-[#5f6b7a] focus-visible:outline-2 focus-visible:outline-blue-700">
          Don&apos;t have Telegram?{' '}
          <span className="block font-medium text-[#16202c] underline underline-offset-4">Open on Web / Download</span>
        </a>
      </section>
    </main>
  );
}
