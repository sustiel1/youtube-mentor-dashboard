// Scan-card data for videos that only have an old (pre-v2) summary.
// Built from stored fields with local code only. Nothing is guessed: a legacy summary has no verdict,
// and an action gets a timestamp link only when the stored item already carries its own time.
import { cleanText, TOP3_MAX_ITEMS } from './schema.js';

const BOTTOM_LINE_FIELDS = ['shortSummary', 'aiSummaryShort', 'mainLesson', 'gemSummary'];
const ACTION_FIELDS = ['actionItems', 'actionableIdeas', 'keyTakeaways', 'keyPoints', 'insights'];
const LEGACY_BOTTOM_LINE_MAX_CHARS = 220;

function firstSentence(text) {
  const match = text.match(/^(.+?[.!?])(\s|$)/);
  const sentence = match ? match[1] : text;
  return sentence.length > LEGACY_BOTTOM_LINE_MAX_CHARS
    ? `${sentence.slice(0, LEGACY_BOTTOM_LINE_MAX_CHARS).trimEnd()}…`
    : sentence;
}

function legacyItem(raw) {
  if (typeof raw === 'string') {
    const text = cleanText(raw);
    return text ? { text } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const text = cleanText(raw.text ?? raw.title ?? raw.point ?? raw.action ?? raw.content);
  if (!text) return null;
  const time = [raw.exactStartSeconds, raw.timestampSeconds, raw.startSeconds]
    .find((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  // A stored time is real data but was never checked against the transcript by the v2 gate.
  return time === undefined ? { text } : { text, t: Math.floor(time), tVerified: raw.timestampKind !== 'estimated' };
}

/**
 * @returns {{ bottomLine: string, top3: object[] } | null} null when the video has no summary content at all
 */
export function buildLegacyScan(video) {
  if (!video || typeof video !== 'object') return null;

  let bottomLine = '';
  for (const field of BOTTOM_LINE_FIELDS) {
    const text = cleanText(video[field]);
    if (text) { bottomLine = firstSentence(text); break; }
  }

  let top3 = [];
  for (const field of ACTION_FIELDS) {
    const items = (Array.isArray(video[field]) ? video[field] : []).map(legacyItem).filter(Boolean);
    if (items.length > 0) { top3 = items.slice(0, TOP3_MAX_ITEMS); break; }
  }

  if (!bottomLine && top3.length === 0) return null;
  return { bottomLine, top3 };
}
