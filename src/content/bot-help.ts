import {V5_MAX_BID_NUMBER,V5_MAX_DISTINCT_BIDS} from '@/modules/auctions/rules';

export const botHelp={
 en:`Choose a number from 1.00 to ${V5_MAX_BID_NUMBER} in 0.01 steps. Your number is not money: only the displayed submission fee is charged for an accepted bid. Choose up to ${V5_MAX_DISTINCT_BIDS} different numbers per auction. Consecutive numbers are allowed.

The lowest unique eligible accepted number wins. At least two eligible participants are required. With fewer than two, or no unique number, the auction is cancelled. A repeated number never wins.

On cancellation, actual paid fees return automatically to your LowWin wallet. Cash returns as cash; bonus returns as bonus with its original expiry. Check Transactions for completed refunds. Original receipts and completed historical results keep their original rules. Use /start to open LowWin.`,
 am:`ከ1.00 እስከ ${V5_MAX_BID_NUMBER} በ0.01 ልዩነት ቁጥር ይምረጡ። ቁጥርዎ ገንዘብ አይደለም፤ ጨረታው ሲቀበል የታየው የማቅረቢያ ክፍያ ብቻ ይከፈላል። በአንድ ጨረታ እስከ ${V5_MAX_DISTINCT_BIDS} የተለያዩ ቁጥሮችን ይምረጡ። ተከታታይ ቁጥሮች ይፈቀዳሉ።

ዝቅተኛው ብቸኛ ብቁ የተቀበለ ቁጥር ያሸንፋል። ቢያንስ ሁለት ብቁ ተሳታፊዎች ያስፈልጋሉ። ከሁለት በታች ከሆኑ ወይም ብቸኛ ቁጥር ከሌለ ጨረታው ይሰረዛል። የተደገመ ቁጥር መቼም አያሸንፍም።

ጨረታ ሲሰረዝ፣ በእውነት የተከፈሉ ክፍያዎች በራስ ሰር ወደ ሎውዊን ዋሌትዎ ይመለሳሉ። ጥሬ ገንዘብ እንደ ጥሬ ገንዘብ፣ ጉርሻ በቀድሞው የማብቂያ ጊዜ እንደ ጉርሻ ይመለሳል። የተጠናቀቁ ተመላሾችን በግብይቶች ይመልከቱ። የመጀመሪያ ደረሰኞችና የተጠናቀቁ ታሪካዊ ውጤቶች የቀድሞ ደንቦቻቸውን ይጠብቃሉ። /start በመጠቀም ይክፈቱ።`,
} as const;
