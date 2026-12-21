'use client';

import type { ComponentProps } from 'react';
import { useSearchParams } from 'next/navigation';
import { botRegistrationReferralUrl, referralCodeFromParams, REFERRAL_BOT_RECOVERY_PARAMETER } from '@/lib/referral-invite';
import { telegramLaunchLinks } from '@/lib/telegram-launch-links';
import { useTelegram } from './telegram-provider';
import { Button } from './ui/button';

export function WebsiteBotLoginLink(props: Omit<ComponentProps<'a'>, 'href'>) {
  const { botUrl, browserBotLogin } = useTelegram();
  const params = useSearchParams();
  const recovery = params.get('telegramLoginError') === 'contact_required'
    ? referralCodeFromParams(params, REFERRAL_BOT_RECOVERY_PARAMETER) : null;
  const referral = recovery ?? referralCodeFromParams(params) ?? browserBotLogin?.referralCode ?? null;
  const webHref = botRegistrationReferralUrl(botUrl, referral);
  if (!webHref) return null;

  let href = webHref;
  if (browserBotLogin?.platform === 'android' || browserBotLogin?.platform === 'ios') {
    const url = new URL(webHref);
    const links = telegramLaunchLinks(url.pathname.slice(1), url.searchParams.get('start') ?? '');
    href = browserBotLogin.platform === 'android' ? links.androidIntent : links.iosScheme;
  }
  return <a {...props} href={href} />;
}

export function WebsiteLoginAction({ className, children }: Pick<ComponentProps<'button'>, 'className' | 'children'>) {
  const { environment, browserBotLogin, botUrl, openRegistration } = useTelegram();
  if (environment === 'browser' && browserBotLogin && botUrl) {
    const link = <WebsiteBotLoginLink className={className}>{children}</WebsiteBotLoginLink>;
    return className ? link : <Button asChild>{link}</Button>;
  }

  const Control = className ? 'button' : Button;
  return <Control className={className} type="button" onClick={openRegistration}>{children}</Control>;
}
