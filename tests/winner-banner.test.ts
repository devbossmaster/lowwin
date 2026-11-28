import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import type {CatalogAuction} from '../src/modules/auctions/catalog';
import {MiniLocaleProvider} from '../src/components/mini-locale';
import {WinnerBanner,winnerBannerData} from '../src/components/winner-banner';
import {WinnerCards} from '../src/components/winner-cards';

const photo='/api/media/6eef552c-6db2-4bc8-8dd4-c9c93bbab301';
function auction(change:Record<string,unknown>={}):CatalogAuction{return {
 code:'42',status:'closed',isDemo:false,
 product:{title:'Rugass 20,000 mAh power bank',titleAm:'ሩጋስ 20,000 mAh ፓወር ባንክ',images:[{path:'/images/lowwin-demo-headphones.webp'}]},
 terms:{ruleVersion:'lowest-unique-v4'},
 result:{source:'SETTLED',outcome:'WINNER',winningPoints:'0.54',winnerPhoneMasked:'***5294',winnerDisplay:null},
 ...change,
} as unknown as CatalogAuction}
const render=(item:CatalogAuction,language:'en'|'am'='en')=>renderToStaticMarkup(createElement(MiniLocaleProvider,{initialLanguage:language,children:createElement(WinnerBanner,{auction:item})}));

describe('authoritative winner announcement banner',()=>{
 it('prioritizes the first full-page banner, starts the second eagerly and defers lower results',()=>{
  const items=['41','42','43'].map(code=>auction({code,result:{...auction().result,publishedAt:'2026-11-24T10:00:00Z',winnerBannerPath:photo}}));
  const html=renderToStaticMarkup(createElement(WinnerCards,{items}));
  const images=html.match(/<img\b[^>]*>/g)??[];
  expect(images).toHaveLength(3);
  expect(images[0]).toContain('fetchPriority="high"');expect(images[0]).toContain('loading="eager"');
  expect(images[1]).toContain('loading="eager"');expect(images[1]).not.toContain('fetchPriority="high"');
  expect(images[2]).toContain('loading="lazy"');
  for(const image of images){expect(image).toContain('calc(100vw - 32px)');expect(image).toContain('scope=winner')}
 });
 it('announces a real settled V4 winning number without presenting it as a currency charge',()=>{
  const html=render(auction());expect(html).toContain('Winning number');expect(html).toContain('0.54');expect(html).not.toContain('ETB');expect(html).toContain('alt="Rugass 20,000 mAh power bank"');expect(html).not.toContain('>Rugass 20,000 mAh power bank<');expect(html).not.toContain('***5294');expect(html).toContain('data-photo="product"');
 });
 it('retains monetary labels for the auction’s frozen legacy rule',()=>{
  const item=auction({terms:{ruleVersion:'lowest-unique-v3'}}),html=render(item);
  expect(html).toContain('Winning amount');expect(html).toContain('ETB 0.54');expect(html).not.toContain('Winning number');
 });
 it('does not announce pending, cancelled, non-winning or illustrative outcomes',()=>{
  const item=auction();
  for(const change of [{status:'live'},{status:'closing'},{result:null},{result:{...item.result,outcome:'NO_WINNER'}},{result:{...item.result,source:'ILLUSTRATIVE'}},{isDemo:true}])expect(render(auction(change))).toBe('');
 });
 it('does not invent a winning value when the saved result is absent or malformed',()=>{
  for(const winningPoints of [null,'0.00','-1.00','not a number'])expect(winnerBannerData(auction({result:{...auction().result,winningPoints}}))).toBeNull();
 });
 it('replaces only the image with the server-approved photograph and retains the recorded result',()=>{
  const item=auction({result:{...auction().result,winnerPhotoPath:photo}}),before=structuredClone(item),html=render(item);
  expect(html).toContain(`src="${photo}?v=1&amp;rendition=image-920&amp;scope=winner"`);expect(html).toContain('data-photo="winner"');expect(html).toContain('Winner photograph for Rugass');expect(html).toContain('0.54');expect(item).toEqual(before);
 });
 it('falls back to the product when photo metadata is missing, removed or an unsafe URL',()=>{
  for(const winnerPhotoPath of [null,undefined,'https://other.example/person.jpg','/api/media/../../private','/images/unapproved-person.png']){
   const data=winnerBannerData(auction({result:{...auction().result,winnerPhotoPath}}));
   expect(data?.photo).toBeNull();expect(data?.image).toBe('/images/lowwin-demo-headphones.webp');
  }
 });
 it('uses an approved complete banner as-is without reinterpreting it as a portrait',()=>{
  const item=auction({result:{...auction().result,winnerPhotoPath:photo,winnerBannerPath:'/api/media/155a36cf-cf33-4415-b45d-809e06b5c96b'}}),html=render(item);
  expect(html).toContain('data-photo="banner"');expect(html).toContain('src="/api/media/155a36cf-cf33-4415-b45d-809e06b5c96b?v=1&amp;rendition=image-920&amp;scope=winner"');expect(html).not.toContain(photo);expect(html).not.toContain('Winning number');
 });
 it('uses localized product and result wording while preserving the same winning value',()=>{
  const html=render(auction(),'am');expect(html).toContain('አሸናፊ');expect(html).toContain('ሩጋስ');expect(html).toContain('ያሸነፈው ቁጥር');expect(html).toContain('0.54');
  expect(winnerBannerData(auction({product:{...auction().product,titleAm:'  '}}),true)?.title).toBe('Rugass 20,000 mAh power bank');
 });
 it('does not infer or expose a personal name or identifier from additional result fields',()=>{
  const html=render(auction({result:{...auction().result,winnerDisplay:'Private legal name',winnerUserId:'private-user-id',winnerPhoneMasked:null}}));
  expect(html).not.toContain('Private legal name');expect(html).not.toContain('private-user-id');expect(html).not.toContain('#42');
 });
});
