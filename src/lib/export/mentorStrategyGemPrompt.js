// Ready-to-copy Gemini Gem prompt for `ymd_mentor_strategy_v1`.
// The prompt is GENERATED from the same constants the validator uses (limits, signal catalog,
// market symbols), so the instructions the Gem gets can never drift from what the app accepts.
// Pure text building: no network, no AI call — the user copies the prompt into the Gem by hand.
import { MENTOR_STRATEGY_SCHEMA } from './mentorStrategy.js';
import { XMI_BRAIN_LIMITS, XMI_MARKET_SYMBOLS, XMI_SIGNALS } from './xmiSignalCatalog.js';

const VIDEO_ID_PLACEHOLDER = 'VIDEO_ID';
const MENTOR_PLACEHOLDER = 'שם המנטור';
// Placeholders, not real tickers: a Gem tends to copy a realistic example value into its answer.
const SYMBOL_PLACEHOLDER = 'TICKER';
const SECTOR_PLACEHOLDER = 'ETF';

// What `symbol` means for each kind of signal, in the words the Gem reads.
const SYMBOL_HINT = Object.freeze({
  market: 'חובה symbol מסימולי השוק',
  ticker: 'symbol של מניה, או בלי symbol כשהכלל נכון לכל מניה',
  'ticker?': 'symbol של מניה — רשות; בלי symbol האות סופר את כל השוק',
  text: `חובה symbol: שם קצר, עד ${XMI_BRAIN_LIMITS.conditionText} תווים`,
});

/**
 * The output skeleton shown to the Gem. It is itself a valid document (checked by the QA script).
 * `t` is left out on purpose: it is written only from a [mm:ss] marker in the transcript.
 */
export function mentorStrategyPromptSkeleton({ videoId = '', mentor = '' } = {}) {
  return {
    schema: MENTOR_STRATEGY_SCHEMA,
    videoId: videoId || VIDEO_ID_PLACEHOLDER,
    mentor: mentor || MENTOR_PLACEHOLDER,
    strategies: [{
      title: 'שם קצר לאסטרטגיה',
      direction: 'bullish',
      timeframe: 'טווח הזמן של העסקה',
      plain: 'האסטרטגיה במשפט או שניים, בשפה פשוטה',
      entry: 'תנאי הכניסה',
      stop: 'היכן הסטופ',
      target: 'היעד',
      indicators: ['שם אינדיקטור'],
      macro: 'מצב השוק שבו האסטרטגיה תקפה',
      symbols: [SYMBOL_PLACEHOLDER],
      sectors: [SECTOR_PLACEHOLDER],
      conditions: [{ signal: 'stg.rvol', op: '>=', value: 150 }],
      quote: 'ציטוט קצר ומדויק מהתמלול',
    }],
  };
}

function signalLine(key, def) {
  let kind = 'true / false';
  if (def.type === 'number') kind = def.unit ? `מספר, ${def.unit}` : 'מספר';
  else if (def.type === 'enum') kind = `אחד מ: ${def.values.join(' / ')}`;
  const hint = SYMBOL_HINT[def.need] ? ` · ${SYMBOL_HINT[def.need]}` : '';
  return `- ${key} — ${def.he} (${kind})${hint}`;
}

/**
 * @param {{ videoId?: string, mentor?: string }} [video] the selected video; placeholders when empty
 * @returns {string} the full Hebrew prompt, ready to paste into a Gemini Gem
 */
export function buildMentorStrategyGemPrompt(video = {}) {
  const limits = XMI_BRAIN_LIMITS;
  return [
    'אתה מחלץ אסטרטגיות מסחר מתמלול של סרטון מנטור, והופך כל אסטרטגיה לאובייקט JSON שטוח בעברית.',
    'הפלט שלך מיובא אחר כך למערכת של כללי מסחר, ולכן הוא חייב לעמוד בדיוק במבנה ובמגבלות שלמטה.',
    'החזר JSON תקין אחד בלבד — בלי טקסט לפניו או אחריו, בלי הסברים ובלי הערות.',
    '',
    'מבנה הפלט:',
    JSON.stringify(mentorStrategyPromptSkeleton(video), null, 2),
    `הערכים במבנה מראים את הצורה בלבד: ${SYMBOL_PLACEHOLDER} ו-${SECTOR_PLACEHOLDER} אינם סימולים אמיתיים, והתנאי stg.rvol הוא דוגמה. אל תעתיק אף ערך מהמבנה לפלט — כתוב רק מה שנאמר בתמלול, או השמט את השדה.`,
    '',
    'השדות של כל אסטרטגיה:',
    `- "title" — חובה. שם קצר, עד ${limits.title} תווים.`,
    '- "direction" — חובה. אחד מ: bullish (שורי) / bearish (דובי) / caution (זהירות).',
    '- "plain" — חובה. האסטרטגיה בשפה פשוטה.',
    '- "timeframe", "entry", "stop", "target", "macro" — טקסט קצר. רשות.',
    '- "indicators" — רשימת שמות האינדיקטורים שהמנטור משתמש בהם. רשות.',
    `- "symbols" — עד ${limits.linkedSymbols} סימולי מניות באותיות לטיניות (NVDA, BRK.B). רשות.`,
    `- "sectors" — עד ${limits.linkedSectors} סימולי ETF של סקטורים (SMH, XLK): סימול, לא שם בעברית. רשות.`,
    `- "conditions" — עד ${limits.conditions} תנאים מדידים (ההסבר למטה). רשות.`,
    '- "match" — "all" (כל התנאים, ברירת המחדל) או "any" (מספיק תנאי אחד). רשות.',
    '- "t" — השנייה בסרטון שבה האסטרטגיה מוסברת, מספר שלם. רשות, ורק לפי סימון זמן בתמלול (כלל 5).',
    `- "quote" — ציטוט מהתמלול, עד ${limits.originQuote} תווים. רשות.`,
    '',
    'כללים מחייבים:',
    '1. כתוב רק מה שנאמר בתמלול. שדה שלא נאמר — השמט אותו. אסור לכתוב "לא צוין בתמלול" או "לא נאמר בסרטון", ואסור להמציא מספרים, רמות או סימולים.',
    `2. כתוב קצר: הטקסטים של plain, entry, stop, target, timeframe, indicators ו-macro מתחברים להערה אחת, והיא מוגבלת ל-${limits.playbookNote} תווים בסך הכול. טקסט ארוך מדי נדחה — הוא לא נחתך.`,
    '3. אסטרטגיה אחת לכל שיטה שהמנטור מציג. אל תפצל שיטה אחת לכמה אסטרטגיות, ואל תאחד שתי שיטות שונות.',
    '4. אם המנטור לא מציג שיטת מסחר מוגדרת (כניסה, סטופ, יעד או תנאי מדיד) — החזר "strategies": [] ואל תמציא אסטרטגיה. סקירת שוק, חדשות או דעה כללית אינן אסטרטגיה.',
    '5. כתוב "t" רק כשבתמלול מופיע סימון זמן [mm:ss] לפני המשפט שבו האסטרטגיה מוסברת, והמר אותו לשניות (לדוגמה: [12:34] הוא 754). אין סימוני זמן בתמלול — השמט את "t". אסור לנחש או להעריך זמן.',
    `6. "mentor" — עד ${limits.originMentor} תווים. את "videoId" העתק בדיוק כפי שהוא מופיע במבנה הפלט.`,
    '',
    'תנאים מדידים ("conditions"):',
    '7. הוסף תנאי רק כשהמנטור נתן סף מספרי או מצב מוגדר שמתאים בדיוק לאחד האותות ברשימה הסגורה שלמטה. אם אין התאמה — אל תוסיף תנאי. אסטרטגיה בלי "conditions" תקינה לגמרי: היא מיובאת ככלל שיטה.',
    '8. מבנה של תנאי: { "signal": "…", "op": "…", "value": … }, ולפי הצורך גם "symbol" או "value2".',
    '9. אופרטורים: לאות מספרי — < , <= , > , >= , == , != , between (עם "value" ועם "value2"). לאות עם ערכים קבועים — == או != בלבד. לאות true / false — == בלבד.',
    '10. "value" של אות מספרי הוא מספר ולא טקסט: 150 ולא "150".',
    '11. stg.rvol נמדד באחוזים מממוצע הנפח של 20 יום: 150 פירושו פי 1.5, ו-200 פירושו פי 2. אל תכתוב 1.5 או 2 — ערך קטן מ-10 נדחה.',
    '12. אות של מניה (stg.*, board.*, brief.focus): כתוב "symbol" רק כשהמנטור דיבר על מניה מסוימת. כשהכלל נכון לכל מניה — השמט את "symbol", והתנאי ייבדק מול המניה שנבחרה.',
    `13. אותות mkt.* דורשים "symbol" מתוך הרשימה הזאת בלבד: ${XMI_MARKET_SYMBOLS.join(', ')}.`,
    '14. brief.sector: ה-"symbol" הוא שם הסקטור בעברית, כפי שהוא נכתב בסיכום היומי של XMI (למשל "אנרגיה" או "שבבים") — לא סימול ETF כמו SMH. סימולי ETF שייכים רק לשדה "sectors" ולאותות mkt.*.',
    '15. אותות tech.*, sm.* ו-board.* נמדדים מהפיד ומלוח הדירוג של XMI: הם סופרים ידיעות ואזכורים, ולא מזהים תבנית בגרף. פריצה שהמנטור מראה בגרף אינה tech.breakout — תאר אותה ב-"entry" ואל תוסיף עליה תנאי.',
    '',
    'רשימת האותות הסגורה — אסור להשתמש באות שאינו מופיע כאן:',
    ...Object.entries(XMI_SIGNALS).map(([key, def]) => signalLine(key, def)),
  ].join('\n');
}

// What the Gem picker modal copies when "צרף פרומפט אסטרטגיה ל-XMI" is on:
// the strategy prompt, a separator, then the transcript.
export function buildMentorStrategyGemPayload({ videoId = '', mentor = '', transcript = '' } = {}) {
  return `${buildMentorStrategyGemPrompt({ videoId, mentor })}\n\n---\nתמלול הסרטון:\n${transcript}`;
}
