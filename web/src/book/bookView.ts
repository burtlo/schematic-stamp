/**
 * The Book: the stamps shown full screen in one long scroll, with the stamp you are on open large beside
 * them. A slider sizes the stamps and the divider sizes the two sides; both are remembered. It browses whatever the stamps panel shows (all of them, a tag, Favorites, a collection, a search
 * or block filter), so it is a bigger way to look, not a second place to keep in step.
 *
 * Arrows move, Page Up / Page Down go a screen at a time, Enter opens the stamp in 3D, Esc goes back.
 */
import type { BackdropPicker } from "./backdropPicker";
import { backdropAttrs } from "./backdrops";
import { pointOut, returnTo, takeOff } from "../viewer/flight";
import { shadeEdges } from "../viewer/edgeShade";
import { pullDrawer, type Sides } from "../viewer/drawerMotion";
import { mountBuildPage, type PageSource } from "./buildPage";
import { setupDragToToggle } from "../viewer/dragToToggle";
import { icon } from "../icons/icons";
import { placeNameHtml, type PlaceMenu } from "./placeMenu";
import { mountPhotoButton, type PhotoButton } from "./photos";
import { rowTagsHtml } from "./rowTags";
import { cardName, cardTile, countHtml, shapeIndex } from "./shapes";
import type { Stamp } from "./stampBook";
import { createVirtualGrid, type VirtualGrid } from "./virtualGrid";

export type BookLayout = "pictures" | "list";

/** What the book reads from, and asks of, the stamp book. */
export type BookSource = PageSource & {
  /** The stamps to show, in the panel's order. */
  stamps: () => Stamp[];
  /** Where the panel is ("Redstone", "Castle build", "All stamps"), for the head. */
  place: () => string;
  /** Tags, Favorites and collections to choose; its button here is .book-place. */
  placeMenu: PlaceMenu;
  goTo: (tab: string) => void;
  search: () => string;
  setSearch: (text: string) => void;
  /** A key pressed in the search box that it has a use for. */
  onSearchKey: (key: string) => boolean;
  /** Block filter chips, as HTML (the panel draws them the same way). */
  filtersHtml: () => string;
  /** Why the search found nothing; "" when it is not for a search. */
  whyEmpty: () => string;
  /** A click inside the filter chips (add or remove a block). */
  onFilterClick: (target: HTMLElement) => boolean;
  /** Something keeps stamps of this place out. */
  narrowed: () => boolean;
  selectedId: () => string;
  /** How many palettes the stamp stands for here (1 when each is shown on its own). */
  palettes: (stamp: Stamp) => number;
  /** `picture` shows the stamp in the book, if it is on screen. */
  open: (stamp: Stamp, picture?: HTMLImageElement | null) => void;
  isStarred: (id: string) => boolean;
  toggleStar: (id: string) => void;
  closeKeep: () => void;
  /** Save the whole library as a file, or open one. */
  libraryFile: () => void;
  /** The colour behind the pictures; its button here is .book-backdrop. */
  backdrop: BackdropPicker;
  /** On a phone, where the panel and its buttons are out of sight: Import and Share are there. */
  toPanel: () => void;
  /** Pictures or a list, as in the panel: changed in one place, changed in both. */
  layout: () => BookLayout;
  setLayout: (layout: BookLayout) => void;
  sorts: () => { value: string; label: string }[];
  sort: () => string;
  setSort: (value: string) => void;
  /** The viewer's panels this one is pulled out of, and the app's own buttons, which stay where they are. */
  sides: () => Sides;
  corner: () => HTMLElement;
  /** Picking stamps to share: one set of picks, here and in the panel. */
  share: {
    on: () => boolean;
    begin: (first: string) => void;
    cancel: () => void;
    has: (id: string) => boolean;
    set: (ids: string[], value: boolean) => void;
    /** What the bar says, whether there is something to share, and the picks by licence. */
    state: () => { text: string; ready: boolean; busy: boolean; mix: string };
    go: () => void;
  };
  /** The book is on its way out. */
  onClose: () => void;
};

export type BookView = {
  open: () => void;
  close: () => void;
  /** Close for another place than the 3D view: no picture flies there. */
  leave: () => void;
  isOpen: () => boolean;
  /** Draw the page beside the gallery again, leaving the gallery alone. */
  refreshPage: () => void;
  /** What takes photos while the book is open. */
  photos: () => PhotoButton | null;
  /** Stamps were picked to share, or picking began or ended. */
  refreshShare: () => void;
  /** The panel's stamps or filters changed: redraw if open. */
  refresh: () => void;
  /** As refresh, after going somewhere else: from its first stamp. */
  toStart: () => void;
};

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
  let layout: BookLayout = source.layout();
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
  let other: Stamp | null = null;
  let gallery: VirtualGrid | null = null;
  /**
   * The gallery that was closed last, on its way out or out of sight: it stays in the document, so that opening it
   * again has nothing to build, lay out and load a second time. Out of sight it is no `.book-view`.
   */
  let away: { node: HTMLElement; gallery: VirtualGrid; phone: boolean } | null = null;
  let photos: PhotoButton | null = null;
  /** The tiles on screen were drawn to be picked. */
  let marked = false;
  const page = mountBuildPage(source, {
    open: (stamp, pictured) => openIn3d(stamp, pictured ? page.el.querySelector<HTMLImageElement>(".page-shot img") : undefined),
    onPalette: choosePalette,
    onVisit: visit,
    onBlock: (target) => source.onFilterClick(target),
  });

  /** What each opened gallery last drew there, so that a list scrolled down stays where it is. */
  const filtersDrawn = new WeakMap<Element, string>();

  function build(): HTMLElement {
    const node = document.createElement("section");
    node.className = "book-view";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-modal", "true");
    node.setAttribute("aria-label", "Stamp book, full screen");
    node.innerHTML = `
      <div class="book-scrim"></div>
      <div class="book-body">
        <div class="book-drawer">
          <div class="book-frame"></div>
          <header class="book-head">
            <div class="book-nav">
              <button type="button" class="hud-home book-home" data-home title="All stamps" aria-label="All stamps">${icon("bookOpen", 18)}</button>
              <button type="button" class="book-only-phone" data-to-panel title="Import and share" aria-label="Import and share">${icon("share", 18)}</button>
              <button type="button" class="book-place" aria-haspopup="dialog" aria-expanded="false"></button>
              <span class="book-count book-aside" aria-live="polite"></span>
            </div>
            <div class="book-tools">
              <input class="book-search" type="search" placeholder="Search names or blocks" title="Type tag: for a tag or has: for a block" autocomplete="off" aria-label="Search">
              <span class="book-layout" role="group" aria-label="Show as">
                <button type="button" data-book-layout="pictures" title="Big pictures (B switches)">${icon("grid", 15)}<span>Pictures</span></button>
                <button type="button" data-book-layout="list" title="Two columns with descriptions (B switches)">${icon("rows", 15)}<span>List</span></button>
              </span>
              <select class="book-sort" aria-label="Sort stamps">${source.sorts().map(({ value, label }) => `<option value="${value}">${esc(label)}</option>`).join("")}</select>
              <button type="button" class="backdrop-button book-backdrop"><i class="backdrop-chip"></i></button>
            </div>
          </header>
          <div class="book-filters"></div>
          <div class="book-pages"><div class="book-grid"></div></div>
          <footer class="book-foot">
            <span class="hud-size book-size" role="group" aria-label="Size of the stamps">
              <button type="button" data-book-size="-1" title="Smaller" aria-label="Smaller">${icon("grid", 12)}</button>
              <input type="range" min="0" max="${BOOK_SIZES.pictures.length - 1}" step="1" title="Size of the stamps" aria-label="Size">
              <button type="button" data-book-size="1" title="Larger" aria-label="Larger">${icon("grid", 19)}</button>
            </span>
            <div class="book-acts book-aside">
              <button type="button" class="book-photos" hidden></button>
              <button type="button" class="book-library" data-library-file title="Library file: save your whole library as one file, or open one" aria-label="Library file">${icon("archive", 21)}</button>
              <button type="button" class="book-close" data-close title="Back to the viewer (Esc)">${icon("minimize", 15)}<span>View</span></button>
              <button type="button" class="book-share" data-share title="Share stamps: pick some to download as a pack, with their licenses" aria-label="Share stamps">${icon("share", 15)}<span>Share</span></button>
            </div>
            <div class="book-acts book-picks" hidden>
              <b class="book-picked" role="status"></b>
              <span class="book-mix"></span>
              <button type="button" data-share-all></button>
              <button type="button" data-share-cancel title="Leave Share and clear the picks (Esc)">Cancel</button>
              <button type="button" class="primary" data-share-go>Share</button>
            </div>
          </footer>
        </div>
        <div class="book-divider" role="separator" aria-orientation="vertical" aria-label="Width of the details" tabindex="0" title="Drag to resize; double-click for the usual size"></div>
      </div>`;
    // A phone has no room for a row of its own under the stamps.
    if (document.documentElement.hasAttribute("data-phone")) node.querySelector(".book-tools")!.append(node.querySelector(".book-size")!);
    node.querySelector(".book-body")!.append(page.el);
    node.addEventListener("click", onClick);
    node.addEventListener("dblclick", (event) => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>("[data-index]");
      if (tile && !sharing()) openStamp(Number(tile.dataset.index));
    });
    node.querySelector(".book-place")!.addEventListener("click", () => source.placeMenu.press());
    const search = node.querySelector<HTMLInputElement>(".book-search")!;
    search.addEventListener("input", () => {
      source.setSearch(search.value);
      // A term that is done with became a label.
      if (search.value !== source.search()) search.value = source.search();
      focus = 0;
      other = null;
      refresh();
    });
    const sort = node.querySelector<HTMLSelectElement>(".book-sort")!;
    sort.value = source.sort();
    sort.addEventListener("change", () => {
      source.setSort(sort.value);
      focus = 0;
      other = null;
      refresh();
      node.querySelector(".book-pages")!.scrollTop = 0;
    });
    const slider = node.querySelector<HTMLInputElement>(".book-size input")!;
    slider.addEventListener("input", () => setSize(Number(slider.value)));
    // After dragging, the arrow keys go back to browsing the stamps.
    slider.addEventListener("pointerup", () => slider.blur());
    bindDivider(node.querySelector<HTMLElement>(".book-divider")!);
    setupDragToToggle(node.querySelector<HTMLElement>(".book-grid")!, {
      itemSelector: "[data-index]",
      getKey: (tile) => (sharing() ? stamps[Number(tile.dataset.index)]?.id ?? null : null),
      getValue: source.share.has,
      setValue: (id, value) => source.share.set([id], value),
    });
    // Pictures fade in as they arrive; the small thumbnail behind shows meanwhile.
    node.addEventListener("load", (event) => (event.target as HTMLElement).classList?.add("loaded"), true);
    return node;
  }

  function onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    // Its own clicks may have redrawn what was clicked, so ask where the click went, not what holds it now.
    if (event.composedPath().includes(page.el)) return;
    if (target.closest("[data-close]")) return close();
    if (target.closest("[data-home]")) return source.goTo("");
    if (target.closest(".book-backdrop")) return source.backdrop.press();
    if (target.closest("[data-to-panel]")) return source.toPanel();
    if (target.closest("[data-library-file]")) return source.libraryFile();
    const layoutBtn = target.closest<HTMLElement>("[data-book-layout]");
    if (layoutBtn) return setLayout(layoutBtn.dataset.bookLayout as BookLayout);
    const step = target.closest<HTMLElement>("[data-book-size]");
    if (step) return setSize(sizes[layout] + Number(step.dataset.bookSize));
    if (target.closest(".book-filters") && source.onFilterClick(target)) {
      if (target.closest("[data-all-ideas]")) return renderHead();
      focus = 0;
      other = null;
      return refresh();
    }
    if (target.closest("[data-share]")) return source.share.begin(current()?.id ?? "");
    if (target.closest("[data-share-cancel]")) return source.share.cancel();
    if (target.closest("[data-share-go]")) return source.share.go();
    if (target.closest("[data-share-all]")) return source.share.set(stamps.map((stamp) => stamp.id), !allPicked());
    const tile = target.closest<HTMLElement>("[data-index]");
    if (!tile) return;
    const index = Number(tile.dataset.index);
    setFocus(index);
    if (sharing()) pick(stamps[index]);
  }

  /** A phone picks in the panel, which has the room for it. */
  const sharing = () => source.share.on() && !document.documentElement.hasAttribute("data-phone");
  const allPicked = () => stamps.length > 0 && stamps.every((stamp) => source.share.has(stamp.id));

  function pick(stamp: Stamp): void {
    source.share.set([stamp.id], !source.share.has(stamp.id));
  }

  /** The bottom row while stamps are picked, and the marks on those on screen. */
  function renderShare(): void {
    if (!el) return;
    const on = sharing();
    if (el.classList.toggle("sharing", on) !== marked) {
      marked = on;
      gallery!.refresh();
    }
    el.querySelector<HTMLElement>(".book-acts:not(.book-picks)")!.hidden = on;
    el.querySelector<HTMLElement>(".book-picks")!.hidden = !on;
    if (!on) return;
    for (const tile of el.querySelectorAll<HTMLElement>(".book-grid [data-index]")) markPicked(tile);
    const { text, ready, busy, mix } = source.share.state();
    el.querySelector(".book-picked")!.textContent = text;
    const kinds = el.querySelector<HTMLElement>(".book-mix")!;
    kinds.textContent = kinds.title = mix;
    const all = el.querySelector<HTMLButtonElement>("[data-share-all]")!;
    all.hidden = !stamps.length;
    all.textContent = `${allPicked() ? "Unpick" : "Pick"} all ${stamps.length.toLocaleString("en-US")}`;
    el.querySelector<HTMLButtonElement>("[data-share-go]")!.disabled = !ready;
    for (const button of [all, el.querySelector<HTMLButtonElement>("[data-share-cancel]")!]) button.disabled = busy;
  }

  function markPicked(tile: HTMLElement): void {
    const on = source.share.has(stamps[Number(tile.dataset.index)]?.id);
    tile.classList.toggle("picked", on);
    tile.setAttribute("aria-pressed", String(on));
  }

  function setLayout(next: BookLayout): void {
    gallery!.rescale(() => {
      layout = next;
    }, focus);
    source.setLayout(next);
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
          : `<p class="book-empty">${esc(source.whyEmpty() || "No stamps here. Try another place or clear the search.")}</p>`,
      () => {
        const { columns, rowHeight } = shape();
        grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
        grid.style.gridAutoRows = `${rowHeight}px`;
        grid.style.setProperty("--row", `${rowHeight}px`);
        grid.classList.toggle("as-list", layout === "list");
        grid.dataset.size = String(sizes[layout]);
        for (const img of grid.querySelectorAll("img")) if (img.complete && img.naturalWidth) img.classList.add("loaded");
        markFocus();
        if (marked) for (const tile of grid.querySelectorAll<HTMLElement>("[data-index]")) markPicked(tile);
      },
      2,
      () => shape().rowHeight,
      true,
    );
  }

  function tileHtml(stamp: Stamp, index: number): string {
    // The smallest pictures are no bigger than the thumbnail, so it does for them.
    const small = BOOK_SIZES[layout][sizes[layout]] <= 100;
    const big = (small ? stamp.thumb : undefined) ?? stamp.previews[0] ?? stamp.thumb ?? "";
    const colour = backdropAttrs(stamp);
    // The small picture shows until the large one has loaded, unless the background has another colour than it.
    const back = stamp.thumb && colour.endsWith('"sky"') ? ` style="background-image:url('${esc(stamp.thumb)}')"` : "";
    const palettes = source.palettes(stamp);
    const card = cardTile(stamp, palettes);
    const name = cardName(stamp, palettes);
    const title = esc(name + (palettes > 1 ? `, ${palettes} palettes` : ""));
    const star = source.isStarred(stamp.id) ? `<span class="book-star" title="In Favorites">${icon("star", 20)}</span>` : "";
    // On the card itself, which lies somewhere else in its tile for each build.
    const licence = marked ? source.licence(stamp) : null;
    const badge = licence ? `<span class="lic lic-${licence.kind}" title="${esc(licence.title)}">${esc(layout === "list" ? licence.short : licence.tiny)}</span>` : "";
    const marks = (marked ? '<span class="pick-box" aria-hidden="true"></span>' : "") + (layout === "list" ? "" : badge + star + countHtml(palettes));
    const pic = `<span class="book-pic ${card.cls}" style="${card.style}"${colour}><span class="card"${back}><img src="${esc(big)}" alt="" decoding="async" draggable="false">${marks}</span></span>`;
    const facts = [stamp.fit ? stamp.fit.join("×") : stamp.size, stamp.blocks ? `${stamp.blocks} blocks` : ""].filter(Boolean);
    const on = index === focus ? " focus" : "";
    if (layout === "list") {
      const tags = rowTagsHtml(stamp, palettes, { before: badge });
      const main = (stamp.main ?? []).join(", ");
      const lines = (stamp.summary ? `<span class="book-row-line">${esc(stamp.summary)}</span>` : "") + (main ? `<span class="book-row-line of-blocks">${esc(main)}</span>` : "");
      return `<button type="button" class="book-row${on}" data-index="${index}" title="${title}">${pic}<span class="book-row-text"><b>${esc(name)}</b>${lines}${tags}</span>${star}</button>`;
    }
    return `<button type="button" class="book-tile${on}" data-index="${index}" title="${title}">${pic}<span class="book-name">${esc(name)}</span><small class="book-facts">${esc(facts.join(" · "))}</small></button>`;
  }

  /** Mark the stamp in focus among the tiles on screen. */
  function markFocus(): void {
    const grid = el?.querySelector<HTMLElement>(".book-grid");
    grid?.querySelector(".focus")?.classList.remove("focus");
    grid?.querySelector(`[data-index="${focus}"]`)?.classList.add("focus");
  }

  /** Scroll the stamp in focus into view, keeping the tiles that are already drawn. */
  function showFocus(block: ScrollLogicalPosition = "nearest"): void {
    const tile = () => el!.querySelector<HTMLElement>(`.book-grid [data-index="${focus}"]`);
    if (!tile()) gallery!.reveal(focus);
    tile()?.scrollIntoView({ block });
    markFocus();
  }

  /** The stamp the page is about: the one in focus, or another palette or build chosen there. */
  const current = (): Stamp | null => other ?? stamps[focus] ?? null;

  function renderFacing(): void {
    page.show(current());
  }

  /** Another palette of the build in focus. */
  function choosePalette(stamp: Stamp): void {
    other = stamp === stamps[focus] ? null : stamp;
    page.show(stamp, "palette");
  }

  /** A similar build. The gallery goes along when it has it. */
  function visit(stamp: Stamp): void {
    const at = shapeIndex(stamps, stamp);
    if (at >= 0) focus = at;
    other = stamp === stamps[focus] ? null : stamp;
    showFocus();
    page.show(stamp, "visit");
  }

  function renderHead(): void {
    const name = el!.querySelector<HTMLButtonElement>(".book-place")!;
    el!.querySelector<HTMLButtonElement>(".book-home")!.disabled = !source.narrowed();
    // Beside it stands how many are shown, which a phone has no room for.
    name.innerHTML = placeNameHtml(source.place(), document.documentElement.hasAttribute("data-phone") ? stamps.length : null);
    name.title = "Tags, Favorites and collections";
    name.setAttribute("aria-label", `${source.place()}: tags, Favorites and collections`);
    const search = el!.querySelector<HTMLInputElement>(".book-search")!;
    if (document.activeElement !== search) search.value = source.search();
    for (const btn of el!.querySelectorAll<HTMLElement>("[data-book-layout]")) btn.setAttribute("aria-pressed", String(btn.dataset.bookLayout === layout));
    el!.querySelector(".book-count")!.textContent = stamps.length
      ? `${stamps.length.toLocaleString("en-US")} ${stamps.length === 1 ? "stamp" : "stamps"}`
      : "No stamps";
    photos?.update(stamps);
    source.backdrop.refresh();
    const size = sizes[layout];
    el!.querySelector<HTMLInputElement>(".book-size input")!.value = String(size);
    for (const btn of el!.querySelectorAll<HTMLButtonElement>("[data-book-size]")) {
      btn.disabled = !BOOK_SIZES[layout][size + Number(btn.dataset.bookSize)];
    }
    const filters = el!.querySelector<HTMLElement>(".book-filters")!;
    const html = source.filtersHtml();
    if (filtersDrawn.get(filters) !== html) {
      filtersDrawn.set(filters, html);
      filters.innerHTML = html;
      filters.hidden = !html;
      source.paintIcons(filters);
    }
    renderShare();
  }

  function renderAll(): void {
    if (!el) return;
    renderHead();
    gallery!.refresh();
    renderFacing();
  }

  function setFocus(index: number): void {
    if (index === focus && !other) return;
    focus = index;
    other = null;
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
    if (stamps[index]) openIn3d(stamps[index]);
  }

  /** The picture of a stamp on screen: its tile in the gallery, or the large one of a palette or build chosen beside it. */
  function pictureOf(stamp: Stamp): HTMLImageElement | null {
    const at = stamps.indexOf(stamp);
    return (at >= 0 ? el?.querySelector<HTMLImageElement>(`.book-grid [data-index="${at}"] .card img`) : null) ?? (current() === stamp ? el!.querySelector<HTMLImageElement>(".page-shot img") : null);
  }

  function openIn3d(stamp: Stamp, picture = pictureOf(stamp)): void {
    source.open(stamp, picture);
    close(false);
  }

  function onKey(event: KeyboardEvent): void {
    if (!el || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector(".pop-out.open, .dialog-overlay:not([hidden])")) return;
    const target = event.target as HTMLElement;
    // Text being typed over has its own keys, and so do the page's buttons.
    if (target.isContentEditable || target.closest?.(".type-choice")) return;
    if (page.el.contains(target) && (event.key === "Enter" || event.key === " " || (target.closest(".page-pager") && /^Arrow(Left|Right)$/.test(event.key)))) return;
    // The slider and the divider take the arrow keys while they have the keyboard.
    if (/^(Arrow|Page|Home|End)/.test(event.key) && target?.closest?.(".book-size, .book-divider")) return;
    const typing = (event.target as HTMLElement)?.tagName === "INPUT" || (event.target as HTMLElement)?.tagName === "SELECT";
    // The 3D view's own shortcuts wait while the book is open.
    event.stopPropagation();
    if (target.closest?.(".book-acts") && (event.key === "Enter" || event.key === " ")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (typing) (event.target as HTMLElement).blur();
      else if (sharing()) source.share.cancel();
      else close();
      return;
    }
    if (typing) {
      if (target.matches(".book-search") && !event.isComposing && source.onSearchKey(event.key)) {
        event.preventDefault();
        (target as HTMLInputElement).value = source.search();
        if (event.key === "Enter") {
          focus = 0;
          other = null;
          refresh();
        }
        return;
      }
      if (event.key === "Enter" || event.key === "ArrowDown") {
        event.preventDefault();
        (event.target as HTMLElement).blur();
      }
      return;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === "Enter") {
      event.preventDefault();
      const stamp = current();
      if (sharing()) return stamps[focus] ? pick(stamps[focus]) : undefined;
      return stamp ? openIn3d(stamp) : undefined;
    }
    if (key === "f" && current()) {
      source.toggleStar(current()!.id);
      return renderAll();
    }
    if (key === "c" && current()) {
      event.preventDefault();
      return source.pressKeep(current()!.id);
    }
    if (key === "o") return close();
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

  /** Somewhere else was chosen: from its first stamp. */
  function toStart(): void {
    focus = 0;
    other = null;
    refresh();
  }

  function refresh(): void {
    if (!el) return;
    const shown = current();
    const tile = stamps[focus]?.id;
    const before = stamps;
    stamps = source.stamps();
    const find = (id?: string) => stamps.findIndex((stamp) => stamp.id === id);
    let kept = find(shown?.id);
    if (kept < 0) kept = shapeIndex(stamps, shown);
    // A similar build from elsewhere stays on the page beside the tile it was found from.
    if (kept < 0 && other) kept = find(tile);
    // So does the one shown while there is nothing beside it, as when the list of blocks is still on its way.
    else if (!stamps.length) other = shown;
    else if (kept < 0 || stamps[kept].id === shown?.id) other = null;
    else other = shown;
    focus = kept >= 0 ? kept : Math.min(focus, Math.max(0, stamps.length - 1));
    const same = before.length === stamps.length && before.every((stamp, i) => stamp.id === stamps[i].id);
    if (!same) gallery!.setItems(stamps.length);
    renderAll();
    if (!same) showFocus();
  }

  /** The theme, shortcuts and credits keep their place under the stamps, and go back to the viewer with it. */
  let returnCorner: (() => void) | null = null;
  function lendCorner(node: HTMLElement): void {
    if (document.documentElement.hasAttribute("data-phone")) return;
    const corner = source.corner();
    const home = corner.parentElement!;
    // As wide as the one it takes the place of.
    const slider = home.querySelector(".hud-library-foot .hud-size")?.getBoundingClientRect().width;
    if (slider) node.querySelector<HTMLElement>(".book-size")!.style.flexBasis = `${slider}px`;
    node.querySelector(".book-foot")!.append(corner);
    returnCorner = () => {
      returnCorner = null;
      // A picture of it stays to leave with the gallery.
      const left = corner.cloneNode(true) as HTMLElement;
      left.dataset.left = "";
      corner.replaceWith(left);
      home.append(corner);
    };
  }

  function open(): void {
    if (el) return;
    layout = source.layout();
    const phone = document.documentElement.hasAttribute("data-phone");
    // Built for a phone or for a wide window, it only suits the same.
    if (away && away.phone !== phone) away.node.remove();
    const kept = away?.phone === phone ? away : null;
    away = null;
    if (kept) {
      el = kept.node;
      el.querySelector(".book-foot [data-left]")?.remove();
      el.className = "book-view";
      el.inert = false;
      el.querySelector<HTMLSelectElement>(".book-sort")!.value = source.sort();
      el.querySelector<HTMLElement>(".book-filters")!.scrollTop = 0;
      // A button without what the last gallery made it do.
      const old = el.querySelector<HTMLElement>(".book-photos")!;
      old.replaceWith(old.cloneNode(true));
    } else {
      el = build();
      document.body.append(el);
    }
    stamps = source.stamps();
    const at = stamps.findIndex((stamp) => stamp.id === source.selectedId());
    focus = Math.max(0, at);
    other = null;
    const body = el.querySelector<HTMLElement>(".book-body")!;
    if (facing !== null) facing = facingWidth(facing, body.clientWidth);
    applyFacing(body);
    if (kept) gallery = kept.gallery;
    else {
      gallery = mountGallery(el);
      shadeEdges(el.querySelector<HTMLElement>(".book-pages")!);
    }
    // It says how it stands while it is made, and the page is drawn below anyway.
    photos = mountPhotoButton(el.querySelector<HTMLButtonElement>(".book-photos")!, () => {
      if (el && photos) renderFacing();
    });
    marked = false;
    if (kept) gallery.resume(stamps.length, focus);
    else gallery.setItems(stamps.length, focus);
    renderHead();
    renderFacing();
    if (stamps.length) showFocus("center");
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    lendCorner(el);
    pullDrawer(el, source.sides(), true);
    if (at >= 0) {
      returnTo(source.selectedId(), pictureOf(stamps[at]));
      const tile = el.querySelector<HTMLElement>(`.book-grid [data-index="${at}"]`);
      pointOut(tile?.matches(".book-row") ? tile : tile?.querySelector<HTMLElement>(".card"), 200);
    }
    el.querySelector<HTMLElement>(`[data-index="${focus}"]`)?.focus({ preventScroll: true });
  }

  /** The gallery has left the screen: out of sight, unless it is open again or another one took its place. */
  function putAway(node: HTMLElement): void {
    if (node === el) return;
    if (node !== away?.node) return node.remove();
    node.querySelector(".book-foot [data-left]")?.remove();
    node.className = "book-kept";
    node.inert = true;
  }

  /** `back` to the stamp in the 3D view, whose picture goes there if it is on screen. */
  function close(back = true): void {
    if (!el) return;
    const open = back && stamps.find((stamp) => stamp.id === source.selectedId());
    if (open) takeOff(open.id, pictureOf(open));
    const node = el;
    away = { node, gallery: gallery!, phone: document.documentElement.hasAttribute("data-phone") };
    el = null;
    gallery = null;
    source.game.close();
    photos?.close();
    photos = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    source.closeKeep();
    source.backdrop.close();
    source.placeMenu.close();
    source.onClose();
    returnCorner?.();
    pullDrawer(node, source.sides(), false, () => putAway(node));
  }

  return { open, close: () => close(), leave: () => close(false), isOpen: () => !!el, refresh, toStart, refreshShare: renderShare, refreshPage: () => void (el && renderFacing()), photos: () => photos };
}
