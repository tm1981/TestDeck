import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../api";

const PLATFORMS = ["Android", "iOS", "Windows", "macOS", "Linux", "Web", "Samsung TV", "LG TV", "Android TV", "Other"] as const;

export function NewPlatformForm({ appId, appName }: { appId: string; appName: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]>("Android");
  const [displayName, setDisplayName] = useState("");
  const [distributionNotes, setDistributionNotes] = useState("");
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: () => post<any>(`/api/v1/apps/${appId}/targets`, {
      platform,
      displayName: displayName.trim() || `${appName} — ${platform}`,
      distributionNotes: distributionNotes.trim(),
    }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["targets"] });
      qc.invalidateQueries({ queryKey: ["tree"] });
      navigate(`/targets/${t.id}`);
    },
    onError: (e: Error) => setError(e.message),
  });

  if (!open) return <button className="btn-primary" onClick={() => setOpen(true)}>+ Add platform</button>;

  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); create.mutate(); }}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Add a platform <span className="text-sm font-normal muted">(a checklist for one target)</span></h2>
        <button type="button" className="btn-quiet btn-sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field">
          <label className="field-label">Platform *</label>
          <select className="input" value={platform} onChange={(e) => setPlatform(e.target.value as (typeof PLATFORMS)[number])}>
            {PLATFORMS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="field-label">Display name</label>
          <input className="input" placeholder={`${appName} — ${platform}`} value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoFocus />
        </div>
      </div>
      <div className="field">
        <label className="field-label">How is it distributed? (optional)</label>
        <input className="input" placeholder="e.g. Play internal track, TestFlight, sideload…" value={distributionNotes} onChange={(e) => setDistributionNotes(e.target.value)} />
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <button className="btn-primary" disabled={create.isPending}>{create.isPending ? "Adding…" : "Add platform & open its checklist"}</button>
    </form>
  );
}
