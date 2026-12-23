import {Prisma} from '@prisma/client';
import {RULE_V5} from '../auctions/rules';

/** The public removal action records its scope on the auction's immutable
 * revision. Apply it to My Bids after the player's refund has committed. */
export function visibleFinishedBid(userId: string) {
  return Prisma.sql`NOT (
    a.status = 'CANCELLED'
    AND s.outcome IS NOT DISTINCT FROM 'CANCELLED'
    AND EXISTS (
      SELECT 1 FROM "AuctionControlRevision" r
      WHERE r."auctionId" = a.id
        AND r.kind = 'PRESENTATION'
        AND r."after" @> '{"catalogArchived":true}'::jsonb
    )
    AND (
      s."ruleVersion" <> ${RULE_V5}
      OR EXISTS (
        SELECT 1 FROM "AuctionRefund" r
        WHERE r."settlementId" = s.id AND r."userId" = ${userId}
          AND r.status = 'COMPLETED' AND r."completedAt" IS NOT NULL
      )
    )
  )`;
}
