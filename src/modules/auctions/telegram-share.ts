import {createHash} from 'node:crypto';
import {db} from '@/lib/db';
import {auctionStartPath} from '@/lib/auction-share-link';
import {formatAddisTimestamp} from '@/lib/addis-time';
import {formatBidFee} from '@/lib/money';
import {auctionPhotoJpeg} from '../notifications/auction-photo';
import {getAuction} from './catalog';

/** Both requests resolve the current public card. The photo URL cannot
 * specify a media ID, arbitrary file or remote URL. */
export async function shareableAuction(code:string,requestedImage?:string){
 if(!auctionStartPath('auction_'+code))return null;
 const auction=await getAuction(code);
 if(!auction||auction.code!==code||!['live','upcoming'].includes(auction.status))return null;
 const path=auction.product.images[0]?.path;
 if(!path)return null;
 const version=createHash('sha256').update(path).digest('hex').slice(0,20);
 const image=`${code}-${version}.jpg`;
 if(requestedImage!==undefined&&image!==requestedImage)return null;
 const jpeg=await auctionPhotoJpeg(db,path);
 if(!jpeg||jpeg.byteLength>5_000_000)return null;
 return {auction,image,jpeg};
}

export function auctionShareCopy({auction}:NonNullable<Awaited<ReturnType<typeof shareableAuction>>>,language:'en'|'am'){
 const am=language==='am',upcoming=auction.status==='upcoming';
 const title=(am&&auction.product.titleAm?.trim()||auction.product.title).replace(/\s+/g,' ').trim();
 const when=formatAddisTimestamp(upcoming?auction.startsAt:auction.endsAt,am?'am-ET':'en-GB');
 const fee=formatBidFee(auction.terms.entryFeePoints);
 const caption=[
  (auction.isDemo?'DEMO · ':'')+title,
  am?`የአንድ ጨረታ ክፍያ · ${fee}`:`Fee per bid · ${fee}`,
  `${upcoming?(am?'የሚጀምረው':'Starts'):(am?'የሚዘጋው':'Closes')} · ${when} EAT`,
  am?'ዝቅተኛው ልዩ ቁጥር ያሸንፋል።':'The lowest unique bid wins.',
 ].join('\n');
 return {title,caption,button:am?'ጨረታውን ይመልከቱ':'View auction'};
}
