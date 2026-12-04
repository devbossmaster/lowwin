import { db } from '@/lib/db';
import { getEnv } from '@/lib/env';
import { receiveUpdate } from '@/modules/bot/webhook';
import { after } from 'next/server';
export const runtime = 'nodejs';

let commandHandler: Promise<(updateId: bigint) => Promise<boolean>> | undefined;

function initializeCommandHandler() {
  commandHandler ??= Promise.all([import('@/modules/bot/bot'), import('@/modules/bot/worker')])
    .then(async ([{createBot}, {processOneUpdate}]) => {
      const bot = createBot();
      await bot.init();
      return (updateId: bigint) => processOneUpdate(db, bot, updateId);
    })
    .catch(error => {
      commandHandler = undefined;
      throw error;
    });
  return commandHandler;
}

export async function POST(request: Request) {
  try {
    return await receiveUpdate(request, db, getEnv().TELEGRAM_WEBHOOK_SECRET, updateId => {
      after(async () => {
        // The durable worker can still claim this update if the web process stops.
        const handle = await initializeCommandHandler().catch(() => null);
        if (handle) await handle(updateId).catch(() => false);
      });
    });
  }
  catch { return new Response(null, { status: 503 }); }
}
