import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { standChanges, stepExtras, stepWork, occupiedBox } from "../viewer/buildSteps";
import { onSlope, readStands, standItems, type Stand } from "./armorStand";
import { buildSchematicMesh, type McAssets } from "./meshBuild";
import type { SchematicVolume } from "./parseSchem";

const EMPTY = new Set(["minecraft:air"]);
const BARE = "minecraft:armor_stand[rotation=0]";
const HAT = "minecraft:armor_stand[rotation=0,head=iron_helmet]";
const stand = (x: number, state = BARE): Stand => ({ x, y: 0, z: 0.5, state });
const volume = (...stands: Stand[]): SchematicVolume => ({ width: 4, height: 2, length: 1, palette: ["minecraft:air", "minecraft:stone"], blocks: new Uint16Array(8), stands });

it("reads where a stand is, the way it faces and what it wears", () => {
  const item = (id: string) => ({ id, count: 1 });
  const id = "minecraft:armor_stand";
  assert.deepEqual(
    readStands({
      Entities: [
        { Id: id, Pos: [0.5, 1, 1.4375], Rotation: [180, 0], equipment: { feet: item("minecraft:iron_boots"), head: item("minecraft:iron_helmet") } },
        { Id: id, Pos: [1, 0, 1], Data: { Rotation: [-90, 0], ArmorItems: [{}, {}, {}, item("minecraft:carved_pumpkin")] } },
        { Id: id, Pos: [1, 0, 1], Invisible: 1 },
        { Id: "minecraft:pig", Pos: [1, 0, 1] },
      ],
    }),
    [
      { x: 0.5, y: 1, z: 1.4375, state: "minecraft:armor_stand[rotation=4,head=iron_helmet,feet=iron_boots]" },
      { x: 1, y: 0, z: 1, state: "minecraft:armor_stand[rotation=6,head=carved_pumpkin]" },
    ],
  );
  assert.deepEqual(standItems(stand(0, HAT)), ["minecraft:armor_stand", "minecraft:iron_helmet"]);
  assert.deepEqual(standItems(stand(0)), ["minecraft:armor_stand"]);
});

it("reads carts and sheep, and lists a cart but no sheep", () => {
  const read = readStands({
    Entities: [
      { Id: "minecraft:hopper_minecart", Pos: [1.5, 1.0625, 0.5], Rotation: [90, 0] },
      { Id: "minecraft:sheep", Pos: [2.5, 1, 0.5], Rotation: [0, 0], Color: 14, Sheared: 1 },
    ],
  });
  assert.deepEqual(read.map((each) => each.state), ["minecraft:hopper_minecart[rotation=2]", "minecraft:sheep[rotation=0,color=red,sheared=true]"]);
  assert.deepEqual(read.flatMap(standItems), ["minecraft:hopper_minecart"]);
});

it("tilts a cart on a sloped rail, and leaves one on a flat rail level", () => {
  const cart = { x: 1.5, y: 1.5625, z: 0.5, state: "minecraft:minecart[rotation=6]" };
  const rail = (shape: string) => (_x: number, y: number) => (y === 1 ? `minecraft:powered_rail[powered=false,shape=${shape}]` : "minecraft:stone");
  assert.equal(onSlope(cart, rail("ascending_west")).state, "minecraft:minecart[rotation=6,uphill=west]");
  assert.equal(onSlope(cart, rail("east_west")).state, cart.state);
});

describe("standChanges", () => {
  it("tells a pushed stand from one taken away and another put down", () => {
    assert.deepEqual(standChanges(volume(stand(0.5)), volume(stand(0.75))).set, [{ from: stand(0.5), to: stand(0.75) }]);
    assert.deepEqual(standChanges(volume(stand(0.5)), volume(stand(3.5))), { placed: [stand(3.5)], removed: [stand(0.5)], set: [] });
    assert.deepEqual(standChanges(volume(stand(0.5)), volume(stand(0.5))), { placed: [], removed: [], set: [] });
  });
  it("counts clothes put on as placed, not the stand again", () => {
    const helmet = { id: "minecraft:iron_helmet", name: "Iron Helmet", count: 1 };
    assert.deepEqual(stepWork(volume(stand(0.5)), volume(stand(0.5, HAT)), EMPTY), { place: [helmet], remove: [], set: [] });
    assert.deepEqual(stepWork(volume(stand(0.5, HAT)), volume(stand(0.5)), EMPTY), { place: [], remove: [helmet], set: [] });
  });
  it("lists a stand used only on the way", () => {
    const step = { title: "", schem: "schematic.schem" };
    assert.deepEqual(stepExtras([step, step], [volume(stand(0.5)), volume()], EMPTY).map((item) => item.name), ["Armor Stand"]);
  });
});

it("a stand is drawn where it stands, in its layer, and inside a block if it is in one", () => {
  const quad = { verts: [[0.5, 0, 0.5], [0.5, 1, 0.5], [0.5, 1, 1], [0.5, 0, 1]], uvs: [[0, 0], [0, 0], [0, 0], [0, 0]], shade: 1, tint: [1, 1, 1] };
  const assets: McAssets = { empty: ["minecraft:air"], atlas: "", states: { [BARE]: { opaque: false, quads: [quad] }, "minecraft:stone": { opaque: true, quads: [quad] } } };
  const { width, height, length, palette, blocks } = volume();
  blocks[1] = 1;
  const draw = (hidden?: (x: number, y: number, z: number) => boolean) => buildSchematicMesh(width, height, length, blocks, palette, assets, hidden, [{ ...stand(1.75), y: 0 }]);
  assert.equal(draw().positions.length / 18, 2);
  assert.equal(draw().max[0], 1.75);
  assert.equal(draw((_x, y) => y === 0).positions.length, 0);
  assert.deepEqual(occupiedBox([volume(stand(1.5))], EMPTY), { min: [1.25, 0, 0.25], max: [1.75, 1.975, 0.75] });
});
