/**
 * Loads grid thumbnails a few at a time, only while they are on screen.
 *
 * Native lazy loading starts hundreds of requests at once when a big grid
 * scrolls; over HTTP/1.1 (6 connections per host) that queues the schematic
 * the user just clicked behind them. Capping in-flight thumbnails keeps
 * connections free, and tiles scrolled away before they start are dropped.
 */
export type ThumbLoader = {
  /** Start watching every img[data-src] under root (call after the grid is rebuilt). */
  watch: (root: ParentNode) => void;
  /** True once this picture has loaded, so a rebuilt tile can show it at once instead of queueing. */
  loaded: (src: string) => boolean;
  /** Load one picture at once, ahead of the queue; settles when it can be drawn, or has failed. */
  show: (img: HTMLImageElement) => Promise<void>;
  inFlight: () => number;
  queued: () => number;
};

export function createThumbLoader(maxInFlight = 3, rootMargin = "120px"): ThumbLoader {
  const queue = new Set<HTMLImageElement>();
  const done = new Set<string>();
  let active = 0;
  let generation = 0;

  function pump(): void {
    while (active < maxInFlight && queue.size) {
      const img = queue.values().next().value as HTMLImageElement;
      queue.delete(img);
      const src = img.dataset.src;
      if (!src || !img.isConnected) continue;
      delete img.dataset.src;
      observer.unobserve(img);
      active++;
      const gen = generation;
      const finish = (event: Event) => {
        img.removeEventListener("load", finish);
        img.removeEventListener("error", finish);
        if (event.type === "load") done.add(src);
        // A grid rebuild resets the counter; ignore completions from the old grid.
        if (gen === generation) active = Math.max(0, active - 1);
        pump();
      };
      img.addEventListener("load", finish);
      img.addEventListener("error", finish);
      img.src = src;
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const img = entry.target as HTMLImageElement;
        if (entry.isIntersecting) queue.add(img);
        else queue.delete(img);
      }
      pump();
    },
    { rootMargin },
  );

  return {
    watch(root) {
      generation++;
      active = 0;
      queue.clear();
      observer.disconnect();
      root.querySelectorAll<HTMLImageElement>("img[data-src]").forEach((img) => observer.observe(img));
    },
    loaded: (src) => done.has(src),
    async show(img) {
      const src = img.dataset.src ?? img.getAttribute("src");
      if (!src) return;
      delete img.dataset.src;
      img.src = src;
      await img.decode().then(() => done.add(src), () => {});
    },
    inFlight: () => active,
    queued: () => queue.size,
  };
}
