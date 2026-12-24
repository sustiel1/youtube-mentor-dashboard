// `ymd.export.v1` — the versioned export contract of this app (AUDIT_BLUEPRINT §5.2).
// Pure builder + pure validator. File / clipboard only: nothing here opens a network connection.
// Contract rules: semver; additions only inside a major; a consumer ignores unknown fields;
// every id is deterministic; times are ISO UTC.
import { RULE_KINDS } from '../brain/ruleModel.js';
import { isSummaryV2, SUMMARY_DOMAINS, SUMMARY_V2_SCHEMA } from '../summaryV2/schema.js';
import { buildObservation, hasJournalContent, JOURNAL_REGIMES, resolveDateKeyIL } from '../journal/journalModel.js';

export const YMD_EXPORT_SCHEMA = 'ymd.export';
export const YMD_EXPORT_SCHEMA_VERSION = '1.0.0';
export const YMD_EXPORT_ITEM_TYPES = Object.freeze(['video_summary', 'rule_card', 'market_observation', 'regime_call', 'journal_day']);
const PRODUCER_APP = 'youtube-mentor-dashboard';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isIsoUtc = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HASH_ID = (prefix) => new RegExp(`^${prefix}:[0-9a-f]{64}$`);

/**
 * @param {{ videos?: object[], ruleCards?: object[], journalDays?: object[], origin?: string, nowIso?: string }} input
 * `journalDays` are schemaVersion-2 day records (see journalModel.migrateWorkspaceDayToV2).
 */
export function buildYmdExport({ videos = [], ruleCards = [], journalDays = [], origin = '', nowIso = new Date().toISOString() } = {}) {
  const items = [];
  const seen = new Set();
  const push = (type, id, data) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    items.push({ type, id, data });
  };

  for (const video of Array.isArray(videos) ? videos : []) {
    const summary = video?.summaryV2;
    if (!isSummaryV2(summary)) continue;
    const videoId = summary.videoId || video.youtubeId || video.videoId;
    if (!videoId) continue;
    // The same video stored twice must not export its rows twice (rows below get occurrence-based ids).
    if (seen.has(`yt:${videoId}`)) continue;
    push('video_summary', `yt:${videoId}`, summary);

    const mentor = video.channelTitle || video.channelName || '';
    const block = isObject(summary.domainBlock) ? summary.domainBlock : {};
    if (summary.domain === 'markets_technical') {
      const context = { videoId, mentor, videoTitle: video.title || '', validUntilUtc: block.validUntilUtc || null, tickers: block.tickers };
      for (const [kind, rows] of [['level', block.levels], ['setup', block.setups]]) {
        for (const row of Array.isArray(rows) ? rows : []) {
          let observation = buildObservation(kind, row, context);
          // Two rows on one symbol/video with the same (or no) price share an id — give the later one a new occurrence.
          for (let occurrence = 2; observation && seen.has(observation.id); occurrence += 1) {
            observation = buildObservation(kind, row, { ...context, occurrence });
          }
          if (observation) push('market_observation', observation.id, observation);
        }
      }
    }
    const regime = typeof block.regime === 'string' ? block.regime : block.regime?.value;
    if (JOURNAL_REGIMES.includes(regime) && isIsoUtc(summary.savedAtUtc)) {
      // Anchored on the FIRST save so re-saving the summary on another day keeps the same regime_call id.
      const dateKeyIL = resolveDateKeyIL(isIsoUtc(summary.firstSavedAtUtc) ? summary.firstSavedAtUtc : summary.savedAtUtc);
      const data = { regime, dateKeyIL, source: { videoId, url: `https://www.youtube.com/watch?v=${videoId}` } };
      if (block.regime?.why) data.why = block.regime.why;
      if (mentor) data.source.mentor = mentor;
      push('regime_call', `regime:${dateKeyIL}:yt:${videoId}`, data);
    }
  }

  for (const card of Array.isArray(ruleCards) ? ruleCards : []) {
    if (card && typeof card.id === 'string') push('rule_card', card.id, card);
  }

  for (const day of Array.isArray(journalDays) ? journalDays : []) {
    if (!day?.dateKeyIL || !hasJournalContent(day.journal)) continue;
    push('journal_day', `journal:${day.dateKeyIL}`, { dateKeyIL: day.dateKeyIL, journal: day.journal });
  }

  const producer = { app: PRODUCER_APP };
  if (origin) producer.origin = origin;
  return { schema: YMD_EXPORT_SCHEMA, schemaVersion: YMD_EXPORT_SCHEMA_VERSION, exportedAtUtc: nowIso, producer, items };
}

const ITEM_CHECKS = {
  video_summary(item, fail) {
    if (!item.id.startsWith('yt:') || item.id.length <= 3) fail('id חייב להיות yt:<videoId>');
    if (item.data.schema !== SUMMARY_V2_SCHEMA || !isSummaryV2(item.data)) fail(`data חייב להיות ${SUMMARY_V2_SCHEMA} תקין`);
  },
  rule_card(item, fail) {
    if (!HASH_ID('rule').test(item.id)) fail('id חייב להיות rule:<sha256>');
    if (item.data.id !== item.id) fail('data.id שונה מ-id');
    if (!RULE_KINDS.includes(item.data.kind)) fail(`kind חייב להיות אחד מ: ${RULE_KINDS.join(', ')}`);
    if (!SUMMARY_DOMAINS.includes(item.data.domain)) fail('domain לא מוכר');
    if (typeof item.data.text !== 'string' || !item.data.text.trim()) fail('חסר text');
    if (!Array.isArray(item.data.evidence)) fail('evidence חייב להיות מערך');
    if (!Number.isInteger(item.data.confidence) || item.data.confidence < 1 || item.data.confidence > 5) fail('confidence חייב להיות מספר שלם 1–5');
    if (item.data.status !== 'active' && item.data.status !== 'retired') fail('status חייב להיות active או retired');
  },
  market_observation(item, fail) {
    if (!HASH_ID('obs').test(item.id)) fail('id חייב להיות obs:<sha256>');
    if (item.data.id !== item.id) fail('data.id שונה מ-id');
    if (typeof item.data.symbol !== 'string' || !item.data.symbol.trim()) fail('חסר symbol');
    if (!['level', 'setup', 'bias'].includes(item.data.kind)) fail('kind חייב להיות level / setup / bias');
    if (item.data.kind === 'level' && !Number.isFinite(item.data.price)) fail('ל-level חייב להיות price מספרי');
    if (item.data.validUntilUtc !== undefined && !isIsoUtc(item.data.validUntilUtc)) fail('validUntilUtc חייב להיות ISO UTC');
    if (!isObject(item.data.source) || typeof item.data.source.videoId !== 'string') fail('חסר source.videoId');
  },
  regime_call(item, fail) {
    if (!item.id.startsWith('regime:')) fail('id חייב להתחיל ב-regime:');
    if (!JOURNAL_REGIMES.includes(item.data.regime)) fail(`regime חייב להיות ${JOURNAL_REGIMES.join(' / ')}`);
    if (!DATE_KEY_RE.test(item.data.dateKeyIL || '')) fail('dateKeyIL חייב להיות YYYY-MM-DD');
  },
  journal_day(item, fail) {
    if (!DATE_KEY_RE.test(item.data.dateKeyIL || '')) fail('dateKeyIL חייב להיות YYYY-MM-DD');
    if (item.id !== `journal:${item.data.dateKeyIL}`) fail('id חייב להיות journal:<dateKeyIL>');
    if (!isObject(item.data.journal)) fail('חסר journal');
  },
};

/**
 * Pure schema validator. Errors make the export invalid; an item of an unknown type is only a
 * warning (a consumer ignores what it does not know).
 * @returns {{ ok: boolean, errors: string[], warnings: string[] }}
 */
export function validateYmdExport(value) {
  const errors = [];
  const warnings = [];
  if (!isObject(value)) return { ok: false, errors: ['הייצוא חייב להיות אובייקט JSON'], warnings };
  if (value.schema !== YMD_EXPORT_SCHEMA) errors.push(`schema חייב להיות "${YMD_EXPORT_SCHEMA}"`);
  if (typeof value.schemaVersion !== 'string' || !/^1\.\d+\.\d+$/.test(value.schemaVersion)) errors.push('schemaVersion חייב להיות semver עם major 1 (למשל 1.0.0)');
  if (!isIsoUtc(value.exportedAtUtc)) errors.push('exportedAtUtc חייב להיות ISO UTC');
  if (!isObject(value.producer) || typeof value.producer.app !== 'string' || !value.producer.app.trim()) errors.push('חסר producer.app');
  if (!Array.isArray(value.items)) {
    errors.push('items חייב להיות מערך');
    return { ok: false, errors, warnings };
  }
  const ids = new Set();
  value.items.forEach((item, index) => {
    const at = `items[${index}]`;
    if (!isObject(item) || typeof item.type !== 'string' || typeof item.id !== 'string' || !item.id || !isObject(item.data)) {
      errors.push(`${at}: פריט חייב לכלול type, id ו-data`);
      return;
    }
    if (ids.has(item.id)) errors.push(`${at}: id כפול (${item.id})`);
    ids.add(item.id);
    const check = ITEM_CHECKS[item.type];
    if (!check) { warnings.push(`${at}: סוג לא מוכר (${item.type}) — צרכן יתעלם ממנו`); return; }
    check(item, (message) => errors.push(`${at} (${item.type}): ${message}`));
  });
  return { ok: errors.length === 0, errors, warnings };
}
