// Domain card — renders the `domainBlock` of a ymd_summary_v2 summary with the template of its domain
// (markets / macro / AI & dev / general). Sections and cells without data are not rendered.
import { DOMAIN_TEMPLATES, ENUM_LABELS, getRenderableSections } from "@/lib/summaryV2/templates";
import { TimestampLink } from "./SummaryScanCard";

const TONE_CLASS = {
  positive: "border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/30 dark:bg-emerald-500/5",
  negative: "border-red-200 bg-red-50/60 dark:border-red-500/30 dark:bg-red-500/5",
  neutral: "border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-950",
};

const REGIME_CLASS = {
  "risk-on": "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300",
  "risk-off": "border-red-300 bg-red-50 text-red-800 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300",
  mixed: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300",
};

const hasValue = (value) => value !== undefined && value !== null && value !== "";

function formatIsraelDateTime(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return String(value);
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(ms);
}

function Cell({ column, row, videoId }) {
  const value = row[column.key];
  if (column.type === "time") return <TimestampLink videoId={videoId} t={row.t} verified={row.tVerified} />;
  if (!hasValue(value)) return null;
  if (column.type === "enum") return <span>{ENUM_LABELS[column.enumKey]?.[value] || String(value)}</span>;
  if (column.type === "num") return <span dir="ltr" className="tabular-nums">{String(value)}</span>;
  if (column.type === "code") return <span dir="ltr" className="font-mono text-[13px]">{String(value)}</span>;
  if (column.type === "date") return <span dir="ltr" className="tabular-nums">{formatIsraelDateTime(value)}</span>;
  return <span>{String(value)}</span>;
}

function SectionTable({ section, rows, videoId, renderRowAction }) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row === "object");
  // A column appears only when at least one row has a value for it.
  const columns = section.columns.filter((column) => list.some((row) => hasValue(row[column.key])));
  if (list.length === 0 || columns.length === 0) return null;
  // Optional per-row action (for example "הוסף ליומן"); the column exists only when a row has one.
  const actions = renderRowAction ? list.map((row) => renderRowAction(section.key, row)) : [];
  const hasActions = actions.some(Boolean);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
            {columns.map((column) => (
              <th key={column.key} scope="col" className="px-2 py-1.5 text-start font-semibold whitespace-nowrap">{column.label}</th>
            ))}
            {hasActions && <th scope="col" className="px-2 py-1.5 text-start font-semibold whitespace-nowrap">יומן</th>}
          </tr>
        </thead>
        <tbody>
          {list.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-slate-100 last:border-b-0 dark:border-zinc-900">
              {columns.map((column) => (
                <td key={column.key} className="px-2 py-1.5 align-top text-start text-slate-800 dark:text-zinc-200">
                  <Cell column={column} row={row} videoId={videoId} />
                </td>
              ))}
              {hasActions && <td className="px-2 py-1.5 align-top text-start whitespace-nowrap">{actions[rowIndex]}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ItemList({ items, videoId }) {
  const list = (Array.isArray(items) ? items : [])
    .map((item) => (typeof item === "string" ? { text: item } : item))
    .filter((item) => item && hasValue(item.text));
  if (list.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {list.map((item, index) => (
        <li key={index} className="flex items-start gap-2 text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
          <span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
          <span className="min-w-0 flex-1">
            {item.text}
            {item.quote && <span className="mt-0.5 block text-xs text-slate-500 dark:text-zinc-400">״{item.quote}״</span>}
          </span>
          <TimestampLink videoId={videoId} t={item.t} verified={item.tVerified} />
        </li>
      ))}
    </ul>
  );
}

function Regime({ value }) {
  const regime = typeof value === "string" ? { value } : value || {};
  if (!hasValue(regime.value)) return null;
  const style = REGIME_CLASS[String(regime.value).toLowerCase()] || REGIME_CLASS.mixed;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span dir="ltr" className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-bold ${style}`}>{regime.value}</span>
      {regime.why && <span className="text-slate-700 dark:text-zinc-300">{regime.why}</span>}
    </div>
  );
}

function CodeSnippets({ items, videoId }) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item && hasValue(item.code));
  if (list.length === 0) return null;
  return (
    <div className="space-y-2">
      {list.map((item, index) => (
        <figure key={index}>
          <figcaption className="mb-1 flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400">
            {item.lang && <span dir="ltr" className="font-mono font-semibold">{item.lang}</span>}
            {item.purpose && <span className="min-w-0 flex-1">{item.purpose}</span>}
            <TimestampLink videoId={videoId} t={item.t} verified={item.tVerified} />
          </figcaption>
          <pre dir="ltr" className="overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 text-left text-xs leading-relaxed text-slate-100"><code>{item.code}</code></pre>
        </figure>
      ))}
    </div>
  );
}

function Frameworks({ items }) {
  const list = (Array.isArray(items) ? items : []).filter((item) => item && hasValue(item.name));
  if (list.length === 0) return null;
  return (
    <ul className="space-y-1.5 text-sm text-slate-800 dark:text-zinc-200">
      {list.map((item, index) => (
        <li key={index}>
          <span className="font-semibold">{item.name}</span>
          {Array.isArray(item.components) && item.components.length > 0 && (
            <span className="text-slate-600 dark:text-zinc-400"> — {item.components.join(" · ")}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Freshness({ value }) {
  if (!value || typeof value !== "object") return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-zinc-300">
      {value.maybeOutdated === true && (
        <span className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">ייתכן שהתיישן</span>
      )}
      {value.publishedAt && <span>פורסם: <span dir="ltr" className="tabular-nums">{value.publishedAt}</span></span>}
      {value.why && <span>{value.why}</span>}
    </div>
  );
}

function SectionBody({ section, block, videoId, renderRowAction }) {
  const value = block[section.key];
  switch (section.type) {
    case "text": return <p className="text-sm leading-relaxed text-slate-800 dark:text-zinc-200">{String(value)}</p>;
    case "regime": return <Regime value={value} />;
    case "table": return <SectionTable section={section} rows={value} videoId={videoId} renderRowAction={renderRowAction} />;
    case "list": return <ItemList items={value} videoId={videoId} />;
    case "code": return <CodeSnippets items={value} videoId={videoId} />;
    case "frameworks": return <Frameworks items={value} />;
    case "freshness": return <Freshness value={value} />;
    default: return null;
  }
}

function SectionCard({ label, tone = "neutral", children }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${TONE_CLASS[tone] || TONE_CLASS.neutral}`}>
      <h4 className="mb-1.5 text-xs font-bold text-slate-600 dark:text-zinc-300">{label}</h4>
      {children}
    </div>
  );
}

/**
 * @param {{
 *   domain: string, domainBlock: object, videoId: string,
 *   renderRowAction?: (sectionKey: string, row: object) => import("react").ReactNode,
 * }} props
 */
export function SummaryDomainBlock({ domain, domainBlock, videoId, renderRowAction }) {
  const sections = getRenderableSections(domain, domainBlock);
  if (!DOMAIN_TEMPLATES[domain] || sections.length === 0) return null;
  return (
    <div dir="rtl" data-testid="summary-domain-block" data-domain={domain} className="space-y-2 text-right">
      {sections.map((section) => {
        if (section.type === "pair") {
          return (
            <div key="pair" className="grid gap-2 sm:grid-cols-2">
              {[section.left, section.right].map((side) => (
                Array.isArray(domainBlock[side.key]) && domainBlock[side.key].length > 0 ? (
                  <SectionCard key={side.key} label={side.label} tone={side.tone}>
                    <ItemList items={domainBlock[side.key]} videoId={videoId} />
                  </SectionCard>
                ) : null
              ))}
            </div>
          );
        }
        return (
          <SectionCard key={section.key} label={section.label} tone={section.tone}>
            <SectionBody section={section} block={domainBlock} videoId={videoId} renderRowAction={renderRowAction} />
          </SectionCard>
        );
      })}
    </div>
  );
}
