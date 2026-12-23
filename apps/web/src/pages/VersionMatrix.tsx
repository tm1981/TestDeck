import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { StatusMark } from "../components/ui";

export function VersionMatrix() {
  const { id = "" } = useParams();
  const matrix = useQuery({ queryKey: ["version-matrix", id], queryFn: () => get<any>(`/api/v1/versions/${id}/matrix`) });
  if (matrix.isError) return <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Couldn't load this version: {(matrix.error as Error).message}</p>;
  if (!matrix.data) return <p className="muted">Loading…</p>;
  const { version, targets, tasks } = matrix.data;
  return (
    <div className="space-y-5">
      <header>
        <h1 className="page-title">{matrix.data.app.name} {version.name}</h1>
        <p className="page-sub">Latest result of every task on every platform in this version. <span className="badge">{version.status}</span></p>
      </header>
      <div className="card overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead><tr className="border-b border-zinc-200 text-left text-xs muted dark:border-white/10">
            <th className="pb-3 pr-3">Task</th>
            {targets.map((tg: any) => <th key={tg.target.id} className="px-4 pb-3 text-center">{tg.target.displayName}<br /><span className="font-normal">{tg.build ? `v${tg.build.version} (${tg.build.buildNumber})` : "no build"}</span></th>)}
          </tr></thead>
          <tbody>
            {tasks.map((t: any) => (
              <tr key={t.id} className="border-b border-zinc-100 last:border-0 dark:border-white/5">
                <td className="py-2.5 pr-3" dir="auto">{t.title} <span className="muted">#{ (t.tags ?? []).join(" ") }</span></td>
                {targets.map((tg: any) => {
                  const status = tg.latest[t.id];
                  return <td key={tg.target.id} className="px-4 py-2.5 text-center" >{status ? <StatusMark status={status} /> : <span title="Not run" className="text-zinc-400 dark:text-zinc-600">–</span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!tasks.length && <p className="py-3 text-sm muted">No builds are linked to this version yet. Register a build with appVersion set to “{version.name}” (REST) to fill this table.</p>}
      </div>
    </div>
  );
}
