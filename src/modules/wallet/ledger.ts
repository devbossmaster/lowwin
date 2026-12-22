import '@/lib/decimal-config';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { assertLocalDevelopment } from '@/lib/env';
import {stagingDemoUser} from '../auctions/staging-demo';

export const pointsSchema = z.string().regex(/^(0|[1-9]\d{0,15})(?:\.\d{1,2})?$/).transform(value=>new Prisma.Decimal(value));
export async function ensureWallet(tx: Prisma.TransactionClient, userId: string) {
  const wallet = await tx.wallet.upsert({ where: { userId }, create: { userId }, update: {} });
  await tx.$executeRaw`SELECT lock_wallet_hold_state(${wallet.id})`;
  for (const kind of ['AVAILABLE','HELD']) await tx.ledgerAccount.upsert({ where: { name: `user:${userId}:${kind.toLowerCase()}` }, create: { name: `user:${userId}:${kind.toLowerCase()}`, kind, walletId: wallet.id }, update: {} });
  return wallet;
}
export async function seedPlatformAccounts(tx: Prisma.TransactionClient) {
  await tx.ledgerAccount.createMany({ data: ['ISSUANCE','FEES','SETTLEMENT'].map(kind => ({ name: `platform:${kind.toLowerCase()}`, kind })), skipDuplicates: true });
}

/** Insert an operation and its balanced journal in one database round trip.
 * The caller owns the required locks and the ledger triggers still validate and project both postings. */
export async function postPaymentJournal(tx:Prisma.TransactionClient,input:{
  operationId:string;userId:string;key:string;requestHash:string;result:Prisma.InputJsonValue;
  kind:'CHAPA_RECEIPT'|'BID_FEE'|'DEPOSIT_BONUS'|'WALLET_CREDIT'|'WALLET_DEBIT'|'ADMIN_WALLET_DEPOSIT'|'ADMIN_WALLET_TRANSFER';reference:string;amount:Prisma.Decimal;debitAccountId:string;creditAccountId:string;
}){
  const journalId=randomUUID(),scope=input.kind==='BID_FEE'?'BID':input.kind;
  const postings=await tx.$executeRaw`
    WITH new_operation AS (
      INSERT INTO "Operation" (id,"userId",scope,key,"requestHash",result,"createdAt")
      VALUES (${input.operationId},${input.userId},${scope},${input.key},${input.requestHash},${JSON.stringify(input.result)}::jsonb,CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      RETURNING id
    ), new_journal AS (
      INSERT INTO "Journal" (id,"operationId",kind,reference,"createdAt")
      SELECT ${journalId},id,${input.kind},${input.reference},CURRENT_TIMESTAMP AT TIME ZONE 'UTC' FROM new_operation RETURNING id
    ) INSERT INTO "Posting" (id,"journalId","accountId",delta)
    SELECT leg.id,j.id,leg.account,leg.delta FROM new_journal j
    CROSS JOIN (VALUES (${randomUUID()},${input.debitAccountId},${input.amount.negated()}::numeric),
      (${randomUUID()},${input.creditAccountId},${input.amount}::numeric)) leg(id,account,delta)`;
  if(postings!==2)throw Error('Payment journal could not be recorded.');
  return journalId;
}
export async function creditDevelopmentPoints(client: PrismaClient, userId: string, amount: string, key: string) {
  assertLocalDevelopment('points');
  return issuePoints(client,userId,amount,key,'DEV_CREDIT');
}
export async function creditDemoPoints(client:PrismaClient,userId:string,amount:string,key:string){
  if(!stagingDemoUser(userId)){assertLocalDevelopment('points')}
  if(pointsSchema.parse(amount).gt(5000)||!key.startsWith('demo-showcase:'))throw Error('Bounded explicit DEMO grant required');
  return issuePoints(client,userId,amount,key,'DEMO_CREDIT');
}
async function issuePoints(client:PrismaClient,userId:string,amount:string,key:string,scope:'DEV_CREDIT'|'DEMO_CREDIT'){
  return client.$transaction(tx=>issuePointsInTransaction(tx,userId,amount,key,scope));
}
async function issuePointsInTransaction(tx:Prisma.TransactionClient,userId:string,amount:string,key:string,scope:'DEV_CREDIT'|'DEMO_CREDIT'){
  const points = pointsSchema.parse(amount);
  if (points.lte(0) || key.length < 8 || key.length > 128) throw new Error('Invalid seed request');
  const requestHash = createHash('sha256').update(amount).digest('hex');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet:${userId}`}, 0))`;
  const previous = await tx.operation.findUnique({ where: { userId_scope_key: { userId, scope, key } } });
  if (previous) { if (previous.requestHash !== requestHash) throw new Error('Idempotency key reused with different request'); return previous.result; }
  await ensureWallet(tx, userId); await seedPlatformAccounts(tx);
  const available = await tx.ledgerAccount.findUniqueOrThrow({ where: { name: `user:${userId}:available` } });
  const funding = await tx.ledgerAccount.findUniqueOrThrow({ where: { name: 'platform:issuance' } });
  const result = { available: available.balance.add(points).toString(), credited: points.toString() };
  const operation = await tx.operation.create({ data: { userId, scope, key, requestHash, result } });
  await tx.journal.create({ data: { operationId: operation.id, kind: scope, reference: `${scope==='DEMO_CREDIT'?'demo':'development'}:${key}`, postings: { create: [
    { accountId: funding.id, delta: points.negated() }, { accountId: available.id, delta: points },
  ] } } });
  return result;
}
export async function creditTestRunPoints(tx:Prisma.TransactionClient,userId:string,amount:string,key:string){
  if(!stagingDemoUser(userId)){assertLocalDevelopment('points')}
  if(pointsSchema.parse(amount).gt(5000)||!key.startsWith('demo-showcase:'))throw Error('Bounded explicit DEMO grant required');
  return issuePointsInTransaction(tx,userId,amount,key,'DEMO_CREDIT');
}
export async function reconcile(client: PrismaClient | Prisma.TransactionClient) {
  // One statement gives both comparisons the same MVCC snapshot.
  const findings=await client.$queryRaw<Array<{ kind: 'POSTING' | 'HOLD' | 'BID_FEE' | 'FEE_REFUND' | 'SETTLEMENT' | 'REFERRAL_DISCOUNT'; name: string; projected: Prisma.Decimal; actual: Prisma.Decimal }>>`
    SELECT 'POSTING' AS kind, a.name, a.balance AS projected, COALESCE(SUM(p.delta),0)::numeric AS actual
    FROM "LedgerAccount" a LEFT JOIN "Posting" p ON p."accountId"=a.id
    GROUP BY a.id HAVING a.balance <> COALESCE(SUM(p.delta),0)
    UNION ALL
    SELECT 'HOLD' AS kind, 'wallet:' || w.id AS name,
      COALESCE(a.balance,0)::numeric AS projected, COALESCE(SUM(h.points),0)::numeric AS actual
    FROM "Wallet" w
    LEFT JOIN "LedgerAccount" a ON a."walletId"=w.id AND a.kind='HELD'
    LEFT JOIN "AuctionHold" h ON h."walletId"=w.id
    GROUP BY w.id, a.balance HAVING COALESCE(a.balance,0) <> COALESCE(SUM(h.points),0)
    UNION ALL
    SELECT 'BID_FEE' AS kind, 'bid:' || b.id AS name, COALESCE(f.points,0)::numeric AS projected, b."feePoints" AS actual
    FROM "Bid" b LEFT JOIN LATERAL (
      SELECT SUM(p.delta) AS points FROM "Journal" j JOIN "Posting" p ON p."journalId"=j.id
      JOIN "LedgerAccount" a ON a.id=p."accountId" AND a.kind='FEES' WHERE j."operationId"=b."operationId"
    ) f ON true WHERE COALESCE(f.points,0)<>b."feePoints"
    UNION ALL
    SELECT 'FEE_REFUND' AS kind, 'settlement-user:' || m.id AS name, COALESCE(f.points,0)::numeric AS projected,
      CASE WHEN s.outcome='CANCELLED' AND s."ruleVersion" NOT IN ('lowest-unique-v4','lowest-unique-v5') THEN (SELECT COALESCE(SUM(b."feePoints"),0)::numeric FROM "Bid" b WHERE b."auctionId"=s."auctionId" AND b."userId"=m."userId") ELSE 0 END AS actual
    FROM "SettlementMovement" m JOIN "AuctionSettlement" s ON s.id=m."settlementId" LEFT JOIN LATERAL (
      SELECT SUM(-p.delta) AS points FROM "Journal" j JOIN "Posting" p ON p."journalId"=j.id
      JOIN "LedgerAccount" a ON a.id=p."accountId" AND a.kind='FEES' WHERE j."operationId"=m."refundOperationId"
    ) f ON true WHERE COALESCE(f.points,0)<>CASE WHEN s.outcome='CANCELLED' AND s."ruleVersion" NOT IN ('lowest-unique-v4','lowest-unique-v5') THEN (SELECT COALESCE(SUM(b."feePoints"),0) FROM "Bid" b WHERE b."auctionId"=s."auctionId" AND b."userId"=m."userId") ELSE 0 END
    UNION ALL
    SELECT 'SETTLEMENT' AS kind, 'settlement:' || s.id AS name, COALESCE(f.points,0)::numeric AS projected, (CASE WHEN s."ruleVersion" IN ('lowest-unique-v4','lowest-unique-v5') THEN 0 ELSE COALESCE(s."winningPoints",0) END) AS actual
    FROM "AuctionSettlement" s LEFT JOIN LATERAL (
      SELECT SUM(p.delta) AS points FROM "SettlementMovement" m JOIN "Journal" j ON j."operationId"=m."chargeOperationId"
      JOIN "Posting" p ON p."journalId"=j.id JOIN "LedgerAccount" a ON a.id=p."accountId" AND a.kind='SETTLEMENT' WHERE m."settlementId"=s.id
    ) f ON true WHERE COALESCE(f.points,0)<>(CASE WHEN s."ruleVersion" IN ('lowest-unique-v4','lowest-unique-v5') THEN 0 ELSE COALESCE(s."winningPoints",0) END)
    UNION ALL
    SELECT 'FEE_REFUND' AS kind,'refund:'||r.id AS name,COALESCE(paid.points,0)::numeric AS projected,CASE WHEN r.status='COMPLETED' THEN r."cashPoints"+r."bonusPoints" ELSE 0 END AS actual
    FROM "AuctionRefund" r LEFT JOIN LATERAL(SELECT sum(-p.delta) AS points FROM "Journal" j JOIN "Posting" p ON p."journalId"=j.id JOIN "LedgerAccount" a ON a.id=p."accountId" WHERE j."operationId"=r."operationId" AND a.name='platform:fees')paid ON true
    WHERE COALESCE(paid.points,0)<>CASE WHEN r.status='COMPLETED' THEN r."cashPoints"+r."bonusPoints" ELSE 0 END
    ORDER BY kind, name`;
  if(process.env.REFERRAL_REWARDS_SCHEMA_READY!=='true')return findings;
  const discounts=await client.$queryRaw<typeof findings>`
    SELECT 'REFERRAL_DISCOUNT' AS kind, 'referral-fees:'||r.id AS name, COALESCE(f.points,0)::numeric AS projected,r."discountPoints" AS actual
    FROM "ReferralRedemption" r LEFT JOIN "Journal" j ON j."operationId"=r."operationId"
    LEFT JOIN LATERAL (SELECT SUM(-p.delta) AS points FROM "Posting" p JOIN "LedgerAccount" a ON a.id=p."accountId" WHERE p."journalId"=j.id AND a.name='platform:fees') f ON true
    WHERE COALESCE(f.points,0)<>r."discountPoints"
    UNION ALL
    SELECT 'REFERRAL_DISCOUNT' AS kind, 'referral-wallet:'||r.id AS name,COALESCE(f.points,0)::numeric AS projected,r."discountPoints" AS actual
    FROM "ReferralRedemption" r LEFT JOIN "Journal" j ON j."operationId"=r."operationId"
    LEFT JOIN LATERAL (SELECT SUM(p.delta) AS points FROM "Posting" p JOIN "LedgerAccount" a ON a.id=p."accountId" WHERE p."journalId"=j.id AND a.name='user:'||r."userId"||':available') f ON true
    WHERE COALESCE(f.points,0)<>r."discountPoints"
    UNION ALL
    SELECT 'REFERRAL_DISCOUNT' AS kind,'orphan-referral:'||j.id AS name,COALESCE(SUM(p.delta) FILTER(WHERE p.delta>0),0)::numeric AS projected,0::numeric AS actual
    FROM "Journal" j LEFT JOIN "ReferralRedemption" r ON r."operationId"=j."operationId" LEFT JOIN "Posting" p ON p."journalId"=j.id
    WHERE j.kind='REFERRAL_DISCOUNT' AND r.id IS NULL GROUP BY j.id
    ORDER BY kind,name`;
  return [...findings,...discounts];
}
