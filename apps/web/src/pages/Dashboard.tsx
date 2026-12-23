import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get } from "../api";
import { ProjectForm, type ProjectLike } from "../components/ProjectForm";
import { Icon } from "../components/ui";

type FormState = { kind: "create" } | { kind: "edit"; project: ProjectLike } | null;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function ProjectCard({ p, node, onEdit }: { p: any; node: any; onEdit: (p: ProjectLike) => void }) {
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const failing = node?.apps?.reduce((n: number, a: any) => n + a.targets.reduce((m: number, t: any) => m + (t.failingCount ?? 0), 0), 0) ?? 0;
  const targets = node?.apps?.reduce((n: number, a: any) => n + a.targets.length, 0) ?? 0;

  const remove = useMutation({
    mutationFn: () => del(`/api/v1/projects/${p.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["tree"] });
    },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <div className="card card-hover flex flex-col">
      <Link to={`/projects/${p.slug}`} className="block flex-1">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl text-xl shadow-sm" style={{ backgroundColor: `${p.color}22`, color: p.color }}>{p.icon}</span>
          <div className="min-w-0">
            <div className="truncate font-semibold tracking-tight">{p.name}</div>
            <div className="text-xs muted">{count(node?.apps?.length ?? 0, "app")}, {count(targets, "platform")}</div>
          </div>
          <Icon name="chevron" className="ml-auto text-zinc-400" />
        </div>
        <p className="mt-3 min-h-10 text-sm leading-relaxed muted" dir="auto">{p.description}</p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {!node ? <span className="badge">status unavailable</span> : failing ? <span className="badge-red">{failing} failing</span> : <span className="badge-green">No failures</span>}
        </div>
      </Link>

      {confirmDelete ? (
        <div className="mt-4 space-y-2 rounded-xl border border-red-200 bg-red-50/60 p-3 dark:border-red-500/20 dark:bg-red-500/5">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">Delete “{p.name}”?</p>
          <p className="text-xs muted">This permanently deletes its apps, platforms, tasks, builds and all results. This cannot be undone.</p>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex gap-2">
            <button className="btn-danger btn-sm" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {remove.isPending ? "Deleting…" : "Delete permanently"}
            </button>
            <button className="btn-ghost btn-sm" onClick={() => { setConfirmDelete(false); setError(""); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="-mx-1 mt-3 flex border-t border-zinc-100 pt-2 dark:border-white/5">
          <button className="btn-quiet btn-sm" aria-label={`Edit ${p.name}`} onClick={() => onEdit(p)}>Edit</button>
          <button className="btn-danger-quiet btn-sm" aria-label={`Delete ${p.name}`} onClick={() => setConfirmDelete(true)}>Delete</button>
        </div>
      )}
    </div>
  );
}

export function Dashboard() {
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState<FormState>(() => (params.get("newProject") === "1" ? { kind: "create" } : null));
  // Re-open when navigating to /?newProject=1 while already on / (no remount).
  useEffect(() => { if (params.get("newProject") === "1") setForm({ kind: "create" }); }, [params]);
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => get<any[]>("/api/v1/projects") });
  const tree = useQuery({ queryKey: ["tree"], queryFn: () => get<any[]>("/api/v1/tree") });

  const failing = (tree.data ?? []).flatMap((p: any) => p.apps.flatMap((a: any) => a.targets.filter((t: any) => t.failingCount).map((t: any) => ({ ...t, project: p }))));

  const closeForm = () => {
    setForm(null);
    if (params.get("newProject")) setParams({}, { replace: true });
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-56 flex-1">
          <h1 className="page-title">All projects</h1>
          <p className="page-sub">Pick a project to see its apps, builds and failing tests.</p>
        </div>
        {!form && <button className="btn-primary" onClick={() => setForm({ kind: "create" })}>+ New project</button>}
      </header>

      {form && (
        // key remounts the form per project, otherwise useState initializers
        // keep the first project's values while saving to the second.
        <ProjectForm
          key={form.kind === "edit" ? form.project.id : "create"}
          initial={form.kind === "edit" ? form.project : undefined}
          onCancel={closeForm}
        />
      )}

      {projects.isLoading && <p className="muted">Loading…</p>}
      {projects.isError && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load projects: {(projects.error as Error).message}</p>}
      {!projects.isLoading && !projects.isError && !projects.data?.length && (
        <div className="card text-center">
          <p className="font-semibold">No projects yet</p>
          <p className="mt-1 text-sm muted">Create your first project above, then add an app and its platforms.</p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {projects.data?.map((p: any) => (
          <ProjectCard key={p.id} p={p} node={tree.data?.find((x: any) => x.id === p.id)} onEdit={(project) => setForm({ kind: "edit", project })} />
        ))}
      </div>
      {failing.length > 0 && (
        <section>
          <h2 className="section-title">Platforms with failing tests</h2>
          <div className="card mt-2 divide-y divide-zinc-100 p-1 dark:divide-white/5">
            {failing.map((t: any) => (
              <Link key={t.id} to={`/targets/${t.id}?show=failed`} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm row-hover">
                <span aria-hidden="true">{t.project.icon}</span>
                <span className="min-w-0 flex-1 truncate"><span className="font-medium">{t.displayName}</span> <span className="muted">{t.latestBuild ? `${t.latestBuild.version} (${t.latestBuild.buildNumber})` : ""}</span></span>
                <span className="badge-red">{t.failingCount} failing</span>
                <Icon name="chevron" className="text-zinc-400" />
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
