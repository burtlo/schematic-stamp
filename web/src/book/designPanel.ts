import { searchBlocks, type SwapBlock } from "../viewer/blockSwap";
import { MAX_MIX, MAX_SIZE, newTexture, PATTERNS, shares, textureCells, withPalette, type PaletteOffer, type Pattern, type Texture } from "../viewer/texture";

/** One kind of block in the open stamp that others can be mixed into. */
export type DesignItem = {
  id: string;
  /** What it is shown as, after any swap. */
  shown: { id: string; name: string };
  count: number;
  /** How many touch a piston and stay as built. */
  held: number;
  texture: Texture | null;
  palettes: PaletteOffer[];
  warnings: string[];
};

export type DesignInfo = {
  stampId: string;
  items: DesignItem[];
  /** Every block that can be mixed into one of the stamp's. */
  mixable: (id: string) => SwapBlock[];
  blockName: (id: string) => string;
};

export type DesignPanel = {
  update: (info: DesignInfo | null) => void;
  /** Work on one of the stamp's own blocks, if it can be textured. */
  choose: (id: string) => void;
};

export type DesignPanelOptions = {
  iconHtml: (blockId: string) => string;
  /** The list or gallery switch, shared with the Visibility tab. */
  layoutButtons: string;
  /** Mix blocks into one of the stamp's own, or stop with null. */
  onTexture: (id: string, texture: Texture | null) => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
/** Cells along each side of a pattern's picture. */
const PICTURE = 30;
const MAX_WEIGHT = 10;
/** Palettes shown before asking for more. */
const FEW = 4;

/** The Design tab: choose a block, a palette to mix into it and the pattern that places it. */
export function mountDesignPanel(root: HTMLElement, { iconHtml, layoutButtons, onTexture }: DesignPanelOptions): DesignPanel {
  root.innerHTML = `
    <div class="design-scroll">
      <section aria-label="Block to texture">
        <h3><span class="hud-slices-title">Block to texture</span>${layoutButtons}</h3>
        <ol id="hud-design-blocks" role="radiogroup" aria-label="Block to texture"></ol>
        <p class="meta design-hint">Or click one in the 3D view.</p>
      </section>
      <section class="design-palette" aria-label="Palette">
        <h3>Palette</h3>
        <div class="design-palettes" role="group" aria-label="Palettes"></div>
        <button type="button" class="design-more"></button>
        <div class="design-mix"></div>
        <button type="button" class="design-add" aria-expanded="false">Add a block</button>
        <div class="design-find" hidden>
          <input type="search" class="design-search" placeholder="Find a block to mix in…" aria-label="Find a block to mix in" autocomplete="off" spellcheck="false">
          <div class="swap-grid"></div>
        </div>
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
      </section>
    </div>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const find = $(".design-find");
  const search = $<HTMLInputElement>(".design-find input");
  const addButton = $<HTMLButtonElement>(".design-add");
  let info: DesignInfo | null = null;
  let source = "";
  let allPalettes = false;
  /** What the mix rows were drawn for; dragging a slider changes only their numbers. */
  let drawnMix = "";

  const item = () => info?.items.find((other) => other.id === source) ?? info?.items[0];

  function set(change: Partial<Texture>): void {
    const own = item();
    if (own) onTexture(own.id, { ...(own.texture ?? newTexture()), ...change });
  }

  function renderBlocks(): void {
    const own = item();
    $("#hud-design-blocks").innerHTML = (info?.items ?? [])
      .map(({ id, shown, count, texture }) =>
        `<li class="${id === own?.id ? "picked" : ""}" data-design-block="${esc(id)}" data-shown="${esc(shown.id)}" role="radio" tabindex="0" aria-checked="${id === own?.id}" aria-label="${esc(shown.name)}" title="${esc(shown.name)}, ${count}${texture ? ", textured" : ""}">${iconHtml(shown.id)}<span class="count">${count}</span><span class="item-name">${esc(shown.name)}</span>${texture ? `<span class="design-mark">textured</span>` : ""}</li>`)
      .join("");
  }

  function renderPalettes(own: DesignItem): void {
    const now = own.texture?.mix.map(({ id }) => id).join();
    const isOn = (offer: PaletteOffer) => offer.blocks.join() === now;
    const more = $(".design-more");
    more.hidden = own.palettes.length <= FEW;
    more.textContent = allPalettes ? "Fewer palettes" : `${own.palettes.length - FEW} more palettes`;
    $(".design-palettes").innerHTML = own.palettes
      .filter((offer, i) => allPalettes || i < FEW || isOn(offer))
      .map((offer) =>
        `<button type="button" data-palette="${offer.id}" aria-pressed="${isOn(offer)}"><span class="design-icons">${offer.blocks.map(iconHtml).join("")}</span><span>${esc(offer.name)}</span></button>`)
      .join("");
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
          const name = i ? info!.blockName(id) : own.shown.name;
          return `<div class="design-row">${iconHtml(id)}<label><span>${esc(name)}</span><input type="range" data-weight="${i}" min="0" max="${MAX_WEIGHT}" step="0.5" aria-label="How much ${esc(name)}"></label><b></b>${i ? `<button type="button" data-drop="${i}" title="Take out ${esc(name)}" aria-label="Take out ${esc(name)}">×</button>` : "<span></span>"}</div>`;
        })
        .join("");
    }
    const percent = shares(texture);
    box.querySelectorAll<HTMLInputElement>("[data-weight]").forEach((slider, i) => {
      if (slider !== document.activeElement) slider.value = String(rows[i].weight);
      slider.closest(".design-row")!.querySelector("b")!.textContent = `${percent[i]}%`;
    });
  }

  function renderPatterns(texture: Texture): void {
    const cells = Array.from({ length: PICTURE * PICTURE }, (_, i) => i);
    root.querySelectorAll<HTMLButtonElement>("[data-pattern]").forEach((button) => {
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
    const found = searchBlocks(info.mixable(own.id).filter((block) => !used.has(block.id)), search.value.trim());
    find.querySelector(".swap-grid")!.innerHTML =
      found.map((block) => `<button type="button" class="swap-tile" data-add="${esc(block.id)}" title="${esc(block.name)}">${iconHtml(block.id)}<span>${esc(block.name)}</span></button>`).join("") ||
      `<p class="meta">No block matches “${esc(search.value.trim())}”.</p>`;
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
    const focused = root.contains(document.activeElement) ? { ...(document.activeElement as HTMLElement).dataset } : {};
    draw();
    // Blocks and palettes were drawn again: keep the keyboard where it was.
    const again = focused.designBlock ? `[data-design-block="${CSS.escape(focused.designBlock)}"]` : focused.palette ? `[data-palette="${focused.palette}"]` : "";
    if (again) root.querySelector<HTMLElement>(again)?.focus({ preventScroll: true });
  }

  function draw(): void {
    renderBlocks();
    const own = item();
    $(".design-palette").hidden = !own;
    $(".design-hint").textContent = !info ? "" : own ? "Or click one in the 3D view." : "Nothing in this build can be textured.";
    $(".design-pattern").hidden = !own?.texture;
    if (!own) return;
    renderPalettes(own);
    renderMix(own);
    if (own.texture) renderPatterns(own.texture);
    addButton.hidden = (own.texture?.mix.length ?? 0) >= MAX_MIX;
    if (addButton.hidden) openFind(false);
    $(".swap-warning").innerHTML = [
      ...own.warnings,
      own.texture && own.held ? `${own.held} touching a piston stay${own.held === 1 ? "s" : ""} as built.` : "",
    ].filter(Boolean).map((text) => `<p>${esc(text)}</p>`).join("");
  }

  function choose(id: string): void {
    if (id === item()?.id || !info?.items.some((other) => other.id === id)) return;
    source = id;
    openFind(false);
    render();
    root.querySelector('[data-design-block].picked')?.scrollIntoView({ block: "nearest" });
  }

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("button, li");
    const own = item();
    if (!button || !own) return;
    const { designBlock, palette, pattern, drop, add } = button.dataset;
    const texture = own.texture ?? newTexture();
    if (designBlock) choose(designBlock);
    else if (palette) onTexture(own.id, withPalette(texture, own.palettes.find((offer) => offer.id === palette)!));
    else if (pattern) set({ pattern: pattern as Pattern });
    else if (drop) {
      const mix = texture.mix.filter((_, i) => i !== Number(drop) - 1);
      onTexture(own.id, mix.length ? { ...texture, mix } : null);
    } else if (add) set({ mix: [...texture.mix, { id: add, weight: 2 }] });
    else if (button === addButton) openFind(find.hidden);
    else if (button.matches(".design-more")) {
      allPalettes = !allPalettes;
      renderPalettes(own);
    }
    else if (button.matches(".design-shuffle")) set({ seed: texture.seed + 1 });
    else if (button.matches(".design-remove")) onTexture(own.id, null);
  });
  $("#hud-design-blocks").addEventListener("keydown", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("li");
    if (!row || (event.key !== " " && event.key !== "Enter")) return;
    event.preventDefault();
    choose(row.dataset.designBlock!);
  });
  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    const texture = item()?.texture;
    if (input === search) renderFind();
    else if (!texture) return;
    else if (input.dataset.set) set({ [input.dataset.set]: Number(input.value) });
    else if (input.dataset.weight) {
      const at = Number(input.dataset.weight);
      const weight = Number(input.value);
      set(at ? { mix: texture.mix.map((row, i) => (i === at - 1 ? { ...row, weight } : row)) } : { base: weight });
    }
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
      }
      const mixBefore = item()?.texture?.mix.map(({ id }) => id).join();
      const hadIcons = Boolean(root.querySelector(".design-row .item-sprite"));
      info = next;
      if (!hadIcons) drawnMix = "";
      render();
      if (mixBefore !== item()?.texture?.mix.map(({ id }) => id).join()) renderFind();
    },
    choose,
  };
}
