/**
 * A palette for a whole build: its walls, roof, posts, base and trim each take a block of one color combination, and
 * every stair, slab and door stays one.
 */
import { BLOCK_COLORS } from "./blockColors";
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

/** What blends into each roof block, for a roof made of two. Purpur has nothing near it. */
export const ROOF_BLENDS: Record<string, string> = {
  prismarine: "prismarine_bricks",
  prismarine_bricks: "prismarine",
  dark_prismarine: "warped_planks",
  warped_planks: "dark_prismarine",
  waxed_cut_copper: "acacia_planks",
  waxed_weathered_cut_copper: "waxed_oxidized_cut_copper",
  waxed_oxidized_cut_copper: "waxed_weathered_cut_copper",
  spruce_planks: "dark_oak_planks",
  jungle_planks: "oak_planks",
  acacia_planks: "red_sandstone",
  red_sandstone: "acacia_planks",
  crimson_planks: "mangrove_planks",
  bamboo_planks: "birch_planks",
  polished_andesite: "stone_bricks",
  smooth_quartz: "polished_diorite",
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
const MIN_MATERIALS = 2;
/** Much of a roof's top, against the material with the most of it. */
const ALSO_ROOF = 0.35;
/** A ridge has this much of its top in one piece, and no more than this much of it in squares two wide. Blocks mixed into a roof lie in many patches. */
const ONE_PIECE = 0.8;
const WIDE = 0.75;
/** A wide edge around a roof has this much of its top within two blocks of the rim. */
const RIM = 0.75;
/** A block mixed into a roof has at least this much of its top in the middle of a slope. Ridges and edges have less. */
const MID_SLOPE = 0.4;
/** Fewer blocks than this on a slope are decoration. */
const MIXED_IN = 4;
/** A block belongs to the roof when this much of it touches roof, and what lies around it is this much roof. */
const IN_ROOF = 0.6;
const ROOF_AROUND = 0.7;
/** So do a few odd stairs or slabs, at most this many, nearly all of them touching roof. */
const ODD_ONES = 12;
const ODD_TOUCH = 0.85;
const ODD_AROUND = 0.3;
/** Full blocks with less than this much of them open to the sky are walls under a roof. */
const OPEN = 0.35;
/** A block that only looks like the roof is part of it when this much of it touches roof. */
const TOUCHES = 0.5;
/** Of the build's height: a material whose blocks lie lower than this on average is its base. */
const LOW = 0.3;
/** And this much of a build's blocks lie below what counts as its height, so that a spire does not make its walls low. */
const MOST = 0.95;
/** Of a build's walls after the main one, those with less of the whole than this are accents. */
const FEW = 0.12;
/** Colors nearer than this look like one material side by side. */
const ALIKE = 9;
/** A material with more than this much of it above the base is not the base, but mixed into the wall. */
const ABOVE_BASE = 0.2;
/** A block this near in color can stand in for a wall's own, where that has no stairs, slab or wall. */
const STANDS_IN = 15;
/** Copper that turns green with time. */
const TURNS = /^(?!waxed_).*copper/;
/** Colors with at least this much color in them have a hue, and hues within this many degrees are the same one. */
const COLORFUL = 10;
const SAME_HUE = 25;
/** Blocks that builders also use for walls, where they look like the rest of the wall. */
const SOMETIMES_WALL = /^minecraft:(iron_block|.*_concrete_powder)$/;
/** Sand is mostly ground or goods. It is wall where it looks like the wall, makes up this much of the build, and nearly all of it is built over. */
const SAND = /^minecraft:(red_)?sand$/;
const SAND_ENOUGH = 0.05;
const SAND_COVERED = 0.9;
/** A flat top of at least this many blocks is a roof of its own, when it is nearly all its material has on top. */
const FLAT_ROOF = 16;
/** A windmill's sails are at least this many blocks, this wide and high. */
const SAIL_CELLS = 8;
const SAIL_SPAN = 5;
/** Fewer trapdoors than this are shutters. */
const SAIL_TRAPDOORS = 12;
/** Trapdoors can hang on both sides of a frame. */
const SAIL_THICK = 3;
/** This much of them lies on their four arms, and each arm has at least this much. */
const ON_ARMS = 0.85;
const EACH_ARM = 0.12;
/** Cloth hangs this much of the span to the side of its arm. */
const BESIDE_ARM = 0.2;
/** Of a block used for sails, this much is in them. */
const IN_SHEET = 0.75;

type Material = { id: string; cells: number; top: number; height: number; layers: number[] };
type Role = Part | "accent" | "ridge" | "blend" | "sail";

/** One of the build's own blocks, and the part it plays. Accents take turns: `turn` counts the materials before it. */
export type PlacedSource = { id: string; part: Role; turn: number };

const colorOf = (id: string) => BLOCK_COLORS[id.replace("minecraft:", "")];

/** How different two materials look; without end when the color of one is not known. */
function difference(a: string, b: string): number {
  const [one, other] = [colorOf(a), colorOf(b)];
  return one && other ? Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]) : Infinity;
}

/** Whether two materials look like one side by side. */
export const alike = (a: string, b: string): boolean => difference(a, b) < ALIKE;

/** Whether two materials are lighter and darker shades of one color. */
export function sameHue(a: string, b: string): boolean {
  const [one, other] = [colorOf(a), colorOf(b)];
  if (!one || !other || [one, other].some(([, red, yellow]) => Math.hypot(red, yellow) < COLORFUL)) return false;
  const apart = (Math.abs(Math.atan2(one[2], one[1]) - Math.atan2(other[2], other[1])) * 180) / Math.PI;
  return Math.min(apart, 360 - apart) < SAME_HUE;
}

/** An old slab that looks just like oak. */
const PETRIFIED = "minecraft:petrified_oak_slab";

/** The material a block counts as; logs, stripped or not in the same way, count with their wood. */
function materialFor(catalog: SwapCatalog, id: string): string | undefined {
  const made = (id === PETRIFIED ? "minecraft:oak_planks" : materialOf(catalog, id))?.replace(/_log$/, "_wood").replace(/(crimson|warped)_stem$/, "$1_hyphae");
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

/** How much of these columns, from 0 to 1, has roof going up on one side, down on the other, and level to the left and right. */
export function midSlope(columns: number[], heightOf: (column: number) => number | undefined, width: number): number {
  const middle = columns.filter((column) => {
    const own = heightOf(column)!;
    const [[left, right], [back, front]] = [[column % width ? heightOf(column - 1) : undefined, (column + 1) % width ? heightOf(column + 1) : undefined], [heightOf(column - width), heightOf(column + width)]];
    const level = (a?: number, b?: number) => a === own && b === own;
    const slope = (a?: number, b?: number) => a !== undefined && b !== undefined && a !== b && Math.min(a, b) <= own && Math.max(a, b) >= own;
    return (level(left, right) && slope(back, front)) || (level(back, front) && slope(left, right));
  });
  return columns.length ? middle.length / columns.length : 0;
}

/** The most of these columns that lie side by side at one height. */
export function flatTop(columns: number[], heightOf: (column: number) => number, width: number): number {
  const left = new Set(columns);
  let most = 0;
  for (const start of columns) {
    if (!left.delete(start)) continue;
    const piece = [start];
    for (const column of piece) for (const by of [column % width ? -1 : 0, (column + 1) % width ? 1 : 0, -width, width]) {
      if (left.has(column + by) && heightOf(column + by) === heightOf(column)) {
        left.delete(column + by);
        piece.push(column + by);
      }
    }
    most = Math.max(most, piece.length);
  }
  return most;
}

/** Whether these points, across and up, lie on four arms about as long as each other, as an X or a plus. A gable has only the upper two. */
function onFourArms(points: number[][]): boolean {
  const [low, high] = [Math.min, Math.max].map((end) => [0, 1].map((axis) => points.reduce((most, point) => end(most, point[axis]), points[0][axis])));
  const [wide, tall] = [0, 1].map((axis) => high[axis] - low[axis] + 1);
  if (Math.min(wide, tall) < SAIL_SPAN || Math.abs(wide - tall) > 1) return false;
  const from = points.map((point) => point.map((value, axis) => value - (low[axis] + high[axis]) / 2));
  const beside = Math.max(1.5, wide * BESIDE_ARM);
  const hasArms = (arms: ((across: number, up: number) => boolean)[]) => {
    const on = arms.map((arm) => from.filter(([across, up]) => arm(across, up)).length);
    return on.reduce((sum, count) => sum + count, 0) >= points.length * ON_ARMS && Math.min(...on) >= points.length * EACH_ARM;
  };
  const sides = [-1, 1];
  return (
    hasArms(sides.flatMap((a) => sides.map((b) => (across: number, up: number) => across * a > 0 && up * b > 0 && Math.abs(Math.abs(across) - Math.abs(up)) <= beside))) ||
    hasArms(sides.flatMap((a) => [(across: number, up: number) => across * a > Math.abs(up) && Math.abs(up) <= beside, (across: number, up: number) => up * a > Math.abs(across) && Math.abs(across) <= beside]))
  );
}

/** Whether these blocks are a windmill's sails: most of them in an upright sheet this thick, on four arms. */
export function isSails(cells: number[], width: number, layer: number, thick = 2): boolean {
  const at = cells.map((cell) => [cell % width, Math.floor(cell / layer), Math.floor((cell % layer) / width)]);
  return [0, 2].some((deep) => {
    const starts = new Set(at.map((point) => point[deep]));
    const sheets = [...starts].map((start) => at.filter((point) => point[deep] >= start && point[deep] < start + thick));
    const most = sheets.reduce((best, sheet) => (sheet.length > best.length ? sheet : best), []);
    return most.length >= Math.max(SAIL_CELLS, cells.length * IN_SHEET) && onFourArms(most.map((point) => [point[2 - deep], point[1]]));
  });
}

/** Whether these blocks, at least one for each arm, are all among some sails or at their tips. */
export function inSails(cells: number[], sails: number[], width: number, layer: number): boolean {
  const at = (cell: number) => [cell % width, Math.floor(cell / layer), Math.floor((cell % layer) / width)];
  const own = sails.map(at);
  const ends = [0, 1, 2].map((axis) => own.reduce(([low, high], point) => [Math.min(low, point[axis]), Math.max(high, point[axis])], [Infinity, -Infinity]));
  const deep = ends[0][1] - ends[0][0] < ends[2][1] - ends[2][0] ? 0 : 2;
  return cells.length >= 4 && cells.every((cell) => at(cell).every((value, axis) => value >= ends[axis][0] - (axis === deep ? 0 : 1) && value <= ends[axis][1] + (axis === deep ? 0 : 1)));
}

/**
 * How much of these blocks, from 0 to 1, has at least two blocks of roof beside it, and how much roof there is around
 * those with nothing over them, seen from above.
 */
export function besideRoof(cells: number[], roof: ReadonlySet<number>, topOf: (column: number) => number | undefined, width: number, layer: number): { touching: number; around: number } {
  const own = new Set(cells);
  let touching = 0;
  let near = 0;
  let sides = 0;
  for (const cell of cells) {
    const column = cell % layer;
    const open = topOf(column) === cell;
    let beside = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const to = column + dx + dz * width;
      const inside = (column % width) + dx >= 0 && (column % width) + dx < width && to >= 0 && to < layer;
      const level = [-layer, 0, layer].map((up) => cell + dx + dz * width + up);
      if (inside) beside += level.filter((other) => roof.has(other) && !own.has(other)).length;
      const top = inside ? topOf(to) : undefined;
      if (!open || (top !== undefined && own.has(top) && level.includes(top))) continue;
      sides++;
      if (top !== undefined && roof.has(top) && level.includes(top)) near++;
    }
    if (beside >= 2) touching++;
  }
  return { touching: cells.length ? touching / cells.length : 0, around: sides ? near / sides : 0 };
}

/** What each of the build's own blocks is for, or null for a build too small to tell. */
export function buildParts(volume: SchematicVolume, sources: SwapSource[], catalog: SwapCatalog): PlacedSource[] | null {
  const layer = volume.width * volume.length;
  const body: { source: SwapSource; material: string }[] = [];
  const trim: SwapSource[] = [];
  const sometimes: SwapSource[] = [];
  const sands: SwapSource[] = [];
  const over = new Map<number, number>();
  for (const source of sources) {
    const shape = shapeOf(catalog.blocks.get(source.id)?.family);
    for (const cell of source.cells) if (cell > (over.get(cell % layer) ?? -1)) over.set(cell % layer, cell);
    if (SAND.test(source.id) && source.cells.length) sands.push(source);
    if (SOMETIMES_WALL.test(source.id) && source.cells.length) sometimes.push(source);
    const material = source.cells.length ? materialFor(catalog, source.id) : undefined;
    if (!material) continue;
    if (TRIM.test(shape)) trim.push(source);
    else if (BODY.test(shape)) body.push({ source, material });
  }
  const materials = new Map<string, Material>();
  const highest = new Map<number, { cell: number; material: Material; source: SwapSource }>();
  const perLayer: number[] = new Array(volume.height).fill(0);
  let low = Infinity;
  let high = 0;
  for (const { source, material: id } of body) {
    const material = materials.get(id) ?? { id, cells: 0, top: 0, height: 0, layers: new Array(volume.height).fill(0) };
    materials.set(id, material);
    for (const cell of source.cells) {
      const y = Math.floor(cell / layer);
      material.cells++;
      material.height += y;
      perLayer[y]++;
      material.layers[y]++;
      low = Math.min(low, y);
      high = Math.max(high, y);
      if (cell > (highest.get(cell % layer)?.cell ?? -1)) highest.set(cell % layer, { cell, material, source });
    }
  }
  const all = [...materials.values()].sort((a, b) => b.cells - a.cells);
  const total = all.reduce((sum, { cells }) => sum + cells, 0);
  const count = trim.reduce((sum, { cells }) => sum + cells.length, total);
  const different = new Set([...materials.keys(), ...trim.map(({ id }) => materialFor(catalog, id))]).size;
  if (!total || count < MIN_CELLS || different < MIN_MATERIALS) return null;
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
  const topOf = (column: number) => (highest.has(column) ? Math.floor(highest.get(column)!.cell / layer) : undefined);
  const blended = (of: Material | SwapSource) => midSlope(tops.get(of) ?? [], topOf, volume.width) >= MID_SLOPE;
  const ridged = (of: Material | SwapSource) => !blended(of) && isRidge(tops.get(of) ?? [], volume.width);
  const byTop = rest.filter(({ top }) => top).sort((a, b) => b.top - a.top);
  // On a small roof there can be more ridge or edge than roof.
  const columns = new Set(highest.keys());
  const inside = byTop.length && !blended(byTop[0]) && (ridged(byTop[0]) || isRim(tops.get(byTop[0])!, columns, volume.width)) ? byTop.find((other) => other.top >= byTop[0].top * ALSO_ROOF && !ridged(other) && !isRim(tops.get(other)!, columns, volume.width)) : undefined;
  const roof = inside ?? byTop[0];
  /** What a block that is in the roof, but not the main one, does there. */
  const inRoof = (of: Material | SwapSource, material: string): Role => (ridged(of) ? "ridge" : roof && alike(material, roof.id) ? "roof" : "blend");
  if (roof) {
    put(roof, "roof");
    if (inside) put(byTop[0], "ridge");
    for (const other of rest) {
      const enough = other.top >= roof.top * ALSO_ROOF || (other.top >= MIXED_IN && blended(other));
      if (placed.has(other) || !enough || other.top / other.cells < roof.top / roof.cells / 2) continue;
      put(other, inRoof(other, other.id));
    }
  }
  const others = rest.filter((other) => !placed.has(other));
  let below = 0;
  const most = perLayer.findIndex((cells) => (below += cells) >= total * MOST);
  const mean = ({ cells, height }: Material) => height / cells;
  const isLow = (material: Material) => (mean(material) - low) / Math.max(1, most - low) < LOW;
  // A spire or dormer above the roof, in a shade of its color.
  if (roof) for (const other of others) if (mean(other) > mean(roof) && sameHue(other.id, roof.id)) put(other, "roof");
  const left = others.filter((other) => !placed.has(other));
  const walls = left.filter((material) => !isLow(material));
  // Planks that lie low are floors.
  for (const material of left.filter(isLow)) put(material, PLANKS.test(material.id) ? "trim" : "base");
  walls.forEach((material, i) => put(material, !i || material.cells >= total * FEW ? "wall" : "accent"));
  // A small flat roof beside larger ones.
  for (const material of left) {
    const on = tops.get(material) ?? [];
    const flat = placed.get(material) === "accent" ? flatTop(on, (column) => Math.floor(highest.get(column)!.cell / layer), volume.width) : 0;
    if (roof && flat >= FLAT_ROOF && flat >= on.length * ONE_PIECE) put(material, "roof");
  }
  // A little of something that looks like the wall or the roof is part of it, and so is more of it all over the wall.
  const aboveBase = (y: number) => (y - low) / Math.max(1, most - low) >= LOW;
  const mixedIn = ({ cells, layers }: Material) => layers.reduce((sum, count, y) => sum + (aboveBase(y) ? count : 0), 0) > cells * ABOVE_BASE;
  const roofCells = new Set(body.filter(({ material }) => /^(roof|blend)$/.test(placed.get(materials.get(material)!)!)).flatMap(({ source }) => source.cells));
  const highestAt = (column: number) => highest.get(column)?.cell;
  const beside = (cells: number[]) => besideRoof(cells, roofCells, highestAt, volume.width, layer);
  const main = all.filter((material) => /^(wall|roof|blend)$/.test(placed.get(material)!));
  for (const material of left) {
    if ((material.cells >= total * FEW && !mixedIn(material)) || !/^(accent|base)$/.test(placed.get(material)!)) continue;
    const { touching, around } = beside(body.filter((other) => other.material === material.id).flatMap(({ source }) => source.cells));
    const nearRoof = (touching >= TOUCHES && around >= ODD_AROUND) || (roof && material.top / material.cells >= roof.top / roof.cells / 2);
    const like = main.find((other) => (nearRoof || placed.get(other) === "wall") && other.cells > material.cells && alike(other.id, material.id) && (placed.get(material) === "accent" || placed.get(other) === "wall"));
    if (like) put(material, placed.get(like)!);
  }
  /** Concrete powder on the roof, where that has more of its color. */
  const powders = sometimes.filter(
    ({ id, cells }) =>
      cells.filter((cell) => over.get(cell % layer) === cell && Math.floor(cell / layer) > low + (high - low) * LOW).length > cells.length / 2 &&
      main.some((other) => placed.get(other) !== "wall" && (alike(other.id, id) || sameHue(other.id, id))),
  );
  const isWallSand = ({ id, cells }: SwapSource) =>
    cells.length >= total * SAND_ENOUGH &&
    cells.filter((cell) => over.get(cell % layer) !== cell).length >= cells.length * SAND_COVERED &&
    cells.filter((cell) => aboveBase(Math.floor(cell / layer))).length > cells.length * ABOVE_BASE &&
    main.some((other) => placed.get(other) === "wall" && alike(other.id, id));
  const accents = all.filter((material) => placed.get(material) === "accent");
  /** Stairs and slabs mixed into the roof, of a material that is mostly used elsewhere. */
  const onRoof = (source: SwapSource) =>
    roof && /^(stairs|slab)$/.test(shapeOf(catalog.blocks.get(source.id)?.family)) && (tops.get(source)?.length ?? 0) / source.cells.length >= Math.max(0.5, roof.top / roof.cells / 2);
  const isFlight = ({ id }: SwapSource) => /^(stairs|slab)$/.test(shapeOf(catalog.blocks.get(id)?.family));
  const open = ({ cells }: SwapSource) => cells.filter((cell) => highestAt(cell % layer) === cell).length / cells.length;
  /** The roof or blend of the same color, for stairs and slabs of a lower roof. */
  const lowerRoof = (source: SwapSource, material: string) =>
    isFlight(source) ? main.find((other) => /^(roof|blend)$/.test(placed.get(other)!) && alike(other.id, material)) : undefined;
  /** What is left over in the roof: blocks with roof all around, and a few odd stairs and slabs. */
  const strays = (source: SwapSource) => {
    const { touching, around } = beside(source.cells);
    const flight = isFlight(source);
    const odd = flight && source.cells.length <= ODD_ONES && touching >= ODD_TOUCH && around >= ODD_AROUND;
    return odd || (source.cells.length >= MIXED_IN && (flight || open(source) >= OPEN) && touching >= IN_ROOF && around >= ROOF_AROUND);
  };
  const sails = body.filter(({ source, material }) => /^(roof|ridge|blend|accent)$/.test(placed.get(materials.get(material)!)!) && isSails(source.cells, volume.width, layer)).map(({ source }) => source);
  const isTrapdoorSail = (id: string, cells: number[]) => cells.length >= SAIL_TRAPDOORS && shapeOf(catalog.blocks.get(id)?.family) === "trapdoor" && isSails(cells, volume.width, layer, SAIL_THICK);
  return [
    ...body.map(({ source, material: id }) => {
      const material = materials.get(id)!;
      const part = placed.get(material)!;
      if (/^(roof|ridge|blend|accent)$/.test(part) && (sails.includes(source) || sails.some((sail) => inSails(source.cells, sail.cells, volume.width, layer)))) return { id: source.id, part: "sail" as const, turn: 0 };
      if (/^(base|wall|accent|trim)$/.test(part) && onRoof(source)) return { id: source.id, part: inRoof(source, id), turn: 0 };
      const same = part === "accent" ? lowerRoof(source, id) : undefined;
      if (same) return { id: source.id, part: placed.get(same)!, turn: 0 };
      if (/^(base|wall|accent|trim)$/.test(part) && strays(source)) return { id: source.id, part: "blend" as const, turn: 0 };
      return { id: source.id, part, turn: Math.max(0, accents.indexOf(material)) };
    }),
    ...powders.map(({ id }) => ({ id, part: "blend" as const, turn: 0 })),
    ...sometimes.filter((source) => !powders.includes(source) && main.some((other) => placed.get(other) === "wall" && (alike(other.id, source.id) || sameHue(other.id, source.id)))).map(({ id }) => ({ id, part: "wall" as const, turn: 0 })),
    ...sands.filter(isWallSand).map(({ id }) => ({ id, part: "wall" as const, turn: 0 })),
    ...trim.map(({ id, cells }) => ({ id, part: isTrapdoorSail(id, cells) ? "sail" as const : "trim" as const, turn: 0 })),
  ];
}

/** A combination on offer for a whole build, and the swaps that put it there. */
export type BuildPalette = { id: string; name: string; blocks: string[]; swaps: SwapChoice };

const STAIRS = "minecraft:oak_stairs";

/** The materials that can stand in for one, nearest in color first. */
function standIns(block: string): readonly string[] {
  let found = stoodIn.get(block);
  if (!found) {
    const id = `minecraft:${block}`;
    found = Object.keys(BLOCK_COLORS)
      .filter((other) => other !== block && !TURNS.test(other) && difference(id, `minecraft:${other}`) < STANDS_IN)
      .sort((a, b) => difference(id, `minecraft:${a}`) - difference(id, `minecraft:${b}`));
    stoodIn.set(block, found);
  }
  return found;
}

/** Looked for once for each block: the colors never change, and every build asks for the same few. */
const stoodIn = new Map<string, readonly string[]>();

/** How light a block is, from 0 to 100. */
const lightness = (block: string) => BLOCK_COLORS[block]?.[0] ?? 0;

/** The swaps for every combination. A block stays as built when none of the combination comes in its shape. */
export function buildPalettes(catalog: SwapCatalog, placed: PlacedSource[]): BuildPalette[] {
  const fits = new Map(placed.map(({ id }) => [id, new Set(mixable(catalog, id).map((block) => block.id))]));
  const stairs = new Set(mixable(catalog, STAIRS).map((block) => block.id));
  const hasStairs = (block: string) => fitted(catalog, `minecraft:${block}`, STAIRS, stairs) !== undefined;
  const made = new Map(placed.map(({ id }) => [id, materialFor(catalog, id) ?? id]));
  const masonry = placed.filter(({ id, part }) => part === "wall" && !PLANKS.test(made.get(id)!)).map(({ id }) => made.get(id)!);
  // Wood in a wall is a beam, unless it is there for its color among stone or clay.
  const isBeam = ({ id }: PlacedSource) => PLANKS.test(made.get(id)!) && !masonry.some((other) => alike(other, made.get(id)!));
  return COMBINATIONS.map(({ id, name, blocks }) => {
    const at = BUILD_PARTS[id];
    // Ridges stand out from the roof, and are mostly stairs.
    const ridge = [at.trim, at.base, at.wall, at.post, ...blocks].find((block) => block !== at.roof && hasStairs(block)) ?? at.roof;
    const main = [at.wall, at.roof, at.post, at.base, at.trim];
    const accents = blocks.filter((block) => !main.includes(block));
    const likeWall = standIns(at.wall);
    // Sails are canvas: the lightest first, and never metal. They stay as built rather than look like the roof.
    const sails = blocks
      .filter((block) => block !== at.roof)
      .sort((a, b) => lightness(b) - lightness(a))
      .flatMap((block) => [block, ...standIns(block).filter((other) => other !== at.roof && other !== "iron_block" && !other.includes("copper"))]);
    const swaps: SwapChoice = {};
    for (const source of placed) {
      const own = source.part === "ridge" || source.part === "sail" ? ridge : source.part === "blend" ? ROOF_BLENDS[at.roof] ?? at.roof : source.part === "accent" ? accents[source.turn % accents.length] ?? at.trim : at[source.part];
      const choices = source.part === "sail" ? sails : [own, ...(source.part === "wall" && !isBeam(source) ? likeWall : source.part === "blend" ? [at.roof] : []), at.trim, at.roof, at.wall, at.base, ...blocks];
      for (const block of choices) {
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
