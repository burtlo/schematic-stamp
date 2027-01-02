/** Changing a build: swapping blocks, Design and its palettes, and saving the result as a new stamp. */
import { expect, test } from "@playwright/test";
import { type Stamp } from "../src/book/stampBook";
import { andGate, answerForEveryTest, built, catalog, NO_LIBRARY, openLoaded, redstone, reload, snapshot, swapSolid, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

test("swap mode: swap a block from either list, carry it to the next stamp, save it as a new one, undo it", async ({ page }) => {
  const errors = watchErrors(page);
  // A copy saved from another stamp keeps its own blocks, so it would not take the swap.
  const next = redstone.find((s) => s.id === "redstone-or-gate") ?? redstone.find((s) => s.id !== andGate.id && !s.madeFrom)!;
  const swaps = () => page.evaluate(() => Object.values((window as unknown as { __stampDebug: { snapshot(): { swaps: Record<string, string> } } }).__stampDebug.snapshot().swaps));
  const mode = page.locator("#hud-visibility [data-swap-mode]");
  const cyan = page.locator('#hud-visible-list li[data-block="minecraft:cyan_concrete"]');
  await openLoaded(page, `/#/redstone/${andGate.id}`);

  // Off, a click hides the block. On, it opens the picker and hides nothing.
  await expect(mode).toHaveAttribute("aria-pressed", "false");
  await page.locator("#hud-visible-list li").last().click();
  await expect(page.locator("#hud-visible-list li").last()).toHaveAttribute("aria-checked", "false");
  await page.locator("#hud-visible-list li").last().click();
  await swapSolid(page, "cy con");
  expect(await swaps()).toEqual(["minecraft:cyan_concrete"]);
  await expect(cyan).toContainText("was ");
  await expect(page.locator("#hud-visible-list li.off")).toHaveCount(0);

  // List has the same swap and its own button, and a click there does not tick the row off.
  await page.locator('[data-list="shopping"]').click();
  const row = page.locator('#hud-materials-list li[data-item="minecraft:cyan_concrete"]').first();
  await expect(row).toContainText("ny solid block");
  await expect(page.locator("#hud-list-head [data-swap-mode]")).toHaveAttribute("aria-pressed", "true");
  await expect(row).toContainText("was ");
  await row.click();
  await expect(page.locator(".list-tabs")).toBeHidden();
  await expect(page.locator(".swap-back")).toHaveText("List");
  await expect(page.locator(".swap-results h4").first()).toHaveText("As built and recent");
  await expect(page.locator(".swap-results")).toContainText("Solid blocks");
  await page.locator(".swap-back").click();
  await expect(page.locator(".swap-search")).toBeHidden();
  await expect(row).not.toHaveClass(/done/);
  await page.locator('[data-list="visibility"]').click();
  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("x");
  await expect(mode).toHaveAttribute("aria-pressed", "false");

  await page.evaluate((id) => (location.hash = `#/redstone/${id}`), next.id);
  await expect.poll(async () => (await snapshot(page)).viewingId).toBe(next.id);
  expect(await swaps()).toEqual(["minecraft:cyan_concrete"]);
  await reload(page);
  await expect(cyan).toContainText("was ", { timeout: 20_000 });

  // Saving is answered here, so the test leaves the library alone.
  let sent: { id: string; name: string; swaps: { to: string; cells: number[] }[] } | null = null;
  await page.route("**/import/swap", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { added: 1, skipped: 0, category: "redstone", id: andGate.id } });
  });
  await page.locator("#hud-save-new").click();
  await expect(page.locator("#hud-save-name")).toHaveValue(`${next.name} (Cyan Concrete)`);
  await expect(page.locator("#hud-save-cut")).toBeHidden();
  await page.locator(".save-form button[type=submit]").click();
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe(andGate.id);
  expect(sent!.id).toBe(next.id);
  expect(sent!.swaps.map((swap) => swap.to)).toEqual(["minecraft:cyan_concrete"]);
  expect(sent!.swaps[0].cells.length).toBeGreaterThan(0);

  await mode.click();
  await cyan.locator(".swap-undo").click();
  await expect(cyan).toHaveCount(0);
  expect(await swaps()).toEqual([]);
  expect(errors).toEqual([]);
});

test("edits are still there when the page is loaded again, until undone or saved", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const probe = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { changed: number; textures: object } } }).__stampDebug.snapshot());
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("stamp-book:edits:")));
  const changes = page.locator(".save-changes");
  const design = async () => {
    await page.locator('[data-list="design"]').click();
    await page.locator('[aria-label="Materials"] [data-palette]').first().click();
    await expect(changes).toContainText("textured");
  };
  await design();
  await expect.poll(async () => (await probe()).changed).toBeGreaterThan(0);
  const before = await probe();
  await reload(page);
  await expect(changes).toContainText("textured", { timeout: 20_000 });
  expect(await probe()).toMatchObject({ changed: before.changed, textures: before.textures });

  await page.locator("#hud-save-undo").click();
  await expect(changes).toHaveText("As built");
  expect(await kept()).toEqual([]);
  await reload(page);
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe(andGate.id);
  await expect(changes).toHaveText("As built");

  // Once saved as a stamp of its own, the one it came from is as built. Answered here, so the library is left alone.
  const other = redstone.find((s) => s.id !== andGate.id)!;
  await page.route("**/import/swap", (route) => route.fulfill({ json: { added: 1, skipped: 0, category: "redstone", id: other.id } }));
  await design();
  expect(await kept()).toHaveLength(1);
  await page.locator("#hud-save-new").click();
  await page.locator(".save-form button[type=submit]").click();
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe(other.id);
  expect(await kept()).toEqual([]);
  expect(errors).toEqual([]);
});

test("design: palettes on the left and the mix on the right, only while designing; nothing scrolls away under the mouse", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 1000 });
  await openLoaded(page, "/#/redstone/redstone-brewing-tower");
  const palettes = page.locator("#hud-palettes");
  const mix = page.locator("#hud-mix");
  await expect(palettes).toBeHidden();
  await expect(mix).toBeHidden();
  await page.locator('[data-list="design"]').click();
  await expect(palettes).toBeVisible();
  await expect(mix).toContainText("Choose a palette on the left");

  // Four of each group, and a pill for the rest that also puts them away again.
  const colors = page.locator('[aria-label="Color gradients"] [data-palette]');
  const pill = page.locator('[data-group="colors"]');
  await expect(colors).toHaveCount(4);
  await expect(page.locator('[aria-label="Materials"] [data-palette]')).toHaveCount(4);
  await expect(pill).toHaveText(/^\d+ more$/);
  const more = Number((await pill.innerText()).split(" ")[0]);
  await pill.click();
  await expect(colors).toHaveCount(4 + more);
  await colors.last().click();
  await expect(pill).toHaveText("Show fewer");
  await pill.click();
  // The one in use stays among the four.
  await expect(colors).toHaveCount(4);
  await expect(colors.last()).toHaveAttribute("aria-pressed", "true");
  await expect(mix.locator(".design-row").nth(1)).toBeVisible();
  await expect(page.locator(".design-pattern")).toBeVisible();

  // Crossing the build marks blocks in the list without moving it.
  const list = page.locator("#hud-design-blocks");
  const marked = new Set<string>();
  for (let y = 250; y <= 750; y += 40) {
    await page.mouse.move(640 + (y % 3) * 60, y);
    await page.waitForTimeout(130);
    for (const name of await list.locator("li.hovered .item-name").allInnerTexts()) marked.add(name);
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  }
  expect(marked.size).toBeGreaterThan(1);
  await expect(page.locator("#hud-info .panel-fold")).toHaveCount(1);

  await page.locator('[data-list="visibility"]').click();
  await expect(palettes).toBeHidden();
  await expect(mix).toBeHidden();
});

test("design: mix a palette into a block, change its pattern, save it, take it off", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const made = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { textures: Record<string, { pattern: string; seed: number; mix: { id: string }[] }> } } }).__stampDebug.snapshot().textures);
  const kinds = () => page.locator("#hud-materials-list li[data-item]").count();
  const before = await kinds();

  await page.locator('[data-list="design"]').click();
  await expect(page.locator(".design-pattern")).toBeHidden();
  // The blocks are listed as in Visibility: even rows, or the gallery, whichever was chosen there.
  const rows = page.locator("#hud-design-blocks li");
  const heights = await rows.evaluateAll((all) => all.map((row) => Math.round(row.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  await page.locator('#hud-design [data-blocks-layout="gallery"]').click();
  await expect(page.locator("#hud-visible-list")).toHaveClass(/gallery/);
  await expect(rows.first().locator(".item-name")).toBeHidden();
  await page.locator('#hud-design [data-blocks-layout="list"]').click();
  await expect(rows.first()).toHaveAttribute("aria-checked", "true");
  if ((await rows.count()) > 1) {
    await rows.nth(1).press("Enter");
    await expect(rows.nth(1)).toHaveAttribute("aria-checked", "true");
    await rows.first().click();
  }
  const palette = page.locator('[aria-label="Materials"] [data-palette]').first();
  await palette.click();
  await expect(palette).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#hud-changes")).toContainText("textured");
  await expect.poll(kinds).toBeGreaterThan(before);

  const [from] = Object.keys(await made());
  await page.locator('[data-pattern="veins"]').click();
  await page.locator(".design-shuffle").click();
  await expect.poll(async () => (await made())[from]).toMatchObject({ pattern: "veins", seed: 2 });
  const first = page.locator(".design-row b").first();
  await page.locator('[data-weight="0"]').fill("0");
  await expect(first).toHaveText("0%");
  const mixed = (await made())[from].mix.length;
  await page.locator(".design-add").click();
  await page.locator(".design-find input").fill("cy con");
  await page.locator(".design-find input").press("Enter");
  await expect(page.locator(".design-mix")).toContainText("Cyan Concrete");
  await page.locator(".design-add").click();
  await page.locator('[data-drop="1"]').click();
  await expect.poll(async () => (await made())[from].mix.length).toBe(mixed);

  // Saving is answered here, so the test leaves the library alone.
  let sent: { swaps: { to: string; cells: number[] }[] } | null = null;
  await page.route("**/import/swap", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 400, json: { error: "Not in a test." } });
  });
  await page.locator("#hud-save-new").click();
  await expect(page.locator("#hud-save-name")).toHaveValue(/ \(textured .+\)$/);
  await page.locator(".save-form button[type=submit]").click();
  await expect(page.locator(".save-problem[role=alert]")).toHaveText("Not saved. Not in a test.");
  expect(sent!.swaps.map((swap) => swap.to)).toContain("minecraft:cyan_concrete");

  await page.locator(".design-remove").click();
  await expect(page.locator(".save-changes")).toHaveText("As built");
  await expect.poll(kinds).toBe(before);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("design: swap a block from its own row", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const label = () => page.locator('[data-list="visibility"]').evaluate((tab) => {
    const range = document.createRange();
    range.selectNodeContents(tab.firstChild!);
    return range.getBoundingClientRect().x;
  });
  const before = await label();
  await page.locator("#hud-visible-list li").last().click();
  await expect(page.locator(".tab-off")).toHaveText("1");
  expect(await label(), "the label keeps its place beside the count").toBe(before);
  await page.locator("#hud-visible-list li").last().click();

  const solid = await page.locator("#hud-materials-list li:has(.free)").first().getAttribute("data-item");
  await page.locator('[data-list="design"]').click();
  const row = page.locator(`#hud-design-blocks li[data-design-block="${solid}"]`);
  await row.locator(".design-swap").click();
  await expect(row).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".swap-back")).toHaveText("Design");
  await page.locator(".swap-search").fill("cy con");
  await page.locator(".swap-search").press("Enter");
  await expect(page.locator(".swap-shown b")).toHaveText("Cyan Concrete");
  await page.locator(".swap-search").press("Escape");
  await expect(row.locator(".item-name")).toContainText("Cyan Concrete");
  await expect(row).toContainText("was ");
  // X opens the same picker for the chosen block, and closes it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("x");
  await expect(page.locator(".swap-shown b")).toBeVisible();
  await page.locator('[data-swap="reset"]').click();
  await page.locator(".swap-back").click();
  await expect(row).not.toContainText("was ");
  expect(errors).toEqual([]);
});

test("design: save a palette, use it on another block, replace it, delete it and undo", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="design"]').click();
  const rows = page.locator("#hud-design-blocks li");
  const count = await rows.count();
  expect(count, "every kind of block is listed").toBeGreaterThan(1);
  const own = page.locator('[data-palette="own:My rock"]');
  const keep = page.locator(".design-keep");
  await expect(keep).toBeHidden();

  await page.locator("[data-palette]").first().click();
  await page.locator('[data-weight="1"]').fill("7");
  await keep.click();
  await page.locator(".design-name input").fill("My rock");
  await page.locator(".design-name input").press("Enter");
  await expect(own).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-palette]").first()).toHaveAttribute("data-palette", "own:My rock");
  await expect(page.locator('[data-palette][aria-pressed="true"]')).toHaveCount(1);

  // It is still there after a reload, for the other blocks too, in the amounts saved.
  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeAttached({ timeout: 20_000 });
  await page.locator('[data-list="design"]').click();
  await own.click();
  await expect(page.locator('[data-weight="1"]')).toHaveValue("7");
  await rows.nth(1).click();
  await expect(own).toHaveAttribute("aria-pressed", "false");
  await own.click();
  await expect(own).toHaveAttribute("aria-pressed", "true");

  await keep.click();
  await expect(page.locator(".design-name input")).toHaveValue("My rock");
  await expect(page.locator(".design-name [type=submit]")).toHaveText("Replace");
  await page.keyboard.press("Escape");
  await expect(page.locator(".design-name")).toBeHidden();

  await own.hover();
  await page.locator('[data-forget="own:My rock"]').click();
  await expect(own).toHaveCount(0);
  await page.locator(".design-undo").click();
  await expect(own).toHaveCount(1);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("design: quick changes all count, and a palette saved right after them has them", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="design"]').click();
  await page.locator("[data-palette]").first().click();
  await expect(page.locator('[data-weight="2"]')).toBeAttached();
  // All before the build can be drawn again.
  await page.evaluate(() => {
    const move = (i: number, value: string) => {
      const slider = document.querySelector<HTMLInputElement>(`[data-weight="${i}"]`)!;
      slider.value = value;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    };
    move(1, "7");
    move(2, "9");
    document.querySelector<HTMLButtonElement>(".design-keep")!.click();
    const form = document.querySelector<HTMLFormElement>(".design-name")!;
    form.querySelector("input")!.value = "Quick";
    form.requestSubmit();
  });
  const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem("stamp-book:palettes")!) as { blocks: { weight: number }[] }[])[0].blocks.map(({ weight }) => weight));
  expect(saved).toContain(7);
  expect(saved).toContain(9);
  await expect(page.locator(".design-row b").nth(1)).not.toHaveText("13%");
  await expect(page.locator('[data-weight="1"]')).toHaveValue("7");
  await expect(page.locator('[data-weight="2"]')).toHaveValue("9");
});

test("design: a stamp saved right after a change is saved with it", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const sent: unknown[] = [];
  await page.route("**/import/swap", (route) => {
    sent.push((route.request().postDataJSON() as { swaps: unknown }).swaps);
    return route.fulfill({ status: 400, json: { error: "Not in a test." } });
  });
  await page.locator('[data-list="design"]').click();
  const palettes = page.locator('[aria-label="Materials"] [data-palette]');
  const save = async (count: number) => {
    await page.locator(".save-form button[type=submit]").click();
    await expect.poll(() => sent.length).toBe(count);
    await expect(page.locator(".save-problem[role=alert]")).toHaveText("Not saved. Not in a test.");
  };
  await palettes.first().click();
  await expect(page.locator("#hud-changes")).toContainText("textured");
  await page.locator("#hud-save-new").click();
  await save(1);
  // Another palette, and saved before the build can be drawn again.
  await page.evaluate(() => {
    document.querySelectorAll<HTMLButtonElement>('[aria-label="Materials"] [data-palette]')[1].click();
    document.querySelector<HTMLFormElement>(".save-form")!.requestSubmit();
  });
  await expect.poll(() => sent.length).toBe(2);
  await page.waitForTimeout(700);
  await save(3);
  expect(sent[1]).not.toEqual(sent[0]);
  expect(sent[1]).toEqual(sent[2]);
});

test("design: a color gradient, and deleting a ready-made palette and bringing it back", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="design"]').click();
  const colors = page.locator('[aria-label="Color gradients"] [data-palette]');
  await expect(colors).toHaveCount(4);
  await page.locator('[data-group="colors"]').click();
  expect(await colors.count()).toBeGreaterThan(40);
  const sunset = page.locator('[data-palette="color-sunset"]');
  await sunset.click();
  await expect(sunset).toHaveAttribute("aria-pressed", "true");
  // The gate's base is a single layer, so its colors run along it.
  await expect(page.locator('[data-pattern="along"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".design-row b").nth(1)).toHaveText("13%");

  const ocean = page.locator('[data-palette="color-ocean"]');
  await ocean.hover();
  await page.locator('[data-forget="color-ocean"]').click();
  await expect(ocean).toHaveCount(0);
  await page.locator(".design-undo").click();
  await expect(ocean).toHaveCount(1);
  await ocean.hover();
  await page.locator('[data-forget="color-ocean"]').click();
  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeAttached({ timeout: 20_000 });
  await page.locator('[data-list="design"]').click();
  await page.locator('[data-group="colors"]').click();
  await expect(sunset).toHaveCount(1);
  await expect(ocean).toHaveCount(0);
  await expect(page.locator(".design-back")).toHaveText("Bring back 1 deleted palette");
  await page.locator(".design-back").click();
  await expect(ocean).toHaveCount(1);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("design: a color combination from the builds, mostly its first block", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="design"]').click();
  const combinations = page.locator('[aria-label="Color combinations"] [data-palette]');
  await expect(combinations).toHaveCount(4);
  await expect(combinations.first().locator(".design-strip > span")).toHaveCount(5);
  await page.locator('[data-group="combinations"]').click();
  expect(await combinations.count()).toBeGreaterThan(25);
  const mermaid = page.locator('[data-palette="combo-mermaid-cottage"]');
  await mermaid.click();
  await expect(mermaid).toHaveAttribute("aria-pressed", "true");
  const amounts = (await page.locator(".design-row b").allInnerTexts()).map((text) => parseInt(text)).filter(Boolean);
  expect(amounts).toEqual([33, 25, 17, 17, 8]);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("design: a palette for the whole build goes on, changes, and comes off to what was there before", async ({ page }) => {
  const errors = watchErrors(page);
  const house = (catalog.stamps as Stamp[]).find((stamp) => stamp.category === "medieval_houses");
  test.skip(!house, "needs a house pack");
  await openLoaded(page, `/#/medieval_houses/${house!.id}`);
  await page.locator('[data-list="design"]').click();
  const whole = page.locator('[aria-label="Whole build"] [data-dress]');
  await expect(whole).toHaveCount(4);
  const shown = () => page.locator("#hud-design-blocks li").evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset.designBlock} ${(row as HTMLElement).dataset.shown}`).join());
  // A texture of one's own comes back in the end.
  await page.locator('[data-palette="color-white-to-black"]').click();
  await expect(page.locator(".design-mark")).toHaveCount(1);
  const before = await shown();

  await whole.first().click();
  await expect(whole.first()).toHaveAttribute("aria-pressed", "true");
  await expect.poll(shown).toContain("minecraft:prismarine");
  await expect(page.locator(".design-mark")).toHaveCount(0);
  const mermaid = await shown();
  await whole.nth(1).click();
  await expect(whole.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(whole.first()).toHaveAttribute("aria-pressed", "false");
  await expect.poll(shown).not.toBe(mermaid);

  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeAttached({ timeout: 20_000 });
  await page.locator('[data-list="design"]').click();
  await expect(whole.nth(1)).toHaveAttribute("aria-pressed", "true");
  // What was there before is only known until a reload; then it comes off to as built.
  await whole.nth(1).click();
  await expect.poll(shown).toBe(before);
  await page.locator('[data-palette="color-white-to-black"]').click();
  await whole.first().click();
  await expect(page.locator(".design-mark")).toHaveCount(0);
  await whole.first().click();
  await expect(page.locator(".design-mark")).toHaveCount(1);
  expect(await shown()).toBe(before);

  // Redstone is built for what its blocks do.
  await page.goto(`/#/redstone/${andGate.id}`);
  await expect(page.locator("#hud-design-blocks li", { hasText: "Redstone Lamp" })).toBeVisible();
  await expect(whole).toHaveCount(0);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("save as: tells what it will do, how it goes and what came of it, until another stamp is opened", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const note = page.locator(".save-card.saved");
  await expect(note).toBeHidden();
  await page.locator('[data-list="design"]').click();
  await page.locator("[data-palette]").first().click();
  // Answered here, so the test leaves the library and the game alone; the page then opens the stamp named.
  let finish = () => {};
  const asked = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/import/swap", async (route) => {
    await asked;
    await route.fulfill({ json: { added: 1, skipped: 0, category: "redstone", id: andGate.id, say: "rocky gate" } });
  });
  await page.locator("#hud-save-new").click();
  await expect(page.locator(".save-where")).toHaveText(`${andGate.name} stays as it is.`);
  await page.locator("#hud-save-name").fill("Rocky gate");
  await page.locator(".save-form button[type=submit]").click();
  await expect(page.locator(".save-title")).toHaveText(/^Saving…/);
  await expect(page.locator(".save-card.saving .save-name")).toHaveText("Rocky gate");
  // It stays while it is saving.
  await page.mouse.click(640, 120);
  await expect(page.locator(".save-card.saving")).toBeVisible();
  await expect(page.locator(".save-form")).toBeHidden();
  await expect(page.locator("#hud-save-undo")).toBeDisabled();
  finish();
  await expect(note.locator(".save-name")).toHaveText("Rocky gate", { timeout: 20_000 });
  await expect(page.locator(".save-title")).toHaveText(/^✓ Saved/);
  await expect(note).toContainText("Say “show me rocky gate”.");
  await expect(note.locator("[data-original]")).toHaveText(`Back to ${andGate.name}`);
  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeAttached({ timeout: 20_000 });
  await expect(note).toBeHidden();
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("layers: save the ones shown as a new stamp, with the block being tried", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const height = (await snapshot(page)).volume![1];
  const square = (i: number) => page.locator(`#hud-slice-list .hud-slice[data-index="${i}"]`);
  const save = page.locator("#hud-save-new");
  const name = page.locator("#hud-save-name");
  const cut = page.locator("#hud-save-cut");
  const shown = height > 2 ? `1–${height - 1}` : "1";

  // Offered only while some layers are hidden and the rest hold blocks.
  await expect(save).toBeDisabled();
  const maker = page.locator("#hud-materials-credit");
  await expect(maker).toBeVisible();
  // Within the panel, once it has finished opening.
  const top = () => page.locator("#hud-materials").evaluate(async (panel) => {
    await Promise.allSettled(panel.getAnimations({ subtree: true }).map((animation) => animation.finished));
    return Math.round(panel.querySelector(".list-tabs")!.getBoundingClientRect().top - panel.getBoundingClientRect().top);
  });
  const before = await top();
  expect(before).toBeGreaterThan(40);
  await square(0).click({ modifiers: ["Alt"] });
  await expect(save).toBeEnabled();
  // What changed takes the place of who made it, so the squares stay put under the pointer.
  await expect(maker).toBeHidden();
  expect(await top()).toBe(before);
  await page.locator("#hud-slice-all").click();
  await expect(save).toBeDisabled();
  for (let i = 0; i < height; i++) await square(i).click();
  await expect(page.locator("#hud-changes")).toContainText("nothing to save");
  await expect(save).toBeDisabled();
  await page.locator("#hud-slice-all").click();

  await square(0).click();
  await save.click();
  await expect(name).toHaveValue(`${andGate.name} (layers Y ${shown})`);
  await expect(cut).toBeHidden();
  await name.press("Escape");
  await expect(name).toBeHidden();
  await page.locator('#hud-visible-list li').first().click();
  await save.click();
  await expect(page.locator(".save-note")).toContainText("Kinds of block you have hidden are still saved");
  await name.press("Escape");
  await page.locator('#hud-visible-list li').first().click();

  await swapSolid(page, "cy con");
  await page.locator("#hud-visibility [data-swap-mode]").click();
  await expect(page.locator(".save-changes")).toHaveText(`1 kind of block swapped · layers Y ${shown} shown`);
  await page.locator("#hud-save-undo").click();
  await expect(save).toBeDisabled();
  expect((await snapshot(page)).slices.hidden).toEqual([]);

  await square(0).click();
  await swapSolid(page, "cy con");
  await page.locator("#hud-visibility [data-swap-mode]").click();
  await save.click();
  await expect(name).toHaveValue(`${andGate.name} (Cyan Concrete, layers Y ${shown})`);
  await cut.uncheck();
  await expect(name).toHaveValue(`${andGate.name} (Cyan Concrete)`);
  await expect(page.locator(".save-note")).toContainText("Saves every layer");
  await cut.check();

  // Saving is answered here, so the test leaves the library alone: first with an error, then with a stamp to open.
  const next = redstone.find((s) => s.id !== andGate.id)!;
  let sent: { id: string; name: string; swaps: { to: string }[]; layers: { axis: string; shown: number[] } } | null = null;
  await page.route("**/import/swap", (route) => {
    if (!sent) {
      sent = route.request().postDataJSON();
      return route.fulfill({ status: 400, json: { error: "Another import is running." } });
    }
    return route.fulfill({ json: { added: 1, skipped: 0, category: "redstone", id: next.id } });
  });
  await name.fill("Top half");
  await name.press("Enter");
  await expect(page.locator(".save-problem[role=alert]")).toHaveText("Not saved. Another import is running.");
  expect(sent!).toMatchObject({ id: andGate.id, name: "Top half", layers: { axis: "y", shown: Array.from({ length: height - 1 }, (_, i) => i + 1) } });
  expect(sent!.swaps.map((swap) => swap.to)).toEqual(["minecraft:cyan_concrete"]);
  await name.press("Enter");
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe(next.id);
  expect((await snapshot(page)).slices.hidden).toEqual([]);
  // The refused save above is itself logged as a failed resource.
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("a house in many palettes is one stamp, and Design switches between them", async ({ page }) => {
  const members = new Map<string, Stamp[]>();
  for (const stamp of catalog.stamps as Stamp[]) if (stamp.shape) members.set(stamp.shape, [...(members.get(stamp.shape) ?? []), stamp]);
  // The most palettes, to fill the column with.
  const house = [...members.values()].filter((all) => all.length > 5).sort((a, b) => b.length - a.length)[0];
  test.skip(!house, "needs a house pack");
  const [first, , third] = house!;
  // The palettes to mix with, and so the panel's height, come once the build has loaded.
  await openLoaded(page, `/#/${third.category}/${third.id}`);
  const selected = page.locator("#hud-library-grid .hud-thumb.selected");
  await expect(selected).toHaveAttribute("data-id", third.id);
  await expect(selected).toHaveClass(/stacked/);
  await expect(selected).toHaveAttribute("title", new RegExp(`, ${house!.length} palettes`));
  await expect(page.locator(`#hud-library-grid [data-id="${first.id}"]`)).toHaveCount(0);
  await expect(page.locator(".list-tabs button")).toHaveText([/^Visibility/, "Design", "Block setup", "List"]);
  await page.locator('[data-list="design"]').click();
  await expect(page.locator("[data-build-palette]")).toHaveCount(house!.length);
  // Folding the stamps away gives their room to the palettes, never past the foot of the column.
  const gap = () => page.locator("#hud-palettes").evaluate((panel) => Math.round(panel.parentElement!.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom));
  const height = () => page.locator("#hud-palettes").evaluate((panel) => panel.getBoundingClientRect().height);
  // Beside the stamps it has at most this much of the column.
  const shared = await page.locator("#hud-palettes").evaluate((panel) => Math.round(panel.parentElement!.getBoundingClientRect().height * 0.58));
  await expect.poll(height).toBeLessThanOrEqual(shared + 1);
  await page.locator("#hud-library-grid .hud-thumb").evaluateAll((all) => all.forEach((tile) => tile.setAttribute("data-kept", "")));
  await page.locator(".hud-library .panel-fold").click();
  await expect.poll(height).toBeGreaterThan(shared + 50);
  expect(await gap()).toBeGreaterThanOrEqual(0);
  await page.locator(".hud-library .panel-fold").click();
  await expect.poll(height).toBeLessThanOrEqual(shared + 1);
  // Unfolding shows the tiles in view again instead of drawing them anew; rows farther off come and go with the height.
  await page.waitForTimeout(400);
  const inView = await page.locator("#hud-library-grid .hud-thumb").evaluateAll((all) => {
    const view = document.querySelector(".hud-library-scroll")!.getBoundingClientRect();
    return all.filter((tile) => tile.getBoundingClientRect().bottom > view.top && tile.getBoundingClientRect().top < view.bottom).map((tile) => tile.hasAttribute("data-kept"));
  });
  expect(inView.length).toBeGreaterThan(3);
  expect(inView).not.toContain(false);
  // The other tiles are left alone, and the last picture stays over the new one until that has loaded.
  const there = await page.locator("#hud-library-grid .hud-thumb").evaluateAll((all) => all.map((tile) => (tile.setAttribute("data-was", ""), (tile as HTMLElement).dataset.id!)));
  const pictures = await page.locator(`[data-build-palette="${first.id}"]`).evaluate((button: HTMLElement) => {
    button.click();
    return document.querySelectorAll("#hud-library-grid .hud-thumb.selected img").length;
  });
  expect(pictures, "the old picture and the new one").toBe(2);
  await expect(page.locator("#hud-library-grid .hud-thumb.selected:not([data-was])")).toHaveCount(1);
  // Another row may have come into reach at the edge of the list; those that were there are the same.
  const drawnAgain = await page.locator("#hud-library-grid .hud-thumb:not([data-was])").evaluateAll((all, ids) => all.map((tile) => (tile as HTMLElement).dataset.id!).filter((id) => ids.includes(id)), there);
  expect(drawnAgain).toEqual([]);
  await expect(selected.locator("img")).toHaveCount(1);
  await expect(page.locator("#hud-materials-title")).toHaveText(first.name);
  await expect(selected).toHaveAttribute("data-id", first.id);
  await expect(page.locator('[data-build-palette][aria-pressed="true"]')).toHaveAttribute("data-build-palette", first.id);
  expect(page.url()).toContain(first.id);

  // The full-screen book stacks it too, and in both places a stack's picture is as large as any other.
  const cardShare = (tiles: string) =>
    page.locator(tiles).evaluateAll((all) => all.map((tile) => (tile.querySelector<HTMLElement>(".card")!.offsetWidth / (tile as HTMLElement).offsetWidth).toFixed(1)));
  expect(new Set(await cardShare("#hud-library-grid .cards")).size).toBe(1);
  await page.locator("#hud-book-open").click();
  const tile = page.locator(".book-tile.focus");
  await expect(tile).toHaveAttribute("title", `${first.build ?? first.name}, ${house!.length} palettes`);
  await expect(tile.locator(".cards")).toHaveClass(/stacked/);
  // A drawn picture has a line around the build, from a filter that is in the page.
  if (!first.photos) await expect(tile.locator(".card img")).toHaveCSS("filter", /picture-outline-\d/);
  // Once in the page: three widths in each background color.
  const colors = await page.locator(".backdrop-picker [data-color]").count();
  await expect(page.locator("#picture-outlines [id^=picture-outline-]")).toHaveCount(3 * colors);
  expect(new Set(await cardShare(".book-tile .cards")).size).toBe(1);
});

test("Design opens its palettes in one movement, and the selected stamp stays in view", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/#/redstone");
  const tiles = page.locator("#hud-library-grid .hud-thumb");
  await expect(tiles.first()).toBeVisible();
  // The lowest one in view is the first the palettes would cover.
  const lowest = await tiles.evaluateAll((all) => {
    const end = document.querySelector(".hud-library-scroll")!.getBoundingClientRect().bottom;
    return all.filter((tile) => tile.getBoundingClientRect().bottom < end - 4).length - 1;
  });
  await tiles.nth(lowest).click();
  await page.waitForFunction(() => (window as unknown as { __stampDebug: { snapshot(): { vertices: number } } }).__stampDebug.snapshot().vertices > 0);
  const scroller = page.locator(".hud-library-scroll");
  const before = await scroller.evaluate((element) => element.scrollTop);
  const palettes = page.locator("#hud-palettes");
  const settled = () => expect.poll(() => palettes.evaluate((panel) => panel.getAnimations().length)).toBe(0);
  // The first time the palettes are still being made; from then on they are there.
  await page.locator('[data-list="design"]').click();
  await expect(palettes.locator(".design-picks")).toBeVisible();
  await settled();
  await page.locator('[data-list="visibility"]').click();
  await expect(palettes).toBeHidden();
  expect(Math.abs((await scroller.evaluate((element) => element.scrollTop)) - before)).toBeLessThanOrEqual(2);

  // The height it is on its way to is the height it has once there.
  const aim = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-list="design"]')!.click();
    const [grows] = document.querySelector("#hud-palettes")!.getAnimations();
    return parseFloat(String((grows.effect as KeyframeEffect).getKeyframes().at(-1)!.height));
  });
  await settled();
  expect(Math.abs((await palettes.evaluate((panel) => panel.getBoundingClientRect().height)) - aim)).toBeLessThanOrEqual(1);
  await expect(page.locator("#hud-library-grid .hud-thumb.selected")).toBeInViewport({ ratio: 0.95 });
  const [tile, list] = await Promise.all([page.locator("#hud-library-grid .hud-thumb.selected").boundingBox(), scroller.boundingBox()]);
  expect(tile!.y + tile!.height).toBeLessThanOrEqual(list!.y + list!.height);
  // A busy computer skips frames: all of it in one step keeps the stamp in view too.
  await page.locator('[data-list="visibility"]').click();
  await expect(palettes).toBeHidden();
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-list="design"]')!.click();
    document.querySelector("#hud-palettes")!.getAnimations().forEach((animation) => animation.finish());
  });
  await settled();
  await expect(page.locator("#hud-library-grid .hud-thumb.selected")).toBeInViewport({ ratio: 0.95 });
  // Share is in the corner, the way to the gallery before it, and the same way around in there.
  await page.locator('[data-list="visibility"]').click();
  await expect(palettes).toBeHidden();
  const x = async (selector: string) => (await page.locator(selector).boundingBox())!.x;
  expect(await x("#hud-share-toggle")).toBeGreaterThan(await x("#hud-book-open"));
  await page.locator("#hud-book-open").click();
  await expect(page.locator(".book-close")).toBeVisible();
  expect(await x(".book-share")).toBeGreaterThan(await x(".book-close"));
  expect(errors).toEqual([]);
});
