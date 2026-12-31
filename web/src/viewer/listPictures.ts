/** The pictures of blockPicture.ts for the lists: each block's icon shows first, and turns into its picture once it is on screen. */
import type { McAssets } from "../schem/meshBuild";
import { loadModels } from "./blockModels";
import { hasPicture, wholeBlock, type BlockPictures } from "./blockPicture";
import { isPretty } from "./daylight";

/** Side of a picture: sharp at the largest size a list shows, on a dense screen too. */
const SIDE = 128;
/** Time spent drawing before the page gets its turn. */
const SLICE_MS = 6;

export type ListPictures = {
  /** The picture of a block or its item if it is drawn already, else its icon marked to be replaced. */
  html(id: string, icon: string): string;
  /** Show every block in the light that is on now. */
  refresh(): void;
  /** Draw every block anew: textures or models changed. */
  forget(): void;
};

/** How a block looks by itself, with fences, walls and panes joined on two sides; null for an item that is no block, or a crop, which starts as a sprout. */
export function usualState(assets: Pick<McAssets, "blocks" | "families">, id: string): string | null {
  const row = assets.blocks?.find(([item, block]) => item === id || block === id);
  if (!row || /^(wheat|carrots|potatoes|beetroots)$/.test(row[3])) return null;
  const [, block, , family] = row;
  const props = { ...assets.families?.[family]?.usual };
  if (/^(fence|wall|glass_pane|bars)$/.test(family)) props.east = props.west = props.east === "none" ? "low" : "true";
  const settings = Object.entries(props).map(([name, value]) => `${name}=${value}`);
  return settings.length ? `${block}[${settings.join(",")}]` : block;
}

const attribute = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

export function createListPictures(root: HTMLElement, pictures: BlockPictures, ready: () => McAssets | null): ListPictures {
  /** The pictures drawn, kept so that they never load again; null for a block that keeps its icon. */
  const drawn = new Map<string, HTMLImageElement | null>();
  const waiting = new Set<string>();
  let running = false;
  let batch = 0;
  const key = (id: string) => `${isPretty()} ${id}`;

  const show = (element: HTMLElement, url: string) => {
    let picture = element;
    if (!element.classList.contains("list-picture")) {
      picture = document.createElement("span");
      picture.className = "item-icon list-picture";
      picture.dataset.picture = element.dataset.picture;
      element.replaceWith(picture);
    }
    picture.style.backgroundImage = `url("${url}")`;
  };

  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      want(target as HTMLElement);
    }
  }, { rootMargin: "100px" });

  function want(element: HTMLElement): void {
    const id = element.dataset.picture!;
    const picture = drawn.get(key(id));
    if (picture) show(element, picture.src);
    if (picture !== undefined) return;
    waiting.add(id);
    if (!running) void run();
  }

  async function draw(id: string, assets: McAssets): Promise<void> {
    const at = key(id);
    const started = batch;
    const state = usualState(assets, id);
    if (state && hasPicture(state)) await loadModels(assets, wholeBlock(state));
    // The light or the models changed while the file was read: refresh asked for it again.
    if (at !== key(id) || started !== batch) return;
    const canvas = state ? pictures.draw(state, SIDE) : null;
    const blob = canvas && (await new Promise<Blob | null>((done) => canvas.toBlob(done)));
    const picture = blob && new Image();
    if (picture) {
      picture.src = URL.createObjectURL(blob);
      // Shown before that, it would be blank for a moment.
      await picture.decode();
    }
    if (started !== batch) return;
    drawn.set(at, picture);
    if (picture && at === key(id)) root.querySelectorAll<HTMLElement>(`[data-picture="${CSS.escape(id)}"]`).forEach((element) => show(element, picture.src));
  }

  async function run(): Promise<void> {
    running = true;
    let since = performance.now();
    while (waiting.size) {
      const assets = ready();
      if (!assets || performance.now() - since > SLICE_MS) {
        await new Promise((next) => setTimeout(next, assets ? 0 : 100));
        since = performance.now();
        if (!assets) continue;
      }
      const [id] = waiting;
      waiting.delete(id);
      await draw(id, assets).catch(console.warn);
    }
    running = false;
  }

  const watch = (within: Element) => {
    if (within.matches("[data-picture]")) seen.observe(within);
    within.querySelectorAll("[data-picture]").forEach((element) => seen.observe(element));
  };
  new MutationObserver((changes) => {
    for (const { addedNodes } of changes)
      for (const node of addedNodes) if (node instanceof Element && !node.matches(".list-picture")) watch(node);
  }).observe(root, { childList: true, subtree: true });

  function refresh(): void {
    root.querySelectorAll("[data-picture]").forEach((element) => {
      // Observing it again reports whether it is on screen.
      seen.unobserve(element);
      seen.observe(element);
    });
  }

  return {
    html(id, icon) {
      const picture = drawn.get(key(id));
      if (picture === null) return icon;
      if (picture) return `<span class="item-icon list-picture" data-picture="${attribute(id)}" style="background-image:url(${picture.src})"></span>`;
      return icon.replace(/^<\w+/, (tag) => `${tag} data-picture="${attribute(id)}"`);
    },
    refresh,
    forget() {
      batch++;
      const old = [...drawn.values()];
      drawn.clear();
      refresh();
      // The old ones stay on screen until the new ones are there.
      setTimeout(() => old.forEach((picture) => picture && URL.revokeObjectURL(picture.src)), 10_000);
    },
  };
}
