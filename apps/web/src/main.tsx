import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import "./index.css";
import { Sidebar } from "./components/Sidebar";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { ProjectPage } from "./pages/Project";
import { AppPage } from "./pages/AppPage";
import { TargetPage } from "./pages/TargetPage";
import { RunPage } from "./pages/RunPage";
import { ComparePage } from "./pages/Compare";
import { VersionMatrix } from "./pages/VersionMatrix";
import { Inbox } from "./pages/Inbox";
import { Settings } from "./pages/Settings";
import { get, post } from "./api";
import { Icon } from "./components/ui";

const qc = new QueryClient();

function Shell({ children }: { children: React.ReactNode }) {
  const [sidebar, setSidebar] = useState(false);
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ["me"], queryFn: () => get<any>("/api/v1/auth/me"), retry: false });
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);
  if (me.isLoading) return <p className="p-6">Loading…</p>;
  if (me.isError) return <Navigate to="/login" replace />;
  return (
    <div className="flex min-h-screen">
      {sidebar && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setSidebar(false)} />}
      <Sidebar open={sidebar} onClose={() => setSidebar(false)} />
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-zinc-200/80 bg-white/80 px-4 py-2.5 backdrop-blur-md dark:border-white/10 dark:bg-zinc-950/80 sm:px-6">
          <button className="icon-btn lg:hidden" aria-label="Open menu" onClick={() => setSidebar(true)}><Icon name="menu" /></button>
          <Link to="/" className="font-semibold tracking-tight lg:hidden">TestDeck</Link>
          <div className="ml-auto flex items-center gap-2">
            <span className="mr-1 hidden text-sm muted sm:inline">{me.data?.principal?.actor?.name}</span>
            <button className="icon-btn" onClick={() => setDark(!dark)} aria-label={dark ? "Use light theme" : "Use dark theme"} title={dark ? "Use light theme" : "Use dark theme"}><Icon name={dark ? "sun" : "moon"} /></button>
            <button className="btn-quiet btn-sm h-9" onClick={async () => { try { await post("/api/v1/auth/logout", {}); } catch { /* still leave */ } navigate("/login"); }}>Log out</button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={qc}>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<Shell><Dashboard /></Shell>} />
        <Route path="/projects/:slug" element={<Shell><ProjectPage /></Shell>} />
        <Route path="/projects/:projectSlug/apps/:appSlug" element={<Shell><AppPage /></Shell>} />
        <Route path="/apps/:slug" element={<Navigate to="/" replace />} />
        <Route path="/targets/:id" element={<Shell><TargetPage /></Shell>} />
        <Route path="/runs/:runId" element={<Shell><RunPage /></Shell>} />
        <Route path="/compare/:buildId?" element={<Shell><ComparePage /></Shell>} />
        <Route path="/versions/:id" element={<Shell><VersionMatrix /></Shell>} />
        <Route path="/inbox" element={<Shell><Inbox /></Shell>} />
        <Route path="/settings" element={<Shell><Settings /></Shell>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </QueryClientProvider>
);
