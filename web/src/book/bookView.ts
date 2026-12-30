/**
 * The Book: the stamps shown full screen in one long scroll, with the stamp you are on open large beside
 * them. A slider sizes the stamps and the divider sizes the two sides; both are remembered. It browses whatever the stamps panel shows (a category, Favorites, a collection, a search
 * or block filter), so it is a bigger way to look, not a second place to keep in step.
 *
 * Arrows move, Page Up / Page Down go a screen at a time, Enter opens the stamp in 3D, Esc goes back.
 */
import { icon } from "../icons/icons";
import { mountPhotoButton, type PhotoButton } from "./photos";
import { cardTile } from "./shapes";
import type { Stamp } from "./stampBook";
import { createVirtualGrid, type VirtualGrid } from "./virtualGrid";

export type BookLayout = "pictures" | "list";

export type BookPlace = { tab: string; label: string; count: number };

/** What the book reads from, and asks of, the stamp book. */
export type BookSource = {
  /** The stamps to show, in the panel's order. */
  stamps: () => Stamp[];
  /** Where the panel is ("Redstone", "Castle build", "All stamps"), for the head. */
  place: () => string;
  /** Places to jump to: everything, Favorites, each collection, each category. */
  places: () => BookPlace[];
  tab: () => string;
  goTo: (tab: string) => void;
  search: () => string;
  setSearch: (text: string) => void;
  /** Block filter chips, as HTML (the panel draws them the same way). */
  filtersHtml: () => string;
  /** A click inside the filter chips (add or remove a block). */
  onFilterClick: (target: HTMLElement) => boolean;
  selectedId: () => string;
  /** How many palettes the stamp stands for here (1 when each is shown on its own). */
  palettes: (stamp: Stamp) => number;
  open: (stamp: Stamp) => void;
  isStarred: (id: string) => boolean;
  toggleStar: (id: string) => void;
  /** Names of the collections the stamp is in. */
  collectionsOf: (id: string) => string[];
  openCollections: (anchor: HTMLElement, id: string) => void;
  /** One line under the name in the list layout. */
  describe: (stamp: Stamp) => string;
  /** The stamp's facts table rows (dt/dd HTML), "" when it has none. */
  facts: (stamp: Stamp) => string;
  licence: (stamp: Stamp) => { short: string; title: string; kind: string };
  /** Fetch the stamp's materials (fills stamp.materials, author, source). */
  details: (stamp: Stamp) => Promise<void>;
  /** Paint item icon canvases inside an element. */
  paintIcons: (el: HTMLElement) => void;
  iconHtml: (itemId: string) => string;
  label: (category: string) => string;
};

export type BookView = {
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  /** The panel's stamps or filters changed: redraw if open. */
  refresh: () => void;
};

const LAYOUT_KEY = "stamp-book:book-layout";
const SIZE_KEY = "stamp-book:book-size";
const FACING_KEY = "stamp-book:book-facing";
/** The slider's sizes, smallest first: a picture tile's least width, or a list row's height. */
export const BOOK_SIZES: Record<BookLayout, number[]> = {
  pictures: [100, 130, 168, 230, 320],
  list: [56, 72, 92, 128, 176],
};
const DEFAULT_SIZE = 2;
const TILE_LABEL = 44;
const GAP = 12;
/** Neither side of the divider gets narrower than this. */
const FACING_MIN = 240;
const GALLERY_MIN = 260;
const FACING_STEP = 24;

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* this visit only */
  }
}

function esc(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

/** Columns across the gallery, the height of a row, and how many whole rows show at once. */
export function bookShape(layout: BookLayout, size: number, width: number, height: number): { columns: number; rowHeight: number; rows: number } {
  const least = BOOK_SIZES[layout][size];
  let columns: number;
  let rowHeight: number;
  if (layout === "list") {
    columns = width >= Math.max(500, least * 6.9) ? 2 : 1;
    rowHeight = least;
  } else {
    columns = Math.max(size > DEFAULT_SIZE ? 1 : 2, Math.floor((width + GAP) / (least + GAP)));
    rowHeight = Math.max(1, (width - GAP * (columns - 1)) / columns + TILE_LABEL);
  }
  return { columns, rowHeight, rows: Math.max(1, Math.floor((height + GAP) / (rowHeight + GAP))) };
}

/** The details' width once dragged to `wanted`, leaving both sides usable. */
export function facingWidth(wanted: number, body: number): number {
  return Math.round(Math.max(FACING_MIN, Math.min(wanted, body - GALLERY_MIN)));
}

/** Where a key moves the focus in the gallery, or null if it does not move. `perPage` is how many stamps show at once. */
export function bookStep(index: number, count: number, key: string, columns: number, perPage: number): number | null {
  if (count <= 0) return null;
  if (index < 0) return 0;
  let next: number;
  switch (key) {
    case "ArrowLeft": next = index - 1; break;
    case "ArrowRight": next = index + 1; break;
    case "ArrowUp": next = index - columns; break;
    case "ArrowDown": next = index + columns; break;
    case "PageDown": next = Math.min(count - 1, index + perPage); break;
    case "PageUp": next = Math.max(0, index - perPage); break;
    case "Home": next = 0; break;
    case "End": next = count - 1; break;
    default: return null;
  }
  if (next < 0 || next >= count || next === index) return null;
  return next;
}

export function mountBookView(source: BookSource): BookView {
  let layout: BookLayout = stored(LAYOUT_KEY) === "list" ? "list" : "pictures";
  const sizes: Record<BookLayout, number> = { pictures: DEFAULT_SIZE, list: DEFAULT_SIZE };
  for (const key of ["pictures", "list"] as const) {
    const value = stored(`${SIZE_KEY}:${key}`);
    if (value !== null && BOOK_SIZES[key][Number(value)]) sizes[key] = Number(value);
  }
  /** The details' width in pixels, or null for the usual share of the screen. */
  let facing: number | null = Number(stored(FACING_KEY)) || null;
  let el: HTMLElement | null = null;
  let stamps: Stamp[] = [];
  let focus = 0;
  let preview = 0;
  let gallery: VirtualGrid | null = null;
  let photos: PhotoButton | null = null;

  function build(): HTMLElement {
    const node = document.createElement("section");
    node.className = "book-view";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    node.setAttribute("aria-label", "Stamp book, full screen");
    node.innerHTML = `
      <header class="book-head">
        <button type="button" class="book-close" data-close title="Back to the 3D view (Esc)" aria-label="Back to the 3D view">${icon("bookOpen", 18)}<span>3D view</span></button>
        <select class="book-place" aria-label="Browse"></select>
        <input class="book-search" type="search" placeholder="Search names or blocks" autocomplete="off" aria-label="Search">
        <span class="book-layout" role="group" aria-label="Show as">
          <button type="button" data-book-layout="pictures" title="Big pictures (B switches)">▦ Pictures</button>
          <button type="button" data-book-layout="list" title="Two columns with descriptions (B switches)">☰ List</button>
        </span>
        <span class="book-count" aria-live="polite"></span>
        <button type="button" class="book-photos" hidden></button>
        <span class="hud-size book-size" role="group" aria-label="Size of the stamps">
          <button type="button" data-book-size="-1" title="Smaller" aria-label="Smaller">${icon("grid", 12)}</button>
          <input type="range" min="0" max="${BOOK_SIZES.pictures.length - 1}" step="1" title="Size of the stamps" aria-label="Size">
          <button type="button" data-book-size="1" title="Larger" aria-label="Larger">${icon("grid", 19)}</button>
        </span>
      </header>
      <div class="book-filters"></div>
      <div class="book-body">
        <div class="book-pages"><div class="book-grid"></div></div>
        <div class="book-divider" role="separator" aria-orientation="vertical" aria-label="Width of the details" tabindex="0" title="Drag to resize; double-click for the usual size"></div>
        <article class="book-facing" aria-live="polite"></article>
      </div>`;
    node.addEventListener("click", onClick);
    node.addEventListener("dblclick", (event) => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
      if (tile) openStamp(Number(tile.dataset.index));
    });
    node.querySelector(".book-place")!.addEventListener("change", (event) => {
      source.goTo((event.target as HTMLSelectElement).value);
      focus = 0;
      refresh();
    });
    const search = node.querySelector<HTMLInputElement>(".book-search")!;
    search.addEventListener("input", () => {
      source.setSearch(search.value);
      focus = 0;
      refresh();
    });
    const slider = node.querySelector<HTMLInputElement>(".book-size input")!;
    slider.addEventListener("input", () => setSize(Number(slider.value)));
    // After dragging, the arrow keys go back to browsing the stamps.
    slider.addEventListener("pointerup", () => slider.blur());
    bindDivider(node.querySelector<HTMLElement>(".book-divider")!);
    // Pictures fade in as they arrive; the small thumbnail behind shows meanwhile.
    node.addEventListener("load", (event) => (event.target as HTMLElement).classList?.add("loaded"), true);
    return node;
  }

  function onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (target.closest("[data-close]")) return close();
    const layoutBtn = target.closest<HTMLElement>("[data-book-layout]");
    if (layoutBtn) return setLayout(layoutBtn.dataset.bookLayout as BookLayout);
    const step = target.closest<HTMLElement>("[data-book-size]");
    if (step) return setSize(sizes[layout] + Number(step.dataset.bookSize));
    if (target.closest("[data-photo]") && stamps[focus]) return photos?.take([stamps[focus]]);
    if (target.closest(".book-filters") && source.onFilterClick(target)) {
      focus = 0;
      return refresh();
    }
    const tile = target.closest<HTMLElement>("[data-index]");
    if (tile) return setFocus(Number(tile.dataset.index));
    const pic = target.closest<HTMLElement>("[data-preview]");
    if (pic) {
      preview = Number(pic.dataset.preview);
      return renderFacing();
    }
    if (target.closest("[data-open]")) return openStamp(focus);
    if (target.closest("[data-star]")) {
      const stamp = stamps[focus];
      if (stamp) source.toggleStar(stamp.id);
      return renderAll();
    }
    const collect = target.closest<HTMLElement>("[data-collect]");
    if (collect && stamps[focus]) return source.openCollections(collect, stamps[focus].id);
  }

  function setLayout(next: BookLayout): void {
    store(LAYOUT_KEY, next);
    gallery!.rescale(() => {
      layout = next;
    }, focus);
    renderHead();
  }

  function setSize(value: number): void {
    const next = Math.max(0, Math.min(BOOK_SIZES[layout].length - 1, value));
    if (next === sizes[layout]) return;
    store(`${SIZE_KEY}:${layout}`, String(next));
    gallery!.rescale(() => {
      sizes[layout] = next;
    }, focus);
    renderHead();
  }

  /** Set the details' width (null: the usual share of the screen), keeping the gallery's place. */
  function setFacing(wanted: number | null): void {
    const body = el!.querySelector<HTMLElement>(".book-body")!;
    gallery!.rescale(() => {
      facing = wanted === null ? null : facingWidth(wanted, body.clientWidth);
      applyFacing(body);
    }, focus);
  }

  function applyFacing(body: HTMLElement): void {
    body.classList.toggle("sized", facing !== null);
    if (facing === null) body.style.removeProperty("--facing");
    else body.style.setProperty("--facing", `${facing}px`);
  }

  function bindDivider(divider: HTMLElement): void {
    const details = () => el!.querySelector<HTMLElement>(".book-facing")!.getBoundingClientRect();
    let grip: number | null = null;
    divider.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      divider.setPointerCapture(event.pointerId);
      grip = details().left - event.clientX;
      divider.classList.add("dragging");
    });
    divider.addEventListener("pointermove", (event) => {
      if (grip !== null && el) setFacing(details().right - event.clientX - grip);
    });
    const end = () => {
      if (grip === null) return;
      grip = null;
      divider.classList.remove("dragging");
      store(FACING_KEY, facing === null ? null : String(facing));
    };
    divider.addEventListener("pointerup", end);
    divider.addEventListener("pointercancel", end);
    divider.addEventListener("dblclick", () => {
      setFacing(null);
      store(FACING_KEY, null);
    });
    divider.addEventListener("keydown", (event) => {
      const by = { ArrowLeft: FACING_STEP, ArrowRight: -FACING_STEP }[event.key];
      if (!by) return;
      event.preventDefault();
      setFacing(details().width + by);
      store(FACING_KEY, String(facing));
    });
  }

  function mountGallery(node: HTMLElement): VirtualGrid {
    const scroller = node.querySelector<HTMLElement>(".book-pages")!;
    const grid = node.querySelector<HTMLElement>(".book-grid")!;
    const shape = () => bookShape(layout, sizes[layout], grid.clientWidth, scroller.clientHeight);
    return createVirtualGrid(
      scroller,
      grid,
      () => shape().columns,
      (start, end) =>
        stamps.length
          ? stamps.slice(start, end).map((stamp, i) => tileHtml(stamp, start + i)).join("")
          : `<p class="book-empty">No stamps here. Try another place or clear the search.</p>`,
      () => {
        const { columns, rowHeight } = shape();
        grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
        grid.style.gridAutoRows = `${rowHeight}px`;
        grid.style.setProperty("--row", `${rowHeight}px`);
        grid.classList.toggle("as-list", layout === "list");
        for (const img of grid.querySelectorAll("img")) if (img.complete && img.naturalWidth) img.classList.add("loaded");
        markFocus();
      },
      2,
      () => shape().rowHeight,
    );
  }

  function tileHtml(stamp: Stamp, index: number): string {
    // The smallest pictures are no bigger than the thumbnail, so it does for them.
    const small = BOOK_SIZES[layout][sizes[layout]] <= 100;
    const big = (small ? stamp.thumb : undefined) ?? stamp.previews[0] ?? stamp.thumb ?? "";
    const back = stamp.thumb ? ` style="background-image:url('${esc(stamp.thumb)}')"` : "";
    const palettes = source.palettes(stamp);
    const card = cardTile(stamp, palettes);
    const title = esc(stamp.name + (palettes > 1 ? `, ${palettes} palettes` : ""));
    const pic = `<span class="book-pic ${card.cls}" style="${card.style}"><span class="card"${back}><img src="${esc(big)}" alt="" decoding="async" draggable="false"></span></span>`;
    const star = source.isStarred(stamp.id) ? `<span class="book-star" title="In Favorites">★</span>` : "";
    const facts = [stamp.fit ? stamp.fit.join("×") : stamp.size, stamp.blocks ? `${stamp.blocks} blocks` : ""].filter(Boolean).join(" · ");
    const on = index === focus ? " focus" : "";
    if (layout === "list") {
      return `<button type="button" class="book-row${on}" data-index="${index}" title="${title}">${pic}<span class="book-row-text"><b>${esc(stamp.name)}</b><span class="book-row-line">${esc(source.describe(stamp))}</span><small>${esc(source.label(stamp.category))}${facts ? ` · ${esc(facts)}` : ""}</small></span>${star}</button>`;
    }
    return `<button type="button" class="book-tile${on}" data-index="${index}" title="${title}">${pic}<span class="book-name">${esc(stamp.name)}</span><small class="book-facts">${esc(facts)}</small>${star}</button>`;
  }

  /** Mark the stamp in focus among the tiles on screen. */
  function markFocus(): void {
    const grid = el?.querySelector<HTMLElement>(".book-grid");
    grid?.querySelector(".focus")?.classList.remove("focus");
    grid?.querySelector(`[data-index="${focus}"]`)?.classList.add("focus");
  }

  /** Scroll the stamp in focus into view, keeping the tiles that are already drawn. */
  function showFocus(): void {
    const tile = () => el!.querySelector<HTMLElement>(`.book-grid [data-index="${focus}"]`);
    if (!tile()) gallery!.reveal(focus);
    tile()?.scrollIntoView({ block: "nearest" });
    markFocus();
  }

  function renderFacing(): void {
    const details = el!.querySelector<HTMLElement>(".book-facing")!;
    const stamp = stamps[focus];
    if (!stamp) {
      details.innerHTML = "";
      return;
    }
    const shots = stamp.previews.slice(0, 4);
    const big = shots[Math.min(preview, shots.length - 1)] ?? stamp.thumb ?? "";
    const starred = source.isStarred(stamp.id);
    const lic = source.licence(stamp);
    const facts = [
      source.label(stamp.category),
      stamp.fit ? `${stamp.fit.join(" × ")} blocks across` : stamp.size,
      stamp.blocks ? `${stamp.blocks} blocks` : "",
      stamp.kinds ? `${stamp.kinds} kinds` : "",
    ].filter(Boolean);
    const inCols = source.collectionsOf(stamp.id);
    const materials = (stamp.materials ?? []).slice().sort((a, b) => b.count - a.count).slice(0, 8);
    const by = [stamp.author ? `By ${esc(stamp.author)}` : "", `<span class="lic lic-${esc(lic.kind)}" title="${esc(lic.title)}">${esc(lic.short)}</span>`]
      .filter(Boolean)
      .join(" · ");
    details.innerHTML = `
      <div class="book-shot" style="background-image:url('${esc(stamp.thumb ?? "")}')"><img src="${esc(big)}" alt="${esc(stamp.name)}" decoding="async"></div>
      <div class="book-shots">${shots.map((src, i) => `<button type="button" data-preview="${i}" class="${i === preview ? "on" : ""}" aria-label="Picture ${i + 1}"><img src="${esc(src)}" alt="" loading="lazy"></button>`).join("")}</div>
      <h2>${esc(stamp.name)}</h2>
      <p class="book-meta">${facts.map((fact) => esc(fact ?? "")).join(" · ")}</p>
      ${stamp.summary ? `<p class="book-summary">${esc(stamp.summary)}</p>` : ""}
      ${stamp.facts?.length ? `<dl class="stamp-facts">${source.facts(stamp)}</dl>` : ""}
      <p class="book-meta">${by}</p>
      ${inCols.length ? `<p class="book-in">In ${inCols.map((name) => `<span>${esc(name)}</span>`).join("")}</p>` : ""}
      <div class="book-actions">
        <button type="button" class="primary" data-open title="Open it in the 3D view (Enter)">Open in 3D</button>
        <button type="button" data-star class="${starred ? "on" : ""}" aria-pressed="${starred}" title="${starred ? "Remove from" : "Add to"} Favorites (F)">${icon("star", 16)}</button>
        <button type="button" data-collect title="Add to a collection (C)">${icon("folderPlus", 16)}<span>Collect</span></button>
        ${photos?.free() ? `<button type="button" data-photo title="${stamp.photos ? "Take its photos again" : "Take photos of it"} in the real game, with your shaders">${icon("camera", 16)}</button>` : ""}
      </div>
      ${materials.length ? `<ol class="book-materials">${materials.map((row) => `<li>${source.iconHtml(row.id)}<span class="count">${row.count}</span><span>${esc(row.name)}</span></li>`).join("")}</ol>` : `<p class="book-meta book-loading">Loading the shopping list…</p>`}`;
    for (const img of details.querySelectorAll("img")) if (img.complete && img.naturalWidth) img.classList.add("loaded");
    source.paintIcons(details);
    if (!stamp.materials?.length) {
      const id = stamp.id;
      void source.details(stamp).then(() => {
        if (el && stamps[focus]?.id === id) {
          if (stamp.materials?.length) renderFacing();
          else details.querySelector(".book-loading")?.remove();
        }
      });
    }
  }

  function renderHead(): void {
    const select = el!.querySelector<HTMLSelectElement>(".book-place")!;
    const tab = source.tab();
    select.innerHTML = source
      .places()
      .map((place) => `<option value="${esc(place.tab)}"${place.tab === tab ? " selected" : ""}>${esc(place.label)} (${place.count})</option>`)
      .join("");
    const search = el!.querySelector<HTMLInputElement>(".book-search")!;
    if (document.activeElement !== search) search.value = source.search();
    for (const btn of el!.querySelectorAll<HTMLElement>("[data-book-layout]")) btn.setAttribute("aria-pressed", String(btn.dataset.bookLayout === layout));
    el!.querySelector(".book-count")!.textContent = stamps.length
      ? `${stamps.length.toLocaleString("en-US")} ${stamps.length === 1 ? "stamp" : "stamps"}`
      : "No stamps";
    photos?.update(stamps);
    const size = sizes[layout];
    el!.querySelector<HTMLInputElement>(".book-size input")!.value = String(size);
    for (const btn of el!.querySelectorAll<HTMLButtonElement>("[data-book-size]")) {
      btn.disabled = !BOOK_SIZES[layout][size + Number(btn.dataset.bookSize)];
    }
    const filters = el!.querySelector<HTMLElement>(".book-filters")!;
    filters.innerHTML = source.filtersHtml();
    filters.hidden = !filters.innerHTML.trim();
    source.paintIcons(filters);
  }

  function renderAll(): void {
    if (!el) return;
    renderHead();
    gallery!.refresh();
    renderFacing();
  }

  function setFocus(index: number): void {
    if (index === focus) return;
    focus = index;
    preview = 0;
    showFocus();
    renderFacing();
    el!.querySelector<HTMLElement>(`[data-index="${focus}"]`)?.focus({ preventScroll: true });
  }

  function move(key: string): void {
    const area = el!.querySelector<HTMLElement>(".book-pages")!;
    const width = area.querySelector<HTMLElement>(".book-grid")!.clientWidth;
    const { columns, rows } = bookShape(layout, sizes[layout], width, area.clientHeight);
    const next = bookStep(focus, stamps.length, key, columns, columns * rows);
    if (next !== null) setFocus(next);
  }

  function openStamp(index: number): void {
    const stamp = stamps[index];
    if (!stamp) return;
    close();
    source.open(stamp);
  }

  function onKey(event: KeyboardEvent): void {
    if (!el || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector(".collect-menu")) return;
    const target = event.target as HTMLElement;
    // The slider and the divider take the arrow keys while they have the keyboard.
    if (/^(Arrow|Page|Home|End)/.test(event.key) && target?.closest?.(".book-size, .book-divider")) return;
    const typing = (event.target as HTMLElement)?.tagName === "INPUT" || (event.target as HTMLElement)?.tagName === "SELECT";
    // The 3D view's own shortcuts wait while the book is open.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (typing) (event.target as HTMLElement).blur();
      else close();
      return;
    }
    if (typing) {
      if (event.key === "Enter" || event.key === "ArrowDown") {
        event.preventDefault();
        (event.target as HTMLElement).blur();
      }
      return;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === "Enter") {
      event.preventDefault();
      return openStamp(focus);
    }
    if (key === "f" && stamps[focus]) {
      source.toggleStar(stamps[focus].id);
      return renderAll();
    }
    if (key === "c" && stamps[focus]) {
      event.preventDefault();
      return source.openCollections(el.querySelector<HTMLElement>("[data-collect]") ?? el, stamps[focus].id);
    }
    if (key === "b") return setLayout(layout === "list" ? "pictures" : "list");
    if (key === "/") {
      event.preventDefault();
      el.querySelector<HTMLInputElement>(".book-search")!.focus();
      return;
    }
    if (/^(Arrow|Page|Home|End)/.test(event.key)) {
      event.preventDefault();
      move(event.key);
    }
  }

  /** A smaller window must not leave the gallery squeezed out by the details. */
  const onResize = () => {
    if (el && facing !== null) setFacing(facing);
  };

  function refresh(): void {
    if (!el) return;
    const current = stamps[focus]?.id;
    const before = stamps;
    stamps = source.stamps();
    const kept = current ? stamps.findIndex((stamp) => stamp.id === current) : -1;
    focus = kept >= 0 ? kept : Math.min(focus, Math.max(0, stamps.length - 1));
    const same = before.length === stamps.length && before.every((stamp, i) => stamp.id === stamps[i].id);
    if (!same) gallery!.setItems(stamps.length);
    renderAll();
    if (!same) showFocus();
  }

  function open(): void {
    if (el) return;
    el = build();
    document.body.append(el);
    stamps = source.stamps();
    const at = stamps.findIndex((stamp) => stamp.id === source.selectedId());
    focus = Math.max(0, at);
    preview = 0;
    const body = el.querySelector<HTMLElement>(".book-body")!;
    if (facing !== null) facing = facingWidth(facing, body.clientWidth);
    applyFacing(body);
    gallery = mountGallery(el);
    photos = mountPhotoButton(el.querySelector<HTMLButtonElement>(".book-photos")!, () => {
      if (el) renderFacing();
    });
    gallery.setItems(stamps.length);
    renderHead();
    renderFacing();
    if (stamps.length) showFocus();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ opacity: 0, transform: "scale(0.985)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    }
    el.querySelector<HTMLElement>(`[data-index="${focus}"]`)?.focus({ preventScroll: true });
  }

  function close(): void {
    if (!el) return;
    const node = el;
    el = null;
    gallery = null;
    photos?.close();
    photos = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    document.querySelector(".collect-menu")?.remove();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return node.remove();
    node.style.pointerEvents = "none";
    node.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(0.985)" }], { duration: 160, easing: "ease-in" }).finished.then(
      () => node.remove(),
      () => node.remove(),
    );
  }

  return { open, close, isOpen: () => !!el, refresh };
}
