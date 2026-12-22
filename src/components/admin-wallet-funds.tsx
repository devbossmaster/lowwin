'use client';

import { useState } from 'react';
import { formatEtb } from '@/lib/money';
import type { WalletFundsPreview, WalletFundsReceipt } from '@/modules/admin/wallet-funds';
import { AdminDrawer } from './admin-drawer';
import { ErrorNotice, useAdminMutation } from './admin-ui';

type Player = WalletFundsPreview['to'];

function PlayerReview({ label, player }: { label: string; player: Player }) {
  return <div>
    <dt>{label}</dt>
    <dd>
      <strong>{player.name}</strong>
      {player.username && <span> @{player.username}</span>}
      {player.phone && <span> · {player.phone}</span>}
      <div>{formatEtb(player.available)} available</div>
    </dd>
  </div>;
}

export function AdminWalletFunds({ mode, close }: { mode: 'deposit' | 'transfer'; close: () => void }) {
  const transfer = mode === 'transfer';
  const [fields, setFields] = useState({ from: '', to: '', amount: '', reason: '' });
  const [preview, setPreview] = useState<WalletFundsPreview | null>(null);
  const [receipt, setReceipt] = useState<WalletFundsReceipt | null>(null);
  const lookup = useAdminMutation();
  const commit = useAdminMutation();
  const busy = lookup.busy || commit.busy;

  return <AdminDrawer title={transfer ? 'Transfer funds' : 'Add funds'} onClose={() => { if (!busy) close(); }}>
    {receipt ? (
      <div className="admin-form">
        <p role="status"><strong>{formatEtb(receipt.amount)} {transfer ? 'transferred' : 'added'}.</strong></p>
        <p>Wallet reference {receipt.journalId}</p>
        <button type="button" onClick={close}>Done</button>
      </div>
    ) : preview ? (
      <form className="admin-form" onSubmit={async event => {
        event.preventDefault();
        const result = await commit.run<WalletFundsReceipt>('walletFundsCommit', {
          fromId: preview.from?.id ?? null, toId: preview.to.id, amount: preview.amount, reason: preview.reason,
        });
        if (result) setReceipt(result);
      }}>
        <dl className="admin-facts">
          {preview.from && <PlayerReview label="From" player={preview.from} />}
          <PlayerReview label="To" player={preview.to} />
          <div><dt>Amount</dt><dd><strong>{formatEtb(preview.amount)}</strong></dd></div>
          <div><dt>Reason</dt><dd>{preview.reason}</dd></div>
        </dl>
        <ErrorNotice error={commit.error} inline/>
        <div className="admin-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => { commit.clear(); setPreview(null); }}>Edit</button>
          <button type="submit" disabled={busy}>{busy ? 'Recording…' : transfer ? 'Confirm transfer' : 'Confirm deposit'}</button>
        </div>
      </form>
    ) : (
      <form className="admin-form" onSubmit={async event => {
        event.preventDefault();
        const result = await lookup.run<WalletFundsPreview>('walletFundsPreview', {
          ...fields, from: transfer ? fields.from : null,
        });
        if (result) setPreview(result);
      }}>
        {transfer && <label>Sender phone number or Telegram username
          <input name="from" value={fields.from} onChange={event => setFields({ ...fields, from: event.target.value })}
            placeholder="09… or @username" required maxLength={64} autoComplete="off" disabled={busy}/>
        </label>}
        <label>Recipient phone number or Telegram username
          <input name="to" value={fields.to} onChange={event => setFields({ ...fields, to: event.target.value })}
            placeholder="09… or @username" required maxLength={64} autoComplete="off" disabled={busy}/>
        </label>
        <label>Amount (ETB)
          <input name="amount" value={fields.amount} onChange={event => setFields({ ...fields, amount: event.target.value })}
            inputMode="decimal" pattern={'(0|[1-9][0-9]{0,15})(\\.[0-9]{1,2})?'} maxLength={19} required disabled={busy}/>
          <small>{transfer ? 'Transfers use the sender’s available cash balance.' : 'Maximum deposit ETB 10,000.'}</small>
        </label>
        <label>Reason
          <textarea name="reason" value={fields.reason} onChange={event => setFields({ ...fields, reason: event.target.value })}
            rows={2} required minLength={3} maxLength={500} disabled={busy}/>
        </label>
        <ErrorNotice error={lookup.error} inline/>
        <button type="submit" disabled={busy}>{busy ? 'Checking accounts…' : 'Review'}</button>
      </form>
    )}
  </AdminDrawer>;
}
