import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get, STATUS_ICON } from "../api";

export function ComparePage() {
  const { buildId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const a = params.get("a") ?? buildId;
  const b = params.get("b") ?? "";
  const cmp = useQuery({ queryKey: ["compare", a, b], queryFn: () => get<any>(`/api/v1/builds/compare?a=${a}&b=${b}`), enabled: !!a && !!b });
  // Every build of every platform: comparing needs two builds of the SAME
  // platform, so listing only the latest one could never work.
  const platforms = useQuery({
    queryKey: ["builds", "compare"],
    queryFn: async () => {
      const tree = await get<any[]>("/api/v1/tree");
      const targets = tree.flatMap((p: any) => p.apps.flatMap((ap: any) => ap.targets));
      const all = await Promise.all(targets.map(async (t: any) => ({ target: t, builds: await get<any[]>(`/api/v1/targets/${t.id}/builds`) })));
      return all.filter((x) => x.builds.length);
    },
  });
  const platformOf = (buildId: string) => platforms.data?.find((x) => x.builds.some((x2: any) => x2.id === buildId));
  const from = platformOf(a);
  // Picking a build from another platform clears a "To" that no longer fits.
  const pickFrom = (id: string) => setParams({ a: id, b: b && platformOf(id) === platformOf(b) && id !== b ? b : "" });
  const label = (x: any) => `v${x.version} (${x.buildNumber}) · ${new Date(x.createdAt).toLocaleDateString()}`;
  return (
    <div className="space-y-5">
      <header><h1 className="page-title">Compare builds</h1><p className="page-sub">Regressions (passed → failed) are highlighted first.</p></header>
      <div className="card flex flex-wrap items-end gap-3">
        <div className="field flex-1"><label className="field-label">From</label>
          <select className="input" value={a} onChange={(e) => pickFrom(e.target.value)}><option value="" disabled>Pick first build…</option>{platforms.data?.map((x) => <optgroup key={x.target.id} label={x.target.displayName}>{x.builds.map((y: any) => <option key={y.id} value={y.id}>{label(y)}</option>)}</optgroup>)}</select>
        </div>
        <span className="pb-2 muted">→</span>
        <div className="field flex-1"><label className="field-label">To</label>
          <select className="input" value={b} disabled={!from || from.builds.length < 2} onChange={(e) => setParams({ a, b: e.target.value })}><option value="">{!from ? "Pick the first build first…" : from.builds.length < 2 ? "This platform has only one build" : "Pick second build…"}</option>{from?.builds.filter((y: any) => y.id !== a).map((y: any) => <option key={y.id} value={y.id}>{label(y)}</option>)}</select>
        </div>
      </div>
      {platforms.isError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load builds: {(platforms.error as Error).message}</p>}
      {cmp.isError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{(cmp.error as Error).message}</p>}
      {cmp.data && (
        <>
          <div className="flex flex-wrap gap-2">
            <span className="badge">v{cmp.data.a.version} ({cmp.data.a.buildNumber}) → v{cmp.data.b.version} ({cmp.data.b.buildNumber})</span>
            <span className="badge">{cmp.data.changes.length} changed</span>
            <span className={cmp.data.regressions.length ? "badge-red" : "badge"}>{cmp.data.regressions.length} regressions</span>
            <span className={cmp.data.improvements.length ? "badge-green" : "badge"}>{cmp.data.improvements.length} improvements</span>
          </div>
          <div className="space-y-2">
            {cmp.data.changes.map((c: any) => (
              <div key={c.taskId} className={`card flex flex-wrap items-center gap-3 !p-3.5 ${c.regression ? "!border-red-300 bg-red-50/60 dark:!border-red-500/40 dark:bg-red-500/5" : ""}`}>
                <span dir="auto" className="min-w-56 flex-1 font-medium">{c.regression ? "📉 REGRESSION · " : ""}{c.title}</span>
                <span className="flex items-center gap-1.5 text-sm"><span>{STATUS_ICON[c.a]} {c.a}</span><span className="muted">→</span><span>{STATUS_ICON[c.b]} {c.b}</span></span>
                {c.noteB && <span className="w-full text-sm muted">{c.noteB}</span>}
              </div>
            ))}
            {!cmp.data.changes.length && <p className="muted">No differences between these builds.</p>}
          </div>
        </>
      )}
    </div>
  );
}
