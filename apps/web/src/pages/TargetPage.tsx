import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post, STATUS_ICON } from "../api";
import { Markdown } from "../markdown";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "remaining", label: "Remaining" },
  { id: "passed", label: "✅ Passed" },
  { id: "failed", label: "❌ Failed" },
] as const;

function MarkButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition active:scale-95 ${active ? "bg-indigo-600 text-white shadow" : "border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}>{children}</button>;
}

export function TargetPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [newTitle, setNewTitle] = useState("");
  const [newTags, setNewTags] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [showBuilds, setShowBuilds] = useState(false);

  const data = useQuery({ queryKey: ["checklist", id], queryFn: () => get<any>(`/api/v1/targets/${id}/checklist`) });
  const builds = useQuery({ queryKey: ["builds", id], queryFn: () => get<any[]>(`/api/v1/targets/${id}/builds`), enabled: showBuilds });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["checklist", id] }); qc.invalidateQueries({ queryKey: ["tree"] }); };
  const mark = useMutation({
    // Only send a note when the tester actually typed one — otherwise the
    // previous note is preserved (server keeps it when note is omitted).
    mutationFn: ({ taskId, status }: { taskId: string; status: string }) => post(`/api/v1/targets/${id}/results`, { task: taskId, status, ...(notes[taskId] !== undefined ? { note: notes[taskId] } : {}) }),
    onSuccess: refresh,
  });
  const addTask = useMutation({
    mutationFn: () => post("/api/v1/tasks", {
      project: data.data.project.id, apps: [data.data.app.id], title: newTitle,
      tags: newTags.split(",").map((s) => s.trim()).filter(Boolean), priority: "medium", type: "manual",
    }),
    onSuccess: () => { setNewTitle(""); setNewTags(""); setShowAdd(false); refresh(); },
  });

  const items = useMemo(() => {
    const all = data.data?.items ?? [];
    if (filter === "remaining") return all.filter((i: any) => i.status === "todo" || i.status === "in_progress");
    if (filter === "passed" || filter === "failed") return all.filter((i: any) => i.status === filter);
    return all;
  }, [data.data, filter]);
  const grouped = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const i of items) { const k = (i.tags ?? [])[0] ?? "untagged"; (g[k] ??= []).push(i); }
    return g;
  }, [items]);
  const p = data.data?.progress;
  const fmtDate = (v: any) => v ? new Date(v).toLocaleString() : "";

  if (data.isError) return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load this platform: {(data.error as Error).message}</p>;
  if (!data.data) return <p className="muted">Loading…</p>;
  const { target, app, project, latestBuild } = data.data;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header>
        <p className="text-sm muted">
          <Link to={`/projects/${project.slug}`} className="hover:underline">{project.icon} {project.name}</Link>
          {" / "}
          <Link to={`/projects/${project.slug}/apps/${app.slug}`} className="hover:underline">{app.name}</Link>
          {" / "}
          <span className="font-medium text-zinc-700 dark:text-zinc-200">{target.displayName}</span>
        </p>
        <h1 className="page-title mt-1">{target.displayName}</h1>
        <p className="page-sub">
          {latestBuild ? <>Testing against <b>v{latestBuild.version} ({latestBuild.buildNumber})</b> · {latestBuild.channel} · {fmtDate(latestBuild.createdAt)}</> : "No build registered yet — marking an item creates one automatically."}
          {target.distributionNotes ? <> · {target.distributionNotes}</> : null}
        </p>
      </header>

      <section className="card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-40 flex-1">
            <div className="mb-1.5 flex justify-between text-sm"><span className="font-medium">{p?.done ?? 0} of {p?.total ?? 0} tested</span><span className="muted">{p?.percent ?? 0}%</span></div>
            <div className="progress-track" role="progressbar" aria-valuenow={p?.percent ?? 0} aria-valuemin={0} aria-valuemax={100}><div className="progress-fill" style={{ width: `${p?.percent ?? 0}%` }} /></div>
          </div>
          <span className="badge-green">✅ {p?.passed ?? 0} passed</span>
          <span className="badge-red">❌ {p?.failed ?? 0} failed</span>
          {(p?.blocked ?? 0) > 0 && <span className="badge">⛔ {p.blocked} blocked</span>}
          <button className="btn-primary" onClick={() => setShowAdd(!showAdd)}>+ Add task</button>
        </div>
        {mark.isError && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't mark that item: {(mark.error as Error).message}</p>}
        {showAdd && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-200 pt-4 dark:border-white/10">
            <input className="input min-w-64 flex-1" placeholder="What needs testing?" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newTitle && addTask.mutate()} autoFocus />
            <input className="input w-40" placeholder="tags, comma sep." value={newTags} onChange={(e) => setNewTags(e.target.value)} />
            <button className="btn-primary" disabled={!newTitle || addTask.isPending} onClick={() => addTask.mutate()}>Add</button>
            <span className="self-center text-xs muted">Agents can also add tasks via API / MCP — they appear here instantly.</span>
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)} className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${filter === f.id ? "bg-indigo-600 text-white shadow" : "border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300"}`}>{f.label}</button>
          ))}
        </div>
      </section>

      {Object.entries(grouped).map(([tag, list]) => (
        <section key={tag}>
          <h2 className="section-title">#{tag} <span className="normal-case tracking-normal">({list.length})</span></h2>
          <div className="card mt-2 divide-y divide-zinc-100 p-1 dark:divide-white/5">
            {list.map((item: any) => {
              const open = expanded === item.id;
              const isDone = item.status === "passed" || item.status === "skipped"; // failed/blocked still need attention
              return (
                <div key={item.id} className="rounded-xl px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => setExpanded(open ? null : item.id)} className="min-w-48 flex-1 text-left" aria-expanded={open}>
                      <span dir="auto" className={`font-medium ${isDone ? "text-zinc-500 line-through decoration-zinc-300 dark:decoration-zinc-600" : ""}`}>{item.title}</span>
                      {item.source !== "user" && <span className="badge-indigo ml-2">🤖 {item.source}</span>}
                      <span className="ml-2 text-zinc-400">{open ? "▾" : "▸"}</span>
                    </button>
                    <span className="hidden text-xs muted sm:inline">{STATUS_ICON[item.status]} {item.status.replace("_", " ")}{item.resultFilter && item.resultFilter !== "all" ? ` · ${item.resultFilter} run` : ""}{item.tester ? ` · ${item.tester}` : ""}</span>
                    <div className="flex flex-wrap gap-1.5">
                      <MarkButton active={item.status === "passed"} onClick={() => mark.mutate({ taskId: item.id, status: "passed" })}>✅ Pass</MarkButton>
                      <MarkButton active={item.status === "failed"} onClick={() => mark.mutate({ taskId: item.id, status: "failed" })}>❌ Fail</MarkButton>
                      <MarkButton active={item.status === "blocked"} onClick={() => mark.mutate({ taskId: item.id, status: "blocked" })}>⛔ Blocked</MarkButton>
                      <MarkButton active={item.status === "skipped"} onClick={() => mark.mutate({ taskId: item.id, status: "skipped" })}>⏭ Skip</MarkButton>
                    </div>
                  </div>
                  {open && (
                    <div className="mt-3 space-y-2 border-t border-zinc-100 pt-3 dark:border-white/5">
                      {item.description && <Markdown text={item.description} />}
                      {item.steps?.length > 0 && (
                        <ol className="list-decimal space-y-1 pl-5">{item.steps.map((s: string, i: number) => <li key={i} dir="auto">{s}</li>)}</ol>
                      )}
                      {item.expected && <p><b>Expected:</b> <span dir="auto">{item.expected}</span></p>}
                      {(item.status === "failed" || item.status === "blocked") && (
                        <div className="flex gap-2">
                          <input className="input" placeholder="What happened? (optional note)" defaultValue={item.note ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))} />
                          <button className="btn-primary shrink-0" onClick={() => mark.mutate({ taskId: item.id, status: item.status })}>Save note</button>
                        </div>
                      )}
                      {item.note && !(item.status === "failed" || item.status === "blocked") && <p className="text-sm muted">Note: {item.note}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {!items.length && <p className="muted">Nothing here — try a different filter, or add a task above.</p>}

      <section className="card">
        <button className="flex w-full items-center justify-between font-semibold" onClick={() => setShowBuilds(!showBuilds)}>
          Builds <span className="text-xs font-normal muted">register a new build when the app changes — results reset to “todo” for it</span>
          <span>{showBuilds ? "▾" : "▸"}</span>
        </button>
        {showBuilds && (
          <div className="mt-3 space-y-3">
            <div className="divide-y divide-zinc-100 dark:divide-white/5">
              {builds.data?.map((b: any, i: number) => (
                <div key={b.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <b>v{b.version} ({b.buildNumber})</b><span className="badge">{b.channel}</span>
                  <span className="muted">{fmtDate(b.createdAt)}{b.createdBy ? ` · ${b.createdBy}` : ""}</span>
                  {builds.data?.[i + 1] && <Link className="ml-auto text-indigo-600 hover:underline dark:text-indigo-400" to={`/compare?a=${builds.data[i + 1].id}&b=${b.id}`}>Compare with previous</Link>}
                </div>
              ))}
              {!builds.data?.length && <p className="py-2 text-sm muted">No builds yet.</p>}
            </div>
            <RegisterBuildForm targetId={id} onDone={() => { refresh(); qc.invalidateQueries({ queryKey: ["builds", id] }); }} />
          </div>
        )}
      </section>
    </div>
  );
}

function RegisterBuildForm({ targetId, onDone }: { targetId: string; onDone: () => void }) {
  const [version, setVersion] = useState("2.3.0");
  const [buildNumber, setBuildNumber] = useState("48");
  const [channel, setChannel] = useState("internal");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await post("/api/v1/builds", { target: targetId, version: version.trim(), buildNumber: buildNumber.trim(), channel });
      setMsg(`Build v${version} (${buildNumber}) registered — the checklist now tests against it.`);
      onDone();
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 border-t border-zinc-100 pt-3 dark:border-white/5">
      <div className="field"><label className="field-label">Version</label><input required className="input w-28" value={version} onChange={(e) => setVersion(e.target.value)} /></div>
      <div className="field"><label className="field-label">Build number</label><input required className="input w-32" value={buildNumber} onChange={(e) => setBuildNumber(e.target.value)} /></div>
      <div className="field"><label className="field-label">Channel</label>
        <select className="input w-36" value={channel} onChange={(e) => setChannel(e.target.value)}>{["dev", "beta", "internal", "production"].map((c) => <option key={c}>{c}</option>)}</select>
      </div>
      <button className="btn-primary" disabled={busy || !version.trim() || !buildNumber.trim()}>{busy ? "Registering…" : "Register build"}</button>
      {msg && <span className="text-sm text-emerald-600 dark:text-emerald-400">{msg}</span>}
      {error && <span className="text-sm text-red-600 dark:text-red-400">{error}</span>}
    </form>
  );
}
