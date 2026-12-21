import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get } from "../api";
import { ProjectForm, type ProjectLike } from "../components/ProjectForm";

type FormState = { kind: "create" } | { kind: "edit"; project: ProjectLike } | null;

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
      <Link to={`/projects/${p.slug}`} className="group block">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl text-xl shadow-sm" style={{ backgroundColor: `${p.color}22`, color: p.color }}>{p.icon}</span>
          <div className="min-w-0">
            <div className="truncate font-semibold tracking-tight">{p.name}</div>
            <div className="text-xs muted">{p.slug}</div>
          </div>
          <span className="ml-auto text-zinc-300 transition group-hover:translate-x-0.5 group-hover:text-indigo-500 dark:text-zinc-600">→</span>
        </div>
        <p className="mt-3 min-h-10 text-sm leading-relaxed muted" dir="auto">{p.description}</p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          <span className="badge">{node?.apps?.length ?? 0} apps</span>
          <span className="badge">{targets} targets</span>
          {!node ? <span className="badge">status unavailable</span> : failing ? <span className="badge-red">❌ {failing} failing</span> : <span className="badge-green">✓ no failures</span>}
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
        <div className="mt-4 flex gap-2 border-t border-zinc-100 pt-3 dark:border-white/5">
          <button className="btn-ghost btn-sm" onClick={() => onEdit(p)}>✏️ Edit</button>
          <button className="btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>🗑️ Delete</button>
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

  const closeForm = () => {
    setForm(null);
    if (params.get("newProject")) setParams({}, { replace: true });
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-56 flex-1">
          <h1 className="page-title">All projects</h1>
          <p className="page-sub">Pick a project to see its apps, builds and failing checks.</p>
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
      <div className="card">
        <h2 className="font-semibold">Recent activity</h2>
        <p className="mt-1 text-sm muted">Open a project for its dashboard, recent failures and agent activity.</p>
      </div>
    </div>
  );
}
