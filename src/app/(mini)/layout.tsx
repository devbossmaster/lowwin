import {headers} from 'next/headers';
import {Suspense} from 'react';
import {MiniIntroduction} from '@/components/mini-introduction';
import {AppShell} from '@/components/app-shell';
import {MiniNoticeProvider} from '@/components/mini-notice';
import {assertLocalIdentitySurface} from '@/modules/auth/local-identity';
import {stagingDemoEnabled} from '@/modules/auctions/staging-demo';
import {TIKTOK_BROWSER_GUIDE_HEADER} from '@/lib/tiktok-browser-guide';
export default async function MiniLayout({children}:{children:React.ReactNode}){
  const request=await headers();
  if(request.get(TIKTOK_BROWSER_GUIDE_HEADER)==='1')return children;
  let devEnabled=false;try{assertLocalIdentitySurface(new Headers(request));devEnabled=true}catch{}
  return <MiniNoticeProvider><AppShell requireLaunch={!devEnabled} demoProductImage={stagingDemoEnabled()}>{children}</AppShell><Suspense fallback={null}><MiniIntroduction/></Suspense></MiniNoticeProvider>;
}
