import { timingSafeEqual } from 'node:crypto';
import {readRequestText,RequestBodyError} from '@/lib/request-body';
import { z } from 'zod';
import type { PrismaClient, Prisma } from '@prisma/client';
import {contactBotId,protectContactPayload} from '../auth/own-contact';
import {welcomePhotoKey} from './welcome-banner';
const privateStart = z.object({
  chat: z.object({type: z.literal('private'), id: z.number().int().positive().safe()}),
  from: z.object({id: z.number().int().positive().safe(), is_bot: z.literal(false)}),
  text: z.string(),
  entities: z.array(z.object({type: z.string(), offset: z.number(), length: z.number().int()})),
  forward_origin: z.undefined().optional(),
  forward_from: z.undefined().optional(),
  contact: z.undefined().optional(),
  write_access_allowed: z.undefined().optional(),
});
export type StartClaim = {
  row: {updateId:bigint;payload:unknown;attempts:number};
  botId: string;
  lease: Date;
  chatId: number;
  match: string;
  fileId: string|null;
};

function privateStartCommand(message:unknown) {
  const parsed=privateStart.safeParse(message);
  if(!parsed.success)return;
  const {chat,from,text,entities}=parsed.data;
  const command=/^\/start(?:@([a-zA-Z0-9_]+))?(?=\s|$)/.exec(text);
  if(!command||chat.id!==from.id)return;
  if(command[1]&&command[1].toLowerCase()!==process.env.TELEGRAM_BOT_USERNAME?.toLowerCase())return;
  if(!entities.some(e=>e.type==='bot_command'&&e.offset===0&&e.length===command[0].length))return;
  return {chatId:chat.id,match:text.slice(command[0].length).trimStart()};
}

export function validWebhookSecret(received: string | null, expected: string) {
  if (!received) return false;
  const a = Buffer.from(received), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}
export async function receiveUpdate(
  request: Request, client: PrismaClient, secret: string,
  onStartClaimed?: (claim: StartClaim) => void,
  onContactSaved?: (updateId: bigint) => void,
) {
  if (!validWebhookSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), secret)) return new Response(null, { status: 403 });
  let text:string;
  try{text=await readRequestText(request,262144)}catch(error){return new Response(null,{status:error instanceof RequestBodyError?error.status:400})}
  let payload;
  try { payload = z.object({ update_id: z.number().int().nonnegative().safe() }).passthrough().parse(JSON.parse(text)); }
  catch { return new Response(null, { status: 400 }); }
  const botId=contactBotId();
  const protectedPayload=protectContactPayload(payload,botId);
  const updateId = BigInt(payload.update_id);
  const start=onStartClaimed&&privateStartCommand(payload.message);
  if(start&&onStartClaimed){
    const chatId=String(start.chatId);
    // Only a new update registers the chat and owns the first attempt. The
    // worker can recover it after the same two-minute lease as other commands.
    const claims=await client.$queryRaw<{lease:Date;fileId:string|null}[]>`
      WITH accepted AS (
        INSERT INTO "BotUpdate" ("updateId","botId",payload,attempts,"receivedAt","nextAttemptAt")
        VALUES (${updateId},${botId},${JSON.stringify(protectedPayload)}::jsonb,1,
          clock_timestamp() AT TIME ZONE 'UTC',(clock_timestamp() AT TIME ZONE 'UTC')+interval '2 minutes')
        ON CONFLICT ("updateId") DO NOTHING RETURNING "nextAttemptAt" AS lease
      ), registered AS (
        INSERT INTO "BotChat" ("telegramId","chatId","startedAt")
        SELECT ${chatId},${chatId},clock_timestamp() AT TIME ZONE 'UTC' FROM accepted
        ON CONFLICT ("telegramId") DO UPDATE SET blocked=false WHERE "BotChat".blocked
      )
      SELECT accepted.lease,media."fileId" FROM accepted
      LEFT JOIN "TelegramMediaCache" media ON media."botId"=${botId} AND media."contentKey"=${welcomePhotoKey}
    `.catch(()=>{
      // Keep the regular inbox available if the fast query is unavailable.
      console.warn('bot_start_worker_fallback');
      return null;
    });
    if(claims){
      if(claims[0])onStartClaimed({...start,...claims[0],botId,row:{updateId,payload:protectedPayload,attempts:0}});
      return Response.json({ ok: true });
    }
  }
  const saved=await client.botUpdate.createMany({ data: [{updateId, botId, payload: protectedPayload as Prisma.InputJsonValue}], skipDuplicates: true });
  const message=payload.message as {contact?:unknown}|undefined;
  if(message?.contact&&saved.count===1)onContactSaved?.(updateId);
  return Response.json({ ok: true });
}
