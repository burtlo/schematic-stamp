import type { ThumbLoader } from "./thumbLoader";

const FADE_MS = 260;

/** The picture a tile shows now: its own once loaded, else the one still fading out over it. */
function showing(tile: HTMLElement): HTMLImageElement | undefined {
  const all = [...tile.querySelectorAll("img")];
  return all.find((img) => img.complete && img.naturalWidth > 0);
}

/** Put `next` in the place of `tile`, with the old picture lying over the new one until that has loaded and then fading away. */
export function swapTile(tile: HTMLElement, next: HTMLElement, loader: ThumbLoader): void {
  const old = showing(tile);
  const img = next.querySelector("img")!;
  tile.replaceWith(next);
  const ready = loader.show(img);
  if (!old) return;
  const over = old.cloneNode() as HTMLImageElement;
  over.className = "picture-leaving";
  if (getComputedStyle(next).position === "static") next.style.position = "relative";
  over.style.cssText = `left:${img.offsetLeft}px;top:${img.offsetTop}px;width:${img.offsetWidth}px;height:${img.offsetHeight}px`;
  over.decoding = "sync";
  img.after(over);
  void ready.then(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    over.animate([{ opacity: 1 }, { opacity: 0 }], { duration: still ? 0 : FADE_MS, easing: "ease", fill: "forwards" }).finished.finally(() => over.remove());
  });
}
