// resolveSummaryDomain — the single local classifier that picks one of the four summary domains
// (AUDIT_BLUEPRINT §2.6 step 1). Local keyword scoring only: no AI call, free.
// It reuses the existing GEM recommender as one signal and adds Hebrew/English domain keywords
// the recommender does not cover (Hebrew macro terms, AI-engineering vocabulary).
import { classifyVideoForGem } from '../gemRecommender.js';
import { SUMMARY_DOMAINS } from './schema.js';

const GEM_KEY_TO_DOMAIN = Object.freeze({
  fundamental: 'markets_technical',
  technical: 'markets_technical',
  news: 'markets_technical',
  macro: 'macro',
  appBuilder: 'ai_dev',
  political: 'general',
  general: 'general',
});

const DOMAIN_KEYWORDS = Object.freeze({
  markets_technical: [
    'ניתוח טכני', 'תמיכה', 'התנגדות', 'פריצה', 'גרף', 'מניה', 'מניות', 'סטאפ', 'מסחר', 'סווינג',
    'טרייד', 'ביטקוין', 'קריפטו', 'מבזק', 'דוחות', 'מכפיל', 'ממוצע נע', 'שורט', 'לונג', 'אופציות',
    'נאסד"ק', 'נאסדק', 'וול סטריט', 'פתיחת שוק',
    's&p', 'nasdaq', 'breakout', 'chart', 'charts', 'stock', 'stocks', 'trading', 'swing', 'earnings',
    'setup', 'setups', 'bitcoin', 'crypto', 'rsi', 'macd', 'options', 'support', 'resistance',
  ],
  macro: [
    'מאקרו', 'ריבית', 'אינפלציה', 'הפד', 'מיתון', 'תוצר', 'בנק ישראל', 'אבטלה', 'תעסוקה',
    'מדד המחירים', 'אג"ח', 'אגח', 'תשואות', 'נזילות', 'גירעון', 'פאוול', 'מדיניות מוניטרית',
    'macro', 'fed', 'fomc', 'cpi', 'inflation', 'recession', 'gdp', 'powell', 'treasury', 'yield',
    'yields', 'economy', 'central bank', 'interest rate', 'rate cut', 'rate hike', 'jobs report',
  ],
  ai_dev: [
    'בינה מלאכותית', 'סוכן ai', 'סוכני ai', 'סוכנים', 'פרומפט', 'פרומפטים', 'אוטומציה', 'תכנות',
    'מודל שפה', 'לבנות אפליקציה', 'בניית אפליקציה', 'קוד פתוח',
    'ai', 'llm', 'llms', 'claude', 'chatgpt', 'gpt', 'openai', 'anthropic', 'cursor', 'copilot',
    'agent', 'agents', 'mcp', 'prompt', 'prompts', 'rag', 'langchain', 'n8n', 'python', 'react',
    'typescript', 'javascript', 'api', 'vibe coding', 'coding', 'developer', 'tutorial',
  ],
  general: [],
});

// Ties resolve in this order; with no signal at all the domain is "general".
const TIE_ORDER = ['markets_technical', 'macro', 'ai_dev', 'general'];

const KEYWORD_WEIGHT = 2;
const GEM_SIGNAL_WEIGHT = 3;
const TRANSCRIPT_SAMPLE_CHARS = 6_000;

const isLatin = (keyword) => /^[\x20-\x7e]+$/.test(keyword);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Latin keywords must match as whole words ("ai" must not match "said"); Hebrew keywords match as
// substrings because Hebrew prefixes (ה/ב/ל/ו) attach to the word.
function countKeywordHits(text, keywords) {
  let hits = 0;
  for (const keyword of keywords) {
    const found = isLatin(keyword)
      ? new RegExp(`(?<![a-z0-9])${escapeRegExp(keyword)}(?![a-z0-9])`, 'i').test(text)
      : text.includes(keyword);
    if (found) hits += 1;
  }
  return hits;
}

function metaText(video) {
  const tags = Array.isArray(video?.tags) ? video.tags.join(' ') : '';
  return [
    video?.title, video?.channelTitle, video?.channelName, video?.topic, video?.category,
    video?.subTopic, video?.subCategory, tags,
  ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * @param {object} video
 * @param {{ override?: string, transcriptText?: string }} [options]
 * @returns {{ domain: string, source: 'override' | 'summary' | 'keywords' | 'default', scores: Record<string, number> }}
 */
export function resolveSummaryDomain(video, { override = null, transcriptText = '' } = {}) {
  const manual = override || video?.summaryDomainOverride;
  if (SUMMARY_DOMAINS.includes(manual)) return { domain: manual, source: 'override', scores: {} };
  if (SUMMARY_DOMAINS.includes(video?.summaryV2?.domain)) {
    return { domain: video.summaryV2.domain, source: 'summary', scores: {} };
  }

  const meta = metaText(video);
  const sample = typeof transcriptText === 'string' ? transcriptText.slice(0, TRANSCRIPT_SAMPLE_CHARS).toLowerCase() : '';

  let gemDomain = null;
  try {
    gemDomain = GEM_KEY_TO_DOMAIN[classifyVideoForGem(video || {}, transcriptText)?.gemKey] || null;
  } catch { /* the recommender is only one signal; scoring continues without it */ }

  const scores = {};
  for (const domain of SUMMARY_DOMAINS) {
    const keywords = DOMAIN_KEYWORDS[domain];
    scores[domain] = countKeywordHits(meta, keywords) * KEYWORD_WEIGHT
      + (sample ? countKeywordHits(sample, keywords) : 0)
      + (gemDomain === domain ? GEM_SIGNAL_WEIGHT : 0);
  }

  const best = TIE_ORDER.reduce((winner, domain) => (scores[domain] > scores[winner] ? domain : winner), TIE_ORDER[0]);
  if (scores[best] === 0) return { domain: 'general', source: 'default', scores };
  return { domain: best, source: 'keywords', scores };
}
