import type {CSSProperties} from 'react';
import styles from './winners-page-confetti.module.css';

const positions=[4,11,18,25,32,39,46,53,60,67,74,81,88,94,98] as const;

/** A lightweight, opaque rain layer that never intercepts page interaction. */
export function WinnersPageConfetti(){
 return <div className={styles.layer} aria-hidden="true" data-winners-confetti>
  {positions.map((left,index)=><span key={left} style={{
   '--confetti-left':left+'%',
   '--confetti-delay':(-index*(8/positions.length))+'s',
  } as CSSProperties}/>)}
 </div>;
}
