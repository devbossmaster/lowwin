import { LOWWIN_ICON_SRC } from '@/lib/brand';
import styles from './tiktok-browser-guide.module.css';

export function TikTokBrowserGuide() {
  return (
    <main id="main" className={styles.guide} aria-labelledby="tiktok-guide-title">
      <div className={styles.pointer} aria-hidden="true">
        <span className={styles.arrow} />
      </div>

      <section className={styles.content}>
        <img className={styles.logo} src={LOWWIN_ICON_SRC} width={64} height={64} alt="LowWin" />
        <h1 id="tiktok-guide-title"><bdi lang="en">LowWin</bdi>ን ከቲክቶክ ውጭ ይክፈቱ</h1>
        <ol className={styles.steps} role="list">
          <li>
            <span>ከላይ በቀኝ ያለውን <strong className={styles.dots} aria-hidden="true">•••</strong> የሦስት ነጥብ ምናሌ ይጫኑ።</span>
          </li>
          <li>
            <span><strong lang="en">Open in browser</strong> የሚለውን ይምረጡ።</span>
          </li>
        </ol>
        <p className={styles.note}>
          በአንዳንድ ስልኮች <span lang="en">Open in Safari</span> ወይም <span lang="en">Open in Chrome</span> ሊል ይችላል።
        </p>
      </section>
    </main>
  );
}
