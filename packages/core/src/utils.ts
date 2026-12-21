export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) {
    super(message); this.name = "AppError";
  }
}
export const notFound = (what = "Resource") => new AppError("NOT_FOUND", `${what} not found`, 404);
export const conflict = (msg: string) => new AppError("CONFLICT", msg, 409);
export const forbidden = (msg = "Forbidden") => new AppError("FORBIDDEN", msg, 403);

export function slugify(name: string): string {
  const s = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || "item";
}

export function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let i = 2; while (taken.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** Normalized title similarity: Jaccard on tokens blended with bigram Dice. 0..1 */
export function titleSimilarity(a: string, b: string): number {
  const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const tokens = (s: string) => new Set(s.split(" ").filter((w) => w.length > 1));
  const A = tokens(na), B = tokens(nb);
  let inter = 0; for (const t of A) if (B.has(t)) inter++;
  const jaccard = A.size && B.size ? inter / (A.size + B.size - inter) : 0;
  const bigrams = (s: string) => { const set = new Set<string>(); for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2)); return set; };
  const BA = bigrams(na), BB = bigrams(nb);
  let bi = 0; for (const t of BA) if (BB.has(t)) bi++;
  const dice = BA.size && BB.size ? (2 * bi) / (BA.size + BB.size) : 0;
  return Math.max(jaccard, dice * 0.9);
}

export function ftsQuery(q: string): string {
  // Quote each token; OR so partial matches work, safe against FTS operators.
  // Drop tokens that are empty after stripping quotes (e.g. a lone `"`).
  return q.trim().split(/\s+/).map((w) => w.replace(/"/g, "")).filter(Boolean).map((w) => `"${w}"`).join(" OR ");
}

export interface Actor { type: "user" | "agent" | "ci"; name: string; keyId?: string; }
export const userActor = (name = "user"): Actor => ({ type: "user", name });
