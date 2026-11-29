// "חוקי הברזל" drawer: approved rule cards split into מסחר / בנייה with instant local search,
// the inbox of pending rule candidates (human decision only), and the daily journal + exports.
// Everything here is local — the drawer sends no AI request and no network call.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { TimestampLink } from "@/components/summaryV2/SummaryScanCard";
import {
  extractRuleCandidates, RULE_KIND_LABELS, RULE_SEGMENT_LABELS, RULE_SEGMENTS, searchRuleCards, segmentForDomain,
} from "@/lib/brain/ruleModel";
import { createRuleStore } from "@/lib/brain/ruleStore";
import { getLocalVideos } from "@/lib/localVideoStore";
import { JournalPanel } from "./JournalPanel";
import { RuleInboxPanel } from "./RuleInboxPanel";
import { BADGE } from "./styles";

const TAB = "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors";
const TAB_ACTIVE = `${TAB} bg-indigo-600 text-white`;
const TAB_IDLE = `${TAB} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200`;
const LINK_BUTTON = "text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300";

const ACTION_FAILURES = {
  "not-pending": "הפריט כבר טופל",
  "not-found": "הפריט לא נמצא",
  "card-not-found": "כלל היעד לא נמצא",
  empty: "כלל חייב לכלול תנאי או פעולה",
};

function RuleCard({ card, onUpdate }) {
  const confidence = Math.max(1, Math.min(5, card.confidence || 1));
  const evidence = Array.isArray(card.evidence) ? card.evidence : [];
  return (
    <li data-testid="rule-card" data-rule-id={card.id} className="space-y-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
      <p className="text-sm leading-relaxed text-slate-900 dark:text-zinc-100">
        {card.if && <><span className="font-bold">אם</span> {card.if} </>}
        {card.then && <><span className="font-bold">אז</span> {card.then}</>}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={BADGE}>{RULE_KIND_LABELS[card.kind] || RULE_KIND_LABELS.rule}</span>
        <span className={BADGE} aria-label={`ביטחון ${confidence} מתוך 5`}>{"●".repeat(confidence)}{"○".repeat(5 - confidence)}</span>
        <span className={BADGE} data-testid="rule-evidence-count" data-count={evidence.length}>
          {evidence.length === 1 ? "ראיה אחת" : <><span className="tabular-nums">{evidence.length}</span>&nbsp;ראיות</>}
        </span>
        {card.pinned && <span className={`${BADGE} border-indigo-300 text-indigo-700 dark:border-indigo-500/40 dark:text-indigo-300`}>נעוץ</span>}
      </div>
      {evidence.map((item, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
          <span>{item.mentor || item.videoTitle || item.videoId}</span>
          <TimestampLink videoId={item.videoId} t={item.t} verified={item.tVerified} />
          {item.quote && <span>״{item.quote}״</span>}
        </div>
      ))}
      <div className="flex gap-3">
        <button type="button" data-testid="rule-pin" onClick={() => onUpdate(card.id, { pinned: !card.pinned })} className={LINK_BUTTON}>
          {card.pinned ? "בטל נעיצה" : "נעץ"}
        </button>
        <button type="button" onClick={() => onUpdate(card.id, { status: "retired" })} className={LINK_BUTTON}>הוצא משימוש</button>
      </div>
    </li>
  );
}

/**
 * @param {{ open: boolean, onClose: () => void }} props
 */
export function IronRulesDrawer({ open, onClose }) {
  const store = useMemo(() => createRuleStore(), []);
  const [tab, setTab] = useState("rules");
  const [cards, setCards] = useState([]);
  const [pending, setPending] = useState([]);
  const [readError, setReadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [segment, setSegment] = useState("trading");
  const [query, setQuery] = useState("");

  const refresh = useCallback(() => {
    try {
      setCards(store.listCards());
      setPending(store.listPending());
      setReadError("");
    } catch (error) {
      setReadError(error?.message || "קריאת הכללים נכשלה");
    }
  }, [store]);

  // Local extraction from the saved summaries: string work only, no model call.
  const scan = useCallback(({ announce }) => {
    try {
      const candidates = [];
      let unreadable = 0;
      for (const video of getLocalVideos()) {
        // One broken summary is skipped; it does not stop the scan.
        try { candidates.push(...extractRuleCandidates(video)); } catch { unreadable += 1; }
      }
      const result = store.ingestCandidates(candidates);
      setActionError("");
      if (announce) toast.success(result.added > 0 ? `נוספו ${result.added} כללים ממתינים` : "אין כללים חדשים בסיכומים השמורים");
      if (unreadable > 0) toast.error(`${unreadable} סיכומים לא נקראו ודולגו`);
    } catch (error) {
      setActionError(error?.message || "סריקת הסיכומים נכשלה");
    }
    refresh();
  }, [refresh, store]);

  // The drawer is the only writer of the rule stores: every action below ends with refresh().
  useEffect(() => {
    if (open) scan({ announce: false });
  }, [open, scan]);

  // A failed write is shown in the banner and as a toast — never reported as success.
  const act = (action, successMessage) => {
    try {
      const result = action();
      if (!result.ok) {
        toast.error(ACTION_FAILURES[result.reason] || "הפעולה נכשלה");
        return false;
      }
      setActionError("");
      toast.success(typeof successMessage === "function" ? successMessage(result) : successMessage);
      return true;
    } catch (error) {
      const message = error?.message || "הפעולה נכשלה";
      setActionError(message);
      toast.error(message);
      return false;
    } finally {
      refresh();
    }
  };

  const counts = useMemo(() => {
    const totals = { trading: 0, building: 0, general: 0 };
    for (const card of cards) if (card.status !== "retired") totals[segmentForDomain(card.domain)] += 1;
    return totals;
  }, [cards]);
  const segments = RULE_SEGMENTS.filter((value) => value !== "general" || counts.general > 0);
  const shown = useMemo(() => searchRuleCards(cards, { query, segment }), [cards, query, segment]);
  const activeCount = counts.trading + counts.building + counts.general;
  const errorMessage = readError || actionError;

  return (
    <Sheet open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose?.(); }}>
      <SheetContent side="right" dir="rtl" data-testid="iron-rules-drawer" className="flex w-full flex-col gap-0 p-0 text-right sm:max-w-xl">
        <SheetHeader className="space-y-1 border-b border-slate-200 px-4 py-3 dark:border-zinc-800">
          <SheetTitle className="text-right">חוקי הברזל שלי</SheetTitle>
          <SheetDescription className="text-right">
            כללים שאישרת מתוך סיכומי הסרטונים, כללים שממתינים להחלטה, והיומן היומי. הכול מקומי — ללא קריאות AI.
          </SheetDescription>
          <div role="tablist" className="flex flex-wrap gap-2 pt-1">
            <button type="button" role="tab" aria-selected={tab === "rules"} data-testid="brain-tab-rules" onClick={() => setTab("rules")} className={tab === "rules" ? TAB_ACTIVE : TAB_IDLE}>
              חוקי הברזל (<span className="tabular-nums">{activeCount}</span>)
            </button>
            <button type="button" role="tab" aria-selected={tab === "inbox"} data-testid="brain-tab-inbox" onClick={() => setTab("inbox")} className={tab === "inbox" ? TAB_ACTIVE : TAB_IDLE}>
              ממתינים (<span className="tabular-nums" data-testid="inbox-count">{pending.length}</span>)
            </button>
            <button type="button" role="tab" aria-selected={tab === "journal"} data-testid="brain-tab-journal" onClick={() => setTab("journal")} className={tab === "journal" ? TAB_ACTIVE : TAB_IDLE}>
              יומן וייצוא
            </button>
          </div>
        </SheetHeader>

        {/* The scroller is LTR and its content RTL, so the vertical scrollbar sits on the right. */}
        <div dir="ltr" className="min-h-0 flex-1 overflow-y-auto">
          <div dir="rtl" className="space-y-3 px-4 py-3 text-right">
            {errorMessage && (
              <div role="alert" data-testid="brain-storage-error" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
                {errorMessage}
              </div>
            )}

            {tab === "rules" && (
              <div data-testid="rules-panel" className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {segments.map((value) => (
                    <button key={value} type="button" data-testid={`rules-segment-${value}`} aria-pressed={segment === value} onClick={() => setSegment(value)} className={segment === value ? TAB_ACTIVE : TAB_IDLE}>
                      {RULE_SEGMENT_LABELS[value]} (<span className="tabular-nums">{counts[value]}</span>)
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  data-testid="rules-search"
                  aria-label="חיפוש בחוקי הברזל"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="חיפוש מיידי בכללים…"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                {shown.length === 0 ? (
                  <p data-testid="rules-empty" className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                    {query.trim() ? "אין כלל שמתאים לחיפוש." : `אין עדיין כללים ב״${RULE_SEGMENT_LABELS[segment]}״. אשר כללים בלשונית ״ממתינים״.`}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {shown.map((card) => (
                      <RuleCard key={card.id} card={card} onUpdate={(cardId, patch) => act(() => store.updateCard(cardId, patch), "הכלל עודכן")} />
                    ))}
                  </ul>
                )}
              </div>
            )}

            {tab === "inbox" && (
              <RuleInboxPanel
                pending={pending}
                onScan={() => scan({ announce: true })}
                onApprove={(id) => act(() => store.approve(id), (result) => (result.created ? "הכלל אושר ונוסף לחוקי הברזל" : "הראיה נוספה לכלל קיים"))}
                onMerge={(id, cardId) => act(() => store.merge(id, cardId), "הראיה מוזגה לכלל הקיים")}
                onEdit={(id, patch) => act(() => store.edit(id, patch), "העריכה נשמרה")}
                onReject={(id) => act(() => store.reject(id), "הכלל נדחה")}
              />
            )}

            {tab === "journal" && <JournalPanel ruleCards={cards} />}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
