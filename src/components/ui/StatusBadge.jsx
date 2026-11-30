// Single reusable badge for transcript/summary/saved/cost/expiry status.
// Replaces 8 ad-hoc badge implementations across the codebase.
import React from 'react';

const VARIANTS = {
  transcript: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
  summary:    'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300',
  saved:      'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  cost:       'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  expired:    'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  info:       'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  default:    'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300',
};

/**
 * @param {{ variant?: keyof VARIANTS, children: React.ReactNode, className?: string }} props
 */
export function StatusBadge({ variant = 'default', children, className = '' }) {
  const cls = VARIANTS[variant] ?? VARIANTS.default;
  return (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${cls} ${className}`.trim()}>
      {children}
    </span>
  );
}
