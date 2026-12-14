'use client';

import {useState} from 'react';
import {Minus,Plus,Wallet} from 'lucide-react';
import {centsToEtb,etbToCents,formatEtb} from '@/lib/money';
import {ErrorNotice,useAdminMutation} from './admin-ui';
import {notifyAdminAction} from './admin-action-toast';
import styles from './admin-player-wallet.module.css';

export type PlayerCash={cashCents:string;heldCents:string;revision:string};
type Props={userId:string;name:string;wallet:PlayerCash;refresh:()=>void;saved:()=>void};
const money=(value:string|bigint)=>formatEtb(centsToEtb(BigInt(value)));

export function AdminPlayerWallet({userId,name,wallet,refresh,saved}:Props){
 const mutation=useAdminMutation();
 const [action,setAction]=useState<'walletCredit'|'walletDebit'|null>(null);
 const [amount,setAmount]=useState(''),[reason,setReason]=useState(''),[review,setReview]=useState(false);
 const debit=action==='walletDebit',label=debit?'Debit':'Credit';
 const cash=BigInt(wallet.cashCents),valid=/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(amount.trim());
 const cents=valid?etbToCents(amount.trim()):0n,after=cash+(debit?-cents:cents);
 const ready=cents>0n&&after>=0n&&reason.trim().length>=5;
 function cancel(){
  setAction(null);setAmount('');setReason('');setReview(false);mutation.clear();
 }
 async function confirm(){
  if(!action||!review||!ready)return;
  const receipt=await mutation.run<{afterCents:string}>(action,{
   userId,amount:amount.trim(),reason:reason.trim(),expectedCashCents:wallet.cashCents,revision:wallet.revision,
  });
  if(receipt){
   notifyAdminAction(`${label} saved for ${name}. Available cash is ${money(receipt.afterCents)}.`);
   saved();
  }
 }
 return <section className={styles.panel} aria-label="Player wallet">
  <div className={styles.balance}>
   <span><Wallet size={17} aria-hidden="true"/>Available cash</span>
   <strong>{money(cash)}</strong>
   <small>Held {money(wallet.heldCents)} · Bonuses and holds excluded</small>
  </div>
  {!action?<div className={styles.actions}>
   <button type="button" onClick={()=>setAction('walletCredit')}><Plus size={16}/>Credit</button>
   <button type="button" className="secondary" disabled={cash===0n} onClick={()=>setAction('walletDebit')}><Minus size={16}/>Debit</button>
  </div>:!review?<form className={styles.editor} onSubmit={event=>{event.preventDefault();if(ready)setReview(true)}}>
   <label>{label} amount (ETB)
    <input inputMode="decimal" maxLength={12} required placeholder="0.00" value={amount} onChange={e=>setAmount(e.target.value)}/>
   </label>
   {amount&&cents===0n&&<small role="alert">Enter a positive amount with up to two decimal places.</small>}
   {after<0n&&<small role="alert">Debit exceeds available cash.</small>}
   <label>Reason for {label.toLowerCase()}
    <textarea rows={2} required minLength={5} maxLength={500} placeholder="Explain this change for the audit log" value={reason} onChange={e=>setReason(e.target.value)}/>
   </label>
   <div className={styles.actions}>
    <button type="button" className="secondary" onClick={cancel}>Cancel</button>
    <button type="submit" disabled={!ready}>Review {label.toLowerCase()}</button>
   </div>
  </form>:<div className={styles.editor}>
   <div role="status" className={styles.summary}>
    <strong>{label} {money(cents)} {debit?'from':'to'} {name}?</strong>
    <small>Player ID {userId}</small>
    <span>New cash balance <b>{money(after)}</b></span>
    <span>{reason.trim()}</span>
   </div>
   <div className={styles.actions}>
    <button type="button" disabled={mutation.busy} className="secondary" onClick={()=>{setReview(false);mutation.clear()}}>Edit</button>
    <button type="button" disabled={mutation.busy} className={debit?'danger':undefined} onClick={confirm}>
     {mutation.busy?'Saving…':`Confirm ${label.toLowerCase()}`}
    </button>
   </div>
   {mutation.error&&<><ErrorNotice inline error={mutation.error}/><button className="secondary" type="button" onClick={()=>{cancel();refresh()}}>Refresh balance</button></>}
  </div>}
 </section>;
}
