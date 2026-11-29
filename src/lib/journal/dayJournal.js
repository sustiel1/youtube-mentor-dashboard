// Daily journal — storage operations on top of the workspace-day store (`workspace_days_v1`).
// Every write goes through the store's verified write path (read-back + rollback), so a failed
// save is reported and never shown as success. No network.
import {
  createWorkspaceDay,
  getOpenWorkspaceDay,
  getWorkspaceDayPersistenceErrorMessage,
  getWorkspaceDays,
  updateWorkspaceDayJournal,
} from '@/lib/workspaceDayStore';
import {
  addObservationToJournal,
  applyJournalPatch,
  journalObservationIds,
  migrateWorkspaceDayToV2,
  removeObservationFromJournal,
  setSetupStatus,
} from './journalModel.js';

export const JOURNAL_EVENT = 'ymd-journal-updated';

function notify() {
  try { globalThis.window?.dispatchEvent(new CustomEvent(JOURNAL_EVENT)); } catch { /* non-browser env */ }
}

const failure = (result) => ({
  ok: false,
  code: result?.error?.code || null,
  message: getWorkspaceDayPersistenceErrorMessage(result),
});

/** Read-only schemaVersion-2 view of every stored day: the open day first, then newest. Writes nothing. */
export function listJournalDays({ storage = localStorage } = {}) {
  return getWorkspaceDays(storage)
    .filter((day) => day && typeof day.id === 'string')
    .map(migrateWorkspaceDayToV2)
    .sort((a, b) => (
      Number(b.status === 'open') - Number(a.status === 'open')
      || String(b.dateKeyIL || '').localeCompare(String(a.dateKeyIL || ''))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    ));
}

/** Explicit user action: the open day, or a new one when no day is open. */
export function ensureOpenJournalDay({ now = new Date(), storage = localStorage } = {}) {
  const open = getOpenWorkspaceDay({ storage });
  if (open) return { ok: true, day: migrateWorkspaceDayToV2(open), created: false };
  const created = createWorkspaceDay({ entryMode: 'manual', now, storage });
  if (!created.ok) return failure(created);
  notify();
  return { ok: true, day: migrateWorkspaceDayToV2(created.day), created: true };
}

function writeJournal(dayId, update, storage) {
  const result = updateWorkspaceDayJournal(dayId, update, { storage });
  if (!result.ok) return failure(result);
  notify();
  return { ok: true, day: result.day };
}

/** "הוסף ליומן": adds a setup / level to the open day's journal. Idempotent per observation id. */
export function addObservationToOpenDay(observation, { now = new Date(), storage = localStorage } = {}) {
  if (!observation?.id) return { ok: false, code: 'invalid-observation', message: 'לשורה חסר סימול או מחיר — היא לא נוספה ליומן.' };
  const ensured = ensureOpenJournalDay({ now, storage });
  if (!ensured.ok) return ensured;
  if (journalObservationIds(ensured.day.journal).has(observation.id)) {
    return { ok: true, added: false, createdDay: ensured.created, day: ensured.day };
  }
  const nowIso = new Date(now).toISOString();
  const written = writeJournal(ensured.day.id, (journal) => addObservationToJournal(journal, observation, nowIso).journal, storage);
  return written.ok ? { ...written, added: true, createdDay: ensured.created } : written;
}

/** Saves the header fields (regime, bottom line, plan for tomorrow, notes). Invalid input is not saved. */
export function saveJournalFields(dayId, patch, { storage = localStorage } = {}) {
  const day = getWorkspaceDays(storage).find((item) => item?.id === dayId);
  const checked = applyJournalPatch(day ? migrateWorkspaceDayToV2(day).journal : null, patch);
  if (!checked.ok) return { ok: false, code: 'invalid-journal', message: checked.errors.join(' · ') };
  return writeJournal(dayId, (journal) => applyJournalPatch(journal, patch).journal, storage);
}

export function setJournalSetupStatus(dayId, obsId, status, { storage = localStorage } = {}) {
  return writeJournal(dayId, (journal) => setSetupStatus(journal, obsId, status), storage);
}

export function removeJournalObservation(dayId, obsId, { storage = localStorage } = {}) {
  return writeJournal(dayId, (journal) => removeObservationFromJournal(journal, obsId), storage);
}
