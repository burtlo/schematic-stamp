import assert from "node:assert/strict";
import test from "node:test";
import { byVersion, CARD, cardBehind, cardName, clearOfCorners, countHtml, indexShapes, onePerShape, paletteName, shapeIndex, SLIDE, TURN } from "./shapes";
import { rowTagsHtml } from "./rowTags";
import type { Stamp } from "./stampBook";

const stamp = (id: string, shape?: string) => ({ id, shape, category: "houses", name: id, previews: [], schem: "", materials: [] }) as Stamp;
const [a1, b, a2, a3] = [stamp("a1", "a1"), stamp("b"), stamp("a2", "a1"), stamp("a3", "a1")];
const ids = (stamps: Stamp[]) => stamps.map(({ id }) => id);

test("a build with several palettes takes one place, shown in the open one", () => {
  assert.deepEqual(ids(onePerShape([a1, b, a2, a3])), ["a1", "b"]);
  assert.deepEqual(ids(onePerShape([a1, b, a2, a3], "a3")), ["a3", "b"]);
  assert.deepEqual(ids(onePerShape([b, a2, a3], "a1")), ["b", "a2"]);
});

test("palettes come in library order, and a build is found by any of them", () => {
  const shapes = indexShapes([a1, b, a2, a3]);
  assert.deepEqual(ids(shapes.palettesOf(a2)), ["a1", "a2", "a3"]);
  assert.deepEqual(ids(shapes.palettesOf(b)), ["b"]);
  assert.equal(shapes.count([a1, b, a2]), 2);
  assert.equal(shapeIndex([b, a1], a3), 1);
  assert.equal(shapeIndex([b], a3), -1);
  assert.equal(shapeIndex([b], null), -1);
});

test("the card behind a build lies the same for every palette, differs between builds and stays inside the tile", () => {
  assert.deepEqual(cardBehind(a1), cardBehind(a3));
  const builds = Array.from({ length: 500 }, (_, i) => stamp(`house-${i}`));
  const seen = builds.flatMap((build) => [cardBehind(build), cardBehind(build, 1)]);
  for (const build of builds) assert.ok(Math.abs(cardBehind(build).turn - cardBehind(build, 1).turn) > 3);
  for (const build of builds) assert.ok(clearOfCorners(cardBehind(build), cardBehind(build, 1)), `${build.id}: an edge shows beside a corner`);
  assert.ok(new Set(builds.map((build) => JSON.stringify(cardBehind(build)))).size > 250, "stacks still differ");
  for (const { turn, x, y } of seen) {
    const angle = (Math.abs(turn) * Math.PI) / 180;
    const reach = (CARD * (Math.cos(angle) + Math.sin(angle))) / 2;
    assert.ok(Math.abs(turn) >= TURN.least && Math.abs(turn) <= TURN.most);
    assert.ok(reach + SLIDE.behind * Math.max(Math.abs(x), Math.abs(y)) <= 0.5);
    assert.ok(CARD / 2 + SLIDE.picture <= 0.5);
  }
  for (const side of [-1, 1]) for (const across of [-1, 1]) for (const down of [-1, 1])
    assert.ok(seen.some(({ turn, x, y }) => turn * side > 0 && x * across > 0 && y * down > 0));
});

test("houses in many palettes stand in the library in different ones, and always in the same", () => {
  const houses = Array.from({ length: 30 }, (_, house) => Array.from({ length: 20 }, (_, palette) => stamp(`h${house}-${palette}`, `h${house}`)));
  const all = houses.flat();
  const { covers } = indexShapes(all);
  const shown = ids(onePerShape(all, "", covers));
  assert.equal(shown.length, 30);
  const palettes = shown.map((id) => Number(id.split("-")[1]));
  for (let i = 1; i < palettes.length; i++) assert.ok(Math.abs(palettes[i] - palettes[i - 1]) > 3, "neighbors differ");
  assert.deepEqual(ids(onePerShape(all, "h4-2", covers))[4], "h4-2", "the open one still stands for its build");
  assert.deepEqual(ids(onePerShape(all, "", indexShapes(all).covers)), shown);
  assert.equal(indexShapes([a1, a2, a3]).covers.size, 0, "a build in a few palettes keeps its first");
  const found = houses[3].filter(({ id }) => !covers.has(id));
  assert.deepEqual(ids(onePerShape(found, "", covers)), [found[0].id], "a search without the cover shows what it found");
});

test("a card is called by its build, a palette by its own name, until either is renamed", () => {
  const house = { name: "Empty Corner Porch Farmhouse, Coral Kingdom", build: "Corner Porch Farmhouse", palette: "Coral Kingdom", paletteBlocks: "Cyan Concrete" };
  assert.equal(cardName(house, 96), "Corner Porch Farmhouse");
  assert.equal(cardName(house, 1), house.name);
  assert.equal(paletteName(house), "Coral Kingdom\nCyan Concrete");
  const own = { ...house, name: "Our house" };
  assert.equal(cardName(own, 96), "Our house");
  assert.equal(paletteName(own), "Our house");
});

test("furnished palettes of a build come before its empty ones", () => {
  const made = (id: string, version?: string) => ({ ...stamp(id, "a"), version });
  const all = [made("e1", "Empty"), made("f1", "Furnished"), made("e2", "Empty"), made("f2", "Furnished")];
  assert.deepEqual(ids(indexShapes(all).palettesOf(all[0])), ["f1", "f2", "e1", "e2"]);
  assert.deepEqual(byVersion([made("m", "Mirrored"), made("p")]).map(([version]) => version), ["", "Mirrored"]);
});

test("a card says how many palettes it stands for only when there are several", () => {
  assert.equal(countHtml(1), "");
  assert.match(countHtml(13), />13</);
});

test("a row's pills start with the palettes, say each thing once and leave out what the name says", () => {
  const house = { ...stamp("h"), name: "Oak House", fit: [3, 4, 5] as [number, number, number], blocks: 1, kinds: 2, steps: 1, tags: ["oak", "houses", "cozy & small"] };
  const said = (html: string) => [...html.matchAll(/<small[^>]*>([^<]*)</g)].map((match) => match[1]);
  assert.deepEqual(said(rowTagsHtml(house, 13)), ["13 palettes", "3×4×5", "1 block", "2 kinds", "1 step", "cozy &amp; small"]);
  assert.deepEqual(said(rowTagsHtml(stamp("x"), 1, { category: "Houses" })), ["Houses"]);
});
