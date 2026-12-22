'use client';

import { useEffect, useRef, useState } from 'react';
import { detectTelegramLaunchVisitor, type telegramLaunchLinks } from '@/lib/telegram-launch-links';

type LaunchLinks = ReturnType<typeof telegramLaunchLinks>;

export function TelegramLauncher({ links, initialInTikTok }: {
  links: LaunchLinks;
  initialInTikTok: boolean;
}) {
  const [showHint, setShowHint] = useState(initialInTikTok);
  const attempted = useRef<string | null>(null);
  const { androidIntent, iosScheme, webFallback } = links;

  useEffect(() => {
    const { platform, inTikTok } = detectTelegramLaunchVisitor(navigator.userAgent);
    setShowHint(inTikTok);

    const target = platform === 'android' ? androidIntent
      : platform === 'ios' && inTikTok ? iosScheme
      : webFallback;

    // Avoid a second prompt when React replays the effect.
    if (attempted.current === target) return;
    attempted.current = target;
    try {
      if (target === iosScheme) window.location.href = iosScheme;
      else window.location.replace(target);
    } catch {
      // A WebView can reject the navigation. Leave both server-rendered links available.
    }
  }, [androidIntent, iosScheme, webFallback]);

  if (!showHint) return null;
  return (
    <p className="mt-3! border-t border-[#e4e7ec] pt-4 text-pretty text-sm leading-6 text-[#5f6b7a]">
      If nothing happens, tap the{' '}
      <strong className="rounded-md bg-[#f2f2f7] px-1.5 py-0.5 tracking-wider text-[#16202c]">•••</strong>{' '}
      menu at the top right and select <strong className="font-semibold text-[#16202c]">Open in Browser</strong>.
    </p>
  );
}
