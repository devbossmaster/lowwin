import {Prisma,type PrismaClient} from '@prisma/client';
/** Public auction notices contain no private result/identity evidence. Reach
 * registered users with a reachable private chat who have not opted out.
 * Missing preferences are not created or silently changed by fan-out. */
const audienceJoins=Prisma.sql`
 FROM "user" u
 LEFT JOIN "NotificationPreference" n ON n."userId"=u.id
 LEFT JOIN "BotChat" c ON c."telegramId"=u."telegramId" AND c."chatId"=u."telegramId"
 LEFT JOIN "StaffMember" s ON s."userId"=u.id`;
const player=Prisma.sql`s."userId" IS NULL AND u.role<>'admin'`;
const subscribed=Prisma.sql`COALESCE(n.telegram,true)`;
const availableChat=Prisma.sql`c.blocked=false`;
const eligible=Prisma.sql`${player} AND ${subscribed} AND ${availableChat}`;
const utcTimestamp=(date:Date)=>Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;

export function resultRecipientIds(tx:Prisma.TransactionClient,before:Date,cursor?:string){
 const cutoff=utcTimestamp(before);
 return tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT u.id ${audienceJoins} WHERE ${eligible} AND u."createdAt"<=${cutoff} AND c."startedAt"<=${cutoff} ${cursor?Prisma.sql`AND u.id>${cursor}`:Prisma.empty} ORDER BY u.id ASC LIMIT 250`);
}

/** Recheck after fan-out: opting out, blocking or staff reassignment must stop
 * an unsent message without changing publication or settlement. */
export async function hasResultSubscription(tx:Prisma.TransactionClient,userId:string){
 const rows=await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT u.id ${audienceJoins} WHERE u.id=${userId} AND ${eligible} AND c."startedAt"<=(clock_timestamp() AT TIME ZONE 'UTC') LIMIT 1`);
 return rows.length===1;
}

export type BroadcastAudience={registered:number;eligible:number;noChat:number;noChatWithWebLogin:number;blocked:number;optedOut:number;staff:number};

export async function broadcastAudience(client:PrismaClient,before:Date):Promise<BroadcastAudience>{
 const cutoff=utcTimestamp(before);
 const [counts]=await client.$queryRaw<BroadcastAudience[]>(Prisma.sql`
  SELECT COUNT(*)::int AS registered,
   COUNT(*) FILTER (WHERE reason='eligible')::int AS eligible,
   COUNT(*) FILTER (WHERE reason='no-chat')::int AS "noChat",
   COUNT(*) FILTER (WHERE reason='no-chat' AND EXISTS (
    SELECT 1 FROM "account" a WHERE a."userId"=classified.id AND a."providerId"='telegram-oidc'
   ))::int AS "noChatWithWebLogin",
   COUNT(*) FILTER (WHERE reason='blocked')::int AS blocked,
   COUNT(*) FILTER (WHERE reason='opted-out')::int AS "optedOut",
   COUNT(*) FILTER (WHERE reason='staff')::int AS staff
  FROM (
   SELECT u.id,CASE
    WHEN NOT (${player}) THEN 'staff'
    WHEN NOT ${subscribed} THEN 'opted-out'
    WHEN c."startedAt" IS NULL OR c."startedAt">${cutoff} THEN 'no-chat'
    WHEN NOT ${availableChat} THEN 'blocked'
    ELSE 'eligible'
   END AS reason
   ${audienceJoins} WHERE u."telegramId" IS NOT NULL AND u."createdAt"<=${cutoff}
  ) classified`);
 return counts;
}
