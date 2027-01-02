/**
 * The page about one build, beside the gallery in the full-screen book: its pictures, who made it, what it is, its
 * palettes, what it takes and what is like it. Everything opens in place; only "Open" leaves for the 3D view.
 */
import { icon } from "../icons/icons";
import { animateResize } from "../viewer/panelMotion";
import { paintKeepButton } from "./keepIn";
import type { GameMenu } from "./gameMenu";
import { mountRenameTitle } from "./renameTitle";
import { backdropAttrs, paintBackdrop } from "./backdrops";
import { paletteName } from "./shapes";
import { similarBuilds, tellingTags } from "./similar";
import type { ListRow } from "./blockRows";
import type { Stamp } from "./catalog";
import { mountDescription } from "./stampNotes";
import { editTagsHtml } from "./tagEditor";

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
  licence: (stamp: Stamp) => { short: string; tiny: string; title: string; kind: string };
  /** Fetch what the catalog leaves out (materials, author, source, description, setup). */
  details: (stamp: Stamp) => Promise<void>;
  blocks: (stamp: Stamp) => ListRow[];
  /** What it takes to carry: "190 stacks · 8 shulker boxes". */
  effort: (rows: ListRow[]) => string;
  iconHtml: (itemId: string) => string;
  /** Paint item icon canvases inside an element. */
  paintIcons: (el: HTMLElement) => void;
  /** The gallery only shows stamps that use this block. */
  filtering: (blockId: string) => boolean;
  /** The gallery only shows stamps with this tag. */
  tagged: (tag: string) => boolean;
  /** Show only the stamps with a tag, or the others again. */
  toggleTag: (tag: string) => void;
  /** Open or close the list of its tags, to add and remove some. */
  editTags: (id: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  describeAs: (id: string, text: string) => Promise<void>;
  /** What the game can do with the stamp. */
  game: GameMenu;
};

export type PageActions = {
  /** `pictured`: the large picture is of this build already. */
  open: (stamp: Stamp, pictured: boolean) => void;
  /** Another palette of the build shown. */
  onPalette: (stamp: Stamp) => void;
  /** Another build. */
  onVisit: (stamp: Stamp) => void;
  /** A block in the list was clicked: narrow the gallery to it, or widen it again. */
  onBlock: (target: HTMLElement) => void;
};

export type BuildPage = {
  el: HTMLElement;
  /** Show a stamp. As a palette of the one shown it keeps the picture's angle, and new blocks are marked. */
  show: (stamp: Stamp | null, as?: "palette" | "visit") => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const number = (count: number) => count.toLocaleString("en-US");

const SHOTS = 4;
const TAGS = 4;
const BLOCK_WIDTH = 96;
const BLOCK_ROWS = 2;
/** Looking for similar builds waits until the arrow keys rest. */
const SIMILAR_MS = 120;
/** The build shown before stays until all of the next one is there, but no longer than this. */
const PATIENCE_MS = 500;
/** As many small pictures as a row shows at once. */
const IN_SIGHT = 8;

/** Drawn on a flat sky, so it gets the white line around the build (pictureOutline.ts). */
const isDrawn = (src: string) => !/\/photo_/.test(src);

/** The picture at an angle, or the last one when there are fewer. */
export const shotAt = (stamp: Pick<Stamp, "previews" | "thumb">, shot: number): string => {
  const shots = stamp.previews.slice(0, SHOTS);
  return shots[Math.min(shot, shots.length - 1)] ?? stamp.thumb ?? "";
};

/** The address of a small picture in a row: of the angle chosen, for palettes. */
const rowShot = (stamp: Stamp, angle: number) => (angle ? shotAt(stamp, angle) : stamp.thumb ?? shotAt(stamp, 0));

/** Resolves once the pictures can be drawn without a wait, or cannot be had. */
const loadPictures = (sources: string[]) =>
  Promise.all(
    sources.filter(Boolean).map((src) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => {});
    }),
  );

const more = (what: string) => `<button type="button" class="about-more" data-more="${what}" aria-expanded="false" hidden>more</button>`;

export function mountBuildPage(source: PageSource, actions: PageActions): BuildPage {
  const el = document.createElement("article");
  el.className = "book-facing";
  el.setAttribute("aria-label", "About this build");
  el.innerHTML = `
    <div class="page-picture">
      <div class="page-shot"><img alt="" decoding="sync" draggable="false"></div>
      <button type="button" class="page-over page-back" data-back hidden></button>
      <button type="button" class="page-over page-open" data-open title="Open it in the viewer (Enter)">${icon("maximize", 14)}<span>Open</span></button>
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
    <button type="button" class="page-go" data-open>${icon("cube", 18)}<span>Open in 3D</span></button>
    <div class="page-description"></div>
    <button type="button" class="page-describe" hidden>Add a description</button>
    <p class="book-in" hidden></p>
    <div class="page-tags" role="group" aria-label="Tags">${editTagsHtml(false)}</div>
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
  /** The stamp to show next, while the rest of it is on its way. */
  let waiting: Stamp | null = null;
  /** Its picture, there already. */
  let ready = "";
  let shot = 0;
  /** The palette shown before this one, to tell which blocks are new. */
  let before: Stamp | null = null;
  /** Builds left by clicking a similar one, to go back to. */
  let trail: Stamp[] = [];
  /** Parts shown whole. */
  let opened = new Set<string>();
  let similar: { id: string; found: Stamp[] } = { id: "", found: [] };
  let similarTimer: ReturnType<typeof setTimeout> | undefined;
  let columns = 4;

  const title = mountRenameTitle($(".page-head h2"), $(".head-actions"), source.rename);
  const showDescription = mountDescription($(".page-description"), $<HTMLButtonElement>(".page-describe"), source.describeAs, 3);

  /** Keeps the old picture until the new one is there, so changing palettes does not flash. */
  function paintPicture(): void {
    const src = shotAt(stamp!, shot);
    const shots = stamp!.previews.slice(0, SHOTS);
    const at = Math.min(shot, shots.length - 1);
    picture.alt = stamp!.name;
    paintBackdrop(picture.parentElement!, stamp!);
    if (picture.dataset.src !== src) {
      picture.dataset.src = src;
      const put = () => {
        if (picture.dataset.src !== src) return;
        picture.src = src;
        picture.parentElement!.classList.toggle("outlined", isDrawn(src));
      };
      if (ready === src) put();
      else void loadPictures([src]).then(put);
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
    gameButton.hidden = !source.game.ready();
    const lic = source.licence(stamp!);
    const link = from && /^https?:\/\//.test(from) ? `<a href="${esc(from)}" target="_blank" rel="noopener noreferrer">source</a>` : from ? esc(from) : "";
    const size = stamp!.fit ? stamp!.fit.join("×") : stamp!.size;
    $(".page-credit").innerHTML = [author ? `By ${esc(author)}` : "", link, size ? `<span title="Width × height × length">${esc(size)}</span>` : ""]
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
    box.innerHTML = (all ? tags : tags.slice(0, TAGS))
      .map((tag) => `<button type="button" class="page-tag" data-tag="${esc(tag)}" aria-pressed="${source.tagged(tag)}" title="Show stamps tagged ${esc(tag)}">${esc(tag)}</button>`)
      .join("") + (tags.length > TAGS ? more("tags") : "") + editTagsHtml(tags.length > 0);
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

  /** Those of a row that are seen first: from the start, or around the chosen palette, which is scrolled to. */
  function sighted(stamps: Stamp[], chosen = stamp): Stamp[] {
    const at = stamps.findIndex(({ id }) => id === chosen?.id);
    return stamps.slice(Math.max(0, at - IN_SIGHT), Math.max(at, 0) + IN_SIGHT);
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
      const inSight = sighted(stamps);
      row.innerHTML = stamps
        .map((other) => {
          const src = rowShot(other, angle);
          return `<button type="button" class="page-thumb${isDrawn(src) && !(other.photos && !angle) ? " outlined" : ""}" data-${name === "palettes" ? "palette" : "visit"}="${esc(other.id)}"${backdropAttrs(other)} title="${esc([name === "palettes" ? paletteName(other) : other.name, other.main?.join(", ")].filter(Boolean).join("\n"))}" aria-label="${esc(other.name)}"><img src="${esc(src)}" alt=""${inSight.includes(other) ? ' decoding="sync"' : ' loading="lazy" decoding="async"'}></button>`;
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

  /** Change to another stamp, all at once. */
  function change(next: Stamp | null, as?: "palette" | "visit"): void {
    if (as === "palette") before = stamp;
    else {
      before = null;
      shot = 0;
      opened = new Set();
      el.scrollTop = 0;
      part("palettes").querySelector(".page-row")!.scrollLeft = 0;
      part("similar").querySelector(".page-row")!.scrollLeft = 0;
      if (as !== "visit") trail = [];
    }
    waiting = null;
    stamp = next;
    paint();
    if (!next) return;
    revealPalette();
    // Not there yet when the page opens, or after waiting long enough.
    if (similar.id !== next.id) void Promise.all([source.details(next), before && source.details(before)]).then(() => stamp === next && paint());
  }

  /** Fetch everything the page shows of a stamp. Gives up when another is asked for meanwhile, as when an arrow key is held. */
  async function prepare(next: Stamp, as?: "palette" | "visit"): Promise<void> {
    const angle = as === "palette" ? shot : 0;
    const src = shotAt(next, angle);
    const palettes = source.palettesOf(next);
    await Promise.all([source.details(next), as === "palette" && source.details(stamp!), loadPictures([src, ...(palettes.length > 1 ? sighted(palettes, next).map((other) => rowShot(other, angle)) : [])])]);
    if (waiting !== next) return;
    ready = src;
    const found = similarBuilds(next, source.all());
    await loadPictures(found.slice(0, IN_SIGHT).map((other) => rowShot(other, 0)));
    if (waiting === next) similar = { id: next.id, found };
  }

  function show(next: Stamp | null, as?: "palette" | "visit"): void {
    if (next && next.id === waiting?.id) return;
    waiting = null;
    if (next?.id === stamp?.id) {
      stamp = next;
      return paint();
    }
    source.game.close();
    if (!next || !stamp) change(next, as);
    else {
      waiting = next;
      // The palette clicked is marked at once.
      if (as === "palette") for (const button of part("palettes").querySelectorAll<HTMLElement>("[data-palette]")) button.setAttribute("aria-pressed", String(button.dataset.palette === next.id));
      const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
      void Promise.race([prepare(next, as), late]).then(() => waiting === next && change(next, as));
    }
  }

  function turn(to: number): void {
    const count = Math.min(SHOTS, stamp!.previews.length);
    shot = (to + count) % count;
    paintPicture();
    paintPalettes();
  }

  el.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const at = <K extends string>(name: K) => target.closest<HTMLElement>(`[data-${name}]`);
    if (!stamp) return;
    // The one just chosen, also while the page still shows the one before it.
    const chosen = waiting ?? stamp;
    if (at("open")) return actions.open(chosen, chosen === stamp);
    if (at("keep-open")) return source.pressKeep(chosen.id);
    if (at("game")) return source.game.press(chosen);
    if (at("turn")) return turn(Math.min(shot, stamp.previews.slice(0, SHOTS).length - 1) + Number(at("turn")!.dataset.turn));
    if (at("shot")) return turn(Number(at("shot")!.dataset.shot));
    if (at("back")) {
      const back = trail.pop();
      return back && actions.onVisit(back);
    }
    if (at("edit-tags")) return source.editTags(chosen.id);
    if (at("tag")) return source.toggleTag(at("tag")!.dataset.tag!);
    if (at("block") || at("unblock")) return actions.onBlock(target);
    const palette = at("palette")?.dataset.palette;
    if (palette) {
      const chosen = source.palettesOf(stamp).find(({ id }) => id === palette);
      return chosen && chosen !== stamp ? actions.onPalette(chosen) : undefined;
    }
    const visit = at("visit") && similar.found.find(({ id }) => id === at("visit")!.dataset.visit);
    if (visit) {
      if (visit.id === waiting?.id) return;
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

  return { el, show };
}
