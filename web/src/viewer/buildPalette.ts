/**
 * A palette for a whole build: its walls, roof, posts, base and trim each take a block of one color combination, and
 * every stair, slab and door stays one.
 */
import { shapeOf, type SwapCatalog, type SwapChoice, type SwapSource } from "./blockSwap";
import type { SchematicVolume } from "../schem/parseSchem";
import { COMBINATIONS, fitted, materialOf, mixable } from "./texture";

type Parts = { wall: string; roof: string; post: string; base: string; trim: string };
type Part = keyof Parts;

const parts = (wall: string, roof: string, post: string, base: string, trim: string): Parts => ({ wall, roof, post, base, trim });

/** Which block of each combination goes where, much as the builds it came from have it. Roofs need one with stairs. */
export const BUILD_PARTS: Record<string, Parts> = {
  "combo-mermaid-cottage": parts("cherry_planks", "prismarine", "oak_wood", "magenta_terracotta", "cherry_planks"),
  "combo-verdigris-farmhouse": parts("terracotta", "waxed_oxidized_cut_copper", "stripped_jungle_wood", "bricks", "jungle_planks"),
  "combo-amethyst-manor": parts("bone_block", "purpur_block", "spruce_planks", "stone_bricks", "spruce_planks"),
  "combo-tangerine-and-teal": parts("calcite", "warped_planks", "spruce_planks", "diorite", "spruce_planks"),
  "combo-fruit-sherbet": parts("cherry_planks", "purpur_block", "oak_wood", "magenta_terracotta", "bamboo_planks"),
  "combo-canyon-pool": parts("orange_terracotta", "prismarine", "oak_planks", "mud_bricks", "oak_planks"),
  "combo-lilac-and-bamboo": parts("calcite", "purpur_block", "bamboo_planks", "diorite", "bamboo_planks"),
  "combo-sunflower-and-teal": parts("calcite", "warped_planks", "spruce_planks", "diorite", "spruce_planks"),
  "combo-strawberry-shortcake": parts("smooth_sandstone", "spruce_planks", "pink_concrete", "sandstone", "spruce_planks"),
  "combo-peacock-hall": parts("cyan_concrete", "dark_prismarine", "stripped_spruce_wood", "stone_bricks", "spruce_planks"),
  "combo-fox-and-lagoon": parts("waxed_cut_copper", "warped_planks", "acacia_planks", "red_sandstone", "acacia_planks"),
  "combo-copper-and-cream": parts("sandstone", "waxed_cut_copper", "birch_planks", "red_sandstone", "birch_planks"),
  "combo-copper-on-stone": parts("andesite", "waxed_oxidized_cut_copper", "acacia_wood", "stone_bricks", "spruce_planks"),
  "combo-bamboo-and-teal": parts("calcite", "warped_planks", "bamboo_planks", "diorite", "bamboo_planks"),
  "combo-seaside-birch": parts("smooth_sandstone", "prismarine_bricks", "stripped_birch_wood", "sandstone", "birch_planks"),
  "combo-raspberry-parfait": parts("cherry_planks", "crimson_planks", "stripped_cherry_wood", "magenta_terracotta", "crimson_planks"),
  "combo-grape-and-chalk": parts("calcite", "spruce_planks", "purple_concrete", "diorite", "spruce_planks"),
  "combo-wisteria-inn": parts("oak_planks", "purpur_block", "oak_wood", "stone_bricks", "spruce_planks"),
  "combo-crimson-temple": parts("terracotta", "crimson_planks", "stripped_jungle_wood", "packed_mud", "spruce_planks"),
  "combo-pagoda-garden": parts("jungle_planks", "prismarine", "mangrove_planks", "andesite", "spruce_planks"),
  "combo-swamp-teahouse": parts("jungle_planks", "waxed_weathered_cut_copper", "mangrove_planks", "mud_bricks", "spruce_planks"),
  "combo-hunting-lodge": parts("white_terracotta", "acacia_planks", "spruce_wood", "cobblestone", "spruce_planks"),
  "combo-mossy-red-roof": parts("stone_bricks", "red_sandstone", "spruce_planks", "mossy_cobblestone", "spruce_planks"),
  "combo-mustard-and-moss": parts("andesite", "bamboo_planks", "stone_bricks", "mossy_cobblestone", "bamboo_planks"),
  "combo-crimson-and-moss": parts("stone_bricks", "crimson_planks", "spruce_planks", "mossy_cobblestone", "spruce_planks"),
  "combo-brick-and-pine": parts("bricks", "dark_prismarine", "oak_planks", "granite", "jungle_planks"),
  "combo-granite-garden": parts("granite", "jungle_planks", "green_concrete", "rooted_dirt", "jungle_planks"),
  "combo-lantern-light": parts("ochre_froglight", "warped_planks", "jungle_planks", "bricks", "jungle_planks"),
  "combo-flamingo-garden": parts("pink_concrete", "purpur_block", "stripped_cherry_wood", "moss_block", "cherry_planks"),
  "combo-key-lime-pie": parts("white_concrete", "polished_andesite", "lime_concrete", "bone_block", "polished_andesite"),
  "combo-lime-and-slate": parts("deepslate", "polished_andesite", "lime_concrete", "smooth_basalt", "polished_andesite"),
  "combo-honey-and-quartz": parts("yellow_terracotta", "smooth_quartz", "white_concrete", "smooth_stone", "bamboo_planks"),
};

/** Full blocks that are ground, goods or treasure, not what a build is made of. */
const NOT_BUILT_WITH = /^minecraft:(dirt|coarse_dirt|rooted_dirt|podzol|moss_block|pale_moss_block|clay|netherrack|bookshelf|hay_block|melon|dried_kelp_block|.*_ore|sculk|.*obsidian|(raw_)?(gold|iron|diamond|emerald|lapis|redstone|coal|netherite)_block|raw_copper_block)$/;
/** Shapes that are trim whatever they are made of. */
const TRIM = /^(door|trapdoor|fence|fence_gate|button|pressure_plate|sign|wall_sign|hanging_sign|wall_hanging_sign)$/;
const BODY = /^(solid|mushroom_stem|stairs|slab|wall)$/;
const LOG = /_(log|wood|hyphae)$/;
const PLANKS = /_planks$/;

/** A build smaller than this, or of fewer materials, has no parts to tell apart. */
const MIN_CELLS = 60;
const MIN_MATERIALS = 3;
/** Much of a roof's top, against the material with the most of it. */
const ALSO_ROOF = 0.35;
/** A ridge has this much of its top in one piece, and no more than this much of it in squares two wide. Blocks mixed into a roof lie in many patches. */
const ONE_PIECE = 0.8;
const WIDE = 0.75;
/** A wide edge around a roof has this much of its top within two blocks of the rim. */
const RIM = 0.75;
/** Of the build's height: a material whose blocks lie lower than this on average is its base. */
const LOW = 0.3;
/** Of a build's walls after the main one, those with less of the whole than this are accents. */
const FEW = 0.12;

type Material = { id: string; cells: number; top: number; height: number };
type Role = Part | "accent" | "ridge";

/** One of the build's own blocks, and the part it plays. Accents take turns: `turn` counts the materials before it. */
export type PlacedSource = { id: string; part: Role; turn: number };

/** The material a block counts as; logs, stripped or not in the same way, count with their wood. */
function materialFor(catalog: SwapCatalog, id: string): string | undefined {
  const made = materialOf(catalog, id)?.replace(/_log$/, "_wood").replace(/(crimson|warped)_stem$/, "$1_hyphae");
  return made && !NOT_BUILT_WITH.test(made) ? made : undefined;
}

/** Whether these columns, seen from above, are lines that hang together. */
export function isRidge(columns: number[], width: number): boolean {
  const own = new Set(columns);
  const has = (column: number, dx: number, dz: number) => (column % width) + dx >= 0 && (column % width) + dx < width && own.has(column + dx + dz * width);
  const wide = columns.filter((column) => [-1, 1].some((dx) => [-1, 1].some((dz) => has(column, dx, 0) && has(column, 0, dz) && has(column, dx, dz)))).length;
  if (wide > columns.length * WIDE) return false;
  const seen = new Set<number>();
  let largest = 0;
  for (const start of columns) {
    if (seen.has(start)) continue;
    seen.add(start);
    const piece = [start];
    for (const column of piece) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const beside = column + dx + dz * width;
      if (!has(column, dx, dz) || seen.has(beside)) continue;
      seen.add(beside);
      piece.push(beside);
    }
    largest = Math.max(largest, piece.length);
  }
  return largest >= columns.length * ONE_PIECE;
}

/** Whether these columns lie around the rim of the whole build, seen from above. */
export function isRim(columns: number[], all: ReadonlySet<number>, width: number): boolean {
  const out = (column: number, dx: number, dz: number) => (column % width) + dx < 0 || (column % width) + dx >= width || !all.has(column + dx + dz * width);
  return columns.filter((column) => [-2, -1, 1, 2].some((by) => out(column, by, 0) || out(column, 0, by))).length >= columns.length * RIM;
}

/** What each of the build's own blocks is for, or null for a build too small to tell. */
export function buildParts(volume: SchematicVolume, sources: SwapSource[], catalog: SwapCatalog): PlacedSource[] | null {
  const layer = volume.width * volume.length;
  const body: { source: SwapSource; material: string }[] = [];
  const trim: SwapSource[] = [];
  for (const source of sources) {
    const shape = shapeOf(catalog.blocks.get(source.id)?.family);
    const material = source.cells.length ? materialFor(catalog, source.id) : undefined;
    if (!material) continue;
    if (TRIM.test(shape)) trim.push(source);
    else if (BODY.test(shape)) body.push({ source, material });
  }
  const materials = new Map<string, Material>();
  const highest = new Map<number, { cell: number; material: Material; source: SwapSource }>();
  let low = Infinity;
  let high = 0;
  for (const { source, material: id } of body) {
    const material = materials.get(id) ?? { id, cells: 0, top: 0, height: 0 };
    materials.set(id, material);
    for (const cell of source.cells) {
      const y = Math.floor(cell / layer);
      material.cells++;
      material.height += y;
      low = Math.min(low, y);
      high = Math.max(high, y);
      if (cell > (highest.get(cell % layer)?.cell ?? -1)) highest.set(cell % layer, { cell, material, source });
    }
  }
  const all = [...materials.values()].sort((a, b) => b.cells - a.cells);
  const total = all.reduce((sum, { cells }) => sum + cells, 0);
  if (total < MIN_CELLS || all.length < MIN_MATERIALS) return null;
  // What stands at the foot of the build is no roof, though nothing is over it.
  const tops = new Map<Material | SwapSource, number[]>();
  for (const [column, { cell, material, source }] of highest) {
    if (Math.floor(cell / layer) <= low + (high - low) * LOW) continue;
    material.top++;
    for (const on of [material, source]) tops.set(on, [...(tops.get(on) ?? []), column]);
  }

  const placed = new Map<Material, Role>();
  const put = (material: Material, part: Role) => placed.set(material, part);
  const logs = all.filter(({ id }) => LOG.test(id));
  logs.forEach((material) => put(material, "post"));
  const rest = all.filter((material) => !logs.includes(material));
  const ridged = (of: Material | SwapSource) => isRidge(tops.get(of) ?? [], volume.width);
  const byTop = rest.filter(({ top }) => top).sort((a, b) => b.top - a.top);
  // On a small roof there can be more ridge or edge than roof.
  const columns = new Set(highest.keys());
  const inside = byTop.length && (ridged(byTop[0]) || isRim(tops.get(byTop[0])!, columns, volume.width)) ? byTop.find((other) => other.top >= byTop[0].top * ALSO_ROOF && !ridged(other) && !isRim(tops.get(other)!, columns, volume.width)) : undefined;
  const roof = inside ?? byTop[0];
  if (roof) {
    put(roof, "roof");
    if (inside) put(byTop[0], "ridge");
    for (const other of rest) {
      if (placed.has(other) || other.top < roof.top * ALSO_ROOF || other.top / other.cells < roof.top / roof.cells / 2) continue;
      put(other, ridged(other) ? "ridge" : "roof");
    }
  }
  const others = rest.filter((other) => !placed.has(other));
  const isLow = ({ cells, height }: Material) => (height / cells - low) / Math.max(1, high - low) < LOW;
  const walls = others.filter((material) => !isLow(material));
  // Planks that lie low are floors.
  for (const material of others.filter(isLow)) put(material, PLANKS.test(material.id) ? "trim" : "base");
  walls.forEach((material, i) => put(material, !i || material.cells >= total * FEW ? "wall" : "accent"));
  const accents = all.filter((material) => placed.get(material) === "accent");
  /** Stairs and slabs mixed into the roof, of a material that is mostly used elsewhere. */
  const onRoof = (source: SwapSource) =>
    roof && /^(stairs|slab)$/.test(shapeOf(catalog.blocks.get(source.id)?.family)) && (tops.get(source)?.length ?? 0) / source.cells.length >= Math.max(0.5, roof.top / roof.cells / 2);
  return [
    ...body.map(({ source, material: id }) => {
      const material = materials.get(id)!;
      const part = placed.get(material)!;
      if (/^(base|wall|accent|trim)$/.test(part) && onRoof(source)) return { id: source.id, part: ridged(source) ? "ridge" as const : "roof" as const, turn: 0 };
      return { id: source.id, part, turn: Math.max(0, accents.indexOf(material)) };
    }),
    ...trim.map(({ id }) => ({ id, part: "trim" as const, turn: 0 })),
  ];
}

/** A combination on offer for a whole build, and the swaps that put it there. */
export type BuildPalette = { id: string; name: string; blocks: string[]; swaps: SwapChoice };

const STAIRS = "minecraft:oak_stairs";

/** The swaps for every combination. A block stays as built when none of the combination comes in its shape. */
export function buildPalettes(catalog: SwapCatalog, placed: PlacedSource[]): BuildPalette[] {
  const fits = new Map(placed.map(({ id }) => [id, new Set(mixable(catalog, id).map((block) => block.id))]));
  const stairs = new Set(mixable(catalog, STAIRS).map((block) => block.id));
  const hasStairs = (block: string) => fitted(catalog, `minecraft:${block}`, STAIRS, stairs) !== undefined;
  return COMBINATIONS.map(({ id, name, blocks }) => {
    const at = BUILD_PARTS[id];
    // Ridges stand out from the roof, and are mostly stairs.
    const ridge = [at.trim, at.base, at.wall, at.post, ...blocks].find((block) => block !== at.roof && hasStairs(block)) ?? at.roof;
    const main = [at.wall, at.roof, at.post, at.base, at.trim];
    const accents = blocks.filter((block) => !main.includes(block));
    const swaps: SwapChoice = {};
    for (const source of placed) {
      const own = source.part === "ridge" ? ridge : source.part === "accent" ? accents[source.turn % accents.length] ?? at.trim : at[source.part];
      for (const block of [own, at.trim, at.roof, at.wall, at.base, ...blocks]) {
        const to = fitted(catalog, `minecraft:${block}`, source.id, fits.get(source.id)!);
        if (!to) continue;
        if (to !== source.id) swaps[source.id] = { to };
        break;
      }
    }
    return { id, name, blocks: blocks.map((block) => `minecraft:${block}`), swaps };
  });
}

/** Whether these are the swaps of a palette, whatever else has been swapped on blocks it leaves alone. */
export function wears(swaps: SwapChoice, palette: BuildPalette, placed: PlacedSource[]): boolean {
  return Object.keys(palette.swaps).length > 0 && placed.every(({ id }) => swaps[id]?.to === palette.swaps[id]?.to);
}
