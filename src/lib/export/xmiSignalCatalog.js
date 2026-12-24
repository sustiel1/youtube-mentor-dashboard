// Local mirror of the x-market-intelligence "trading brain" contract (`xmi_trading_brain_rules_v1`).
// It is a COPY of the constants in XMI's src/lib/trading/tradingBrainModel.js (+ normalizeSymbol
// from tvEmbed.js) — copied, not imported, so the two repos stay independent.
// scripts/ymd-strategy-bridge-qa.mjs reads the real XMI files (read-only) and fails when this
// mirror drifts. Pure data + one pure function: no network, no storage.

export const XMI_BRAIN_SCHEMA = 'xmi_trading_brain_rules_v1';

// ─── Length limits ───────────────────────────────────────────────────────────
// XMI clips longer text silently (`clean(text, max)`), so the producer side must reject it.
export const XMI_BRAIN_LIMITS = Object.freeze({
  title: 120,
  playbookNote: 500,
  conditions: 6,
  linkedSectors: 8,
  linkedSymbols: 12,
  source: 40,
  originMentor: 40,
  originUrl: 300,
  originQuote: 300,
  conditionText: 40, // free-text "symbol" of brief.sector / cal.tone
});

export const XMI_BRAIN_KINDS = Object.freeze(['quant', 'playbook']);
export const XMI_BRAIN_DIRECTIONS = Object.freeze(['bullish', 'bearish', 'caution']);
export const XMI_BRAIN_MATCHES = Object.freeze(['all', 'any']);
export const XMI_BRAIN_OPS = Object.freeze(['<', '<=', '>', '>=', '==', '!=', 'between']);
export const XMI_RULE_ID_RE = /^tbr_[A-Za-z0-9-]{6,}$/;

// The 32 market assets a `mkt.*` condition may point at (as XMI displays them).
export const XMI_MARKET_SYMBOLS = Object.freeze([
  'XLK', 'XLF', 'XLV', 'XLE', 'XLI', 'XLY', 'XLP', 'XLC', 'XLB', 'XLRE', 'XLU', 'SMH',
  'IWM', 'SPY', 'DIA', 'QQQ', 'VIX', 'DXY', 'TNX', 'TA35', 'TA125', 'TA90', 'USDILS',
  'GOLD', 'SILVER', 'OIL', 'NATGAS', 'COPPER', 'BTC', 'ETH', 'SOL', 'XRP',
]);

// ─── Closed signal catalog ───────────────────────────────────────────────────
// type: number | enum | bool
// need: 'market'  — `symbol` must be one of XMI_MARKET_SYMBOLS
//       'ticker'  — a stock symbol is required (fixed, or "the selected symbol" = perTicker)
//       'ticker?' — a stock symbol is optional (without it the signal counts the whole market)
//       'text'    — `symbol` is a short free text (sector name / event name)
// `he` is the Hebrew explanation shown to the Gem; `unit` is XMI's unit of the value.
const number = (he, unit = '', need = '') => Object.freeze({ type: 'number', need, unit, he });
const choice = (he, values, need = '') => Object.freeze({ type: 'enum', need, unit: '', values: Object.freeze(values), he });

const FEAR_GREED_RATINGS = ['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed'];

export const XMI_SIGNALS = Object.freeze({
  'fg.score': number('מדד הפחד והחמדנות של CNN', '0–100'),
  'fg.rating': choice('דירוג הפחד והחמדנות של CNN', FEAR_GREED_RATINGS),
  'fg.prev.close': number('מדד הפחד והחמדנות בסגירה הקודמת', '0–100'),
  'fg.prev.week': number('מדד הפחד והחמדנות לפני שבוע', '0–100'),
  'fg.prev.month': number('מדד הפחד והחמדנות לפני חודש', '0–100'),
  'fg.prev.year': number('מדד הפחד והחמדנות לפני שנה', '0–100'),
  'fg.ind.market_momentum_sp500': number('CNN · מומנטום S&P 500 (ציון)', '0–100'),
  'fg.ind.stock_price_strength': number('CNN · עוצמת מחירי מניות (ציון)', '0–100'),
  'fg.ind.stock_price_breadth': number('CNN · רוחב שוק (ציון)', '0–100'),
  'fg.ind.put_call_options': number('CNN · אופציות Put/Call (ציון)', '0–100'),
  'fg.ind.market_volatility_vix': number('CNN · תנודתיות VIX (ציון)', '0–100'),
  'fg.ind.safe_haven_demand': number('CNN · ביקוש למקלט בטוח (ציון)', '0–100'),
  'fg.ind.junk_bond_demand': number('CNN · ביקוש לאג"ח זבל (ציון)', '0–100'),
  'mkt.price': number('מחיר של נכס שוק', '', 'market'),
  'mkt.c4h': number('שינוי של נכס שוק ב-4 שעות', '%', 'market'),
  'mkt.cd': number('שינוי יומי של נכס שוק', '%', 'market'),
  'mkt.cw': number('שינוי שבועי של נכס שוק', '%', 'market'),
  'mkt.cm': number('שינוי חודשי של נכס שוק', '%', 'market'),
  'mkt.rsi': number('RSI(14) של נכס שוק', '', 'market'),
  'manual.breadth150': number('אחוז המניות מעל ממוצע 150 יום', '%'),
  'manual.breadth200': number('אחוז המניות מעל ממוצע 200 יום', '%'),
  'brief.regime': choice('משטר השוק בסיכום היום', ['Risk-On', 'Mixed', 'Risk-Off']),
  'brief.sector': choice('כיוון של סקטור בסיכום היום (symbol = שם הסקטור)', ['bullish', 'bearish', 'neutral'], 'text'),
  'brief.focus': Object.freeze({ type: 'bool', need: 'ticker', unit: '', he: 'המניה נמצאת בפוקוס 4H בסיכום היום' }),
  'cal.highToday': number('מספר אירועי USD בחשיבות גבוהה היום', 'אירועים'),
  'cal.tone': choice('נתון מאקרו בפועל מול הצפי (symbol = שם האירוע)', ['beat', 'miss', 'inline'], 'text'),
  'sm.buys': number('כסף חכם · קניות ב-24 שעות', 'פריטים', 'ticker?'),
  'sm.sells': number('כסף חכם · מכירות ב-24 שעות', 'פריטים', 'ticker?'),
  'sm.insiderBuys': number('כסף חכם · רכישות בעלי עניין ב-24 שעות', 'פריטים', 'ticker?'),
  'sm.insiderSells': number('כסף חכם · מכירות בעלי עניין ב-24 שעות', 'פריטים', 'ticker?'),
  'tech.breakout': number('טכני · פריצות ב-24 שעות', 'פריטים', 'ticker?'),
  'tech.breakdown': number('טכני · שבירות ב-24 שעות', 'פריטים', 'ticker?'),
  'tech.supportTest': number('טכני · מבחני תמיכה ב-24 שעות', 'פריטים', 'ticker?'),
  'tech.resistanceTest': number('טכני · מבחני התנגדות ב-24 שעות', 'פריטים', 'ticker?'),
  'tech.trendChange': number('טכני · שינויי מגמה ב-24 שעות', 'פריטים', 'ticker?'),
  'macro.hawkish': number('מאקרו · פריטים עם השפעת ריבית נצית ב-24 שעות', 'פריטים'),
  'macro.dovish': number('מאקרו · פריטים עם השפעת ריבית יונית ב-24 שעות', 'פריטים'),
  'board.rank': number('דירוג המניה בטבלת Top 50', '', 'ticker'),
  'board.mentions': number('מספר האזכורים של המניה בלוח הדירוג', 'אזכורים', 'ticker'),
  'stg.stage': number('שלב ויינשטיין של המניה', '1–4', 'ticker'),
  'stg.tt': number('כמה מתנאי תבנית המגמה מתקיימים במניה (מתוך 7)', '0–7', 'ticker'),
  'stg.rs': number('דירוג RS של המניה (אחוזון)', '1–99', 'ticker'),
  'stg.rvol': number('נפח יחסי RVOL באחוזים מממוצע הנפח של 20 יום (150 = פי 1.5)', '%', 'ticker'),
  'stg.vsLine': number('מרחק המניה מממוצע 150 יום', '%', 'ticker'),
});
export const XMI_SIGNAL_KEYS = Object.freeze(Object.keys(XMI_SIGNALS));

// ─── Symbols ─────────────────────────────────────────────────────────────────
const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.\-_^=]{0,11}$/;
const SHARE_CLASS_RE = /^([A-Z]{1,5})-([A-Z])$/; // BRK-B -> BRK.B, as XMI stores it

/** Copy of XMI's normalizeSymbol: no `$`, upper case, share class with a dot. null when invalid. */
export function normalizeXmiSymbol(raw) {
  const text = String(raw == null ? '' : raw).trim().replace(/^\$+/, '').trim().toUpperCase();
  if (!SYMBOL_RE.test(text) || !/[A-Z]/.test(text)) return null;
  const shareClass = SHARE_CLASS_RE.exec(text);
  return shareClass ? `${shareClass[1]}.${shareClass[2]}` : text;
}
