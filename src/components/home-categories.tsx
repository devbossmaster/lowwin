'use client';
import {useEffect,useRef,useState} from 'react';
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
 const original=useRef<HTMLDivElement>(null);
 const [overflow,setOverflow]=useState(false);
 useEffect(()=>{
  const rail=track.current,group=original.current;
  if(!home||!rail||!group)return;
  const measure=()=>{
   const {paddingLeft,paddingRight}=getComputedStyle(rail);
   setOverflow(group.getBoundingClientRect().width>rail.clientWidth-parseFloat(paddingLeft)-parseFloat(paddingRight));
  };
  measure();
  if(typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(measure);
  observer.observe(rail);
  observer.observe(group);
  return()=>observer.disconnect();
 },[home]);
 const autoScroll=useCarouselAutoScroll(track,categories.length+1,!home||!overflow,'loop-right');
 const CategoryLink=home?HomeFilterLink:Link;
 const links=(copy:boolean)=>[null,...categories].map(category=>{
  const slug=category?.slug,selected=query?.category===slug;
  const patch={category:slug,page:1};
  const href=query?(home?homeAuctionHref(query,patch):auctionBrowseHref(query,patch)):slug?`/categories/${encodeURIComponent(slug)}`:'/';
  return <CategoryLink key={slug??'/'} className={selected?styles.allCategory:undefined} aria-current={selected&&!copy?'page':undefined} tabIndex={copy?-1:undefined} href={href}>
   {category?<MiniCategoryName slug={category.slug} name={category.name} nameAm={category.nameAm}/>:<MiniPhrase en="All" am="ሁሉም"/>}
  </CategoryLink>;
 });
 return <nav ref={track} className={styles.categories} aria-label="Auction categories">
  <div ref={original} className={styles.categoryGroup}>{links(false)}</div>
  {home&&overflow&&autoScroll&&<div className={styles.categoryGroup} aria-hidden="true" onPointerDown={event=>event.preventDefault()}>{links(true)}</div>}
 </nav>;
}
