import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { Icon, StatusMark, statusLabel } from "../components/ui";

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
  const label = (x: any) => `${x.version} (${x.buildNumber}), ${new Date(x.createdAt).toLocaleDateString()}`;
  return (
    <div className="space-y-5">
      <header><h1 className="page-title">Compare builds</h1><p className="page-sub">See what changed between two builds of a platform. Tests that used to pass come first.</p></header>
      <div className="card flex flex-wrap items-end gap-3">
        <div className="field min-w-56 flex-1"><label className="field-label">From</label>
          <select className="input" value={a} onChange={(e) => pickFrom(e.target.value)}><option value="" disabled>Pick first build…</option>{platforms.data?.map((x) => <optgroup key={x.target.id} label={x.target.displayName}>{x.builds.map((y: any) => <option key={y.id} value={y.id}>{label(y)}</option>)}</optgroup>)}</select>
        </div>
        <Icon name="chevron" className="mb-2.5 hidden text-zinc-400 sm:block" />
        <div className="field min-w-56 flex-1"><label className="field-label">To</label>
          <select className="input" value={b} disabled={!from || from.builds.length < 2} onChange={(e) => setParams({ a, b: e.target.value })}><option value="">{!from ? "Pick the first build first…" : from.builds.length < 2 ? "This platform has only one build" : "Pick second build…"}</option>{from?.builds.filter((y: any) => y.id !== a).map((y: any) => <option key={y.id} value={y.id}>{label(y)}</option>)}</select>
        </div>
      </div>
      {platforms.isError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load builds: {(platforms.error as Error).message}</p>}
      {cmp.isError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{(cmp.error as Error).message}</p>}
      {cmp.data && (
        <>
          <div className="flex flex-wrap gap-2">
                        <span className="badge">{cmp.data.changes.length} changed</span>
            <span className={cmp.data.regressions.length ? "badge-red" : "badge"}>{cmp.data.regressions.length} {cmp.data.regressions.length === 1 ? "regression" : "regressions"}</span>
            <span className={cmp.data.improvements.length ? "badge-green" : "badge"}>{cmp.data.improvements.length} {cmp.data.improvements.length === 1 ? "improvement" : "improvements"}</span>
          </div>
          <div className="space-y-2">
            {cmp.data.changes.map((c: any) => (
              <div key={c.taskId} className={`card flex flex-wrap items-center gap-3 !p-3.5 ${c.regression ? "!border-red-300 bg-red-50/60 dark:!border-red-500/40 dark:bg-red-500/5" : ""}`}>
                <span dir="auto" className="min-w-56 flex-1 font-medium">{c.title}{c.regression && <span className="badge-red ml-2">Regression</span>}</span>
                <span className="flex items-center gap-1.5 text-sm"><StatusMark status={c.a} />{statusLabel(c.a)}<Icon name="chevron" className="text-zinc-400" /><StatusMark status={c.b} />{statusLabel(c.b)}</span>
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
