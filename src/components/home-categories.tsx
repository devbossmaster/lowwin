'use client';
import {useRef} from 'react';
import {IntentPrefetchLink as Link} from './intent-prefetch-link';
import {MiniCategoryName,MiniPhrase,useMiniLocale} from './mini-locale';
import {useCarouselAutoScroll} from './use-carousel-auto-scroll';
import styles from './home-banner.module.css';
import type {CatalogQuery} from '@/modules/auctions/catalog';
import {auctionBrowseHref} from '@/modules/auctions/browse-links';
import {homeAuctionHref} from '@/lib/home-filter-query';
import {HomeFilterLink} from './home-filter-link';
type Category={slug:string;name:string;nameAm:string|null;counts:{all:number}};
type Props={categories:Category[];query?:CatalogQuery;home?:boolean};
export function HomeCategories(props:Props){
 const {language}=useMiniLocale();
 return <CategoryStrip key={language} {...props}/>;
}

function CategoryStrip({categories,query,home=false}:Props){
 const track=useRef<HTMLElement>(null);
 useCarouselAutoScroll(track,categories.length+1,!home,'alternate');
 const CategoryLink=home?HomeFilterLink:Link;
 return <nav ref={track} className={styles.categories} aria-label="Auction categories"><CategoryLink className={!query?.category?styles.allCategory:undefined} aria-current={!query?.category?'page':undefined} href={query?(home?homeAuctionHref(query,{category:undefined,page:1}):auctionBrowseHref(query,{category:undefined,page:1})):'/'}><MiniPhrase en="All" am="ሁሉም"/></CategoryLink>{categories.map(category=><CategoryLink className={query?.category===category.slug?styles.allCategory:undefined} aria-current={query?.category===category.slug?'page':undefined} key={category.slug} href={query?(home?homeAuctionHref(query,{category:category.slug,page:1}):auctionBrowseHref(query,{category:category.slug,page:1})):`/categories/${encodeURIComponent(category.slug)}`}><MiniCategoryName slug={category.slug} name={category.name} nameAm={category.nameAm}/></CategoryLink>)}</nav>;
}
