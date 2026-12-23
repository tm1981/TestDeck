import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api";
import { Icon, shortPlatform } from "./ui";

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname } = useLocation();
  const tree = useQuery({ queryKey: ["tree"], queryFn: () => get<any[]>("/api/v1/tree") });
  const inbox = useQuery({ queryKey: ["inbox-count"], queryFn: () => get<any[]>("/api/v1/inbox") });
  const cls = (active: boolean) => active ? "nav-link-active" : "nav-link";
  const close = () => onClose();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <aside aria-hidden={!open && undefined} className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col overflow-y-auto border-r border-zinc-200/80 bg-white p-4 transition-transform duration-200 dark:border-white/10 dark:bg-zinc-950 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${open ? "translate-x-0 visible" : "-translate-x-full invisible lg:visible"}`}>
      <div className="flex items-center justify-between px-1">
        <Link to="/" onClick={close} className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-lg text-white shadow-sm">🧪</span>
          <span className="text-lg font-semibold tracking-tight">TestDeck</span>
        </Link>
        <button className="icon-btn lg:hidden" onClick={close} aria-label="Close menu"><Icon name="close" /></button>
      </div>
      <nav className="mt-6 space-y-1">
        <Link className={cls(pathname === "/")} to="/" onClick={close}><Icon name="home" />All projects</Link>
        <Link className={cls(pathname === "/inbox")} to="/inbox" onClick={close}>
          <Icon name="inbox" />Agent inbox
          {inbox.data?.length ? <span className="ml-auto rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white">{inbox.data.length}</span> : null}
        </Link>
        <Link className={cls(pathname === "/settings")} to="/settings" onClick={close}><Icon name="settings" />Settings</Link>
        <a className="nav-link" href="/docs" target="_blank" rel="noreferrer"><Icon name="book" />API docs</a>
      </nav>
      <div className="mt-7 flex items-center justify-between px-1">
        <p className="section-title">Projects</p>
        <Link to="/?newProject=1" onClick={close} className="btn-ghost btn-sm" title="Create a new project">+ New</Link>
      </div>
      <div className="mt-2 flex-1 space-y-5">
        {tree.data?.map((p: any) => (
          <div key={p.id}>
            <Link onClick={close} className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold hover:bg-zinc-100 dark:hover:bg-white/5 ${pathname === `/projects/${p.slug}` ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300" : ""}`} to={`/projects/${p.slug}`}>
              <span>{p.icon}</span>{p.name}
            </Link>
            <div className="ml-5 mt-1 space-y-1.5 border-l border-zinc-200 pl-2 dark:border-white/10">
              {p.apps.map((a: any) => (
                <div key={a.id}>
                  <Link onClick={close} className={`${cls(pathname === `/projects/${p.slug}/apps/${a.slug}`)} py-1 text-xs font-medium`} to={`/projects/${p.slug}/apps/${a.slug}`}>{a.name}</Link>
                  <div>
                    {a.targets.map((t: any) => (
                      <Link key={t.id} onClick={close} className={`${cls(pathname === `/targets/${t.id}`)} py-1.5 text-[13px]`} to={`/targets/${t.id}`}>
                        <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200" title={t.displayName}>{shortPlatform(t.displayName, a.name, p.name)}</span>
                        <span className="shrink-0 text-xs muted">{t.latestBuild ? `${t.latestBuild.version} (${t.latestBuild.buildNumber})` : "no build"}</span>
                        {t.failingCount ? <span className="badge-red shrink-0 tabular-nums" title={`${t.failingCount} failing`}>{t.failingCount}<span className="sr-only"> failing</span></span> : null}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
