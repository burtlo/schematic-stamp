import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/** What this copy of the book is called, the port it always has, and its color. */
export type BookLabel = { name: string | null; port: number | null; color: string };

const COLORS = { named: "#e8b64c", work: "#a678f0" };

/**
 * From "viewer" in stamp.config.json, which Git ignores, so each folder has its own. A linked worktree without a name
 * there goes by its folder, so a copy somebody works in is never taken for the book itself.
 */
export function bookLabel(repo: string): BookLabel {
  let set: { name?: unknown; port?: unknown; color?: unknown } = {};
  try {
    set = JSON.parse(fs.readFileSync(path.join(repo, "stamp.config.json"), "utf8")).viewer ?? {};
  } catch {
    // No settings of its own.
  }
  const own = typeof set.name === "string" && set.name.trim() ? set.name.trim() : null;
  const worktree = fs.statSync(path.join(repo, ".git"), { throwIfNoEntry: false })?.isFile() ? `Work copy: ${path.basename(repo)}` : null;
  const port = Number.isInteger(set.port) && (set.port as number) > 0 && (set.port as number) < 65536 ? (set.port as number) : null;
  const color = typeof set.color === "string" && /^#[0-9a-f]{6}$/i.test(set.color) ? set.color : own ? COLORS.named : COLORS.work;
  return { name: own ?? worktree, port, color };
}

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The page with the name first in its tab, an icon in its color, and a tag along the top edge. */
export function labelled(html: string, { name, color }: BookLabel): string {
  if (!name) return html;
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${color}"/><text x="8" y="12" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="11">${esc([...name][0].toUpperCase())}</text></svg>`;
  return html
    .replace("<title>Stamp Book</title>", () => `<title>${esc(name)} · Stamp Book</title>\n  <link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">`)
    .replace("<body>", () => `<body>\n  <div id="book-label" style="--label: ${color}"><b>${esc(name)}</b></div>`);
}

export function showBookLabel(label: BookLabel): Plugin {
  return { name: "book-label", apply: "serve", transformIndexHtml: { order: "pre", handler: (html) => labelled(html, label) } };
}
