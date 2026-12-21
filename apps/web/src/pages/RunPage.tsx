import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { get, post, patch, STATUS_ICON } from "../api";
import { TaskDrawer } from "../components/TaskDrawer";
import { Markdown } from "../markdown";

export function RunPage() {
  const { runId = "" } = useParams();
  const qc = useQueryClient();
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [remainingOnly, setRemainingOnly] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const run = useQuery({ queryKey: ["run", runId], queryFn: () => get<any>(`/api/v1/runs/${runId}`) });
  const record = useMutation({
    mutationFn: ({ task, status, note }: any) => post(`/api/v1/runs/${runId}/results`, { task, status, note }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["run", runId] }),
  });
  const complete = useMutation({ mutationFn: () => patch(`/api/v1/runs/${runId}`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["run", runId] }) });
  const visible = useMemo(() => {
    const rows = run.data?.results ?? [];
    return remainingOnly ? rows.filter((r: any) => r.status === "todo" || r.status === "in_progress") : rows;
  }, [run.data, remainingOnly]);
  // Clamp: marking the last remaining item (or toggling the filter) shrinks
  // the list, and reset when switching runs.
  useEffect(() => { setIndex(0); }, [runId]);
  useEffect(() => { setIndex((i) => Math.min(i, Math.max(visible.length - 1, 0))); }, [visible.length]);
  const current = visible[index];
  useEffect(() => { setNote(""); }, [current?.taskId]); // don't carry one task's note onto the next
  const done = (run.data?.results ?? []).filter((r: any) => r.status !== "todo").length;
  const total = run.data?.results?.length ?? 0;
  const grouped = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const r of visible) { const tag = (r.task?.tags ?? [])[0] ?? "untagged"; (g[tag] ??= []).push(r); }
    return g;
  }, [visible]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (drawer) return; // the task panel covers the list: don't mark what's behind it
      if (e.ctrlKey || e.metaKey || e.altKey) return; // never hijack Ctrl+P etc.
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return; // let focused controls work
      if (!current || run.data?.status !== "open") return;
      const key = e.key.toLowerCase();
      if (key === "j") { e.preventDefault(); setIndex((i) => Math.min(i + 1, visible.length - 1)); setExpanded(false); }
      else if (key === "k") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); setExpanded(false); }
      else if (key === "enter") { e.preventDefault(); setExpanded((v) => !v); }
      else if (key === "p") record.mutate({ task: current.taskId, status: "passed" });
      else if (key === "f") { const n = window.prompt("Failure note (optional):", note); if (n === null) return; record.mutate({ task: current.taskId, status: "failed", note: n }); }
      else if (key === "b") record.mutate({ task: current.taskId, status: "blocked" });
      else if (key === "s") record.mutate({ task: current.taskId, status: "skipped" });
      else if (key === "c") setDrawer(current.taskId);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [current, visible, run.data?.status, record, note, drawer]);

  if (run.isError) return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load this run: {(run.error as Error).message}</p>;
  if (!run.data) return <p className="muted">Loading run…</p>;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="page-title">Test run</h1>
          <p className="page-sub">v{run.data.build?.version} ({run.data.build?.buildNumber}) · {run.data.filterType} · <span className={run.data.status === "open" ? "badge-green" : "badge"}>{run.data.status}</span></p>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox" checked={remainingOnly} onChange={(e) => setRemainingOnly(e.target.checked)} /> Remaining only</label>
        {run.data.status === "open" && <button className="btn-success ml-auto" onClick={() => complete.mutate()}>Complete run</button>}
      </div>
      <div>
        <div className="mb-2 flex justify-between text-sm muted"><span>{done}/{total} done</span><span>{total ? Math.round((done / total) * 100) : 0}%</span></div>
        <div className="progress-track" role="progressbar" aria-valuenow={total ? Math.round((done / total) * 100) : 0} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
      </div>
      <p className="text-sm muted"><kbd>J</kbd>/<kbd>K</kbd> move · <kbd>Enter</kbd> expand · <kbd>P</kbd> passed · <kbd>F</kbd> failed · <kbd>B</kbd> blocked · <kbd>S</kbd> skip · <kbd>C</kbd> comment</p>

      {current && (
        <div className="card ring-2 ring-indigo-500/60">
          <div className="flex flex-wrap justify-between gap-2">
            <b dir="auto" className="text-base">{index + 1}. {current.task?.title}</b>
            <span className="badge">{STATUS_ICON[current.status]} {current.status.replace("_", " ")}</span>
          </div>
          {expanded ? (
            <div className="mt-4 space-y-3">
              <Markdown text={current.task?.description ?? ""} />
              <ol className="list-decimal space-y-1 pl-5">{(current.task?.steps ?? []).map((s: string, i: number) => <li key={i} dir="auto">{s}</li>)}</ol>
              <p><b>Expected:</b> <span dir="auto">{current.task?.expected}</span></p>
              {current.note && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Note: {current.note}</p>}
              <div className="flex flex-wrap gap-2">
                <button className="btn-success" onClick={() => record.mutate({ task: current.taskId, status: "passed" })}>✅ Passed (P)</button>
                <button className="btn-danger" onClick={() => record.mutate({ task: current.taskId, status: "failed", note })}>❌ Failed (F)</button>
                <button className="btn-ghost" onClick={() => record.mutate({ task: current.taskId, status: "blocked" })}>⛔ Blocked (B)</button>
                <button className="btn-ghost" onClick={() => record.mutate({ task: current.taskId, status: "skipped" })}>⏭️ Skip (S)</button>
                <button className="btn-ghost" onClick={() => setDrawer(current.taskId)}>💬 Comment (C)</button>
              </div>
              <input className="input" placeholder="Note for failed/blocked…" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          ) : (
            <button className="btn-quiet mt-3" onClick={() => setExpanded(true)}>Show steps & expected result (Enter)</button>
          )}
        </div>
      )}
      {Object.entries(grouped).map(([tag, rows]) => (
        <section key={tag}>
          <h2 className="section-title">#{tag}</h2>
          <div className="card mt-2 divide-y divide-zinc-100 p-1 dark:divide-white/5">
            {rows.map((r: any) => (
              <button key={r.id} onClick={() => { setIndex(visible.indexOf(r)); setExpanded(true); }} className={`flex w-full justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm ${current?.id === r.id ? "bg-indigo-50 dark:bg-indigo-500/10" : "row-hover"}`}>
                <span dir="auto" className="font-medium">{r.task?.title}</span><span className="shrink-0 muted">{STATUS_ICON[r.status]} {r.status}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {drawer && <TaskDrawer taskId={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
