import {useCallback,useId,useRef,useState} from 'react';
import {ArrowRightLeft} from 'lucide-react';
import {adminRequest,AdminLink,useAdminQuery} from './admin-query';
import {AdminPhoto} from './admin-catalog';
import {AdminAuctionProductPicker,auctionProductTitle,type AdminAuctionProduct} from './admin-auction-product-picker';
import {useMiniLocale} from './mini-locale';
import styles from './admin-auction-product-replacement.module.css';

export type AuctionProductReplacement={productId:string;reason:string;confirmation:string};
type Lookup={items:AdminAuctionProduct[]};

export function AdminAuctionProductReplacement({current,code,isDemo,live,busy,saving,onSave}:{
 current:AdminAuctionProduct;code:string;isDemo:boolean;live:boolean;busy:boolean;saving:boolean;
 onSave:(selection:AuctionProductReplacement)=>void;
}){
 const {language}=useMiniLocale(),phrase=(en:string,am:string)=>language==='am'?am:en;
 const [selected,setSelected]=useState<AdminAuctionProduct|null>(null),[found,setFound]=useState<AdminAuctionProduct[]>([]);
 const [confirmed,setConfirmed]=useState(false);
 const captionId=useId(),searchSequence=useRef(0);
 const resource=`products?lookup=1&replacement=${isDemo?'demo':'live'}`;
 const lookup=useAdminQuery<Lookup>(resource);
 const find=useCallback(async(query:string)=>{
  const sequence=++searchSequence.current;
  const {items}=await adminRequest<Lookup>(`${resource}&q=${encodeURIComponent(query)}`);
  if(sequence===searchSequence.current)setFound(items);
 },[resource]);
 const products=[...new Map([...(lookup.data?.items??[]),...found,...(selected?[selected]:[])]
  .filter(product=>product.id!==current.id).map(product=>[product.id,product])).values()];
 const currentTitle=auctionProductTitle(current,language);
 const canSave=!busy&&selected&&(!live||confirmed);

 return <form className={`admin-form ${styles.form}`} aria-labelledby={captionId} onSubmit={event=>{
  event.preventDefault();
  if(!canSave||!selected)return;
  onSave({productId:selected.id,reason:'Changed the auction prize in Admin',confirmation:code});
 }}>
  <header>
   <h3 id={captionId}>{phrase('Change the auction product','የጨረታውን ምርት ይቀይሩ')}</h3>
   <p>{phrase('Select a different prize from your catalog. Existing bids still count.','ከካታሎግዎ ሌላ ሽልማት ይምረጡ። የቀረቡ ጨረታዎች አሁንም ይቆጠራሉ።')}</p>
  </header>
  <div className={styles.preview} aria-live="polite">
   <div className={styles.product}>
    <span>{phrase('Current prize','የአሁኑ ሽልማት')}</span>
    <div className="auction-selected-product"><AdminPhoto src={current.images?.[0]?.path}/><div><strong>{currentTitle}</strong>
    </div></div>
   </div>
   <div className={styles.product} data-selected={!!selected}>
    <span>{phrase('Replacement product','ተተኪ ምርት')}</span>
    {selected?<div className="auction-selected-product"><AdminPhoto src={selected.images?.[0]?.path}/><div><strong>{auctionProductTitle(selected,language)}</strong>
     <small>{language==='am'?selected.category?.nameAm||selected.category?.name:selected.category?.name}</small>
    </div></div>:<p>{phrase('Choose a product below.','ከታች ምርት ይምረጡ።')}</p>}
   </div>
  </div>
  <AdminAuctionProductPicker products={products} value={selected?.id??''} onChange={id=>{setSelected(products.find(product=>product.id===id)??null);setConfirmed(false)}} onFind={find} language={language} disabled={busy}/>
  {lookup.loading&&<small role="status">{phrase('Loading eligible products…','ተስማሚ ምርቶችን በመጫን ላይ…')}</small>}
  {lookup.error&&<div className="admin-error" role="alert">{lookup.error} <button type="button" className="admin-text-button" onClick={lookup.reload}>{phrase('Retry','እንደገና ይሞክሩ')}</button></div>}
  {live&&selected&&<label className="admin-check"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} disabled={busy}/>{phrase('Confirm the prize change for this live auction','የቀጥታ ጨረታውን የሽልማት ለውጥ ያረጋግጡ')}</label>}
  <button type="submit" disabled={!canSave} aria-busy={saving}><ArrowRightLeft size={17} aria-hidden="true"/>{saving?phrase('Saving…','በማስቀመጥ ላይ…'):phrase('Save product change','የምርት ለውጡን አስቀምጥ')}</button>
  <AdminLink href={`/admin/products?edit=${encodeURIComponent(current.id)}`} className="auction-add-product">{phrase('Edit the current product’s details','የአሁኑን ምርት ዝርዝር ያስተካክሉ')}</AdminLink>
 </form>;
}
