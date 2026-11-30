// Unified date/time formatter for Asia/Jerusalem (Israel clock).
// Use this instead of ad-hoc `new Intl.DateTimeFormat(…, { timeZone: "Asia/Jerusalem" })` calls.
const IL_TZ = 'Asia/Jerusalem';

/**
 * Format any date/ms/ISO string using Asia/Jerusalem timezone.
 * @param {Date|number|string} date
 * @param {Intl.DateTimeFormatOptions} [opts]
 */
export function formatIL(date, opts = {}) {
  const ms = date instanceof Date ? date.getTime() : Date.parse(date);
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('he-IL', { timeZone: IL_TZ, ...opts }).format(ms);
}

/** DD.MM.YYYY */
export function formatDateIL(date) {
  return formatIL(date, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** HH:MM (Israel time) */
export function formatTimeIL(date) {
  return formatIL(date, { hour: '2-digit', minute: '2-digit' });
}

/** DD.MM.YYYY HH:MM */
export function formatDateTimeIL(date) {
  return formatIL(date, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** YYYY-MM-DD key (same as workspaceDayModel.dateKeyIL) */
export function dateKeyIL(date = new Date()) {
  const ms = date instanceof Date ? date.getTime() : Date.parse(date);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: IL_TZ }).format(Number.isFinite(ms) ? ms : Date.now());
}
