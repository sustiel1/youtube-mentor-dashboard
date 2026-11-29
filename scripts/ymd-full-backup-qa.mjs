// QA for src/lib/backup/fullBackupExport.js (pure, node only).
// Run: node scripts/ymd-full-backup-qa.mjs
import assert from 'node:assert/strict';
import {
  FULL_BACKUP_FORMAT,
  FULL_BACKUP_SECTIONS,
  buildFullBackup,
  buildFullBackupFilename,
  collectFullBackupData,
  createFullBackup,
  formatFullBackupSummary,
  verifyFullBackupJson,
} from '../src/lib/backup/fullBackupExport.js';

// ── Fake read-only storage that counts any write attempt ──
function createFakeStorage(entries) {
  const values = new Map(Object.entries(entries));
  let writes = 0;
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem() { writes += 1; },
    removeItem() { writes += 1; },
    clear() { writes += 1; },
    get writes() { return writes; },
  };
}

const storage = createFakeStorage({
  yt_mentor_videos_v2: JSON.stringify([{ id: 'v1' }, { id: 'v2' }, { id: 'v3' }]),
  yt_knowledge_items_v1: JSON.stringify([{ id: 'k1' }]),
  yt_mentor_notes_v1: JSON.stringify([{ id: 'n1' }, { id: 'n2' }]),
  workspace_topics_v1: JSON.stringify([{ id: 't1' }]),
  // workspace_days_v1 intentionally missing → []
});
const workspaceItems = [{ id: 'w1', title: 'פריט @Barchart' }, { id: 'w2' }];
let workspaceReads = 0;
const readWorkspaceItems = async () => { workspaceReads += 1; return workspaceItems; };
const now = new Date(2026, 8, 7, 23, 30); // local 2026-09-07

// 1. Counts match the source arrays.
const result = await createFullBackup({
  readWorkspaceItems, storage, storageMode: 'indexedDB', origin: 'http://[::1]:5184', now,
});
assert.equal(result.ok, true, result.reason);
assert.deepEqual(result.counts, {
  workspaceItems: 2, videos: 3, knowledgeItems: 1, notes: 2, workspaceTopics: 1, workspaceDays: 0,
});
const parsed = JSON.parse(result.json);
assert.equal(parsed.format, FULL_BACKUP_FORMAT);
assert.equal(parsed.storageMode, 'indexedDB');
assert.equal(parsed.origin, 'http://[::1]:5184');
assert.equal(parsed.exportedAtUtc, now.toISOString());
assert.deepEqual(Object.keys(parsed.data), [...FULL_BACKUP_SECTIONS]);
assert.deepEqual(parsed.data.workspaceItems, workspaceItems); // Hebrew survives round-trip
assert.equal(workspaceReads, 1);

// 2. Verification fails on a tampered count (declared) and tampered data.
const tamperedCount = JSON.parse(result.json);
tamperedCount.counts.videos = 99;
const v1 = verifyFullBackupJson(JSON.stringify(tamperedCount), await collectFullBackupData({ readWorkspaceItems, storage }));
assert.equal(v1.ok, false);
assert.match(v1.reason, /videos/);

const tamperedData = JSON.parse(result.json);
tamperedData.data.notes.pop();
const v2 = verifyFullBackupJson(JSON.stringify(tamperedData), await collectFullBackupData({ readWorkspaceItems, storage }));
assert.equal(v2.ok, false);
assert.match(v2.reason, /notes/);

assert.equal(verifyFullBackupJson('{not json', {}).ok, false);
assert.equal(verifyFullBackupJson(JSON.stringify({ format: 'other' }), {}).ok, false);

// Source mismatch: builder output vs a different source set.
const { json } = buildFullBackup({ data: { workspaceItems: [1, 2] }, now });
assert.equal(verifyFullBackupJson(json, { workspaceItems: [1, 2, 3] }).ok, false);

// 3. Filename uses the local date format.
assert.equal(buildFullBackupFilename(now), 'ymd-backup-2026-09-07.json');
assert.equal(result.filename, 'ymd-backup-2026-09-07.json');
assert.match(buildFullBackupFilename(), /^ymd-backup-\d{4}-\d{2}-\d{2}\.json$/);

// 4. Nothing is written to storage.
assert.equal(storage.writes, 0);

// 5. Failure paths return ok:false (no throw, no filename).
const corrupt = createFakeStorage({ yt_knowledge_items_v1: '{broken' });
const r2 = await createFullBackup({ readWorkspaceItems, storage: corrupt, now });
assert.equal(r2.ok, false);
assert.match(r2.reason, /yt_knowledge_items_v1/);
assert.equal(r2.filename, undefined);
assert.equal(corrupt.writes, 0);

const r3 = await createFullBackup({ readWorkspaceItems: async () => null, storage, now });
assert.equal(r3.ok, false);
const r4 = await createFullBackup({ readWorkspaceItems: async () => { throw new Error('idb down'); }, storage, now });
assert.equal(r4.ok, false);
assert.match(r4.reason, /idb down/);

// Synchronous reader (localStorage mode returns an array, not a Promise).
const r5 = await createFullBackup({ readWorkspaceItems: () => [{ id: 'x' }], storage, now });
assert.equal(r5.ok, true);
assert.equal(r5.counts.workspaceItems, 1);

// 6. Hebrew summary.
assert.match(formatFullBackupSummary(result.counts), /^2 פריטי Workspace, 3 סרטונים/);

console.log('ymd-full-backup-qa: all checks passed');
