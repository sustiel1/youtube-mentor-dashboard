// "שלח לזיכרון" button (plan §6.1). Shows "שולח…" while its request is in flight.
// Disabled when the hub is not online or another send is running (no double send).
export function SendToMemoryButton({ onClick, sending = false, disabled = false, disabledTitle, ariaLabel, label = 'שלח לזיכרון' }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick?.();
      }}
      disabled={disabled || sending}
      aria-busy={sending || undefined}
      aria-label={ariaLabel}
      title={disabled && disabledTitle ? disabledTitle : undefined}
      className="inline-flex items-center gap-1 rounded-md border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-zinc-900 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition-colors"
      data-memory-send
    >
      {sending ? 'שולח…' : label}
    </button>
  );
}
