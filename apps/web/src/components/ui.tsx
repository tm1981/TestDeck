/** Small shared visuals. Status colour is the only loud colour in the app. */

const ICONS = {
  home: "M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5",
  inbox: "M4 13.5 6.5 5h11L20 13.5V19H4v-5.5Zm0 0h4.5l1.5 2.5h4l1.5-2.5H20",
  settings: "M4 7h9m4 0h3M4 17h3m4 0h9M13 4.5v5M7 14.5v5",
  book: "M5 4.5h12.5V17H6.75A1.75 1.75 0 0 0 5 18.75V4.5Zm0 14.25c0 .97.78 1.75 1.75 1.75H17.5V17",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-5v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  chevron: "m9 6 6 6-6 6",
} as const;

export function Icon({ name, className = "" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={`h-[18px] w-[18px] shrink-0 ${className}`}>
      <path d={ICONS[name]} />
    </svg>
  );
}

const MARKS: Record<string, { box: string; glyph?: string; label: string }> = {
  passed: { box: "bg-emerald-600 text-white", glyph: "m4.5 8.3 2.3 2.3 4.7-5", label: "Passed" },
  failed: { box: "bg-red-600 text-white", glyph: "m5.3 5.3 5.4 5.4m0-5.4-5.4 5.4", label: "Failed" },
  blocked: { box: "bg-amber-400 text-amber-950", glyph: "M4.7 8h6.6", label: "Blocked" },
  skipped: { box: "bg-zinc-300 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200", glyph: "m6 5 3 3-3 3m4.3-6v6", label: "Skipped" },
  in_progress: { box: "border-2 border-indigo-500 text-indigo-500", glyph: "M8 5.5V8l1.6 1.3", label: "In progress" },
  todo: { box: "border-2 border-zinc-300 dark:border-zinc-600", label: "Not tested" },
};
export const statusLabel = (status: string) => MARKS[status]?.label ?? status;

/** Round status mark. Shape and colour both differ, so it never relies on colour alone. */
export function StatusMark({ status, className = "" }: { status: string; className?: string }) {
  const m = MARKS[status] ?? MARKS.todo!;
  return (
    <span role="img" aria-label={m.label} title={m.label} className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full align-[-4px] ${m.box} ${className}`}>
      {m.glyph && <svg viewBox="0 0 16 16" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={m.glyph} /></svg>}
    </span>
  );
}

const PRIORITY: Record<string, string> = {
  critical: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  high: "bg-orange-50 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300",
  medium: "bg-zinc-100 text-zinc-600 dark:bg-white/5 dark:text-zinc-300",
  low: "bg-zinc-100 text-zinc-500 dark:bg-white/5 dark:text-zinc-400",
};
/** Fixed width, so task titles line up down a list. */
export function Priority({ level }: { level: string }) {
  return <span className={`inline-block w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center text-xs font-medium ${PRIORITY[level] ?? PRIORITY.medium}`}>{level}</span>;
}

type Progress = { total?: number; done?: number; passed?: number; failed?: number; blocked?: number; percent?: number } | null | undefined;
/** Progress split by result, so "100% tested" with failures never looks all green. */
export function StatusBar({ progress: p, className = "h-2.5" }: { progress: Progress; className?: string }) {
  const total = p?.total ?? 0;
  const { passed = 0, failed = 0, blocked = 0, done = 0 } = p ?? {};
  const other = Math.max(done - passed - failed - blocked, 0); // skipped / in progress
  const parts: [string, number][] = [["bg-emerald-500", passed], ["bg-red-500", failed], ["bg-amber-400", blocked], ["bg-zinc-400 dark:bg-zinc-500", other]];
  return (
    <div role="progressbar" aria-label={`${done} of ${total} tested, ${failed} failed, ${blocked} blocked`} aria-valuenow={p?.percent ?? 0} aria-valuemin={0} aria-valuemax={100} className={`flex w-full gap-0.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 ${className}`}>
      {total > 0 && parts.map(([color, n]) => n > 0 && <div key={color} className={`h-full min-w-1 transition-all ${color}`} style={{ width: `${(n / total) * 100}%` }} />)}
    </div>
  );
}

/** "Flutter — Android" under the app "Flutter" is just "Android". */
export function shortPlatform(displayName: string, ...parents: (string | undefined)[]) {
  for (const parent of parents) {
    if (!parent || !displayName.startsWith(parent)) continue;
    const rest = displayName.slice(parent.length).match(/^\s*[—–:|/-]\s*(.+)$/);
    if (rest) return rest[1]!;
  }
  return displayName;
}
