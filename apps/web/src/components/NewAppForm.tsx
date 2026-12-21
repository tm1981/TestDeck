import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../api";

export function NewAppForm({ projectSlug, projectId }: { projectSlug: string; projectId?: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [tech, setTech] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: () => post<any>(`/api/v1/projects/${projectId ?? projectSlug}/apps`, { name: name.trim(), tech: tech.trim(), repoUrl: repoUrl.trim() }),
    onSuccess: (a) => {
      qc.invalidateQueries({ queryKey: ["project-summary"] });
      qc.invalidateQueries({ queryKey: ["tree"] });
      navigate(`/projects/${projectSlug}/apps/${a.slug}`);
    },
    onError: (e: Error) => setError(e.message),
  });

  if (!open) return <button className="btn-primary" onClick={() => setOpen(true)}>+ Add app</button>;

  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { setError(""); create.mutate(); } }}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Add an app <span className="text-sm font-normal muted">(a codebase in this project)</span></h2>
        <button type="button" className="btn-quiet btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <div className="field">
        <label className="field-label">Name *</label>
        <input className="input" placeholder="e.g. Flutter" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field">
          <label className="field-label">Tech / stack</label>
          <input className="input" placeholder="e.g. Flutter / Dart" value={tech} onChange={(e) => setTech(e.target.value)} />
        </div>
        <div className="field">
          <label className="field-label">Repository URL</label>
          <input className="input" placeholder="https://…" value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} />
        </div>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <button className="btn-primary" disabled={!name.trim() || create.isPending}>{create.isPending ? "Adding…" : "Add app"}</button>
    </form>
  );
}
