import {createElement,type ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach,expect,it,vi} from 'vitest';
import type {TelegramBrowserBotLogin,TelegramBrowserLoginConfiguration,TelegramEnvironment} from '../src/lib/telegram-browser-login-client';

const state=vi.hoisted(()=>({status:'guest',environment:'browser' as TelegramEnvironment,me:null,botUrl:'https://t.me/fixture_bot?start=lowin',browserBotLogin:null as TelegramBrowserBotLogin|null,params:new URLSearchParams(),registrationOpen:false,retry:vi.fn(),openRegistration:vi.fn(),closeRegistration:vi.fn()}));
vi.mock('next/navigation',()=>({useSearchParams:()=>state.params,usePathname:()=>'/',useRouter:()=>({replace:vi.fn()})}));
vi.mock('../src/components/telegram-provider',()=>({useTelegram:()=>state}));
vi.mock('../src/components/account-sheet',()=>({AccountSheet:({children}:{children:ReactNode})=>children}));
vi.mock('../src/components/telegram-bot-link',()=>({TelegramBotLink:({children,...props}:{children:ReactNode;href:string})=>createElement('a',props,children)}));

import BrowserTelegramLogin from '../src/components/browser-telegram-login';
import {MiniLocaleProvider} from '../src/components/mini-locale';
import {WebsiteLoginAction} from '../src/components/website-login-action';
import {RegistrationHost} from '../src/components/mini-identity-boundary';

const render=(configuration:TelegramBrowserLoginConfiguration)=>renderToStaticMarkup(createElement(MiniLocaleProvider,{initialLanguage:'en',children:createElement(BrowserTelegramLogin,{configuration})}));
const login=(disabled?:boolean)=>renderToStaticMarkup(createElement(WebsiteLoginAction,{className:'login',disabled}));
beforeEach(()=>{
 state.status='guest';state.environment='browser';state.browserBotLogin=null;state.params=new URLSearchParams();state.registrationOpen=false;
});

it.each([true,false])('offers an existing session retry independently of website sign-in availability (%s)',enabled=>{
 const configuration={enabled,configured:enabled};
 state.status='error';
 const unavailable=render(configuration);
 expect(unavailable).toContain('Retry connection');
 expect(unavailable).not.toContain('>Continue with Telegram<');
 state.status='loading';
 expect(render(configuration)).toContain('Restoring your account');
 state.status='guest';
 const guest=render(configuration);
 expect(guest).not.toContain('Retry connection');
 expect(guest).toContain(enabled?'>Continue with Telegram<':'Open LowWin in Telegram');
});

it('keeps the OAuth login button and Mini App controls on their original paths',()=>{
 expect(login()).toBe('<button class="login" type="button"><span lang="am">ይግቡ</span></button>');
 state.browserBotLogin={platform:'ios',referralCode:null};state.environment='mini';
 expect(login()).toBe('<button class="login" type="button"><span lang="am">ይግቡ</span></button>');
});

it('renders an Android intent link with the current referral and a matching HTTPS fallback',()=>{
 state.browserBotLogin={platform:'android',referralCode:'old_token123'};
 state.params=new URLSearchParams('ref=abcDEF12_-34');
 const web='https://t.me/fixture_bot?start=ref_abcDEF12_-34';
 expect(login()).toContain(`href="intent://resolve?domain=fixture_bot&amp;start=ref_abcDEF12_-34#Intent;scheme=tg;S.browser_fallback_url=${encodeURIComponent(web)};end"`);
});

it('renders a tap-ready iOS link and suppresses the registration sheet in bot-only mode',()=>{
 state.browserBotLogin={platform:'ios',referralCode:'abcDEF12_-34'};
 const href='href="tg://resolve?domain=fixture_bot&amp;start=ref_abcDEF12_-34"';
 expect(login()).toContain(href);
 state.registrationOpen=true;
 const sheet=renderToStaticMarkup(createElement(RegistrationHost,{browserLogin:{enabled:false,configured:true,botOnly:true}}));
 expect(sheet).toBe('');
});

it('uses the HTTPS bot link in ordinary browsers',()=>{
 state.browserBotLogin={platform:'desktop',referralCode:null};
 expect(login()).toBe('<a class="login" href="https://t.me/fixture_bot?start=lowin"><span lang="am">ይግቡ</span></a>');
 expect(login(true)).toBe('<button class="login" type="button" disabled=""><span lang="am">ይግቡ</span></button>');
});
