import type {CSSProperties} from 'react';
import styles from './winners-page-confetti.module.css';

const positions=[7,21,36,52,68,83,96] as const;

/** A sparse, transparent rain layer that never intercepts page interaction. */
export function WinnersPageConfetti(){
 return <div className={styles.layer} aria-hidden="true" data-winners-confetti>
  {positions.map((left,index)=><span key={left} style={{
   '--confetti-left':left+'%',
   '--confetti-delay':(-index*.9)+'s',
  } as CSSProperties}/>)}
 </div>;
}
