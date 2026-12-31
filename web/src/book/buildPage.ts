/**
 * The page about one build, beside the gallery in the full-screen book: its pictures, who made it, what it is, its
 * palettes, what it takes and what is like it. Everything opens in place; only "Open" leaves for the 3D view.
 */
import { icon } from "../icons/icons";
import { popOut } from "../viewer/popOut";
import { animateResize } from "../viewer/panelMotion";
import { paintKeepButton } from "./keepIn";
import type { PhotoButton } from "./photos";
import { mountRenameTitle } from "./renameTitle";
import { similarBuilds, tellingTags } from "./similar";
import type { ListRow, Stamp } from "./stampBook";
import { mountDescription } from "./stampNotes";

export type PageSource = {
  /** Every stamp there is, to find similar ones. */
  all: () => Stamp[];
  /** Every palette of a build, itself included. */
  palettesOf: (stamp: Stamp) => Stamp[];
  /** Names of the collections the stamp is in. */
  collectionsOf: (id: string) => string[];
  /** Names of Favorites and the collections the stamp is in. */
  keptIn: (id: string) => string[];
  /** Open or close the list that puts the stamp in Favorites and collections. */
  pressKeep: (id: string) => void;
  /** The stamp's facts table rows (dt/dd HTML), "" when it has none. */
  facts: (stamp: Stamp) => string;
  licence: (stamp: Stamp) => { short: string; title: string; kind: string };
  /** Fetch what the catalog leaves out (materials, author, source, description, setup). */
  details: (stamp: Stamp) => Promise<void>;
  blocks: (stamp: Stamp) => ListRow[];
  /** What it takes to carry: "190 stacks · 8 shulker boxes". */
  effort: (rows: ListRow[]) => string;
  iconHtml: (itemId: string) => string;
  /** Paint item icon canvases inside an element. */
  paintIcons: (el: HTMLElement) => void;
  label: (category: string) => string;
  /** The gallery only shows stamps that use this block. */
  filtering: (blockId: string) => boolean;
  search: () => string;
  /** Show the stamps with a tag, or all again. */
  toggleTag: (tag: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  describeAs: (id: string, text: string) => Promise<void>;
  /** Copy the stamp to the game's schematics; returns what to tell. */
  putInGame: (stamp: Stamp) => Promise<string>;
  /** Game folders are set for that. */
  hasGame: () => Promise<boolean>;
};

export type PageActions = {
  open: (stamp: Stamp) => void;
  /** Another palette of the build shown. */
  onPalette: (stamp: Stamp) => void;
  /** Another build. */
  onVisit: (stamp: Stamp) => void;
  /** A block in the list was clicked: narrow the gallery to it, or widen it again. */
  onBlock: (target: HTMLElement) => void;
  photos: () => PhotoButton | null;
};

export type BuildPage = {
  el: HTMLElement;
  /** Show a stamp. As a palette of the one shown it keeps the picture's angle, and new blocks are marked. */
  show: (stamp: Stamp | null, as?: "palette" | "visit") => void;
  close: () => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const number = (count: number) => count.toLocaleString("en-US");

const SHOTS = 4;
const TAGS = 4;
const BLOCK_WIDTH = 96;
const BLOCK_ROWS = 2;
/** Looking for similar builds waits until the arrow keys rest. */
const SIMILAR_MS = 120;

/** Drawn on a flat sky, so it gets the white line around the build (pictureOutline.ts). */
const isDrawn = (src: string) => !/\/photo_/.test(src);

/** The picture at an angle, or the last one when there are fewer. */
export const shotAt = (stamp: Pick<Stamp, "previews" | "thumb">, shot: number): string => {
  const shots = stamp.previews.slice(0, SHOTS);
  return shots[Math.min(shot, shots.length - 1)] ?? stamp.thumb ?? "";
};

const more = (what: string) => `<button type="button" class="about-more" data-more="${what}" aria-expanded="false" hidden>more</button>`;

export function mountBuildPage(source: PageSource, actions: PageActions): BuildPage {
  const el = document.createElement("article");
  el.className = "book-facing";
  el.setAttribute("aria-label", "About this build");
  el.innerHTML = `
    <div class="page-picture">
      <div class="page-shot"><img alt="" decoding="async" draggable="false"></div>
      <button type="button" class="page-over page-back" data-back hidden></button>
      <button type="button" class="page-over page-open" data-open title="Open it in the 3D view (Enter)">${icon("maximize", 14)}<span>Open</span></button>
      <div class="page-over page-pager" role="group" aria-label="Pictures">
        <button type="button" data-turn="-1" title="Previous picture" aria-label="Previous picture">${icon("chevronLeft", 16)}</button>
        <span class="page-dots"></span>
        <button type="button" data-turn="1" title="Next picture" aria-label="Next picture">${icon("chevronRight", 16)}</button>
      </div>
    </div>
    <div class="page-head">
      <h2></h2>
      <span class="head-actions">
        <button type="button" class="star keep" data-keep-open></button>
        <button type="button" class="star" data-game title="Minecraft: put it in the game, or take photos" aria-label="Minecraft" aria-haspopup="dialog" aria-expanded="false" hidden>${icon("cube", 18)}</button>
      </span>
    </div>
    <p class="page-credit"></p>
    <div class="page-description"></div>
    <button type="button" class="page-describe" hidden>Add a description</button>
    <p class="book-in" hidden></p>
    <div class="page-tags" role="group" aria-label="Tags" hidden></div>
    <dl class="stamp-facts" hidden></dl>
    <section data-part="setup" hidden><h3>Before it works <small></small>${more("setup")}</h3><ol class="page-steps" hidden></ol></section>
    <section data-part="palettes" hidden><h3>Palettes <small></small>${more("palettes")}</h3><div class="page-row" role="group" aria-label="Palettes"></div></section>
    <section data-part="blocks" hidden><h3>Blocks <small></small>${more("blocks")}</h3><p class="page-effort"></p><div class="page-blocks"></div></section>
    <section data-part="similar" hidden><h3>Similar builds${more("similar")}</h3><div class="page-row" role="group" aria-label="Similar builds"></div></section>`;
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => el.querySelector<T>(selector)!;
  const part = (name: string) => $(`[data-part="${name}"]`);
  const picture = $<HTMLImageElement>(".page-shot img");
  const gameButton = $<HTMLButtonElement>("[data-game]");

  let stamp: Stamp | null = null;
  let shot = 0;
  /** The palette shown before this one, to tell which blocks are new. */
  let before: Stamp | null = null;
  /** Builds left by clicking a similar one, to go back to. */
  let trail: Stamp[] = [];
  /** Parts shown whole. */
  let opened = new Set<string>();
  let similar: { id: string; found: Stamp[] } = { id: "", found: [] };
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  let game = false;
  let askedGame = false;
  let columns = 4;

  const title = mountRenameTitle($(".page-head h2"), $(".head-actions"), source.rename);
  const showDescription = mountDescription($(".page-description"), $<HTMLButtonElement>(".page-describe"), source.describeAs, 3);

  /** Keeps the old picture until the new one is there, so changing palettes does not flash. */
  function paintPicture(): void {
    const src = shotAt(stamp!, shot);
    const shots = stamp!.previews.slice(0, SHOTS);
    const at = Math.min(shot, shots.length - 1);
    picture.alt = stamp!.name;
    if (picture.dataset.src !== src) {
      picture.dataset.src = src;
      const next = new Image();
      next.src = src;
      void next.decode().catch(() => {}).then(() => {
        if (picture.dataset.src !== src) return;
        picture.src = src;
        picture.parentElement!.classList.toggle("outlined", isDrawn(src));
      });
    }
    const dots = $(".page-dots");
    if (dots.childElementCount !== shots.length) {
      dots.innerHTML = shots.map((_, i) => `<button type="button" data-shot="${i}" aria-label="Picture ${i + 1}"></button>`).join("");
    }
    [...dots.children].forEach((dot, i) => dot.setAttribute("aria-current", String(i === at)));
    $(".page-pager").hidden = shots.length < 2;
  }

  function paintHead(): void {
    const { id, author, source: from } = stamp!;
    title.show(stamp!);
    paintKeepButton($("[data-keep-open]"), source.keptIn(id));
    gameButton.hidden = !game && !actions.photos()?.ready();
    const lic = source.licence(stamp!);
    const link = from && /^https?:\/\//.test(from) ? `<a href="${esc(from)}" target="_blank" rel="noopener noreferrer">source</a>` : from ? esc(from) : "";
    const size = stamp!.fit ? stamp!.fit.join("×") : stamp!.size;
    $(".page-credit").innerHTML = [author ? `By ${esc(author)}` : "", link, esc(source.label(stamp!.category)), size ? `<span title="Width × height × length">${esc(size)}</span>` : ""]
      .filter(Boolean)
      .join(" · ") + ` <span class="lic lic-${esc(lic.kind)}" title="${esc(lic.title)}">${esc(lic.short)}</span>`;
    const back = $<HTMLButtonElement>("[data-back]");
    const last = trail.at(-1);
    back.hidden = !last;
    if (last) {
      back.innerHTML = `${icon("chevronLeft", 14)}<span>${esc(last.name)}</span>`;
      back.title = `Back to ${last.name}`;
    }
    const inCols = source.collectionsOf(id);
    const line = $(".book-in");
    line.hidden = !inCols.length;
    line.innerHTML = `In ${inCols.map((name) => `<span>${esc(name)}</span>`).join("")}`;
    const tags = tellingTags(stamp!);
    const all = opened.has("tags");
    const box = $(".page-tags");
    box.hidden = !tags.length;
    box.innerHTML = (all ? tags : tags.slice(0, TAGS))
      .map((tag) => `<button type="button" class="page-tag" data-tag="${esc(tag)}" aria-pressed="${source.search().trim().toLowerCase() === tag.toLowerCase()}" title="Show stamps tagged ${esc(tag)}">${esc(tag)}</button>`)
      .join("") + (tags.length > TAGS ? more("tags") : "");
    paintMore("tags", tags.length > TAGS);
    const facts = $(".stamp-facts");
    facts.innerHTML = source.facts(stamp!);
    facts.hidden = !facts.innerHTML;
  }

  /** The quiet "more" of a part, there only when there is more. */
  function paintMore(name: string, some: boolean): void {
    const button = el.querySelector<HTMLButtonElement>(`[data-more="${name}"]`);
    if (!button) return;
    const open = opened.has(name);
    button.hidden = !some && !open;
    button.textContent = open ? "less" : "more";
    button.setAttribute("aria-expanded", String(open));
  }

  function paintSetup(): void {
    const steps = stamp!.setup ?? [];
    const box = part("setup");
    box.hidden = !steps.length;
    box.querySelector("small")!.textContent = `${steps.length} ${steps.length === 1 ? "thing" : "things"} to set up first`;
    const list = box.querySelector("ol")!;
    list.hidden = !opened.has("setup");
    list.innerHTML = steps.map((step) => `<li>${esc(step)}</li>`).join("");
    paintMore("setup", steps.length > 0);
  }

  /** A row of small pictures, one line of them until opened. Pictures stay in the page while only the chosen one changes. */
  function paintRow(name: string, stamps: Stamp[], angle: number): void {
    const box = part(name);
    box.hidden = !stamps.length;
    if (box.hidden) return;
    const row = box.querySelector<HTMLElement>(".page-row")!;
    const key = `${angle} ${stamps.map(({ id, photos }) => id + (photos?.[1] ?? "")).join()}`;
    if (row.dataset.key !== key) {
      row.dataset.key = key;
      row.innerHTML = stamps
        .map((other) => {
          const src = angle ? shotAt(other, angle) : other.thumb ?? shotAt(other, 0);
          return `<button type="button" class="page-thumb${isDrawn(src) && !(other.photos && !angle) ? " outlined" : ""}" data-${name === "palettes" ? "palette" : "visit"}="${esc(other.id)}" title="${esc([other.name, other.main?.join(", ")].filter(Boolean).join("\n"))}" aria-label="${esc(other.name)}"><img src="${esc(src)}" alt="" loading="lazy" decoding="async"></button>`;
        })
        .join("");
    }
    row.classList.toggle("open", opened.has(name));
    paintMore(name, row.scrollWidth > row.clientWidth + 1);
  }

  function paintPalettes(): void {
    const palettes = source.palettesOf(stamp!);
    paintRow("palettes", palettes.length > 1 ? palettes : [], shot);
    if (palettes.length < 2) return;
    const box = part("palettes");
    box.querySelector("small")!.textContent = String(palettes.length);
    for (const button of box.querySelectorAll<HTMLElement>("[data-palette]")) button.setAttribute("aria-pressed", String(button.dataset.palette === stamp!.id));
  }

  /** The chosen palette in sight, moving only its row. */
  function revealPalette(): void {
    const row = part("palettes").querySelector<HTMLElement>(".page-row")!;
    const on = row.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!on) return;
    const [a, b] = [row.getBoundingClientRect(), on.getBoundingClientRect()];
    if (b.left < a.left || b.right > a.right) row.scrollLeft += b.left + b.width / 2 - a.left - a.width / 2;
  }

  function paintBlocks(): void {
    const box = part("blocks");
    const rows = source.blocks(stamp!);
    box.hidden = !rows.length;
    if (!rows.length) return;
    const total = rows.reduce((sum, row) => sum + row.count, 0);
    box.querySelector("small")!.textContent = `${number(total)} · ${rows.length} ${rows.length === 1 ? "kind" : "kinds"}`;
    $(".page-effort").textContent = source.effort(rows);
    const known = before && before !== stamp ? new Set(source.blocks(before).map((row) => row.id)) : null;
    const few = columns * BLOCK_ROWS;
    const list = $(".page-blocks");
    list.style.setProperty("--columns", String(columns));
    list.innerHTML = (opened.has("blocks") ? rows : rows.slice(0, few))
      .map(({ id, name, count }) => {
        const on = source.filtering(id);
        const fresh = Boolean(known?.size) && !known!.has(id);
        return `<button type="button" class="page-block${fresh ? " new" : ""}" data-${on ? "unblock" : "block"}="${esc(id)}" aria-pressed="${on}" title="${esc(name)}${fresh ? ", not in the palette before" : ""}\n${on ? "Show the other stamps again" : "Show only stamps that use it"}">${source.iconHtml(id)}<b>${number(count)}</b><span>${esc(name)}</span></button>`;
      })
      .join("");
    paintMore("blocks", rows.length > few);
    source.paintIcons(list);
  }

  function paintSimilar(): void {
    const { id } = stamp!;
    clearTimeout(similarTimer);
    if (similar.id === id) return paintRow("similar", similar.found, 0);
    similarTimer = setTimeout(() => {
      if (stamp?.id !== id) return;
      similar = { id, found: similarBuilds(stamp, source.all()) };
      paintRow("similar", similar.found, 0);
    }, SIMILAR_MS);
  }

  function paint(): void {
    el.classList.toggle("empty", !stamp);
    if (!stamp) return;
    paintPicture();
    paintHead();
    showDescription(stamp);
    paintSetup();
    paintPalettes();
    paintBlocks();
    paintSimilar();
  }

  function show(next: Stamp | null, as?: "palette" | "visit"): void {
    const last = stamp;
    if (next?.id !== last?.id) {
      menu?.close(false);
      if (as === "palette") before = last;
      else {
        before = null;
        shot = 0;
        opened = new Set();
        el.scrollTop = 0;
        part("palettes").querySelector(".page-row")!.scrollLeft = 0;
        part("similar").querySelector(".page-row")!.scrollLeft = 0;
        if (as !== "visit") trail = [];
      }
    }
    stamp = next;
    if (next && !askedGame) {
      askedGame = true;
      void source.hasGame().then((has) => {
        game = has;
        if (stamp) paintHead();
      });
    }
    paint();
    if (!next || next.id === last?.id) return;
    revealPalette();
    // The palette before may still be on its way too, when they are clicked quickly.
    void Promise.all([source.details(next), before && source.details(before)]).then(() => stamp === next && paint());
  }

  function turn(to: number): void {
    const count = Math.min(SHOTS, stamp!.previews.length);
    shot = (to + count) % count;
    paintPicture();
    paintPalettes();
  }

  const menu = mountGameMenu(gameButton, {
    stamp: () => stamp,
    put: source.putInGame,
    canPut: () => game,
    photos: actions.photos,
  });
  el.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const at = <K extends string>(name: K) => target.closest<HTMLElement>(`[data-${name}]`);
    if (!stamp) return;
    if (at("open")) return actions.open(stamp);
    if (at("keep-open")) return source.pressKeep(stamp.id);
    if (at("game")) return menu.open();
    if (at("turn")) return turn(Math.min(shot, stamp.previews.slice(0, SHOTS).length - 1) + Number(at("turn")!.dataset.turn));
    if (at("shot")) return turn(Number(at("shot")!.dataset.shot));
    if (at("back")) {
      const back = trail.pop();
      return back && actions.onVisit(back);
    }
    if (at("tag")) return source.toggleTag(at("tag")!.dataset.tag!);
    if (at("block") || at("unblock")) return actions.onBlock(target);
    const palette = at("palette")?.dataset.palette;
    if (palette) {
      const chosen = source.palettesOf(stamp).find(({ id }) => id === palette);
      return chosen && chosen !== stamp ? actions.onPalette(chosen) : undefined;
    }
    const visit = at("visit") && similar.found.find(({ id }) => id === at("visit")!.dataset.visit);
    if (visit) {
      trail.push(stamp);
      return actions.onVisit(visit);
    }
    const name = at("more")?.dataset.more;
    if (!name) return;
    const box = el.querySelector<HTMLElement>(`[data-part="${name}"]`);
    const from = box?.getBoundingClientRect().height ?? 0;
    if (!opened.delete(name)) opened.add(name);
    if (name === "tags") paintHead();
    else if (name === "setup") paintSetup();
    else if (name === "palettes") paintPalettes();
    else if (name === "blocks") paintBlocks();
    else paintSimilar();
    if (box) animateResize(box, from);
    // Drawn again, the tags have another button; the keyboard stays on it.
    el.querySelector<HTMLElement>(`[data-more="${name}"]`)?.focus({ preventScroll: true });
  });
  $(".page-pager").addEventListener("keydown", (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    turn(shot + by);
  });
  new ResizeObserver(() => {
    const width = part("blocks").clientWidth || el.clientWidth - 32;
    if (!stamp || width <= 0) return;
    const next = Math.max(3, Math.min(8, Math.floor(width / BLOCK_WIDTH)));
    if (next !== columns) {
      columns = next;
      paintBlocks();
    }
    paintPalettes();
    if (similar.id === stamp.id) paintSimilar();
  }).observe(el);

  return { el, show, close: () => menu.close(false) };
}

type GameMenu = { open: () => void; close: (refocus?: boolean) => void };

/** What the game can do with a stamp, in a panel that grows out of the button: get a copy of it, or photograph it. */
function mountGameMenu(button: HTMLButtonElement, { stamp, put, canPut, photos }: { stamp: () => Stamp | null; put: PageSource["putInGame"]; canPut: () => boolean; photos: PageActions["photos"] }): GameMenu {
  const pop = document.createElement("section");
  pop.className = "pop-out game-menu";
  pop.setAttribute("aria-label", "Minecraft");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Minecraft</h3>${icon("cube", 18)}</button>
    <button type="button" class="game-do" data-put>${icon("download", 18)}<span>Put in the game<small>Copies it to your schematics folder</small></span></button>
    <button type="button" class="game-do" data-photo>${icon("camera", 18)}<span></span></button>
    <p class="game-said" role="status" hidden></p>`;
  document.body.append(pop);
  const head = pop.querySelector<HTMLButtonElement>(".pop-head")!;
  const putButton = pop.querySelector<HTMLButtonElement>("[data-put]")!;
  const photoButton = pop.querySelector<HTMLButtonElement>("[data-photo]")!;
  const said = pop.querySelector<HTMLElement>(".game-said")!;

  const panel = popOut({
    button,
    pop,
    mayClose: () => true,
    place(rect) {
      const width = Math.min(290, window.innerWidth - 16);
      pop.style.width = `${width}px`;
      pop.style.left = `${Math.max(8, rect.right - width)}px`;
      head.style.height = `${rect.height - 1}px`;
      head.style.setProperty("--button", `${rect.width}px`);
      pop.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - 8 - pop.offsetHeight))}px`;
    },
  });

  function tell(text: string): void {
    const from = pop.offsetHeight;
    said.textContent = text;
    said.hidden = !text;
    animateResize(pop, from);
  }

  function paintPhotos(): void {
    const taker = photos();
    photoButton.hidden = !taker?.ready();
    photoButton.disabled = !taker?.free();
    photoButton.querySelector("span")!.innerHTML = `${stamp()?.photos ? "Take its photos again" : "Take photos"}<small>${taker?.free() ? "In the real game, with your shaders" : "Photos are being taken now"}</small>`;
  }

  head.addEventListener("click", () => panel.close());
  putButton.addEventListener("click", async () => {
    const one = stamp();
    if (!one) return;
    putButton.disabled = true;
    tell("Copying…");
    const text = await put(one).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    putButton.disabled = false;
    if (stamp()?.id === one.id && panel.isOpen()) tell(text);
  });
  photoButton.addEventListener("click", () => {
    const one = stamp();
    if (one) photos()?.take([one]);
    panel.close();
  });

  return {
    open() {
      said.hidden = true;
      putButton.hidden = !canPut();
      paintPhotos();
      panel.open();
      pop.querySelector<HTMLElement>(".game-do:not([hidden], :disabled)")?.focus({ preventScroll: true });
    },
    close: (refocus) => panel.close(refocus),
  };
}
