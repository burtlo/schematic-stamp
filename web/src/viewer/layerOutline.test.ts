import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gridEdges, layerEdges } from "./layerOutline";

const grid = (...rows: string[]) => gridEdges((u, v) => rows[v][u] === "#", rows[0].length, rows.length);

describe("layer outline", () => {
  it("runs round touching blocks as one shape, each straight side one line", () => {
    assert.equal(grid("##", "##").length / 4, 4);
    assert.equal(grid("#.", "##").length / 4, 6);
    assert.equal(grid("..", "..").length, 0);
  });

  it("runs round a hole as well, and round blocks that only touch at a corner", () => {
    assert.equal(grid("###", "#.#", "###").length / 4, 8);
    assert.equal(grid("#.", ".#").length / 4, 8);
  });

  it("stays clear of the blocks by the room asked for", () => {
    const edges = gridEdges(() => true, 2, 1, 0.1);
    assert.deepEqual([Math.min(...edges), Math.max(...edges)], [-0.1, 2.1]);
  });

  it("lies on both faces of the layer, on every axis", () => {
    const size = { width: 4, height: 5, length: 6 };
    for (const [axis, at] of [["x", 0], ["y", 1], ["z", 2]] as const) {
      const asked: number[] = [];
      const edges = layerEdges(size, { axis, index: 3 }, (...block) => (asked.push(block[at]), true));
      assert.deepEqual([...new Set(asked)], [3]);
      assert.deepEqual([...new Set(edges.filter((_, i) => i % 3 === at))], [3, 4]);
      assert.equal(edges.length / 6, 8);
    }
  });
});
