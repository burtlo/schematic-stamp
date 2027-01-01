import { icon } from "../icons/icons";
import { blockToolsHtml } from "./blockTools";
import { searchBlocks, type SwapBlock } from "../viewer/blockSwap";
import { findPalette, MAX_MIX, MAX_SIZE, newTexture, PATTERNS, putPalette, readDeleted, readPalettes, shares, textureCells, toPalette, withPalette, writeDeleted, writePalettes, type PaletteOffer, type Pattern, type SavedPalette, type Texture } from "../viewer/texture";

/** One kind of block in the open stamp that others can be mixed into. */
export type DesignItem = {
  id: string;
  /** What it is shown as, after any swap. */
  shown: { id: string; name: string };
  count: number;
  /** How many touch a piston and stay as built. */
  held: number;
  /** A row, a floor or a low wall: gradients run along it, not up it. */
  flat: boolean;
  texture: Texture | null;
  warnings: string[];
  /** Floors of the house that have their own block or texture here. */
  floors?: string[];
};

export type DesignInfo = {
  stampId: string;
  /** Palettes for the whole build, and the one it has; null where it takes none. */
  whole: { palettes: { id: string; name: string; blocks: string[] }[]; on: string | null } | null;
  items: DesignItem[];
  /** Blocks that take the place of this one neatly, and every other block that can stand there. */
  mixable: (id: string) => SwapBlock[];
  otherShapes: (id: string) => SwapBlock[];
  /** Palettes for this block, someone's own first. */
  palettes: (id: string, saved: SavedPalette[]) => PaletteOffer[];
  blockName: (id: string) => string;
};

export type DesignPanel = {
  update: (info: DesignInfo | null) => void;
  /** Work on one of the stamp's own blocks, if it can be textured. */
  choose: (id: string) => void;
  /** Swap the block being textured for another. */
  swap: () => void;
};

export type DesignPanelOptions = {
  iconHtml: (blockId: string) => string;
  /** The icon of a block in a gradient, which shows only a slice of it. */
  sliceHtml: (blockId: string) => string;
  /** Called each time the blocks were drawn, to filter them. */
  onBlocksDrawn: () => void;
  /** Called with whether the open stamp has anything to texture. */
  onTexturable: (some: boolean) => void;
  /** Mix blocks into one of the stamp's own, or stop with null. */
  onTexture: (id: string, texture: Texture | null) => void;
  /** Put a palette on the whole build; the one it has comes off. */
  onDress: (id: string) => void;
  /** Choose another block to stand in place of one of the stamp's own. */
  onSwap: (own: string, shown: string) => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
/** Cells along each side of a pattern's picture. */
const PICTURE = 30;
const MAX_WEIGHT = 10;
/** Palettes of each group shown before asking for more, and how many of the next show faded. */
const FEW = 4;
const PEEK = 2;
/** Blocks of other shapes found at a time. */
const MAX_OTHERS = 60;

/** Where the parts of the Design tab go: the block being textured, what is mixed into it, and the palettes to choose from. */
export type DesignPlaces = { blocks: HTMLElement; mix: HTMLElement; palettes: HTMLElement };

/** The Design tab: choose a block, a palette to mix into it and the pattern that places it. */
export function mountDesignPanel(places: DesignPlaces, { iconHtml, sliceHtml, onBlocksDrawn, onTexturable, onTexture, onDress, onSwap }: DesignPanelOptions): DesignPanel {
  const roots = [places.blocks, places.mix, places.palettes];
  places.blocks.innerHTML = `
    <h3>Block to texture</h3>
    ${blockToolsHtml()}
    <ol id="hud-design-blocks" role="radiogroup" aria-label="Block to texture"></ol>
    <p class="meta design-hint" hidden>Nothing in this build can be textured.</p>`;
  places.palettes.innerHTML = `
    <div class="design-groups design-whole"></div>
    <h3 class="design-one"></h3>
    <p class="meta design-forgot" role="status" hidden></p>
    <div class="design-groups design-each"></div>
    <button type="button" class="design-back" hidden></button>`;
  places.mix.innerHTML = `
    <section aria-label="Blocks in the mix">
      <p class="meta design-start"></p>
      <div class="design-mix"></div>
      <div class="design-actions">
        <button type="button" class="design-add" aria-expanded="false">Add a block</button>
        <button type="button" class="design-keep" aria-expanded="false">Save as palette</button>
      </div>
      <div class="design-find" hidden>
        <input type="search" class="design-search" placeholder="Find a block to mix in…" aria-label="Find a block to mix in" autocomplete="off" spellcheck="false">
        <div class="design-found"></div>
      </div>
      <form class="design-name" hidden>
        <input type="text" maxlength="40" placeholder="Name this palette" aria-label="Name this palette" autocomplete="off" spellcheck="false" required>
        <button type="submit">Save</button>
        <button type="button" class="design-cancel">Cancel</button>
      </form>
      <div class="swap-warning" role="status"></div>
    </section>
    <section class="design-pattern" aria-label="Pattern">
      <h3>Pattern<button type="button" class="design-shuffle" title="Same pattern, arranged another way">Shuffle</button></h3>
      <div class="design-patterns" role="group" aria-label="Patterns">${Object.entries(PATTERNS)
        .map(([id, name]) => `<button type="button" data-pattern="${id}" aria-pressed="false"><canvas width="${PICTURE}" height="${PICTURE}" aria-hidden="true"></canvas><span>${name}</span></button>`)
        .join("")}</div>
      <label class="design-slider"><span>Size</span><input type="range" data-set="size" min="1" max="${MAX_SIZE}" step="1"></label>
      <label class="design-slider"><span>Rough edges</span><input type="range" data-set="grit" min="0" max="1" step="0.05"></label>
      <button type="button" class="design-remove">Remove texture</button>
    </section>`;
  const maybe = <T extends HTMLElement>(selector: string): T | null => {
    for (const root of roots) {
      const found = root.querySelector<T>(selector);
      if (found) return found;
    }
    return null;
  };
  const $ = <T extends HTMLElement>(selector: string) => maybe<T>(selector)!;
  const listen = <K extends "click" | "input">(kind: K, run: (event: HTMLElementEventMap[K]) => void) => roots.forEach((root) => root.addEventListener(kind, run));
  const find = $(".design-find");
  const search = $<HTMLInputElement>(".design-find input");
  const addButton = $<HTMLButtonElement>(".design-add");
  let info: DesignInfo | null = null;
  let source = "";
  /** The groups of palettes shown in full. */
  const openGroups = new Set<string>();
  let saved = readPalettes();
  let deleted = readDeleted();
  let forgotten: { saved: SavedPalette[]; deleted: string[] } | null = null;
  const keepButton = $<HTMLButtonElement>(".design-keep");
  const nameForm = $<HTMLFormElement>(".design-name");
  const nameInput = $<HTMLInputElement>(".design-name input");
  const offersFor = (own: DesignItem) => info!.palettes(own.shown.id, saved).filter((offer) => !deleted.includes(offer.id));
  /** The palette in use: the one with these blocks, in these amounts if there are several. */
  function offerOn(own: DesignItem, offers: PaletteOffer[]): PaletteOffer | undefined {
    const mix = own.texture?.mix ?? [];
    const same = offers.filter((offer) => mix.length && offer.blocks.join() === mix.map(({ id }) => id).join());
    return same.find((offer) => offer.base === own.texture!.base && offer.weights?.join() === mix.map(({ weight }) => weight).join()) ?? same[0];
  }
  /** What the mix rows were drawn for; dragging a slider changes only their numbers. */
  let drawnMix = "";

  const item = () => info?.items.find((other) => other.id === source) ?? info?.items[0];

  /** Take a change on at once: the build is drawn later, and saving or the next change must not start from the old texture. */
  function apply(own: DesignItem, texture: Texture | null): void {
    const ids = (from: Texture | null) => from?.mix.map(({ id }) => id).join();
    const same = ids(own.texture) === ids(texture);
    own.texture = texture;
    onTexture(own.id, texture);
    if (same) return;
    render();
    renderFind();
  }

  function set(change: Partial<Texture>): void {
    const own = item();
    if (own) apply(own, { ...(own.texture ?? newTexture()), ...change });
  }

  function renderBlocks(): void {
    const own = item();
    $("#hud-design-blocks").innerHTML = (info?.items ?? [])
      .map(({ id, shown, count, texture, floors }) =>
        `<li class="${id === own?.id ? "picked" : ""}" data-design-block="${esc(id)}" data-shown="${esc(shown.id)}" role="radio" tabindex="0" aria-checked="${id === own?.id}" aria-label="${esc(shown.name)}">${iconHtml(shown.id)}<span class="count">${count}</span><span class="item-name">${esc(shown.name)}${shown.id === id ? "" : `<small class="was">was ${esc(info!.blockName(id))}</small>`}${floors?.length ? `<small class="was">different on ${esc(floors.join(", "))}</small>` : ""}</span>${texture ? `<span class="design-mark">textured</span>` : ""}<button type="button" class="design-swap" data-design-swap="${esc(id)}" title="Swap ${esc(shown.name)} for another block" aria-label="Swap ${esc(shown.name)}">${icon("swap", 16)}</button></li>`)
      .join("");
    onBlocksDrawn();
  }

  function renderPalettes(own: DesignItem): void {
    const offers = offersFor(own);
    const on = offerOn(own, offers);
    const face = ({ name, blocks, gradient, combination }: Pick<PaletteOffer, "name" | "blocks" | "gradient" | "combination">) => {
      const strip = gradient || combination;
      const icons = strip ? blocks.map(sliceHtml) : blocks.length <= 4 ? blocks.map(iconHtml) : [...blocks.slice(0, 3).map(iconHtml), `<small>+${blocks.length - 3}</small>`];
      const picture = strip ? `<span class="design-strip">${icons.map((icon) => `<span>${icon}</span>`).join("")}</span>` : `<span class="design-icons">${icons.join("")}</span>`;
      return `${picture}<span>${esc(name)}</span>`;
    };
    const tile = (offer: PaletteOffer) => {
      const { id, name } = offer;
      return `<span class="design-own"><button type="button" data-palette="${esc(id)}" aria-pressed="${offer === on}">${face(offer)}</button><button type="button" data-forget="${esc(id)}" title="Delete ${esc(name)}" aria-label="Delete ${esc(name)}">×</button></span>`;
    };
    const group = <T extends Pick<PaletteOffer, "id" | "name" | "blocks">>(key: string, title: string, all: T[], on: T | undefined, tile: (offer: T) => string) => {
      if (!all.length) return "";
      const whole = key === "own" || all.length <= FEW;
      const open = whole || openGroups.has(key);
      // The palette in use is always one of the few.
      const few = on && all.indexOf(on) >= FEW ? [...all.slice(0, FEW - 1), on] : all.slice(0, FEW);
      const shown = open ? all : few;
      const next = all.filter((offer) => !shown.includes(offer)).slice(0, PEEK);
      const pill = (text: string) => `<button type="button" class="design-more" data-group="${key}" aria-expanded="${open}" aria-label="${title}: ${text}"><span>${text}</span></button>`;
      const more = whole ? "" : open
        ? `<div class="design-fewer">${pill("Show fewer")}</div>`
        : `<div class="design-peek"><div class="design-palettes" aria-hidden="true">${next.map((offer) => `<span class="design-ghost">${face({ combination: key === "whole" || undefined, ...offer })}</span>`).join("")}</div>${pill(`${all.length - shown.length} more`)}</div>`;
      return `<section><h4>${title}</h4><div class="design-palettes" role="group" aria-label="${title}">${shown.map(tile).join("")}</div>${more}</section>`;
    };
    const each = (key: string, title: string, all: PaletteOffer[]) => group(key, title, all, on, tile);
    const { palettes: whole, on: worn } = info!.whole ?? { palettes: [], on: null };
    const dress = ({ id, name, blocks }: (typeof whole)[number]) =>
      `<button type="button" data-dress="${esc(id)}" aria-pressed="${id === worn}" title="${id === worn ? `Take ${esc(name)} off` : `Put ${esc(name)} on the whole build`}">${face({ name, blocks, combination: true })}</button>`;
    $(".design-whole").innerHTML = group("whole", "Whole build", whole, whole.find(({ id }) => id === worn), dress);
    $(".design-one").hidden = !whole.length;
    $(".design-one").textContent = `Mix into ${own.shown.name}`;
    $(".design-each").innerHTML =
      each("own", "Yours", offers.filter((offer) => offer.saved)) +
      each("colors", "Color gradients", offers.filter((offer) => offer.gradient)) +
      each("combinations", "Color combinations", offers.filter((offer) => offer.combination)) +
      each("materials", "Materials", offers.filter((offer) => !offer.saved && !offer.gradient && !offer.combination));
    const back = $(".design-back");
    back.hidden = !deleted.length;
    back.textContent = `Bring back ${deleted.length} deleted ${deleted.length === 1 ? "palette" : "palettes"}`;
  }

  function openName(open: boolean): void {
    nameForm.hidden = !open;
    keepButton.hidden = open || !item()?.texture;
    keepButton.setAttribute("aria-expanded", String(open));
    if (!open) return;
    const own = item()!;
    const on = offerOn(own, offersFor(own));
    nameInput.value = on?.saved ? on.name : "";
    labelSave();
    nameInput.focus({ preventScroll: true });
    nameInput.select();
    nameForm.scrollIntoView({ block: "nearest" });
  }

  function labelSave(): void {
    nameForm.querySelector("[type=submit]")!.textContent = findPalette(saved, nameInput.value.trim()) ? "Replace" : "Save";
  }

  function setSaved(next: SavedPalette[], gone = deleted): void {
    saved = next;
    deleted = gone;
    writePalettes(saved);
    writeDeleted(deleted);
    render();
  }

  function sayForgot(name: string): void {
    const line = $(".design-forgot");
    line.hidden = !name;
    line.innerHTML = name ? `Deleted ${esc(name)}. <button type="button" class="design-undo">Undo</button>` : "";
  }

  function renderMix(own: DesignItem): void {
    const box = $(".design-mix");
    const texture = own.texture;
    box.hidden = !texture;
    if (!texture) {
      drawnMix = box.innerHTML = "";
      return;
    }
    const rows = [{ id: own.shown.id, weight: texture.base }, ...texture.mix];
    const key = rows.map(({ id }) => id).join();
    if (key !== drawnMix || !box.childElementCount) {
      drawnMix = key;
      box.innerHTML = rows
        .map(({ id }, i) => {
          // A block with its own place further along in a gradient has its row there.
          if (!i && !texture.base && texture.mix.some((row) => row.id === id)) return "";
          const name = i ? info!.blockName(id) : own.shown.name;
          return `<div class="design-row">${iconHtml(id)}<label><span>${esc(name)}</span><input type="range" data-weight="${i}" min="0" max="${MAX_WEIGHT}" step="0.5" aria-label="How much ${esc(name)}"></label><b></b>${i ? `<button type="button" data-drop="${i}" title="Take out ${esc(name)}" aria-label="Take out ${esc(name)}">×</button>` : "<span></span>"}</div>`;
        })
        .join("");
    }
    const percent = shares(texture);
    box.querySelectorAll<HTMLInputElement>("[data-weight]").forEach((slider) => {
      const i = Number(slider.dataset.weight);
      if (slider !== document.activeElement) slider.value = String(rows[i].weight);
      slider.closest(".design-row")!.querySelector("b")!.textContent = `${percent[i]}%`;
    });
  }

  function renderPatterns(texture: Texture): void {
    const cells = Array.from({ length: PICTURE * PICTURE }, (_, i) => i);
    places.mix.querySelectorAll<HTMLButtonElement>("[data-pattern]").forEach((button) => {
      const pattern = button.dataset.pattern as Pattern;
      button.setAttribute("aria-pressed", String(pattern === texture.pattern));
      const which = textureCells(cells, PICTURE, 1, { ...texture, pattern });
      const context = button.querySelector("canvas")!.getContext("2d")!;
      const picture = context.createImageData(PICTURE, PICTURE);
      which.forEach((n, i) => {
        // The first cells are the lowest, and a picture starts at the top.
        const at = ((PICTURE - 1 - Math.floor(i / PICTURE)) * PICTURE + (i % PICTURE)) * 4;
        picture.data.fill(70 + Math.round((170 * n) / Math.max(1, texture.mix.length)), at, at + 3);
        picture.data[at + 3] = 255;
      });
      context.putImageData(picture, 0, 0);
    });
    for (const key of ["size", "grit"] as const) {
      const slider = $<HTMLInputElement>(`[data-set="${key}"]`);
      if (slider !== document.activeElement) slider.value = String(texture[key]);
    }
    $<HTMLInputElement>('[data-set="size"]').disabled = texture.pattern === "speckle";
    $<HTMLInputElement>('[data-set="grit"]').disabled = texture.pattern === "speckle";
  }

  function renderFind(): void {
    const own = item();
    if (find.hidden || !own || !info) return;
    const used = new Set([own.shown.id, ...(own.texture?.mix.map(({ id }) => id) ?? [])]);
    const text = search.value.trim();
    const free = (blocks: SwapBlock[]) => searchBlocks(blocks.filter((block) => !used.has(block.id)), text);
    const fits = free(info.mixable(own.shown.id));
    // Other shapes are many, so they wait for a word to look for, unless there is nothing else.
    const others = text || !fits.length ? free(info.otherShapes(own.shown.id)).slice(0, MAX_OTHERS) : [];
    const tiles = (blocks: SwapBlock[]) =>
      `<div class="swap-grid">${blocks.map((block) => `<button type="button" class="swap-tile" data-add="${esc(block.id)}" title="${esc(block.name)}">${iconHtml(block.id)}<span>${esc(block.name)}</span></button>`).join("")}</div>`;
    find.querySelector(".design-found")!.innerHTML =
      (fits.length ? tiles(fits) : "") + (others.length ? `<h4>Other shapes</h4>${tiles(others)}` : "") ||
      `<p class="meta">No block matches “${esc(text)}”.</p>`;
  }

  function openFind(open: boolean): void {
    find.hidden = !open;
    addButton.setAttribute("aria-expanded", String(open));
    addButton.textContent = open ? "Done adding" : "Add a block";
    if (!open) return;
    search.value = "";
    renderFind();
    search.focus({ preventScroll: true });
    find.scrollIntoView({ block: "nearest" });
  }

  function render(): void {
    const focused = roots.some((root) => root.contains(document.activeElement)) ? { ...(document.activeElement as HTMLElement).dataset } : {};
    draw();
    // Blocks and palettes were drawn again: keep the keyboard where it was.
    const again = focused.designSwap ? `[data-design-swap="${CSS.escape(focused.designSwap)}"]` : focused.designBlock ? `[data-design-block="${CSS.escape(focused.designBlock)}"]` : focused.dress ? `[data-dress="${CSS.escape(focused.dress)}"]` : focused.palette ? `[data-palette="${CSS.escape(focused.palette)}"]` : "";
    if (again) maybe(again)?.focus({ preventScroll: true });
  }

  function draw(): void {
    renderBlocks();
    const own = item();
    if (info) onTexturable(Boolean(own));
    $(".design-hint").hidden = !info || Boolean(own);
    $(".block-tools").hidden = !own;
    $(".design-pattern").hidden = !own?.texture;
    if (!own) return;
    const start = $(".design-start");
    start.hidden = Boolean(own.texture);
    start.textContent = `Choose a palette on the left for ${own.shown.name}, or add blocks one by one.`;
    renderPalettes(own);
    renderMix(own);
    if (own.texture) renderPatterns(own.texture);
    addButton.hidden = (own.texture?.mix.length ?? 0) >= MAX_MIX;
    if (addButton.hidden) openFind(false);
    if (!own.texture) nameForm.hidden = true;
    keepButton.hidden = !own.texture || !nameForm.hidden;
    $(".swap-warning").innerHTML = [
      ...own.warnings,
      own.texture && own.held ? `${own.held} touching a piston stay${own.held === 1 ? "s" : ""} as built.` : "",
    ].filter(Boolean).map((text) => `<p>${esc(text)}</p>`).join("");
  }

  function choose(id: string): void {
    if (id === item()?.id || !info?.items.some((other) => other.id === id)) return;
    source = id;
    openFind(false);
    openName(false);
    render();
    maybe('[data-design-block].picked')?.scrollIntoView({ block: "nearest" });
  }

  function swap(own = item()): void {
    if (!own) return;
    choose(own.id);
    onSwap(own.id, own.shown.id);
  }

  listen("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("button, li");
    const own = item();
    if (!button || !own) return;
    const { designBlock, designSwap, palette, pattern, drop, add, forget, group, dress } = button.dataset;
    const texture = own.texture ?? newTexture();
    if (designSwap) swap(info?.items.find((other) => other.id === designSwap));
    else if (designBlock) choose(designBlock);
    else if (dress) onDress(dress);
    else if (palette) {
      const offer = offersFor(own).find((other) => other.id === palette)!;
      // A gradient shows best from top to bottom, and it or a combination along a flat build in clean steps, until another pattern is chosen.
      const start: Partial<Texture> = own.flat ? { pattern: "along", grit: 0 } : offer.gradient ? { pattern: "rise" } : {};
      apply(own, withPalette(own.texture || !(offer.gradient || offer.combination) ? texture : { ...texture, ...start }, offer));
    }
    else if (pattern) set({ pattern: pattern as Pattern });
    else if (drop) {
      const mix = texture.mix.filter((_, i) => i !== Number(drop) - 1);
      apply(own, mix.length ? { ...texture, mix } : null);
    } else if (add) set({ mix: [...texture.mix, { id: add, weight: 2 }] });
    else if (forget) {
      const offer = offersFor(own).find((other) => other.id === forget)!;
      forgotten = { saved, deleted };
      sayForgot(offer.name);
      if (offer.saved) setSaved(saved.filter((other) => other.name !== offer.name));
      else setSaved(saved, [...deleted, offer.id]);
    } else if (button.matches(".design-undo")) {
      sayForgot("");
      if (forgotten) setSaved(forgotten.saved, forgotten.deleted);
      forgotten = null;
    } else if (button === keepButton) openName(true);
    else if (button.matches(".design-cancel")) openName(false);
    else if (button === addButton) openFind(find.hidden);
    else if (button.matches(".design-back")) {
      sayForgot("");
      setSaved(saved, []);
    } else if (group) {
      if (!openGroups.delete(group)) openGroups.add(group);
      renderPalettes(own);
      maybe(`[data-group="${group}"]`)?.focus({ preventScroll: true });
    }
    else if (button.matches(".design-shuffle")) set({ seed: texture.seed + 1 });
    else if (button.matches(".design-remove")) apply(own, null);
  });
  $("#hud-design-blocks").addEventListener("keydown", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("li");
    if (!row || (event.target as HTMLElement).closest("button") || (event.key !== " " && event.key !== "Enter")) return;
    event.preventDefault();
    choose(row.dataset.designBlock!);
  });
  listen("input", (event) => {
    const input = event.target as HTMLInputElement;
    const texture = item()?.texture;
    if (input === search) renderFind();
    else if (input === nameInput) labelSave();
    else if (!texture) return;
    else if (input.dataset.set) set({ [input.dataset.set]: Number(input.value) });
    else if (input.dataset.weight) {
      const at = Number(input.dataset.weight);
      const weight = Number(input.value);
      set(at ? { mix: texture.mix.map((row, i) => (i === at - 1 ? { ...row, weight } : row)) } : { base: weight });
    }
  });
  nameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const own = item();
    const name = nameInput.value.trim();
    if (!own?.texture || !name) return;
    sayForgot("");
    nameForm.hidden = true;
    setSaved(putPalette(saved, toPalette(name, own.shown.id, own.texture)));
    keepButton.focus({ preventScroll: true });
    maybe(`[data-palette="${CSS.escape(`own:${name}`)}"]`)?.scrollIntoView({ block: "nearest" });
  });
  nameForm.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    openName(false);
    keepButton.focus({ preventScroll: true });
  });
  find.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      openFind(false);
      addButton.focus({ preventScroll: true });
    } else if (event.key === "Enter" && event.target === search && search.value.trim()) {
      event.preventDefault();
      find.querySelector<HTMLButtonElement>("[data-add]")?.click();
    }
  });

  return {
    update(next) {
      if (next?.stampId !== info?.stampId) {
        source = "";
        find.hidden = true;
        openFind(false);
        nameForm.hidden = true;
        sayForgot("");
      }
      const mixBefore = item()?.texture?.mix.map(({ id }) => id).join();
      const hadIcons = Boolean(maybe(".design-row :is(.item-sprite, .list-picture)"));
      info = next;
      if (!hadIcons) drawnMix = "";
      render();
      if (mixBefore !== item()?.texture?.mix.map(({ id }) => id).join()) renderFind();
    },
    choose,
    swap: () => swap(),
  };
}
