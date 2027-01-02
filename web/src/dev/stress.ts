/**
 * Dev-only browser automation for the stamp viewer.
 *
 * From the dev server's console (npm run dev):
 *   await __stampStress.walk({ perTag: 6 })   // load stamps across a spread of tags
 *   await __stampStress.rapid({ clicks: 15 })      // click through stamps faster than they load
 *   await __stampStress.layers()                   // toggle slice layers on the current stamp
 *
 *   await __stampStress.scroll()                   // fling through the grid, all stamps and a few tags
 *
 * Each returns a report: timings plus a list of failures (empty = all good).
 */

type Snapshot = {
  viewingId: string;
  selectedId: string;
  status: string | null;
  vertices: number;
  minY: number | null;
  maxY: number | null;
  volume: [number, number, number] | null;
  slices: { axis: string; count: number; hidden: number[] } | null;
  sliceRebuilds: number;
  gpu: { geometries: number; textures: number };
  heapMB: number | null;
};

type Hud = { pick: (id: string) => boolean; visibleIds: () => string[] };
type Debug = { snapshot: () => Snapshot; hud: () => Hud | null };

function hud(): Hud {
  const h = debug().hud();
  if (!h) throw new Error("HUD not mounted");
  return h;
}

function tile(id: string): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>(`#hud-library-grid .hud-thumb[data-id="${CSS.escape(id)}"]`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

function debug(): Debug {
  const d = (window as unknown as { __stampDebug?: Debug }).__stampDebug;
  if (!d) throw new Error("__stampDebug missing (dev server only)");
  return d;
}

async function waitFor<T>(check: () => T | null | false | undefined, timeoutMs: number): Promise<T | null> {
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) {
    const value = check();
    if (value) return value;
    await sleep(16);
  }
  return null;
}

/** "" is every stamp. */
const TAGS = ["", "redstone", "house", "boat", "tree", "furniture"];

function thumbs(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("#hud-library-grid .hud-thumb")];
}

async function openTag(tag: string): Promise<number> {
  const started = performance.now();
  const search = document.querySelector<HTMLInputElement>("#hud-search")!;
  search.value = tag && `tag:"${tag}"`;
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await frame();
  await frame();
  return Math.round(performance.now() - started);
}

/** Click a thumbnail and wait for the 3D view, materials and thumbnail to agree. */
async function pickAndVerify(id: string, failures: string[], timeoutMs = 20000) {
  const started = performance.now();
  if (!hud().pick(id)) failures.push(`${id}: not in the current list`);
  const clickMs = performance.now() - started;
  const btn = tile(id);
  if (!btn) failures.push(`${id}: tile not rendered after pick`);
  const name = btn?.title ?? "";
  const snap = await waitFor(() => {
    const s = debug().snapshot();
    return s.viewingId === id && !s.status ? s : null;
  }, timeoutMs);
  const readyMs = Math.round(performance.now() - started);
  if (!snap) {
    failures.push(`${id}: not shown within ${timeoutMs} ms (status: ${debug().snapshot().status})`);
    return { id, clickMs, readyMs, vertices: 0 };
  }
  if (snap.vertices <= 0) failures.push(`${id}: mesh has no vertices`);
  if (snap.selectedId !== id) failures.push(`${id}: HUD selected ${snap.selectedId}`);
  const selected = document.querySelectorAll("#hud-library-grid .hud-thumb.selected");
  if (selected.length !== 1 || (selected[0] as HTMLElement).dataset.id !== id) {
    failures.push(`${id}: ${selected.length} highlighted thumbnails`);
  }
  const title = document.querySelector("#hud-materials-title")?.textContent;
  if (title !== name) failures.push(`${id}: materials title "${title}" != "${name}"`);
  const rows = await waitFor(() => {
    const n = document.querySelectorAll("#hud-materials-list li[data-item]").length;
    return n > 0 ? n : null;
  }, 5000);
  if (!rows) failures.push(`${id}: no material rows`);
  const missingIcons = document.querySelectorAll("#hud-materials-list .item-icon-missing").length;
  if (missingIcons) failures.push(`${id}: ${missingIcons} material icons missing`);
  const img = tile(id)?.querySelector("img");
  // Thumbnails are queued (data-src) until on screen; wait for the real src to finish.
  const imgOk = await waitFor(() => (img && !img.dataset.src && img.getAttribute("src") && img.complete ? img : null), 5000);
  if (!imgOk || imgOk.naturalWidth === 0) failures.push(`${id}: thumbnail did not load`);
  return { id, clickMs: Math.round(clickMs), readyMs, vertices: snap.vertices };
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  return { n: sorted.length, median: pick(0.5), p90: pick(0.9), max: sorted[sorted.length - 1] ?? 0 };
}

/** Load a spread of stamps (first, last, and evenly spaced) from each of these tags. */
async function walk({ perTag = 6, tags = TAGS }: { perTag?: number; tags?: string[] } = {}) {
  const failures: string[] = [];
  const results: { tag: string; openMs: number; picks: Awaited<ReturnType<typeof pickAndVerify>>[] }[] = [];
  const before = debug().snapshot();
  for (const tag of tags) {
    const openMs = await openTag(tag);
    const all = hud().visibleIds();
    if (!all.length) {
      failures.push(`${tag}: empty grid`);
      continue;
    }
    const picks: Awaited<ReturnType<typeof pickAndVerify>>[] = [];
    const indices = new Set<number>([0, all.length - 1]);
    for (let i = 1; indices.size < Math.min(perTag, all.length); i++) {
      indices.add(Math.floor((i * all.length) / perTag) % all.length);
    }
    for (const index of indices) picks.push(await pickAndVerify(all[index], failures));
    const domTiles = thumbs().length;
    if (domTiles > 400) failures.push(`${tag}: ${domTiles} tiles in the DOM (virtualisation off?)`);
    results.push({ tag, openMs, picks });
  }
  const after = debug().snapshot();
  return {
    failures,
    load: stats(results.flatMap((r) => r.picks.map((p) => p.readyMs))),
    click: stats(results.flatMap((r) => r.picks.map((p) => p.clickMs))),
    tags: results.map((r) => ({
      tag: r.tag,
      openMs: r.openMs,
      loads: r.picks.map((p) => p.readyMs),
      maxVertices: Math.max(...r.picks.map((p) => p.vertices)),
    })),
    memory: { before: before.gpu, after: after.gpu, heapMB: [before.heapMB, after.heapMB] },
  };
}

/** Click stamps faster than they can load; the last click must win and nothing may leak. */
async function rapid({ clicks = 15, gapMs = 40, tag }: { clicks?: number; gapMs?: number; tag?: string } = {}) {
  const failures: string[] = [];
  if (tag) await openTag(tag);
  const all = hud().visibleIds();
  const before = debug().snapshot();
  const started = performance.now();
  let lastId = "";
  for (let i = 0; i < clicks; i++) {
    lastId = all[(i * 97) % all.length];
    hud().pick(lastId);
    await sleep(gapMs);
  }
  const clickPhaseMs = Math.round(performance.now() - started);
  const settled = await waitFor(() => {
    const s = debug().snapshot();
    return s.viewingId === lastId && !s.status ? s : null;
  }, 20000);
  const settleMs = Math.round(performance.now() - started);
  if (!settled) failures.push(`last click ${lastId} never shown (showing ${debug().snapshot().viewingId})`);
  await sleep(300);
  const after = debug().snapshot();
  if (after.viewingId !== lastId) failures.push(`view drifted to ${after.viewingId} after settling`);
  // One schematic on screen: geometry count should not grow with each abandoned load.
  if (after.gpu.geometries > before.gpu.geometries + 3) {
    failures.push(`GPU geometries grew ${before.gpu.geometries} -> ${after.gpu.geometries}`);
  }
  return { failures, clicks, clickPhaseMs, settleMs, gpu: [before.gpu, after.gpu], heapMB: [before.heapMB, after.heapMB] };
}

async function waitRebuild(prev: number): Promise<Snapshot | null> {
  return waitFor(() => {
    const s = debug().snapshot();
    return s.sliceRebuilds > prev ? s : null;
  }, 5000);
}

function sliceButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("#hud-slice-list .hud-slice")];
}

function sliceButton(index: number): HTMLButtonElement | undefined {
  return sliceButtons().find((b) => Number(b.dataset.index) === index);
}

async function toggle(index: number): Promise<{ snap: Snapshot | null; ms: number }> {
  const prev = debug().snapshot().sliceRebuilds;
  const started = performance.now();
  sliceButton(index)?.click();
  const snap = await waitRebuild(prev);
  return { snap, ms: Math.round(performance.now() - started) };
}

async function axis(name: "y" | "x" | "z"): Promise<Snapshot | null> {
  const btn = document.querySelector<HTMLButtonElement>(`.hud-slice-axis-btn[data-axis="${name}"]`);
  if (!btn || btn.classList.contains("active")) return debug().snapshot();
  const prev = debug().snapshot().sliceRebuilds;
  btn.click();
  return waitRebuild(prev);
}

/** Toggle slice layers on the current stamp and check the mesh responds correctly. */
async function layers() {
  const failures: string[] = [];
  const timings: number[] = [];
  const start = debug().snapshot();
  if (!start.slices || !start.volume) return { failures: ["no stamp loaded"], timings: [] };
  await axis("y");
  const full = debug().snapshot();
  const height = full.slices!.count;

  // 1. Hide layers from the top down: the mesh must get shorter and smaller each step.
  let prev = full;
  const topDown: { layer: number; vertices: number; maxY: number | null }[] = [];
  for (let y = height - 1; y >= Math.floor(height / 2); y--) {
    const { snap, ms } = await toggle(y);
    timings.push(ms);
    if (!snap) {
      failures.push(`vertical: hiding Y${y} did not rebuild`);
      break;
    }
    if (!snap.slices!.hidden.includes(y)) failures.push(`vertical: Y${y} not marked hidden`);
    if (sliceButton(y)?.getAttribute("aria-pressed") !== "false") failures.push(`vertical: Y${y} button still pressed`);
    if (snap.vertices > prev.vertices) failures.push(`vertical: hiding Y${y} added vertices`);
    if (snap.maxY !== null && prev.maxY !== null && snap.maxY > prev.maxY + 1e-6) {
      failures.push(`vertical: hiding Y${y} raised the top (${prev.maxY} -> ${snap.maxY})`);
    }
    topDown.push({ layer: y, vertices: snap.vertices, maxY: snap.maxY });
    prev = snap;
  }
  const visibleAbove = prev.maxY !== null && prev.maxY > Math.floor(height / 2) + 1e-6;
  if (visibleAbove) failures.push(`vertical: geometry still above Y${Math.floor(height / 2)} (maxY ${prev.maxY})`);

  // 2. Show them again: the mesh must return to exactly the starting vertex count.
  for (let y = Math.floor(height / 2); y < height; y++) {
    const { snap, ms } = await toggle(y);
    timings.push(ms);
    prev = snap ?? prev;
  }
  if (prev.vertices !== full.vertices) failures.push(`vertical: restore gave ${prev.vertices} vertices, expected ${full.vertices}`);
  if (prev.slices!.hidden.length) failures.push(`vertical: layers still hidden after restore: ${prev.slices!.hidden}`);

  // 3. Hide one middle layer only: fewer vertices (if that layer has any blocks).
  //    Mesh Y is relative to the lowest block, so compare against the drawn top.
  const mid = Math.floor(height / 2);
  const midHidden = (await toggle(mid)).snap;
  const midHasBlocks = full.maxY !== null && full.minY !== null && full.maxY - full.minY > mid;
  if (midHasBlocks && midHidden && midHidden.vertices >= full.vertices) {
    failures.push(`vertical: hiding middle Y${mid} did not remove anything`);
  }
  await toggle(mid);

  // 4. Horizontal axis: hide every layer -> nothing drawn; show all -> back to full.
  const horiz = await axis("z");
  if (!horiz || horiz.slices?.axis !== "z") failures.push("horizontal: axis switch did not apply");
  const length = debug().snapshot().slices!.count;
  if (sliceButtons().length !== length) failures.push(`horizontal: ${sliceButtons().length} buttons for ${length} layers`);
  for (let z = 0; z < length; z++) timings.push((await toggle(z)).ms);
  const empty = debug().snapshot();
  if (empty.vertices !== 0) failures.push(`horizontal: all layers hidden but ${empty.vertices} vertices drawn`);
  for (let z = 0; z < length; z++) timings.push((await toggle(z)).ms);
  const back = debug().snapshot();
  if (back.vertices !== full.vertices) failures.push(`horizontal: restore gave ${back.vertices}, expected ${full.vertices}`);

  // 5. Axis switch back keeps vertical layers all visible.
  const vert = await axis("y");
  if (vert && vert.vertices !== full.vertices) failures.push(`axis switch back changed vertices ${vert.vertices}`);

  return {
    failures,
    stamp: full.viewingId,
    volume: full.volume,
    fullVertices: full.vertices,
    toggles: stats(timings),
    topDown: topDown.slice(0, 5),
  };
}

/** Fling the library grid top-to-bottom for each of these tags; frames must keep coming. */
async function scroll({ steps = 30, tags = TAGS }: { steps?: number; tags?: string[] } = {}) {
  const failures: string[] = [];
  const scroller = document.querySelector<HTMLElement>(".hud-library-scroll")!;
  const out: { tag: string; worstFrameMs: number; maxTiles: number }[] = [];
  for (const tag of tags) {
    await openTag(tag);
    let worst = 0;
    let maxTiles = 0;
    for (let i = 0; i <= steps; i++) {
      const t = performance.now();
      scroller.scrollTop = ((scroller.scrollHeight - scroller.clientHeight) * i) / steps;
      await frame();
      await frame();
      worst = Math.max(worst, performance.now() - t);
      const tiles = thumbs();
      maxTiles = Math.max(maxTiles, tiles.length);
      if (!tiles.length && hud().visibleIds().length) failures.push(`${tag}: empty window at step ${i}`);
    }
    // The last stamp must be reachable at the very bottom.
    const ids = hud().visibleIds();
    if (ids.length && !tile(ids[ids.length - 1])) failures.push(`${tag}: last stamp not rendered at bottom`);
    out.push({ tag, worstFrameMs: Math.round(worst), maxTiles });
  }
  return { failures, tags: out };
}

export function installStress(): void {
  (window as unknown as { __stampStress: unknown }).__stampStress = { walk, rapid, layers, scroll };
}
