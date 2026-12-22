import { db } from '@/lib/db';
import { getEnv } from '@/lib/env';
import { receiveUpdate, type StartClaim } from '@/modules/bot/webhook';
import { createBot, sendPrivateWelcome } from '@/modules/bot/bot';
import { deliverClaimedCommand } from '@/modules/bot/worker';
import { welcomePhotoKey } from '@/modules/bot/welcome-banner';
import { withTelegramSendPolicy } from '@/modules/notifications/telegram-rate';
import { after } from 'next/server';
export const runtime = 'nodejs';

let api: ReturnType<typeof createBot>['api'] | undefined;

async function welcome(claim: StartClaim, started: number) {
  const claimed = performance.now();
  let uploaded: string | undefined;
  await deliverClaimedCommand(db, claim.row, claim.lease, async () => {
    // The authenticated webhook already validated the command and sender.
    // Using the metered API directly avoids a getMe call on cold starts.
    api ??= createBot().api;
    const sender = api;
    let sending: number | undefined;
    try {
      uploaded = await withTelegramSendPolicy({
        priority: 'high',
        beforeSend: () => { sending = performance.now(); },
      }, () => sendPrivateWelcome(sender, claim.chatId, claim.match, claim.fileId));
    } finally {
      const finished = performance.now();
      if (finished - started >= 1000) console.info('bot_start_slow', {
        claimMs: Math.round(claimed - started),
        preparationAndRateMs: Math.round((sending ?? finished) - claimed),
        telegramMs: sending === undefined ? null : Math.round(finished - sending),
        uploaded: !!uploaded,
      });
    }
  });
  if (uploaded) {
    // Persist only the public photo ID, after the delivery is acknowledged.
    const key = {botId: claim.botId, contentKey: welcomePhotoKey};
    await db.telegramMediaCache.upsert({
      where: {botId_contentKey: key}, create: {...key, fileId: uploaded}, update: {fileId: uploaded},
    }).catch(() => console.warn('bot_start_cache_write_failed'));
  }
}

export async function POST(request: Request) {
  const started = performance.now();
  try {
    return await receiveUpdate(request, db, getEnv().TELEGRAM_WEBHOOK_SECRET, claim => {
      // Start immediately and keep the promise alive after the HTTP response.
      const delivery = welcome(claim, started).catch(() => console.warn('bot_start_delivery_unconfirmed'));
      after(() => delivery);
    });
  }
  catch { return new Response(null, { status: 503 }); }
}
