import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post, del } from "../api";
import { Icon, Priority } from "./ui";
import { Markdown } from "../markdown";

export function TaskDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<any>({});
  const [comment, setComment] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const task = useQuery({ queryKey: ["task", taskId], queryFn: () => get<any>(`/api/v1/tasks/${taskId}`) });
  const comments = useQuery({ queryKey: ["task-comments", taskId], queryFn: () => get<any[]>(`/api/v1/tasks/${taskId}/comments`) });
  const activity = useQuery({ queryKey: ["task-activity", taskId], queryFn: () => get<any[]>(`/api/v1/tasks/${taskId}/activity`) });
  useEffect(() => { setEditing(false); setComment(""); setForm({}); setConfirmDelete(false); }, [taskId]); // don't leak state between tasks
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Cached by the sidebar; turns app/platform ids into names.
  const tree = useQuery({ queryKey: ["tree"], queryFn: () => get<any[]>("/api/v1/tree") });
  const apps = (tree.data ?? []).flatMap((p: any) => p.apps);
  const appNames = (ids: string[] = []) => ids.map((id) => apps.find((a: any) => a.id === id)?.name ?? id).join(", ");
  const targetNames = (ids: string[] = []) => ids.map((id) => apps.flatMap((a: any) => a.targets).find((t: any) => t.id === id)?.displayName ?? id).join(", ");
  const refreshLists = () => {
    qc.invalidateQueries({ queryKey: ["task", taskId] });
    qc.invalidateQueries({ queryKey: ["tasks"] });
    qc.invalidateQueries({ queryKey: ["checklist"] });
    qc.invalidateQueries({ queryKey: ["run"] });
    qc.invalidateQueries({ queryKey: ["inbox"] });
    qc.invalidateQueries({ queryKey: ["inbox-count"] });
    qc.invalidateQueries({ queryKey: ["project-summary"] });
    qc.invalidateQueries({ queryKey: ["tree"] });
  };
  // Steps and tags stay plain text while typing and are split only on save;
  // splitting on every keystroke swallowed new lines and commas.
  const startEditing = () => {
    const d = task.data;
    setForm({ title: d.title, description: d.description, expected: d.expected, priority: d.priority, steps: (d.steps ?? []).join("\n"), tags: (d.tags ?? []).join(", ") });
    save.reset(); setEditing(true);
  };
  const splitText = (text: string, separator: string) => text.split(separator).map((s) => s.trim()).filter(Boolean);
  const save = useMutation({ mutationFn: () => patch(`/api/v1/tasks/${taskId}`, { ...form, steps: splitText(form.steps, "\n"), tags: splitText(form.tags, ",") }), onSuccess: () => { setEditing(false); refreshLists(); } });
  const addComment = useMutation({ mutationFn: () => post(`/api/v1/tasks/${taskId}/comments`, { text: comment }), onSuccess: () => { setComment(""); qc.invalidateQueries({ queryKey: ["task-comments", taskId] }); } });
  const remove = useMutation({ mutationFn: () => del(`/api/v1/tasks/${taskId}`), onSuccess: () => { refreshLists(); onClose(); } });
  if (task.isError) return <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}><div className="w-full max-w-lg bg-white p-5 text-sm text-red-600 dark:bg-zinc-950 dark:text-red-400">Couldn't load this task: {(task.error as Error).message}</div></div>;
  if (!task.data) return <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}><div className="w-full max-w-lg bg-white p-5 dark:bg-zinc-950">Loading…</div></div>;
  const t = task.data;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-zinc-950 sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 dir="auto" className="text-xl font-semibold tracking-tight">{t.title}</h2>
          <button className="icon-btn shrink-0" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Priority level={t.priority} />
          <span className="badge">{t.type}</span><span className="badge">by {t.source}</span>
          <span className="badge">{t.shared ? "shared across apps" : "app-specific"}</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1">{(t.tags ?? []).map((tag: string) => <span key={tag} className="badge-indigo">#{tag}</span>)}</div>

        {editing ? (
          <div className="mt-5 space-y-3">
            <label className="field"><span className="field-label">Title</span><input className="input" value={form.title ?? ""} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="field"><span className="field-label">Description</span><textarea className="input" rows={6} value={form.description ?? ""} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="field"><span className="field-label">Steps</span><textarea className="input" rows={5} placeholder="Steps, one per line" value={form.steps ?? ""} onChange={(e) => setForm({ ...form, steps: e.target.value })} /></label>
            <label className="field"><span className="field-label">Expected result</span><textarea className="input" rows={3} value={form.expected ?? ""} onChange={(e) => setForm({ ...form, expected: e.target.value })} /></label>
            <label className="field"><span className="field-label">Tags</span><input className="input" placeholder="tags, comma separated" value={form.tags ?? ""} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></label>
            <label className="field"><span className="field-label">Priority</span><select className="input" value={form.priority ?? "medium"} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{["low", "medium", "high", "critical"].map((p) => <option key={p}>{p}</option>)}</select></label>
            {save.isError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't save: {(save.error as Error).message}</p>}
            <div className="flex gap-2 pt-1"><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button><button className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button></div>
          </div>
        ) : (
          <>
            <div className="mt-5"><h3 className="font-semibold">Description</h3><div className="mt-1"><Markdown text={t.description} /></div></div>
            <h3 className="mt-5 font-semibold">Steps</h3>
            <ol className="mt-1 list-decimal space-y-1 pl-5">{(t.steps ?? []).map((s: string, i: number) => <li key={i} dir="auto">{s}</li>)}</ol>
            <h3 className="mt-5 font-semibold">Expected result</h3><div className="mt-1"><Markdown text={t.expected} /></div>
            <h3 className="mt-5 font-semibold">Where it applies</h3><p className="mt-1 text-sm">{t.targetIds?.length ? `Only on ${targetNames(t.targetIds)}` : `Every platform of ${appNames(t.appIds)}`}</p>
            {(t.refs ?? []).length ? <p className="mt-1 text-xs muted">Refs: {(t.refs ?? []).join(", ")}</p> : null}
            <div className="mt-4 flex gap-2"><button className="btn-primary" onClick={startEditing}>Edit</button>
              {confirmDelete
                ? <><button className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete permanently</button><button className="btn-ghost" onClick={() => setConfirmDelete(false)}>Cancel</button></>
                : <button className="btn-danger-quiet" onClick={() => setConfirmDelete(true)}>Delete</button>}
            </div>
          </>
        )}

        <h3 className="mt-7 font-semibold">Comments</h3>
        <div className="mt-2 space-y-2">
          {comments.data?.map((cm: any) => (
            <div key={cm.id} className="rounded-xl border border-zinc-200 px-3 py-2 text-sm dark:border-white/10">
              <b>{cm.author}</b> <span className="text-xs muted">{new Date(cm.createdAt).toLocaleString()}</span>
              <p dir="auto" className="mt-0.5">{cm.body}</p>
            </div>
          ))}
          {!comments.data?.length && <p className="text-sm muted">No comments yet.</p>}
        </div>
        <div className="mt-2 flex gap-2"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Add a comment" placeholder="Add a comment" /><button className="btn-ghost shrink-0" disabled={!comment.trim() || addComment.isPending} onClick={() => addComment.mutate()}>Post</button></div>

        <h3 className="mt-7 font-semibold">Activity</h3>
        <ul className="mt-2 space-y-1 text-xs muted">{activity.data?.map((a: any) => <li key={a.id}>{new Date(a.createdAt).toLocaleString()} — <b className="text-zinc-700 dark:text-zinc-200">{a.actor}</b> {a.action} {a.details}</li>)}</ul>
      </div>
    </div>
  );
}
