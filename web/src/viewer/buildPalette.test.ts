import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { type PlacedSource, alike, besideRoof, BUILD_PARTS, buildPalettes, buildParts, flatTop, inSails, isRidge, isRim, isSails, midSlope, ROOF_BLENDS, sameHue, wears } from "./buildPalette";
import { swapCatalog, swapSources } from "./blockSwap";
import { COMBINATIONS } from "./texture";

const solids = [...new Set([...COMBINATIONS.flatMap(({ blocks }) => blocks), "stone", "white_wool", "birch_wood", "white_concrete", "iron_block", "dirt", "nether_bricks"])];
const shaped = ["stone_stairs", "prismarine_stairs", "nether_brick_stairs", "cherry_stairs", "oak_stairs", "sandstone_stairs", "quartz_stairs", "oak_door", "cherry_door", "spruce_door"];
const catalog = swapCatalog({
  solids: solids.map((id) => [`minecraft:${id}`, id, 1]),
  blocks: [
    ...solids.map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, "solid"]),
    ...shaped.map((id): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, id, id.endsWith("door") ? "door" : "stairs"]),
    ["minecraft:lantern", "minecraft:lantern", "lantern", "lantern"],
    ["minecraft:sand", "minecraft:sand", "sand", "concrete_powder"],
    ...["oak", "cherry", "bamboo"].map((wood): [string, string, string, string] => [`minecraft:${wood}_trapdoor`, `minecraft:${wood}_trapdoor`, `${wood}_trapdoor`, "trapdoor"]),
  ],
  families: { solid: { props: {}, usual: {} }, concrete_powder: { props: {}, usual: {} }, trapdoor: { props: {}, usual: {} }, lantern: { props: {}, usual: {} }, stairs: { props: {}, usual: {} }, door: { props: { half: ["lower", "upper"] }, usual: { half: "lower" } } },
  looks: ["solid", "stairs", "door", "trapdoor"],
});

/** Layers from the ground up, each 5 by 5 of one block, with a post in the corner and a lantern on top. */
function house(layers: string[]): SchematicVolume {
  const palette = ["minecraft:air", ...new Set([...layers, "minecraft:birch_wood", "minecraft:lantern"])];
  const blocks = new Uint16Array(25 * (layers.length + 1));
  layers.forEach((block, y) => blocks.fill(palette.indexOf(block), y * 25, y * 25 + 25));
  for (let y = 0; y < layers.length - 1; y++) blocks[y * 25] = palette.indexOf("minecraft:birch_wood");
  blocks[layers.length * 25 + 12] = palette.indexOf("minecraft:lantern");
  return { width: 5, height: layers.length + 1, length: 5, palette, blocks } as SchematicVolume;
}
const S = "minecraft:stone";
const W = "minecraft:white_wool";
const cottage = house([S, S, W, W, W, W, "minecraft:nether_bricks", "minecraft:nether_brick_stairs"]);
const sources = swapSources(cottage, () => true);

describe("a palette for a whole build", () => {
  const placed = buildParts(cottage, sources, catalog)!;
  const part = (id: string) => placed.find((source) => source.id === `minecraft:${id}`)?.part;

  it("tells base, walls, posts and roof apart, and leaves lights alone", () => {
    assert.deepEqual(["stone", "white_wool", "birch_wood", "nether_bricks", "nether_brick_stairs", "lantern"].map(part), ["base", "wall", "post", "roof", "roof", undefined]);
  });

  it("gives each part its block, in the same shape", () => {
    const palettes = buildPalettes(catalog, placed);
    const mermaid = palettes.find(({ id }) => id === "combo-mermaid-cottage")!;
    const to = Object.fromEntries(Object.entries(mermaid.swaps).map(([from, swap]) => [from.slice(10), swap.to.slice(10)]));
    assert.deepEqual(to, { stone: "magenta_terracotta", white_wool: "cherry_planks", birch_wood: "oak_wood", nether_bricks: "prismarine", nether_brick_stairs: "prismarine_stairs" });
    assert.ok(wears(mermaid.swaps, mermaid, placed));
    assert.equal(wears({}, mermaid, placed), false);
    assert.ok(wears({ ...mermaid.swaps, "minecraft:lantern": { to: S } }, mermaid, placed), "other swaps do not count");
    assert.equal(wears({ ...mermaid.swaps, [S]: { to: W } }, mermaid, placed), false);
  });

  it("tells a ridge from blocks mixed into a roof", () => {
    const at = (test: (x: number, z: number) => boolean) => Array.from({ length: 400 }, (_, i) => i).filter((i) => test(i % 20, Math.floor(i / 20)));
    assert.ok(isRidge(at((x, z) => x === z || x === 19 - z), 20), "a hip roof's ridges");
    assert.ok(isRidge(at((x, z) => x === 0 || x === 19 || z === 0 || z === 19), 20), "an edge all around");
    assert.equal(isRidge(at((x, z) => x < 10 && z < 20), 20), false, "half the roof");
    assert.equal(isRidge(at((x, z) => x % 5 < 2 && z % 5 < 2), 20), false, "patches");
    assert.equal(isRidge(at((x, z) => z % 2 === 0 && (x === 0 || x === 19)), 20), false, "the two sides do not touch");
  });

  it("tells an edge two wide from the roof inside it", () => {
    const all = new Set(Array.from({ length: 225 }, (_, i) => i));
    const edge = (i: number) => Math.min(i % 15, 14 - (i % 15), Math.floor(i / 15), 14 - Math.floor(i / 15)) < 2;
    assert.ok(isRim([...all].filter(edge), all, 15));
    assert.equal(isRim([...all].filter((i) => !edge(i)), all, 15), false);
  });

  it("gives ridges the trim's block, or another with stairs where the roof has that", () => {
    const palettes = buildPalettes(catalog, [{ id: "minecraft:nether_brick_stairs", part: "ridge", turn: 0 }]);
    const on = (id: string) => palettes.find((palette) => palette.id === id)!.swaps["minecraft:nether_brick_stairs"]?.to;
    assert.equal(on("combo-mermaid-cottage"), "minecraft:cherry_stairs");
    assert.equal(on("combo-strawberry-shortcake"), "minecraft:sandstone_stairs");
  });

  it("gives a wall's stairs the nearest color where the wall's own block has none", () => {
    const palettes = buildPalettes(catalog, [{ id: "minecraft:stone_stairs", part: "wall", turn: 0 }]);
    const on = (id: string) => palettes.find((palette) => palette.id === id)!.swaps["minecraft:stone_stairs"]?.to;
    assert.equal(on("combo-amethyst-manor"), "minecraft:quartz_stairs", "bone block has no stairs");
    const beam = { id: "minecraft:oak_stairs", part: "wall" as const, turn: 0 };
    const among = (others: string[]) => buildPalettes(catalog, [beam, ...others.map((other) => ({ id: other, part: "wall" as const, turn: 0 }))]).find((palette) => palette.id === "combo-amethyst-manor")!.swaps[beam.id]?.to;
    assert.notEqual(among([]), "minecraft:quartz_stairs", "a beam stays wood or trim");
    assert.notEqual(among(["minecraft:white_wool"]), "minecraft:quartz_stairs", "also in a white wall");
    assert.equal(on("combo-mermaid-cottage"), "minecraft:cherry_stairs", "cherry has its own");
  });

  it("makes doors the trim's, and leaves a shape none of the blocks come in as built", () => {
    const door = [{ id: "minecraft:oak_door", part: "trim" as const, turn: 0 }];
    const palettes = buildPalettes(catalog, door);
    assert.equal(palettes.find(({ id }) => id === "combo-mermaid-cottage")!.swaps["minecraft:oak_door"].to, "minecraft:cherry_door");
    assert.deepEqual(palettes.find(({ id }) => id === "combo-key-lime-pie")!.swaps, {});
  });

  it("is not offered for something small or of few blocks", () => {
    assert.equal(buildParts(house([S]), swapSources(house([S]), () => true), catalog), null);
    const plain = { ...house([S, S, S, S, S]) };
    plain.blocks = plain.blocks.map((block) => (plain.palette[block] === "minecraft:birch_wood" ? plain.palette.indexOf(S) : block));
    assert.equal(buildParts(plain, swapSources(plain, () => true), catalog), null);
  });

  it("takes a few blocks that look like the wall for the wall", () => {
    const mixed = house([S, S, W, W, W, "minecraft:white_concrete", W, W, "minecraft:iron_block", W, W, "minecraft:nether_bricks", "minecraft:nether_brick_stairs"]);
    const roles = buildParts(mixed, swapSources(mixed, () => true), catalog)!;
    for (const id of ["white_wool", "white_concrete", "iron_block"]) assert.equal(roles.find((source) => source.id === `minecraft:${id}`)?.part, "wall", id);
  });

  it("takes sand packed into a wall for the wall, and leaves sand on the ground or beside other walls", () => {
    const wall = "minecraft:smooth_sandstone";
    const sand = "minecraft:sand";
    const roofed = ["minecraft:nether_bricks", "minecraft:nether_brick_stairs"];
    const part = (layers: string[]) => {
      const build = house(layers);
      return buildParts(build, swapSources(build, () => true), catalog)!.find((source) => source.id === sand)?.part;
    };
    assert.equal(part([S, S, wall, wall, sand, wall, sand, wall, ...roofed]), "wall");
    assert.equal(part([sand, S, wall, wall, wall, wall, wall, wall, ...roofed]), undefined, "ground");
    assert.equal(part([S, S, W, W, sand, W, sand, W, ...roofed]), undefined, "nothing like the wall");
  });

  it("measures a flat top", () => {
    const columns = [0, 1, 2, 10, 11, 12, 25];
    assert.equal(flatTop(columns, () => 4, 10), 6);
    assert.equal(flatTop(columns, (column) => column % 10, 10), 2, "steps are not flat");
    assert.equal(flatTop([9, 10], () => 4, 10), 1, "the edges of two rows do not touch");
  });

  it("knows a windmill's sails from a gable", () => {
    const at = (x: number, y: number, z = 0) => x + z * 10 + y * 100;
    const arms = [0, 1, 2, 4, 5, 6];
    const cross = arms.flatMap((i) => [at(i, i), at(6 - i, i)]);
    assert.ok(isSails(cross, 10, 100), "an X");
    assert.ok(isSails(arms.flatMap((i) => [at(0, i, i), at(0, i, 6 - i)]), 10, 100), "facing the other way");
    assert.ok(isSails(arms.flatMap((i) => [at(3, i), at(i, 3)]), 10, 100), "a plus");
    assert.ok(isSails([...cross, at(9, 0, 5), at(9, 1, 5)], 10, 100), "with a little of the block elsewhere");
    assert.ok(isSails([...cross, ...cross.map((cell) => cell + 20)], 10, 100, 3), "cloth on both sides of a frame");
    assert.equal(isSails([0, 1, 2, 3, 4].flatMap((i) => [at(i, i), at(9 - i, i)]), 10, 100), false, "a gable");
    assert.equal(isSails(Array.from({ length: 49 }, (_, i) => at(i % 7, Math.floor(i / 7))), 10, 100), false, "a wall");
  });

  it("tells blocks blended into a roof from its edges", () => {
    // A gable roof 10 wide and 10 deep, going up to the middle from both sides.
    const heightOf = (column: number) => (column >= 0 && column < 100 ? 5 - Math.abs((column % 10) - 4.5) : undefined);
    const roof = Array.from({ length: 100 }, (_, column) => column);
    const gable = roof.filter((column) => column < 10 || column >= 90);
    assert.equal(midSlope(gable, heightOf, 10), 0, "nothing beside it on one side");
    assert.equal(midSlope(roof.filter((column) => column % 10 === 0), heightOf, 10), 0, "the eaves");
    assert.equal(midSlope(roof.filter((column) => column % 10 === 3 && !gable.includes(column)), heightOf, 10), 1);
    assert.ok(midSlope(roof.filter((column) => (column * 7) % 3 === 0), heightOf, 10) >= 0.4, "scattered over the slopes");
    assert.equal(midSlope([], heightOf, 10), 0);
  });

  it("finds the two blocks of a striped roof, and the edging around it", () => {
    const palette = ["minecraft:air", "minecraft:stone", "minecraft:oak_planks", "minecraft:cherry_planks", "minecraft:prismarine"];
    const blocks = new Uint16Array(13 * 12 * 13);
    for (let z = 0; z < 12; z++) for (let x = 0; x < 13; x++) {
      const up = Math.min(x, 12 - x);
      if (!up || z % 11 === 0) for (let y = 0; y < 6; y++) blocks[y * 156 + z * 13 + x] = 1;
      blocks[(6 + up) * 156 + z * 13 + x] = z % 11 === 0 || up === 6 ? 4 : z % 4 < 2 ? 2 : 3;
    }
    const build = { width: 13, height: 13, length: 12, palette, blocks } as unknown as SchematicVolume;
    const placed = buildParts(build, swapSources(build, () => true), catalog)!;
    const part = (id: string) => placed.find((source) => source.id === `minecraft:${id}`)?.part;
    assert.deepEqual([part("oak_planks"), part("cherry_planks")].sort(), ["blend", "roof"]);
    assert.equal(part("prismarine"), "ridge");
  });

  it("tells what sits in a roof from what stands beside it", () => {
    const roof = new Set(Array.from({ length: 100 }, (_, cell) => cell + 300).filter((cell) => cell !== 344 && cell % 10 < 8));
    const topOf = (column: number) => (roof.has(column + 300) || column === 44 ? column + 300 : column);
    assert.deepEqual(besideRoof([344], roof, topOf, 10, 100), { touching: 1, around: 1 });
    const edge = Array.from({ length: 10 }, (_, z) => 308 + z * 10);
    const beside = besideRoof(edge, roof, (column) => (column % 10 === 8 ? column + 300 : topOf(column)), 10, 100);
    assert.equal(beside.touching, 1);
    assert.ok(beside.around < 0.6, "nothing on its other side");
    assert.deepEqual(besideRoof([], roof, topOf, 10, 100), { touching: 0, around: 0 });
  });

  it("gives a blended roof two blocks that are near in color and come as stairs", () => {
    const placed: PlacedSource[] = [{ id: "minecraft:oak_planks", part: "roof", turn: 0 }, { id: "minecraft:birch_planks", part: "blend", turn: 0 }];
    for (const { roof } of Object.values(BUILD_PARTS)) assert.ok(ROOF_BLENDS[roof] || roof === "purpur_block", roof);
    const lodge = buildPalettes(catalog, placed).find(({ id }) => id === "combo-mermaid-cottage")!;
    assert.equal(lodge.swaps["minecraft:oak_planks"]?.to, "minecraft:prismarine");
    assert.ok(["minecraft:prismarine_bricks", "minecraft:prismarine"].includes(lodge.swaps["minecraft:birch_planks"]?.to ?? ""));
  });

  it("counts what is only at the tips of the sails with them", () => {
    const at = (x: number, y: number, z = 4) => x + z * 10 + y * 100;
    const spars = [2, 3, 5, 6].flatMap((i) => [at(4, i), at(i, 4)]);
    const tips = [at(4, 1), at(4, 7), at(1, 4), at(7, 4)];
    assert.ok(inSails(tips, spars, 10, 100));
    assert.equal(inSails([...tips, at(4, 1, 2)], spars, 10, 100), false, "also in the house behind");
    assert.equal(inSails([...tips, at(9, 4)], spars, 10, 100), false, "beyond the tips");
    assert.equal(inSails([at(4, 4)], spars, 10, 100), false, "only the hub");
  });

  it("gives sails the lightest color, in a shape that has it", () => {
    const sails = (combo: string) => buildPalettes(catalog, [{ id: "minecraft:stone_stairs", part: "sail", turn: 0 }]).find(({ id }) => id === combo)!.swaps["minecraft:stone_stairs"]?.to;
    assert.equal(sails("combo-amethyst-manor"), "minecraft:quartz_stairs", "bone block has no stairs");
    assert.equal(sails("combo-strawberry-shortcake"), "minecraft:sandstone_stairs");
  });

  it("finds sails made of trapdoors, but not shutters, and leaves them as built rather than the roof's color", () => {
    const trapdoor = "minecraft:oak_trapdoor";
    const part = (arms: number[]) => {
      const small = house([S, S, W, W, W, W, W, "minecraft:nether_bricks", "minecraft:nether_brick_stairs"]);
      const blocks = new Uint16Array(81 * small.height);
      small.blocks.forEach((block, i) => (blocks[Math.floor(i / 25) * 81 + Math.floor((i % 25) / 5) * 9 + (i % 5)] = block));
      for (const i of arms) for (const cell of [i * 81 + 7 * 9 + 3, 3 * 81 + 7 * 9 + i]) blocks[cell] = small.palette.length;
      const build = { ...small, width: 9, length: 9, palette: [...small.palette, trapdoor], blocks } as SchematicVolume;
      return buildParts(build, swapSources(build, () => true), catalog)!.find((source) => source.id === trapdoor)?.part;
    };
    assert.equal(part([0, 1, 2, 4, 5, 6]), "sail");
    assert.equal(part([0, 1, 5, 6]), "trim", "eight are shutters");
    const sails = (combo: string) => buildPalettes(catalog, [{ id: trapdoor, part: "sail", turn: 0 }]).find(({ id }) => id === combo)!.swaps[trapdoor]?.to;
    assert.equal(sails("combo-mermaid-cottage"), "minecraft:cherry_trapdoor");
    assert.equal(sails("combo-mustard-and-moss"), undefined, "bamboo is the roof");
  });

  it("knows what looks alike and what is a shade of the same color", () => {
    assert.ok(alike("minecraft:white_concrete", "minecraft:white_wool"));
    assert.equal(alike("minecraft:stone", "minecraft:white_wool"), false);
    assert.ok(sameHue("minecraft:prismarine", "minecraft:warped_planks"));
    assert.equal(sameHue("minecraft:prismarine", "minecraft:bricks"), false);
    assert.equal(sameHue("minecraft:stone", "minecraft:andesite"), false, "grays have no hue");
  });

  it("has parts for every combination, from its own blocks", () => {
    assert.deepEqual(Object.keys(BUILD_PARTS).sort(), COMBINATIONS.map(({ id }) => id).sort());
    for (const { id, blocks } of COMBINATIONS) for (const block of Object.values(BUILD_PARTS[id])) assert.ok(blocks.includes(block), `${id}: ${block}`);
  });
});
