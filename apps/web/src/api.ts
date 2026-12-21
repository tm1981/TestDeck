import { hc } from "hono/client";
import type { AppType } from "../../server/src/app";

export const client = hc<AppType>("/");

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, ...init });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}
export const get = <T = any>(path: string) => api<T>(path);
export const post = <T = any>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const patch = <T = any>(path: string, body?: unknown) => api<T>(path, { method: "PATCH", body: body === undefined ? undefined : JSON.stringify(body) });
export const del = <T = any>(path: string) => api<T>(path, { method: "DELETE" });

export const STATUS_ICON: Record<string, string> = { passed: "✅", failed: "❌", blocked: "⛔", skipped: "⏭️", in_progress: "🔄", todo: "⬜" };
export const STATUS_COLOR: Record<string, string> = { passed: "text-green-400", failed: "text-red-400", blocked: "text-orange-400", skipped: "text-gray-400", in_progress: "text-yellow-400", todo: "text-gray-400" };
export const PRIORITY_COLOR: Record<string, string> = { critical: "bg-red-600", high: "bg-orange-500", medium: "bg-yellow-500", low: "bg-gray-500" };
