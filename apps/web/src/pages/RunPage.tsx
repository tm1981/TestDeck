import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { get, patch } from "../api";
import { MarkBar, useMarking } from "../components/marking";
import { StatusBar, StatusMark, statusLabel } from "../components/ui";
import { TaskDrawer } from "../components/TaskDrawer";
import { Markdown } from "../markdown";

const isUntested = (r: any) => r.status === "todo" || r.status === "in_progress";

export function RunPage() {
  const { runId = "" } = useParams();
  const qc = useQueryClient();
  const [currentId, setCurrentId] = useState<string | null>(null); // task id, so the highlight survives list changes
  const [expanded, setExpanded] = useState(false);
  const [remainingOnly, setRemainingOnly] = useState(false);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [draft, setDraft] = useState({ task: "", note: "" }); // belongs to one task, so it never lands on the next
  const run = useQuery({ queryKey: ["run", runId], queryFn: () => get<any>(`/api/v1/runs/${runId}`) });
  const marking = useMarking(`/api/v1/runs/${runId}/results`, (task, undone) => {
    if (undone) setCurrentId(task);
    qc.invalidateQueries({ queryKey: ["run", runId] });
  });
  const complete = useMutation({ mutationFn: () => patch(`/api/v1/runs/${runId}`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["run", runId] }) });
  const grouped = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const r of run.data?.results ?? []) {
      const rows = (g[(r.task?.tags ?? [])[0] ?? "untagged"] ??= []); // before the filter, so sections keep their place
      if (!remainingOnly || isUntested(r)) rows.push(r);
    }
    return Object.fromEntries(Object.entries(g).filter(([, rows]) => rows.length));
  }, [run.data, remainingOnly]);
  const visible = useMemo(() => Object.values(grouped).flat(), [grouped]); // same order as on screen
  // A task that left the list (filter, other run) falls back to the first one.
  const index = Math.max(visible.findIndex((r) => r.taskId === currentId), 0);
  const current = visible[index];
  const move = (by: number) => { setCurrentId(visible[Math.min(Math.max(index + by, 0), visible.length - 1)]?.taskId ?? null); setExpanded(false); };
  const note = draft.task === current?.taskId ? draft.note : "";
  const mark = async (status: string) => {
    const marked = current;
    // Move on at once, so the next key press can't land on the same task.
    const next = [...visible.slice(index + 1), ...visible.slice(0, index)].find(isUntested) ?? marked;
    setCurrentId(next.taskId);
    const saved = await marking.mark({ task: marked.taskId, title: marked.task?.title ?? "", from: marked, status, note: note || undefined });
    if (saved) setDraft((d) => (d.task === marked.taskId ? { task: "", note: "" } : d));
    else setCurrentId(marked.taskId);
  };
  const countOf = (s: string) => (run.data?.results ?? []).filter((r: any) => r.status === s).length;
  const total = run.data?.results?.length ?? 0;
  const done = total - countOf("todo");
  const progress = { total, done, passed: countOf("passed"), failed: countOf("failed"), blocked: countOf("blocked"), percent: total ? Math.round((done / total) * 100) : 0 };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (drawer) return; // the task panel covers the list: don't mark what's behind it
      if (e.ctrlKey || e.metaKey || e.altKey) return; // never hijack Ctrl+P etc.
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return; // let focused controls work
      if (run.data?.status !== "open") return;
      const key = e.key.toLowerCase();
      if (key === "u") return void marking.undo(); // works even when that was the last remaining task
      if (!current) return;
      if (key === "j") { e.preventDefault(); move(1); }
      else if (key === "k") { e.preventDefault(); move(-1); }
      else if (key === "enter") { e.preventDefault(); setExpanded((v) => !v); }
      else if (key === "p") mark("passed");
      else if (key === "f") { e.preventDefault(); mark("failed"); }
      else if (key === "b") mark("blocked");
      else if (key === "s") mark("skipped");
      else if (key === "c") setDrawer(current.taskId);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [current, visible, run.data?.status, marking, note, drawer]);

  if (run.isError) return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load this run: {(run.error as Error).message}</p>;
  if (!run.data) return <p className="muted">Loading run…</p>;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          {run.data.build?.targetId && <p className="crumb"><Link to={`/targets/${run.data.build.targetId}`}>Back to checklist</Link></p>}
          <h1 className="page-title">Test run</h1>
          <p className="page-sub">Build {run.data.build?.version} ({run.data.build?.buildNumber}), {run.data.filterType} tasks <span className={`ml-1 ${run.data.status === "open" ? "badge-indigo" : "badge"}`}>{run.data.status}</span></p>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="checkbox" checked={remainingOnly} onChange={(e) => setRemainingOnly(e.target.checked)} /> Remaining only</label>
        {run.data.status === "open" && <button className="btn-primary ml-auto" onClick={() => complete.mutate()}>Complete run</button>}
      </div>
      <div>
        <div className="mb-2 flex justify-between text-sm muted"><span>{done} of {total} tested</span><span>{progress.percent}%</span></div>
        <StatusBar progress={progress} />
      </div>
      <p className="hidden flex-wrap gap-x-4 gap-y-1 text-sm muted lg:flex"><span><kbd>J</kbd> <kbd>K</kbd> move</span><span><kbd>Enter</kbd> steps</span><span><kbd>P</kbd> pass</span><span><kbd>F</kbd> fail</span><span><kbd>B</kbd> blocked</span><span><kbd>S</kbd> skip</span><span><kbd>U</kbd> undo</span><span><kbd>C</kbd> comment</span></p>

      {current && (
        <div className="card ring-2 ring-indigo-500/60">
          <div className="flex flex-wrap justify-between gap-2">
            <b dir="auto" className="text-base">{index + 1}. {current.task?.title}</b>
            <span className="flex items-center gap-2 text-sm"><StatusMark status={current.status} />{statusLabel(current.status)}</span>
          </div>
          {expanded ? (
            <div className="mt-4 space-y-3">
              <Markdown text={current.task?.description ?? ""} />
              <ol className="list-decimal space-y-1 pl-5">{(current.task?.steps ?? []).map((s: string, i: number) => <li key={i} dir="auto">{s}</li>)}</ol>
              <p><b>Expected:</b> <span dir="auto">{current.task?.expected}</span></p>
              {current.note && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Note: {current.note}</p>}
              <div className="flex flex-wrap gap-2">
                <button className="btn-success" onClick={() => mark("passed")}>Pass</button>
                <button className="btn-danger" onClick={() => mark("failed")}>Fail</button>
                <button className="btn-ghost" onClick={() => mark("blocked")}>Blocked</button>
                <button className="btn-ghost" onClick={() => mark("skipped")}>Skip</button>
                <button className="btn-ghost" onClick={() => setDrawer(current.taskId)}>Comment</button>
              </div>
              <input className="input" placeholder="Note to save with the result (optional)" value={note} onChange={(e) => setDraft({ task: current.taskId, note: e.target.value })} />
            </div>
          ) : (
            <button className="btn-ghost btn-sm mt-3" onClick={() => setExpanded(true)}>Show steps and result buttons</button>
          )}
        </div>
      )}
      {Object.entries(grouped).map(([tag, rows]) => (
        <section key={tag}>
          <h2 className="section-title">{tag}</h2>
          <div className="card mt-2 divide-y divide-zinc-100 p-1 dark:divide-white/5">
            {rows.map((r: any) => (
              <button key={r.id} onClick={() => { setCurrentId(r.taskId); setExpanded(true); }} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ${current?.id === r.id ? "bg-indigo-50 dark:bg-indigo-500/10" : "row-hover"}`}>
                <StatusMark status={r.status} /><span dir="auto" className="font-medium">{r.task?.title}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <MarkBar marking={marking} />
      {drawer && <TaskDrawer taskId={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
