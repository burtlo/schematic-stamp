import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockList, effortText, factsHtml, filterStamps, hydrateCatalog, label, LIBRARY_SIZES, librarySize, nextLibraryIndex, shownMaterials, sortRows, stackPillHtml, stackSize, stackText, type Stamp } from "./stampBook";
import { rowWindow } from "./virtualGrid";

describe("stampHud", () => {
  it("windows only the rows near the viewport", () => {
    // 3000 rows of 100px, viewport 400px scrolled to row 50, overscan 3
    assert.deepEqual(rowWindow(5000, 400, 100, 3000, 3), [47, 57]);
    assert.deepEqual(rowWindow(0, 400, 100, 3000, 3), [0, 7]);
    assert.deepEqual(rowWindow(299_700, 400, 100, 3000, 3), [2994, 2999]);
    assert.deepEqual(rowWindow(0, 400, 100, 0, 3), [0, -1]);
  });

  it("hydrates slim catalog entries into library URLs", () => {
    const catalog = hydrateCatalog({
      categories: ["japanese_houses"],
      stamps: [{ id: "japanese-houses-0001-x-249-z-1546", category: "japanese_houses", name: "J 1", size: "33×29×43" }],
    });
    const stamp = catalog.stamps[0];
    assert.equal(stamp.schem, "/library/japanese_houses/japanese-houses-0001-x-249-z-1546/schematic.schem");
    assert.equal(stamp.previews.length, 4);
    assert.equal(stamp.previews[3], "/library/japanese_houses/japanese-houses-0001-x-249-z-1546/preview_3.png");
    assert.deepEqual(stamp.tags, ["japanese_houses"]);
    assert.deepEqual(stamp.materials, []);
  });

  it("searches everything at the top level and only the open category inside one", () => {
    const { stamps } = hydrateCatalog({
      categories: ["redstone", "boats"],
      stamps: [
        { id: "silver-brewer", category: "redstone", name: "Silver Brewer" },
        { id: "silver-sloop", category: "boats", name: "Silver Sloop" },
        { id: "clock", category: "redstone", name: "Clock" },
      ],
    });
    const ids = (tab: string, q: string, fav: string[] = []) => filterStamps(stamps, tab, q, fav).map((s) => s.id);
    assert.deepEqual(ids("", "silver"), ["silver-brewer", "silver-sloop"]);
    assert.deepEqual(ids("redstone", "silver"), ["silver-brewer"]);
    assert.deepEqual(ids("redstone", ""), ["silver-brewer", "clock"]);
    assert.deepEqual(ids("", "boats"), ["silver-sloop"]);
    assert.deepEqual(ids("favorites", "silver", ["silver-sloop", "clock"]), ["silver-sloop"]);
  });

  it("finds clocks by their facts and draws the facts as a table", () => {
    const { stamps } = hydrateCatalog({
      categories: ["redstone"],
      stamps: [
        { id: "bulb", category: "redstone", name: "Bulb clock", facts: [["Noise", "Loud: clicks"]] },
        { id: "torch", category: "redstone", name: "Torch clock", facts: [["Noise", "Silent"]] },
      ],
    });
    assert.deepEqual(filterStamps(stamps, "redstone", "silent", []).map((s) => s.id), ["torch"]);
    assert.equal(factsHtml(stamps[0]), "<dt>Noise</dt><dd>Loud: clicks</dd>");
    assert.equal(factsHtml({}), "");
  });

  it("filters a collection by its members, and any place by the blocks chosen", () => {
    const { stamps } = hydrateCatalog({
      categories: ["redstone", "boats"],
      stamps: [
        { id: "silver-brewer", category: "redstone", name: "Silver Brewer" },
        { id: "silver-sloop", category: "boats", name: "Silver Sloop" },
        { id: "clock", category: "redstone", name: "Clock" },
      ],
    });
    const ids = (tab: string, q: string, options = {}) => filterStamps(stamps, tab, q, [], options).map((s) => s.id);
    assert.deepEqual(ids("c:mine", "", { members: ["clock", "silver-sloop"] }), ["silver-sloop", "clock"], "any category, in library order");
    assert.deepEqual(ids("c:mine", "silver", { members: ["clock", "silver-sloop"] }), ["silver-sloop"]);
    assert.deepEqual(ids("c:gone", ""), [], "a collection with no members shows nothing");
    assert.deepEqual(ids("", "", { withBlocks: new Set(["clock", "silver-sloop"]) }), ["silver-sloop", "clock"]);
    assert.deepEqual(ids("redstone", "", { withBlocks: new Set(["clock", "silver-sloop"]) }), ["clock"]);
    assert.deepEqual(ids("redstone", "", { withBlocks: null }), ["silver-brewer", "clock"], "null is no block filter");
  });

  it("tells what a build takes to carry", () => {
    const row = (id: string, count: number, noItem?: true) => ({ id: `minecraft:${id}`, count, noItem });
    assert.equal(effortText([row("stone", 65), row("oak_sign", 17), row("water", 500, true)]), "4 stacks to bring");
    assert.equal(effortText([row("stone", 1)]), "1 stack to bring");
    assert.equal(effortText([row("stone", 64 * 28)]), "28 stacks · 2 shulker boxes to bring");
    assert.equal(effortText([]), "");
  });

  it("counts stacks by how far each item stacks", () => {
    assert.equal(stackSize("minecraft:hopper"), 64);
    assert.equal(stackSize("minecraft:oak_sign"), 16);
    assert.equal(stackSize("minecraft:bucket"), 16);
    assert.equal(stackSize("minecraft:water_bucket"), 1);
    assert.equal(stackSize("minecraft:red_bed"), 1);
    assert.equal(stackText(63, 64), "");
    assert.equal(stackText(64, 64), "1 stack");
    assert.equal(stackText(133, 64), "2 stacks + 5");
    assert.equal(stackText(20, 16), "1 stack + 4");
    assert.equal(stackText(3, 1), "");
  });

  it("shows a count on a picture as full stacks and what is left", () => {
    const pill = (count: number, size: number) => stackPillHtml(count, size).replace(/<svg.*?<\/svg>/g, "#").replace(/<[^>]+>/g, "");
    assert.equal(pill(486, 64), "7#+38");
    assert.equal(pill(128, 64), "2#");
    assert.equal(pill(63, 64), "63");
    assert.equal(pill(20, 16), "1#+4");
    assert.equal(pill(70, 1), "70");
  });

  it("sorts the List by count, by name, or with what is still to gather first", () => {
    const rows = [{ name: "Oak", count: 5 }, { name: "Ash", count: 5 }, { name: "Sand", count: 90 }];
    const names = (sort: Parameters<typeof sortRows>[1]) => sortRows(rows, sort, (row) => row.name === "Sand").map((row) => row.name).join(" ");
    assert.equal(names("most"), "Sand Ash Oak");
    assert.equal(names("fewest"), "Ash Oak Sand");
    assert.equal(names("name"), "Ash Oak Sand");
    assert.equal(names("left"), "Ash Oak Sand");
    assert.equal(rows[0].name, "Oak");
  });

  it("labels favorites first and title-cases categories", () => {
    assert.equal(label("favorites"), "Favorites");
    assert.equal(label("fish_drying"), "Fish Drying");
    assert.equal(label("details"), "Details");
  });

  it("moves selection through a 4-column library grid", () => {
    assert.equal(nextLibraryIndex(-1, 9, "ArrowRight"), 0);
    assert.equal(nextLibraryIndex(-1, 9, "ArrowLeft"), 8);
    assert.equal(nextLibraryIndex(0, 9, "ArrowRight"), 1);
    assert.equal(nextLibraryIndex(0, 9, "ArrowLeft"), null);
    assert.equal(nextLibraryIndex(5, 9, "ArrowLeft"), 4);
    assert.equal(nextLibraryIndex(5, 9, "ArrowRight"), 6);
    assert.equal(nextLibraryIndex(5, 9, "ArrowUp"), 1);
    assert.equal(nextLibraryIndex(5, 9, "ArrowDown"), null);
    assert.equal(nextLibraryIndex(1, 9, "ArrowDown"), 5);
    assert.equal(nextLibraryIndex(8, 9, "ArrowRight"), null);
  });
});

describe("list view rows", () => {
  it("prefers the summary, else size, blocks and main materials", async () => {
    const { rowDetail } = await import("./stampBook");
    const base = { id: "x", category: "boats", name: "X", previews: [], schem: "", materials: [] };
    assert.equal(rowDetail({ ...base, summary: "A, B → Q · Lights the lamp." }), "A, B → Q · Lights the lamp.");
    assert.equal(rowDetail({ ...base, size: "5×3×7", blocks: 40, main: ["Oak Planks", "Glass"] }), "5×3×7 · 40 blocks · Oak Planks, Glass");
  });

  it("sorts by footprint, age and block types, unknowns last", async () => {
    const { sortStamps, rowDetail } = await import("./stampBook");
    const base = { category: "barrels", name: "", previews: [], schem: "", materials: [] };
    const stamps = [
      { ...base, id: "wide", fit: [6, 1, 6] as [number, number, number], added: 30, kinds: 2, blocks: 10 },
      { ...base, id: "unknown" },
      { ...base, id: "tall", fit: [2, 9, 2] as [number, number, number], added: 10, kinds: 7, blocks: 50 },
      { ...base, id: "flat", fit: [2, 1, 2] as [number, number, number], added: 20, kinds: 2, blocks: 4 },
    ];
    const ids = (sort: Parameters<typeof sortStamps>[1]) => sortStamps(stamps, sort).map((s) => s.id);
    assert.deepEqual(ids("catalog"), ["wide", "unknown", "tall", "flat"]);
    assert.deepEqual(ids("smallest"), ["flat", "tall", "wide", "unknown"]);
    assert.deepEqual(ids("largest"), ["wide", "tall", "flat", "unknown"]);
    assert.deepEqual(ids("newest"), ["wide", "flat", "tall", "unknown"]);
    assert.deepEqual(ids("simplest"), ["flat", "wide", "tall", "unknown"]);
    assert.deepEqual(ids("most"), ["tall", "wide", "flat", "unknown"]);
    assert.equal(rowDetail({ ...stamps[2], size: "19×10×19" }), "2×9×2 · 50 blocks");
  });

  it("moves one row at a time in the list", () => {
    assert.equal(nextLibraryIndex(3, 9, "ArrowDown", 1), 4);
    assert.equal(nextLibraryIndex(3, 9, "ArrowUp", 1), 2);
  });
});

describe("the list of blocks", () => {
  const row = (id: string, count: number, role?: "power" | "any") => ({ id, name: id, count, ...(role ? { role } : {}) });

  it("runs from the most used block to the least, full or partial", () => {
    const rows = [row("door", 1), row("stone", 9), row("slab", 12), row("brick", 1)];
    assert.deepEqual(blockList(rows).map((item) => item.id), ["slab", "stone", "brick", "door"]);
  });

  it("adds the blocks that are no item to gather, like water", () => {
    const kinds = [{ id: "minecraft:water", count: 5 }, { id: "stone", count: 9 }];
    assert.deepEqual(blockList([row("stone", 9), row("door", 1)], kinds).map((item) => [item.name, item.count]), [["stone", 9], ["Water", 5], ["door", 1]]);
  });

  it("has each redstone block once, and says how many any solid block can replace", () => {
    const rows = [row("brick", 1, "any"), row("stone", 2), row("piston", 2), row("stone", 11, "power"), row("stone", 3, "any")];
    assert.deepEqual(blockList(rows).map((item) => [item.id, item.count, item.free, item.role]), [["stone", 16, 14, "power"], ["piston", 2, 0, undefined], ["brick", 1, 1, "any"]]);
  });
});

describe("library sizes", () => {
  it("falls back to the usual size and stays on the slider", () => {
    assert.equal(LIBRARY_SIZES.grid.length, LIBRARY_SIZES.list.length);
    for (const nothing of [undefined, null, "3", NaN]) assert.equal(librarySize(nothing), 2);
    assert.equal(librarySize(-1), 0);
    assert.equal(librarySize(99), LIBRARY_SIZES.grid.length - 1);
  });
});

it("takes away what furniture replaced from what there is to gather", () => {
  const row = (id: string, count: number) => ({ id, name: id, count });
  const stamp = { materials: [row("stone", 9), row("red_carpet", 2), row("blue_carpet", 1)], extras: [row("barrel", 2), row("red_carpet", -1), row("blue_carpet", -1)] } as unknown as Stamp;
  assert.deepEqual(shownMaterials(stamp).map(({ id, count }) => [id, count]), [["stone", 9], ["red_carpet", 1], ["barrel", 2]]);
});
