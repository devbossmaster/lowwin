import type {CSSProperties} from 'react';
import styles from './winners-page-confetti.module.css';

// Independent starting phases and speeds prevent the pieces lining up.
const pieces = [
 [5, -2.1, 8.4, 18], [12, -6.3, 9.7, -24], [20, -1.4, 6.8, 30],
 [25, -7.6, 10.4, 17], [33, -1.9, 9.2, -20], [38, -4.5, 8.6, 23],
 [46, -2.8, 7.4, -19], [53, -8.4, 11.1, 29], [60, -5.9, 7.6, -25],
 [64, -.8, 9.4, 34], [72, -4.8, 10.3, -18], [80, -3.2, 8.1, 22],
 [86, -5.9, 7.3, -31], [93, -2.3, 9.9, -16], [97, -6.8, 10.8, -26],
] as const;

/** A lightweight, opaque rain layer that never intercepts page interaction. */
export function WinnersPageConfetti(){
 return <div className={styles.layer} aria-hidden="true" data-winners-confetti>
  {pieces.map(([left,delay,duration,drift])=><span key={left} style={{
   '--confetti-left':left+'%',
   '--confetti-delay':delay+'s',
   '--confetti-duration':duration+'s',
   '--confetti-drift':drift+'px',
  } as CSSProperties}/>)}
 </div>;
}
