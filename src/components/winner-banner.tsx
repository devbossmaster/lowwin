'use client';
import {isSubmissionFeeOnly} from '@/modules/auctions/rules';
import {Gift,Trophy} from 'lucide-react';
import type {CatalogAuction} from '@/modules/auctions/catalog';
import {etbToCents,formatAuctionBid} from '@/lib/money';
import {publishedWinnerBannerPath} from '@/lib/catalog-preview';
import {CatalogImage} from './catalog-image';
import {MiniPhrase,useMiniLocale} from './mini-locale';
import styles from './winner-banner.module.css';

type BannerAuction=Pick<CatalogAuction,'status'|'isDemo'|'product'|'result'|'terms'>;
/** Display only finalized facts. Photo publication is separately authorized by
 * the server; the client never infers a winner from an elapsed auction timer. */
export function winnerBannerData(auction:BannerAuction,am=false){
 const result=auction.result;
 if(auction.status!=='closed'||auction.isDemo||result?.source!=='SETTLED'||result.outcome!=='WINNER'||result.winningPoints==null)return null;
 let value:string;try{if(etbToCents(result.winningPoints)<=0n)return null;value=formatAuctionBid(result.winningPoints,auction.terms.ruleVersion)}catch{return null}
 const photo='winnerPhotoPath' in result&&typeof result.winnerPhotoPath==='string'&&/^\/api\/media\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.winnerPhotoPath)?result.winnerPhotoPath:null;
 const banner=publishedWinnerBannerPath(auction);
 return {title:am?auction.product.titleAm?.trim()||auction.product.title:auction.product.title,value,photo,banner,image:banner??photo??auction.product.images[0]?.path,number:isSubmissionFeeOnly(auction.terms.ruleVersion)};
}

/** Product-first announcement. Historical photographs keep their original
 * composition; approved complete banners render as-is at the canonical ratio. */
export function WinnerBanner({auction,className,priority=false,eager=false,compact=false,centerBadge=false,sizes="(max-width:480px) 100vw, 460px"}:{auction:BannerAuction;className?:string;priority?:boolean;eager?:boolean;compact?:boolean;centerBadge?:boolean;sizes?:string}){
 const {language}=useMiniLocale(),am=language==='am',data=winnerBannerData(auction,am);
 if(!data)return null;
 return <div className={`${styles.banner}${className?' '+className:''}`} data-winner-banner data-compact={compact||undefined} data-photo={data.banner?'banner':data.photo?'winner':'product'}>
  <div className={styles.image}><CatalogImage key={data.image} src={data.image} alt={data.banner?(am?`${data.title} — የአሸናፊ ባነር`:`Winner banner for ${data.title}`):data.photo?(am?`${data.title} — የአሸናፊው ፎቶ`:`Winner photograph for ${data.title}`):data.title} className={data.photo&&!data.banner?styles.person:styles.product} priority={priority} eager={eager} winner={!!(data.banner||data.photo)} sizes={sizes}/></div>
  {!data.banner&&
   <div className={styles.copy}>
    <div className={styles.result}><span className={styles.resultLabel}><MiniPhrase en={data.number?'Winning number':'Winning amount'} am={data.number?'ያሸነፈው ቁጥር':'ያሸነፈው መጠን'}/></span><strong className={styles.value} data-long={data.value.length>12||undefined}>{data.value}</strong></div>
   </div>
  }
  <span className={styles.badge} data-centered={centerBadge||undefined} data-winner-badge>
   {centerBadge?<Gift size={15} aria-hidden="true"/>:<Trophy size={12} aria-hidden="true"/>}
   <MiniPhrase en="Winner" am="አሸናፊ"/>
  </span>
 </div>;
}
