export const ITEM_ICON_DISPLAY = 64;

export type ItemAtlas = {
  cell: number;
  atlas: string;
  width: number;
  height: number;
  icons: Record<string, [number, number]>;
};

export async function loadItemAtlas(): Promise<ItemAtlas | null> {
  const res = await fetch("/mc-assets/items.json");
  if (!res.ok) return null;
  return (await res.json()) as ItemAtlas;
}

export function loadItemSheet(src = "/mc-assets/items.png"): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

/** Read the pictures again after an export: a new address, so that the old sheet isn't shown at the new places. */
export async function reloadItems(): Promise<[ItemAtlas | null, HTMLImageElement]> {
  const src = `/mc-assets/items.png?${Date.now()}`;
  const loaded = await Promise.all([loadItemAtlas(), loadItemSheet(src)]);
  document.documentElement.style.setProperty("--item-sheet", `url("${src}")`);
  return loaded;
}

/** An icon as a plain element showing its part of the sheet, for long lists where a canvas each would be heavy. */
export function itemSpriteHtml(atlas: ItemAtlas | null, itemId: string): string {
  const pos = itemIconCell(atlas, itemId);
  if (!atlas || !pos) return `<span class="item-icon item-icon-missing"></span>`;
  const { cell, width, height } = atlas;
  const at = (offset: number, size: number) => (size > cell ? (offset / (size - cell)) * 100 : 0);
  return `<span class="item-icon item-sprite" style="background-size:${(width / cell) * 100}% ${(height / cell) * 100}%;background-position:${at(pos[0], width)}% ${at(pos[1], height)}%"></span>`;
}

export function itemIconCell(atlas: ItemAtlas | null, itemId: string): [number, number] | null {
  if (!atlas) return null;
  const pos = atlas.icons[itemId];
  return pos ? [pos[0], pos[1]] : null;
}

export function paintItemIcon(
  canvas: HTMLCanvasElement,
  sheet: HTMLImageElement,
  atlas: ItemAtlas,
  itemId: string,
): boolean {
  const pos = itemIconCell(atlas, itemId);
  if (!pos) return false;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const dest = Math.max(1, Math.round(ITEM_ICON_DISPLAY * dpr));
  canvas.style.width = `${ITEM_ICON_DISPLAY}px`;
  canvas.style.height = `${ITEM_ICON_DISPLAY}px`;
  if (canvas.width !== dest) canvas.width = dest;
  if (canvas.height !== dest) canvas.height = dest;
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return false;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, dest, dest);
  ctx.drawImage(sheet, pos[0], pos[1], atlas.cell, atlas.cell, 0, 0, dest, dest);
  return true;
}
