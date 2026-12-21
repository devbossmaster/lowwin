import {describe,expect,it} from 'vitest';
import {browserLoginConfig,telegramLoginSettings,telegramLoginRequestOrigin,telegramLoginDestination,telegramLoginFailure} from '../src/modules/auth/telegram-login';
const raw={TELEGRAM_LOGIN_ENABLED:'true',TELEGRAM_LOGIN_CLIENT_ID:'123456789',TELEGRAM_LOGIN_CLIENT_SECRET:'synthetic-client-secret-not-live',TELEGRAM_BOT_TOKEN:'123456789:fixture',BETTER_AUTH_URL:'https://lowwin.test'};
describe('Telegram plugin configuration and HTTP boundary',()=>{
 it('uses the standard Better Auth callback and same bot ID',()=>{expect(telegramLoginSettings(raw)?.callback).toBe('https://lowwin.test/api/auth/callback/telegram-oidc');expect(browserLoginConfig(raw)).toEqual({enabled:true,configured:true});expect(telegramLoginSettings({...raw,TELEGRAM_LOGIN_CLIENT_ID:'999'})).toBeNull()});
 it.each(['',' secret-with-spaces ','"quoted-fixture-secret"','line\nbreak-secret-long'])('fails closed for malformed secret %j',secret=>{expect(telegramLoginSettings({...raw,TELEGRAM_LOGIN_CLIENT_SECRET:secret})).toBeNull()});
 it('does not enable unconfigured or disabled login',()=>{expect(browserLoginConfig({...raw,TELEGRAM_LOGIN_ENABLED:'false'})).toEqual({enabled:false,configured:true});expect(browserLoginConfig({...raw,TELEGRAM_LOGIN_CLIENT_SECRET:''})).toEqual({enabled:false,configured:false})});
 it('supports an explicit yes for OAuth and no for direct bot sign-in',()=>{
  const enabled={...raw,TELEGRAM_LOGIN_ENABLED:'yes'},botOnly={...raw,TELEGRAM_LOGIN_ENABLED:'no'};
  expect(telegramLoginSettings(enabled)).toEqual(telegramLoginSettings(raw));
  expect(browserLoginConfig(enabled)).toEqual({enabled:true,configured:true});
  expect(telegramLoginSettings({...enabled,TELEGRAM_LOGIN_CLIENT_SECRET:''})).toBeNull();
  expect(telegramLoginSettings(botOnly)).toBeNull();
  expect(browserLoginConfig(botOnly)).toEqual({enabled:false,configured:true,botOnly:true});
 });
 it.each(['https://evil.invalid/x','//evil.invalid','/admin','/api/auth/sign-out','/\\evil.invalid'])('rejects unsafe return %s',value=>expect(telegramLoginDestination(value,'https://lowwin.test')).toBeNull());
 it('retains safe local destinations and only canonical proxy routing',()=>{expect(telegramLoginDestination('/auctions/power-bank#bid-review','https://lowwin.test')).toBe('/auctions/power-bank#bid-review');expect(telegramLoginRequestOrigin(new Request('http://internal:3000/api/auth/sign-in/social',{headers:{host:'lowwin.test','x-forwarded-proto':'https'}}),'https://lowwin.test')).toBe(true);expect(telegramLoginRequestOrigin(new Request('http://internal:3000/api/auth/sign-in/social',{headers:{host:'evil.invalid','x-forwarded-host':'lowwin.test'}}),'https://lowwin.test')).toBe(false)});
 it('maps only safe feedback and never reflects provider text',()=>{expect(telegramLoginFailure('access_denied')).toBe('cancelled');expect(telegramLoginFailure('state_expired')).toBe('expired');expect(telegramLoginFailure('secret-provider-message')).toBe('unavailable')});
});
