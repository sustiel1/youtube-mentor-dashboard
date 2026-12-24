// "אסטרטגיה ל-XMI" tab of the "חוקי הברזל" drawer.
// Flow: pick the source video → copy the Gem prompt → paste the JSON the Gem returned
// (`ymd_mentor_strategy_v1`) → see errors / warnings → export `xmi_trading_brain_rules_v1`.
// Nothing is saved and nothing is sent: no AI call and no network request leave this panel.
// The export is the clipboard or a downloaded file, which the user imports into XMI by hand.
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { copyJsonToClipboard, downloadJsonFile } from "@/lib/export/deliver";
import { parseMentorStrategyText } from "@/lib/export/mentorStrategy";
import { buildMentorStrategyGemPrompt } from "@/lib/export/mentorStrategyGemPrompt";
import { mentorOf, videoIdOf } from "@/lib/export/mentorStrategyVideo";
import { XMI_BRAIN_LIMITS } from "@/lib/export/xmiSignalCatalog";
import { toXmiTradingBrainRulesV1 } from "@/lib/export/xmiTradingBrainRules";
import { useMentors } from "@/hooks/useMentors";
import { useVideos } from "@/hooks/useVideos";
import { BADGE, BUTTON, BUTTON_SECONDARY, FIELD } from "./styles";

const BUTTON_PRIMARY = `${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`;
const LABEL = "block text-xs font-semibold text-slate-600 dark:text-zinc-300";
const SECTION = "space-y-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950";
const SECTION_TITLE = "text-xs font-bold text-slate-600 dark:text-zinc-300";
const NOTE = "text-xs text-slate-500 dark:text-zinc-400";
const MESSAGE_BOX = "space-y-1 rounded-lg border px-3 py-2 text-xs";
const ERROR_BOX = `${MESSAGE_BOX} border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300`;
const WARNING_BOX = `${MESSAGE_BOX} border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300`;
const SUCCESS_BOX = `${MESSAGE_BOX} border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300`;

const KIND_LABELS = { quant: "כלל כמותי", playbook: "כלל שיטה" };

function MessageList({ testId, isError, title, items }) {
  if (items.length === 0) return null;
  return (
    <div role={isError ? "alert" : "status"} data-testid={testId} className={isError ? ERROR_BOX : WARNING_BOX}>
      <p className="font-bold">{title}</p>
      <ul className="list-inside list-disc space-y-0.5">
        {items.map((item, index) => <li key={index}>{item}</li>)}
      </ul>
    </div>
  );
}

export function MentorStrategyPanel() {
  // The very same videos + mentor records the dashboard shows (shared react-query cache).
  const { data: allVideos = [] } = useVideos();
  const { data: mentorRecords = [] } = useMentors();
  const mentorsById = useMemo(() => new Map(mentorRecords.map((record) => [record.id, record])), [mentorRecords]);
  const nameOf = (item) => mentorOf(item, mentorsById);
  // Only videos with a YouTube id can be a strategy source (the rule id and link need it).
  const videos = useMemo(() => allVideos.filter((item) => videoIdOf(item)), [allVideos]);
  // Sorted, unique mentor names from ALL loaded videos, like the dashboard (empty names dropped) — feeds the picker.
  const mentors = useMemo(
    () => [...new Set(allVideos.map((item) => mentorOf(item, mentorsById)).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [allVideos, mentorsById],
  );
  const [selectedId, setSelectedId] = useState("");
  const [mentor, setMentor] = useState("");
  // The picker's choice is separate from the free-text name, so typing a custom name never hides videos.
  const [pickedMentor, setPickedMentor] = useState("");
  const [text, setText] = useState("");

  const visibleVideos = pickedMentor ? videos.filter((item) => nameOf(item) === pickedMentor) : videos;
  const video = videos.find((item) => item.id === selectedId) || null;
  const videoId = videoIdOf(video);
  const publishedAt = video?.publishedAt || "";
  const mentorName = mentor.trim();

  // Validation + conversion run locally on every change — pure string work, no model call.
  const result = useMemo(() => {
    if (!text.trim()) return null;
    const parsed = parseMentorStrategyText(text);
    if (!parsed.ok) return { ok: false, errors: [parsed.error], warnings: [], document: null };
    return toXmiTradingBrainRulesV1(parsed.value, { videoId, mentor: mentorName, publishedAt });
  }, [text, videoId, mentorName, publishedAt]);

  const rules = result?.document?.rules || [];
  const quantCount = rules.filter((rule) => rule.kind === "quant").length;
  // A valid answer with no strategies ("strategies": []) has nothing to export: XMI refuses an empty import.
  const isEmpty = Boolean(result?.ok) && rules.length === 0;
  const canExport = Boolean(result?.ok) && rules.length > 0;

  const handleSelectVideo = (id) => {
    setSelectedId(id);
    // The channel name is only a starting point: the user can shorten it to XMI's limit.
    setMentor(nameOf(videos.find((item) => item.id === id)));
  };

  const handlePickMentor = (name) => {
    setPickedMentor(name);
    // Choosing a mentor fills the name at once; "all mentors" keeps whatever name is typed.
    if (name) setMentor(name);
    // A selected video from another mentor would no longer be in the list, so clear it.
    if (name && nameOf(video) !== name) setSelectedId("");
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildMentorStrategyGemPrompt({ videoId, mentor: mentorName }));
      toast.success("הפרומפט הועתק — הדבק אותו ב-Gem יחד עם התמלול");
    } catch {
      toast.error("ההעתקה ללוח נכשלה");
    }
  };

  const handleExport = async (mode) => {
    if (!canExport) return;
    try {
      if (mode === "copy") {
        await copyJsonToClipboard(result.document);
        toast.success("הכללים הועתקו — הדבק אותם בייבוא של מוח הכללים ב-XMI");
      } else {
        downloadJsonFile(`xmi_trading_brain_rules_${videoId || "mentor"}.json`, result.document);
        toast.success("הקובץ הורד");
      }
    } catch {
      toast.error("ההעתקה ללוח נכשלה — השתמש בהורדת הקובץ");
    }
  };

  return (
    <div data-testid="mentor-strategy-panel" className="space-y-3">
      <p className={NOTE}>
        הופך אסטרטגיה של מנטור, כפי ש-Gem חילץ אותה מסרטון, לכללים שמוח כללי המסחר של XMI מייבא. הכול מקומי: בלי קריאת AI ובלי שליחה לרשת.
      </p>

      <div className={SECTION}>
        <p className={SECTION_TITLE}>1. סרטון המקור</p>
        <label className={LABEL}>
          בחר מנטור קיים
          <select data-testid="strategy-mentor-pick" value={pickedMentor} onChange={(event) => handlePickMentor(event.target.value)} className={`${FIELD} mt-0.5`}>
            <option value="">— כל המנטורים ({mentors.length}) —</option>
            {mentors.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          סרטון
          <select data-testid="strategy-video" value={selectedId} onChange={(event) => handleSelectVideo(event.target.value)} className={`${FIELD} mt-0.5`}>
            <option value="">— בלי בחירה: המזהה והמנטור נלקחים מה-JSON —</option>
            {visibleVideos.map((item) => (
              <option key={item.id} value={item.id}>{item.title || videoIdOf(item)}{nameOf(item) ? ` · ${nameOf(item)}` : ""}</option>
            ))}
          </select>
          {pickedMentor && visibleVideos.length === 0 && (
            <span data-testid="strategy-no-videos" className={`${NOTE} mt-0.5 block`}>
              אין למנטור הזה סרטון עם מזהה יוטיוב — אפשר להמשיך בלי לבחור סרטון: המזהה נלקח מה-JSON.
            </span>
          )}
        </label>
        <label className={LABEL}>
          <span className="flex items-center justify-between gap-2">
            <span>שם המנטור</span>
            <span dir="ltr" className={`tabular-nums ${mentorName.length > XMI_BRAIN_LIMITS.originMentor ? "text-red-600 dark:text-red-400" : "text-slate-400 dark:text-zinc-500"}`}>
              {mentorName.length}/{XMI_BRAIN_LIMITS.originMentor}
            </span>
          </span>
          <input type="text" data-testid="strategy-mentor" dir="auto" value={mentor} onChange={(event) => setMentor(event.target.value)} placeholder="למשל Micha.Stocks" className={`${FIELD} mt-0.5`} />
        </label>
      </div>

      <div className={SECTION}>
        <p className={SECTION_TITLE}>2. פרומפט ל-Gem</p>
        <p className={NOTE}>הפרומפט כולל את קטלוג האותות הסגור של XMI ואת מגבלות האורך שלו.</p>
        <button type="button" data-testid="strategy-copy-prompt" onClick={handleCopyPrompt} className={BUTTON_SECONDARY}>העתק פרומפט ל-Gem</button>
      </div>

      <div className={SECTION}>
        <label className={SECTION_TITLE} htmlFor="mentor-strategy-json">3. ה-JSON שה-Gem החזיר</label>
        <textarea
          id="mentor-strategy-json"
          data-testid="strategy-json"
          dir="ltr"
          rows={8}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={'{ "schema": "ymd_mentor_strategy_v1", "strategies": [ … ] }'}
          className={`${FIELD} font-mono text-xs`}
        />
        {result && <MessageList testId="strategy-errors" isError title="הייצוא חסום — יש לתקן:" items={result.errors} />}
        {result && <MessageList testId="strategy-warnings" isError={false} title="לתשומת לב:" items={result.warnings} />}
        {isEmpty && (
          <p role="status" data-testid="strategy-empty" className={WARNING_BOX}>
            ה-JSON תקין, אבל ה-Gem לא מצא בסרטון שיטת מסחר מוגדרת (<bdi dir="ltr">strategies</bdi> ריק) — אין מה לייצא ל-XMI.
          </p>
        )}
        {canExport && (
          <div role="status" data-testid="strategy-valid" data-rule-count={rules.length} className={SUCCESS_BOX}>
            <p className="font-bold">
              תקין — כללים מוכנים לייצוא: <span className="tabular-nums">{rules.length}</span> (כמותיים: <span className="tabular-nums">{quantCount}</span> · כללי שיטה: <span className="tabular-nums">{rules.length - quantCount}</span>)
            </p>
            <ul className="space-y-1">
              {rules.map((rule) => (
                <li key={rule.id} data-testid="strategy-rule" data-rule-kind={rule.kind} className="flex flex-wrap items-center gap-1.5">
                  <span className={BADGE}>{KIND_LABELS[rule.kind]}</span>
                  <span dir="auto">{rule.title}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className={SECTION}>
        <p className={SECTION_TITLE}>4. ייצוא ל-XMI (<bdi dir="ltr">xmi_trading_brain_rules_v1</bdi>)</p>
        <p className={NOTE}>כלל שמקורו במנטור נכנס ל-XMI כבוי, ונדלק רק בלחיצה שלך שם. ייבוא חוזר של אותה אסטרטגיה מעדכן את הכלל ולא משכפל אותו.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" data-testid="strategy-export-copy" disabled={!canExport} onClick={() => handleExport("copy")} className={BUTTON_PRIMARY}>העתק ל-XMI</button>
          <button type="button" data-testid="strategy-export-download" disabled={!canExport} onClick={() => handleExport("download")} className={BUTTON_SECONDARY}>הורד קובץ</button>
        </div>
      </div>
    </div>
  );
}
