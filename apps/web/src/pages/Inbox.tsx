import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, del, PRIORITY_COLOR } from "../api";
import { TaskDrawer } from "../components/TaskDrawer";

export function Inbox() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<string | null>(null);
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => get<any[]>("/api/v1/inbox") });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ["inbox"] }); qc.invalidateQueries({ queryKey: ["inbox-count"] }); };
  // Clear the selection only after success, so a partial failure keeps it.
  const archive = useMutation({ mutationFn: (ids: string[]) => Promise.all(ids.map((id) => patch(`/api/v1/tasks/${id}`, { archived: true }))), onSuccess: () => { invalidate(); setSelected(new Set()); } });
  const remove = useMutation({ mutationFn: (ids: string[]) => Promise.all(ids.map((id) => del(`/api/v1/tasks/${id}`))), onSuccess: () => { invalidate(); setSelected(new Set()); } });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="space-y-5">
      <header>
        <h1 className="page-title">📥 Agent inbox</h1>
        <p className="page-sub">Tasks created by agents (opencode, claude-code, …). Review, edit, archive or delete in bulk.</p>
      </header>
      {selected.size > 0 && (
        <div className="card flex flex-wrap items-center gap-3 !border-indigo-200 bg-indigo-50/60 dark:!border-indigo-500/30 dark:bg-indigo-500/5">
          <span className="font-medium">{selected.size} selected</span>
          <button className="btn-ghost btn-sm" disabled={archive.isPending} onClick={() => archive.mutate([...selected])}>Archive selected</button>
          <button className="btn-danger btn-sm" disabled={remove.isPending} onClick={() => remove.mutate([...selected])}>Delete selected</button>
        </div>
      )}
      <div className="card divide-y divide-zinc-100 p-1 dark:divide-white/5">
        {inbox.data?.map((t: any) => (
          <div key={t.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5 row-hover">
            <input type="checkbox" className="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} aria-label={`Select ${t.title}`} />
            <button onClick={() => setDrawer(t.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${PRIORITY_COLOR[t.priority]}`}>{t.priority}</span>
              <span dir="auto" className="truncate font-medium">{t.title}</span>
            </button>
            <span className="hidden shrink-0 text-xs muted md:inline">by {t.source} · {t.type} · {new Date(t.createdAt).toLocaleString()}</span>
            <button className="btn-ghost btn-sm shrink-0" onClick={() => archive.mutate([t.id])}>Archive</button>
          </div>
        ))}
        {inbox.isError && <p className="p-3 text-sm text-red-600 dark:text-red-400">Couldn't load the inbox: {(inbox.error as Error).message}</p>}
        {!inbox.isLoading && !inbox.isError && !inbox.data?.length && <p className="p-3 text-sm muted">Inbox empty — no agent-created tasks yet.</p>}
      </div>
      {drawer && <TaskDrawer taskId={drawer} onClose={() => setDrawer(null)} />}
    </div>
  );
}
