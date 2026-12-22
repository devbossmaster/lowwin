import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { allowIdentityRequest } from '@/lib/rate-limit';
import { centsToEtb, etbToCents } from '@/lib/money';
import { maskPhoneSuffix } from '@/lib/phone-mask';
import { contactBotId, normalizePhone, phoneHash } from '../auth/own-contact';
import { ensureWallet, postPaymentJournal, seedPlatformAccounts } from '../wallet/ledger';
import { requireAdmin } from './boundary';
import { digest } from './crypto';
import { AdminError } from './errors';

const amount = z.string().trim().regex(/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/)
  .transform(etbToCents).refine(value => value > 0n);
const reason = z.string().trim().min(3).max(500);
const lookup = z.string().trim().min(1).max(64);
const userId = z.string().min(1).max(128);
const previewInput = z.object({
  key: z.uuid(), from: lookup.nullable(), to: lookup, amount, reason,
}).strict();
const commitInput = z.object({
  key: z.uuid(), fromId: userId.nullable(), toId: userId, amount, reason,
}).strict();

const playerSelect = {
  id: true,
  name: true,
  telegramId: true,
  telegramUsername: true,
  ownContact: { select: { telegramId: true, lastFour: true } },
  wallet: { select: { accounts: { where: { kind: 'AVAILABLE' }, select: { balance: true } } } },
} satisfies Prisma.UserSelect;

function eligiblePlayer(botId: string): Prisma.UserWhereInput {
  return {
    role: 'member',
    telegramId: { not: null },
    staffMember: { is: null },
    testRunActors: { none: {} },
    NOT: { id: { startsWith: 'demo-showcase-' } },
    ownContact: { is: { botId, revokedAt: null } },
  };
}

function identityFilter(value: string): Prisma.UserWhereInput {
  if (!value.startsWith('@') && /^[+\d][\d ()-]*$/.test(value)) {
    let normalized: string;
    try { normalized = normalizePhone(value); }
    catch { throw new AdminError(422, 'Enter a valid phone number.'); }
    return { ownContact: { is: { phoneHash: phoneHash(normalized) } } };
  }
  const username = value.replace(/^@/, '');
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(username)) {
    throw new AdminError(422, 'Enter a phone number or Telegram username.');
  }
  return { telegramUsername: { equals: username, mode: 'insensitive' } };
}

function checkMovement(from: string | null, to: string, value: bigint) {
  if (from === to) throw new AdminError(422, 'Choose two different players.');
  if (from === null && value > 1_000_000n) {
    throw new AdminError(422, 'The maximum admin deposit is ETB 10,000.');
  }
}

export async function previewWalletFunds(client: PrismaClient, raw: unknown, actor: Awaited<ReturnType<typeof requireAdmin>>) {
  if (actor.role !== 'OWNER') throw new AdminError(403, 'Only the Owner can manage wallet funds.');
  const input = previewInput.parse(raw);
  if (!await allowIdentityRequest(client, 'admin-wallet-review', actor.id, 30)) {
    throw new AdminError(429, 'Wait a minute before looking up another player.');
  }
  const botId = contactBotId();
  const findPlayer = async (value: string, label: string) => {
    const rows = await client.user.findMany({
      where: { AND: [eligiblePlayer(botId), identityFilter(value)] },
      select: playerSelect, take: 2,
    });
    if (rows.length > 1) throw new AdminError(409, `${label} username matches multiple players. Use their verified phone number.`);
    const player = rows[0];
    if (!player?.ownContact || player.ownContact.telegramId !== player.telegramId) {
      throw new AdminError(404, `${label} has no matching active, registered player.`);
    }
    if (await client.userRestriction.findFirst({ where: { userId: player.id, suspended: true }, select: { userId: true } })) {
      throw new AdminError(409, `${label} is suspended.`);
    }
    const account = player.wallet?.accounts[0];
    if (player.wallet && !account) throw new Error('Wallet accounts are incomplete.');
    return {
      id: player.id,
      name: player.name,
      username: player.telegramUsername,
      phone: maskPhoneSuffix(player.ownContact.lastFour),
      available: account?.balance.toString() ?? '0',
    };
  };
  const [from, to] = await Promise.all([
    input.from === null ? null : findPlayer(input.from, 'Sender'),
    findPlayer(input.to, 'Recipient'),
  ]);
  checkMovement(from?.id ?? null, to.id, input.amount);
  if (from && etbToCents(from.available) < input.amount) {
    throw new AdminError(409, 'The sender has insufficient available funds.');
  }
  await client.adminAudit.create({
    data: { actorId: actor.id, action: 'ADMIN_WALLET_REVIEW', target: to.id,
      details: { fromId: from?.id ?? null } },
  });
  return { from, to, amount: centsToEtb(input.amount), reason: input.reason };
}

export type WalletFundsPreview = Awaited<ReturnType<typeof previewWalletFunds>>;
export type WalletFundsReceipt = { journalId: string; amount: string; fromId: string | null; toId: string };

export async function commitWalletFunds(client: PrismaClient, headers: Headers, raw: unknown) {
  const input = commitInput.parse(raw);
  checkMovement(input.fromId, input.toId, input.amount);
  const ids = input.fromId ? [input.fromId, input.toId].sort() : [input.toId];
  const value = centsToEtb(input.amount);
  const requestHash = digest(JSON.stringify({ fromId: input.fromId, toId: input.toId, amount: value, reason: input.reason }));
  const operationKey = `admin-wallet:${input.key}`;
  const kind = input.fromId ? 'ADMIN_WALLET_TRANSFER' : 'ADMIN_WALLET_DEPOSIT';

  return client.$transaction(async tx => {
    // Match the lock order used by bidding, settlement and staff restrictions.
    for (const id of ids) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet:${id}`},0))`;
    }
    const actor = await requireAdmin(tx, headers, { lock: true, permission: 'wallets' });
    if (actor.role !== 'OWNER') throw new AdminError(403, 'Only the Owner can manage wallet funds.');
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey},0))`;
    const prior = await tx.adminAudit.findUnique({ where: { operationKey } });
    if (prior) {
      if (prior.actorId !== actor.id || prior.requestHash !== requestHash || prior.action !== kind) {
        throw new AdminError(409, 'This wallet request was already used for another transaction.');
      }
      return (prior.details as { receipt: WalletFundsReceipt }).receipt;
    }
    const players = await tx.user.findMany({
      where: { ...eligiblePlayer(contactBotId()), id: { in: ids } },
      select: { id: true, telegramId: true, ownContact: { select: { telegramId: true } } },
    });
    if (players.length !== ids.length || players.some(player => player.ownContact?.telegramId !== player.telegramId)) {
      throw new AdminError(409, 'An account is unavailable for this transaction. Review the players again.');
    }
    if (await tx.userRestriction.findFirst({ where: { userId: { in: ids }, suspended: true }, select: { userId: true } })) {
      throw new AdminError(409, 'A player is suspended.');
    }
    for (const id of ids) await ensureWallet(tx, id);
    if (input.fromId === null) await seedPlatformAccounts(tx);

    const debitName = input.fromId ? `user:${input.fromId}:available` : 'platform:issuance';
    const creditName = `user:${input.toId}:available`;
    const accounts = await tx.ledgerAccount.findMany({ where: { name: { in: [debitName, creditName] } } });
    const debit = accounts.find(account => account.name === debitName);
    const credit = accounts.find(account => account.name === creditName);
    if (!debit || !credit) throw new Error('Wallet accounts are incomplete.');
    const points = new Prisma.Decimal(value);
    if (input.fromId && debit.balance.lt(points)) throw new AdminError(409, 'The sender has insufficient available funds.');

    const movement = { fromId: input.fromId, toId: input.toId, amount: value };
    const journalId = await postPaymentJournal(tx, {
      operationId: randomUUID(), userId: input.fromId ?? input.toId, key: input.key,
      requestHash, result: movement, kind, reference: operationKey, amount: points,
      debitAccountId: debit.id, creditAccountId: credit.id,
    });
    const receipt: WalletFundsReceipt = { ...movement, journalId };
    await tx.adminAudit.create({
      data: { actorId: actor.id, action: kind, target: input.toId, operationKey, requestHash,
        details: { sessionId: actor.sessionId, reason: input.reason, receipt } },
    });
    return receipt;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20000 });
}
