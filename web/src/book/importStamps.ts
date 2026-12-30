import { zipSync } from "fflate";
import type { CatalogEntry } from "./stampBook";


export type ImportOptions = {
  /** The search box; the Import button goes beside it. */
  search: HTMLInputElement;
  /** localStorage key of the stamp book's state, used to open a stamp or category after reloading. */
  store: string;
  /** Stamp ids already in the loaded catalog. */
  known: Set<string>;
  categories: string[];
  label: (category: string) => string;
  /** The category being browsed, or "" on the category list and Favorites. */
  currentCategory: () => string;
  /** The catalog as it is now, each time it changes. */
  onCatalog: (entries: CatalogEntry[]) => void;
};

const MAX_FILES = 100;
const MAX_BYTES = 128 * 1024 ** 2;
const FORMATS = [
  [".litematic", "Litematica"],
  [".schem", "Sponge v2 (WorldEdit)"],
  [".zip", "A ZIP of either"],
];

const ICONS = {
  folder: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.75 2.5h4l1.5 1.5h7a.75.75 0 0 1 .75.75v8.5a.75.75 0 0 1-.75.75H1.75a.75.75 0 0 1-.75-.75v-10a.75.75 0 0 1 .75-.75Z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
  copy: `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v6.5A1.5 1.5 0 0 0 3 11h.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
  check: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`,
  upload: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 11V2.5M4.5 6 8 2.5 11.5 6M2 10.5v2.25c0 .4.34.75.75.75h10.5c.41 0 .75-.35.75-.75V10.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

function esc(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Calls back when the server says the catalog changed: Vite's socket in dev, /events from tools/open_viewer.py. */
function onCatalogChange(callback: () => void): void {
  if (import.meta.hot) {
    import.meta.hot.on("stamp:catalog", callback);
    return;
  }
  const events = new EventSource("/events");
  events.addEventListener("catalog", callback);
  // A plain static host has no /events: stop retrying.
  events.onerror = () => {
    if (events.readyState === EventSource.CONNECTING) events.close();
  };
}

/** Reload the book open on a category, or on one stamp in it. */
export function reopenAt(store: string, category: string, id = ""): void {
  const state = JSON.parse(localStorage.getItem(store) || "{}");
  localStorage.setItem(store, JSON.stringify({ ...state, search: "", tab: category, selectedId: id || state.selectedId }));
  history.replaceState(null, "", id ? "#/" + category + "/" + id : location.pathname);
  location.reload();
}

async function post(route: string, body: BodyInit, json = false): Promise<Record<string, unknown>> {
  const response = await fetch(route, {
    method: "POST",
    headers: { "X-Stamp-Import": "1", ...(json ? { "Content-Type": "application/json" } : {}) },
    body,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.error) {
    throw new Error((result?.error as string) ?? "Importing needs the dev viewer or tools/open_viewer.py.");
  }
  return result;
}

/** Make an empty category from a title; returns its folder name. */
export async function createCategory(title: string): Promise<string> {
  const result = await post("/import/category", JSON.stringify({ title }), true);
  return String(result.category);
}

/** The layers to keep along one axis, numbered as in the stamp they come from. */
export type KeptLayers = { axis: "x" | "y" | "z"; shown: number[] };

/** Save a stamp as a new one with the given cells changed, only the given layers, or both; returns the new stamp's id
 *  and, when it was copied to the game too, what to say there. */
export async function saveSwapped(request: {
  category: string;
  id: string;
  name: string;
  swaps: { to: string; cells: number[] }[];
  layers?: KeptLayers;
}): Promise<{ id: string; note: string }> {
  const result = await post("/import/swap", JSON.stringify(request), true);
  const note = result.say ? `Also in your game. Say “show me ${result.say}”.` : result.gameProblem ? `Saved here, but not copied to the game: ${result.gameProblem}` : "";
  return { id: String(result.id), note };
}

/** Put a library stamp in the game's schematics folders; returns what to tell. */
export async function putInGame(category: string, id: string): Promise<string> {
  const { say, added } = await post("/import/send", JSON.stringify({ category, id }), true);
  return `${added ? "Now in your game." : "Already in your game."} Say “show me ${say}”.`;
}

export function mountImport(options: ImportOptions): void {
  const { search, store, known, categories, label, currentCategory } = options;
  const row = document.createElement("div");
  row.className = "stamp-import-row";
  search.before(row);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "stamp-import-button";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  button.innerHTML = `${ICONS.upload}<span>Import</span><span class="caret" aria-hidden="true">▾</span>`;
  row.append(search, button);
  const update = document.createElement("button");
  update.type = "button";
  update.className = "stamp-update";
  update.hidden = true;
  row.after(update);

  const pop = document.createElement("div");
  pop.className = "stamp-import-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Import schematics");
  pop.hidden = true;
  pop.innerHTML = `
    <header>
      <button type="button" class="pop-title" aria-label="Close import">${ICONS.upload}<span class="word">Import</span><span class="into">into <span class="where"></span></span><span class="caret" aria-hidden="true">▴</span></button>
      <label class="pick-category" hidden>Category <select></select></label>
    </header>
    <section class="way">
      <h3>${ICONS.folder}Drop files in this folder</h3>
      <div class="path-row">
        <input class="path" type="text" readonly spellcheck="false" aria-label="Inbox folder">
        <button type="button" class="copy" title="Copy the folder path" aria-label="Copy the folder path">${ICONS.copy}</button>
      </div>
      <p class="hint">Anything you save or copy here is imported on its own, even while this is closed.</p>
    </section>
    <section class="way upload">
      <h3>${ICONS.upload}Upload from your computer</h3>
      <div class="drop">
        <button type="button" class="choose">Choose files…</button>
        <span>or drag them here</span>
        <input type="file" accept=".litematic,.schem,.zip" multiple hidden>
      </div>
    </section>
    <footer>
      <p class="types-title">Supported files</p>
      <ul class="types">${FORMATS.map(([ext, what]) => `<li><code>${ext}</code> ${esc(what)}</li>`).join("")}</ul>
      <p class="limits">Up to ${MAX_FILES} files and 128 MiB at a time. Originals stay where they are.</p>
      <p class="status" role="status"></p>
    </footer>`;
  document.body.append(pop);
  const where = pop.querySelector<HTMLElement>(".where")!;
  const title = pop.querySelector<HTMLButtonElement>(".pop-title")!;
  const pickCategory = pop.querySelector<HTMLElement>(".pick-category")!;
  const select = pop.querySelector("select")!;
  for (const name of categories) select.append(new Option(label(name), name));
  const pathBox = pop.querySelector<HTMLInputElement>(".path")!;
  const copy = pop.querySelector<HTMLButtonElement>(".copy")!;
  const hint = pop.querySelector<HTMLElement>(".hint")!;
  const drop = pop.querySelector<HTMLElement>(".drop")!;
  const choose = pop.querySelector<HTMLButtonElement>(".choose")!;
  const input = pop.querySelector<HTMLInputElement>("input[type=file]")!;
  const status = pop.querySelector<HTMLElement>(".status")!;
  let busy = false;

  const target = () => currentCategory() || select.value;

  async function showFolder(): Promise<void> {
    where.textContent = label(target());
    pathBox.value = "…";
    try {
      const response = await fetch("/import/info?category=" + encodeURIComponent(target()));
      const info = await response.json();
      pathBox.value = info.folder;
      hint.hidden = !info.watching;
    } catch {
      pathBox.value = "Run the dev viewer or tools/open_viewer.py to import";
    }
  }

  /** The panel starts exactly where the button is, so the button's "Import" becomes the panel's first word. */
  function place(): DOMRect {
    const rect = button.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 16);
    pop.style.width = width + "px";
    pop.style.top = rect.top + "px";
    pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
    title.style.minHeight = rect.height - 2 + "px";
    return rect;
  }

  /** Clip the panel to the button's box: open grows from it, close shrinks back into it. */
  function buttonClip(rect: DOMRect): string {
    const box = pop.getBoundingClientRect();
    const right = box.right - rect.right;
    const bottom = box.bottom - rect.bottom;
    return `inset(${rect.top - box.top}px ${right}px ${bottom}px ${rect.left - box.left}px round 6px)`;
  }

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let closing: ReturnType<typeof setTimeout> | undefined;

  function open(): void {
    clearTimeout(closing);
    const here = currentCategory();
    pickCategory.hidden = Boolean(here);
    if (!here && !categories.includes(select.value)) select.value = categories.includes("others") ? "others" : categories[0];
    if (!busy) status.textContent = "";
    where.textContent = label(target());
    const rect = place();
    pop.hidden = false;
    pop.classList.remove("open");
    pop.style.clipPath = buttonClip(rect);
    void pop.offsetWidth;
    pop.classList.add("open");
    pop.style.clipPath = "inset(0 round 12px)";
    button.setAttribute("aria-expanded", "true");
    button.classList.add("under-pop");
    title.focus({ preventScroll: true });
    void showFolder();
  }

  function close(): void {
    if (busy || pop.hidden) return;
    pop.classList.remove("open");
    pop.style.clipPath = buttonClip(button.getBoundingClientRect());
    button.setAttribute("aria-expanded", "false");
    closing = setTimeout(() => {
      pop.hidden = true;
      button.classList.remove("under-pop");
    }, reduceMotion.matches ? 0 : 180);
    button.focus({ preventScroll: true });
  }

  title.onclick = close;

  button.onclick = () => (pop.hidden ? open() : close());
  select.onchange = () => void showFolder();
  document.addEventListener("pointerdown", (event) => {
    if (!pop.hidden && !pop.contains(event.target as Node) && !button.contains(event.target as Node)) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !pop.hidden) close();
  });
  window.addEventListener("resize", () => !pop.hidden && place());

  copy.onclick = async () => {
    await navigator.clipboard.writeText(pathBox.value);
    copy.innerHTML = ICONS.check;
    setTimeout(() => (copy.innerHTML = ICONS.copy), 1200);
  };
  pathBox.onfocus = () => pathBox.select();

  async function upload(files: File[]): Promise<void> {
    if (busy || !files.length) return;
    const category = target();
    busy = true;
    pop.classList.add("busy");
    status.textContent = `Importing ${files.length === 1 ? files[0].name : files.length + " files"} into ${label(category)}…`;
    try {
      if (files.length > MAX_FILES || files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) {
        throw new Error("Choose up to 100 files and 128 MiB at a time.");
      }
      const batch: Record<string, Uint8Array> = {};
      for (const [i, file] of files.entries()) batch[i + "/" + file.name] = new Uint8Array(await file.arrayBuffer());
      const result = await post("/import/" + category, new Blob([zipSync(batch, { level: 0 }) as Uint8Array<ArrayBuffer>]));
      status.textContent = `Added ${result.added} · already in the library ${result.skipped}. Opening…`;
      setTimeout(() => reopenAt(store, String(result.category), String(result.id)), 850);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
      busy = false;
      pop.classList.remove("busy");
    }
  }

  choose.onclick = () => input.click();
  input.onchange = () => {
    void upload(Array.from(input.files ?? []));
    input.value = "";
  };
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("over");
    void upload(Array.from(event.dataTransfer?.files ?? []));
  });

  async function checkCatalog(): Promise<void> {
    try {
      const response = await fetch("/catalog.json", { cache: "no-store" });
      const catalog = (await response.json()) as { stamps: CatalogEntry[] };
      options.onCatalog(catalog.stamps);
      const fresh = catalog.stamps.filter((s) => !known.has(s.id));
      if (!fresh.length || busy) return;
      update.hidden = false;
      update.textContent = fresh.length === 1 ? "Open new stamp · " + fresh[0].name : "Open new stamps (" + fresh.length + ")";
      update.onclick = () => reopenAt(store, fresh[0].category, fresh[0].id);
    } catch {
      // A rebuild may be writing the catalog; the next change event tries again.
    }
  }
  onCatalogChange(checkCatalog);
}
