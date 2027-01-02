/**
 * What fills the view while no stamp is open: the last stamps opened, favorites, photos from the game and what is new.
 * Each row keeps to one line and shows as many as fit; on a phone it scrolls sideways.
 */
import { backdropAttrs } from "./backdrops";
import { icon } from "../icons/icons";
import { returnTo } from "../viewer/flight";
import { fadePage } from "../viewer/panelMotion";
import { outlineOf } from "./pictureOutline";
import type { Stamp } from "./stampBook";

/** More than fit the widest window. */
const ROW = 12;
const NEW_PER_CATEGORY = 2;

export type StartPageOptions = {
  all: Stamp[];
  /** Different builds, however many palettes each has. */
  builds: () => number;
  palettesOf: (stamp: Stamp) => Stamp[];
  covers: ReadonlySet<string>;
  recent: () => Stamp[];
  favorites: () => Stamp[];
  /** `picture` is the one that was clicked, or that stands for the build. */
  open: (stamp: Stamp, picture?: HTMLImageElement | null) => void;
  openFavorites: () => void;
  /** Save the whole library as a file, or open one. */
  libraryFile: () => void;
};

export type StartPage = {
  show: (on: boolean) => void;
  /** Open a stamp picked at random. */
  surprise: () => void;
};

/** `count` of these in an order that depends only on `seed`. */
export function pickSome<T>(from: T[], count: number, seed: number): T[] {
  const left = [...from];
  const picked: T[] = [];
  let state = seed >>> 0;
  while (picked.length < count && left.length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    picked.push(...left.splice(Math.floor((state / 2 ** 32) * left.length), 1));
  }
  return picked;
}

/** What it is, in its first tags. */
const saidOf = ({ tags = [] }: Stamp) => tags.slice(0, 2).join(" · ");

/** The newest stamps, a few of each folder, so one large pack does not take the whole row. */
export function newest(stamps: Stamp[], count: number): Stamp[] {
  const taken = new Map<string, number>();
  return [...stamps]
    .sort((a, b) => (b.added ?? 0) - (a.added ?? 0))
    .filter(({ category }) => {
      const so = (taken.get(category) ?? 0) + 1;
      taken.set(category, so);
      return so <= NEW_PER_CATEGORY;
    })
    .slice(0, count);
}

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const pictureOf = (stamp: Stamp) => stamp.cover ?? stamp.previews[0] ?? stamp.thumb ?? "";

export function mountStartPage(options: StartPageOptions): StartPage {
  const { all, palettesOf, covers } = options;
  const byId = new Map(all.map((stamp) => [stamp.id, stamp]));
  const root = document.createElement("main");
  root.id = "start-page";
  root.hidden = true;
  root.setAttribute("aria-label", "Start");
  document.getElementById("camera-root")!.before(root);
  /** One for each build, in the palette the library shows it in. */
  let builds: Stamp[] | null = null;
  const eachBuild = () => (builds ??= all.filter((stamp) => {
    const palettes = palettesOf(stamp);
    return stamp === (palettes.find((palette) => covers.has(palette.id)) ?? palettes[0]);
  }));
  /** The same all day, so what was seen this morning is still there. */
  const today = Math.floor(Date.now() / 86_400_000);

  const card = (stamp: Stamp, more = "") =>
    `<button type="button" class="start-card${more}" data-open="${esc(stamp.id)}" title="${esc(stamp.name)}"><span class="start-pic"${backdropAttrs(stamp)}><img class="${outlineOf(stamp)}" src="${esc(pictureOf(stamp))}" alt="" loading="lazy" decoding="async"></span><span class="start-name">${esc(stamp.name)}</span><span class="start-from">${esc(saidOf(stamp))}</span></button>`;
  const row = (title: string, stamps: Stamp[], extra = "") =>
    stamps.length ? `<section class="start-row" aria-label="${esc(title)}"><h2>${esc(title)}${extra}</h2><div class="start-cards">${stamps.slice(0, ROW).map((stamp) => card(stamp)).join("")}</div></section>` : "";

  function html(): string {
    const recent = options.recent();
    const favorites = options.favorites();
    const seen = new Set([...recent, ...favorites].map(({ id }) => id));
    const photographed = eachBuild().filter(({ id, photos }) => photos && !seen.has(id));
    const fromGame = photographed.length >= 4;
    const [pick, ...looks] = pickSome(fromGame ? photographed : eachBuild(), ROW + 1, today);
    const hero = recent[0] ?? pick;
    const builtCount = options.builds();
    const count = `${all.length.toLocaleString("en")} stamps${builtCount < all.length ? ` of ${builtCount.toLocaleString("en")} different builds` : ""}`;
    return `
      <header class="start-head"><div><h1>Stamp Book</h1><p>${count}</p></div>
        <div class="start-acts"><button type="button" class="start-library" data-library-file title="Save your whole library as one file, or open one" aria-label="Library file">${icon("archive", 18)}<span>Library file</span></button>
        <button type="button" class="start-surprise" data-surprise title="Open any build">${icon("sparkles", 18)}<span>Surprise me</span></button></div></header>
      ${hero ? `<section class="start-hero" aria-label="${recent.length ? "Last opened" : "Today's build"}">${card(hero, " start-big")}<div class="start-beside"><h2>${recent.length ? "Pick up where you left off" : "Today's build"}</h2><p class="start-hero-name">${esc(hero.name)}</p><p>${esc([saidOf(hero), hero.size].filter(Boolean).join(" · "))}</p><button type="button" class="start-open" data-open="${esc(hero.id)}">Open</button></div></section>` : ""}
      ${row("Opened lately", recent.slice(1))}
      ${row("Favorites", favorites, favorites.length ? `<button type="button" class="link" data-favorites>See all ${favorites.length}</button>` : "")}
      ${row(fromGame ? "Photos from the game" : "Have a look", looks)}
      ${row("New in the library", newest(eachBuild(), ROW))}`;
  }

  function surprise(): void {
    const builds = eachBuild();
    if (builds.length) options.open(builds[Math.floor(Math.random() * builds.length)]);
  }

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("button");
    if (!button) return;
    const stamp = button.dataset.open ? byId.get(button.dataset.open) : undefined;
    if (stamp) options.open(stamp, button.closest(".start-card, .start-hero")!.querySelector("img"));
    else if (button.matches("[data-surprise]")) surprise();
    else if (button.matches("[data-favorites]")) options.openFavorites();
    else if (button.matches("[data-library-file]")) options.libraryFile();
  });

  // A picture drawn anew can have another name than the list has: show the build's small one, or its first.
  root.addEventListener("error", (event) => {
    const img = event.target as HTMLImageElement;
    const stamp = byId.get(img.closest<HTMLElement>("[data-open]")?.dataset.open ?? "");
    const next = [stamp?.previews[0], stamp?.thumb].find((src) => src && !img.dataset.tried?.split(" ").includes(src) && src !== img.getAttribute("src"));
    if (!next) return;
    img.dataset.tried = `${img.dataset.tried ?? ""} ${next}`;
    img.src = next;
  }, true);
  // On a phone the corner buttons lie over the page: they go once it is scrolled under them.
  root.addEventListener("scroll", () => document.documentElement.toggleAttribute("data-scrolled", root.scrollTop > 24), { passive: true });

  let drawn = "";
  /** Asked for, also while it still fades. */
  let shown = false;
  return {
    show(on) {
      if (on) {
        const next = html();
        if (next !== drawn) root.innerHTML = drawn = next;
      }
      if (on === shown) return;
      shown = on;
      const hero = root.querySelector<HTMLElement>(".start-big");
      // Before the 3D view makes way for the page: its build goes back to its picture.
      if (on) {
        root.hidden = false;
        if (hero) returnTo(hero.dataset.open!, hero.querySelector("img"));
      }
      fadePage(root, on, () => (root.hidden = !on));
      document.documentElement.toggleAttribute("data-start", on);
    },
    surprise,
  };
}
