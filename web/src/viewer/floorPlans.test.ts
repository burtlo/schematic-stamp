import assert from "node:assert/strict";
import { test } from "node:test";
import { addPlan, bringBack, dropPlan, namePlan, onePlan, readPlans, showPlan, writePlans, type Held } from "./floorPlans";

const bed: Held = { furniture: [{ stamp: "bed", x: 1, y: 2, z: 3, turn: 0 }], names: [{ base: 1, x: 2, z: 3, name: "Bedroom" }] };
const desk: Held = { furniture: [{ stamp: "desk", x: 4, y: 2, z: 3, turn: 1 }], names: [{ base: 1, x: 2, z: 3, name: "Study" }] };
const holds = ({ furniture, names }: Held) => ({ furniture, names });

test("a new plan is empty, and the one left keeps what it had", () => {
  const two = addPlan(onePlan(), bed, false);
  assert.deepEqual([two.shown, two.plans.map(({ name }) => name)], [1, ["Plan 1", "Plan 2"]]);
  assert.deepEqual(two.plans.map(holds), [bed, { furniture: [], names: [] }]);
  const back = showPlan(two, desk, 0);
  assert.equal(back.shown, 0);
  assert.deepEqual(back.plans.map(holds), [bed, desk]);
  assert.equal(showPlan(two, desk, 7), two);
});

test("a copy starts as the plan shown is now", () => {
  const two = addPlan(onePlan(), bed, true);
  assert.deepEqual(two.plans.map(({ name }) => name), ["Plan 1", "Plan 1 copy"]);
  assert.deepEqual(two.plans.map(holds), [bed, bed]);
  assert.equal(addPlan({ ...two, shown: 0 }, bed, true).plans[2].name, "Plan 1 copy 2");
});

test("names are short, and no two the same", () => {
  const two = namePlan(addPlan(onePlan(), bed, false), "  Guest house ");
  assert.equal(two.plans[1].name, "Guest house");
  assert.equal(namePlan(two, "plan 1").plans[1].name, "plan 1 2");
  assert.equal(namePlan(two, " "), two);
  const long = namePlan(two, "x".repeat(60));
  assert.equal(long.plans[1].name.length, 24);
  assert.ok(addPlan(addPlan(long, bed, true), bed, true).plans.every(({ name }) => name.length <= 24));
});

test("one can be taken away and brought back, but not the last", () => {
  const two = showPlan(addPlan(onePlan(), bed, false), desk, 0);
  const { house, dropped } = dropPlan(two, bed);
  assert.deepEqual([house.shown, house.plans.map(({ name }) => name), dropped?.name], [0, ["Plan 2"], "Plan 1"]);
  assert.deepEqual(holds(house.plans[0]), desk);
  const again = bringBack(house, desk, dropped!, 0);
  assert.deepEqual([again.shown, again.plans.map(({ name }) => name)], [0, ["Plan 1", "Plan 2"]]);
  assert.deepEqual(again.plans.map(holds), [bed, desk]);
  assert.equal(dropPlan(onePlan(), bed).dropped, null);
});

test("plans are kept, one plain plan is not, and a broken store has none", () => {
  let text = "";
  const store = { getItem: () => text, setItem: (_: string, value: string) => void (text = value) };
  const two = addPlan(onePlan(), bed, false);
  writePlans(new Map([["a", two], ["b", onePlan()], ["c", namePlan(onePlan(), "Mine")]]), store);
  assert.deepEqual([...readPlans(store)], [["a", two], ["c", namePlan(onePlan(), "Mine")]]);
  text = '{"a": {"shown": 3, "plans": []}, "b": null}';
  assert.equal(readPlans(store).size, 0);
  text = "{";
  assert.equal(readPlans(store).size, 0);
});
