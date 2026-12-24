// Adapter: `ymd_mentor_strategy_v1` → `xmi_trading_brain_rules_v1` (XMI's trading-brain import).
// File / clipboard only: this module is pure. It opens no network connection and never talks to
// the XMI server; the user pastes or imports the JSON into XMI's rule library by hand.
import { validateMentorStrategyV1 } from './mentorStrategy.js';
import { XMI_BRAIN_SCHEMA, XMI_SIGNALS } from './xmiSignalCatalog.js';

/** A validated strategy condition in the exact shape XMI stores. */
function toXmiCondition({ signal, symbol, op, value, value2, perTicker }) {
  const condition = { signal, symbol, op, value };
  if (value2 !== undefined) condition.value2 = value2;
  // A stock signal with no fixed symbol is checked against "the selected symbol" in XMI.
  if (perTicker || (XMI_SIGNALS[signal].need === 'ticker' && !symbol)) condition.perTicker = true;
  return condition;
}

/**
 * Converts a mentor-strategy document into XMI trading-brain rules. The document is validated
 * first, so an invalid one is never converted and nothing is clipped on the way.
 * - `kind`: quant when the strategy has measurable conditions, otherwise playbook.
 * - `enabled: false`: XMI turns a mentor rule on only by a user click, never from an import.
 * @param {unknown} input parsed `ymd_mentor_strategy_v1` JSON
 * @param {{ videoId?: string, mentor?: string, publishedAt?: string }} [context] the selected video
 * @returns {{ ok: boolean, errors: string[], warnings: string[], document: object|null }}
 */
export function toXmiTradingBrainRulesV1(input, context = {}) {
  const checked = validateMentorStrategyV1(input, context);
  if (!checked.ok) return { ok: false, errors: checked.errors, warnings: checked.warnings, document: null };

  const { mentor, publishedAt, strategies } = checked.value;
  const rules = strategies.map((strategy) => {
    const conditions = strategy.conditions.map(toXmiCondition);
    // Where the rule came from. A field that is not known is left out, never invented.
    const origin = { mentor, url: strategy.url };
    if (publishedAt) origin.timestamp = publishedAt;
    if (strategy.quote) origin.quote = strategy.quote;
    return {
      id: strategy.id,
      kind: conditions.length > 0 ? 'quant' : 'playbook',
      title: strategy.title,
      enabled: false,
      match: strategy.match,
      conditions,
      signalDirection: strategy.direction,
      linkedSectors: strategy.sectors,
      linkedSymbols: strategy.symbols,
      playbookNote: strategy.playbookNote,
      source: mentor,
      origin,
    };
  });
  return { ok: true, errors: [], warnings: checked.warnings, document: { schema: XMI_BRAIN_SCHEMA, version: 1, rules } };
}
