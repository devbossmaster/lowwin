import { timingSafeEqual } from 'node:crypto';
import {readRequestText,RequestBodyError} from '@/lib/request-body';
import { z } from 'zod';
import type { PrismaClient, Prisma } from '@prisma/client';
import {contactBotId,protectContactPayload} from '../auth/own-contact';
const privateStart = z.object({
  chat: z.object({type: z.literal('private'), id: z.number().int().positive().safe()}),
  from: z.object({id: z.number().int().positive().safe(), is_bot: z.literal(false)}),
  text: z.string().regex(/^\/start(?:@[a-zA-Z0-9_]+)?(?:\s|$)/),
  entities: z.array(z.object({type: z.string(), offset: z.number()})),
  forward_origin: z.undefined().optional(),
  forward_from: z.undefined().optional(),
  contact: z.undefined().optional(),
});
export function validWebhookSecret(received: string | null, expected: string) {
  if (!received) return false;
  const a = Buffer.from(received), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}
export async function receiveUpdate(request: Request, client: PrismaClient, secret: string, onStartQueued?: (updateId: bigint) => void) {
  if (!validWebhookSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), secret)) return new Response(null, { status: 403 });
  let text:string;
  try{text=await readRequestText(request,262144)}catch(error){return new Response(null,{status:error instanceof RequestBodyError?error.status:400})}
  let payload;
  try { payload = z.object({ update_id: z.number().int().nonnegative().safe() }).passthrough().parse(JSON.parse(text)); }
  catch { return new Response(null, { status: 400 }); }
  const botId=contactBotId();
  const protectedPayload=protectContactPayload(payload,botId);
  const updateId = BigInt(payload.update_id);
  const inserted = await client.botUpdate.createMany({ data: [{updateId, botId, payload: protectedPayload as Prisma.InputJsonValue}], skipDuplicates: true });
  if (inserted.count && onStartQueued) {
    const start = privateStart.safeParse(payload.message);
    if (start.success && start.data.chat.id === start.data.from.id &&
        start.data.entities.some(entity => entity.type === 'bot_command' && entity.offset === 0)) onStartQueued(updateId);
  }
  return Response.json({ ok: true });
}
