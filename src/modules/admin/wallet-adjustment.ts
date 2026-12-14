import {randomUUID} from 'node:crypto';
import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {centsToEtb,etbToCents} from '@/lib/admin-money';
import {ensureWallet,postPaymentJournal,seedPlatformAccounts} from '../wallet/ledger';
import {AdminError} from './errors';

export const walletChange=z.object({
 key:z.string().uuid(),userId:z.string().min(1).max(128),
 amount:z.string().trim().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/).refine(value=>/[1-9]/.test(value)),
 reason:z.string().trim().min(5).max(500),
 expectedCashCents:z.string().regex(/^\d{1,24}$/),revision:z.string().regex(/^\d{1,20}$/),
}).strict();

/** Only the real player roster is eligible. This projection excludes bonus funds. */
export async function playerCash(tx:Prisma.TransactionClient,userId:string){
 const [row]=await tx.$queryRaw<{cashCents:string;heldCents:string;revision:string}[]>`
  SELECT COALESCE(a.balance*100,0)::numeric(24,0)::text AS "cashCents",
   COALESCE(h.balance*100,0)::numeric(24,0)::text AS "heldCents",COALESCE(g.revision,0)::text AS revision
  FROM "user" u LEFT JOIN "Wallet" w ON w."userId"=u.id
  LEFT JOIN "WalletHoldGuard" g ON g."walletId"=w.id
  LEFT JOIN "LedgerAccount" a ON a."walletId"=w.id AND a.kind='AVAILABLE'
  LEFT JOIN "LedgerAccount" h ON h."walletId"=w.id AND h.kind='HELD'
  WHERE u.id=${userId} AND u.role='member' AND u."telegramId" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "StaffMember" s WHERE s."userId"=u.id)
   AND NOT EXISTS (SELECT 1 FROM "TestRunActor" t WHERE t."userId"=u.id)`;
 return row??null;
}

/** opsMutation owns the wallet and command locks, live admin check and audit. */
export async function adjustPlayerCash(tx:Prisma.TransactionClient,action:'walletCredit'|'walletDebit',input:z.infer<typeof walletChange>,actorId:string,hash:string){
 const {userId,expectedCashCents,revision}=input;
 if(userId===actorId)throw new AdminError(403,'Choose a player account.');
 await tx.$queryRaw`SELECT id FROM "user" WHERE id=${userId} AND role='member' FOR UPDATE`;
 const wallet=await playerCash(tx,userId);
 if(!wallet)throw new AdminError(404,'Player wallet unavailable.');
 const changed=()=>new AdminError(409,'Balance changed. Refresh the player and review the new balance.');
 if(wallet.revision!==revision||wallet.cashCents!==expectedCashCents)throw changed();
 const credit=action==='walletCredit',amountCents=BigInt(etbToCents(input.amount));
 const after=BigInt(wallet.cashCents)+(credit?amountCents:-amountCents);
 if(after<0n)throw new AdminError(409,'Debit exceeds available cash. Held funds and bonuses cannot be debited.');
 const {id:walletId}=await ensureWallet(tx,userId);
 await seedPlatformAccounts(tx);
 const available=await tx.ledgerAccount.findUniqueOrThrow({where:{walletId_kind:{walletId,kind:'AVAILABLE'}}});
 if(!available.balance.eq(centsToEtb(expectedCashCents)))throw changed();
 const issuance=await tx.ledgerAccount.findUniqueOrThrow({where:{name:'platform:issuance'}});
 const kind=credit?'WALLET_CREDIT':'WALLET_DEBIT',operationId=randomUUID();
 const result={userId,kind,amountCents:amountCents.toString(),beforeCents:wallet.cashCents,afterCents:after.toString()};
 const journalId=await postPaymentJournal(tx,{
  operationId,userId,key:input.key,kind,requestHash:hash,result,reference:`wallet-adjustment:${operationId}`,
  amount:new Prisma.Decimal(centsToEtb(amountCents)),
  debitAccountId:credit?issuance.id:available.id,creditAccountId:credit?available.id:issuance.id,
 });
 return {...result,journalId};
}
