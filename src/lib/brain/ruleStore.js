// Brain rules — local stores `ruleCards` + `ruleInbox` (localStorage, same interim pattern as the
// ingest queue). Nothing reaches a card without an explicit human action on an inbox item:
// approve / merge / edit / reject. No network and no AI call.
import { SUMMARY_DOMAINS } from '../summaryV2/schema.js';
import {
  addEvidenceToCard, buildRuleCard, composeRuleText, findSimilarCards, ruleIdFor, ruleParts, RULE_KINDS,
} from './ruleModel.js';

export const RULE_CARDS_KEY = 'ymd_rule_cards_v1';
export const RULE_INBOX_KEY = 'ymd_rule_inbox_v1';

const LABELS = { [RULE_CARDS_KEY]: 'כרטיסי הכללים', [RULE_INBOX_KEY]: 'תיבת הכללים הממתינים' };

export class RuleStoreError extends Error {
  constructor(message, { quotaExceeded = false, cause } = {}) {
    super(message);
    this.name = 'RuleStoreError';
    this.quotaExceeded = quotaExceeded;
    this.cause = cause;
  }
}

function isQuotaExceeded(error) {
  return error?.name === 'QuotaExceededError' || error?.code === 22 || error?.code === 1014;
}

export function createRuleStore({ storage = globalThis.localStorage, now = () => Date.now() } = {}) {
  const nowIso = () => new Date(now()).toISOString();

  function read(key) {
    let raw;
    try { raw = storage.getItem(key); } catch (error) {
      throw new RuleStoreError(`קריאת ${LABELS[key]} נכשלה.`, { cause: error });
    }
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new TypeError('store root must be an array');
      return parsed.filter((item) => item && typeof item.id === 'string');
    } catch (error) {
      // Never overwrite an unreadable store with an empty one: surface it instead.
      throw new RuleStoreError(`${LABELS[key]} אינם קריאים — לא בוצעה דריסה שלהם.`, { cause: error });
    }
  }

  function write(key, items) {
    try {
      storage.setItem(key, JSON.stringify(items));
    } catch (error) {
      const quotaExceeded = isQuotaExceeded(error);
      throw new RuleStoreError(
        quotaExceeded ? `שטח האחסון המקומי מלא — ${LABELS[key]} לא נשמרו.` : `שמירת ${LABELS[key]} נכשלה.`,
        { quotaExceeded, cause: error },
      );
    }
  }

  function findPending(inboxId) {
    const inbox = read(RULE_INBOX_KEY);
    const index = inbox.findIndex((item) => item.id === inboxId);
    if (index === -1) return { reason: 'not-found' };
    if (inbox[index].status !== 'pending') return { reason: 'not-pending' };
    return { inbox, index, item: inbox[index] };
  }

  function closeItem({ inbox, index }, patch) {
    const next = inbox.slice();
    next[index] = { ...inbox[index], ...patch, resolvedAtUtc: nowIso() };
    write(RULE_INBOX_KEY, next);
  }

  // The card is written before the inbox item is closed. If the second write fails, the item stays
  // pending and repeating the action is harmless: the card id is deterministic and evidence is deduped.
  function resolveIntoCard(inboxId, status, pickCard) {
    const found = findPending(inboxId);
    if (found.reason) return { ok: false, reason: found.reason };
    const cards = read(RULE_CARDS_KEY);
    const stamp = nowIso();
    const picked = pickCard(found.item, cards);
    if (picked.reason) return { ok: false, reason: picked.reason };
    const nextCards = cards.slice();
    let card;
    if (picked.index === -1) {
      card = buildRuleCard(found.item, stamp);
      nextCards.unshift(card);
    } else {
      card = addEvidenceToCard({ ...cards[picked.index], status: 'active' }, found.item.evidence, stamp);
      nextCards[picked.index] = card;
    }
    write(RULE_CARDS_KEY, nextCards);
    closeItem(found, { status, cardId: card.id });
    return { ok: true, card, created: picked.index === -1 };
  }

  return {
    listCards: () => read(RULE_CARDS_KEY),
    listInbox: () => read(RULE_INBOX_KEY),

    /** Pending items with the local match against existing cards (computed on read, never stored). */
    listPending() {
      const cards = read(RULE_CARDS_KEY);
      return read(RULE_INBOX_KEY)
        .filter((item) => item.status === 'pending')
        .map((item) => ({
          ...item,
          exactCardId: cards.some((card) => card.id === item.ruleId) ? item.ruleId : null,
          similar: findSimilarCards(item.text, cards).map(({ card, score }) => ({ cardId: card.id, title: card.title, score })),
        }));
    },

    /** Idempotent: a candidate already in the inbox — in any status, rejected included — is skipped. */
    ingestCandidates(candidates) {
      const inbox = read(RULE_INBOX_KEY);
      const known = new Set(inbox.map((item) => item.id));
      const added = [];
      let skipped = 0;
      for (const candidate of Array.isArray(candidates) ? candidates : []) {
        if (!candidate || typeof candidate.id !== 'string' || known.has(candidate.id)) { skipped += 1; continue; }
        known.add(candidate.id);
        added.push(candidate);
      }
      if (added.length > 0) write(RULE_INBOX_KEY, [...inbox, ...added]);
      return { added: added.length, skipped };
    },

    /** אשר — a new card, or more evidence on the card that already holds exactly this wording. */
    approve(inboxId) {
      return resolveIntoCard(inboxId, 'approved', (item, cards) => (
        { index: cards.findIndex((card) => card.id === ruleIdFor(item)) }
      ));
    },

    /** מזג — the item's evidence is added to an existing card; the card's wording is kept. */
    merge(inboxId, cardId) {
      return resolveIntoCard(inboxId, 'merged', (item, cards) => {
        const index = cards.findIndex((card) => card.id === cardId);
        return index === -1 ? { reason: 'card-not-found' } : { index };
      });
    },

    /** ערוך — change the wording / kind / domain of a pending item before deciding. */
    edit(inboxId, patch = {}) {
      const found = findPending(inboxId);
      if (found.reason) return { ok: false, reason: found.reason };
      const parts = ruleParts({ if: patch.if ?? found.item.if, then: patch.then ?? found.item.then });
      if (!parts.if && !parts.then) return { ok: false, reason: 'empty' };
      const item = {
        ...found.item,
        ...parts,
        text: composeRuleText(parts),
        ruleId: ruleIdFor(parts),
        kind: RULE_KINDS.includes(patch.kind) ? patch.kind : found.item.kind,
        domain: SUMMARY_DOMAINS.includes(patch.domain) ? patch.domain : found.item.domain,
        editedAtUtc: nowIso(),
      };
      const next = found.inbox.slice();
      next[found.index] = item;
      write(RULE_INBOX_KEY, next);
      return { ok: true, item };
    },

    /** דחה — kept in the inbox as rejected, so the next scan does not bring it back. */
    reject(inboxId) {
      const found = findPending(inboxId);
      if (found.reason) return { ok: false, reason: found.reason };
      closeItem(found, { status: 'rejected' });
      return { ok: true };
    },

    /** Pin / unpin, retire / restore a card. */
    updateCard(cardId, patch = {}) {
      const cards = read(RULE_CARDS_KEY);
      const index = cards.findIndex((card) => card.id === cardId);
      if (index === -1) return { ok: false, reason: 'card-not-found' };
      const card = { ...cards[index], updatedAtUtc: nowIso() };
      if (typeof patch.pinned === 'boolean') card.pinned = patch.pinned;
      if (patch.status === 'active' || patch.status === 'retired') card.status = patch.status;
      const next = cards.slice();
      next[index] = card;
      write(RULE_CARDS_KEY, next);
      return { ok: true, card };
    },
  };
}
