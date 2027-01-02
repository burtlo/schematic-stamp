import assert from "node:assert/strict";
import test from "node:test";
import { drawsOutlines, traceOutline } from "./drawnOutline";

const SKY = [120, 166, 255, 255];
const WOOD = [110, 80, 40, 255];

/** A row of pixels: sky, with wood where `wood` says so. */
const row = (wood: boolean[]) => new Uint8ClampedArray(wood.flatMap((on) => (on ? WOOD : SKY)));
const at = (pixels: Uint8ClampedArray, index: number) => [...pixels.slice(index * 4, index * 4 + 4)];

test("the build keeps its colours, gets a white line, and the sky goes", () => {
  const pixels = row([false, false, false, false, true, true, false, false, false, false]);
  traceOutline(pixels, 10, 1, 2);
  assert.deepEqual(at(pixels, 4), WOOD);
  assert.deepEqual(at(pixels, 5), WOOD);
  for (const line of [2, 3, 6, 7]) assert.deepEqual(at(pixels, line), [255, 255, 255, 255]);
  for (const sky of [0, 1, 8, 9]) assert.deepEqual(at(pixels, sky), [0, 0, 0, 0]);
});

test("the line goes around the build, up and down too", () => {
  const wood = Array.from({ length: 25 }, (_, i) => i === 12);
  const pixels = row(wood);
  traceOutline(pixels, 5, 5, 1);
  const lit = Array.from({ length: 25 }, (_, i) => at(pixels, i)[3] === 255);
  assert.deepEqual(lit.map((on, i) => (on ? i : -1)).filter((i) => i >= 0), [6, 7, 8, 11, 12, 13, 16, 17, 18]);
});

test("a picture of sky alone stays empty", () => {
  const pixels = row([false, false, false]);
  traceOutline(pixels, 3, 1, 3);
  assert.ok(pixels.every((value) => value === 0));
});

test("only WebKit draws the line, unless the address says otherwise", () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  assert.equal(drawsOutlines(safari, ""), true);
  assert.equal(drawsOutlines(chrome, ""), false);
  assert.equal(drawsOutlines(chrome, "?outlines=drawn"), true);
  assert.equal(drawsOutlines(safari, "?outlines=filter"), false);
});
