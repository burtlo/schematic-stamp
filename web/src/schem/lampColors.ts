/** Colors of the light lamps give in the pretty view, 0 to 255. In the plain game all block light is one color. */
export type Tone = readonly [number, number, number];

/** Torches, lanterns, glowstone and whatever has no color of its own. */
export const WARM: Tone = [255, 158, 77];

/** First match wins. */
const TONES: [RegExp, Tone][] = [
  [/^soul_/, [70, 185, 255]],
  [/^redstone_(wall_)?torch$|redstone_ore$/, [255, 52, 22]],
  [/^copper_(wall_)?torch$|copper_lantern$/, [130, 255, 150]],
  [/^(sea_lantern|beacon|conduit)$/, [165, 220, 255]],
  [/^sea_pickle$|^glow_lichen$/, [140, 235, 185]],
  [/^end_rod$/, [250, 215, 245]],
  [/^(nether_portal|crying_obsidian|respawn_anchor|enchanting_table)$|amethyst/, [165, 80, 255]],
  [/^ochre_froglight$/, [255, 205, 105]],
  [/^verdant_froglight$/, [160, 255, 150]],
  [/^pearlescent_froglight$/, [255, 160, 235]],
  [/^(lava|lava_cauldron|fire|magma_block)$/, [255, 112, 36]],
];
const CANDLES: Record<string, Tone> = {
  white: [255, 225, 190], light_gray: [220, 210, 195], gray: [170, 160, 150], black: [150, 120, 140], brown: [225, 130, 70], red: [255, 70, 50],
  orange: [255, 135, 45], yellow: [255, 210, 80], lime: [160, 255, 80], green: [100, 215, 80], cyan: [70, 215, 215], light_blue: [110, 195, 255],
  blue: [85, 110, 255], purple: [175, 85, 255], magenta: [240, 95, 230], pink: [255, 145, 185],
};

export function lampTone(block: string): Tone {
  const name = block.replace(/^[a-z0-9_.-]+:/, "");
  const candle = /^(\w+)_candle(?:_cake)?$/.exec(name)?.[1];
  return (candle && CANDLES[candle]) || TONES.find(([pattern]) => pattern.test(name))?.[1] || WARM;
}
