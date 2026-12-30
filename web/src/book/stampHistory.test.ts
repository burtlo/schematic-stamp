import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createStampHistory, type Stop } from "./stampHistory";

/** A browser tab's history, which moves at once. */
function tab() {
  const places: { state: unknown; hash: string }[] = [{ state: null, hash: "" }];
  let at = 0;
  let saved: string | null = null;
  let time = 0;
  const history = {
    get state() { return places[at].state; },
    pushState(state: unknown, _: string, hash?: string | URL | null) { places.splice(++at, Infinity, { state, hash: String(hash) }); },
    replaceState(state: unknown, _: string, hash?: string | URL | null) { places[at] = { state, hash: hash ? String(hash) : places[at].hash }; },
    go(by = 0) { at += by; },
  };
  const load = (reloaded = false) => {
    const trail = createStampHistory({
      history,
      storage: { getItem: () => saved, setItem: (_, value) => (saved = value) },
      reloaded,
      known: (id) => id !== "gone",
      sameBuild: (a, b) => a.split("-")[0] === b.split("-")[0],
      onChange: () => {},
      now: () => time,
    });
    const open = (id: string, passing = false, place = "houses") => trail.record({ id, tab: place, search: "" }, `#/${place}/${id}`, passing);
    const move = (way: -1 | 1): Stop | null => {
      trail.go(way);
      return trail.arrived();
    };
    return { trail, open, move };
  };
  return { load, history, places, hash: () => places[at].hash, wait: (ms: number) => (time += ms) };
}

describe("back and forward between stamps", () => {
  it("goes back and forward, and drops what was ahead when another is opened", () => {
    const { open, move, trail } = tab().load();
    assert.equal(trail.next(-1), null);
    for (const id of ["a", "b", "c"]) open(id);
    assert.equal(trail.next(1), null);
    assert.equal(move(-1)?.id, "b");
    open("b");
    assert.equal(trail.next(1)?.id, "c", "drawing the stamp again keeps what is ahead");
    assert.equal(move(-1)?.id, "a");
    assert.equal(move(1)?.id, "b");
    open("d");
    assert.equal(trail.next(1), null);
    assert.equal(trail.next(-1)?.id, "b");
  });

  it("remembers where a stamp was opened, not where one looked around afterwards", () => {
    const browser = tab();
    const { open, move } = browser.load();
    open("a");
    open("a", false, "redstone");
    assert.equal(browser.hash(), "#/redstone/a");
    open("b", false, "redstone");
    assert.equal(move(-1)?.tab, "houses");
  });

  it("takes palettes of one build as one stop", () => {
    const { open, trail } = tab().load();
    for (const id of ["a", "b-oak", "b-birch", "b-stone"]) open(id);
    assert.equal(trail.next(-1)?.id, "a");
  });

  it("skips stamps the arrow keys only passed", () => {
    const { load, wait } = tab();
    const { open, move } = load();
    open("a");
    wait(5000);
    for (const id of ["b", "c", "d"]) {
      open(id, true);
      wait(200);
    }
    wait(3000);
    open("e", true);
    assert.equal(move(-1)?.id, "d");
    assert.equal(move(-1)?.id, "a");
  });

  it("leads past a stamp that is gone, or the same one again", () => {
    const { open, trail } = tab().load();
    for (const id of ["a", "gone", "b"]) open(id);
    assert.equal(trail.next(-1)?.id, "a");
  });

  it("only offers what the browser still remembers", () => {
    const { open, move, trail } = tab().load();
    for (let i = 0; i < 80; i++) open(`s${i}`);
    let steps = 0;
    while (trail.next(-1)) {
      move(-1);
      steps++;
    }
    assert.equal(steps, 44);
  });

  it("keeps the way back over a reload, also one that opens a new stamp", () => {
    const browser = tab();
    const first = browser.load();
    first.open("a");
    first.open("b");
    const again = browser.load(true);
    again.open("b");
    assert.equal(again.trail.next(-1)?.id, "a");
    browser.history.pushState(null, "", "#/houses/new");
    const saved = browser.load(true);
    saved.open("new");
    assert.equal(saved.move(-1)?.id, "b");
    assert.equal(saved.trail.next(1)?.id, "new");
  });

  it("starts anew when the page is opened anew, and takes a pasted link as a stop", () => {
    const browser = tab();
    const first = browser.load();
    first.open("a");
    browser.history.pushState(null, "", "#/houses/b");
    assert.equal(first.trail.arrived(), null);
    first.open("b");
    assert.equal(first.trail.next(-1)?.id, "a");
    browser.history.pushState(null, "", "#/houses/c");
    const other = browser.load();
    other.open("c");
    assert.equal(other.trail.next(-1), null);
  });
});
