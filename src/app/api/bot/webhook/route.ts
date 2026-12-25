import { db } from '@/lib/db';
import { databaseErrorSummary } from '@/lib/database-error';
import { getEnv } from '@/lib/env';
import { receiveUpdate, type StartClaim } from '@/modules/bot/webhook';
import { createBot, sendPrivateWelcome } from '@/modules/bot/bot';
import { deliverClaimedCommand, processOneUpdate } from '@/modules/bot/worker';
import { welcomePhotoKey } from '@/modules/bot/welcome-banner';
import { withTelegramSendPolicy } from '@/modules/notifications/telegram-rate';
import { after } from 'next/server';
export const runtime = 'nodejs';

let bot: ReturnType<typeof createBot> | undefined;
function webhookBot() { return bot ??= createBot(); }

async function confirmContact(updateId: bigint) {
  try {
    // Use the same locked inbox row and identity checks as the worker. A
    // rollback leaves the encrypted update available for worker recovery.
    await processOneUpdate(db, webhookBot(), updateId);
  } catch (error) {
    console.warn('bot_contact_worker_fallback', databaseErrorSummary(error));
  }
}

async function welcome(claim: StartClaim, started: number) {
  const claimed = performance.now();
  let uploaded: string | undefined;
  await deliverClaimedCommand(db, claim.row, claim.lease, async () => {
    // The authenticated webhook already validated the command and sender.
    // Using the metered API directly avoids a getMe call on cold starts.
    const sender = webhookBot().api;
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
    }, updateId => {
      const confirmation = confirmContact(updateId);
      after(() => confirmation);
    });
  }
  catch { return new Response(null, { status: 503 }); }
}
