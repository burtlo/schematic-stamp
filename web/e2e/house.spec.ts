/** Inside a house: its floors, the floor plan, rooms and furniture. */
import { expect, test } from "@playwright/test";
import { type Stamp } from "../src/book/stampBook";
import { answerForEveryTest, barrelSchem, built, catalog, NO_LIBRARY, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

test("looks into a house, floor by floor, and puts it back together", async ({ page }) => {
  test.slow();
  const house = catalog.stamps.find((s) => s.category === "medieval_houses");
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  await page.goto(`/#/${house!.category}/${house!.id}`);
  const picker = page.locator("#floor-picker");
  await expect(picker.getByRole("button", { name: "Look inside" })).toBeVisible({ timeout: 30_000 });
  const probe = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { vertices: number; floor: number | null } } }).__stampDebug.snapshot());
  const whole = (await probe()).vertices;

  await page.keyboard.press("u");
  await expect.poll(async () => (await probe()).floor).toBe(0);
  await expect.poll(async () => (await probe()).vertices).toBeLessThan(whole);
  const floors = await picker.locator("[data-floor]").count();
  if (floors > 1) {
    await page.keyboard.press("PageUp");
    await expect(picker.locator('[data-floor="1"]')).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("PageDown");
  }
  await page.keyboard.press("y");
  await expect(picker.getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true");

  // The floors are drawn on the house, in the panel.
  const panel = page.locator("#hud-floors");
  await expect(panel.locator("[data-side]")).toHaveCount(floors);
  if (floors > 1) {
    await panel.locator('[data-side="1"]').click();
    await expect(picker.locator('[data-floor="1"]')).toHaveAttribute("aria-pressed", "true");
    await panel.locator('[data-side="0"]').click();
  }

  // A name given by hand is there again on the next visit.
  await panel.getByRole("button", { name: "Change floors" }).click();
  await panel.getByLabel("Name of this floor").fill("Cellar");
  await page.keyboard.press("Enter");
  await expect(picker.locator('[data-floor="0"]')).toHaveText("Cellar");

  // Its line can be dragged, and all put back as found.
  const line = panel.locator('[data-line="0"]');
  const base = Number(await line.getAttribute("aria-valuenow"));
  const spot = (await line.boundingBox())!;
  await page.mouse.move(spot.x + 60, spot.y + spot.height / 2);
  await page.mouse.down();
  await page.mouse.move(spot.x + 60, spot.y - 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Number(await line.getAttribute("aria-valuenow"))).toBeGreaterThan(base);
  await panel.getByRole("button", { name: "As found" }).click();
  await expect(line).toHaveAttribute("aria-valuenow", String(base));
  await panel.getByLabel("Name of this floor").fill("Cellar");
  await page.keyboard.press("Enter");
  await expect(picker.locator('[data-floor="0"]')).toHaveText("Cellar");

  await picker.getByRole("button", { name: "Back outside" }).click();
  await expect.poll(async () => (await probe()).vertices, { timeout: 15_000 }).toBe(whole);
  await page.reload();
  await picker.getByRole("button", { name: "Look inside" }).click({ timeout: 30_000 });
  await expect(picker.locator('[data-floor="0"]')).toHaveText("Cellar");
  expect(errors).toEqual([]);
});

test("lays all floors of a house out side by side, and a click picks one", async ({ page }) => {
  test.slow();
  const house = catalog.stamps.find((s) => s.category === "medieval_houses");
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await page.locator("#floor-picker .floor-enter").click({ timeout: 30_000 });
  const panel = page.locator("#hud-floors");
  const bar = page.locator("#floor-picker");
  if ((await bar.locator("[data-floor]").count()) < 2) {
    await panel.getByRole("button", { name: "Change floors" }).click();
    await panel.getByRole("button", { name: "Add a floor" }).click();
    await bar.locator('[data-floor="0"]').click();
  }
  await panel.getByRole("button", { name: "Side by side" }).click();
  await expect(bar.getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("button", { name: "One at a time" })).toBeVisible();

  // Somewhere between the panels lies another floor.
  await page.waitForTimeout(1200);
  const from = (await page.locator(".hud-library").boundingBox())!;
  const to = (await page.locator("#hud-materials").boundingBox())!;
  const first = bar.locator('[data-floor="0"]');
  search: for (const down of [0.7, 0.3, 0.5]) for (const across of [0.75, 0.25, 0.5]) {
    await page.mouse.click(from.x + from.width + (to.x - from.x - from.width) * across, page.viewportSize()!.height * down);
    if ((await first.getAttribute("aria-pressed")) === "false") break search;
  }
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(panel.getByRole("button", { name: "One at a time" })).toBeVisible();

  await panel.getByRole("button", { name: "One at a time" }).click();
  await expect(bar.getByRole("button", { name: "Plan" })).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "Side by side" }).click();
  await bar.getByRole("button", { name: "Plan" }).click();
  await expect(panel.getByRole("button", { name: "Side by side" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the tabs follow what is looked at, and a swap can be for one floor", async ({ page }) => {
  const house = catalog.stamps.find((s) => s.category === "medieval_houses");
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
  const order = () => page.locator(".list-tabs [data-list]").evaluateAll((tabs) => tabs.map((tab) => (tab as HTMLElement).dataset.list));
  const probe = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { changed: number; swaps: Record<string, string>; floors: { swaps: Record<string, string> }[] } } }).__stampDebug.snapshot());
  const scope = page.locator("#hud-floor-scope");
  const open = (list: string) => page.locator(`[data-list="${list}"]`).click();
  await open("design");
  await expect(scope).toBeHidden();
  const count = async (id: string) => Number(await page.locator(`[data-design-block="${id}"] .count`).textContent());
  await open("visibility");

  await page.keyboard.press("u");
  await expect.poll(order).toEqual(["design", "visibility", "shopping", "settings"]);
  await expect(page.locator('[data-list="visibility"]')).toHaveClass(/active/);
  await expect(scope).toBeHidden();
  await open("design");
  await expect(scope.locator('[data-scope="floor"]')).toHaveAttribute("aria-pressed", "true");

  // Swap a block that is on other floors too.
  const here = await page.locator("[data-design-block]").evaluateAll((rows) => rows.map((row) => [(row as HTMLElement).dataset.designBlock!, Number(row.querySelector(".count")!.textContent)] as const));
  await scope.locator('[data-scope="house"]').click();
  const shared: string[] = [];
  for (const [id, some] of here) if ((await count(id)) > some) shared.push(id);
  const id = shared[0];
  expect(id).toBeTruthy();
  await scope.locator('[data-scope="floor"]').click();
  await page.locator(`[data-design-swap="${id}"]`).click();
  await page.locator('#hud-swap-screen [data-block-id][aria-pressed="false"]').first().click();
  await expect.poll(async () => (await probe()).floors.length).toBe(1);
  expect(Object.keys((await probe()).swaps)).toEqual([]);
  const changed = (await probe()).changed;
  expect(changed).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await scope.locator('[data-scope="house"]').click();
  await expect(page.locator(`[data-design-block="${id}"]`)).toContainText("different on");
  expect(await count(id)).toBeGreaterThan(changed);

  // Each mode comes back to its own tab, in its own order.
  await page.keyboard.press("y");
  await expect.poll(order).toEqual(["rooms", "furnish", "design", "shopping", "visibility", "settings"]);
  await expect(page.locator('[data-list="rooms"]')).toHaveClass(/active/);
  await page.keyboard.press("u");
  await expect.poll(order).toEqual(["visibility", "design", "settings", "shopping"]);
  await expect(page.locator('[data-list="visibility"]')).toHaveClass(/active/);
  await expect(page.locator("#hud-changes")).toContainText("1 kind of block swapped");
  await page.locator("#hud-save-undo").click();
  await expect.poll(async () => (await probe()).changed).toBe(0);
  expect(errors).toEqual([]);
});

test("lists the rooms on a plan, by name, and picks one there or in the list", async ({ page }) => {
  test.slow();
  const houses = catalog.stamps.filter((s) => s.category === "medieval_houses");
  const house = houses.find((s) => s.id === "medieval-houses-0969-x-2150-z-2377") ?? houses[0];
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
  const tab = page.locator('[data-list="rooms"]');
  await expect(tab).toHaveCount(0);
  await page.keyboard.press("u");
  await expect(tab).toHaveCount(0);
  await page.keyboard.press("y");
  await expect(tab).toHaveClass(/active/);
  const rows = page.locator(".room-list li");
  await expect(rows.first()).toHaveAttribute("aria-checked", "true");
  await expect(rows.first()).toContainText("Room 1");
  await expect(page.locator(".room-facts")).toContainText("Headroom");

  // Letters that are shortcuts elsewhere are letters in a name.
  const name = page.getByLabel("Name of this room");
  await name.click();
  await page.keyboard.type("Oops");
  await page.keyboard.press("Escape");
  await expect(rows.first()).toContainText("Room 1");
  await expect(name).toHaveValue("");
  await name.click();
  await page.keyboard.type("Study");
  await page.keyboard.press("Enter");
  await expect(rows.first()).toContainText("Study");
  await expect(page.getByRole("button", { name: "Plan", exact: true })).toHaveAttribute("aria-pressed", "true");

  if ((await rows.count()) > 1) {
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveAttribute("aria-checked", "true");
    await expect(name).toHaveValue("");
    // Another room lights up under the pointer, and a click there chooses it.
    const canvas = page.locator("#viewer-root canvas, canvas").first();
    const cursor = () => canvas.evaluate((el) => (el as HTMLElement).style.cursor);
    const box = (await canvas.boundingBox())!;
    let found = false;
    for (let i = 0; i < 100 && !found; i++) {
      await page.mouse.move(box.x + box.width * (0.28 + 0.045 * (i % 10)), box.y + box.height * (0.2 + 0.06 * Math.floor(i / 10)));
      await page.waitForTimeout(40);
      found = (await cursor()) === "pointer";
    }
    expect(found).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await expect(rows.nth(1)).toHaveAttribute("aria-checked", "false");
    // Once more in the same room takes no block, and from a tab about blocks it leads to the room's own.
    const nothingHeld = () => expect(page.locator("#hud-block-name")).toHaveText("Click a room to choose it");
    await page.mouse.down();
    await page.mouse.up();
    await nothingHeld();
    await page.locator('[data-list="design"]').click();
    const spot = { x: 0, y: 0 };
    for (let i = 0; i < 100 && !spot.x; i++) {
      const [x, y] = [box.x + box.width * (0.28 + 0.045 * (i % 10)), box.y + box.height * (0.2 + 0.06 * Math.floor(i / 10))];
      await page.mouse.move(x, y);
      await page.waitForTimeout(30);
      if ((await cursor()) === "pointer") Object.assign(spot, { x, y });
    }
    expect(spot.x).toBeGreaterThan(0);
    await page.mouse.click(spot.x, spot.y);
    await expect(page.locator('[data-list="furnish"], [data-list="rooms"]').and(page.locator(".active"))).toHaveCount(1);
    await nothingHeld();
    await tab.click();
  }

  await page.reload();
  await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("u");
  await page.keyboard.press("y");
  await expect(rows.first()).toContainText("Study");
  await rows.first().click();
  await name.fill("");
  await page.keyboard.press("Enter");
  await expect(rows.first()).toContainText("Room 1");
  await page.keyboard.press("u");
  await expect(tab).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("puts furniture in a room on the plan, turns, keeps, saves and removes it", async ({ page }) => {
  test.slow();
  const houses = catalog.stamps.filter((s) => s.category === "medieval_houses");
  const house = houses.find((s) => s.id === "medieval-houses-0969-x-2150-z-2377") ?? houses[0];
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  // A piece of its own, so it does not matter which furniture this copy has.
  const piece = { id: "e2e-barrel", category: "medieval_houses", name: "Test Barrel", tags: ["interior piece", "furniture"] };
  const others = (catalog.stamps as Stamp[]).map((s) => ({ ...s, words: undefined, tags: s.tags?.filter((tag) => !/^interior (piece|set)$/.test(tag)) }));
  await page.route("**/catalog.json", (route) => route.fulfill({ json: { ...catalog, stamps: [...others, piece] } }));
  await page.route("**/library/medieval_houses/e2e-barrel/**", (route) =>
    route.request().url().includes("schematic.schem") ? route.fulfill({ body: barrelSchem() }) : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
  );
  const openPlan = async () => {
    await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("u");
    await page.keyboard.press("y");
    await page.locator('[data-list="furnish"]').click();
  };
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await openPlan();
  const tile = page.locator('[data-tile="e2e-barrel"]');
  await expect(tile).toBeEnabled({ timeout: 20_000 });
  const placed = page.locator(".furnish-placed li");
  await expect(placed).toHaveCount(0);

  await tile.click();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  const tip = page.locator("#furnish-tip");
  const box = (await page.locator("#viewer-root canvas, canvas").first().boundingBox())!;
  let fits = false;
  for (let i = 0; i < 100 && !fits; i++) {
    await page.mouse.move(box.x + box.width * (0.28 + 0.045 * (i % 10)), box.y + box.height * (0.2 + 0.06 * Math.floor(i / 10)));
    await page.waitForTimeout(40);
    fits = /^Click to put it here/.test(await tip.innerText());
  }
  expect(fits).toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await expect(placed).toHaveText(["Test Barrel"]);
  await expect(tile).toHaveAttribute("aria-pressed", "false");
  const kept = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("stamp-book:furniture") ?? "{}")).flat() as { stamp: string; turn: number }[]);
  expect(await kept()).toMatchObject([{ stamp: "e2e-barrel", turn: 0 }]);
  await tip.locator("[data-do=turn]").click();
  await expect.poll(async () => (await kept())[0].turn).toBe(1);

  await page.reload();
  await openPlan();
  await expect(placed).toHaveText(["Test Barrel"], { timeout: 20_000 });
  const sent: { furniture?: { id: string; turn: number }[] }[] = [];
  await page.route("**/import/swap", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { added: 1, skipped: 0, category: house!.category, id: house!.id } });
  });
  await page.locator("#hud-save-new").click();
  await expect(page.locator("#hud-save-name")).toHaveValue(`${house!.name} (furnished)`);
  // The page loads again by itself once it has saved; a reload of our own on top of that would cut it short.
  const again = page.waitForEvent("load");
  await page.locator(".save-form button[type=submit]").click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].furniture).toMatchObject([{ id: "e2e-barrel", turn: 1 }]);

  await again;
  await expect(page.locator("#hud-save-undo")).toBeVisible();
  await page.reload();
  await openPlan();
  // The house still has it: only its copy was saved.
  await expect(placed).toHaveText(["Test Barrel"], { timeout: 20_000 });
  await placed.locator("button").first().click();
  await page.keyboard.press("Delete");
  await expect(placed).toHaveCount(0);
  expect(await kept()).toEqual([]);

  // In front of a door it can still go, with the reason beside it from then on.
  await tile.click();
  let spoils = false;
  for (let i = 0; i < 400 && !spoils; i++) {
    await page.mouse.move(box.x + box.width * (0.25 + 0.025 * (i % 20)), box.y + box.height * (0.16 + 0.034 * Math.floor(i / 20)));
    await page.waitForTimeout(25);
    spoils = /Click to put it here anyway/.test(await tip.innerText());
  }
  expect(spoils).toBe(true);
  const reason = (await tip.locator("span").innerText()).replace(/\. Click.*/, "");
  await page.mouse.down();
  await page.mouse.up();
  await expect(placed.locator("small")).toHaveText(reason);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("furnishes a room as an idea, another way, back and out again, and leaves one's own pieces", async ({ page }) => {
  test.slow();
  const houses = catalog.stamps.filter((s) => s.category === "medieval_houses");
  const house = houses.find((s) => s.id === "medieval-houses-0969-x-2150-z-2377") ?? houses[0];
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  const made = (id: string, name: string, tags: string[]) => ({ id: `e2e-${id}`, category: "medieval_houses", name, tags: ["interior piece", "furniture", ...tags] });
  const pieces = [made("one", "Test Shelf", ["bookshelf"]), made("two", "Test Case", ["bookcase"]), made("lamp", "Test Lamp", ["lamp"]), made("nook", "Test Nook", ["reading"])];
  const others = (catalog.stamps as Stamp[]).map((s) => ({ ...s, words: undefined, tags: s.tags?.filter((tag) => !/^interior (piece|set)$/.test(tag)) }));
  await page.route("**/catalog.json", (route) => route.fulfill({ json: { ...catalog, stamps: [...others, ...pieces] } }));
  await page.route("**/library/medieval_houses/e2e-*/**", (route) =>
    route.request().url().includes("schematic.schem") ? route.fulfill({ body: barrelSchem() }) : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
  );
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("u");
  await page.keyboard.press("y");
  await page.locator('[data-list="furnish"]').click();
  const idea = page.getByLabel("Room idea");
  const make = page.locator('[data-make="library"]');
  await expect(make).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-make]")).toHaveCount(1);
  const [shuffle, back] = [page.getByRole("button", { name: "Shuffle" }), page.getByRole("button", { name: "Back", exact: true })];
  await expect(shuffle).toBeHidden();
  await expect(back).toBeHidden();
  type Kept = { stamp: string; x: number; z: number; turn: number; idea?: string };
  const kept = () => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("stamp-book:furniture") ?? "{}")).flat() as Kept[]);

  await make.click();
  const placed = page.locator(".furnish-placed li");
  await expect(placed.filter({ hasText: /Test (Shelf|Case)/ })).toHaveCount(2);
  await expect(placed.filter({ hasText: "Test Nook" })).toHaveCount(1);
  await expect(placed.locator("small")).toHaveCount(0);
  await expect(idea).toHaveValue("library");
  const first = await kept();
  expect(first.every((at) => at.idea === "library")).toBe(true);

  await shuffle.click();
  await expect.poll(kept).not.toEqual(first);
  await back.click();
  await expect.poll(kept).toEqual(first);
  // Once more is the room as it was found.
  await back.click();
  await expect.poll(kept).toEqual([]);
  await expect(back).toBeHidden();
  await make.click();
  await expect(placed.filter({ hasText: "Test Nook" })).toHaveCount(1);

  // One turned by hand is one's own.
  await placed.filter({ hasText: "Test Nook" }).locator("button").click();
  await page.locator("#furnish-tip [data-do=turn]").click();
  await expect.poll(async () => (await kept()).filter((at) => !at.idea).length).toBe(1);
  const mine = (await kept()).find((at) => !at.idea);
  await shuffle.click();
  await expect.poll(async () => (await kept()).filter((at) => at.stamp === "e2e-nook")).toEqual([mine]);
  await idea.selectOption("");
  await expect.poll(kept).toEqual([mine]);
  await expect(placed).toHaveText(["Test Nook"]);
  expect(errors).toEqual([]);
});

test("keeps several floor plans for a house, each with its own furniture and room names", async ({ page }) => {
  test.slow();
  const houses = catalog.stamps.filter((s) => s.category === "medieval_houses");
  const house = houses.find((s) => s.id === "medieval-houses-0969-x-2150-z-2377") ?? houses[0];
  test.skip(!house, "No houses in this library");
  const errors = watchErrors(page);
  const piece = { id: "e2e-one", category: "medieval_houses", name: "Test Shelf", tags: ["interior piece", "furniture", "bookshelf"] };
  const others = (catalog.stamps as Stamp[]).map((s) => ({ ...s, words: undefined, tags: s.tags?.filter((tag) => !/^interior (piece|set)$/.test(tag)) }));
  await page.route("**/catalog.json", (route) => route.fulfill({ json: { ...catalog, stamps: [...others, piece] } }));
  await page.route("**/library/medieval_houses/e2e-*/**", (route) =>
    route.request().url().includes("schematic.schem") ? route.fulfill({ body: barrelSchem() }) : route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
  );
  const open = async () => {
    await expect(page.locator("#floor-picker .floor-enter")).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("u");
    await page.keyboard.press("y");
  };
  await page.goto(`/#/${house!.category}/${house!.id}`);
  await open();
  const bar = page.locator("#hud-plans");
  const pick = bar.getByRole("combobox", { name: "Floor plan" });
  const placed = page.locator(".furnish-placed li");
  const roomName = page.getByLabel("Name of this room");
  const inHouse = () => page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem("stamp-book:furniture") ?? "{}")) as unknown[][]).flat().length);

  await page.locator('[data-list="rooms"]').click();
  await expect(pick.locator("option")).toHaveText(["Plan 1"]);
  await expect(bar.getByRole("button", { name: "Take this plan away" })).toBeHidden();
  await roomName.fill("Den");
  await roomName.press("Enter");
  await page.locator('[data-list="furnish"]').click();
  await expect(bar).toBeVisible();
  const idea = page.getByLabel("Room idea");
  const make = page.locator('[data-make="library"]');
  await expect(make).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-make]")).toHaveCount(1);
  await make.click();
  await expect(placed).toHaveCount(1);

  // A new plan has empty rooms without names, and the first keeps its own.
  await bar.getByRole("button", { name: "New" }).click();
  await expect(pick.locator("option")).toHaveText(["Plan 1 (1 piece)", "Plan 2 (empty)"]);
  await expect(pick).toHaveValue("1");
  await expect(placed).toHaveCount(0);
  await expect(page.locator('[data-furnish="room"] option').first()).toHaveText("Room 1");
  await expect.poll(inHouse).toBe(0);
  await pick.selectOption("0");
  await expect(placed).toHaveCount(1);
  await expect(page.locator('[data-furnish="room"] option').first()).toHaveText("Den");

  // A copy, with a name of its own, is another plan from there on.
  await bar.getByRole("button", { name: "Copy" }).click();
  await expect(placed).toHaveCount(1);
  await bar.getByRole("button", { name: "Name this plan" }).click();
  await bar.getByLabel("Name of this plan").fill("Guest house");
  await bar.getByLabel("Name of this plan").press("Enter");
  await expect(pick.locator("option")).toHaveText(["Plan 1 (1 piece)", "Plan 2 (empty)", "Guest house (1 piece)"]);
  await page.locator("#hud-save-new").click();
  await expect(page.locator("#hud-save input[type=text], #hud-save input:not([type])").first()).toHaveValue(/Guest house/);
  await page.keyboard.press("Escape");
  await page.getByLabel("Room idea").selectOption("");
  await expect(pick.locator("option").last()).toHaveText("Guest house (empty)");

  // All there after a reload, on the plan left.
  await page.reload();
  await open();
  await page.locator('[data-list="furnish"]').click();
  await expect(pick).toHaveValue("2");
  await expect(placed).toHaveCount(0);
  await pick.selectOption("0");
  await expect(placed).toHaveCount(1);

  await bar.getByRole("button", { name: "Take this plan away" }).click();
  await expect(pick.locator("option")).toHaveText(["Plan 2 (empty)", "Guest house (empty)"]);
  await expect(placed).toHaveCount(0);
  await bar.getByRole("button", { name: "Bring back Plan 1" }).click();
  await expect(pick.locator("option")).toHaveText(["Plan 1 (1 piece)", "Plan 2 (empty)", "Guest house (empty)"]);
  await expect(placed).toHaveCount(1);

  // Only for what belongs to a plan.
  await page.locator('[data-list="design"]').click();
  await expect(bar).toBeHidden();
  expect(errors).toEqual([]);
});
