import React from "react";

/** Minimal safe markdown: escapes HTML first, then headings, bold, italic, code, lists, links. */
export function Markdown({ text }: { text: string }) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) => {
    let h = esc(s);
    h = h.replace(/`([^`]+)`/g, "<code class='rounded bg-zinc-100 px-1 py-0.5 text-[0.85em] dark:bg-zinc-800'>$1</code>");
    h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    h = h.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    // The whole line was escaped first, so the captured URL already has
    // &amp; — undo that, then escape exactly once for a single-quoted
    // attribute (a bare ' would break out of href='…' and inject handlers).
    h = h.replace(/\[([^\]]+)\]\((https?:[^\s'")]+)\)/g, (_m, text: string, url: string) => {
      const safeUrl = url.replace(/&amp;/g, "&").replace(/&/g, "&amp;").replace(/'/g, "&#39;");
      return `<a class='text-sky-600 underline dark:text-sky-400' href='${safeUrl}' target='_blank' rel='noreferrer'>${text}</a>`;
    });
    return h;
  };
  const lines = (text ?? "").split("\n");
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: number) => { if (list.length) { blocks.push(<ul key={key} className="list-disc pl-5 my-1 space-y-1">{list.map((li, i) => <li key={i} dangerouslySetInnerHTML={{ __html: inline(li) }} />)}</ul>); list = []; } };
  lines.forEach((line, i) => {
    if (/^#{1,3}\s/.test(line)) { flush(i); const lvl = line.match(/^#+/)![0].length; blocks.push(React.createElement(`h${lvl}`, { key: i, className: "font-bold mt-3 mb-1", dangerouslySetInnerHTML: { __html: inline(line.replace(/^#+\s/, "")) } })); }
    else if (/^\s*[-*]\s+/.test(line)) list.push(line.replace(/^\s*[-*]\s+/, ""));
    else if (/^\s*\d+[.)]\s+/.test(line)) list.push(line.replace(/^\s*\d+[.)]\s+/, ""));
    else { flush(i); if (line.trim()) blocks.push(<p key={i} dir="auto" dangerouslySetInnerHTML={{ __html: inline(line) }} />); }
  });
  flush(lines.length);
  return <div className="space-y-1 text-sm leading-relaxed">{blocks}</div>;
}
