import { useMemo, useRef, useState } from "react";
import { PROJECT_ICONS } from "./projectIcons";

export function IconPicker({ value, onChange, color }: { value: string; onChange: (icon: string) => void; color?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const searchRef = useRef<HTMLInputElement>(null);

  const categories = useMemo(() => ["All", ...Array.from(new Set(PROJECT_ICONS.map((i) => i[2])))], []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROJECT_ICONS.filter(([, name, cat, keywords]) => {
      if (category !== "All" && cat !== category) return false;
      if (!q) return true;
      return name.toLowerCase().includes(q) || keywords.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
    });
  }, [query, category]);

  const toggle = () => {
    setOpen((o) => !o);
    if (!open) {
      setQuery("");
      setCategory("All");
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };

  const pick = (icon: string) => {
    onChange(icon);
    setOpen(false);
  };

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label="Select project icon"
        className="flex w-full items-center gap-3 rounded-xl border border-zinc-300 bg-white px-3 py-2 shadow-sm transition hover:border-indigo-400 hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 dark:hover:bg-zinc-800"
      >
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-2xl"
          style={color ? { backgroundColor: `${color}22` } : undefined}
        >
          {value || "✨"}
        </span>
        <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300">{open ? "Pick an icon" : "Select icon"}</span>
        <span className="ml-auto text-zinc-400">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="mt-2 rounded-2xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-white/10 dark:bg-zinc-900" role="listbox" aria-label="Choose an icon">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Choose an icon</h3>
            <button type="button" className="icon-btn" aria-label="Close icon picker" onClick={() => setOpen(false)}>✕</button>
          </div>

          <div className="relative mt-3">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400">🔍</span>
            <input
              ref={searchRef}
              className="input pl-9"
              placeholder="Search icons… e.g. rocket, tv, money, beach"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
              aria-label="Search icons"
            />
          </div>

          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition ${category === c ? "bg-indigo-600 text-white shadow" : "border border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-zinc-800"}`}
              >
                {c}
              </button>
            ))}
          </div>

          {filtered.length ? (
            <div className="mt-3 grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto sm:grid-cols-4 md:grid-cols-6">
              {filtered.map(([emoji, name, cat]) => (
                <button
                  key={emoji}
                  type="button"
                  role="option"
                  aria-selected={emoji === value}
                  aria-label={name}
                  title={name}
                  onClick={() => pick(emoji)}
                  className={`relative flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 transition hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 ${emoji === value ? "border-indigo-500 bg-indigo-50 ring-2 ring-indigo-500/40 dark:border-indigo-400 dark:bg-indigo-500/15" : "border-transparent"}`}
                >
                  <span className="text-2xl leading-none">{emoji}</span>
                  <span className="max-w-full truncate text-[11px] font-medium text-zinc-600 dark:text-zinc-300">{name}</span>
                  {emoji === value && <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-[10px] text-white">✓</span>}
                </button>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-sm muted">No icons match “{query}”{category !== "All" ? ` in ${category}` : ""}. Try another word.</p>
          )}

          <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-white/5">
            <span className="text-xs muted">{filtered.length} icon{filtered.length === 1 ? "" : "s"}</span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
