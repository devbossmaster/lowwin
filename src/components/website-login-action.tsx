'use client';

import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { botRegistrationReferralUrl, referralCodeFromParams, REFERRAL_BOT_RECOVERY_PARAMETER } from '@/lib/referral-invite';
import { telegramLaunchLinks } from '@/lib/telegram-launch-links';
import { useTelegram } from './telegram-provider';
import { Button } from './ui/button';

export function useWebsiteLogin() {
  const { environment, status, botUrl, browserBotLogin, openRegistration } = useTelegram();
  const params = useSearchParams();
  const recovery = params.get('telegramLoginError') === 'contact_required'
    ? referralCodeFromParams(params, REFERRAL_BOT_RECOVERY_PARAMETER) : null;
  const referral = recovery ?? referralCodeFromParams(params) ?? browserBotLogin?.referralCode ?? null;
  const webHref = environment === 'browser' && browserBotLogin ? botRegistrationReferralUrl(botUrl, referral) : null;

  let href = webHref;
  if (webHref && (browserBotLogin?.platform === 'android' || browserBotLogin?.platform === 'ios')) {
    const url = new URL(webHref);
    const links = telegramLaunchLinks(url.pathname.slice(1), url.searchParams.get('start') ?? '');
    href = browserBotLogin.platform === 'android' ? links.androidIntent : links.iosScheme;
  }

  function signIn() {
    if (href) window.location.assign(href);
    else openRegistration();
  }

  return { href, webHref, guestHref: status === 'guest' ? href : null, signIn };
}

export function WebsiteLoginAction({ className, icon, disabled }: {
  className?: string;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  const { href, signIn } = useWebsiteLogin();
  const label = <>{icon}<span lang="am">ይግቡ</span></>;
  if (href && !disabled) {
    const link = <a className={className} href={href}>{label}</a>;
    return className ? link : <Button asChild>{link}</Button>;
  }

  const Control = className ? 'button' : Button;
  return <Control className={className} type="button" onClick={signIn} disabled={disabled}>{label}</Control>;
}
