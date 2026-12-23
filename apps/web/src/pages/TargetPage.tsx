import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../api";
import { Icon, shortPlatform, StatusBar, StatusMark, statusLabel } from "../components/ui";
import { Markdown } from "../markdown";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "remaining", label: "Remaining" },
  { id: "failed", label: "Failed" },
  { id: "blocked", label: "Blocked" },
  { id: "passed", label: "Passed" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];
const matches = (filter: FilterId, status: string) =>
  filter === "all" || (filter === "remaining" ? status === "todo" || status === "in_progress" : status === filter);

const MARKS = [
  { status: "passed", label: "Pass", on: "border-emerald-600 bg-emerald-600 text-white" },
  { status: "failed", label: "Fail", on: "border-red-600 bg-red-600 text-white" },
  { status: "blocked", label: "Blocked", on: "border-amber-400 bg-amber-400 text-amber-950" },
  { status: "skipped", label: "Skip", on: "border-zinc-500 bg-zinc-500 text-white dark:border-zinc-600 dark:bg-zinc-600" },
];

/** One joined control per task; the chosen result takes its status colour. */
function MarkControl({ title, status, onMark }: { title: string; status: string; onMark: (status: string) => void }) {
  return (
    <div role="group" aria-label={`Result for ${title}`} className="flex w-full sm:w-auto">
      {MARKS.map((m) => (
        <button key={m.status} aria-pressed={status === m.status} onClick={() => onMark(m.status)} className={`relative -ml-px flex-1 border px-3 py-2.5 text-sm font-medium transition-colors first:ml-0 first:rounded-l-lg last:rounded-r-lg focus-visible:z-20 sm:py-1.5 sm:text-xs ${status === m.status ? `z-10 ${m.on}` : "border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-white/15 dark:text-zinc-300 dark:hover:bg-white/10"}`}>{m.label}</button>
      ))}
    </div>
  );
}

export function TargetPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const asked = FILTERS.find((f) => f.id === params.get("show"))?.id ?? "all"; // e.g. ?show=failed from the dashboard
  const [filter, setFilter] = useState<FilterId>(asked);
  useEffect(() => { setFilter(asked); }, [id, asked]);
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
    return (data.data?.items ?? []).filter((i: any) => matches(filter, i.status));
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
        <p className="crumb">
          <Link to={`/projects/${project.slug}`}>{project.icon} {project.name}</Link>
          {" / "}
          <Link to={`/projects/${project.slug}/apps/${app.slug}`}>{app.name}</Link>
        </p>
        <h1 className="page-title mt-1">{shortPlatform(target.displayName, app.name, project.name)}</h1>
        <p className="page-sub">
          {latestBuild ? <>Testing build <b className="text-zinc-900 dark:text-zinc-100">{latestBuild.version} ({latestBuild.buildNumber})</b>, {latestBuild.channel}, added {new Date(latestBuild.createdAt).toLocaleDateString()}</> : "No build yet. Marking a task creates one for you."}
          {target.distributionNotes ? <span className="block">{target.distributionNotes}</span> : null}
        </p>
      </header>

      <section className="card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-40 flex-1">
            <div className="mb-2 flex justify-between text-sm"><span className="font-medium">{p?.done ?? 0} of {p?.total ?? 0} tested</span><span className="muted">{p?.percent ?? 0}%</span></div>
            <StatusBar progress={p} />
          </div>
          <button className="btn-ghost" aria-expanded={showAdd} onClick={() => setShowAdd(!showAdd)}>Add task</button>
        </div>
        {mark.isError && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't save that result: {(mark.error as Error).message}</p>}
        {showAdd && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-200 pt-4 dark:border-white/10">
            <input className="input min-w-64 flex-1" placeholder="What needs testing?" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newTitle && addTask.mutate()} autoFocus />
            <input className="input w-52" placeholder="Tags, comma separated" value={newTags} onChange={(e) => setNewTags(e.target.value)} />
            <button className="btn-primary" disabled={!newTitle || addTask.isPending} onClick={() => addTask.mutate()}>Add</button>
            {addTask.isError && <p className="w-full text-sm text-red-600 dark:text-red-400">Couldn't add the task: {(addTask.error as Error).message}</p>}
          </div>
        )}
        <div className="-mx-1.5 mt-3 flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${filter === f.id ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/5"}`}>{f.label} <span className="font-normal tabular-nums opacity-70">{data.data.items.filter((i: any) => matches(f.id, i.status)).length}</span></button>
          ))}
        </div>
      </section>

      {items.length > 0 && <div className="card p-0">
      {Object.entries(grouped).map(([tag, list]) => (
        <section key={tag} className="border-b border-zinc-200/80 px-1 pb-1.5 last:border-0 dark:border-white/10">
          <h2 className="section-title px-3 pb-0.5 pt-3.5">{tag} <span className="font-normal muted">{list.length}</span></h2>
          <div className="divide-y divide-zinc-100 dark:divide-white/5">
            {list.map((item: any) => {
              const open = expanded === item.id;
              const isDone = item.status === "passed" || item.status === "skipped"; // failed/blocked still need attention
              return (
                <div key={item.id} className="rounded-xl px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
                    <button onClick={() => setExpanded(open ? null : item.id)} className="flex min-w-60 flex-1 items-start gap-3 text-left" aria-expanded={open}>
                      <StatusMark status={item.status} className="mt-0.5" />
                      <span className="min-w-0"><span dir="auto" className={isDone ? "text-zinc-500 dark:text-zinc-400" : "font-medium"}>{item.title}</span>
                      {item.source !== "user" && <span className="badge-indigo ml-2">{item.source}</span>}</span>
                      <Icon name="chevron" className={`mt-0.5 text-zinc-400 transition-transform ${open ? "rotate-90" : ""}`} />
                    </button>
                    <MarkControl title={item.title} status={item.status} onMark={(status) => mark.mutate({ taskId: item.id, status })} />
                  </div>
                  {open && (
                    <div className="mt-2 space-y-2 pb-2 text-sm sm:pl-[30px]">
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
                      {item.note && !(item.status === "failed" || item.status === "blocked") && <p className="muted">Note: {item.note}</p>}
                      {item.tester && <p className="text-xs muted">{statusLabel(item.status)} by {item.tester}{item.updatedAt ? `, ${fmtDate(item.updatedAt)}` : ""}{item.resultFilter && item.resultFilter !== "all" ? ` (${item.resultFilter} run)` : ""}</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      </div>}
      {!items.length && <p className="card text-center text-sm muted">{data.data.items.length ? "No tasks match this filter." : "No tasks yet. Add the first one above, or let an agent add them."}</p>}

      <section className="card">
        <button className="flex w-full items-center gap-3 text-left" aria-expanded={showBuilds} onClick={() => setShowBuilds(!showBuilds)}>
          <span className="flex-1"><span className="font-semibold">Builds</span><span className="block text-sm muted">Register a build when the app changes. Its checklist starts untested.</span></span>
          <Icon name="chevron" className={`text-zinc-400 transition-transform ${showBuilds ? "rotate-90" : ""}`} />
        </button>
        {showBuilds && (
          <div className="mt-3 space-y-3">
            <div className="divide-y divide-zinc-100 dark:divide-white/5">
              {builds.data?.map((b: any, i: number) => (
                <div key={b.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <b>{b.version} ({b.buildNumber})</b><span className="badge">{b.channel}</span>
                  <span className="muted">{fmtDate(b.createdAt)}{b.createdBy ? ` by ${b.createdBy}` : ""}</span>
                  {builds.data?.[i + 1] && <Link className="ml-auto text-indigo-600 hover:underline dark:text-indigo-400" to={`/compare?a=${builds.data[i + 1].id}&b=${b.id}`}>Compare with previous</Link>}
                </div>
              ))}
              {!builds.data?.length && <p className="py-2 text-sm muted">No builds yet.</p>}
            </div>
            <RegisterBuildForm key={id} targetId={id} lastVersion={latestBuild?.version} onDone={() => { refresh(); qc.invalidateQueries({ queryKey: ["builds", id] }); }} />
          </div>
        )}
      </section>
    </div>
  );
}

function RegisterBuildForm({ targetId, lastVersion, onDone }: { targetId: string; lastVersion?: string; onDone: () => void }) {
  const [version, setVersion] = useState(lastVersion ?? "");
  const [buildNumber, setBuildNumber] = useState("");
  const [channel, setChannel] = useState("internal");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await post("/api/v1/builds", { target: targetId, version: version.trim(), buildNumber: buildNumber.trim(), channel });
      setMsg(`Build ${version} (${buildNumber}) registered. The checklist now tests it.`);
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
