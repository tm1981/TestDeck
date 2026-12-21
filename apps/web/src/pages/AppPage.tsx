import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post, STATUS_ICON, PRIORITY_COLOR } from "../api";
import { TaskDrawer } from "../components/TaskDrawer";
import { NewPlatformForm } from "../components/NewPlatformForm";

const STATUSES = ["todo", "in_progress", "passed", "failed", "blocked", "skipped"];

export function AppPage() {
  const { projectSlug = "", appSlug = "" } = useParams();
  const qc = useQueryClient();
  const [view, setView] = useState<"list" | "board">("list");
  const [q, setQ] = useState(""); const [priority, setPriority] = useState(""); const [type, setType] = useState(""); const [tag, setTag] = useState(""); const [status, setStatus] = useState("");
  const [drawer, setDrawer] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  // Slugs repeat across projects (e.g. two projects each with a "flutter" app),
  // so resolve by project + slug and then use the unique app id everywhere.
  const appQ = useQuery({ queryKey: ["app", projectSlug, appSlug], queryFn: () => get<any>(`/api/v1/projects/${projectSlug}/apps/${appSlug}`) });
  const targetsQ = useQuery({ queryKey: ["targets", appQ.data?.id], queryFn: () => get<any[]>(`/api/v1/apps/${appQ.data.id}/targets`), enabled: !!appQ.data });
  const versionsQ = useQuery({ queryKey: ["versions", appQ.data?.id], queryFn: () => get<any[]>(`/api/v1/apps/${appQ.data.id}/versions`), enabled: !!appQ.data });
  const qs = new URLSearchParams({ limit: "200" });
  if (q) qs.set("q", q); if (priority) qs.set("priority", priority); if (type) qs.set("type", type); if (tag) qs.set("tag", tag); if (status) qs.set("status", status);
  const tasksQ = useQuery({ queryKey: ["tasks", appQ.data?.id, q, priority, type, tag, status], queryFn: () => get<any>(`/api/v1/tasks?app=${appQ.data.id}&${qs}`), enabled: !!appQ.data });
  const create = useMutation({
    mutationFn: () => {
      if (!appQ.data) throw new Error("App still loading");
      return post("/api/v1/tasks", { project: appQ.data.projectId, apps: [appQ.data.id], title: newTitle, tags: [] });
    },
    onSuccess: () => { setNewTitle(""); qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); },
  });
  const items = tasksQ.data?.items ?? [];
  const grouped = useMemo(() => {
    const groups: Record<string, any[]> = {};
    for (const t of items) { const k = (t.tags ?? [])[0] ?? "untagged"; (groups[k] ??= []).push(t); }
    return groups;
  }, [items]);
  return (
    <div className="space-y-5">
      {appQ.data && (
        <header>
          <h1 className="page-title" style={{ color: appQ.data.color }}>▸ {appQ.data.name}</h1>
          <p className="page-sub">{appQ.data.tech}{appQ.data.repoUrl ? ` · ${appQ.data.repoUrl}` : ""} · {items.length} tasks · pick a platform below to test it</p>
        </header>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="section-title">Platforms — open a checklist</h2>
        {appQ.data && <span className="ml-auto"><NewPlatformForm appId={appQ.data.id} appName={appQ.data.name} /></span>}
      </div>
      {!targetsQ.isLoading && !targetsQ.isError && !targetsQ.data?.length && (
        <div className="card text-center">
          <p className="font-semibold">No platforms yet</p>
          <p className="mt-1 text-sm muted">Add a platform above (Android, iOS, Web, TV…) — it opens as a checklist of things to test.</p>
        </div>
      )}
      {targetsQ.data?.length ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {targetsQ.data.map((t: any) => (
            <Link key={t.id} to={`/targets/${t.id}`} className="card card-hover">
              <div className="flex items-center gap-2 font-semibold">{t.displayName}<span className="ml-auto text-zinc-300 dark:text-zinc-600">→</span></div>
              <p className="mt-1 text-xs muted">{t.platform}{t.distributionNotes ? ` · ${t.distributionNotes}` : ""}</p>
            </Link>
          ))}
        </div>
      ) : null}
      <div className="card space-y-3">
        <div className="flex flex-wrap gap-2">
          <input className="input min-w-56 flex-1" placeholder="🔍 Search tasks… (full-text)" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input w-auto" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">All priorities</option>{["critical", "high", "medium", "low"].map((p) => <option key={p}>{p}</option>)}</select>
          <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{["manual", "regression", "smoke", "exploratory", "ui", "performance"].map((p) => <option key={p}>{p}</option>)}</select>
          <input className="input w-36" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} />
          <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{STATUSES.map((p) => <option key={p}>{p}</option>)}</select>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="flex rounded-xl border border-zinc-300 p-0.5 dark:border-white/10">
            <button className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === "list" ? "bg-indigo-600 text-white shadow-sm" : "text-zinc-600 dark:text-zinc-300"}`} onClick={() => setView("list")}>☰ List</button>
            <button className={`rounded-lg px-3 py-1.5 text-sm font-medium ${view === "board" ? "bg-indigo-600 text-white shadow-sm" : "text-zinc-600 dark:text-zinc-300"}`} onClick={() => setView("board")}>▦ Board</button>
          </div>
          <div className="flex min-w-64 flex-1 gap-2">
            <input className="input" placeholder="New task title… + Enter" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newTitle && create.mutate()} />
            <button className="btn-primary shrink-0" disabled={!appQ.data || !newTitle || create.isPending} onClick={() => newTitle && create.mutate()}>+ Task</button>
          </div>
        </div>
      </div>

      {view === "list" ? (
        <div className="space-y-6">
          {Object.entries(grouped).map(([group, list]) => (
            <section key={group}>
              <h2 className="section-title">#{group} <span className="normal-case tracking-normal">({list.length})</span></h2>
              <div className="card mt-2 divide-y divide-zinc-100 dark:divide-white/5 p-1">
                {list.map((t: any) => (
                  <button key={t.id} onClick={() => setDrawer(t.id)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left row-hover">
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${PRIORITY_COLOR[t.priority] ?? ""}`}>{t.priority}</span>
                    <span className="min-w-0 flex-1 truncate font-medium" dir="auto">{t.title}</span>
                    <span className="hidden shrink-0 text-xs muted sm:inline">{t.type} · {t.source}{t.shared ? " · shared" : ""}</span>
                    <span title={t.latestStatus ?? "todo"}>{STATUS_ICON[t.latestStatus ?? "todo"]}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {!items.length && <p className="muted">No tasks match these filters.</p>}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {STATUSES.map((s) => (
            <div key={s} className="rounded-2xl border border-zinc-200/80 bg-zinc-50/80 p-2.5 dark:border-white/10 dark:bg-zinc-900/40">
              <h3 className="px-1 text-sm font-semibold">{STATUS_ICON[s]} {s.replace("_", " ")}</h3>
              <div className="mt-2 space-y-1.5">
                {items.filter((t: any) => (t.latestStatus ?? "todo") === s).slice(0, 20).map((t: any) => (
                  <button key={t.id} onClick={() => setDrawer(t.id)} className="block w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-left text-sm font-medium shadow-sm transition hover:border-indigo-300 dark:border-white/10 dark:bg-zinc-900 dark:hover:border-indigo-500/40" dir="auto">{t.title}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <section>
        <h2 className="section-title">App versions</h2>
        <div className="mt-2 flex flex-wrap gap-2">{versionsQ.data?.map((v: any) => <Link key={v.id} to={`/versions/${v.id}`} className="btn-ghost">{v.name} <span className="badge">{v.status}</span></Link>)}</div>
      </section>
      {drawer && <TaskDrawer taskId={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
