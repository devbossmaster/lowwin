import type { Metadata } from 'next';
import Image from 'next/image';
import { LOWWIN_BRAND_NAME, LOWWIN_ICON_SRC } from '@/lib/brand';
import { GoToTelegram } from './go-to-telegram';

const botUsername = 'LowWinBot';
const botUrl = `https://t.me/${botUsername}`;

export const metadata: Metadata = {
  title: 'Open in Telegram',
  robots: { index: false },
};

export default async function GoPage({ searchParams }: {
  searchParams: Promise<{ manual?: string | string[] }>;
}) {
  const { manual } = await searchParams;

  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-10 text-slate-900">
      <section className="grid w-full max-w-sm gap-5 rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <Image src={LOWWIN_ICON_SRC} alt="" width={64} height={64} unoptimized className="mx-auto rounded-2xl" />
        <h1 className="text-3xl font-semibold tracking-tight">{LOWWIN_BRAND_NAME}</h1>
        <GoToTelegram username={botUsername} href={botUrl} autoOpen={manual !== '1'} />
      </section>
    </main>
  );
}
