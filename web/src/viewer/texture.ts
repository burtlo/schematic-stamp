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
  along: "Side to side",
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
  // The wander is the same all along a row, so a single row of blocks keeps its colors in order.
  along: (x, y, z, size, seed) => x + size * 2 * cloud(0.5, at(y, size), at(z, size), seed),
};

/** How many blocks these cells reach along each axis. */
function reach(cells: ArrayLike<number>, width: number, length: number): { x: number; y: number; z: number } {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < cells.length; i++) {
    const at = [cells[i] % width, Math.floor(cells[i] / (width * length)), Math.floor(cells[i] / width) % length];
    for (let axis = 0; axis < 3; axis++) {
      low[axis] = Math.min(low[axis], at[axis]);
      high[axis] = Math.max(high[axis], at[axis]);
    }
  }
  const [x, y, z] = high.map((end, axis) => (cells.length ? end - low[axis] + 1 : 0));
  return { x, y, z };
}

/** Too low for a gradient to rise through, and longer than it is high: a row, a floor or a low wall. */
export function isFlat(cells: ArrayLike<number>, width: number, length: number): boolean {
  const { x, y, z } = reach(cells, width, length);
  return y < MIN_STEPS && Math.max(x, z) > y;
}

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
  const far = pattern === "along" ? reach(cells, width, length) : null;
  // Side to side runs the longer way, from the west or the north.
  const turned = far !== null && far.z > far.x;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const x = cell % width;
    const z = Math.floor(cell / width) % length;
    values[i] = VALUE[pattern](turned ? z : x, Math.floor(cell / layer), turned ? x : z, size, seed * 7919);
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

/**
 * Runs of color, whatever the blocks are made of: light to dark, or through the hues. Chosen by the average color of
 * each block, from ones that stay put: nothing that falls, melts or does something when powered.
 */
export const GRADIENTS: { id: string; name: string; blocks: string[] }[] = [
  { id: "color-white-to-black", name: "White to black", blocks: ["white_wool", "white_concrete", "smooth_stone", "stone", "cyan_terracotta", "gray_wool", "blackstone", "black_concrete"] },
  { id: "color-warm-grays", name: "Warm grays", blocks: ["quartz_bricks", "pale_oak_planks", "light_gray_wool", "light_gray_concrete", "acacia_wood", "soul_soil", "black_terracotta"] },
  { id: "color-cool-grays", name: "Cool grays", blocks: ["white_concrete", "clay", "andesite", "polished_tuff", "cyan_terracotta", "gray_concrete", "polished_blackstone_bricks"] },
  { id: "color-blush-to-gray", name: "Blush to gray", blocks: ["pale_oak_planks", "white_terracotta", "light_gray_terracotta", "soul_soil", "gray_wool", "polished_blackstone_bricks"] },
  { id: "color-cream-to-cocoa", name: "Cream to cocoa", blocks: ["quartz_bricks", "sandstone", "stripped_birch_wood", "stripped_jungle_wood", "dirt", "brown_wool", "brown_terracotta", "black_terracotta"] },
  { id: "color-honey", name: "Honey", blocks: ["smooth_sandstone", "cut_sandstone", "stripped_birch_wood", "stripped_oak_wood", "oak_planks", "spruce_planks", "brown_concrete", "dark_oak_planks"] },
  { id: "color-terracotta", name: "Terracotta", blocks: ["white_terracotta", "terracotta", "stripped_acacia_wood", "red_terracotta", "stripped_mangrove_wood", "brown_terracotta", "black_terracotta"] },
  { id: "color-reds", name: "Reds", blocks: ["stripped_cherry_wood", "pink_terracotta", "red_terracotta", "red_wool", "red_concrete", "nether_wart_block", "red_nether_bricks", "nether_bricks"] },
  { id: "color-oranges", name: "Oranges", blocks: ["smooth_sandstone", "shroomlight", "orange_wool", "orange_concrete", "cut_red_sandstone", "orange_terracotta", "brown_wool", "brown_terracotta"] },
  { id: "color-yellows", name: "Yellows", blocks: ["ochre_froglight", "end_stone", "yellow_wool", "yellow_concrete", "honeycomb_block", "yellow_terracotta", "oak_planks", "spruce_planks"] },
  { id: "color-greens", name: "Greens", blocks: ["end_stone", "sulfur", "lime_wool", "lime_concrete", "moss_block", "green_wool", "green_concrete", "green_terracotta"] },
  { id: "color-sage", name: "Sage", blocks: ["calcite", "light_gray_wool", "light_gray_concrete", "lime_terracotta", "green_terracotta", "gray_terracotta"] },
  { id: "color-mint-to-pine", name: "Mint to pine", blocks: ["verdant_froglight", "prismarine_bricks", "waxed_oxidized_copper", "waxed_oxidized_cut_copper", "warped_planks", "dark_prismarine", "gray_concrete"] },
  { id: "color-teals", name: "Teals", blocks: ["verdant_froglight", "prismarine_bricks", "stripped_warped_hyphae", "cyan_wool", "cyan_concrete", "warped_planks", "sculk"] },
  { id: "color-sky-blues", name: "Sky blues", blocks: ["snow_block", "white_wool", "packed_ice", "blue_ice", "light_blue_wool", "light_blue_concrete", "lapis_block"] },
  { id: "color-blues", name: "Blues", blocks: ["packed_ice", "blue_ice", "light_blue_concrete", "lapis_block", "blue_wool", "blue_concrete", "obsidian"] },
  { id: "color-midnight", name: "Midnight", blocks: ["lapis_block", "blue_wool", "blue_concrete", "blue_terracotta", "sculk", "obsidian", "black_concrete"] },
  { id: "color-purples", name: "Purples", blocks: ["pearlescent_froglight", "purpur_block", "amethyst_block", "purple_wool", "purple_concrete", "blue_terracotta", "obsidian"] },
  { id: "color-pinks", name: "Pinks", blocks: ["smooth_quartz", "cherry_planks", "stripped_cherry_wood", "pink_wool", "pink_concrete", "magenta_terracotta", "crimson_planks", "cherry_wood"] },
  { id: "color-magentas", name: "Magentas", blocks: ["cherry_planks", "pink_wool", "magenta_wool", "magenta_concrete", "purple_wool", "purple_concrete", "obsidian"] },
  { id: "color-sunset", name: "Sunset", blocks: ["yellow_wool", "honeycomb_block", "orange_wool", "stripped_acacia_wood", "stripped_crimson_hyphae", "purple_concrete", "blue_terracotta", "obsidian"] },
  { id: "color-sunrise", name: "Sunrise", blocks: ["ochre_froglight", "smooth_sandstone", "shroomlight", "stripped_cherry_wood", "pink_wool", "purpur_block", "amethyst_block", "light_blue_concrete"] },
  { id: "color-desert-dusk", name: "Desert dusk", blocks: ["smooth_sandstone", "stripped_birch_wood", "honeycomb_block", "waxed_copper_block", "stripped_acacia_wood", "red_terracotta", "crimson_planks", "cherry_wood"] },
  { id: "color-fire", name: "Fire", blocks: ["ochre_froglight", "yellow_wool", "honeycomb_block", "orange_concrete", "red_wool", "nether_wart_block", "red_nether_bricks", "black_concrete"] },
  { id: "color-lava-rock", name: "Lava rock", blocks: ["honeycomb_block", "orange_concrete", "stripped_acacia_wood", "red_wool", "crimson_hyphae", "nether_bricks", "coal_block"] },
  { id: "color-autumn", name: "Autumn", blocks: ["yellow_wool", "yellow_concrete", "orange_wool", "resin_bricks", "orange_terracotta", "red_terracotta", "netherrack", "gray_terracotta"] },
  { id: "color-forest", name: "Forest", blocks: ["bamboo_planks", "lime_wool", "lime_concrete", "moss_block", "green_wool", "green_terracotta", "dark_oak_wood", "black_terracotta"] },
  { id: "color-olive", name: "Olive", blocks: ["smooth_sandstone", "sandstone", "sulfur_bricks", "lime_terracotta", "green_concrete", "green_terracotta", "dark_oak_wood"] },
  { id: "color-gold-to-emerald", name: "Gold to emerald", blocks: ["yellow_wool", "bamboo_planks", "lime_wool", "lime_concrete", "moss_block", "green_wool", "dark_prismarine"] },
  { id: "color-moss-to-stone", name: "Moss to stone", blocks: ["lime_concrete", "moss_block", "lime_terracotta", "mossy_cobblestone", "stone", "polished_tuff", "deepslate"] },
  { id: "color-ocean", name: "Ocean", blocks: ["verdant_froglight", "prismarine_bricks", "stripped_warped_hyphae", "cyan_concrete", "lapis_block", "blue_concrete", "obsidian"] },
  { id: "color-lagoon", name: "Lagoon", blocks: ["ochre_froglight", "smooth_sandstone", "prismarine", "prismarine_bricks", "stripped_warped_hyphae", "cyan_concrete", "warped_planks", "lapis_block"] },
  { id: "color-ice-cave", name: "Ice cave", blocks: ["snow_block", "white_wool", "packed_ice", "blue_ice", "light_blue_concrete", "lapis_block", "blue_terracotta"] },
  { id: "color-northern-lights", name: "Northern lights", blocks: ["lime_wool", "waxed_oxidized_copper", "cyan_wool", "light_blue_concrete", "lapis_block", "purple_concrete", "blue_terracotta", "obsidian"] },
  { id: "color-mermaid", name: "Mermaid", blocks: ["verdant_froglight", "prismarine_bricks", "light_blue_wool", "blue_ice", "amethyst_block", "magenta_wool", "pink_wool"] },
  { id: "color-lavender", name: "Lavender", blocks: ["pearlescent_froglight", "clay", "purpur_block", "light_blue_terracotta", "blue_terracotta", "gray_wool"] },
  { id: "color-cherry-blossom", name: "Cherry blossom", blocks: ["snow_block", "stripped_pale_oak_wood", "cherry_planks", "pink_wool", "pink_concrete", "magenta_terracotta", "purple_terracotta", "netherrack"] },
  { id: "color-cotton-candy", name: "Cotton candy", blocks: ["pink_wool", "cherry_planks", "pearlescent_froglight", "clay", "packed_ice", "light_blue_wool"] },
  { id: "color-berry", name: "Berry", blocks: ["pink_wool", "pink_concrete", "pink_terracotta", "stripped_crimson_hyphae", "crimson_planks", "cherry_wood", "obsidian"] },
  { id: "color-peach-to-plum", name: "Peach to plum", blocks: ["smooth_sandstone", "shroomlight", "stripped_cherry_wood", "pink_concrete", "magenta_terracotta", "purple_terracotta", "cherry_wood"] },
  { id: "color-copper-to-verdigris", name: "Copper to verdigris", blocks: ["shroomlight", "waxed_copper_block", "waxed_exposed_copper", "waxed_weathered_cut_copper", "waxed_oxidized_copper", "stripped_warped_hyphae", "warped_wart_block"] },
  { id: "color-rust-to-teal", name: "Rust to teal", blocks: ["orange_wool", "cut_red_sandstone", "orange_terracotta", "coarse_dirt", "acacia_wood", "warped_planks", "cyan_wool"] },
  { id: "color-red-to-blue", name: "Red to blue", blocks: ["red_wool", "pink_terracotta", "magenta_terracotta", "purple_terracotta", "purple_concrete", "blue_wool", "lapis_block", "light_blue_concrete"] },
  { id: "color-rainbow", name: "Rainbow", blocks: ["red_wool", "orange_wool", "yellow_wool", "lime_wool", "waxed_oxidized_copper", "light_blue_concrete", "purple_wool", "magenta_wool"] },
  { id: "color-pastel-rainbow", name: "Pastel rainbow", blocks: ["pink_wool", "stripped_cherry_wood", "smooth_sandstone", "end_stone", "verdant_froglight", "packed_ice", "purpur_block"] },
  // From the builds: blocks near in color that are mixed side by side in their walls and roofs.
  { id: "color-sandstone-cottage", name: "Sandstone cottage", blocks: ["end_stone_bricks", "smooth_sandstone", "cut_sandstone", "sandstone", "birch_planks", "stripped_birch_wood"] },
  { id: "color-wheat-field", name: "Wheat field", blocks: ["sandstone", "birch_planks", "bamboo_planks", "oak_planks", "jungle_planks"] },
  { id: "color-birch-bark", name: "Birch bark", blocks: ["birch_wood", "bone_block", "smooth_sandstone", "sandstone", "birch_planks"] },
  { id: "color-marble", name: "Marble", blocks: ["smooth_quartz", "bone_block", "calcite", "polished_diorite", "diorite"] },
  { id: "color-castle-wall", name: "Castle wall", blocks: ["light_gray_concrete", "andesite", "stone", "stone_bricks", "mossy_stone_bricks", "mossy_cobblestone"] },
  { id: "color-slate-roof", name: "Slate roof", blocks: ["cobbled_deepslate", "polished_deepslate", "deepslate_bricks", "deepslate_tiles", "blackstone", "nether_bricks"] },
  { id: "color-sea-roof", name: "Sea roof", blocks: ["stripped_warped_hyphae", "prismarine", "prismarine_bricks", "waxed_oxidized_cut_copper", "waxed_weathered_cut_copper"] },
  { id: "color-stormy-teal", name: "Stormy teal", blocks: ["cyan_concrete", "warped_planks", "dark_prismarine", "deepslate_bricks", "deepslate_tiles"] },
  { id: "color-timber-frame", name: "Timber frame", blocks: ["terracotta", "stripped_spruce_wood", "spruce_planks", "oak_wood", "brown_terracotta", "dark_oak_planks"] },
  { id: "color-clay-cottage", name: "Clay cottage", blocks: ["stripped_jungle_wood", "jungle_planks", "terracotta", "bricks", "granite"] },
  { id: "color-adobe", name: "Adobe", blocks: ["waxed_exposed_cut_copper", "granite", "packed_mud", "mud_bricks", "spruce_planks"] },
  { id: "color-red-rock", name: "Red rock", blocks: ["waxed_cut_copper", "stripped_acacia_wood", "acacia_planks", "orange_terracotta", "smooth_red_sandstone", "red_sandstone"] },
];

/**
 * Colors that set each other off, from the builds themselves: each row stands together, every block at least 1% of it, in
 * `builds` different builds of the library, in one or more of their palettes. From the main block to the accents.
 */
export const COMBINATIONS: { id: string; name: string; builds: number; blocks: string[] }[] = [
  { id: "combo-mermaid-cottage", name: "Mermaid cottage", builds: 14, blocks: ["cherry_planks", "magenta_terracotta", "prismarine", "purpur_block", "oak_wood"] },
  { id: "combo-verdigris-farmhouse", name: "Verdigris farmhouse", builds: 66, blocks: ["jungle_planks", "terracotta", "waxed_oxidized_cut_copper", "stripped_jungle_wood", "bricks"] },
  { id: "combo-amethyst-manor", name: "Amethyst manor", builds: 48, blocks: ["purpur_block", "stone_bricks", "bone_block", "spruce_planks", "amethyst_block", "purple_wool"] },
  { id: "combo-tangerine-and-teal", name: "Tangerine and teal", builds: 14, blocks: ["calcite", "diorite", "spruce_planks", "orange_concrete", "warped_planks", "orange_wool"] },
  { id: "combo-fruit-sherbet", name: "Fruit sherbet", builds: 14, blocks: ["cherry_planks", "magenta_terracotta", "bamboo_planks", "purpur_block", "stripped_cherry_wood", "oak_wood"] },
  { id: "combo-canyon-pool", name: "Canyon pool", builds: 14, blocks: ["orange_terracotta", "prismarine", "red_sandstone", "oak_planks", "mud_bricks"] },
  { id: "combo-lilac-and-bamboo", name: "Lilac and bamboo", builds: 14, blocks: ["quartz_block", "calcite", "purpur_block", "diorite", "bamboo_planks"] },
  { id: "combo-sunflower-and-teal", name: "Sunflower and teal", builds: 14, blocks: ["calcite", "diorite", "spruce_planks", "yellow_concrete", "warped_planks", "yellow_wool"] },
  { id: "combo-strawberry-shortcake", name: "Strawberry shortcake", builds: 17, blocks: ["smooth_sandstone", "sandstone", "spruce_planks", "pink_concrete", "pink_wool", "moss_block"] },
  { id: "combo-peacock-hall", name: "Peacock hall", builds: 44, blocks: ["cyan_concrete", "stripped_spruce_wood", "dark_prismarine", "spruce_planks", "warped_planks", "stone_bricks"] },
  { id: "combo-fox-and-lagoon", name: "Fox and lagoon", builds: 13, blocks: ["waxed_cut_copper", "acacia_planks", "red_sandstone", "warped_planks", "smooth_red_sandstone"] },
  { id: "combo-copper-and-cream", name: "Copper and cream", builds: 12, blocks: ["waxed_cut_copper", "sandstone", "red_sandstone", "birch_planks", "end_stone_bricks"] },
  { id: "combo-copper-on-stone", name: "Copper on stone", builds: 14, blocks: ["andesite", "stone_bricks", "waxed_oxidized_cut_copper", "spruce_planks", "acacia_wood"] },
  { id: "combo-bamboo-and-teal", name: "Bamboo and teal", builds: 14, blocks: ["quartz_block", "calcite", "warped_planks", "diorite", "bamboo_planks"] },
  { id: "combo-seaside-birch", name: "Seaside birch", builds: 43, blocks: ["smooth_sandstone", "sandstone", "birch_planks", "prismarine_bricks", "stripped_birch_wood"] },
  { id: "combo-raspberry-parfait", name: "Raspberry parfait", builds: 14, blocks: ["cherry_planks", "crimson_planks", "stripped_cherry_wood", "purpur_block", "magenta_terracotta"] },
  { id: "combo-grape-and-chalk", name: "Grape and chalk", builds: 17, blocks: ["calcite", "diorite", "spruce_planks", "purple_concrete", "purple_wool", "moss_block"] },
  { id: "combo-wisteria-inn", name: "Wisteria inn", builds: 139, blocks: ["spruce_planks", "stone_bricks", "purpur_block", "oak_wood", "oak_planks"] },
  { id: "combo-crimson-temple", name: "Crimson temple", builds: 89, blocks: ["crimson_planks", "spruce_planks", "terracotta", "mangrove_planks", "packed_mud", "stripped_jungle_wood"] },
  { id: "combo-pagoda-garden", name: "Pagoda garden", builds: 31, blocks: ["andesite", "spruce_planks", "jungle_planks", "prismarine", "mangrove_planks", "packed_mud"] },
  { id: "combo-swamp-teahouse", name: "Swamp teahouse", builds: 37, blocks: ["waxed_weathered_cut_copper", "mud_bricks", "spruce_planks", "jungle_planks", "mangrove_planks"] },
  { id: "combo-hunting-lodge", name: "Hunting lodge", builds: 40, blocks: ["spruce_wood", "spruce_planks", "cobblestone", "acacia_planks", "red_sandstone", "white_terracotta"] },
  { id: "combo-mossy-red-roof", name: "Mossy red roof", builds: 114, blocks: ["stone", "red_sandstone", "spruce_planks", "stone_bricks", "mossy_cobblestone"] },
  { id: "combo-mustard-and-moss", name: "Mustard and moss", builds: 88, blocks: ["stone", "andesite", "bamboo_planks", "stone_bricks", "mossy_cobblestone"] },
  { id: "combo-crimson-and-moss", name: "Crimson and moss", builds: 139, blocks: ["stone", "crimson_planks", "spruce_planks", "stone_bricks", "mossy_cobblestone"] },
  { id: "combo-brick-and-pine", name: "Brick and pine", builds: 39, blocks: ["jungle_planks", "dark_prismarine", "bricks", "oak_planks", "granite"] },
  { id: "combo-granite-garden", name: "Granite garden", builds: 28, blocks: ["granite", "jungle_planks", "rooted_dirt", "green_concrete", "green_wool"] },
  { id: "combo-lantern-light", name: "Lantern light", builds: 6, blocks: ["ochre_froglight", "warped_planks", "bricks", "jungle_planks", "dark_prismarine"] },
  { id: "combo-flamingo-garden", name: "Flamingo garden", builds: 5, blocks: ["pink_concrete", "cherry_planks", "moss_block", "magenta_concrete", "purpur_block", "stripped_cherry_wood"] },
  { id: "combo-key-lime-pie", name: "Key lime pie", builds: 5, blocks: ["snow_block", "white_concrete", "bone_block", "polished_andesite", "lime_concrete"] },
  { id: "combo-lime-and-slate", name: "Lime and slate", builds: 5, blocks: ["deepslate", "smooth_basalt", "cyan_terracotta", "polished_andesite", "lime_concrete"] },
  { id: "combo-honey-and-quartz", name: "Honey and quartz", builds: 6, blocks: ["yellow_terracotta", "bamboo_planks", "smooth_quartz", "white_concrete", "smooth_stone"] },
];

/** How much of each block of a combination, in order: mostly the first, with the accents kept small. */
const COMBINATION_AMOUNTS = [4, 3, 2, 2, 1, 1];

/** A palette someone saved: every block in it and how much of each. */
export type SavedPalette = { name: string; blocks: { id: string; weight: number }[] };

/** The same material as stairs, a slab and so on: stone_bricks makes stone_brick_stairs. */
const inShape = (block: string, shape: string) => `${block.replace(/(brick|tile)s$/, "$1").replace(/_(planks|block)$/, "")}_${shape}`;

/** The full block a shaped one is made of: stone_brick_stairs is stone_bricks. */
function material(catalog: SwapCatalog, block: SwapBlock): string | undefined {
  const stem = block.id.replace(new RegExp(`_${shapeOf(block.family)}$`), "");
  return [stem, `${stem}s`, `${stem}_planks`, `${stem}_block`].find((id) => id !== block.id && isFull(catalog.blocks.get(id)));
}

/** The full block that `id` is, or is made of. */
export function materialOf(catalog: SwapCatalog, id: string): string | undefined {
  const block = catalog.blocks.get(id);
  return block && (isFull(block) ? id : material(catalog, block));
}

/** `id`, or the same material in the shape of `shown`; undefined when there is no such block. */
export function fitted(catalog: SwapCatalog, id: string, shown: string, fits: Set<string>): string | undefined {
  if (fits.has(id)) return id;
  const block = catalog.blocks.get(id);
  if (!block) return undefined;
  const full = isFull(block) ? id : material(catalog, block);
  if (!full) return undefined;
  const target = catalog.blocks.get(shown);
  const to = isFull(target) ? full : inShape(full, shapeOf(target?.family));
  return fits.has(to) ? to : undefined;
}

/** Fewer colors than this is not much of a gradient. */
const MIN_STEPS = 4;

/** Fewer blocks than this no longer show what a combination is about. */
const MIN_COMBINED = 3;

/** A palette on offer. A saved one, a gradient or a combination brings its own amounts, `base` being how much of the block itself stays. */
export type PaletteOffer = { id: string; name: string; blocks: string[]; weights?: number[]; base?: number; saved?: true; gradient?: true; combination?: true };

/** Someone's own palette for `shown`, in its shape where there is one. */
function savedOffer(catalog: SwapCatalog, palette: SavedPalette, shown: string, fits: Set<string>): PaletteOffer | null {
  const known = palette.blocks.filter(({ id }) => catalog.blocks.has(id));
  let rows = known.flatMap(({ id, weight }) => {
    const to = fitted(catalog, id, shown, fits);
    return to ? [{ id: to, weight }] : [];
  });
  // No block of it comes in this shape, so it goes in as it was saved.
  if (!rows.length && !catalog.blocks.get(shown)?.twoCells) rows = known.filter(({ id }) => !catalog.blocks.get(id)!.twoCells);
  const amounts = inOrder(rows, shown);
  return amounts && { id: `own:${palette.name}`, name: palette.name, ...amounts, saved: true };
}

/** Amounts to mix into `shown` that keep the order of `rows`. The block itself is always first in a texture, so when it
 *  belongs further along it is mixed in there like the rest. Null with nothing else to mix. */
function inOrder(rows: { id: string; weight: number }[], shown: string): Pick<PaletteOffer, "blocks" | "weights" | "base"> | null {
  const amounts = new Map<string, number>();
  for (const { id, weight } of rows) amounts.set(id, (amounts.get(id) ?? 0) + weight);
  const first = rows[0]?.id === shown;
  const base = first ? amounts.get(shown)! : 0;
  if (first) amounts.delete(shown);
  if (![...amounts.keys()].some((id) => id !== shown)) return null;
  return { blocks: [...amounts.keys()], weights: [...amounts.values()], base };
}

/** A gradient for `shown`, in its shape where enough of the blocks have one. */
function gradientOffer(catalog: SwapCatalog, { id, name, blocks }: (typeof GRADIENTS)[number], shown: string, fits: Set<string>): PaletteOffer | null {
  const ids = [...new Set(blocks.flatMap((block) => fitted(catalog, `minecraft:${block}`, shown, fits) ?? []))];
  const amounts = ids.length >= MIN_STEPS ? inOrder(ids.map((to) => ({ id: to, weight: 2 })), shown) : null;
  return amounts && { id, name, ...amounts, gradient: true };
}

/** A combination for `shown`, in its shape where enough of the blocks have one. */
function combinationOffer(catalog: SwapCatalog, { id, name, blocks }: (typeof COMBINATIONS)[number], shown: string, fits: Set<string>): PaletteOffer | null {
  const rows = blocks.flatMap((block, i) => {
    const to = fitted(catalog, `minecraft:${block}`, shown, fits);
    return to ? [{ id: to, weight: COMBINATION_AMOUNTS[i] }] : [];
  });
  const amounts = new Set(rows.map((row) => row.id)).size >= MIN_COMBINED ? inOrder(rows, shown) : null;
  return amounts && { id, name, ...amounts, combination: true };
}

/** The palettes that have something to mix into `shown`: someone's own, then the ones made for that block, then the rest, then gradients and combinations. */
export function palettesFor(catalog: SwapCatalog, shown: string, saved: SavedPalette[] = []): PaletteOffer[] {
  const fits = new Set(mixable(catalog, shown).map((block) => block.id));
  const offers = PALETTES.map(({ id, name, blocks }) => {
    const ids = blocks.flatMap((block) => fitted(catalog, `minecraft:${block}`, shown, fits) ?? []);
    return { id, name, own: ids.includes(shown), blocks: ids.filter((block) => block !== shown) };
  }).filter((offer) => offer.blocks.length > 0);
  return [
    ...saved.flatMap((palette) => savedOffer(catalog, palette, shown, fits) ?? []),
    ...offers.sort((a, b) => Number(b.own) - Number(a.own)).map(({ id, name, blocks }) => ({ id, name, blocks })),
    ...GRADIENTS.flatMap((gradient) => gradientOffer(catalog, gradient, shown, fits) ?? []),
    ...COMBINATIONS.flatMap((combination) => combinationOffer(catalog, combination, shown, fits) ?? []),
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

const HIDDEN_KEY = "stamp-book:palettes-deleted";

/** Ids of the ready-made palettes someone deleted. */
export function readDeleted(storage: Pick<Storage, "getItem"> = localStorage): string[] {
  try {
    const list: unknown = JSON.parse(storage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function writeDeleted(ids: string[], storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(HIDDEN_KEY, JSON.stringify(ids));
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
