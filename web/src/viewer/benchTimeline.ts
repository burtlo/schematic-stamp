/**
 * Draws the replay as a logic analyzer does: a tick ruler, one track per signal (a digital waveform, a stepped 0–15
 * redstone strength, or a stepped number) and an event lane for the test's own steps and checks.
 */
import type { EventKind, Signal, TimelineEvent } from "./benchWaves";

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Width of the column of names and values to the left of the tracks. */
export const NAME_WIDTH = 190;

export const TRACK_HEIGHT: Record<Signal["kind"], number> = { bool: 22, power: 34, number: 28 };
export const EVENT_HEIGHT = 30;
export const RULER_HEIGHT = 20;

/** The ruler's tick spacing: the smallest step that keeps labels at least 56 px apart. */
export function rulerStep(pxPerTick: number): number {
  return [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => s * pxPerTick >= 56) ?? 10000;
}

function grid(ticks: number, px: number, height: number): string {
  const step = rulerStep(px);
  let lines = "";
  for (let t = step; t < ticks; t += step) lines += `<line x1="${t * px}" x2="${t * px}" y1="0" y2="${height}" class="wave-grid"/>`;
  return lines;
}

export function rulerSvg(ticks: number, px: number): string {
  const step = rulerStep(px);
  const width = Math.max(1, ticks * px);
  let marks = "";
  for (let t = 0; t <= ticks; t += step) {
    marks += `<line x1="${t * px}" x2="${t * px}" y1="${RULER_HEIGHT - 6}" y2="${RULER_HEIGHT}" class="wave-tick"/>` +
      `<text x="${t * px + 3}" y="${RULER_HEIGHT - 8}" class="wave-label">${t}${t && t % 20 === 0 ? ` · ${t / 20}s` : ""}</text>`;
  }
  return `<svg class="wave-ruler" width="${width}" height="${RULER_HEIGHT}">${marks}</svg>`;
}

/** One signal's track. Before its first recorded change it is left blank. */
export function trackSvg(signal: Signal, ticks: number, px: number, describe: (state: string, value: number) => string): string {
  const height = TRACK_HEIGHT[signal.kind];
  const width = Math.max(1, ticks * px);
  const top = 3;
  const bottom = height - 3;
  const y = (v: number) => (signal.kind === "bool" ? (v > 0 ? top : bottom) : bottom - (Math.min(v, signal.max) / signal.max) * (bottom - top));
  const pts = signal.points;
  let line = "";
  let fill = "";
  let labels = "";
  let hits = "";
  pts.forEach((p, i) => {
    const x0 = p.tick * px;
    const x1 = (i + 1 < pts.length ? pts[i + 1].tick : ticks) * px;
    const yy = y(p.value);
    line += `${i ? "L" : "M"}${x0},${i ? yy : yy}L${x1},${yy}`;
    if (i + 1 < pts.length) line += `L${x1},${y(pts[i + 1].value)}`;
    if (p.value > 0) fill += `<rect x="${x0}" y="${yy}" width="${Math.max(0, x1 - x0)}" height="${bottom - yy}" class="wave-fill"/>`;
    if (signal.kind !== "bool" && x1 - x0 >= 16) labels += `<text x="${x0 + 3}" y="${Math.max(top + 8, yy - 2)}" class="wave-value">${p.value}</text>`;
    hits += `<rect x="${x0}" y="0" width="${Math.max(1, x1 - x0)}" height="${height}" class="wave-hit"><title>${esc(`tick ${p.tick}: ${describe(p.state, p.value)}`)}</title></rect>`;
    if (i) hits += `<line x1="${x0}" x2="${x0}" y1="0" y2="${height}" class="wave-edge"><title>${esc(`changes at tick ${p.tick}`)}</title></line>`;
  });
  return `<svg class="wave-track ${signal.kind} group-${signal.group.toLowerCase()}" width="${width}" height="${height}">${grid(ticks, px, height)}${fill}<path d="${line}" class="wave-line"/>${labels}${hits}</svg>`;
}

const GLYPH: Record<EventKind, string> = { test: "▶", input: "◆", check: "✓", fail: "✗", break: "⏸", log: "•" };

/** The event lane: tests and input changes on the top row, checks, failures and pause points on the bottom. */
export function eventsSvg(events: TimelineEvent[], ticks: number, px: number, words: (e: TimelineEvent) => string): string {
  const width = Math.max(1, ticks * px);
  let body = grid(ticks, px, EVENT_HEIGHT);
  let lastLabelEnd = -Infinity;
  for (const e of events) {
    const x = e.tick * px;
    const lower = e.kind === "check" || e.kind === "fail" || e.kind === "break" || e.kind === "log";
    const cy = lower ? 21 : 8;
    const cls = e.kind === "check" ? (e.ok ? "check ok" : "check bad") : e.kind;
    const glyph = e.kind === "check" && !e.ok ? GLYPH.fail : GLYPH[e.kind];
    const label = e.kind === "test" && x > lastLabelEnd ? `<text x="${x + 9}" y="${cy + 3}" class="wave-ev-label">${esc(words(e))}</text>` : "";
    if (label) lastLabelEnd = x + 9 + words(e).length * 5.5;
    body += `<g class="wave-ev ${cls}" data-act="goto" data-tick="${e.tick}"><title>${esc(`tick ${e.tick}: ${words(e)}`)}</title>` +
      `<line x1="${x}" x2="${x}" y1="${lower ? 14 : 0}" y2="${lower ? EVENT_HEIGHT : 16}" class="wave-ev-stem"/>` +
      `<text x="${x}" y="${cy + 4}" text-anchor="middle" class="wave-ev-glyph">${glyph}</text>${label}</g>`;
  }
  return `<svg class="wave-events" width="${width}" height="${EVENT_HEIGHT}">${body}</svg>`;
}
