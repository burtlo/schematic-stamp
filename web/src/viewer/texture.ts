/**
 * Mixing blocks into one kind of block so it looks less flat: a noise pattern gives every cell a value, and a
 * palette's blocks share those values out by how much of each is wanted.
 */
import { shapeOf, type SwapBlock, type SwapCatalog } from "./blockSwap";

export const PATTERNS = {
  patches: "Patches",
  speckle: "Speckle",
  veins: "Veins",
  layers: "Layers",
  chunks: "Chunks",
  rise: "From below",
} as const;
export type Pattern = keyof typeof PATTERNS;

export type Texture = {
  /** How much of the block itself stays, against the weights in `mix`. */
  base: number;
  /** Blocks mixed in, in order: in smooth patterns each borders the ones next to it. */
  mix: { id: string; weight: number }[];
  pattern: Pattern;
  /** How far the pattern's features spread, in blocks. */
  size: number;
  /** 0 to 1: how ragged the edges between blocks are. */
  grit: number;
  /** Another number gives another arrangement. */
  seed: number;
};

/** From block id to its texture. */
export type TextureChoice = Record<string, Texture>;

export const MAX_SIZE = 16;
/** Blocks one texture can mix in. */
export const MAX_MIX = 8;

export const newTexture = (): Texture => ({ base: 5, mix: [], pattern: "patches", size: 4, grit: 0.3, seed: 1 });

/** 0 to 1, the same for the same place and seed. */
function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const ease = (t: number) => t * t * (3 - 2 * t);
const mixed = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooth noise: random values at whole numbers, blended between. */
function smooth(x: number, y: number, z: number, seed: number): number {
  const [x0, y0, z0] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [tx, ty, tz] = [ease(x - x0), ease(y - y0), ease(z - z0)];
  const row = (dy: number, dz: number) => mixed(hash(x0, y0 + dy, z0 + dz, seed), hash(x0 + 1, y0 + dy, z0 + dz, seed), tx);
  return mixed(mixed(row(0, 0), row(1, 0), ty), mixed(row(0, 1), row(1, 1), ty), tz);
}

/** Smooth noise with smaller detail on top. */
const cloud = (x: number, y: number, z: number, seed: number) =>
  (smooth(x, y, z, seed) * 4 + smooth(x * 2.1, y * 2.1, z * 2.1, seed + 1) * 2 + smooth(x * 4.3, y * 4.3, z * 4.3, seed + 2)) / 7;

/** The middle of the nearest of many scattered points gives its whole surroundings one value. */
function chunk(x: number, y: number, z: number, seed: number): number {
  const [x0, y0, z0] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  let nearest = Infinity;
  let value = 0;
  for (let cy = y0 - 1; cy <= y0 + 1; cy++) {
    for (let cz = z0 - 1; cz <= z0 + 1; cz++) {
      for (let cx = x0 - 1; cx <= x0 + 1; cx++) {
        const dx = cx + hash(cx, cy, cz, seed) - x;
        const dy = cy + hash(cx, cy, cz, seed + 1) - y;
        const dz = cz + hash(cx, cy, cz, seed + 2) - z;
        const far = dx * dx + dy * dy + dz * dz;
        if (far >= nearest) continue;
        nearest = far;
        value = hash(cx, cy, cz, seed + 3);
      }
    }
  }
  return value;
}

/** Off the whole numbers, where smooth noise shows its grid. */
const at = (n: number, size: number) => (n + 0.37) / size;

const VALUE: Record<Pattern, (x: number, y: number, z: number, size: number, seed: number) => number> = {
  patches: (x, y, z, size, seed) => cloud(at(x, size), at(y, size), at(z, size), seed),
  speckle: (x, y, z, _size, seed) => hash(x, y, z, seed),
  veins: (x, y, z, size, seed) => -Math.abs(smooth(at(x, size), at(y, size), at(z, size), seed) * 0.75 + smooth(at(x, size / 2), at(y, size / 2), at(z, size / 2), seed + 1) * 0.25 - 0.5),
  layers: (x, y, z, size, seed) => smooth(0.5, at(y, size / 2) + 2 * smooth(at(x, size * 3), 0.5, at(z, size * 3), seed + 1), 0.5, seed),
  chunks: (x, y, z, size, seed) => chunk(at(x, size), at(y, size), at(z, size), seed),
  rise: (x, y, z, size, seed) => -y + size * 2 * cloud(at(x, size), at(y, size), at(z, size), seed),
};

/**
 * Which block each cell gets: 0 for the block itself, then 1 and up for `mix`. The shares hold for the cells as a
 * whole, except in chunks, which are never split.
 */
export function textureCells(cells: ArrayLike<number>, width: number, length: number, texture: Texture): Uint8Array {
  const { mix, pattern, grit, seed } = texture;
  const out = new Uint8Array(cells.length);
  const weights = [texture.base, ...mix.map((item) => item.weight)].map((weight) => Math.max(0, weight));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!cells.length || !total) return out;
  const size = Math.max(1, texture.size);
  const layer = width * length;
  const values = new Float64Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    values[i] = VALUE[pattern](cell % width, Math.floor(cell / layer), Math.floor(cell / width) % length, size, seed * 7919);
  }
  if (grit > 0 && pattern !== "speckle") {
    const sorted = values.slice().sort();
    // How far apart most values lie, so grit means the same in every pattern.
    const spread = sorted[Math.floor((sorted.length - 1) * 0.9)] - sorted[Math.floor((sorted.length - 1) * 0.1)];
    for (let i = 0; i < cells.length; i++) values[i] += (hash(cells[i], 0, 0, seed + 101) - 0.5) * grit * spread * 1.5;
  }
  const sorted = values.slice().sort();
  const ends: number[] = [];
  let sum = 0;
  for (const weight of weights) {
    sum += weight;
    const end = Math.round((sum / total) * sorted.length);
    ends.push(end >= sorted.length ? Infinity : sorted[end]);
  }
  for (let i = 0; i < cells.length; i++) {
    let which = 0;
    while (values[i] >= ends[which]) which++;
    out[i] = which;
  }
  return out;
}

/** Each block's share in whole percent, the block itself first. */
export function shares(texture: Texture): number[] {
  const weights = [texture.base, ...texture.mix.map((item) => item.weight)];
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => (total ? Math.round((weight / total) * 100) : 0));
}

/** Shapes that fill their whole space, so any of them can stand among the others. */
const FULL = new RegExp(`^(${[
  "solid", "grass_block", "mycelium", "concrete_powder", "packed_ice", "blue_ice", "ice", "crimson_nylium", "warped_nylium", "soul_sand", "mud",
  "lodestone", "glowstone", "sea_lantern", "shroomlight", "froglight", "redstone_lamp", "magma_block", "jack_o_lantern", "carved_pumpkin", "bulb",
  "crafting_table", "cartography_table", "fletching_table", "smithing_table", "loom", "barrel", "furnace", "jukebox", "note_block", "chiseled_bookshelf",
  "bee_nest", "beehive", "honeycomb_block", "sponge", "wet_sponge", "(brain|bubble|fire|horn|tube)_coral_block", "(brown|red)_mushroom_block", "mushroom_stem",
  "budding_amethyst", "sculk_catalyst", "reinforced_deepslate", "bedrock", "respawn_anchor", "creaking_heart", "suspicious_(sand|gravel)", "mangrove_roots",
  "(deepslate_)?redstone_ore", "redstone_block", "target", "tnt", "dispenser", "observer", "crafter", "(chiseled_|polished_|potent_)?sulfur",
].join("|")})$`);
const isFull = (block: SwapBlock | undefined) => FULL.test(shapeOf(block?.family));

/** Blocks that take the place of `shown` neatly: its own shape, or any full block for a full one. Doors and beds keep to their own kind. */
export function mixable(catalog: SwapCatalog, shown: string): SwapBlock[] {
  const source = catalog.blocks.get(shown);
  if (!source) return [];
  const all = [...catalog.blocks.values()];
  if (source.twoCells) return all.filter((block) => block.family === source.family);
  const shape = shapeOf(source.family);
  return all.filter((block) => !block.twoCells && (shapeOf(block.family) === shape || (isFull(source) && isFull(block))));
}

/** Every other block that can still stand there. */
export function otherShapes(catalog: SwapCatalog, shown: string): SwapBlock[] {
  if (catalog.blocks.get(shown)?.twoCells) return [];
  const fits = new Set(mixable(catalog, shown));
  return [...catalog.blocks.values()].filter((block) => !block.twoCells && !fits.has(block));
}

/** Blocks that look good together, from the plainest to the one that stands out most. */
export const PALETTES: { id: string; name: string; blocks: string[] }[] = [
  { id: "rough-stone", name: "Rough stone", blocks: ["stone", "andesite", "cobblestone", "tuff"] },
  { id: "mossy-stone", name: "Mossy stone", blocks: ["stone", "cobblestone", "mossy_cobblestone", "moss_block"] },
  { id: "old-bricks", name: "Old bricks", blocks: ["stone_bricks", "cracked_stone_bricks", "mossy_stone_bricks", "cobblestone"] },
  { id: "pale-rock", name: "Pale rock", blocks: ["diorite", "calcite", "polished_diorite", "andesite"] },
  { id: "deep-rock", name: "Deep rock", blocks: ["deepslate", "cobbled_deepslate", "tuff", "blackstone"] },
  { id: "dark-ruin", name: "Dark ruin", blocks: ["polished_blackstone_bricks", "cracked_polished_blackstone_bricks", "blackstone", "smooth_basalt"] },
  { id: "earth", name: "Earth", blocks: ["dirt", "coarse_dirt", "rooted_dirt", "packed_mud"] },
  { id: "meadow", name: "Meadow", blocks: ["grass_block", "moss_block", "podzol", "coarse_dirt"] },
  { id: "desert", name: "Desert", blocks: ["sandstone", "smooth_sandstone", "cut_sandstone", "end_stone_bricks"] },
  { id: "warm-clay", name: "Warm clay", blocks: ["terracotta", "granite", "brown_terracotta", "packed_mud"] },
  { id: "aged-brick", name: "Aged brick", blocks: ["bricks", "granite", "terracotta", "mud_bricks"] },
  { id: "worn-wood", name: "Worn wood", blocks: ["spruce_planks", "stripped_spruce_wood", "dark_oak_planks", "oak_planks"] },
  { id: "frost", name: "Frost", blocks: ["snow_block", "white_concrete", "calcite", "packed_ice"] },
  { id: "nether", name: "Nether", blocks: ["netherrack", "nether_bricks", "cracked_nether_bricks", "red_nether_bricks"] },
  { id: "carved-stone", name: "Carved stone", blocks: ["lodestone", "chiseled_stone_bricks", "stone_bricks", "smooth_stone"] },
  { id: "obsidian", name: "Obsidian", blocks: ["obsidian", "crying_obsidian", "blackstone", "polished_blackstone"] },
  { id: "end", name: "The End", blocks: ["end_stone", "end_stone_bricks", "cobblestone", "purpur_block"] },
  { id: "glow", name: "Glow", blocks: ["glowstone", "shroomlight", "ochre_froglight", "pearlescent_froglight"] },
];

/** A palette someone saved: every block in it and how much of each. */
export type SavedPalette = { name: string; blocks: { id: string; weight: number }[] };

/** The same material as stairs, a slab and so on: stone_bricks makes stone_brick_stairs. */
const inShape = (block: string, shape: string) => `${block.replace(/(brick|tile)s$/, "$1").replace(/_(planks|block)$/, "")}_${shape}`;

/** The full block a shaped one is made of: stone_brick_stairs is stone_bricks. */
function material(catalog: SwapCatalog, block: SwapBlock): string | undefined {
  const stem = block.id.replace(new RegExp(`_${shapeOf(block.family)}$`), "");
  return [stem, `${stem}s`, `${stem}_planks`, `${stem}_block`].find((id) => id !== block.id && isFull(catalog.blocks.get(id)));
}

/** `id`, or the same material in the shape of `shown`; undefined when there is no such block. */
function fitted(catalog: SwapCatalog, id: string, shown: string, fits: Set<string>): string | undefined {
  if (fits.has(id)) return id;
  const block = catalog.blocks.get(id);
  if (!block) return undefined;
  const full = isFull(block) ? id : material(catalog, block);
  if (!full) return undefined;
  const target = catalog.blocks.get(shown);
  const to = isFull(target) ? full : inShape(full, shapeOf(target?.family));
  return fits.has(to) ? to : undefined;
}

/** A palette on offer. A saved one brings its own amounts, `base` being how much of the block itself stays. */
export type PaletteOffer = { id: string; name: string; blocks: string[]; weights?: number[]; base?: number; saved?: true };

/** Someone's own palette for `shown`, in its shape where there is one. */
function savedOffer(catalog: SwapCatalog, palette: SavedPalette, shown: string, fits: Set<string>): PaletteOffer | null {
  const known = palette.blocks.filter(({ id }) => catalog.blocks.has(id));
  let rows = known.flatMap(({ id, weight }) => {
    const to = fitted(catalog, id, shown, fits);
    return to ? [{ id: to, weight }] : [];
  });
  // No block of it comes in this shape, so it goes in as it was saved.
  if (!rows.length && !catalog.blocks.get(shown)?.twoCells) rows = known.filter(({ id }) => !catalog.blocks.get(id)!.twoCells);
  const amounts = new Map<string, number>();
  for (const { id, weight } of rows) amounts.set(id, (amounts.get(id) ?? 0) + weight);
  const base = amounts.get(shown) ?? 0;
  amounts.delete(shown);
  if (!amounts.size) return null;
  return { id: `own:${palette.name}`, name: palette.name, blocks: [...amounts.keys()], weights: [...amounts.values()], base, saved: true };
}

/** The palettes that have something to mix into `shown`: someone's own, then the ones made for that block, then the rest. */
export function palettesFor(catalog: SwapCatalog, shown: string, saved: SavedPalette[] = []): PaletteOffer[] {
  const fits = new Set(mixable(catalog, shown).map((block) => block.id));
  const offers = PALETTES.map(({ id, name, blocks }) => {
    const ids = blocks.flatMap((block) => fitted(catalog, `minecraft:${block}`, shown, fits) ?? []);
    return { id, name, own: ids.includes(shown), blocks: ids.filter((block) => block !== shown) };
  }).filter((offer) => offer.blocks.length > 0);
  return [
    ...saved.flatMap((palette) => savedOffer(catalog, palette, shown, fits) ?? []),
    ...offers.sort((a, b) => Number(b.own) - Number(a.own)).map(({ id, name, blocks }) => ({ id, name, blocks })),
  ];
}

/** The texture with a palette's blocks in place of its own: in the amounts saved, or less of each one further along. */
export function withPalette(texture: Texture, palette: PaletteOffer): Texture {
  const { blocks, weights, base = 5 } = palette;
  if (weights) return { ...texture, base, mix: blocks.map((id, i) => ({ id, weight: weights[i] })) };
  return { ...texture, base, mix: blocks.slice(0, MAX_MIX).map((id, i) => ({ id, weight: Math.max(1, 3 - i) })) };
}

/** What a texture on `shown` saves as: the blocks that show at all. */
export function toPalette(name: string, shown: string, texture: Texture): SavedPalette {
  return { name, blocks: [{ id: shown, weight: texture.base }, ...texture.mix].filter(({ weight }) => weight > 0) };
}

const PALETTES_KEY = "stamp-book:palettes";

export function readPalettes(storage: Pick<Storage, "getItem"> = localStorage): SavedPalette[] {
  try {
    const list: unknown = JSON.parse(storage.getItem(PALETTES_KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.flatMap((item): SavedPalette[] => {
      if (typeof item?.name !== "string" || !Array.isArray(item.blocks)) return [];
      const blocks = item.blocks.filter((row: { id?: unknown; weight?: unknown } | null) => typeof row?.id === "string" && typeof row.weight === "number" && row.weight > 0);
      return blocks.length ? [{ name: item.name, blocks }] : [];
    });
  } catch {
    return [];
  }
}

export function writePalettes(list: SavedPalette[], storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(PALETTES_KEY, JSON.stringify(list));
  } catch {
    /* keeps them for this visit */
  }
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const findPalette = (list: SavedPalette[], name: string) => list.find((palette) => sameName(palette.name, name));

/** The list with this palette first or, if its name is taken, in that one's place. */
export function putPalette(list: SavedPalette[], palette: SavedPalette): SavedPalette[] {
  return findPalette(list, palette.name) ? list.map((other) => (sameName(other.name, palette.name) ? palette : other)) : [palette, ...list];
}
