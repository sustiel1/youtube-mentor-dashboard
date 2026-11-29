// Inbox of rule candidates ("כללים ממתינים"). Every item waits for an explicit human decision:
// אשר / מזג / ערוך / דחה. Nothing here saves a rule automatically and nothing calls a model.
import { useState } from "react";
import { TimestampLink } from "@/components/summaryV2/SummaryScanCard";
import { RULE_KIND_LABELS, RULE_KINDS, SIMILARITY_SUGGEST_THRESHOLD } from "@/lib/brain/ruleModel";
import { SUMMARY_DOMAIN_LABELS, SUMMARY_DOMAINS } from "@/lib/summaryV2/schema";
import { BADGE, BUTTON, BUTTON_SECONDARY, FIELD, FIELD_INLINE } from "./styles";

const BUTTON_PRIMARY = `${BUTTON} bg-emerald-600 text-white hover:bg-emerald-700`;
const BUTTON_DANGER = `${BUTTON} border border-red-200 bg-white text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:bg-zinc-900 dark:text-red-300`;

const percent = (score) => `${Math.round(score * 100)}%`;

function InboxItem({ item, onApprove, onMerge, onEdit, onReject }) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState({ if: item.if || "", then: item.then || "", kind: item.kind, domain: item.domain });
  const [mergeTarget, setMergeTarget] = useState(item.similar[0]?.cardId || "");
  const bestMatch = item.similar[0] || null;
  const target = item.similar.some((match) => match.cardId === mergeTarget) ? mergeTarget : (bestMatch?.cardId || "");

  const startEdit = () => {
    setDraft({ if: item.if || "", then: item.then || "", kind: item.kind, domain: item.domain });
    setIsEditing(true);
  };
  const saveEdit = () => { if (onEdit(item.id, draft)) setIsEditing(false); };

  return (
    <li data-testid="inbox-item" data-inbox-id={item.id} className="space-y-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={BADGE}>{RULE_KIND_LABELS[item.kind] || RULE_KIND_LABELS.rule}</span>
        <span className={BADGE}>{SUMMARY_DOMAIN_LABELS[item.domain] || item.domain}</span>
      </div>

      {isEditing ? (
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
            אם
            <textarea data-testid="inbox-edit-if" rows={2} value={draft.if} onChange={(event) => setDraft({ ...draft, if: event.target.value })} className={`${FIELD} mt-0.5`} />
          </label>
          <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
            אז
            <textarea data-testid="inbox-edit-then" rows={2} value={draft.then} onChange={(event) => setDraft({ ...draft, then: event.target.value })} className={`${FIELD} mt-0.5`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <select aria-label="סוג הכלל" value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value })} className={FIELD_INLINE}>
              {RULE_KINDS.map((kind) => <option key={kind} value={kind}>{RULE_KIND_LABELS[kind]}</option>)}
            </select>
            <select aria-label="תחום הכלל" value={draft.domain} onChange={(event) => setDraft({ ...draft, domain: event.target.value })} className={FIELD_INLINE}>
              {SUMMARY_DOMAINS.map((domain) => <option key={domain} value={domain}>{SUMMARY_DOMAIN_LABELS[domain]}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <button type="button" data-testid="inbox-edit-save" onClick={saveEdit} className={BUTTON_PRIMARY}>שמור עריכה</button>
            <button type="button" onClick={() => setIsEditing(false)} className={BUTTON_SECONDARY}>ביטול</button>
          </div>
        </div>
      ) : (
        <p data-testid="inbox-item-text" className="text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
          {item.if && <><span className="font-semibold">אם</span> {item.if} </>}
          {item.then && <><span className="font-semibold">אז</span> {item.then}</>}
        </p>
      )}

      {item.evidence.map((evidence, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
          <span>מקור: {evidence.mentor || evidence.videoTitle || evidence.videoId}</span>
          <TimestampLink videoId={evidence.videoId} t={evidence.t} verified={evidence.tVerified} />
          {evidence.quote && <span>״{evidence.quote}״</span>}
        </div>
      ))}

      {item.exactCardId && (
        <p data-testid="inbox-exact-match" className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          כלל בניסוח זהה כבר קיים — ״אשר״ יוסיף את הראיה לכרטיס הקיים.
        </p>
      )}
      {!item.exactCardId && bestMatch && bestMatch.score >= SIMILARITY_SUGGEST_THRESHOLD && (
        <p data-testid="inbox-similar-match" className="text-xs font-semibold text-amber-700 dark:text-amber-400">
          דומה לכלל קיים (<span className="tabular-nums">{percent(bestMatch.score)}</span>): {bestMatch.title} — מומלץ למזג.
        </p>
      )}

      {!isEditing && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="inbox-approve" onClick={() => onApprove(item.id)} className={BUTTON_PRIMARY}>אשר</button>
          <button
            type="button"
            data-testid="inbox-merge"
            disabled={!target}
            title={target ? "הוסף את הראיה לכלל הקיים שנבחר" : "אין כלל קיים דומה למיזוג"}
            onClick={() => onMerge(item.id, target)}
            className={BUTTON_SECONDARY}
          >
            מזג
          </button>
          {item.similar.length > 0 && (
            <select aria-label="כלל יעד למיזוג" data-testid="inbox-merge-target" value={target} onChange={(event) => setMergeTarget(event.target.value)} className={`${FIELD_INLINE} max-w-[16rem]`}>
              {item.similar.map((match) => (
                <option key={match.cardId} value={match.cardId}>{percent(match.score)} · {match.title}</option>
              ))}
            </select>
          )}
          <button type="button" data-testid="inbox-edit" onClick={startEdit} className={BUTTON_SECONDARY}>ערוך</button>
          <button type="button" data-testid="inbox-reject" onClick={() => onReject(item.id)} className={BUTTON_DANGER}>דחה</button>
        </div>
      )}
    </li>
  );
}

/**
 * @param {{
 *   pending: object[], onScan: () => void,
 *   onApprove: (id: string) => void, onMerge: (id: string, cardId: string) => void,
 *   onEdit: (id: string, patch: object) => boolean, onReject: (id: string) => void,
 * }} props
 */
export function RuleInboxPanel({ pending, onScan, onApprove, onMerge, onEdit, onReject }) {
  return (
    <div data-testid="rule-inbox-panel" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          מועמדים שחולצו מקומית מסיכומי ymd_summary_v2 שמורים. שום כלל לא נשמר בלי החלטה שלך.
        </p>
        <button type="button" data-testid="inbox-scan" onClick={onScan} className={BUTTON_SECONDARY}>סרוק סיכומים שמורים</button>
      </div>
      {pending.length === 0 ? (
        <p data-testid="inbox-empty" className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
          אין כללים ממתינים.
        </p>
      ) : (
        <ul className="space-y-2">
          {pending.map((item) => (
            <InboxItem key={`${item.id}:${item.ruleId}`} item={item} onApprove={onApprove} onMerge={onMerge} onEdit={onEdit} onReject={onReject} />
          ))}
        </ul>
      )}
    </div>
  );
}
