// The four domain templates of ymd_summary_v2 (AUDIT_BLUEPRINT §2.4).
// One definition drives both sides: the JSON skeleton + rules sent to the model,
// and the sections the UI renders. A section with no data is never rendered.

export const ENUM_LABELS = Object.freeze({
  bias: { bullish: 'שורי', bearish: 'דובי', neutral: 'ניטרלי' },
  timeframe: { intraday: 'תוך-יומי', swing: 'סווינג', position: 'פוזיציה' },
  levelType: { support: 'תמיכה', resistance: 'התנגדות', trigger: 'טריגר', stop: 'סטופ', target: 'יעד' },
  effort: { low: 'נמוך', med: 'בינוני', high: 'גבוה' },
});

// Column types: text | num (tabular-nums, LTR) | time (▶ link) | enum | code (LTR mono) | date (Israel time)
const col = (key, label, type = 'text', extra = {}) => ({ key, label, type, ...extra });

const REGIME_SECTION = { key: 'regime', label: 'משטר שוק', type: 'regime' };

export const DOMAIN_TEMPLATES = Object.freeze({
  markets_technical: {
    skeleton: {
      regime: { value: 'Risk-On | Risk-Off | Mixed', why: 'למה — משפט אחד' },
      tickers: [{ symbol: 'NVDA', bias: 'bullish | bearish | neutral', timeframe: 'intraday | swing | position', note: 'משפט או שניים — מה הדובר אמר על הנכס', t: 754 }],
      levels: [{ symbol: 'NVDA', type: 'support | resistance | trigger | stop | target', price: 132.5, condition: 'סגירה מעל', t: 754 }],
      setups: [{ symbol: 'NVDA', pattern: 'שם התבנית', entry: 133, stop: 128, target: 145, invalidation: 'מתי הרעיון מתבטל', rr: 2.4, t: 800 }],
      indicators: [{ name: 'RSI', reading: '72', implication: 'מה זה אומר' }],
      bullCase: [{ text: 'נימוק שורי', t: 300 }],
      bearCase: [{ text: 'נימוק דובי', t: 420 }],
      riskNotes: [{ text: 'סיכון שהדובר מזהיר ממנו', t: 900 }],
      validUntilUtc: '2026-12-05T21:00:00Z',
    },
    rules: [
      'ב-levels וב-setups מחירים הם מספרים בלבד — לא "בסביבות" ולא טווח מילולי.',
      // Softened: a ticker with no explicit invalidation is kept out of setups but is NOT dropped from the summary.
      'כל setup חייב לכלול invalidation (מתי הרעיון מתבטל). טיקר בלי invalidation מפורש לא נכנס ל-setups אבל גם לא מושמט: המחירים שנאמרו עליו נרשמים ב-levels, ומה שהדובר אמר עליו ב-tickers[].note.',
      'tickers[].note — רשות: משפט או שניים שמסכמים מה הדובר אמר על הנכס. רק מה שנאמר בפועל.',
      'אסור ניסוחים גנריים ("השוק תנודתי", "צריך להיזהר") — רק מה שהדובר אמר בפועל על נכס מסוים.',
      'symbol הוא טיקר באנגלית (NVDA, SPY, BTC).',
      'validUntilUtc — עד מתי הרמות וה-setups רלוונטיים, רק אם הדובר ציין אופק זמן.',
    ],
    sections: [
      REGIME_SECTION,
      { key: 'tickers', label: 'מניות ונכסים', type: 'table', columns: [
        col('symbol', 'סימול', 'code'), col('bias', 'כיוון', 'enum', { enumKey: 'bias' }),
        col('timeframe', 'טווח', 'enum', { enumKey: 'timeframe' }), col('note', 'מה נאמר'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'levels', label: 'רמות מחיר', type: 'table', columns: [
        col('symbol', 'סימול', 'code'), col('type', 'סוג', 'enum', { enumKey: 'levelType' }),
        col('price', 'מחיר', 'num'), col('condition', 'תנאי'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'setups', label: 'סטאפים — מתי נכנסים ומתי טועים', type: 'table', columns: [
        col('symbol', 'סימול', 'code'), col('pattern', 'תבנית'), col('entry', 'כניסה', 'num'),
        col('stop', 'סטופ', 'num'), col('target', 'יעד', 'num'), col('rr', 'R:R', 'num'),
        col('invalidation', 'מתי מתבטל'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'indicators', label: 'אינדיקטורים', type: 'table', columns: [
        col('name', 'אינדיקטור', 'code'), col('reading', 'קריאה', 'num'), col('implication', 'משמעות'),
      ] },
      { type: 'pair', label: 'תרחיש שורי מול דובי', left: { key: 'bullCase', label: 'התרחיש השורי', tone: 'positive' }, right: { key: 'bearCase', label: 'התרחיש הדובי', tone: 'negative' } },
      { key: 'riskNotes', label: 'אזהרות סיכון', type: 'list', tone: 'negative' },
    ],
  },

  macro: {
    skeleton: {
      thesis: 'התזה המאקרו של הדובר — משפט אחד',
      regime: { value: 'Risk-On | Risk-Off | Mixed', why: 'למה — משפט אחד' },
      drivers: [{ driver: 'ריבית | אינפלציה | תעסוקה | נזילות | גיאופוליטיקה', direction: 'עולה / יורדת / יציבה', evidence: 'הנתון או הטיעון', t: 240 }],
      indicators: [{ metric: 'CPI', value: '3.1%', expectation: '3.0%', implication: 'מה זה אומר', t: 360 }],
      calendar: [{ eventUtc: '2026-12-10T19:00:00Z', event: 'החלטת ריבית', whyItMatters: 'למה זה חשוב' }],
      assetImpact: [{ asset: 'מניות | אג״ח | דולר | זהב | נפט | סקטור', direction: 'חיובי / שלילי', horizon: 'שבועות / חודשים' }],
      scenarios: [{ if: 'אם יקרה X', then: 'אז צפוי Y', probabilityWord: 'סביר / אפשרי / לא סביר' }],
    },
    rules: [
      'thesis הוא עמדת הדובר, לא סיכום כללי של החדשות.',
      'ב-indicators — value ו-expectation כפי שנאמרו, עם יחידות (%, אלפים, נקודות בסיס).',
      'calendar — רק אירועים עתידיים שהדובר הזכיר במפורש; eventUtc בפורמט ISO ב-UTC.',
      'scenarios — רק תרחישים מותנים שהדובר ניסח ("אם… אז…").',
    ],
    sections: [
      { key: 'thesis', label: 'התזה', type: 'text' },
      REGIME_SECTION,
      { key: 'drivers', label: 'מניעים', type: 'table', columns: [
        col('driver', 'מניע'), col('direction', 'כיוון'), col('evidence', 'ראיה'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'indicators', label: 'נתוני מאקרו', type: 'table', columns: [
        col('metric', 'מדד', 'code'), col('value', 'בפועל', 'num'), col('expectation', 'צפי', 'num'),
        col('implication', 'משמעות'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'calendar', label: 'אירועים קרובים (שעון ישראל)', type: 'table', columns: [
        col('eventUtc', 'מועד', 'date'), col('event', 'אירוע'), col('whyItMatters', 'למה זה חשוב'),
      ] },
      { key: 'assetImpact', label: 'השפעה על נכסים', type: 'table', columns: [
        col('asset', 'נכס'), col('direction', 'כיוון'), col('horizon', 'אופק'),
      ] },
      { key: 'scenarios', label: 'תרחישים', type: 'table', columns: [
        col('if', 'אם'), col('then', 'אז'), col('probabilityWord', 'סבירות'),
      ] },
    ],
  },

  ai_dev: {
    skeleton: {
      problem: 'איזו בעיה הסרטון פותר — שורה אחת',
      stack: [{ tool: 'Claude Code', version: '2.1', role: 'מה התפקיד שלו בפתרון' }],
      steps: [{ order: 1, action: 'מה עושים', command: 'npm install …', t: 120 }],
      codeSnippets: [{ lang: 'js', code: 'const x = 1;', purpose: 'למה זה משמש', t: 300 }],
      principles: [{ if: 'מצב', then: 'כלל פיתוח' }],
      pitfalls: [{ mistake: 'טעות נפוצה', fix: 'איך נמנעים', t: 480 }],
      applyToMyApps: [{ idea: 'מה אפשר ליישם', targetProject: 'שם הפרויקט, אם הוזכר' }],
      freshness: { publishedAt: '2026-11-01', maybeOutdated: false, why: 'למה ייתכן שהתוכן התיישן' },
    },
    rules: [
      'steps הוא מתכון שאפשר לבצע לפי הסדר; command רק אם הוצגה או נאמרה פקודה ממשית.',
      'codeSnippets — רק קוד שנאמר או הוצג בפועל. לא להמציא קוד ולא להשלים חלקים חסרים.',
      'ב-stack לציין version רק אם נאמרה.',
      'freshness.maybeOutdated = true אם הסרטון מתייחס לגרסה, מחיר או מגבלה שעשויים להשתנות.',
    ],
    sections: [
      { key: 'problem', label: 'הבעיה שנפתרת', type: 'text' },
      { key: 'stack', label: 'כלים וטכנולוגיות', type: 'table', columns: [
        col('tool', 'כלי', 'code'), col('version', 'גרסה', 'num'), col('role', 'תפקיד'),
      ] },
      { key: 'steps', label: 'שלבי ביצוע', type: 'table', columns: [
        col('order', '#', 'num'), col('action', 'פעולה'), col('command', 'פקודה', 'code'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'codeSnippets', label: 'קטעי קוד', type: 'code' },
      { key: 'principles', label: 'עקרונות', type: 'table', columns: [col('if', 'אם'), col('then', 'אז')] },
      { key: 'pitfalls', label: 'מלכודות', type: 'table', tone: 'negative', columns: [
        col('mistake', 'טעות'), col('fix', 'תיקון'), col('t', 'בסרטון', 'time'),
      ] },
      { key: 'applyToMyApps', label: 'ליישום באפליקציות שלי', type: 'table', columns: [
        col('idea', 'רעיון'), col('targetProject', 'פרויקט'),
      ] },
      { key: 'freshness', label: 'עדכניות', type: 'freshness' },
    ],
  },

  general: {
    skeleton: {
      coreIdea: 'אם שכחתי את הסרטון — מה צריך להישאר',
      keyIdeas: [{ text: 'רעיון מרכזי', t: 200, quote: 'ציטוט קצר מהתמלול' }],
      frameworks: [{ name: 'שם המודל', components: ['רכיב 1', 'רכיב 2'] }],
      actions: [{ text: 'פעולה ליישום', effort: 'low | med | high' }],
      mistakes: [{ text: 'טעות שכדאי להימנע ממנה', t: 520 }],
      questionsToExplore: ['שאלת המשך'],
    },
    rules: [
      'keyIdeas — עד 5, כל אחד רעיון שונה (בלי חזרות בניסוח אחר).',
      'frameworks — רק מודלים או שיטות שהדובר הציג בשם או במבנה ברור.',
      'actions — פעולות שאפשר לבצע, לא המלצות כלליות.',
    ],
    sections: [
      { key: 'coreIdea', label: 'הרעיון המרכזי', type: 'text' },
      { key: 'keyIdeas', label: 'רעיונות מפתח', type: 'list' },
      { key: 'frameworks', label: 'מודלים ושיטות', type: 'frameworks' },
      { key: 'actions', label: 'פעולות ליישום', type: 'table', columns: [
        col('text', 'פעולה'), col('effort', 'מאמץ', 'enum', { enumKey: 'effort' }),
      ] },
      { key: 'mistakes', label: 'טעויות להימנע מהן', type: 'list', tone: 'negative' },
      { key: 'questionsToExplore', label: 'שאלות להמשך', type: 'list' },
    ],
  },
});

/** Sections that actually have data for this domain block (empty sections are never rendered). */
export function getRenderableSections(domain, domainBlock) {
  const template = DOMAIN_TEMPLATES[domain];
  if (!template || !domainBlock || typeof domainBlock !== 'object') return [];
  const has = (key) => {
    const value = domainBlock[key];
    if (value === null || value === undefined || value === '') return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
  };
  return template.sections.filter((section) => (
    section.type === 'pair' ? has(section.left.key) || has(section.right.key) : has(section.key)
  ));
}
