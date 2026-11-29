// QA: daily journal — Israel date key (Asia/Jerusalem), additive day schemaVersion 2,
// idempotent "add to journal", local setup expiry, and verified writes through the day store.
// Run: node --import ./scripts/register-src-aliases.mjs scripts/ymd-journal-qa.mjs
import assert from 'node:assert/strict';
import {
  addObservationToJournal, applyJournalPatch, buildObservation, createEmptyJournal, isObservationExpired,
  JOURNAL_DAY_SCHEMA_VERSION, migrateWorkspaceDayToV2, observationIdFor, resolveDateKeyIL, resolveSetupStatus,
} from '../src/lib/journal/journalModel.js';
import {
  addObservationToOpenDay, listJournalDays, removeJournalObservation, saveJournalFields, setJournalSetupStatus,
} from '../src/lib/journal/dayJournal.js';
import { closeWorkspaceDay, createWorkspaceDay, getWorkspaceDays, WORKSPACE_DAYS_STORAGE_KEY } from '../src/lib/workspaceDayStore.js';

let pass = 0;
const check = (name, fn) => { fn(); pass += 1; console.log(`ok  ${name}`); };

function memoryStorage() {
  const map = new Map();
  const storage = {
    failWritesWith: null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (storage.failWritesWith) throw storage.failWritesWith;
      map.set(key, String(value));
    },
    removeItem: (key) => { map.delete(key); },
    raw: map,
  };
  return storage;
}

// The day store logs every rejected write; keep the QA output readable.
const realConsoleError = console.error;
const quiet = (fn) => { console.error = () => {}; try { return fn(); } finally { console.error = realConsoleError; } };

const V1_DAY = Object.freeze({
  id: 'wd-2026-11-28-abc123',
  schemaVersion: 1,
  dateKey: '2026-11-28',
  status: 'closed',
  entryMode: 'manual',
  createdAt: '2026-11-28T22:30:00.000Z', // 00:30 on 29.11 in Israel
  updatedAt: '2026-11-28T23:00:00.000Z',
  closedAt: '2026-11-28T23:00:00.000Z',
  reopenCount: 0,
  reopenedAt: null,
  members: [{ workspaceItemId: 'w1', frozen: true, contentSnapshot: { text: 'שורה' } }],
  closeSnapshot: { schemaVersion: 1, memberCount: 1 },
});

const CONTEXT = { videoId: 'vidAAAAAAA1', mentor: 'מנטור א', videoTitle: 'ניתוח NVDA', validUntilUtc: '2026-12-05T21:00:00Z', tickers: [{ symbol: 'nvda', bias: 'bullish' }] };
const SETUP_ROW = { symbol: 'NVDA', pattern: 'פריצת התנגדות', entry: 133, stop: 128, target: 145, rr: 2.4, invalidation: 'סגירה מתחת ל-128', t: 800 };
const LEVEL_ROW = { symbol: 'nvda', type: 'resistance', price: 135, condition: 'סגירה מעל', t: 754 };

// ---- dateKeyIL ----
check('dateKeyIL follows the Israel clock, in winter and in summer, whatever the device time zone', () => {
  assert.equal(resolveDateKeyIL('2026-11-28T21:59:59Z'), '2026-11-28'); // 23:59 IST (UTC+2)
  assert.equal(resolveDateKeyIL('2026-11-28T22:00:00Z'), '2026-11-29'); // 00:00 IST
  assert.equal(resolveDateKeyIL('2026-07-10T20:59:59Z'), '2026-07-10'); // 23:59 IDT (UTC+3)
  assert.equal(resolveDateKeyIL('2026-07-10T21:00:00Z'), '2026-07-11'); // 00:00 IDT
  assert.equal(resolveDateKeyIL(new Date('2026-01-01T00:00:00Z')), '2026-01-01');
  assert.throws(() => resolveDateKeyIL('not-a-date'), TypeError);
});

// ---- schemaVersion 2 ----
check('migration to schemaVersion 2 is additive: every v1 field is kept, dateKeyIL + journal are added', () => {
  const migrated = migrateWorkspaceDayToV2(V1_DAY);
  assert.equal(migrated.schemaVersion, JOURNAL_DAY_SCHEMA_VERSION);
  assert.equal(JOURNAL_DAY_SCHEMA_VERSION, 2);
  assert.equal(migrated.dateKeyIL, '2026-11-29', 'derived from createdAt on the Israel clock');
  assert.equal(migrated.dateKey, '2026-11-28', 'the local v1 key is not rewritten');
  assert.deepEqual(migrated.journal, createEmptyJournal());
  const { schemaVersion, dateKeyIL, journal, ...rest } = migrated;
  const { schemaVersion: v1Version, ...v1Rest } = V1_DAY;
  assert.equal(v1Version, 1);
  assert.deepEqual(rest, v1Rest);
  assert.equal(V1_DAY.schemaVersion, 1, 'the input record is not mutated');
});

check('migration is idempotent and keeps an existing journal', () => {
  const once = migrateWorkspaceDayToV2(V1_DAY);
  const withJournal = { ...once, journal: { ...once.journal, regime: 'Mixed', bottomLine: 'שורה' } };
  assert.deepEqual(migrateWorkspaceDayToV2(once), once);
  assert.deepEqual(migrateWorkspaceDayToV2(withJournal), withJournal);
  assert.equal(migrateWorkspaceDayToV2({ id: 'wd-x', dateKey: '2026-05-01' }).dateKeyIL, '2026-05-01', 'no createdAt: falls back to dateKey');
  assert.deepEqual(migrateWorkspaceDayToV2({ ...once, journal: { setups: 'bad' } }).journal.setups, []);
});

// ---- observations ----
check('an observation id is deterministic: obs:sha256(videoId|symbol|type|price)', () => {
  const setup = buildObservation('setup', SETUP_ROW, CONTEXT);
  const level = buildObservation('level', LEVEL_ROW, CONTEXT);
  assert.match(setup.id, /^obs:[0-9a-f]{64}$/);
  assert.equal(setup.id, observationIdFor({ videoId: 'vidAAAAAAA1', symbol: 'NVDA', type: 'setup', price: 133 }));
  assert.equal(level.id, observationIdFor({ videoId: 'vidAAAAAAA1', symbol: 'NVDA', type: 'resistance', price: 135 }));
  assert.equal(buildObservation('setup', SETUP_ROW, CONTEXT).id, setup.id);
  assert.notEqual(setup.id, level.id);
  assert.notEqual(buildObservation('setup', SETUP_ROW, { ...CONTEXT, videoId: 'vidBBBBBBB2' }).id, setup.id);
  assert.equal(level.symbol, 'NVDA');
  assert.equal(level.direction, 'bullish', 'the level takes the bias the summary gave for the symbol');
  assert.equal(setup.direction, 'bullish');
  assert.equal(buildObservation('setup', { ...SETUP_ROW, target: 120 }, CONTEXT).direction, 'bearish');
  assert.deepEqual(setup.source, { videoId: 'vidAAAAAAA1', t: 800, url: 'https://www.youtube.com/watch?v=vidAAAAAAA1&t=800s', mentor: 'מנטור א', videoTitle: 'ניתוח NVDA' });
  assert.equal(setup.validUntilUtc, '2026-12-05T21:00:00.000Z');
  assert.equal(buildObservation('level', { symbol: 'NVDA', type: 'support', price: 'בסביבות 130' }, CONTEXT), null, 'a level needs a numeric price');
  assert.equal(buildObservation('setup', { pattern: 'בלי סימול' }, CONTEXT), null);
});

check('adding to the journal is idempotent and expiry is computed locally without writing', () => {
  const setup = buildObservation('setup', SETUP_ROW, CONTEXT);
  const level = buildObservation('level', LEVEL_ROW, CONTEXT);
  let state = addObservationToJournal(null, setup, '2026-11-28T10:00:00.000Z');
  assert.equal(state.added, true);
  state = addObservationToJournal(state.journal, setup, '2026-11-28T10:05:00.000Z');
  assert.equal(state.added, false);
  state = addObservationToJournal(state.journal, level, '2026-11-28T10:06:00.000Z');
  assert.equal(state.journal.setups.length, 1);
  assert.equal(state.journal.levelsToWatch.length, 1);
  const [entry] = state.journal.setups;
  assert.equal(entry.status, 'open');
  assert.equal(resolveSetupStatus(entry, Date.parse('2026-12-01T00:00:00Z')), 'open');
  assert.equal(resolveSetupStatus(entry, Date.parse('2026-12-06T00:00:00Z')), 'expired');
  assert.equal(entry.status, 'open', 'the stored status is untouched');
  assert.equal(resolveSetupStatus({ ...entry, status: 'triggered' }, Date.parse('2026-12-06T00:00:00Z')), 'triggered', 'only an open setup expires');
  assert.equal(isObservationExpired(level, Date.parse('2026-12-06T00:00:00Z')), true);
  assert.equal(isObservationExpired({ ...level, validUntilUtc: undefined }, Date.parse('2030-01-01T00:00:00Z')), false, 'no validity date: never expires');
});

check('journal header fields are validated; over-long text is rejected, not clipped', () => {
  const ok = applyJournalPatch(null, { regime: 'Risk-Off', bottomLine: '  שורה תחתונה  ', tomorrowPlan: ['  א  ', '', 'ב'], notes: ' הערה ' });
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.journal.regime, ok.journal.bottomLine, ok.journal.tomorrowPlan, ok.journal.notes], ['Risk-Off', 'שורה תחתונה', ['א', 'ב'], 'הערה']);
  assert.equal(applyJournalPatch(ok.journal, { regime: '' }).journal.regime, null);
  assert.equal(applyJournalPatch(null, { regime: 'Bullish' }).ok, false);
  assert.equal(applyJournalPatch(null, { bottomLine: 'x'.repeat(401) }).ok, false);
  assert.equal(applyJournalPatch(null, { tomorrowPlan: Array.from({ length: 16 }, (_, i) => `פריט ${i}`) }).ok, false);
});

// ---- day store integration ----
check('"add to journal" opens a day when none is open, then reuses the open day; the write is read back', () => {
  const storage = memoryStorage();
  const setup = buildObservation('setup', SETUP_ROW, CONTEXT);
  const level = buildObservation('level', LEVEL_ROW, CONTEXT);
  const now = new Date('2026-11-28T22:30:00Z');

  const first = addObservationToOpenDay(setup, { now, storage });
  assert.deepEqual([first.ok, first.added, first.createdDay], [true, true, true]);
  const second = addObservationToOpenDay(level, { now, storage });
  assert.deepEqual([second.ok, second.added, second.createdDay], [true, true, false]);
  const again = addObservationToOpenDay(setup, { now, storage });
  assert.deepEqual([again.ok, again.added], [true, false]);

  const stored = getWorkspaceDays(storage);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].schemaVersion, 2);
  assert.equal(stored[0].dateKeyIL, '2026-11-29');
  assert.equal(stored[0].status, 'open');
  assert.deepEqual(stored[0].journal.setups.map((entry) => entry.obsId), [setup.id]);
  assert.deepEqual(stored[0].journal.levelsToWatch.map((entry) => entry.obsId), [level.id]);
  assert.deepEqual(stored[0].members, [], 'v1 fields are untouched');
  assert.equal(addObservationToOpenDay(null, { storage }).ok, false);
});

check('a v1 day already in storage is upgraded in place on its first journal write, and only then', () => {
  const storage = memoryStorage();
  storage.raw.set(WORKSPACE_DAYS_STORAGE_KEY, JSON.stringify([V1_DAY]));
  assert.equal(listJournalDays({ storage })[0].schemaVersion, 2, 'the read view is v2');
  assert.equal(JSON.parse(storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY))[0].schemaVersion, 1, 'reading writes nothing');

  const saved = saveJournalFields(V1_DAY.id, { regime: 'Mixed', bottomLine: 'יום דשדוש', tomorrowPlan: ['לחכות לפריצה'] }, { storage });
  assert.equal(saved.ok, true);
  const [day] = getWorkspaceDays(storage);
  assert.equal(day.schemaVersion, 2);
  assert.equal(day.dateKeyIL, '2026-11-29');
  assert.deepEqual([day.journal.regime, day.journal.bottomLine, day.journal.tomorrowPlan], ['Mixed', 'יום דשדוש', ['לחכות לפריצה']]);
  assert.deepEqual(day.members, V1_DAY.members);
  assert.deepEqual(day.closeSnapshot, V1_DAY.closeSnapshot);
  assert.equal(day.status, 'closed', 'the journal of a closed day stays editable without reopening it');
});

check('invalid header fields are not saved; setup status and removal are persisted', () => {
  const storage = memoryStorage();
  const setup = buildObservation('setup', SETUP_ROW, CONTEXT);
  const { day } = addObservationToOpenDay(setup, { now: new Date('2026-11-28T10:00:00Z'), storage });
  const before = storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY);
  const rejected = saveJournalFields(day.id, { bottomLine: 'x'.repeat(401) }, { storage });
  assert.equal(rejected.ok, false);
  assert.match(rejected.message, /400/);
  assert.equal(storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY), before, 'nothing was written');

  assert.equal(setJournalSetupStatus(day.id, setup.id, 'triggered', { storage }).ok, true);
  assert.equal(getWorkspaceDays(storage)[0].journal.setups[0].status, 'triggered');
  assert.equal(removeJournalObservation(day.id, setup.id, { storage }).ok, true);
  assert.deepEqual(getWorkspaceDays(storage)[0].journal.setups, []);
  assert.equal(quiet(() => saveJournalFields('wd-missing', { notes: 'x' }, { storage })).ok, false);
});

check('a full storage is reported in Hebrew and the previous journal is left intact', () => {
  const storage = memoryStorage();
  const setup = buildObservation('setup', SETUP_ROW, CONTEXT);
  const level = buildObservation('level', LEVEL_ROW, CONTEXT);
  addObservationToOpenDay(setup, { storage });
  const before = storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY);
  storage.failWritesWith = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
  const failed = quiet(() => addObservationToOpenDay(level, { storage }));
  storage.failWritesWith = null;
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'quota-exceeded');
  assert.match(failed.message, /אין מספיק מקום/);
  assert.equal(storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY), before);
});

check('an unreadable day store is never overwritten by a journal write', () => {
  const storage = memoryStorage();
  storage.raw.set(WORKSPACE_DAYS_STORAGE_KEY, '{broken');
  const failed = quiet(() => addObservationToOpenDay(buildObservation('setup', SETUP_ROW, CONTEXT), { storage }));
  assert.equal(failed.ok, false);
  assert.equal(storage.raw.get(WORKSPACE_DAYS_STORAGE_KEY), '{broken');
});

check('the single-open-day rule of the day store still holds, and days are listed open first', () => {
  const storage = memoryStorage();
  const closed = createWorkspaceDay({ now: new Date('2026-11-20T08:00:00Z'), idSuffix: 'old', storage });
  assert.equal(closeWorkspaceDay(closed.day.id, { now: new Date('2026-11-20T18:00:00Z'), storage }).ok, true);
  addObservationToOpenDay(buildObservation('setup', SETUP_ROW, CONTEXT), { now: new Date('2026-11-28T08:00:00Z'), storage });
  assert.equal(quiet(() => createWorkspaceDay({ storage })).ok, false, 'a second open day is still refused');
  assert.deepEqual(listJournalDays({ storage }).map((day) => [day.status, day.dateKeyIL]), [['open', '2026-11-28'], ['closed', '2026-11-20']]);
});

console.log(`\nymd-journal-qa: ${pass} checks passed`);
