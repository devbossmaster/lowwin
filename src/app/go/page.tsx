import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { TelegramLauncher } from './telegram-launcher';

export const metadata: Metadata = {
  title: 'Open in Telegram',
  robots: { index: false },
};

function sanitizeStart(value: unknown) {
  return typeof value === 'string' ? value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) : '';
}

export default async function GoPage({ searchParams }: {
  searchParams: Promise<{ start?: string | string[] }>;
}) {
  const [{ start }, requestHeaders] = await Promise.all([searchParams, headers()]);
  const username = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim() ?? '';
  const payload = sanitizeStart(start) || sanitizeStart(process.env.NEXT_PUBLIC_DEFAULT_START_PARAM);

  return (
    <main id="main" lang="en" className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-10 font-[system-ui] text-slate-900">
      {/^[A-Za-z0-9_]{5,32}$/.test(username) ? (
        <TelegramLauncher username={username} payload={payload} initialUserAgent={requestHeaders.get('user-agent') ?? ''} />
      ) : (
        <p className="text-center">The Telegram link is unavailable right now.</p>
      )}
    </main>
  );
}
