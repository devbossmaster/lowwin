import {Suspense} from 'react';
import {WinnersClientList,WinnersListLoading} from '@/components/winners-client-list';
import {WinnersPageConfetti} from '@/components/winners-page-confetti';
import styles from '@/components/account-pages.module.css';
export default function Winners(){
 return <section className={styles.page} data-winners-page>
  <WinnersPageConfetti/>
  <Suspense fallback={<WinnersListLoading/>}><WinnersClientList/></Suspense>
 </section>;
}
