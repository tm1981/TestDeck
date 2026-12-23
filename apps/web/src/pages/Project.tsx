import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get } from "../api";
import { Icon, shortPlatform, StatusBar, StatusMark } from "../components/ui";
import { TaskDrawer } from "../components/TaskDrawer";
import { NewAppForm } from "../components/NewAppForm";
import { ProjectForm } from "../components/ProjectForm";

export function ProjectPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const summary = useQuery({ queryKey: ["project-summary", slug], queryFn: () => get<any>(`/api/v1/projects/${slug}/summary`) });
  const tasks = useQuery({ queryKey: ["tasks", "project", slug], queryFn: () => get<any>(`/api/v1/tasks?project=${slug}&limit=200`) });
  const [drawer, setDrawer] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  // Route changes reuse this component — never carry edit state across projects.
  useEffect(() => { setEditing(false); setConfirmDelete(false); setDeleteError(""); }, [slug]);
  const p = summary.data?.project;
  const allTargets = summary.data?.apps.flatMap((a: any) => a.targets) ?? [];

  const remove = useMutation({
    mutationFn: () => del(`/api/v1/projects/${p.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["tree"] });
      navigate("/");
    },
    onError: (e: Error) => setDeleteError(e.message),
  });

  return (
    <div className="space-y-6">
      {p && (
        <header className="flex flex-wrap items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-2xl shadow-sm" style={{ backgroundColor: `${p.color}22`, color: p.color }}>{p.icon}</span>
          <div className="min-w-52 flex-1">
            <h1 className="page-title">{p.name}</h1>
            <p className="page-sub" dir="auto">{p.description}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button className="btn-ghost" onClick={() => { setEditing(!editing); setConfirmDelete(false); }}>Edit</button>
            <button className="btn-danger-quiet" onClick={() => { setConfirmDelete(!confirmDelete); setEditing(false); }}>Delete</button>
          </div>
        </header>
      )}
      {summary.isError && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load this project: {(summary.error as Error).message}</p>}
      {editing && p && <ProjectForm key={p.id} initial={p} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {confirmDelete && p && (
        <div className="card space-y-3 border-red-200 bg-red-50/60 dark:border-red-500/20 dark:bg-red-500/5">
          <p className="font-semibold text-red-700 dark:text-red-300">Delete “{p.name}”?</p>
          <p className="text-sm muted">This permanently deletes its apps, platforms, tasks, builds and all results. This cannot be undone.</p>
          {deleteError && <p className="text-sm text-red-600 dark:text-red-400">{deleteError}</p>}
          <div className="flex gap-2">
            <button className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {remove.isPending ? "Deleting…" : "Delete permanently"}
            </button>
            <button className="btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="section-title">Apps</h2>
        <span className="ml-auto"><NewAppForm projectSlug={slug} projectId={p?.id} /></span>
      </div>
      {!summary.data?.apps?.length && !summary.isLoading && !summary.isError && (
        <div className="card text-center">
          <p className="font-semibold">No apps yet</p>
          <p className="mt-1 text-sm muted">Add an app (a codebase) above, then add its platforms — Android, iOS, Web, TV…</p>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {summary.data?.apps.map((app: any) => (
          <div key={app.id} className="card">
            <Link to={`/projects/${slug}/apps/${app.slug}`} className="flex items-center gap-2 text-lg font-semibold tracking-tight hover:text-indigo-600 dark:hover:text-indigo-300">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: app.color }} />{app.name} <Icon name="chevron" className="ml-auto text-zinc-400" />
            </Link>
            <p className="mt-0.5 text-xs muted">{app.tech ? `${app.tech}, ` : ""}{app.taskCount?.c ?? 0} tasks</p>
            <div className="-mx-2 mt-3 space-y-1">
              {app.targets.map((tg: any) => (
                <Link key={tg.id} to={`/targets/${tg.id}`} className="block rounded-xl px-2 py-2 row-hover">
                  <span className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{shortPlatform(tg.displayName, app.name, p?.name)}</span>
                    {tg.failingCount ? <span className="badge-red">{tg.failingCount} failing</span> : null}
                    <span className="shrink-0 text-xs tabular-nums muted">{tg.latestBuild ? `${tg.latestBuild.version} (${tg.latestBuild.buildNumber}), ${tg.progress?.percent ?? 0}% tested` : "no build yet"}</span>
                  </span>
                  <StatusBar progress={tg.progress} className="mt-2 h-1.5" />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>

      <section className="card">
        <h2 className="font-semibold">Recent failures</h2>
        <div className="-mx-2 mt-2">
          {summary.data?.recentFailures?.length ? summary.data.recentFailures.map((f: any, i: number) => (
            <button key={i} onClick={() => setDrawer(f.task_id)} className="flex w-full items-start gap-3 rounded-xl px-2 py-2 text-left text-sm row-hover">
              <StatusMark status="failed" className="mt-px" />
              <span className="min-w-0 flex-1"><span dir="auto" className="font-medium">{f.title}</span>{f.note && <span dir="auto" className="mt-0.5 block muted">{f.note}</span>}</span>
              <span className="shrink-0 text-right text-xs muted">{f.display_name}<br />{f.version} ({f.build_number})</span>
            </button>
          )) : <p className="px-2 text-sm muted">No recent failures.</p>}
        </div>
      </section>

      <section className="card">
        <h2 className="font-semibold">Shared tasks <span className="text-xs font-normal muted">latest result on each platform</span></h2>
        <div className="mt-3 -mx-4 overflow-x-auto px-4">
          <table className="min-w-full text-sm">
            <thead><tr className="border-b border-zinc-200 text-left text-xs muted dark:border-white/10"><th className="pb-2 pr-3">Task</th>{allTargets.map((tg: any) => <th key={tg.id} className="px-3 pb-2 text-center">{tg.displayName}</th>)}</tr></thead>
            <tbody>
              {tasks.data?.items.filter((t: any) => t.shared).map((t: any) => (
                <tr key={t.id} className="border-b border-zinc-100 last:border-0 dark:border-white/5">
                  <td className="py-2 pr-3"><button onClick={() => setDrawer(t.id)} className="text-left font-medium hover:text-indigo-600 dark:hover:text-indigo-300" dir="auto">{t.title}</button></td>
                  {allTargets.map((tg: any) => (
                    <td key={tg.id} className="px-3 py-2 text-center" ><StatusMark status={tg.latestStatusByTask?.[t.id] ?? "todo"} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!tasks.data?.items.filter((t: any) => t.shared).length && <p className="py-3 text-sm muted">No shared tasks yet.</p>}
        </div>
      </section>
      {drawer && <TaskDrawer taskId={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
