import type { Metadata } from 'next';
import { MiniPhrase } from '@/components/mini-locale';

export const metadata: Metadata = {
  title: 'Open in Telegram',
  robots: { index: false },
};

export default function GoPage() {
  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-slate-50 px-5 py-10">
      <a
        href="https://t.me/LowWinBot"
        className="inline-flex min-h-12 w-full max-w-xs items-center justify-center rounded-xl bg-blue-700 px-4 py-3 text-center font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        <MiniPhrase en="Open in Telegram" am="በቴሌግራም ይክፈቱ" />
      </a>
    </main>
  );
}
