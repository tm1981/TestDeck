import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { patch, post } from "../api";
import { IconPicker } from "./IconPicker";

export interface ProjectLike {
  id: string;
  slug: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
}

const COLORS = ["#6366f1", "#f59e0b", "#38bdf8", "#34d399", "#f472b6", "#fb923c", "#a78bfa", "#f87171"];

function slugPreview(name: string) {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Create (no `initial`) or edit (with `initial`) a project. The caller mounts/unmounts it. */
export function ProjectForm({ initial, onCancel, onSaved }: { initial?: ProjectLike; onCancel: () => void; onSaved?: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const editing = !!initial;
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "📁");
  const [color, setColor] = useState(initial?.color ?? COLORS[0]);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: () =>
      editing
        ? patch<any>(`/api/v1/projects/${initial.id}`, { name: name.trim(), description: description.trim(), icon, color })
        : post<any>("/api/v1/projects", { name: name.trim(), description: description.trim(), icon, color }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["tree"] });
      if (editing) qc.invalidateQueries({ queryKey: ["project-summary"] });
      onSaved?.();
      navigate(`/projects/${p.slug}`);
    },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <form
      className="card space-y-4"
      onSubmit={(e) => { e.preventDefault(); if (name.trim()) { setError(""); save.mutate(); } }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{editing ? "Edit project" : "New project"}</h2>
        <button type="button" className="btn-quiet btn-sm" onClick={onCancel}>Cancel</button>
      </div>

      <div className="field">
        <label className="field-label">Name *</label>
        <input className="input" placeholder="e.g. My App" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        {editing
          ? <p className="mt-1 text-xs muted">Slug stays <code>{initial.slug}</code> — existing links keep working.</p>
          : name.trim() && <p className="mt-1 text-xs muted">Slug: <code>{slugPreview(name)}</code> (generated automatically)</p>}
      </div>

      <div className="field">
        <label className="field-label">Description</label>
        <textarea className="input" rows={2} placeholder="What is this project?" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div className="flex flex-wrap gap-4">
        <div className="field min-w-64 flex-1">
          <label className="field-label">Icon</label>
          <IconPicker value={icon} onChange={setIcon} color={color} />
        </div>
        <div className="field">
          <label className="field-label">Colour</label>
          <div className="flex gap-1.5 pt-2">
            {COLORS.map((c) => (
              <button key={c} type="button" title={c} onClick={() => setColor(c)} style={{ backgroundColor: c }}
                className={`h-9 w-9 rounded-full transition ${color === c ? "ring-2 ring-offset-2 ring-zinc-400 dark:ring-offset-zinc-950" : "opacity-70 hover:opacity-100"}`} />
            ))}
          </div>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!editing && <p className="text-sm muted">Next: add an app (codebase) to this project, then its platforms.</p>}
      <button className="btn-primary" disabled={!name.trim() || save.isPending}>
        {save.isPending ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create project"}
      </button>
    </form>
  );
}
