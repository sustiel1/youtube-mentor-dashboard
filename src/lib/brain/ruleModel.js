// Brain rules — pure model (AUDIT_BLUEPRINT §4.2): deterministic ids, local similarity,
// accumulating evidence and local extraction from saved ymd_summary_v2 records.
// No React, no storage, no network and no AI call of any kind.
import { sha256Hex } from './sha256.js';
import { RULE_CANDIDATE_KINDS, cleanText, isSummaryV2 } from '../summaryV2/schema.js';

export const RULE_KINDS = Object.freeze([...RULE_CANDIDATE_KINDS, 'principle']);
export const RULE_KIND_LABELS = Object.freeze({
  rule: 'כלל', checklist: 'צ׳קליסט', mistake: 'טעות', pattern: 'תבנית', principle: 'עיקרון',
});

export const RULE_SEGMENTS = Object.freeze(['trading', 'building', 'general']);
export const RULE_SEGMENT_LABELS = Object.freeze({ trading: 'מסחר', building: 'בנייה', general: 'כללי' });
const SEGMENT_BY_DOMAIN = Object.freeze({
  markets_technical: 'trading', macro: 'trading', ai_dev: 'building', general: 'general',
});
export const segmentForDomain = (domain) => SEGMENT_BY_DOMAIN[domain] || 'general';

// At or above this score an inbox item is offered as a merge into the existing card.
export const SIMILARITY_SUGGEST_THRESHOLD = 0.5;
const SIMILARITY_LIST_MIN_SCORE = 0.2;
export const RULE_TITLE_MAX_CHARS = 60;

export function normalizeRuleText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '') // Hebrew cantillation + niqqud
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function stripLead(value, lead) {
  const text = cleanText(value);
  return text.startsWith(`${lead} `) ? text.slice(lead.length + 1).trim() : text;
}

/** The two halves of a rule without a leading "אם" / "אז" (the UI adds those words itself). */
export function ruleParts(rule = {}) {
  return { if: stripLead(rule?.if, 'אם'), then: stripLead(rule?.then, 'אז') };
}

export function composeRuleText(rule) {
  const parts = ruleParts(rule);
  if (parts.if && parts.then) return `אם ${parts.if} — אז ${parts.then}`;
  return parts.if || parts.then;
}

/** Same wording (ignoring case, punctuation and niqqud) => same id, from any video. */
export function ruleIdFor(rule) {
  const parts = ruleParts(rule);
  return `rule:${sha256Hex(`${normalizeRuleText(parts.if)}|${normalizeRuleText(parts.then)}`)}`;
}

/** One inbox item per (rule wording, video, time): scanning the same summary twice adds nothing. */
export function candidateIdFor({ ruleId, videoId, t }) {
  return `cand:${sha256Hex(`${ruleId}|${videoId || ''}|${Number.isFinite(t) ? t : ''}`)}`;
}

// ─── Similarity (local: word overlap + character trigrams) ───────────────────

function tokenSet(text) {
  return new Set(normalizeRuleText(text).split(' ').filter((word) => word.length > 1));
}

function trigramSet(text) {
  const compact = normalizeRuleText(text).replace(/ /g, '');
  const grams = new Set();
  for (let index = 0; index + 3 <= compact.length; index += 1) grams.add(compact.slice(index, index + 3));
  return grams;
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** 0..1 — the mean of word-level and trigram-level Jaccard similarity. */
export function ruleSimilarity(a, b) {
  return (jaccard(tokenSet(a), tokenSet(b)) + jaccard(trigramSet(a), trigramSet(b))) / 2;
}

/** Active cards that resemble `text`, best first. */
export function findSimilarCards(text, cards, { limit = 5, minScore = SIMILARITY_LIST_MIN_SCORE } = {}) {
  return (Array.isArray(cards) ? cards : [])
    .filter((card) => card && card.status !== 'retired')
    .map((card) => ({ card, score: ruleSimilarity(text, card.text) }))
    .filter((match) => match.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ─── Evidence ────────────────────────────────────────────────────────────────

const evidenceKey = (evidence) => `${evidence?.videoId || ''}|${Number.isFinite(evidence?.t) ? evidence.t : ''}`;

/** Appends new evidence; the same (video, time) is never stored twice. */
export function mergeEvidence(existing, incoming) {
  const merged = [];
  const seen = new Set();
  for (const evidence of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (!evidence || typeof evidence !== 'object') continue;
    const key = evidenceKey(evidence);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(evidence);
  }
  return merged;
}

/** 1..5, local: one supporting video = 2, every further distinct video adds 1. */
export function computeConfidence(evidence) {
  const videos = new Set((Array.isArray(evidence) ? evidence : []).map((item) => item?.videoId).filter(Boolean));
  return Math.max(1, Math.min(5, 1 + videos.size));
}

// ─── Extraction from a saved summary (0 AI calls) ────────────────────────────

/**
 * Inbox candidates from the `ruleCandidates` of a video's saved ymd_summary_v2.
 * @returns {object[]} empty when the video has no v2 summary
 */
export function extractRuleCandidates(video, { nowIso = new Date().toISOString() } = {}) {
  const summary = video?.summaryV2;
  if (!isSummaryV2(summary) || !Array.isArray(summary.ruleCandidates)) return [];
  const videoId = summary.videoId || video.youtubeId || video.videoId || null;
  const mentor = cleanText(video.channelTitle || video.channelName);
  const videoTitle = cleanText(video.title);
  const candidates = [];
  const seen = new Set();
  for (const raw of summary.ruleCandidates) {
    const parts = ruleParts(raw);
    if (!parts.if && !parts.then) continue;
    const ruleId = ruleIdFor(parts);
    const t = Number.isFinite(raw?.t) ? raw.t : null;
    const id = candidateIdFor({ ruleId, videoId, t });
    if (seen.has(id)) continue;
    seen.add(id);
    const evidence = { videoId };
    if (t !== null) { evidence.t = t; evidence.tVerified = raw.tVerified === true; }
    const quote = cleanText(raw?.quote);
    if (quote) evidence.quote = quote;
    if (mentor) evidence.mentor = mentor;
    if (videoTitle) evidence.videoTitle = videoTitle;
    candidates.push({
      id,
      ruleId,
      kind: RULE_KINDS.includes(raw?.kind) ? raw.kind : 'rule',
      domain: summary.domain,
      if: parts.if,
      then: parts.then,
      text: composeRuleText(parts),
      evidence: [evidence],
      status: 'pending',
      createdAtUtc: nowIso,
    });
  }
  return candidates;
}

// ─── Cards ───────────────────────────────────────────────────────────────────

function clip(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** RuleCard — field names follow `brain_items` of ticker-memory-hub (AUDIT_BLUEPRINT §4.2). */
export function buildRuleCard(candidate, nowIso) {
  const parts = ruleParts(candidate);
  const text = composeRuleText(parts);
  const evidence = mergeEvidence([], candidate?.evidence);
  return {
    id: ruleIdFor(parts),
    kind: RULE_KINDS.includes(candidate?.kind) ? candidate.kind : 'rule',
    domain: candidate?.domain || 'general',
    topicId: null,
    title: clip(text, RULE_TITLE_MAX_CHARS),
    if: parts.if,
    then: parts.then,
    text,
    confidence: computeConfidence(evidence),
    evidence,
    regime: 'any',
    pinned: false,
    status: 'active',
    verifiedByUser: true,
    reviewByUtc: null,
    createdAtUtc: nowIso,
    updatedAtUtc: nowIso,
  };
}

export function addEvidenceToCard(card, evidence, nowIso) {
  const merged = mergeEvidence(card?.evidence, evidence);
  return { ...card, evidence: merged, confidence: computeConfidence(merged), updatedAtUtc: nowIso };
}

/**
 * Instant local search. Every query word must appear in the card (title / if / then / mentor).
 * Pinned first, then confidence, then last update.
 */
export function searchRuleCards(cards, { query = '', segment = null } = {}) {
  const words = normalizeRuleText(query).split(' ').filter(Boolean);
  return (Array.isArray(cards) ? cards : [])
    .filter((card) => card && card.status !== 'retired')
    .filter((card) => !segment || segmentForDomain(card.domain) === segment)
    .filter((card) => {
      if (words.length === 0) return true;
      const mentors = (Array.isArray(card.evidence) ? card.evidence : []).map((item) => item?.mentor || '');
      const haystack = normalizeRuleText([card.title, card.text, RULE_KIND_LABELS[card.kind], ...mentors].join(' '));
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => (
      Number(b.pinned === true) - Number(a.pinned === true)
      || (b.confidence || 0) - (a.confidence || 0)
      || String(b.updatedAtUtc || '').localeCompare(String(a.updatedAtUtc || ''))
    ));
}
