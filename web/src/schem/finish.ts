/** How blocks catch the light in the pretty view: how glossy they are, and which glow without lighting anything around them. */

/** Surfaces that glow only where their texture is colorful: the ore in the stone, not the stone. Numbered on from `WATER` and `GLASS`. */
export const EMBER = 3;
/** The same for flowers, whose leaves and stems stay as they are. */
export const PETAL = 4;

/** Added to the number of a corner that moves in the wind. */
export const SWAY = 8;

export type Finish = {
  /** 0 to 255, from matt to mirror. */
  gloss: number;
  /** Light it seems to give off, 0 to 15. */
  glow: number;
  /** `EMBER`, `PETAL`, or 0 for a block without a glow of its own. */
  kind: number;
  /** What the wind moves: the whole block, only its upper part, or nothing. */
  sways?: "whole" | "top";
};

/** First match wins; names of stairs, slabs and walls carry their material's. */
const GLOSS: [RegExp, number][] = [
  [/_ore$|^raw_|concrete_powder|_wool$|_carpet$|^(mossy_)?cobble|leaves$|_log$|_wood$|^(dirt|coarse_dirt|rooted_dirt|podzol|mud|gravel|sand|red_sand|moss_block|hay_block)$/, 0],
  [/^(iron|gold|diamond|netherite)_block$|^(packed_ice|blue_ice)$|glazed_terracotta$/, 0.9],
  [/^(waxed_)?(cut_|chiseled_)?copper|^copper_|^(iron_bars|iron_door|iron_trapdoor|chain|iron_chain|anvil|chipped_anvil|damaged_anvil|cauldron|hopper|bell|lightning_rod|heavy_core)$/, 0.8],
  [/exposed_(cut_|chiseled_)?copper/, 0.65],
  [/weathered_(cut_|chiseled_)?copper/, 0.45],
  [/oxidized_(cut_|chiseled_)?copper/, 0.3],
  [/^(emerald_block|lapis_block|redstone_block|amethyst_block|obsidian|crying_obsidian|honeycomb_block)$/, 0.7],
  [/^polished_|^smooth_quartz|^quartz_|_quartz_|^chiseled_quartz|^sea_lantern$|^(dark_)?prismarine|^purpur/, 0.55],
  [/_tiles?(_|$)|^smooth_|^calcite$|^bone_block$|^resin_brick|^chiseled_resin/, 0.4],
  [/_concrete$|nether_brick|^end_stone_brick|deepslate_brick|^snow(_block)?$|^powder_snow$/, 0.3],
  [/brick|terracotta$|_planks$|^stripped_|^bamboo_(block|mosaic)|_(stairs|slab|fence|fence_gate|door|trapdoor)$|^(bookshelf|chiseled_bookshelf|barrel|crafting_table|lectern|composter)$/, 0.16],
];

const FLOWER = /^(dandelion|poppy|blue_orchid|allium|[a-z]+_tulip|cornflower|torchflower|pink_petals|wildflowers|sunflower|lilac|rose_bush|peony|open_eyeblossom|spore_blossom|cactus_flower)$/;

const LOOSE = /_leaves$|^(vine|hanging_roots|spanish_moss|pale_hanging_moss)$/;
const ROOTED = /^(short_grass|tall_grass|fern|large_fern|bush|dead_bush|short_dry_grass|tall_dry_grass|[a-z_]+_sapling|wheat|carrots|potatoes|beetroots|sweet_berry_bush)$/;

const GLOW: [RegExp, number, number][] = [
  [/^redstone_block$/, 9, EMBER],
  [/^(lapis_block|emerald_block)$/, 6, EMBER],
  [/^(deepslate_)?(iron|gold|copper|diamond|emerald|lapis|redstone)_ore$|^nether_(gold|quartz)_ore$/, 8, EMBER],
  [FLOWER, 5, PETAL],
];

const MATT: Finish = { gloss: 13, glow: 0, kind: 0 };
const known = new Map<string, Finish>();

/** The finish of a block, by its id without its state. */
export function finishOf(block: string): Finish {
  let finish = known.get(block);
  if (finish) return finish;
  const name = block.replace(/^[a-z0-9_.-]+:/, "");
  const gloss = GLOSS.find(([pattern]) => pattern.test(name))?.[1];
  const glow = GLOW.find(([pattern]) => pattern.test(name));
  const sways = LOOSE.test(name) ? "whole" : ROOTED.test(name) || (FLOWER.test(name) && !/^(pink_petals|wildflowers|spore_blossom|cactus_flower)$/.test(name)) ? "top" : undefined;
  finish = gloss === undefined && !glow && !sways ? MATT : { gloss: Math.round(255 * (gloss ?? 0.05)), glow: glow?.[1] ?? 0, kind: glow?.[2] ?? 0, sways };
  known.set(block, finish);
  return finish;
}
