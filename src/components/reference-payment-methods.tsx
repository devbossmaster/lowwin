'use client';
import {useId,type ReactNode} from 'react';
import {Check,CreditCard,UserRound,Wallet} from 'lucide-react';
import {useMiniLocale} from './mini-locale';
import styles from './reference-payment-methods.module.css';

export const referencePaymentProviders=[
 {slug:'telebirr',name:'telebirr',image:'/icons/payments/telebirr.jpg'},
 {slug:'cbebirr',name:'CBE Birr',image:'/icons/payments/cbebirr.svg'},
 {slug:'mpesa',name:'M-Pesa',image:'/icons/payments/mpesa.png'},
] as const;
type Props={name:string;method:string|null;onChange:(method:string)=>void;allowed:(method:string)=>boolean;available?:readonly string[];disabled?:boolean;wallet?:{enabled:boolean;balance?:string|null};headerAction?:ReactNode;children?:ReactNode};

type RegisteredNumberStatus='idle'|'loading'|'ready'|'filled'|'unavailable'|'error';

type PhoneProps={
 id:string;method:string|null;value:string;onChange:(value:string)=>void;
 disabled?:boolean;invalid?:boolean;registeredNumberStatus?:RegisteredNumberStatus;
};

export function ReferenceRegisteredNumberButton({phoneId,onClick,status}:{phoneId:string;onClick:()=>void;status:RegisteredNumberStatus}){
 const {language}=useMiniLocale(),am=language==='am';
 const loading=status==='idle'||status==='loading';
 const label=loading?(am?'ቁጥሩን በመጫን ላይ…':'Loading number…'):status==='filled'?(am?'ቁጥሩ ተሞልቷል':'Number filled'):am?'የተመዘገበውን ቁጥሬን ተጠቀም':'Use my registered number';
 return <button className={styles.registeredNumber} type="button" onClick={onClick}
  disabled={loading||status==='unavailable'} aria-busy={loading||undefined} aria-controls={phoneId}>
  <UserRound size={14} aria-hidden="true"/><span>{label}</span>
 </button>;
}

export function ReferencePaymentPhone({id,method,value,onChange,disabled,invalid,registeredNumberStatus='idle'}:PhoneProps){
 const {language}=useMiniLocale(),am=language==='am';
 const placeholder=method==='mpesa'?'07XX XXX XXX':method==='telebirr'?'09XX XXX XXX':am?'09XX ወይም 07XX':'09XX or 07XX';
 const registeredNumberMessage=registeredNumberStatus==='unavailable'?(am?'በመለያዎ የተመዘገበ ቁጥር አልተገኘም።':'No verified number is linked to your account.'):registeredNumberStatus==='error'?(am?'ቁጥሩን ማምጣት አልተቻለም። እንደገና ይሞክሩ።':'Could not get your number. Please try again.'):null;
 return <div className={styles.phone} data-payment-phone>
  <label htmlFor={id}>{am?'የክፍያ ስልክ ቁጥር':'Payment phone number'}</label>
  {registeredNumberMessage&&<p className={styles.phoneStatus} role="status" data-state={registeredNumberStatus}>{registeredNumberMessage}</p>}
  <div className={styles.phoneField}>
   <input id={id} type="tel" inputMode="tel" autoComplete="off" maxLength={18}
    value={value} placeholder={placeholder} disabled={disabled} onChange={event=>onChange(event.target.value)}
    aria-invalid={invalid||undefined} aria-describedby={`${id}-help`}/>
  </div>
  <p id={`${id}-help`}>{am?'በክፍያ አቅራቢዎ የተመዘገበውን ቁጥር ይጠቀሙ።':'Use the number registered with your provider.'}</p>
 </div>;
}

/** Shared presentation only. A selection never initializes a payment. */
export function ReferencePaymentMethods({name,method,onChange,allowed,available,disabled=false,wallet,headerAction,children}:Props){
 const {language}=useMiniLocale(),am=language==='am';
 const titleId=useId();
 return <fieldset className={styles.methods} aria-labelledby={titleId} disabled={disabled} data-chapa-methods data-wallet-methods>
  <div className={styles.methodHeader}>
   <span id={titleId} className={styles.methodTitle}><CreditCard size={13} aria-hidden="true"/><span>{am?'የክፍያ መንገድ ይምረጡ':'Select payment method'}</span></span>
   {headerAction}
  </div>
  {children&&<div className={styles.details}>{children}</div>}
  <div className={styles.grid}>
   {referencePaymentProviders.filter(provider=>!available||available.includes(provider.slug)).map(provider=><label key={provider.slug} className={styles.method} data-provider={provider.slug} data-selected={method===provider.slug} data-unavailable={!allowed(provider.slug)}><input type="radio" name={name} value={provider.slug} checked={method===provider.slug} disabled={!allowed(provider.slug)} onChange={()=>onChange(provider.slug)} aria-label={provider.name}/><img src={provider.image} alt="" width={48} height={38}/><strong>{provider.name}</strong>{method===provider.slug&&<span className={styles.check}><Check size={12} strokeWidth={3} aria-hidden="true"/></span>}</label>)}
   {wallet&&<label className={`${styles.method} ${styles.wallet}`} data-provider="wallet" data-selected={method==='wallet'} data-unavailable={!wallet.enabled}><input type="radio" name={name} value="wallet" checked={method==='wallet'} disabled={!wallet.enabled} onChange={()=>onChange('wallet')} aria-label="LowWin Wallet"/><span className={styles.walletIcon}><Wallet size={23} aria-hidden="true"/></span><span><strong>{am?'LowWin ዋሌት':'LowWin Wallet'}</strong>{wallet.balance!==undefined&&<small>{wallet.balance===null?'—':`${wallet.balance} ETB`}</small>}</span>{method==='wallet'&&<span className={styles.check}><Check size={12} strokeWidth={3} aria-hidden="true"/></span>}</label>}
  </div>
 </fieldset>;
}
