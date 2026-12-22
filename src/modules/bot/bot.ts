import { Bot, type Api } from 'grammy';
import {botHelp} from '@/content/bot-help';
import { getEnv } from '@/lib/env';
import {db} from '@/lib/db';
import {recordBotReferralStart} from '../referrals/service';
import {chapaReturnStartPath} from '@/lib/chapa-return-link';
import {sendWelcomeBanner} from './welcome-banner';
import {installTelegramRateLimit} from '../notifications/telegram-rate';
import {withTelegramChannelButton} from '@/lib/telegram-community';
export async function sendPrivateWelcome(api:Api,chatId:number,match:string,savedPhoto?:string|null) {
  const env=getEnv();
  const botId=env.TELEGRAM_BOT_TOKEN.split(':')[0];
  const paymentReturn=chapaReturnStartPath(match);
  if(match&&!paymentReturn)await recordBotReferralStart(db,String(chatId),botId,match);
  // Only an opaque attempt id enters the link. The owned APIs verify payment.
  const destination=paymentReturn?new URL(paymentReturn,env.MINI_APP_URL).href:env.MINI_APP_URL;
  const caption='እንኳን ወደ LowWin በደህና መጡ!\n\nሚኒ አፑን ይክፈቱ። አዲስ ከሆኑ ጨረታዎችን ከመመልከትዎ በፊት በTelegram የራስዎን ስልክ ቁጥር በማጋራት ምዝገባዎን ያጠናቅቁ።';
  const keyboard=withTelegramChannelButton([[{text:'LowWinን ይክፈቱ',web_app:{url:destination}}]]);
  return sendWelcomeBanner(api,chatId,caption,keyboard,'am',savedPhoto);
}

export function createBot(_options:{contactVerified?:(telegramId:string)=>Promise<boolean>}={}) {
  const env = getEnv();
  const bot = new Bot(env.TELEGRAM_BOT_TOKEN, { client: { timeoutSeconds: 20 } });
  installTelegramRateLimit(bot.api,db,env.TELEGRAM_BOT_TOKEN);
  bot.command('start', async ctx => {
    if (ctx.chat.type !== 'private') { await ctx.reply('Open a private chat with Lowwin to launch the app.'); return; }
    if(!ctx.from||ctx.from.is_bot||ctx.from.id!==ctx.chat.id||ctx.message?.forward_origin||(ctx.message&&'forward_from' in ctx.message))return;
    await sendPrivateWelcome(bot.api,ctx.chat.id,ctx.match);
  });
  bot.command('help', async ctx => { await ctx.reply(botHelp.am); });
  return bot;
}
