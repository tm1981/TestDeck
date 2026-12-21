import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { post } from "../api";

export function Login() {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try { await post("/api/v1/auth/login", { username, password }); navigate("/"); }
    catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6 sm:p-8">
        <div className="text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-2xl text-white shadow-md">🧪</span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">TestDeck</h1>
          <p className="mt-1 text-sm muted">Sign in to manage your test runs.</p>
        </div>
        <div className="field"><label className="field-label">Username</label>
          <input className="input" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" autoComplete="username" />
        </div>
        <div className="field"><label className="field-label">Password</label>
          <input type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" />
        </div>
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <button className="btn-primary w-full py-2.5" disabled={busy || !password}>{busy ? "Signing in…" : "Log in"}</button>
        <p className="text-center text-xs muted">Credentials come from the server environment. Change the password later in Settings.</p>
      </form>
    </div>
  );
}
