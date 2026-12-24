// Free quick-copy prompt for ymd_summary_v2 (AUDIT_BLUEPRINT §2.6 steps 2–3).
// The user pastes this into a Gemini GEM / web chat under their own subscription and pastes the
// JSON back. Building the prompt is local string work — it never calls a model.
import { DOMAIN_TEMPLATES } from './templates.js';
import {
  BOTTOM_LINE_MAX_CHARS, STRATEGY_MAX_MINUTES, SUMMARY_DOMAIN_LABELS, SUMMARY_DOMAINS, SUMMARY_V2_SCHEMA, TOP3_MAX_ITEMS,
} from './schema.js';

const MARKER_INTERVAL_SECONDS = 30;

// Skill-trigger line put at the very top of any text copied for the main summarizer GEM.
export const SUMMARY_V2_SKILL_PREFIX = 'הפעל את מסכם-סרטונים-ראשי:';

// Prepends the skill line + a blank line. Idempotent: text that already starts with it is returned as-is.
export function withSummaryV2SkillPrefix(text) {
  const body = String(text ?? '');
  return body.startsWith(SUMMARY_V2_SKILL_PREFIX) ? body : `${SUMMARY_V2_SKILL_PREFIX}\n\n${body}`;
}

export function formatClock(totalSeconds) {
  const whole = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Transcript text with a [mm:ss] marker roughly every 30 seconds, so the model can cite real times.
 * @returns {{ text: string, hasMarkers: boolean }}
 */
export function buildTimestampedTranscript(segments, { intervalSeconds = MARKER_INTERVAL_SECONDS } = {}) {
  const usable = (Array.isArray(segments) ? segments : [])
    .map((segment) => ({
      start: Number(segment?.startSeconds ?? segment?.start),
      text: String(segment?.text || '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((segment) => Number.isFinite(segment.start) && segment.start >= 0 && segment.text)
    .sort((a, b) => a.start - b.start);
  if (usable.length === 0) return { text: '', hasMarkers: false };

  const lines = [];
  let current = null;
  for (const segment of usable) {
    if (!current || segment.start - current.start >= intervalSeconds) {
      current = { start: segment.start, parts: [] };
      lines.push(current);
    }
    current.parts.push(segment.text);
  }
  return {
    text: lines.map((line) => `[${formatClock(line.start)}] ${line.parts.join(' ')}`).join('\n'),
    hasMarkers: true,
  };
}

function buildEnvelopeSkeleton(domain, videoId) {
  return {
    schema: SUMMARY_V2_SCHEMA,
    domain,
    videoId,
    lang: 'he',
    scan: {
      bottomLine: `משפט אחד, עד ${BOTTOM_LINE_MAX_CHARS} תווים — מה הסרטון אומר בפועל`,
      verdict: 'act | watch | learn | skip',
      verdictReason: 'למה — משפט אחד',
      confidence: 3,
      top3: [{ text: 'פעולה קונקרטית שאפשר לבצע', t: 754, quote: 'ציטוט קצר מהתמלול' }],
      whoFor: 'למי זה רלוונטי — שורה אחת',
      timeSensitivity: { kind: 'evergreen | dated', validUntilUtc: null },
    },
    overview: ['פסקה קצרה — מה נאמר בתחילת הסרטון', 'פסקה קצרה — ההמשך, לפי סדר הסרטון'],
    domainBlock: DOMAIN_TEMPLATES[domain].skeleton,
    chapters: [{ title: 'כותרת תוכן (לא "פרק 3")', t: 0, gist: 'שורה אחת', points: ['נקודה שנאמרה בפרק', 'נקודה נוספת'] }],
    ruleCandidates: [{ kind: 'rule | checklist | mistake | pattern', if: 'תנאי', then: 'פעולה', t: 1200, quote: 'ציטוט קצר' }],
    quotes: [{ text: 'ציטוט חשוב', t: 300 }],
    strategyDetected: { hasStrategy: true, minutes: ['12:34'], note: 'שורה אחת — איזו שיטה המנטור מציג' },
    notCovered: ['שאלה שהסרטון לא עונה עליה'],
  };
}

/**
 * @param {{ video?: object, videoId: string, domain: string, segments?: object[], transcriptText?: string }} input
 * @returns {{ prompt: string, hasTimestamps: boolean, transcriptChars: number }}
 */
export function buildSummaryV2Prompt({ video = {}, videoId, domain, segments = [], transcriptText = '' }) {
  const safeDomain = SUMMARY_DOMAINS.includes(domain) ? domain : 'general';
  const template = DOMAIN_TEMPLATES[safeDomain];
  const timed = buildTimestampedTranscript(segments);
  const transcript = timed.hasMarkers ? timed.text : String(transcriptText || '').trim();

  const timeRules = timed.hasMarkers
    ? [
      'כל שדה t הוא מספר שניות מתחילת הסרטון, נגזר מסימון ה-[mm:ss] שלפני המשפט בתמלול (למשל [12:34] → 754).',
      'לכל פריט עם t צרף quote: עד 12 מילים, מועתקות מילה במילה מהתמלול באותו אזור. בלי ציטוט — השמט את t.',
    ]
    : ['בתמלול אין סימוני זמן — אל תכלול את השדה t באף פריט ואל תמציא זמנים.'];

  const lines = [
    'אתה מסכם סרטון YouTube עבור משתמש שרוצה החלטות ולא מלאי של נקודות.',
    `תחום הסרטון: ${SUMMARY_DOMAIN_LABELS[safeDomain]} (${safeDomain}).`,
    '',
    'כללי פלט — חובה:',
    '1. החזר אובייקט JSON אחד בלבד, בלי טקסט לפניו או אחריו ובלי גדרות קוד.',
    '2. כתוב בעברית. טיקרים, שמות כלים, פקודות וקוד נשארים באנגלית.',
    '3. שדה שאין לו תוכן אמיתי מהתמלול — השמט אותו לגמרי. אסור לכתוב "לא צוין בתמלול", "לא זמין", "N/A" או כל מילוי דומה.',
    `4. scan.bottomLine — משפט אחד, עד ${BOTTOM_LINE_MAX_CHARS} תווים: מה הסרטון אומר בפועל, לא "הסרטון עוסק ב…".`,
    '5. scan.verdict — אחד מ: act (יש מה לעשות עכשיו), watch (לעקוב אחרי התפתחות), learn (ידע לשמירה), skip (לא שווה את הזמן).',
    '6. scan.confidence — מספר שלם 1–5: עד כמה הטענות בסרטון מבוססות ומפורשות.',
    `7. scan.top3 — עד ${TOP3_MAX_ITEMS} פעולות קונקרטיות שאפשר לבצע, כל אחת מתחילה בפועל. לא תובנות כלליות.`,
    ...timeRules.map((rule, index) => `${8 + index}. ${rule}`),
    `${8 + timeRules.length}. בלי כפילויות: אותו רעיון לא מופיע פעמיים בניסוחים שונים.`,
    `${9 + timeRules.length}. videoId חייב להיות בדיוק "${videoId}".`,
    // Optional flag so the user learns from the regular summary that a strategy is worth exporting to XMI.
    `${10 + timeRules.length}. strategyDetected — רשות. hasStrategy: true רק אם המנטור מציג שיטת מסחר מוגדרת (כניסה, סטופ, יעד או תנאי מדיד). ${
      timed.hasMarkers
        ? `minutes — עד ${STRATEGY_MAX_MINUTES} דקות בפורמט mm:ss שבהן השיטה מוסברת, מסימוני ה-[mm:ss] בתמלול. `
        : 'בתמלול אין סימוני זמן — אל תכלול minutes. '
    }note — שורה אחת. אין שיטה כזו בסרטון — השמט את strategyDetected לגמרי.`,
    // Optional depth layer: it adds detail under the scan fields and never replaces them.
    `${11 + timeRules.length}. overview — רשות. 3–5 פסקאות קצרות (2–3 משפטים כל אחת) שמספרות מה נאמר בסרטון, לפי סדר הסרטון. זו שכבת עומק: היא לא מחליפה את scan ולא חוזרת על bottomLine.`,
    `${12 + timeRules.length}. chapters[].points — רשות. 2–5 נקודות קצרות לכל פרק: מה נאמר בו בפועל (טענה, נתון או דוגמה). אין תוכן אמיתי — השמט את points.`,
    '',
    `כללים לתחום ${SUMMARY_DOMAIN_LABELS[safeDomain]}:`,
    ...template.rules.map((rule) => `- ${rule}`),
    '',
    'מבנה ה-JSON (הערכים הם הסבר ודוגמה — החלף אותם בתוכן אמיתי; "a | b" פירושו לבחור ערך אחד):',
    JSON.stringify(buildEnvelopeSkeleton(safeDomain, videoId), null, 2),
    '',
    'פרטי הסרטון:',
    `כותרת: ${video?.title || '(ללא כותרת)'}`,
    `ערוץ: ${video?.channelTitle || video?.channelName || '(לא ידוע)'}`,
    `videoId: ${videoId}`,
    '',
    timed.hasMarkers ? 'תמלול (עם סימוני זמן):' : 'תמלול (בלי סימוני זמן):',
    transcript,
  ];

  return { prompt: lines.join('\n'), hasTimestamps: timed.hasMarkers, transcriptChars: transcript.length };
}
