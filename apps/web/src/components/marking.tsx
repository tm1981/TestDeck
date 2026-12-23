import { useEffect, useRef, useState } from "react";
import { post } from "../api";
import { Icon, StatusMark, statusLabel } from "./ui";

type Mark = { task: string; title: string; from: { status: string; note?: string }; status: string; note?: string };
type Last = {
  task: string; title: string; status: string; oldNote: string;
  result: { runId: string; updatedAt: number };
  askNote: boolean; noteSaved: boolean; canUndo: boolean;
};
const HIDE_AFTER_MS = 10_000;

/**
 * Saves results to `url` and remembers the last one for `MarkBar`: a failure
 * asks what went wrong, and any change can be undone. The result is saved
 * before the note is asked for, so ignoring the question loses nothing.
 */
export function useMarking(url: string, onSaved: (task: string, undone?: boolean) => void) {
  const [last, setLast] = useState<Last | null>(null);
  const [error, setError] = useState("");
  const draft = useRef<{ url: string; task: string; note: string } | null>(null); // typed, not saved yet

  const save = async (task: string, status: string, note?: string) => {
    const r = await post(url, { task, status, ...(note !== undefined ? { note } : {}) });
    return (r.result ?? r) as Last["result"];
  };
  /** Resolves to whether it worked; a failure is shown in the bar. */
  const attempt = async (what: string, action: () => Promise<void>) => {
    setError("");
    try { await action(); return true; } catch (e) { setError(`${what}: ${(e as Error).message}`); return false; }
  };
  // Moving on without pressing "Save note" still keeps what was typed.
  const keepDraft = async () => {
    const d = draft.current;
    draft.current = null;
    if (d) await post(d.url, { task: d.task, status: "failed", note: d.note });
  };

  const mark = ({ task, title, from, status, note }: Mark) => attempt("Couldn't save that result", async () => {
    if (draft.current?.task === task) draft.current = null; // re-marked: the note was about the old result
    else await keepDraft();
    const result = await save(task, status, note);
    const changed = from.status !== status;
    setLast({ task, title, status, oldNote: from.note ?? "", result, askNote: status === "failed" && note === undefined, noteSaved: !changed && note !== undefined, canUndo: changed });
    onSaved(task);
  });
  const saveNote = () => attempt("Couldn't save the note", async () => {
    const d = draft.current;
    if (!last) return;
    if (!d) { setLast(null); return; }
    const result = await save(d.task, "failed", d.note);
    draft.current = null;
    setLast({ ...last, result, askNote: false, noteSaved: true });
    onSaved(d.task);
  });
  const undo = () => attempt("Couldn't undo", async () => {
    if (!last?.canUndo) return;
    draft.current = null;
    await post(`/api/v1/runs/${last.result.runId}/results/${last.task}/undo`, { updatedAt: last.result.updatedAt });
    setLast(null);
    onSaved(last.task, true);
  });
  const dismiss = () => { draft.current = null; setLast(null); setError(""); };
  const typeNote = (note: string) => { if (last) draft.current = { url, task: last.task, note }; };

  // Leaving the page, or switching to another checklist or run.
  useEffect(() => () => { void keepDraft().catch(() => {}); setLast(null); setError(""); }, [url]);
  useEffect(() => {
    if (!last || last.askNote) return; // a question waits for its answer
    const timer = setTimeout(() => setLast(null), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [last]);

  return { last, error, mark, saveNote, undo, dismiss, typeNote };
}

/** Bar at the bottom of the page: what was just marked, Undo, and the note question after a failure. */
export function MarkBar({ marking: { last, error, saveNote, undo, dismiss, typeNote } }: { marking: ReturnType<typeof useMarking> }) {
  const input = useRef<HTMLInputElement>(null);
  const question = last?.askNote ? `${last.task} ${last.result.updatedAt}` : "";
  useEffect(() => { if (question) input.current?.focus({ preventScroll: true }); }, [question]);
  const message = last ? `${last.noteSaved ? "Note saved" : statusLabel(last.status)}: ${last.title}` : "";
  return (
    <div className="sticky bottom-3 z-20">
      <p role="status" className="sr-only">{message}</p>
      {(last || error) && (
        <div className="rounded-2xl border border-zinc-300 bg-white p-3 shadow-lg dark:border-white/15 dark:bg-zinc-900">
          {error && <p role="alert" className="mb-1 text-sm text-red-700 dark:text-red-300">{error}</p>}
          <div className="flex items-center gap-2">
            {last && <StatusMark status={last.status} />}
            <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium">{message}</span>
            {last?.canUndo && <button className="btn-ghost btn-sm shrink-0" onClick={undo}>Undo</button>}
            <button className="shrink-0 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10" aria-label="Dismiss" onClick={dismiss}><Icon name="close" /></button>
          </div>
          {last?.askNote && (
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveNote(); }}>
              <input key={question} ref={input} className="input" dir="auto" maxLength={2000} aria-label={`What went wrong with ${last.title}?`} placeholder="What went wrong? (optional)" defaultValue={last.oldNote} onChange={(e) => typeNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") dismiss(); }} />
              <button className="btn-primary shrink-0">Save note</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
