import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post, del, patch } from "../api";

export function Settings() {
  const qc = useQueryClient();
  const [name, setName] = useState("opencode-laptop");
  const [permission, setPermission] = useState("write");
  const [scopeType, setScopeType] = useState("all");
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [selectedApps, setSelectedApps] = useState<string[]>([]);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [exportText, setExportText] = useState("");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const keys = useQuery({ queryKey: ["api-keys"], queryFn: () => get<any[]>("/api/v1/api-keys") });
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => get<any[]>("/api/v1/projects") });
  const tree = useQuery({ queryKey: ["tree"], queryFn: () => get<any[]>("/api/v1/tree") });
  const scopeIds = scopeType === "projects" ? selectedProjects : scopeType === "apps" ? selectedApps : [];
  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const createKey = useMutation({
    mutationFn: () => post("/api/v1/api-keys", { name, permission, scopeType, scopeIds }),
    onSuccess: (r: any) => { setCreatedKey(r.key); setSelectedProjects([]); setSelectedApps([]); qc.invalidateQueries({ queryKey: ["api-keys"] }); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => del(`/api/v1/api-keys/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["api-keys"] }) });
  const [dataMsg, setDataMsg] = useState("");
  const [importReport, setImportReport] = useState<{ skipped: string[]; errors: string[] } | null>(null);
  const doExport = async () => {
    try { setExportText(JSON.stringify(await get("/api/v1/export"), null, 2)); setDataMsg(""); setImportReport(null); }
    catch (e: any) { setDataMsg(`Export failed: ${e.message}`); }
  };
  const doImport = async () => {
    try {
      const r: any = await post("/api/v1/import", JSON.parse(exportText));
      setDataMsg(`Imported ${r.imported} rows${r.skipped?.length ? `, ${r.skipped.length} skipped` : ""}${r.errors?.length ? `, ${r.errors.length} errors` : ""}.`);
      setImportReport({ skipped: r.skipped ?? [], errors: r.errors ?? [] });
    }
    catch (e: any) { setDataMsg(`Import failed: ${e.message}`); setImportReport(null); }
  };
  const changePassword = useMutation({
    mutationFn: () => post("/api/v1/auth/change-password", { currentPassword: currentPw, newPassword: newPw }),
    onSuccess: () => { setPwMsg({ ok: true, text: "Password updated. Other sessions were signed out; you stay signed in." }); setCurrentPw(""); setNewPw(""); setConfirmPw(""); },
    onError: (e: Error) => setPwMsg({ ok: false, text: e.message }),
  });
  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw.length < 8) return setPwMsg({ ok: false, text: "New password must be at least 8 characters." });
    if (newPw !== confirmPw) return setPwMsg({ ok: false, text: "New password and confirmation do not match." });
    setPwMsg(null);
    changePassword.mutate();
  };
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="page-title">Settings</h1>
        <p className="page-sub">Account, agent access and data.</p>
      </header>

      <section className="card">
        <h2 className="font-semibold">🔐 Change password</h2>
        <p className="mt-1 text-sm muted">Stored hashed in the database and takes precedence over <code className="badge">ADMIN_PASSWORD</code> from the environment. Other sessions are signed out.</p>
        <form onSubmit={submitPassword} className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="field"><label className="field-label">Current password</label>
            <input type="password" className="input" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} autoComplete="current-password" required />
          </div>
          <div className="field"><label className="field-label">New password</label>
            <input type="password" className="input" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" required />
          </div>
          <div className="field"><label className="field-label">Confirm new</label>
            <input type="password" className="input" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" required />
          </div>
          <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
            <button type="submit" className="btn-primary" disabled={changePassword.isPending}>{changePassword.isPending ? "Updating…" : "Update password"}</button>
            {pwMsg && <span className={`text-sm ${pwMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>{pwMsg.ok ? "✅ " : "⚠️ "}{pwMsg.text}</span>}
          </div>
        </form>
      </section>

      <section className="card">
        <h2 className="font-semibold">API keys for agents &amp; CI</h2>
        <p className="mt-1 text-sm muted">Keys are shown once, stored hashed, and can be revoked instantly.</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="field"><label className="field-label">Name</label><input className="input w-48" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label className="field-label">Permission</label>
            <select className="input w-36" value={permission} onChange={(e) => setPermission(e.target.value)}><option value="read">read</option><option value="write">write</option></select>
          </div>
          <div className="field"><label className="field-label">Scope</label>
            <select className="input w-44" value={scopeType} onChange={(e) => setScopeType(e.target.value)}><option value="all">all projects</option><option value="projects">specific projects</option><option value="apps">specific apps</option></select>
          </div>
          <button className="btn-primary" disabled={createKey.isPending || (scopeType !== "all" && !scopeIds.length)} onClick={() => createKey.mutate()}>Create key</button>
        </div>
        {scopeType === "projects" && (
          <div className="mt-3 rounded-xl border border-zinc-200 p-3 dark:border-white/10">
            <p className="text-sm font-medium">Pick projects <span className="muted">({selectedProjects.length} selected)</span></p>
            {projects.data?.length ? (
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                {projects.data.map((p: any) => (
                  <label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input type="checkbox" className="checkbox" checked={selectedProjects.includes(p.id)} onChange={() => toggle(selectedProjects, setSelectedProjects, p.id)} />
                    {p.icon} {p.name} <span className="muted">({p.slug})</span>
                  </label>
                ))}
              </div>
            ) : <p className="mt-2 text-sm muted">No projects yet.</p>}
          </div>
        )}
        {scopeType === "apps" && (
          <div className="mt-3 rounded-xl border border-zinc-200 p-3 dark:border-white/10">
            <p className="text-sm font-medium">Pick apps <span className="muted">({selectedApps.length} selected)</span></p>
            {tree.data?.length ? (
              <div className="mt-2 space-y-3">
                {tree.data.map((p: any) => (
                  <div key={p.id}>
                    <p className="text-xs font-semibold uppercase tracking-wider muted">{p.icon} {p.name}</p>
                    <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5">
                      {p.apps.map((a: any) => (
                        <label key={a.id} className="flex cursor-pointer items-center gap-2 text-sm">
                          <input type="checkbox" className="checkbox" checked={selectedApps.includes(a.id)} onChange={() => toggle(selectedApps, setSelectedApps, a.id)} />
                          ▸ {a.name}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="mt-2 text-sm muted">No apps yet.</p>}
          </div>
        )}
        {scopeType !== "all" && !scopeIds.length && <p className="mt-2 text-xs muted">Select at least one {scopeType === "apps" ? "app" : "project"} above — a scoped key with no scope can access nothing.</p>}
        {createKey.isError && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{(createKey.error as Error).message}</p>}
        {createdKey && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
            🔑 <b>New key — shown once, copy it now:</b> <code className="mt-1 block break-all font-mono">{createdKey}</code>
          </div>
        )}
        <div className="mt-4 space-y-2">
          {keys.data?.map((k: any) => (
            <div key={k.id} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-200 px-3 py-2.5 text-sm dark:border-white/10">
              <b>{k.name}</b><code className="muted">{k.prefix}…</code>
              <span className="badge">{k.scopeType}</span><span className="badge">{k.permission}</span>
              {k.scopeType !== "all" && <span className={k.scopeIds?.length ? "badge" : "badge-red"}>{k.scopeIds?.length ? `${k.scopeIds.length} ${k.scopeType === "apps" ? "app(s)" : "project(s)"}` : "no scope — denied everywhere"}</span>}
              {k.revoked ? <span className="badge-red">revoked</span> : <span className="badge-green">active</span>}
              <span className="text-xs muted">last used: {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "never"}</span>
              {!k.revoked && <button className="btn-danger btn-sm ml-auto" onClick={() => revoke.mutate(k.id)}>Revoke</button>}
            </div>
          ))}
          {!keys.data?.length && <p className="text-sm muted">No API keys yet.</p>}
        </div>
      </section>

      <section className="card">
        <h2 className="font-semibold">Projects, apps &amp; targets</h2>
        <p className="mt-1 text-sm muted">Manage hierarchy via the REST API (e.g. POST /api/v1/projects, POST /api/v1/projects/&lt;slug&gt;/apps) or the curl examples in AGENTS.md.</p>
        <div className="mt-3 flex flex-wrap gap-2">{projects.data?.map((p: any) => <span key={p.id} className="badge">{p.icon} {p.name} <span className="muted">({p.slug})</span></span>)}</div>
      </section>

      <section className="card">
        <h2 className="font-semibold">Export / import JSON</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-primary" onClick={doExport}>Export JSON</button>
          <button className="btn-ghost" disabled={!exportText} onClick={doImport}>Import from textarea</button>
          <a className="btn-ghost" href="/api/v1/admin/backup">⬇ Download DB backup</a>
        </div>
        {dataMsg && <p className="mt-2 text-sm muted">{dataMsg}</p>}
        {importReport && (importReport.skipped.length || importReport.errors.length) && (
          <div className="mt-2 max-h-40 space-y-1 overflow-auto rounded-xl border border-zinc-200 p-3 text-xs dark:border-white/10">
            {importReport.errors.map((e, i) => <p key={`err-${i}`} className="text-red-600 dark:text-red-400">❌ {e}</p>)}
            {importReport.skipped.map((s, i) => <p key={`skip-${i}`} className="muted">⏭ {s}</p>)}
          </div>
        )}
        <textarea className="input mt-3 font-mono text-xs" rows={10} value={exportText} onChange={(e) => setExportText(e.target.value)} placeholder="Exported JSON appears here; paste JSON and Import." />
      </section>
    </div>
  );
}
