import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNIT_CUBE, type Aabb } from "./blockBounds";
import { shapeEdges, type OutlineBox } from "./shapeOutline";

const at = (x: number, y: number, z: number, box: Aabb = UNIT_CUBE, kind = "stone"): OutlineBox => ({ x, y, z, box, kind });
const slab: Aabb = { min: [0, 0, 0], max: [1, 0.5, 1] };

/** Each line as "x,y,z>x,y,z", in order. */
function lines(boxes: OutlineBox[], pad = 0): string[] {
  const p = shapeEdges(boxes, pad);
  const out: string[] = [];
  for (let i = 0; i < p.length; i += 6) out.push(`${p.slice(i, i + 3)}>${p.slice(i + 3, i + 6)}`);
  return out.sort();
}

describe("the outline around highlighted blocks", () => {
  it("is a box around one block", () => {
    assert.equal(lines([at(0, 0, 0)]).length, 12);
  });

  it("is one box, with whole lines, around blocks that make one", () => {
    const boxes = [];
    for (let x = 0; x < 4; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 5; z++) boxes.push(at(x, y, z));
    const drawn = lines(boxes);
    assert.equal(drawn.length, 12);
    assert.ok(drawn.includes("0,0,0>4,0,0"));
    assert.ok(drawn.includes("4,3,0>4,3,5"));
  });

  it("follows the corners of an L, inside ones too", () => {
    // Six corners seen from above, so six lines at the top, six at the bottom and six upright.
    assert.equal(lines([at(0, 0, 0), at(1, 0, 0), at(0, 0, 1)]).length, 18);
  });

  it("keeps blocks apart that don't touch, or are of another kind", () => {
    assert.equal(lines([at(0, 0, 0), at(2, 0, 0)]).length, 24);
    assert.equal(lines([at(0, 0, 0), at(1, 0, 0, UNIT_CUBE, "dirt")]).length, 24);
    assert.equal(lines([at(0, 0, 0, slab), at(0, 1, 0, slab)]).length, 24);
  });

  it("joins partial blocks, and steps where their heights differ", () => {
    assert.equal(lines([at(0, 0, 0, slab), at(1, 0, 0, slab)]).length, 12);
    const step = lines([at(0, 0, 0), at(1, 0, 0, slab)]);
    assert.equal(step.length, 18);
    assert.ok(step.includes("1,0.5,0>1,0.5,1"));
  });

  it("sits just outside the shape, with its lines still meeting", () => {
    const drawn = lines([at(0, 0, 0), at(1, 0, 0)], 0.25);
    assert.equal(drawn.length, 12);
    assert.ok(drawn.includes("-0.25,-0.25,-0.25>2.25,-0.25,-0.25"));
  });

  it("is quick for a big build", () => {
    const boxes = [];
    for (let x = 0; x < 40; x++) for (let z = 0; z < 40; z++) for (let y = 0; y < 10 + ((x * 7 + z * 3) % 5); y++) boxes.push(at(x, y, z));
    const start = performance.now();
    shapeEdges(boxes, 0.06);
    assert.ok(performance.now() - start < 1500, `${boxes.length} blocks took ${performance.now() - start} ms`);
  });
});
