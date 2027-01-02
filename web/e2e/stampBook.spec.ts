import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { filterStamps, type Stamp } from "../src/book/stampBook";
import { onePerShape } from "../src/book/shapes";
import { applyChange, type Kept, type KeptChange } from "../src/book/kept";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = ["public/catalog.json", "public/mc-assets/states.json", "public/mc-assets/atlas.png"].every((f) =>
  fs.existsSync(path.join(web, f)),
);
test.skip(!built, "No built library: run npm run stamp -- import, then npm run stamp -- build");

type Catalog = { stamps: { id: string; category: string; name: string }[] };
const catalog: Catalog = built ? JSON.parse(fs.readFileSync(path.join(web, "public/catalog.json"), "utf8")) : { stamps: [] };
const redstone = catalog.stamps.filter((s) => s.category === "redstone");
const andGate = redstone.find((s) => s.id === "redstone-and-gate") ?? redstone[0];
const withSettings = redstone.find((s) => s.id === "redstone-brewer-chest") ?? redstone.find((s) => s.id === "redstone-clock-face-12") ?? andGate;

const builds = onePerShape(catalog.stamps as Stamp[]).length;

/** A library of the circuits alone, for tests that count what is there. */
const onlyCircuits = (page: Page) => page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps: redstone } }));

const count = async (page: Page) => Number((await page.locator("#hud-library-count").innerText()).replace(/\D/g, ""));

/** Fails the test on any page error or console error. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/WebSocket|favicon|\.circuit\.json/.test(`${m.text()} ${m.location().url}`)) errors.push(m.text());
  });
  return errors;
}

test.beforeEach(async ({ page, context }) => {
  // The server starts Python to answer these, for every page: slow with many tests at once, and different on each computer.
  // A test that needs another answer gives its own with page.route, which goes first.
  await context.route("**/import/game", (route) => route.fulfill({ json: { ready: true } }));
  // Never the real list of favorites and collections, which the games get too.
  await context.route("**/import/kept", (route) => route.fulfill({ json: {} }));
  await context.route("**/photos", (route) => route.fulfill({ json: { state: "idle", ready: true } }));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-cleared")) {
      localStorage.clear();
      // Most tests pick layers by number; the silhouette has one of its own.
      localStorage.setItem("stamp-book:layer-numbers", "on");
      sessionStorage.setItem("e2e-cleared", "1");
    }
  });
});

test("home shows every stamp; a tag, Favorites and a collection narrow it, add up, and come off", async ({ page }) => {
  const errors = watchErrors(page);
  const [first, second, third] = redstone;
  await page.addInitScript(([favorites, ids]) => {
    if (localStorage.getItem("schematic-stamp-book")) return;
    localStorage.setItem("schematic-stamp-book", JSON.stringify({ favorites }));
    localStorage.setItem("stamp-book:collections", JSON.stringify([{ id: "gates", name: "Gates to try", ids }]));
  }, [[first.id, second.id, third.id], [second.id, third.id]]);
  const stamps = (catalog.stamps as Stamp[]).map((stamp) => ({ ...stamp, tags: [second.id, third.id, redstone[5].id].includes(stamp.id) ? ["zorb"] : stamp.tags }));
  await page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps } }));
  await page.goto("/");
  const title = page.locator("#hud-library-title");
  const found = page.locator("#hud-library-count");
  const home = page.locator("#hud-home");
  const labels = page.locator("#hud-block-filter [data-untag]");
  const menu = page.locator(".place-menu");
  await expect(page.locator("#hud-library-grid .hud-thumb").first()).toBeVisible();
  expect(await count(page)).toBe(builds);
  await expect(title).toHaveText("All stamps");
  await expect(home).toBeDisabled();
  await expect(page.locator("#hud-sort")).toBeVisible();

  await title.click();
  await menu.locator('[data-place="favorites"]').click();
  await expect(menu).toBeHidden();
  await expect(labels).toHaveText(["Favorites×"]);
  await expect(found).toHaveText("3 found");
  await title.click();
  await expect(menu.locator('[data-place="favorites"]')).toHaveAttribute("aria-pressed", "true");
  await menu.locator('[data-place="c:gates"]').click();
  await expect(found).toHaveText("2 found");
  // Typed like any other tag.
  const box = page.locator("#hud-search");
  await box.fill("tag:zorb");
  await box.press("Enter");
  await expect(labels).toHaveText(["Favorites×", "Gates to try×", "zorb×"]);
  await expect(found).toHaveText("2 found");
  await reload(page);
  await expect(labels).toHaveCount(3);
  await expect(found).toHaveText("2 found");

  await page.locator('[data-untag="favorites"]').click();
  await page.locator('[data-untag="c:gates"]').click();
  await expect(found).toHaveText("3 found");
  await home.click();
  await expect(labels).toHaveCount(0);
  expect(await count(page)).toBe(builds);
  await box.fill("tag:favorites");
  await box.press("Enter");
  await expect(labels).toHaveText(["Favorites×"]);
  await expect(found).toHaveText("3 found");
  await box.press("Escape");
  await page.locator("#start-page").click({ position: { x: 700, y: 20 } });
  await page.keyboard.press("Backspace");
  await expect(home).toBeDisabled();
  expect(await count(page)).toBe(builds);
  await expect(page.locator("body")).not.toContainText(/categor/i);
  expect(errors).toEqual([]);
});

test("search looks through every stamp, or only those with the tags chosen", async ({ page }) => {
  const stamps = catalog.stamps as Stamp[];
  const found = (term: string, tags: string[]) => onePerShape(filterStamps(stamps, "", term, [], { withTags: tags })).length;
  const term = ["silver", "piston", "lamp"].find((each) => found(each, ["redstone"]) && found(each, []) > found(each, ["redstone"])) ?? "piston";
  await page.goto("/");
  await page.locator("#hud-search").fill(term);
  await expect.poll(() => count(page)).toBe(found(term, []));
  await page.locator("#hud-search").fill(`tag:redstone ${term}`);
  await expect.poll(() => count(page)).toBe(found(term, ["redstone"]));
  await page.locator("#hud-search").fill("zzzz-no-such-stamp");
  await expect.poll(() => count(page)).toBe(0);
});

test("a stamp opens from the address with its lists and layers", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/#/redstone/${andGate.id}`);
  await expect(page.locator("#hud-materials")).toBeVisible();
  await expect(page.locator("#hud-materials-title")).toHaveText(andGate.name);
  await expect(page.locator("#status:not([data-busy])")).toHaveText("", { timeout: 20_000 });
  await expect(page.locator('[data-list="visibility"]')).toHaveClass(/active/);
  await expect(page.locator("#hud-visibility #hud-slices")).toBeVisible();
  await expect(page.locator("#hud-visible-list li").first()).toBeVisible();
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("builds multiply counts; ticks persist and clear", async ({ page }) => {
  await page.goto(`/#/redstone/${andGate.id}`);
  await page.locator('[data-list="shopping"]').click();
  const firstCount = page.locator("#hud-materials-list li .count").first();
  await expect(firstCount).toBeVisible();
  const one = Number((await firstCount.innerText()).replace(/\D/g, ""));
  const tools = page.locator("#hud-list-tools");
  const copies = tools.locator(".builds b");
  await expect(tools).toContainText("How many to build");
  await expect(copies).toHaveText("1");

  await tools.locator('[data-builds="1"]').click();
  await expect(copies).toHaveText("2");
  await expect(firstCount).toHaveText(new RegExp(`^${one * 2}`));

  const rows = await page.locator("#hud-materials-list li[data-item]").count();
  await page.locator("#hud-materials-list li").first().click();
  await expect(page.locator("#hud-materials-list li").first()).toHaveClass(/done/);
  await expect(tools).toContainText(`1 of ${rows} gathered`);

  await reload(page);
  await page.locator('[data-list="shopping"]').click();
  await expect(copies).toHaveText("2");
  await expect(page.locator("#hud-materials-list li").first()).toHaveClass(/done/);

  await page.locator("#hud-list-tools [data-clear]").click();
  await expect(page.locator("#hud-list-tools")).toContainText(`0 of ${rows} gathered`);
  await page.locator('#hud-list-tools [data-builds="-1"]').click();
  await expect(copies).toHaveText("1");
});

test("block setup tab lists blocks to set by hand and ticks them", async ({ page }) => {
  await page.goto(`/#/redstone/${withSettings.id}`);
  await expect(page.locator("#status:not([data-busy])")).toHaveText("", { timeout: 20_000 });
  await page.locator('[data-list="settings"]').click();
  await expect(page.locator("#hud-settings-list")).toBeVisible();
  const rows = page.locator("#hud-settings-list li[data-setting]");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  await expect(page.locator('[data-list="settings"]')).toHaveText("Block setup");
  await expect(page.locator("#hud-list-tools")).toContainText(`0 of ${n} set`);
  // Blocks on hidden layers lose their outlines, and get them back.
  const { outlined, slices } = await snapshot(page);
  expect(outlined).toBeGreaterThan(0);
  const layers = page.locator("#hud-slice-list .hud-slice");
  await page.locator('[data-list="visibility"]').click();
  for (let i = 0; i < slices.count; i++) await layers.nth(i).click();
  await page.locator('[data-list="settings"]').click();
  await expect.poll(async () => (await snapshot(page)).outlined).toBe(0);
  await page.locator("#world").click({ position: { x: 700, y: 850 } });
  await page.keyboard.press("0");
  await expect.poll(async () => (await snapshot(page)).outlined).toBe(outlined);
  await rows.first().click();
  await expect(page.locator("#hud-list-tools")).toContainText(`1 of ${n} set`);
  await page.locator('[data-list="shopping"]').click();
  await expect(page.locator("#hud-materials-list")).toBeVisible();
  await expect(page.locator("#hud-settings-list")).toBeHidden();
});

test("clicking a block in the view holds it until another, a right-click or empty space; dragging changes nothing", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const position = page.locator("#hud-info-body .info-pos");
  const where = async () => ((await position.count()) ? (await position.textContent())!.replace(/\s*Selected/, "") : "");
  // Two spots over different blocks, found by pointing across the middle of the view.
  const spots = new Map<string, [number, number]>();
  for (let y = 300; y < 640 && spots.size < 2; y += 20) {
    for (let x = 440; x < 840 && spots.size < 2; x += 20) {
      await page.mouse.move(x, y);
      const block = await where();
      if (block && !spots.has(block)) spots.set(block, [x, y]);
    }
  }
  const [[first, a], [second, b]] = [...spots];
  // Pointing marks the block's layer lightly.
  await page.mouse.move(...a);
  await expect(page.locator("#hud-slice-list .points-block")).toHaveText(first.match(/Y (\d+)/)![1]);
  const empty: [number, number] = [420, 160];
  const selected = page.locator("#hud-info-body .info-held");

  await page.mouse.click(...a);
  await expect(selected).toHaveCount(1);
  await page.mouse.move(...b);
  expect(await where()).toBe(first);
  await page.locator("#hud-visible-list li").last().hover();
  expect(await where()).toBe(first);

  await page.mouse.click(...b);
  expect(await where()).toBe(second);
  await page.mouse.click(...a, { button: "right" });
  await expect(selected).toHaveCount(0);
  expect(await where()).toBe(first);

  await page.mouse.click(...a);
  // Its layer is marked on every axis, and showing only that layer keeps it selected.
  const [x, y, z] = first.match(/\d+/g)!;
  const marked = page.locator("#hud-slice-list .holds-block");
  for (const [axis, layer] of [["x", x], ["z", z], ["y", y]]) {
    await page.locator(`.hud-slice-axis-btn[data-axis="${axis}"]`).click();
    await expect(marked).toHaveText(layer);
  }
  await marked.click({ modifiers: ["Alt"] });
  await expect(selected).toHaveCount(1);
  await marked.click({ modifiers: ["Alt"] });
  // Turning the view, from a block or from empty space, keeps the selection.
  for (const from of [b, empty]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 60, from[1] + 10, { steps: 4 });
    await page.mouse.move(...from, { steps: 4 });
    await page.mouse.up();
    await expect(selected).toHaveCount(1);
    expect(await where()).toBe(first);
  }
  for (const letGo of [() => page.mouse.click(...empty), () => page.keyboard.press("Escape")]) {
    await letGo();
    await expect(selected).toHaveCount(0);
    await expect(marked).toHaveCount(0);
    await page.mouse.click(...a);
    await expect(selected).toHaveCount(1);
  }
});

for (const zoom of ["wheel", "key"]) {
  test(`zooming in with the ${zoom} centers the selected block`, async ({ page }) => {
    await openLoaded(page, `/#/redstone/${andGate.id}`);
    const position = page.locator("#hud-info-body .info-pos");
    const where = async () => ((await position.count()) ? (await position.textContent())!.replace(/\s*Selected/, "") : "");
    await page.mouse.move(640, 360);
    const middle = await where();
    let block = "";
    for (let x = 860; x > 660 && !block; x -= 10) {
      await page.mouse.move(x, 250);
      if ((await where()) !== middle) block = await where();
    }
    expect(block).not.toBe("");
    await page.mouse.down();
    await page.mouse.up();
    for (let i = 0; i < (zoom === "wheel" ? 15 : 1); i++) {
      if (zoom === "wheel") await page.mouse.wheel(0, -120);
      else await page.keyboard.press("e");
      await page.waitForTimeout(zoom === "wheel" ? 30 : 600);
    }
    await page.mouse.click(640, 360, { button: "right" });
    await expect(page.locator("#hud-info-body .info-held")).toHaveCount(0);
    // A busy machine may still be easing the view in.
    await expect.poll(async () => {
      await page.mouse.move(641, 360);
      await page.mouse.move(640, 360);
      return where();
    }).toBe(block);
  });
}

test("library: the slider sizes pictures and the list apart, and is kept on reload", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const slider = page.locator("#hud-size");
  const tile = page.locator("#hud-library-grid .hud-thumb.selected");
  const width = async (of = tile) => Math.round((await of.boundingBox())?.width ?? 0);
  const usual = await width();
  await page.getByRole("button", { name: "Larger", exact: true }).click();
  await expect(slider).toHaveValue("3");
  expect(await width()).toBeGreaterThan(usual);
  await expect(tile).toBeInViewport();
  await slider.fill("0");
  expect(await width()).toBeLessThan(usual);
  await expect(page.getByRole("button", { name: "Smaller", exact: true })).toBeDisabled();

  await page.locator('[data-layout="list"]').click();
  await expect(slider).toHaveValue("2");
  await slider.fill("4");
  const picture = tile.locator("img");
  expect(await width(picture)).toBe(120);
  await expect(tile).toBeInViewport();

  await reload(page);
  await expect(slider).toHaveValue("4");
  await expect.poll(() => width(picture)).toBe(120);
  await page.locator('[data-layout="grid"]').click();
  await expect(slider).toHaveValue("0");
});

test("scroll bars on the right have their own strip, clear of the buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await openLoaded(page, `/#/redstone/${withSettings.id}`);
  /** How far the rows end from the scroll bar's strip, and how wide the strip is. */
  const strip = (list: string, item: string) => page.locator(list).evaluate((el, item) => {
    const inside = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth;
    const rows = [...el.querySelectorAll(item)].map((row) => row.getBoundingClientRect().right);
    return { gap: inside - Math.max(...rows), width: (el as HTMLElement).offsetWidth - el.clientWidth };
  }, item);
  for (const [tab, list, item] of [["visibility", ".hud-slice-scroll", ".hud-slice"], ["visibility", "#hud-visible-list", "li"], ["shopping", "#hud-materials-list", "li"]]) {
    await page.locator(`[data-list="${tab}"]`).click();
    const { gap, width } = await strip(list, item);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(width).toBeGreaterThan(5);
  }
});

test("pointing at rows never moves the end of the list", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const list = page.locator("#hud-visible-list");
  const room = () => list.evaluate((el) => [el.clientHeight, el.scrollHeight - el.clientHeight]);
  await expect(page.locator("#hud-info")).toBeHidden();
  const line = page.locator("#hud-block-name");
  for (const layout of ["list", "gallery"]) {
    await page.locator(`#hud-visibility [data-blocks-layout="${layout}"]`).click();
    await page.waitForTimeout(300);
    const before = await room();
    if (layout === "gallery") await expect(list.locator("li").last().locator(".count")).toBeHidden();
    for (const row of await list.locator("li").all()) {
      await row.hover();
      // The foot names it and counts it; over a picture the count shows as well.
      const count = (await row.locator(".count").textContent())!;
      await expect(line).toHaveText(`${await row.getAttribute("aria-label")} ${count}`);
      await expect(row.locator(".count")).toBeVisible();
      expect(await row.getAttribute("title")).toBeNull();
      expect(await room()).toEqual(before);
    }
  }
});

test("block panel: each setting has a row, with what is set by hand first and how to do it", async ({ page }) => {
  const brewer = catalog.stamps.find((s) => s.id === "redstone-silver-call");
  test.skip(!brewer, "needs the imported brewer");
  await openLoaded(page, `/#/redstone/${brewer!.id}`);
  await page.locator('[data-list="settings"]').click();
  const rows = page.locator("#hud-info-body .info-rows > div");
  const height = () => page.locator("#hud-info").evaluate((panel) => panel.getBoundingClientRect().height);
  // Once the panel has grown in.
  await page.locator("#hud-info").evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
  const before = await height();
  await page.locator("#hud-settings-list li", { hasText: "Redstone Repeater" }).first().hover();
  await expect(rows.first()).toHaveClass("by-hand");
  await expect(rows.first()).toHaveText("Delay4 ticksright-click 3 times after placing");
  await expect(rows.filter({ hasText: "Facing" })).toHaveCount(1);
  await expect(page.locator("#hud-info-body .info-block")).toContainText("Redstone Repeaterat X 3 Y 4 Z 4");
  // An odd setting out has the whole line, so no line stops halfway.
  const [list, last] = await Promise.all([page.locator("#hud-info-body .info-rows").boundingBox(), rows.filter({ hasText: "Powered" }).boundingBox()]);
  expect(last!.width).toBeCloseTo(list!.width, 0);
  await expect(rows.filter({ hasText: /^Note/ })).toHaveCount(1);
  await page.locator("#hud-settings-list li", { hasText: "Hopper" }).first().hover();
  await expect(rows.filter({ hasText: /^Holds19 Paper in slot 2/ })).toHaveCount(1);
  expect(await height()).toBe(before);
});

test("block panel: a selected block, or every one like it, is read until edited, and the edit kept, discarded, undone or saved", async ({ page }) => {
  const errors = watchErrors(page);
  const brewer = catalog.stamps.find((s) => s.id === "redstone-silver-call");
  test.skip(!brewer, "needs the imported brewer");
  test.slow();
  await openLoaded(page, `/#/redstone/${brewer!.id}`);
  await page.locator('[data-list="settings"]').click();
  const panel = page.locator("#hud-info-body");
  const set = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { settings: [number, string][] } } }).__stampDebug.snapshot().settings.map(([, state]) => state));
  const spot = async (name: string) => {
    // Looked for within the page: hundreds of mouse moves from here would take too long.
    const at = await page.evaluate((name) => {
      const view = document.querySelector("#world canvas")!;
      for (let y = 200; y < 700; y += 10) {
        for (let x = 420; x < 900; x += 10) {
          if (document.elementFromPoint(x, y) !== view) continue;
          view.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true }));
          if (document.querySelector("#hud-info-body .info-name")?.textContent === name) return [x, y];
        }
      }
      return null;
    }, name);
    expect(at).not.toBeNull();
    await page.mouse.click(at![0], at![1]);
  };
  await spot("Redstone Repeater");
  const delay = panel.locator('[data-prop="delay"] button');
  const act = (name: string) => panel.locator(`[data-act="${name}"]`);
  const changes = page.locator(".save-changes");
  // Read first; Edit brings the controls, with nothing to keep yet.
  await expect(panel.locator(".info-rows")).toContainText("Delay");
  await expect(delay).toHaveCount(0);
  // An icon, with its name beside it when names are on.
  await expect(panel.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(act("edit").locator("span")).toBeHidden();
  await page.keyboard.press("m");
  await expect(act("edit").locator("span")).toHaveText("Edit");
  await expect(act("edit").locator("span")).toBeVisible();
  await page.keyboard.press("m");
  // What goes away fades where it was, out of reach, and is then gone.
  const fading = await act("edit").evaluate((button: HTMLElement) => {
    button.click();
    const going = [...document.querySelectorAll<HTMLElement>("#hud-info-body .going")];
    return { some: going.length > 0, inert: going.every((part) => part.inert), moving: document.querySelector('[data-act="keep"]')!.getAnimations().length > 0 };
  });
  expect(fading).toEqual({ some: true, inert: true, moving: true });
  await expect(panel.locator(".going")).toHaveCount(0);
  await expect(act("keep")).toBeDisabled();
  await expect(delay).toHaveText(["1", "2", "3", "4"]);
  const was = (await panel.locator('[data-prop="delay"] [aria-pressed="true"]').textContent())!;
  const other = was === "2" ? "3" : "2";
  await delay.nth(Number(other) - 1).click();
  await expect(delay.nth(Number(other) - 1)).toHaveAttribute("aria-pressed", "true");
  await expect(delay.nth(Number(other) - 1)).toBeFocused();
  // Shown at once, but no change to the build until it is kept.
  const inList = page.locator("#hud-settings-list li", { hasText: `Delay ${other} ticks` });
  const before = await page.locator("#hud-settings-list").innerText();
  await expect(inList.first()).toBeVisible();
  await expect(panel.locator('[data-prop="delay"] small')).toHaveText(`was ${was}`);
  await expect(changes).toHaveText("As built");
  // Clicking elsewhere does not lose it.
  await page.mouse.click(420, 160);
  await expect(act("keep")).toBeEnabled();
  await act("discard").click();
  await expect(delay).toHaveCount(0);
  await expect(act("edit")).toBeFocused();
  await expect.poll(() => page.locator("#hud-settings-list").innerText()).not.toBe(before);
  await expect(changes).toHaveText("As built");
  expect(await set()).toEqual([]);

  await act("edit").click();
  await delay.nth(Number(other) - 1).click();
  await act("keep").click();
  await expect(delay).toHaveCount(0);
  await expect(changes).toHaveText("1 block set differently");
  expect(await set()).toEqual([expect.stringContaining(`repeater[delay=${other},`)]);

  // Saving is answered here, so the test leaves the library alone.
  let sent: { swaps: { to: string; cells: number[] }[] } | null = null;
  await page.route("**/import/swap", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 400, json: { error: "Not in a test." } });
  });
  await page.locator("#hud-save-new").click();
  await expect(page.locator("#hud-save-name")).toHaveValue(`${brewer!.name} (1× Redstone Repeater delay ${other})`);
  await expect(page.locator(".save-note")).toContainText("Circuit tests are left out");
  await page.locator(".save-form button[type=submit]").click();
  await expect(page.locator(".save-problem[role=alert]")).toHaveText("Not saved. Not in a test.");
  expect(sent!.swaps).toHaveLength(1);
  expect(sent!.swaps[0].cells).toHaveLength(1);
  await page.locator(".save-form [data-cancel]").click();

  // Setting it back leaves nothing to save, and undo takes back every one.
  await act("edit").click();
  await delay.nth(Number(was) - 1).click();
  await act("keep").click();
  await expect(changes).toHaveText("As built");
  await act("edit").click();
  const all = panel.locator('[data-scope="all"]');
  if (await all.count()) {
    const many = Number((await all.textContent())!.match(/\d+/)![0]);
    // Which ones can be chosen after the value too.
    await delay.nth(Number(other) - 1).click();
    await all.click();
    await expect(act("keep")).toBeEnabled();
    await act("keep").click();
    await expect(page.locator(".save-changes")).toHaveText(`${many} blocks set differently`);
  } else {
    await delay.nth(Number(other) - 1).click();
    await act("keep").click();
  }
  await page.locator("#hud-save-undo").click();
  await expect(changes).toHaveText("As built");
  // Leaving the tab ends an edit, and so does Escape, which leaves the block selected.
  await act("edit").click();
  await page.locator('[data-list="visibility"]').click();
  await page.locator('[data-list="settings"]').click();
  await expect(act("edit")).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await act("edit").evaluate((button: HTMLElement) => (button.click(), document.querySelectorAll("#hud-info-body .going").length))).toBe(0);
  await page.emulateMedia({ reducedMotion: null });
  await page.keyboard.press("Escape");
  await expect(act("edit")).toBeVisible();
  await expect(panel.locator(".info-rows")).toContainText(`${was} tick`);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("block setup: every build has the tab, and the Block panel is only there", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const panel = page.locator("#hud-info");
  for (const tab of ["visibility", "design", "shopping"]) {
    await page.locator(`[data-list="${tab}"]`).click();
    await expect(panel).toBeHidden();
  }
  // A block selected on another tab is described when Block setup opens, and stays selected on the way back.
  await page.locator('[data-list="visibility"]').click();
  await page.mouse.click(640, 400);
  await page.locator('[data-list="settings"]').click();
  await expect(panel).toBeVisible();
  await expect(panel.locator(".info-held")).toBeVisible();
  await expect(panel.locator("canvas.block-picture")).toBeVisible();
  await page.locator('[data-list="shopping"]').click();
  await page.locator('[data-gather="raw"]').click();
  await expect(page.locator("#hud-block-name")).toHaveText(/ selected$/);
  expect(errors).toEqual([]);
});

test("list: every block once, from the most used to the least, and Block setup says when there is nothing to set up", async ({ page }) => {
  const plain = catalog.stamps.find((s) => s.id === "others-hot-spring");
  test.skip(!plain, "needs the Hot Spring stamp");
  await openLoaded(page, `/#/others/${plain!.id}`);
  await page.locator('[data-list="shopping"]').click();
  await expect(page.locator("#hud-materials-list li[data-item]").first()).toBeVisible();
  for (const list of ["#hud-materials-list", "#hud-visible-list"]) {
    const counts = (await page.locator(`${list} .count`).allTextContents()).map(Number);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  }
  await expect(page.locator("#hud-materials-list li")).toHaveCount(await page.locator("#hud-visible-list li").count());
  await expect(page.locator('#hud-materials-list li[data-item="minecraft:water"]')).toBeVisible();
  await page.locator('[data-list="settings"]').click();
  await expect(page.locator("#hud-settings-list")).toHaveText(/^Nothing to set by hand in this build\.\s*Add a setup note$/);
  await expect(page.locator("#hud-list-tools")).toBeHidden();
  await expect(page.locator("#hud-info")).toBeVisible();
});

test("the 3D view draws the selected stamp", async ({ page }) => {
  const other = redstone.find((s) => s.id === "redstone-brewer-chest") ?? redstone.find((s) => s.id !== andGate.id)!;
  const view = async (id: string) => {
    await page.goto(`/#/redstone/${id}`);
    await reload(page);
    await expect(page.locator("#hud-materials-title")).toHaveText(catalog.stamps.find((s) => s.id === id)!.name);
    await expect(page.locator("#status:not([data-busy])")).toHaveText("", { timeout: 20_000 });
    await page.waitForTimeout(500);
    return page.locator("#world canvas").first().screenshot();
  };
  const a = await view(andGate.id);
  const b = await view(other.id);
  const changed = await page.evaluate(
    async ([x, y]) => {
      const pixels = async (b64: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const [p, q] = [await pixels(x), await pixels(y)];
      let differ = 0;
      for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 30) differ++;
      return differ / (p.length / 4);
    },
    [a.toString("base64"), b.toString("base64")],
  );
  expect(changed).toBeGreaterThan(0.01);
});

test("hotkeys: / searches, 1 folds stamps, Backspace shows everything", async ({ page }) => {
  await page.goto("/");
  await page.locator("#hud-search").fill("piston");
  await expect(page.locator("#hud-home")).toBeEnabled();
  await page.locator("#start-page").click({ position: { x: 700, y: 20 } });
  await page.keyboard.press("/");
  await expect(page.locator("#hud-search")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#hud-search")).not.toBeFocused();

  await page.keyboard.press("1");
  await expect(page.locator(".hud-library")).toHaveClass(/collapsed/);
  await page.keyboard.press("1");
  await expect(page.locator(".hud-library")).not.toHaveClass(/collapsed/);

  await page.keyboard.press("Backspace");
  await expect(page.locator("#hud-home")).toBeDisabled();
});

type Snapshot = { viewingId: string; vertices: number; hiddenBlocks: string[]; outlined: number; volume: [number, number, number] | null; slices: { axis: string; count: number; hidden: number[] } };
const snapshot = (page: Page) =>
  page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): Snapshot } }).__stampDebug.snapshot());

async function openLoaded(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("#status:not([data-busy])")).toHaveText("", { timeout: 20_000 });
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeVisible({ timeout: 20_000 });
}

/** Reloads and waits for the stamps panel, so the checks after it don't spend their own time on the page load. */
async function reload(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator("#hud-library-title")).toBeAttached({ timeout: 20_000 });
}

test("layers: numbered squares per axis; click, drag a range, walk it back, All", async ({ page }) => {
  const errors = watchErrors(page);
  const tall = redstone.find((s) => s.id === "redstone-brewing-tower") ?? andGate;
  await openLoaded(page, `/#/redstone/${tall.id}`);
  const [width, height, length] = (await snapshot(page)).volume!;
  const squares = page.locator("#hud-slice-list .hud-slice");
  const square = (i: number) => page.locator(`#hud-slice-list .hud-slice[data-index="${i}"]`);

  await expect(squares).toHaveCount(height);
  await expect(square(0)).toHaveText("0");
  // They count down, from the top of the build to the ground.
  await expect(squares.first()).toHaveText(String(height - 1));
  await expect(squares.last()).toHaveText("0");
  await expect(page.locator("#hud-slice-all")).toBeDisabled();

  // The squares stay where they are as layers are hidden, whatever the line under the title says.
  await expect(page.locator(".save-changes")).toHaveText("As built");
  // The panel eases open, so wait for it to settle before measuring.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
  const before = await square(0).boundingBox();
  await square(0).click();
  await expect(square(0)).toHaveClass(/hidden/);
  expect((await snapshot(page)).slices.hidden).toEqual([0]);
  await expect(page.locator(".save-changes")).toContainText("shown");
  expect(await square(0).boundingBox()).toEqual(before);
  await page.locator("#hud-slice-all").click();
  expect((await snapshot(page)).slices.hidden).toEqual([]);

  // In the order of the size, with the height chosen first.
  await expect(page.locator(".hud-slice-axis-btn")).toHaveText(["X", "Y", "Z"]);
  await expect(page.locator('.hud-slice-axis-btn[aria-pressed="true"]')).toHaveText("Y");
  await page.locator('.hud-slice-axis-btn[data-axis="x"]').click();
  await expect(squares).toHaveCount(width);
  await page.locator('.hud-slice-axis-btn[data-axis="z"]').click();
  await expect(squares).toHaveCount(length);
  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("v");
  expect((await snapshot(page)).slices.axis).toBe("x");
  await page.keyboard.press("v");
  expect((await snapshot(page)).slices.axis).toBe("y");

  // Drag from the first square to the last, then back to square 1: only 0 and 1 stay hidden.
  const last = height - 1;
  expect(last).toBeGreaterThan(1);
  const centre = async (i: number) => {
    const box = (await square(i).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...(await centre(0)));
  await page.mouse.down();
  await page.mouse.move(...(await centre(last)), { steps: 4 });
  expect((await snapshot(page)).slices.hidden).toEqual(Array.from({ length: height }, (_, i) => i));
  await page.mouse.move(...(await centre(1)), { steps: 4 });
  await page.mouse.up();
  expect((await snapshot(page)).slices.hidden).toEqual([0, 1]);
  expect(errors).toEqual([]);
});

test("layers: pointing at a square shows its layer in the view, and on the rulers, until the pointer leaves", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const pointed = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { pointedLayer: unknown } } }).__stampDebug.snapshot().pointedLayer);
  // Only the middle, clear of the panels.
  const view = async () => createHash("sha1").update(await page.screenshot({ clip: { x: 400, y: 150, width: 550, height: 600 } })).digest("hex");
  const square = page.locator('#hud-slice-list .hud-slice[data-index="0"]');
  const away = () => page.locator("#hud-block-count").hover();
  await away();
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
  const plain = await view();

  await square.hover();
  expect(await pointed()).toEqual({ axis: "y", index: 0 });
  await expect.poll(view).not.toBe(plain);
  const without = await view();
  // The rulers stay off, and mark the layer as well once they are on.
  await expect(page.locator("button[data-rulers]")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("g");
  await expect.poll(view).not.toBe(without);
  await page.keyboard.press("g");

  // Another axis: the square under the pointer is another layer.
  await page.keyboard.press("v");
  await expect.poll(pointed).toMatchObject({ axis: "z" });
  await page.keyboard.press("v");
  await page.keyboard.press("v");
  await away();
  expect(await pointed()).toBeNull();
  await expect.poll(view).toBe(plain);
  expect(errors).toEqual([]);
});

test("layers: the silhouette points at, hides and paints layers, follows the view, and gives way to the numbers", async ({ page }) => {
  const errors = watchErrors(page);
  const tall = redstone.find((s) => s.id === "redstone-brewing-tower") ?? andGate;
  await openLoaded(page, `/#/redstone/${tall.id}`);
  const [width, height] = (await snapshot(page)).volume!;
  const hidden = async () => (await snapshot(page)).slices.hidden;
  const picture = page.locator(".hud-silhouette canvas");
  const says = (text: string) => expect(picture).toHaveAttribute("aria-valuetext", text);
  await expect(picture).toBeHidden();
  await page.locator("#hud-slice-as").click();
  await expect(picture).toBeVisible();
  await expect(page.locator("#hud-slice-list")).toBeHidden();
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));

  // The top of the picture is the top of the build; a key steps on from where the pointer rests.
  const box = (await picture.boundingBox())!;
  const middle = box.x + box.width / 2 + 11;
  await page.mouse.move(middle, box.y + 7);
  await says(`Y ${height - 1}, shown`);
  await page.keyboard.press("ArrowDown");
  await says(`Y ${height - 2}, shown`);
  await page.mouse.move(middle, box.y + 12);
  await page.mouse.move(middle, box.y + 7);
  await page.mouse.down();
  await page.mouse.up();
  await says(`Y ${height - 1}, hidden`);
  expect(await hidden()).toEqual([height - 1]);
  await page.keyboard.press("Enter");
  expect(await hidden()).toEqual([]);

  // A drag takes every layer on its way, and gives back what it is walked back over.
  await page.mouse.down();
  await page.mouse.move(middle, box.y + box.height - 1, { steps: 5 });
  expect((await hidden()).length).toBe(height);
  await page.mouse.move(middle, box.y + 7, { steps: 5 });
  await page.mouse.up();
  expect(await hidden()).toEqual([height - 1]);
  await page.locator("#hud-slice-all").click();
  expect(await hidden()).toEqual([]);

  // X runs with the view: seen from behind, the same key goes the other way.
  await page.locator('.hud-slice-axis-btn[data-axis="x"]').click();
  const step = async () => {
    await picture.focus();
    await page.keyboard.press("Home");
    await says("X 0, shown");
    await page.keyboard.press("ArrowRight");
    const now = Number(await picture.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowLeft");
    return [now, Number(await picture.getAttribute("aria-valuenow"))];
  };
  expect(width).toBeGreaterThan(1);
  expect(await step()).toEqual([1, 0]);
  // Once the pointer has left the picture, the arrow keys are no longer for it.
  await page.mouse.move(box.x + box.width / 2, box.y + 30);
  await page.mouse.move(400, 820);
  await expect(picture).not.toBeFocused();
  const behind = async () => {
    const [, , z, , , target] = (await snapshot(page) as unknown as { camera: number[] }).camera;
    return z < target - 2;
  };
  expect(await behind()).toBe(false);
  for (let i = 0; i < 12 && !(await behind()); i++) {
    await page.mouse.move(400, 820);
    await page.mouse.down();
    await page.mouse.move(540, 820, { steps: 4 });
    await page.mouse.up();
  }
  await expect.poll(step).toEqual([0, 1]);

  await reload(page);
  await expect(picture).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("visibility: hidden blocks and layers stay hidden in the next stamp, and reset on reload", async ({ page }) => {
  const errors = watchErrors(page);
  const next = redstone.find((s) => s.id === "redstone-or-gate") ?? redstone.find((s) => s.id !== andGate.id)!;
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const full = await snapshot(page);
  const torch = page.locator('#hud-visible-list li[data-block="minecraft:redstone_torch"]');
  await torch.click();
  await expect(torch).toHaveClass(/off/);
  await expect(torch).toHaveAttribute("aria-checked", "false");
  await page.locator('#hud-slice-list .hud-slice[data-index="1"]').click();
  // The count updates with the redraw, so both changes are in the mesh once it says 2.
  await expect(page.locator('[data-list="visibility"] .tab-off')).toHaveText("2");
  const kept = await snapshot(page);
  expect(kept.vertices).toBeLessThan(full.vertices);
  expect(kept.hiddenBlocks).toEqual(["minecraft:redstone_torch"]);

  // Another stamp and back: the same things are hidden, and the view is the same.
  await page.evaluate((id) => (location.hash = `#/redstone/${id}`), next.id);
  await expect.poll(async () => (await snapshot(page)).viewingId).toBe(next.id);
  expect((await snapshot(page)).slices.hidden).toContain(1);
  await page.evaluate((id) => (location.hash = `#/redstone/${id}`), andGate.id);
  await expect.poll(async () => (await snapshot(page)).viewingId).toBe(andGate.id);
  expect((await snapshot(page)).vertices).toBe(kept.vertices);
  await expect(torch).toHaveClass(/off/);

  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("0");
  await expect.poll(async () => (await snapshot(page)).vertices).toBe(full.vertices);

  await torch.click();
  await expect(torch).toHaveClass(/off/);
  await reload(page);
  await expect(torch).toBeVisible({ timeout: 20_000 });
  await expect(torch).not.toHaveClass(/off/);
  expect((await snapshot(page)).vertices).toBe(full.vertices);
  expect(errors).toEqual([]);
});

test("visibility: Alt+click shows only one block or layer; a blank view offers everything back", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const full = await snapshot(page);
  const rows = page.locator("#hud-visible-list li");
  const n = await rows.count();
  await rows.first().click({ modifiers: ["Alt"] });
  await expect(page.locator("#hud-visible-list li.off")).toHaveCount(n - 1);
  await expect(page.locator("#hud-hidden-elsewhere")).toContainText("Showing only");
  await rows.first().click({ modifiers: ["Alt"] });
  await expect(page.locator("#hud-visible-list li.off")).toHaveCount(0);

  // Dragging down the list hides each block crossed.
  await rows.first().hover();
  await page.mouse.down();
  const last = (await rows.nth(n - 1).boundingBox())!;
  await page.mouse.move(last.x + 40, last.y + last.height / 2, { steps: 20 });
  await page.mouse.up();
  await expect(page.locator("#hud-visible-list li.off")).toHaveCount(n);
  const note = page.locator("#all-hidden");
  await expect(note).toBeVisible();
  await note.locator("button").click();
  await expect(note).toBeHidden();
  await expect.poll(async () => (await snapshot(page)).vertices).toBe(full.vertices);

  const square = page.locator('#hud-slice-list .hud-slice[data-index="0"]');
  await square.click({ modifiers: ["Alt"] });
  await expect.poll(async () => (await snapshot(page)).slices.hidden).toEqual(Array.from({ length: full.volume![1] - 1 }, (_, i) => i + 1));
  await square.click({ modifiers: ["Alt"] });
  await expect.poll(async () => (await snapshot(page)).slices.hidden).toEqual([]);
});

test("visibility: the gallery shows the blocks alone in even columns, hides them too, and is remembered", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('#hud-visibility [data-blocks-layout="gallery"]').click();
  const list = page.locator("#hud-visible-list");
  await expect(list).toHaveClass(/gallery/);
  await expect(list.locator(".item-name").first()).toBeHidden();
  const [grid, a, b] = [(await list.boundingBox())!, (await list.locator("li").nth(0).boundingBox())!, (await list.locator("li").nth(1).boundingBox())!];
  expect(Math.abs(a.y - b.y)).toBeLessThan(1);
  expect(Math.abs(a.width - a.height)).toBeLessThan(1);
  const columns = await list.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  expect(columns).toBeGreaterThan(3);
  expect(a.width * columns).toBeGreaterThan(grid.width * 0.85);

  await list.locator("li").first().click();
  await expect(list.locator("li").first()).toHaveClass(/off/);
  await reload(page);
  await expect(list).toHaveClass(/gallery/);
  await expect(list.locator("li").first()).toBeVisible({ timeout: 20_000 });
  await page.locator('#hud-visibility [data-blocks-layout="list"]').click();
  await expect(list.locator(".item-name").first()).toBeVisible();
});

test("rulers: G or the button draws them around the build, and they stay on after a reload", async ({ page }) => {
  const errors = watchErrors(page);
  const on = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { rulers: boolean } } }).__stampDebug.snapshot().rulers);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const button = page.locator("button[data-rulers]");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  const without = await page.locator("#world canvas").screenshot();
  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("g");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await on()).toBe(true);
  expect((await page.locator("#world canvas").screenshot()).equals(without)).toBe(false);
  await reload(page);
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await button.click();
  expect(await on()).toBe(false);
  expect(errors).toEqual([]);
});

/** Swap the first solid block of the open stamp, leaving Swap mode on. */
async function swapSolid(page: Page, query: string): Promise<void> {
  await page.locator("#hud-visibility [data-swap-mode]").click();
  await expect(page.locator("#hud-visibility [data-swap-mode]")).toHaveAttribute("aria-pressed", "true");
  // The List says which blocks any solid one can replace.
  const solid = await page.locator("#hud-materials-list li:has(.free)").first().getAttribute("data-item");
  await page.locator(`#hud-visible-list li[data-block="${solid}"]`).click();
  await page.locator(".swap-search").fill(query);
  await page.locator(".swap-search").press("Enter");
  await expect(page.locator(".swap-shown b")).toHaveText("Cyan Concrete");
  await page.locator(".swap-search").press("Escape");
}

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

test("block filter: narrows both block lists as you type, says when nothing matches, and starts over with the next stamp", async ({ page }) => {
  const errors = watchErrors(page);
  const tall = redstone.find((s) => s.id === "redstone-brewing-tower")!;
  await openLoaded(page, `/#/redstone/${tall.id}`);
  const rows = page.locator("#hud-visible-list li");
  const box = page.locator("#hud-visibility .block-filter");
  const all = await rows.count();
  const name = (await rows.last().locator(".item-name").innerText()).toLowerCase();
  const shown = page.locator("#hud-visible-list li:visible");

  await box.pressSequentially(name.slice(0, 5));
  await expect.poll(() => shown.count()).toBeLessThan(all);
  for (const text of await shown.locator(".item-name").allInnerTexts()) expect(text.toLowerCase()).toContain(name.slice(0, 5).trim());
  await expect(box).toBeFocused();
  // Hiding a block draws nothing anew that would drop the filter.
  const some = await shown.count();
  await shown.first().click();
  await expect(shown).toHaveCount(some);
  await shown.first().click();

  // The same filter in Design; Esc empties it.
  await page.locator('[data-list="design"]').click();
  await expect(page.locator("#hud-design .block-filter")).toHaveValue(name.slice(0, 5));
  await page.locator("#hud-design .block-filter").fill("zzz");
  await expect(page.locator("#hud-design .block-none")).toHaveText("Nothing here matches “zzz”.");
  await expect(page.locator("#hud-design-blocks li:visible")).toHaveCount(0);
  await expect(page.locator("#hud-design")).not.toContainText("click one in the 3D view");
  await page.locator("#hud-design .block-filter").press("Escape");
  await expect(page.locator("#hud-design-blocks li:visible")).toHaveCount(await page.locator("#hud-design-blocks li").count());

  await page.locator("#hud-design .block-filter").fill("zzz");
  await expect(page.locator("#hud-design .block-none")).toBeVisible();
  await page.evaluate((id) => (location.hash = `#/redstone/${id}`), andGate.id);
  await expect.poll(async () => (await snapshot(page)).viewingId).toBe(andGate.id);
  await expect(page.locator("#hud-design .block-filter")).toHaveValue("");
  await expect(page.locator("#hud-design-blocks li:visible").first()).toBeVisible();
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

test("corner: theme, shortcuts and credits stay in the bottom left, whether the panel is open, sharing or folded", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const corner = page.locator(".hud-corner");
  await expect(page.locator(".camera-toolbar [data-extra]")).toHaveCount(0);
  await expect(corner.locator("button")).toHaveCount(3);
  const spot = await corner.boundingBox();
  /** Nothing else lies over the buttons, and each one works. */
  const works = async () => {
    expect(await corner.boundingBox()).toEqual(spot);
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const before = await theme();
    await corner.locator('[data-extra="theme"]').click();
    expect(await theme()).not.toBe(before);
    for (const extra of ["help", "about"]) {
      await corner.locator(`[data-extra="${extra}"]`).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    }
  };
  await works();
  await page.locator("#hud-share-toggle").click();
  await expect(page.locator("#hud-share-go")).toBeVisible();
  await works();
  await page.locator("#hud-share-clear").click();
  await page.keyboard.press("1");
  await expect(page.locator(".hud-library")).toHaveClass(/collapsed/);
  await works();
});

test("toolbar: a switched-on button keeps its color under the mouse, and one switched off doesn't", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const button = page.locator("[data-rulers]");
  const color = () => button.evaluate((el) => getComputedStyle(el).color);
  const off = await color();
  await button.click();
  await page.mouse.move(700, 600);
  await expect(button).toHaveClass(/active/);
  const on = await color();
  expect(on).not.toBe(off);
  await button.hover();
  expect(await color()).toBe(on);
  await button.click();
  await expect.poll(color).not.toBe(on);
});

test("button names: icons alone at first; M or the box in the shortcuts window shows names, and it stays", async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 900 });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const names = [page.locator('[data-cam="left"] > span'), page.locator("[data-pretty] > span"), page.locator('.hud-layout [data-layout="grid"] b')];
  const shown = async (on: boolean) => { for (const name of names) await expect(name).toBeVisible({ visible: on }); };
  await shown(false);
  await expect(page.locator(".hud-library").getByRole("button", { name: "Pictures" })).toBeVisible();
  await page.keyboard.press("m");
  await shown(true);
  await reload(page);
  await shown(true);
  await page.locator('[data-extra="help"]').click();
  const box = page.locator("#show-names");
  await expect(box).toBeChecked();
  await box.click();
  await shown(false);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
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

test("import shows its folder and copies it at any address, or says the book is only for looking", async ({ page }) => {
  // As at http://192.168.…, where the browser gives no clipboard.
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  let status = 200;
  await page.route("**/import/info?*", (route) => route.fulfill(status === 200 ? { json: { folder: "C:/stamps/inbox", watching: true } } : { status, body: "Look only" }));
  await page.goto("/");
  const pop = page.locator(".stamp-import-pop");
  await page.locator(".stamp-import-button").click();
  await expect(pop.locator(".path")).toHaveValue("C:/stamps/inbox");
  await expect(pop.locator(".look-only")).toBeHidden();
  await page.evaluate(() => document.addEventListener("copy", () => (document.title = getSelection()!.toString() || (document.activeElement as HTMLInputElement).value)));
  const before = await pop.locator(".copy").innerHTML();
  await pop.locator(".copy").click();
  await expect(page).toHaveTitle("C:/stamps/inbox");
  await expect.poll(() => pop.locator(".copy").innerHTML()).not.toBe(before);
  await pop.locator(".pop-title").click();
  status = 403;
  await page.locator(".stamp-import-button").click();
  await expect(pop.locator(".look-only")).toBeVisible();
  for (const part of [".inbox", ".upload", "footer"]) await expect(pop.locator(part)).toBeHidden();
});

test("import and save as grow out of their button, and close back into it", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#hud-slice-list .hud-slice").first().click();
  const name = page.locator("#hud-save-name");
  for (const [button, pop] of [[".stamp-import-button", ".stamp-import-pop"], ["#hud-save-new", "#hud-save"]]) {
    await expect(page.locator(button)).toBeEnabled();
    // It starts clipped to the button, and its first row lies over the button.
    const start = await page.locator(button).evaluate((element: HTMLElement, pop) => {
      const at = element.getBoundingClientRect();
      element.click();
      const panel = document.querySelector<HTMLElement>(pop)!;
      const box = panel.getBoundingClientRect();
      const [top, right, bottom, left] = getComputedStyle(panel).clipPath.match(/-?[\d.]+px/g)!.map(parseFloat);
      return [box.top + top - at.top, box.right - right - at.right, box.bottom - bottom - at.bottom, box.left + left - at.left].map(Math.abs);
    }, pop);
    expect(Math.max(...start)).toBeLessThan(1.5);
    await expect(page.locator(button)).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(pop)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(pop)).toBeHidden();
    await expect(page.locator(button)).toBeFocused();
    await page.locator(button).click();
    await page.mouse.click(640, 120);
    await expect(page.locator(pop)).toBeHidden();
    await expect(page.locator(button)).toBeVisible();
  }
  // The disk stays where it is, in the panel's upper right corner.
  const spot = (selector: string) => page.locator(selector).evaluate((element) => (({ x, y }) => ({ x: Math.round(x * 10), y: Math.round(y * 10) }))(element.getBoundingClientRect()));
  const disk = await spot("#hud-save-new svg");
  await page.locator("#hud-save-new").click();
  expect(await spot(".save-title svg")).toEqual(disk);
  const corner = (selector: string) => page.locator(selector).evaluate((element) => { const { right, top } = element.getBoundingClientRect(); return [Math.round(right), Math.round(top)]; });
  expect(await corner("#hud-save")).toEqual(await corner("#hud-save-new"));
  await page.keyboard.press("Escape");
  // A press outside keeps the name typed; Cancel lets it go.
  await page.locator("#hud-save-new").click();
  const suggested = await name.inputValue();
  await name.fill("My gate");
  await page.mouse.click(640, 120);
  await page.locator("#hud-save-new").click();
  await expect(name).toHaveValue("My gate");
  await page.locator(".save-form [data-cancel]").click();
  await expect(page.locator("#hud-save")).toBeHidden();
  await page.locator("#hud-save-new").click();
  await expect(name).toHaveValue(suggested);
  expect(errors).toEqual([]);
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

test("share: the button in the bottom row picks the stamp on view; Cancel and Esc leave", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const toggle = page.locator("#hud-library-foot #hud-share-toggle");
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-label", "Share stamps");
  await expect(page.locator(".hud-nav #hud-share-toggle")).toHaveCount(0);

  // The bar easing open must not redraw the cards every frame: that restarts their turn and flashes them.
  await page.evaluate(() => {
    const w = window as unknown as { __redraws: number; __widths: Set<string> };
    w.__redraws = 0;
    w.__widths = new Set();
    const grid = document.querySelector("#hud-library-grid")!;
    new MutationObserver((list) => {
      if (list.some((m) => m.removedNodes.length > 4)) w.__redraws++;
    }).observe(grid, { childList: true });
    const t0 = performance.now();
    const tick = () => {
      w.__widths.add(getComputedStyle(grid).gridTemplateColumns.split(" ")[0]);
      if (performance.now() - t0 < 700) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await toggle.click();
  await expect(page.locator("#hud-share-bar")).toBeVisible();
  await expect(page.locator("#hud-library-foot")).toBeHidden();
  await expect(page.locator("#hud-share-count")).toHaveText("1 picked");
  await page.waitForTimeout(800);
  const opening = await page.evaluate(() => {
    const w = window as unknown as { __redraws: number; __widths: Set<string> };
    return { redraws: w.__redraws, widths: [...w.__widths].map((px) => Math.round(parseFloat(px))) };
  });
  expect(opening.redraws).toBeLessThanOrEqual(1);
  expect(new Set(opening.widths).size, `card widths while opening: ${opening.widths}`).toBe(1);
  const viewed = page.locator(`#hud-library-grid .hud-thumb[data-id="${andGate.id}"]`);
  await expect(viewed).toHaveClass(/picked/);
  await expect(viewed).toBeInViewport();
  await expect(viewed.locator(".face.back img")).toHaveCount(1);
  await expect(viewed.locator(".lic")).not.toHaveText("");
  await expect(page.locator("#hud-share-go")).toBeEnabled();

  // Picking another stamp adds to the pack and leaves the 3D view alone.
  await page.locator("#hud-library-grid .hud-thumb[data-id]:not(.picked)").first().click();
  await expect(page.locator("#hud-share-count")).toHaveText("2 picked");
  expect((await snapshot(page)).viewingId).toBe(andGate.id);

  await page.locator("#hud-share-clear").click();
  await expect(page.locator("#hud-share-bar")).toBeHidden();
  await expect(page.locator("#hud-library-foot")).toBeVisible();
  await expect(page.locator(".hud-library")).not.toHaveClass(/sharing/);

  await toggle.click();
  await expect(page.locator("#hud-share-bar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#hud-share-bar")).toBeHidden();
  await expect(page.locator("#hud-library-foot")).toBeVisible();
  expect(errors).toEqual([]);
});

test("share: the gallery picks stamps too, with the same picks as the panel", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.keyboard.press("o");
  const share = page.locator("[data-share]");
  await expect(share).toBeVisible();
  const viewed = page.locator(".book-grid .focus");
  await share.click();
  const count = page.locator(".book-picked");
  await expect(count).toHaveText("1 picked");
  await expect(viewed).toHaveClass(/picked/);
  await expect(viewed.locator(".pick-box")).toBeVisible();
  await expect(viewed.locator(".lic")).not.toHaveText("");
  await expect(page.locator(".book-close")).toBeHidden();

  // A click picks, and shows the stamp beside the gallery; Enter does the same from the keyboard.
  const other = page.locator(".book-grid [data-index]:not(.picked)").first();
  const index = await other.getAttribute("data-index");
  const tile = page.locator(`.book-grid [data-index="${index}"]`);
  await tile.click();
  await expect(count).toHaveText("2 picked");
  await expect(tile).toHaveClass(/picked/);
  await expect(tile).toHaveClass(/focus/);
  await page.keyboard.press("Enter");
  await expect(count).toHaveText("1 picked");
  await expect(tile).toHaveAttribute("aria-pressed", "false");

  // All of them, in either layout, and none again.
  await page.locator("[data-share-all]").click();
  await expect(count).toHaveText(`${await page.locator(".book-count").textContent().then((text) => text!.replace(/ stamps?$/, ""))} picked`);
  await page.locator('[data-book-layout="list"]').click();
  await expect(page.locator(".book-row:not(.picked)")).toHaveCount(0);
  await expect(page.locator(".book-row .row-tags > .lic").first()).toBeVisible();
  await page.locator("[data-share-all]").click();
  await expect(count).toHaveText("None picked");
  await expect(page.locator("[data-share-go]")).toBeDisabled();

  // A drag picks what it crosses, and the picks are there in the viewer's panel.
  const rows = page.locator(".book-row");
  // Rows just out of view are drawn too.
  const inView = await rows.evaluateAll((all) => all.findIndex((row) => row.getBoundingClientRect().top >= row.closest(".book-pages")!.getBoundingClientRect().top));
  const [from, to] = [(await rows.nth(inView).boundingBox())!, (await rows.nth(inView + 1).boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(count).toHaveText("2 picked");
  await page.keyboard.press("o");
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(page.locator("#hud-share-count")).toHaveText("2 picked");
  await page.keyboard.press("o");
  await expect(count).toHaveText("2 picked");

  const download = page.waitForEvent("download");
  await page.locator("[data-share-go]").click();
  expect((await download).suggestedFilename()).toMatch(/^stamp-pack-.*-2\.zip$/);
  await expect(share).toBeVisible();
  await expect(page.locator(".book-grid .pick-box")).toHaveCount(0);

  // Esc leaves Share first, then the gallery.
  await share.click();
  await expect(count).toHaveText("1 picked");
  await page.keyboard.press("Escape");
  await expect(share).toBeVisible();
  await expect(page.locator(".book-view")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(page.locator("#hud-library-foot")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a link pasted into an open tab opens that stamp", async ({ page }) => {
  const errors = watchErrors(page);
  const other = catalog.stamps.find((s) => s.category !== "redstone")!;
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.evaluate((hash) => (location.hash = hash), `#/${other.category}/${other.id}`);
  // Stamps outside Redstone have no circuit file; the viewer asks for it and gets a 404.
  const missingCircuit = /status of 404/;
  await expect(page.locator("#hud-materials-title")).toHaveText(other.name);
  await expect.poll(async () => (await snapshot(page)).viewingId, { timeout: 20_000 }).toBe(other.id);
  await expect(page.locator(`#hud-library-grid .hud-thumb[data-id="${other.id}"]`)).toHaveClass(/selected/);
  expect(errors.filter((e) => !missingCircuit.test(e))).toEqual([]);
});

test("scroll bars are the same slim ones on the left, on the right and in the gallery", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${withSettings.id}`);
  await page.locator("#hud-size").fill("4");
  const bar = (list: string) => page.locator(list).evaluate((el) => {
    const thumb = getComputedStyle(el, "::-webkit-scrollbar-thumb");
    return { width: (el as HTMLElement).offsetWidth - el.clientWidth - 2 * el.clientLeft, color: thumb.backgroundColor, round: thumb.borderRadius };
  });
  const right = await bar("#hud-visible-list");
  expect(right.width).toBeGreaterThan(5);
  expect(right.width).toBeLessThan(12);
  expect(await bar(".hud-library-scroll")).toEqual(right);
  await page.locator("#hud-search").fill("stairs");
  await page.locator("#hud-block-filter [data-all-ideas]").click({ timeout: 20_000 });
  expect(await bar("#hud-block-filter .block-ideas")).toEqual(right);
  await page.locator("#hud-book-open").click();
  for (const list of [".book-pages", ".book-facing", ".book-filters .block-ideas"]) expect(await bar(list), list).toEqual(right);
});

test("book: choosing another build changes the details once, with everything there", async ({ page }) => {
  // The page shows what it has after half a second (PATIENCE_MS in buildPage.ts), which a busy computer needs longer for.
  await page.addInitScript(() => {
    const wait = window.setTimeout;
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => wait(run, ms === 500 ? 10_000 : ms, ...rest)) as typeof window.setTimeout;
  });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#hud-book-open").click();
  await expect(page.locator('.book-facing [data-part="similar"] img').first()).toBeVisible();
  // The book slides open first.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((move) => move.playState === "running" && move.effect?.getComputedTiming().endTime !== Infinity).length)).toBe(0);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    const look = () => {
      const el = document.querySelector(".book-facing")!;
      const top = el.getBoundingClientRect().top;
      const parts = [...el.querySelectorAll<HTMLElement>("section")].map((part) => (part.hidden ? "-" : Math.round(part.getBoundingClientRect().top - top)));
      const similar = [...el.querySelectorAll('[data-part="similar"] button')].map((button) => (button as HTMLElement).dataset.visit);
      const now = [el.querySelector("h2")!.textContent, el.querySelector(".page-shot img")!.getAttribute("src"), el.querySelector(".page-blocks")!.textContent, similar, parts].join("|");
      if (now !== seen.at(-1)) seen.push(now);
      requestAnimationFrame(look);
    };
    look();
  });
  const name = await page.locator(".book-facing h2").innerText();
  await page.locator(".book-grid .book-tile:not(.focus)").first().click();
  await expect(page.locator(".book-facing h2")).not.toHaveText(name);
  // What would come late has come by now.
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toHaveLength(2);
});

test("book: the name at the top opens Favorites and the tags with their pictures", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#hud-book-open").click();
  const name = page.locator(".book-place");
  const menu = page.locator(".place-menu");
  await name.click();
  await expect(menu).toHaveClass(/open/);
  await menu.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((move) => move.finished)));
  // It grows out of the button, whose name stays where it was.
  const [over, under] = await Promise.all([menu.locator(".place-name").boundingBox(), name.locator(".place-name").boundingBox()]);
  expect(Math.abs(over!.x - under!.x)).toBeLessThan(1.5);
  // By its middle: the two lines are not equally tall with every font, and the letters stand in the middle of each.
  expect(Math.abs(over!.y + over!.height / 2 - under!.y - under!.height / 2)).toBeLessThan(1.5);
  await expect(menu.locator('[data-place="favorites"]')).toHaveAttribute("aria-pressed", "false");
  await expect(menu.locator("[data-place-tag] img").first()).toBeVisible();

  // Its corners are the button's.
  const round = (el: Element) => getComputedStyle(el).borderTopLeftRadius;
  expect(await menu.evaluate(round)).toBe(await name.evaluate(round));

  // A tag says how many it will show.
  const tag = menu.locator("[data-place-tag]").first();
  const count = (await tag.locator("small").textContent())!.replace(/\D/g, "");
  const word = (await tag.getAttribute("data-place-tag"))!;
  await tag.click();
  await expect(menu).toBeHidden();
  await expect(page.locator(".book-count")).toHaveText(`${count} stamps`);
  const chip = page.locator(`.book-filters [data-untag="${word}"]`);
  await expect(chip).toBeVisible();
  await expect(page.locator(".book-search")).toHaveValue("");
  const have = new Set((catalog.stamps as Stamp[]).filter((stamp) => stamp.tags?.includes(word)).map((stamp) => stamp.shape ?? stamp.id));
  expect(Number(count)).toBe(have.size);
  // Its label takes it off again.
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(page.locator(".book-count")).toHaveText(`${builds.toLocaleString("en-US")} stamps`);
  await name.click();
  await menu.locator(`[data-place-tag="${word}"]`).click();
  await name.click();
  await expect(menu.locator(`[data-place-tag="${word}"]`)).toHaveAttribute("aria-pressed", "true");

  // Typing finds Favorites, a collection or a tag; Enter takes the first, and Esc only closes the menu.
  await page.keyboard.type("favor");
  await expect(menu.locator("[data-place]")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator('.book-filters [data-untag="favorites"]')).toBeVisible();
  // None of them is a favorite, so it looks everywhere, as with any tag.
  await expect(chip).toHaveCount(0);
  await page.locator(".book-home").click();
  await expect(page.locator(".book-filters [data-untag]")).toHaveCount(0);
  await expect(page.locator(".book-search")).toHaveValue("");
  await name.click();
  await page.keyboard.press("ArrowDown");
  await expect(menu.locator('[data-place=""]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(name).toBeFocused();
  await expect(page.locator(".book-view")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("tags: beside the description in the viewer too, without taking any height, and one shows only what has it", async ({ page }) => {
  const errors = watchErrors(page);
  const tags = ["zorb lamp", "quite a long tag", "another long tag", "one more tag", "the last tag"];
  const stamps = (redstone as Stamp[]).map((stamp) => (stamp.id === andGate.id ? { ...stamp, tags } : stamp.id === redstone[3].id ? { ...stamp, tags: ["zorb lamp"] } : { ...stamp, tags: [], words: [...(stamp.words ?? []), "zorb lamp"] }));
  await page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps } }));
  await page.route(`**/${andGate.id}/stamp.json`, (route) => route.fulfill({ json: { id: andGate.id, tags } }));
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const box = page.locator("#hud-about-tags");
  const first = box.locator('[data-about-tag="zorb lamp"]');
  await expect(first).toBeVisible();
  // On the line of the description, with what does not fit behind a number.
  const [line, tag] = await Promise.all([page.locator("#hud-describe").boundingBox(), first.boundingBox()]);
  expect(Math.abs(line!.y + line!.height / 2 - tag!.y - tag!.height / 2)).toBeLessThan(4);
  expect(tag!.x).toBeGreaterThan(line!.x + line!.width);
  const more = box.locator("[data-more-tags]");
  await expect(more).toHaveText(/^\+\d$/);
  await more.click();
  await expect(box.locator("[data-about-tag]:visible")).toHaveCount(5);
  await more.click();
  await expect(more).toHaveText(/^\+\d$/);

  // The words of the others say it too, but only two have the tag.
  await first.click();
  await expect(page.locator("#hud-library-count")).toHaveText("2 found");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await reload(page);
  await expect(page.locator("#hud-library-count")).toHaveText("2 found");
  await page.locator('#hud-block-filter [data-untag="zorb lamp"]').click();
  await expect(page.locator("#hud-library-count")).toHaveText(String(redstone.length));
  expect(errors).toEqual([]);
});

test("dropdowns: the arrow has as much room as the text", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${withSettings.id}`);
  const room = (list: string) => page.locator(list).evaluate((el) => [getComputedStyle(el).appearance, parseFloat(getComputedStyle(el).paddingRight)]);
  await expect.poll(() => room("#hud-sort")).toEqual(["none", 28]);
  await page.locator("#hud-book-open").click();
  expect((await room(".book-sort"))[0]).toBe("none");
});

test("block search: suggestions under the search box filter by block; chips come off", async ({ page }) => {
  test.skip(!fs.existsSync(path.join(web, "public/blocks.json")), "No blocks.json: run npm run generate-guides");
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const all = await count(page);
  await page.locator("#hud-search").fill("observ");
  const suggestion = page.locator('#hud-block-filter [data-block="minecraft:observer"]');
  // The block index (a few MB) loads on the first search; a cold dev server takes a moment.
  await expect(suggestion).toBeVisible({ timeout: 20_000 });
  const expected = Number((await suggestion.locator("small").innerText()).replace(/\D/g, ""));
  await suggestion.click();
  await expect(page.locator("#hud-search")).toHaveValue("");
  await expect(page.locator('#hud-block-filter [data-unblock="minecraft:observer"]')).toBeVisible();
  await expect(page.locator("#hud-library-count")).toHaveText(`${expected} found`);
  expect(expected).toBeGreaterThan(0);
  expect(expected).toBeLessThan(all);

  // The filter stays when the page is opened again.
  await reload(page);
  await expect(page.locator('#hud-block-filter [data-unblock="minecraft:observer"]')).toBeVisible();
  await expect(page.locator("#hud-library-count")).toHaveText(`${expected} found`, { timeout: 20_000 });

  await page.locator('#hud-block-filter [data-unblock="minecraft:observer"]').click();
  await expect(page.locator("#hud-block-filter")).toBeHidden();
  expect(await count(page)).toBe(all);
  expect(errors).toEqual([]);
});

test("tags: the plus adds and removes them for every palette, in the viewer and the gallery", async ({ page }) => {
  const errors = watchErrors(page);
  type Change = { stamps: { category: string; id: string }[]; add: string[]; remove: string[] };
  const twin = redstone.find((stamp) => stamp.id !== andGate.id)!;
  const lone = redstone.find((stamp) => stamp.id !== andGate.id && stamp.id !== twin.id)!;
  const having: Record<string, string[]> = { [andGate.id]: ["zorb"], [twin.id]: ["zorb", "overgrown"], [lone.id]: ["castle"] };
  const stamps = (catalog.stamps as Stamp[]).map((stamp) => (having[stamp.id] ? { ...stamp, tags: having[stamp.id], shape: stamp.id === twin.id ? andGate.id : undefined } : stamp));
  stamps.find(({ id }) => id === andGate.id)!.shape = andGate.id;
  await page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps } }));
  const asked: Change[] = [];
  let wrong = "";
  await page.route("**/import/tags", (route) => {
    const change = route.request().postDataJSON() as Change;
    asked.push(change);
    if (wrong) return route.fulfill({ status: 400, json: { error: wrong } });
    for (const { id } of change.stamps) having[id] = [...having[id].filter((tag) => !change.remove.includes(tag)), ...change.add];
    return route.fulfill({ json: { tags: Object.fromEntries(change.stamps.map(({ id }) => [id, having[id]])) } });
  });
  await openLoaded(page, `/#/all/${andGate.id}`);
  const plus = page.locator("#hud-about-tags [data-edit-tags]");
  const editor = page.locator(".tag-editor");
  const on = editor.locator("[data-drop-tag]");
  const box = editor.locator("input");
  await plus.click();
  await expect(box).toBeFocused();
  await expect(on).toHaveText(["zorb"]);
  await expect(editor.locator(".tags-note")).toHaveText("Changes all 2 palettes of this build.");

  // One there is comes before a new one like it, and Enter takes it.
  await box.pressSequentially("Castles");
  await expect(editor.locator("[data-add-tag]").first()).toHaveAttribute("data-add-tag", "castle");
  await expect(editor.locator('[data-add-tag="castles"]')).toContainText("new tag");
  await box.press("Enter");
  await expect(on).toHaveText(["zorb", "castle"]);
  await expect.poll(() => asked.at(-1)).toMatchObject({ add: ["castle"], remove: [] });
  expect(asked[0].stamps.map(({ id }) => id).sort()).toEqual([andGate.id, twin.id].sort());
  await box.fill("  Gizmo_Thing! ");
  await box.press("Enter");
  await expect(on).toHaveText(["zorb", "castle", "gizmo thing"]);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(plus).toBeFocused();
  await expect(page.locator('#hud-about-tags [data-about-tag="castle"]')).toBeAttached();

  // It can be looked for at once; taken off, the stamp leaves only when the list closes.
  await page.locator("#hud-search").fill("tag:gizmo thing");
  await page.locator("#hud-search").press("Enter");
  await expect(page.locator("#hud-library-count")).toHaveText("1 found");
  await page.locator("#hud-book-open").click();
  await page.locator(".book-facing [data-edit-tags]").click();
  await editor.locator('[data-drop-tag="gizmo thing"]').click();
  await expect(on).toHaveText(["zorb", "castle"]);
  await expect(editor.locator('[data-add-tag="gizmo thing"]')).toContainText("put back");
  await expect(page.locator('.book-facing [data-tag="gizmo thing"]')).toHaveCount(0);
  await expect(page.locator(".book-tile")).toHaveCount(1);
  expect(having[twin.id]).toEqual(["zorb", "overgrown", "castle"]);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  await expect(page.locator(".book-view")).toHaveCount(1);
  await expect(page.locator(".book-filters [data-untag]")).toHaveCount(0);
  await expect(page.locator(".book-facing h2")).toHaveText(andGate.name);

  // What cannot be saved is said, and is as it was.
  wrong = "Something else is being added to your stamps.";
  await page.locator(".book-facing [data-edit-tags]").click();
  await editor.locator('[data-drop-tag="castle"]').click();
  await expect(editor.locator(".tags-wrong")).toHaveText(wrong);
  await expect(on).toHaveText(["zorb", "castle"]);
  expect(errors.filter((message) => !/status of 400/.test(message))).toEqual([]);
});

test("typed search: tag: and has: suggest, narrow as they are typed, and become labels beside other words", async ({ page }) => {
  const errors = watchErrors(page);
  // Two tags on a few stamps, one of them with the other's name in it, so the numbers are known.
  const some = redstone.slice(0, 6);
  const stamps = (catalog.stamps as Stamp[]).map((stamp) => {
    const at = some.findIndex(({ id }) => id === stamp.id);
    return { ...stamp, shape: undefined, tags: at < 0 ? [] : at < 4 ? ["zorb"] : ["big zorb gate"], words: at === 1 ? ["quixotic"] : undefined };
  });
  await page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps } }));
  await openLoaded(page, `/#/redstone/${some[0].id}`);
  const box = page.locator("#hud-search");
  const count = page.locator("#hud-library-count");
  const tags = page.locator("#hud-block-filter [data-take-tag]");
  await box.click();
  // Before a name it offers the tags here, and nothing is narrowed yet.
  await box.pressSequentially("tag:");
  await expect(tags).toHaveText(["zorb4", "big zorb gate2"]);
  await expect(count).toHaveText(stamps.length.toLocaleString("en-US"));
  await box.pressSequentially("zo");
  await expect(count).toHaveText("6 found");
  await box.pressSequentially("rb");
  await expect(count).toHaveText("4 found");
  // The arrows choose another; Enter takes it, and the box is free for more.
  await box.press("ArrowDown");
  await expect(tags.nth(1)).toHaveClass(/now/);
  await box.press("Enter");
  await expect(page.locator('#hud-block-filter [data-untag="big zorb gate"]')).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(count).toHaveText("2 found");
  await page.locator("[data-untag]").first().click();

  // Words after a whole name are words again, and what is done with becomes a label.
  await box.click();
  await box.pressSequentially("tag:zorb quix");
  await expect(page.locator('#hud-block-filter [data-untag="zorb"]')).toBeVisible();
  await expect(box).toHaveValue("quix");
  await expect(count).toHaveText("1 found");
  await box.fill("tag:nosuchthing");
  await expect(page.locator(".hud-empty")).toHaveText("No tag is called “nosuchthing”");

  // A block adds to it, and says how many there will be.
  await box.fill("has:");
  const block = page.locator("#hud-block-filter [data-block]").first();
  await expect(block).toHaveClass(/now/);
  const many = parseInt((await block.locator("small").textContent())!, 10);
  await box.press("Enter");
  await expect(page.locator("#hud-block-filter [data-unblock]")).toHaveCount(1);
  await expect(count).toHaveText(`${many} found`);

  // The gallery's box does the same.
  await page.locator("#hud-book-open").click();
  const search = page.locator(".book-search");
  await page.locator(".book-filters [data-unblock]").click();
  await page.locator(".book-filters [data-untag]").click();
  await search.click();
  await search.pressSequentially("tag:zorb");
  await expect(page.locator(".book-count")).toHaveText("4 stamps");
  await search.press("Enter");
  await expect(page.locator('.book-filters [data-untag="zorb"]')).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(page.locator(".book-count")).toHaveText("4 stamps");
  expect(errors).toEqual([]);
});

test("block search: says how many builds use a block, shows the rest on request, and has room in the gallery", async ({ page }) => {
  test.skip(!fs.existsSync(path.join(web, "public/blocks.json")), "No blocks.json: run npm run generate-guides");
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#hud-search").fill("stairs");
  const ideas = page.locator("#hud-block-filter .block-idea");
  const all = page.locator("#hud-block-filter [data-all-ideas]");
  await expect(ideas).toHaveCount(4, { timeout: 20_000 });
  const many = Number((await all.innerText()).match(/\d+/)![0]);
  expect(many).toBeGreaterThan(4);
  await all.click();
  await expect(ideas).toHaveCount(many);
  await expect(all).toHaveAttribute("aria-expanded", "true");
  // Another search starts with the first few again.
  await page.locator("#hud-search").fill("stair");
  await expect(ideas).toHaveCount(4);

  // The picture of a block lies whole within its label.
  const inside = await ideas.first().evaluate((label) => {
    const [a, b] = [label, label.querySelector(".item-icon")!].map((el) => el.getBoundingClientRect());
    return b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom && Math.round(b.width) === Math.round(b.height);
  });
  expect(inside).toBe(true);
  // As many cards as the label says, each build once.
  const said = (await ideas.first().locator("small").innerText()).replace(/\D/g, "");
  await ideas.first().click();
  await expect.poll(() => count(page)).toBe(Number(said));
  // They begin at the top of the list.
  const [list, card] = await Promise.all([page.locator(".hud-library-scroll").boundingBox(), page.locator("#hud-library-grid .hud-thumb").first().boundingBox()]);
  expect(card!.y - list!.y).toBeLessThan(40);
  await page.locator("#hud-block-filter [data-unblock]").click();
  await page.locator("#hud-search").fill("stair");
  await ideas.first().click();

  await page.locator("#hud-book-open").click();
  const chip = page.locator(".book-filters .block-chip.on");
  await expect(chip).toBeVisible();
  const [label, stamps] = await Promise.all([chip.boundingBox(), page.locator(".book-pages").boundingBox()]);
  expect(stamps!.y - label!.y - label!.height).toBeGreaterThanOrEqual(7);
  await page.locator(".book-search").fill("zzzz");
  await expect(page.locator(".book-empty")).toHaveText("No stamps match “zzzz”");
  await page.locator(".book-search").fill("stairs");
  const more = page.locator(".book-filters [data-all-ideas]");
  const few = await page.locator(".book-filters .block-idea").count();
  await more.click();
  await expect.poll(() => page.locator(".book-filters .block-idea").count()).toBeGreaterThan(few);
});

test("rename: click the title, type over it, and save or cancel beside it", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  // Answered here, so the test leaves the library alone.
  let answer: { status?: number; json: object } = { status: 409, json: { error: "Not in a test." } };
  let sent: object[] = [];
  let release: (() => void) | null = null;
  await page.route("**/import/rename", async (route) => {
    sent.push(route.request().postDataJSON());
    await new Promise<void>((done) => (release = done));
    await route.fulfill(answer);
  });
  const title = page.locator("#hud-materials-title");
  const name = title.locator(".title-name");
  const save = page.locator(".type-save");
  const cancel = page.locator(".type-cancel");
  const problem = page.locator(".type-problem");
  const actions = page.locator(".hud-materials-head .head-actions");
  const text = () => name.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { x, y } = range.getBoundingClientRect();
    return { x, y, font: getComputedStyle(element).font };
  });
  const answered = async () => {
    await expect(name).toHaveAttribute("aria-busy", "true");
    await expect(save).toBeDisabled();
    await expect.poll(() => release !== null).toBe(true);
    release!();
    release = null;
  };

  // The letters stay where they are, and the check and the X take the buttons' place beside them.
  const before = await text();
  await name.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveRole("textbox");
  expect(await text()).toEqual(before);
  await expect(actions).toBeHidden();
  // Shortcuts and the arrow keys are only text here.
  await page.keyboard.press("End");
  await page.keyboard.type(" for the cabin door by the lake, or the vault");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  expect((await snapshot(page)).viewingId).toBe(andGate.id);
  const long = `${andGate.name} for the cabin door by the lake, or the vault`;
  await expect(name).toHaveText(long);
  const [words, check] = await Promise.all([name.boundingBox(), save.boundingBox()]);
  expect(check!.x).toBeGreaterThanOrEqual(words!.x + words!.width);

  // A failed save says so and keeps what was typed, to change and save again.
  await save.click();
  await answered();
  await expect(problem).toHaveText("Not saved. Not in a test.");
  await expect(name).toHaveText(long);
  await expect(name).toBeFocused();
  await expect(save).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect(problem).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(problem).toHaveText("Not saved. A stamp needs a name.");
  expect(sent).toHaveLength(1);
  await cancel.click();
  await expect(title).toHaveText(andGate.name);
  await expect(problem).toBeHidden();
  await expect(actions).toBeVisible();

  // Escape cancels too; a click elsewhere keeps a changed name open and lets go of an unchanged one.
  await page.keyboard.press("F2");
  await page.keyboard.type("Vault");
  await page.mouse.click(640, 120);
  await expect(name).toHaveText("Vault");
  await expect(save).toBeVisible();
  await name.click();
  await page.keyboard.press("Escape");
  await expect(title).toHaveText(andGate.name);
  await name.click();
  await page.mouse.click(640, 120);
  await expect(save).toBeHidden();

  // Saved: the new name is everywhere at once, without a reload.
  answer = { json: { category: "redstone", id: andGate.id, name: "Vault lock" } };
  await page.keyboard.press("F2");
  await page.keyboard.type("  Vault   lock ");
  await page.keyboard.press("Enter");
  await answered();
  await expect(title).toHaveText("Vault lock");
  await expect(save).toBeHidden();
  expect(sent.at(-1)).toEqual({ category: "redstone", id: andGate.id, name: "Vault lock" });
  await expect(page.locator(`.hud-thumb[data-id="${andGate.id}"]`)).toHaveAttribute("title", /^Vault lock/);
  // No box is left around it, as if it were still being typed.
  await page.mouse.move(640, 700);
  await expect(name).toHaveCSS("outline-style", "none");
  await expect(name).toHaveCSS("box-shadow", "none");
  await expect(name).toBeFocused();
  expect(errors.filter((message) => !message.startsWith("Failed to load resource"))).toEqual([]);
});

test("description and setup notes: one line and more, typed over in place, and never written over a newer text", async ({ page }) => {
  const errors = watchErrors(page);
  const words = "A gate that lights its lamp only while both levers are on. Put it by the vault. ".repeat(12).trim();
  const kept = { description: words, setup: ["Fill the hopper", "Flip the lever"] };
  // Its texts and the answers are made up here, so the test leaves the library alone.
  await page.route(`**/${andGate.id}/stamp.json`, (route) => route.fulfill({ json: { id: andGate.id, ...kept } }));
  let refuse = true;
  const sent: { field: string; was: unknown; value: unknown }[] = [];
  await page.route("**/import/describe", (route) => {
    const { field, was, value } = route.request().postDataJSON();
    sent.push({ field, was, value });
    return refuse ? route.fulfill({ status: 400, json: { error: "Not in a test." } }) : route.fulfill({ json: { value, summary: "Opens the vault." } });
  });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const text = page.locator(".about-words");
  const more = page.locator(".about-more");
  const add = page.locator("#hud-describe");
  const save = page.locator(".type-save");
  const height = () => text.evaluate((element) => element.getBoundingClientRect().height);
  await expect(text).toHaveText(words);
  await expect(add).toBeHidden();

  // One line until "more" is pressed, and then never more than a third of the window.
  const short = await height();
  expect(short).toBeLessThan(24);
  await more.click();
  await expect(more).toHaveText("less");
  await expect.poll(height).toBeGreaterThan(100);
  expect(await height()).toBeLessThanOrEqual(page.viewportSize()!.height / 3 + 1);
  await more.click();
  await expect.poll(height).toBe(short);

  await text.click({ position: { x: 40, y: 6 } });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Opens the vault.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("For the castle.");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".type-problem")).toHaveText("Not saved. Not in a test.");
  await expect(text).toBeFocused();
  refuse = false;
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(text).toHaveText("Opens the vault.\nFor the castle.", { useInnerText: false });
  expect(sent.at(-1)).toEqual({ field: "description", was: words, value: "Opens the vault.\nFor the castle." });
  // A second line is worth a "more", however short the first is.
  await expect(more).toHaveText("more");
  // Taken out, it leaves only a few words on the line above.
  await text.click({ position: { x: 40, y: 6 } });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await save.click();
  await expect(add).toBeVisible();
  await expect(text).toBeHidden();
  await add.click();
  await expect(text).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeVisible();

  await page.locator('[data-list="settings"]').click();
  const steps = page.locator("#hud-settings-list [data-step]");
  await expect(steps).toHaveText(kept.setup);
  await steps.first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" with paper");
  await page.keyboard.press("Enter");
  await expect(steps).toHaveText(["Fill the hopper with paper", "Flip the lever"]);
  await page.locator("[data-add-step]").click();
  await page.keyboard.type("Wait a second");
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  // The step already reads so while it is being saved; the check goes once it is.
  await expect(save).toHaveCount(0);
  await expect(steps).toHaveText(["Fill the hopper with paper", "Flip the lever", "Wait a second"]);
  await steps.nth(1).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(steps).toHaveText(["Fill the hopper with paper", "Wait a second"]);
  expect(sent.at(-1)).toEqual({ field: "setup", was: ["Fill the hopper with paper", "Flip the lever", "Wait a second"], value: ["Fill the hopper with paper", "Wait a second"] });
  await page.locator("[data-add-step]").click();
  await page.keyboard.press("Escape");
  await expect(steps).toHaveCount(2);
  expect(errors.filter((message) => !message.startsWith("Failed to load resource"))).toEqual([]);
});

test("moving on while a text is being saved: the place moved to stays, and a step opened then opens", async ({ page }) => {
  await page.route(`**/${andGate.id}/stamp.json`, (route) => route.fulfill({ json: { id: andGate.id, description: "A gate.", setup: ["One", "Two", "Three"] } }));
  // Each save waits here until it is let go.
  let finish = () => {};
  const values: unknown[] = [];
  await page.route("**/import/describe", async (route) => {
    const { value } = route.request().postDataJSON();
    values.push(value);
    await new Promise<void>((done) => (finish = done));
    await route.fulfill({ json: { value, summary: "A gate." } });
  });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const saving = page.locator('[aria-busy="true"]');
  const save = page.locator(".type-save");

  const search = page.locator("#hud-search");
  await page.locator(".about-words").click();
  await page.keyboard.type("x");
  await page.keyboard.press("Control+Enter");
  await expect(saving).toHaveCount(1);
  await search.focus();
  finish();
  await expect(save).toHaveCount(0);
  await expect(search).toBeFocused();

  await page.locator('[data-list="settings"]').click();
  const steps = page.locator("#hud-settings-list [data-step]");
  await expect(steps).toHaveText(["One", "Two", "Three"]);
  // Focus on another step stays on that step, though the list is drawn again.
  await steps.nth(2).click();
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  await expect(saving).toHaveCount(1);
  await steps.nth(1).focus();
  finish();
  await expect(save).toHaveCount(0);
  await expect(steps.nth(1)).toBeFocused();

  // Taking out the first moves the rest up; the one clicked meanwhile is the one that opens.
  await steps.nth(0).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(saving).toHaveCount(1);
  await steps.nth(1).click();
  finish();
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toHaveAttribute("contenteditable");
  await expect(steps.nth(0)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Second");
  await page.keyboard.press("Enter");
  await expect(saving).toHaveCount(1);
  finish();
  await expect(save).toHaveCount(0);
  await expect(steps.nth(0)).toHaveText("Second");
  expect((values.at(-1) as string[]).length).toBe(2);
});

test("back and forward: buttons, keys and the browser's own go through the stamps opened", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const title = page.locator(".title-name");
  const back = page.locator('.stamp-nav [data-way="-1"]');
  const forward = page.locator('.stamp-nav [data-way="1"]');
  const place = page.locator("#hud-library-title");
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
  const home = await place.textContent();

  // Another, found by its name.
  const other = catalog.stamps.find((stamp) => stamp.category !== "redstone" && !stamp.shape)!;
  await page.locator("#hud-search").fill(other.name);
  await page.locator(`#hud-library-grid [data-id="${other.id}"]`).first().click();
  await expect(title).toHaveText(other.name);
  await expect(back).toHaveAttribute("title", `Back to ${andGate.name} ([ or Alt+←)`);
  await back.click();
  await expect(title).toHaveText(andGate.name);
  await expect(place).toHaveText(home!);
  await expect(back).toBeDisabled();
  expect(page.url()).toContain(`/${andGate.id}`);
  await page.keyboard.press("]");
  await expect(title).toHaveText(other.name);
  await page.goBack();
  await expect(title).toHaveText(andGate.name);
  await expect.poll(async () => (await snapshot(page)).volume).not.toBeNull();

  // The way ahead outlives a reload.
  await page.reload();
  await expect(title).toHaveText(andGate.name);
  await expect(forward).toHaveAttribute("title", `Forward to ${other.name} (] or Alt+→)`);
  await forward.click();
  await expect(title).toHaveText(other.name);
  // With the book open, back shows the stamp in 3D.
  await page.keyboard.press("o");
  await expect(page.locator(".book-pages")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(page.locator(".book-pages")).toBeHidden();
  // The gallery keeps its own title where it waits, out of sight.
  await expect(page.locator("#hud-materials-title .title-name")).toHaveText(andGate.name);
  expect(errors.filter((message) => !message.startsWith("Failed to load resource"))).toEqual([]);
});

test("add to: one button puts a stamp in Favorites, and lists where else it can be", async ({ page }) => {
  const errors = watchErrors(page);
  const others = redstone.filter((s) => s.id !== andGate.id).map((s) => s.id);
  await page.addInitScript((ids) => {
    if (localStorage.getItem("stamp-book:collections")) return;
    const names = ["Clocks", "Doors", "Farms", "Lights", "Lifts", "Rails", "Towers", "Walls"];
    localStorage.setItem("stamp-book:collections", JSON.stringify(names.map((name) => ({ id: name.toLowerCase(), name, ids }))));
  }, others.slice(0, 2));
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const button = page.locator("#hud-keep");
  const list = page.locator("#hud-keep-in");
  const row = (tab: string) => list.locator(`[data-keep="${tab}"]`);
  const tick = (name: string) => list.locator(".keep-list label", { hasText: name }).click();
  const heading = list.locator(".pop-head");
  await expect(button).toHaveAttribute("aria-label", "Add to Favorites or a collection");

  // The first press is all it takes for Favorites, and shows it ticked.
  await button.click();
  await expect(row("favorites")).toBeChecked();
  await expect(row("favorites")).toBeFocused();
  await expect(heading).toHaveText("Added to Favorites");
  await expect(button).toHaveClass(/active/);
  // The mark on the first row is as large as the checks under it, and lies where the button's was.
  const round = (selector: string) => page.locator(selector).first().evaluate((element) => { const { x, y, width } = element.getBoundingClientRect(); return { x: Math.round(x), y: Math.round(y), width: Math.round(width) }; });
  // Once both marks have popped in.
  await page.evaluate(() => Promise.all([...document.querySelectorAll("#hud-keep svg, #hud-keep-in .pop-head svg")].flatMap((mark) => mark.getAnimations().map((animation) => animation.finished))));
  expect((await round("#hud-keep-in .pop-head circle")).width + 2).toBe((await round(".keep-check")).width);
  expect(await round("#hud-keep-in .pop-head circle")).toEqual(await round("#hud-keep circle"));
  await tick("Lights");
  await expect(heading).toHaveText("Add to");
  await expect(list.locator("li", { hasText: "Lights" })).toContainText("3 stamps");
  await tick("Favorites");
  await expect(row("favorites")).not.toBeChecked();
  await expect(page.locator("#hud-in-collections")).toHaveText("In Lights");
  await page.keyboard.press("ArrowDown");
  await expect(row("c:clocks")).toBeFocused();
  // Many collections can be searched.
  await list.locator(".keep-find").fill("li");
  await expect(list.locator(".keep-list li")).toHaveText([/Lights/, /Lifts/]);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(button).toBeFocused();

  // Kept somewhere already: the button only opens the list, with that on top.
  await button.click();
  await expect(row("favorites")).not.toBeChecked();
  await expect(list.locator(".keep-list li").nth(1)).toContainText("Lights");
  await tick("Lights");
  await page.mouse.click(640, 120);
  await expect(list).toBeHidden();
  await expect(button).not.toHaveClass(/active/);

  // F goes on working by itself, and the book has the same button.
  await page.keyboard.press("f");
  await expect(button).toHaveAttribute("title", "In Favorites. Change it (C)");
  await expect(list).toBeHidden();
  await page.locator("#hud-book-open").click();
  const inBook = page.locator(".book-facing [data-keep-open]");
  await expect(inBook).toHaveClass(/active/);
  await inBook.click();
  // Near the foot of the window it moves up to fit, and still does when it grows; its mark is in the middle of the first row.
  const fit = () => list.evaluate((panel) => {
    const [box, row, mark] = [panel, panel.querySelector(".pop-head")!, panel.querySelector(".pop-head svg")!].map((each) => each.getBoundingClientRect());
    return { inside: box.top >= 0 && box.bottom <= innerHeight, middle: Math.abs(mark.top + mark.height / 2 - row.top - row.height / 2) < 1 };
  });
  expect(await fit()).toEqual({ inside: true, middle: true });
  await list.locator(".keep-new").click();
  await list.locator(".keep-form input").fill("Gardens");
  await list.locator(".keep-form input").press("Enter");
  await expect(list.locator(".keep-list li").nth(1)).toContainText("Gardens");
  await expect.poll(fit).toEqual({ inside: true, middle: true });
  await tick("Doors");
  await expect(page.locator(".book-in")).toContainText("Doors");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(inBook).toBeVisible();
  expect(errors).toEqual([]);
});

test("collections: C puts the open stamp in a new one; it is chosen like a tag; rename and delete", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("c");
  const menu = page.locator("#hud-keep-in");
  await expect(menu).toBeVisible();
  const make = async (name: string) => {
    await menu.locator(".keep-new").click();
    await menu.locator(".keep-form input").fill(name);
    await menu.locator(".keep-form input").press("Enter");
  };
  await make("Gates to try");
  await expect(menu.locator('[data-keep="c:gates-to-try"]')).toBeChecked();
  await expect(menu.locator(".pop-head")).toHaveText("Added to Gates to try");
  await make("gates TO try");
  await expect(menu.locator(".keep-error")).toHaveText("You already have one called that");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(page.locator("#hud-keep")).toHaveClass(/active/);
  await expect(page.locator("#hud-in-collections")).toContainText("Gates to try");

  await page.locator("#hud-library-title").click();
  const row = page.locator('.place-menu [data-place="c:gates-to-try"]');
  await expect(row).toContainText("1 stamp");
  await row.click();
  const chosen = page.locator('#hud-block-filter [data-untag="c:gates-to-try"]');
  await expect(chosen).toContainText("Gates to try");
  await expect(page.locator("#hud-library-grid .hud-thumb")).toHaveCount(1);

  await page.locator("[data-col-rename]").click();
  await page.locator("#hud-place-tools input").fill("Logic gates");
  await page.locator("#hud-place-tools input").press("Enter");
  await expect(chosen).toContainText("Logic gates");

  await reload(page);
  await expect(chosen).toContainText("Logic gates");
  await page.locator("[data-col-delete]").click();
  await page.locator("[data-col-delete-yes]").click();
  await expect(page.locator("#hud-home")).toBeDisabled();
  await expect(chosen).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("book: O opens full screen on the open stamp; arrows, pages, Enter opens it in 3D, Esc goes back", async ({ page }) => {
  const errors = watchErrors(page);
  await onlyCircuits(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator("#world").click({ position: { x: 700, y: 450 } });
  await page.keyboard.press("o");
  const book = page.locator(".book-view");
  await expect(book).toBeVisible();
  await expect(book.locator(".book-place")).toHaveText("All stamps");
  await expect(book.locator(".book-tile.focus")).toHaveAttribute("title", andGate.name);
  await expect(book.locator(".book-facing h2")).toHaveText(andGate.name);
  await expect(book.locator(".book-count")).toHaveText(`${redstone.length} stamps`);

  // The camera keys wait while the book is open: D moves nothing, arrows move the focus.
  const before = await book.locator(".book-tile.focus").getAttribute("data-index");
  await page.keyboard.press("ArrowRight");
  const after = await book.locator(".book-tile.focus").getAttribute("data-index");
  expect(Number(after)).toBe(Number(before) + 1);
  await expect(book.locator(".book-facing h2")).not.toHaveText(andGate.name);
  const next = await book.locator(".book-facing h2").innerText();

  await page.keyboard.press("Home");
  await expect(book.locator(".book-tile.focus")).toHaveAttribute("data-index", "0");
  await page.keyboard.press("End");
  await expect(book.locator(".book-tile.focus")).toHaveAttribute("data-index", String(redstone.length - 1));
  await expect(book.locator(".book-tile.focus")).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("Home");
  for (let i = 0; i < Number(after); i++) await page.keyboard.press("ArrowRight");
  await expect(book.locator(".book-facing h2")).toHaveText(next);

  await page.keyboard.press("b");
  await expect(book.locator(".book-grid")).toHaveClass(/as-list/);
  await page.keyboard.press("b");

  await page.keyboard.press("Enter");
  await expect(book).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).viewingId).not.toBe(andGate.id);
  await expect(page.locator("#hud-materials-title")).toHaveText(next);

  await page.keyboard.press("o");
  await expect(book).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(book).toHaveCount(0);
  // An imported circuit may have no file of its own ports yet, which the browser logs.
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("book: scrolls through everything, and both the pictures and the details can be resized", async ({ page }) => {
  const errors = watchErrors(page);
  await onlyCircuits(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.keyboard.press("o");
  const book = page.locator(".book-view");
  const scroller = book.locator(".book-pages");
  await page.keyboard.press("Home");

  // One scroll holds every stamp, but only the rows near the view are drawn.
  const drawn = book.locator(".book-grid > [data-index]");
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 1.5)).toBe(true);
  expect(await drawn.count()).toBeLessThan(redstone.length);
  await scroller.hover();
  await page.mouse.wheel(0, 100_000);
  await expect(book.locator(`[data-index="${redstone.length - 1}"]`)).toBeInViewport({ ratio: 0.95 });
  await page.mouse.wheel(0, -100_000);
  await expect(book.locator('[data-index="0"]')).toBeInViewport({ ratio: 0.95 });

  // The grid draws its tiles again as it scrolls or changes size, and for that moment there is none.
  const tile = async () => (await book.locator('[data-index="0"]').boundingBox())?.width ?? 0;
  const usual = await tile();
  await book.locator('[data-book-size="1"]').click();
  await expect.poll(tile).toBeGreaterThan(usual);
  const larger = await tile();

  const details = async () => (await book.locator(".book-facing").boundingBox())!.width;
  const wide = await details();
  const grip = (await book.locator(".book-divider").boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 200, grip.y + grip.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await details()) - wide)).toBe(200);

  // Both sizes are kept for the next visit.
  const sized = await tile();
  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("o");
  await page.keyboard.press("Home");
  await expect.poll(async () => Math.round((await details()) - wide)).toBe(200);
  await expect.poll(async () => Math.round(await tile())).toBe(Math.round(sized));

  await book.locator(".book-divider").dblclick();
  await expect.poll(async () => Math.round(await details())).toBe(Math.round(wide));
  await expect.poll(async () => Math.round(await tile())).toBe(Math.round(larger));
  // An imported circuit may have no file of its own ports yet, which the browser logs.
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("book: takes photos of the stamps shown, counts along, and shows them as they come in", async ({ page }) => {
  // The game itself is not started here: the server's answers and the catalog are stood in for.
  const mine = redstone.map((stamp, i) => ({ ...stamp, photos: i === 0 ? [3, 7] : undefined }));
  let photographed = false;
  let status: object = { state: "idle", ready: true };
  const asked: { ids?: string[]; stop?: boolean }[] = [];
  await page.route("**/catalog.json", (route) =>
    route.fulfill({ json: { ...catalog, categories: ["redstone"], stamps: photographed ? mine.map((s) => ({ ...s, photos: [3, 8] })) : mine } }),
  );
  const picture = fs.readFileSync(path.join(web, "public/mc-assets/atlas.png"));
  await page.route(/\/photo_/, (route) => route.fulfill({ body: picture, contentType: "image/png" }));
  await page.route("**/photos", (route) => {
    const body = route.request().postDataJSON();
    if (body) asked.push(body);
    if (body?.ids) status = { state: "running", done: 1, total: body.ids.length, ready: true };
    return route.fulfill({ json: status });
  });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.keyboard.press("o");
  const book = page.locator(".book-view");
  const button = book.locator(".book-photos");
  await expect(button).toHaveText(`Take in-game photos (${redstone.length - 1})`);

  // A stamp with photos leads with them and keeps one drawn picture at the end.
  await book.locator(`[data-index][title="${redstone[0].name}"]`).first().click();
  await expect(book.locator(".page-shot img")).toHaveAttribute("src", /photo_0\.webp\?v=7$/);
  await expect(book.locator(".page-dots button")).toHaveCount(4);
  await book.locator(".page-shot").hover();
  await book.locator('[data-turn="-1"]').click();
  await expect(book.locator(".page-shot img")).toHaveAttribute("src", /preview_0\.png$/);

  await button.click();
  await expect(button).toHaveText(`Photos 1 of ${redstone.length - 1}`);
  expect(asked[0].ids).toHaveLength(redstone.length - 1);
  expect(asked[0].ids).not.toContain(redstone[0].id);
  const game = page.locator(".game-menu");
  await book.locator("[data-game]").click();
  await expect(game.locator("[data-photo]")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(game).toBeHidden();
  await button.click();
  await expect(button).toHaveText("Stopping…");
  await expect.poll(() => asked[1]).toEqual({ stop: true });
  photographed = true;
  status = { state: "done", ready: true };
  await expect(button).toHaveText(/^Take in-game photos/, { timeout: 8000 });
  await book.locator("[data-game]").click();
  await expect(game.locator("[data-photo]")).toBeEnabled();
  await reload(page);
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("o");
  await expect(book.locator(".page-shot img")).toHaveAttribute("src", /photo_0\.webp\?v=8$/);
  await expect(button).toBeHidden();
});

test("dragging over the heading or the view never selects text", async ({ page }) => {
  await page.goto("/#/redstone/" + andGate.id);
  const heading = page.locator("#hud-library-title");
  const amount = page.locator("#hud-library-count");
  await expect(heading).toHaveText("All stamps");
  await expect(amount).not.toBeEmpty();
  const middle = async (part: typeof heading) => {
    const box = (await part.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const view = { x: 700, y: 500 };
  const drags = [
    [await middle(heading), view],
    [await middle(amount), view],
    [view, await middle(heading)],
  ];
  for (const [from, to] of drags) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
  }

  await page.locator("#hud-search").fill("piston");
  await page.locator("#hud-search").dblclick();
  await page.keyboard.type("lamp");
  await expect(page.locator("#hud-search")).toHaveValue("lamp");
});

test("a build made in steps opens finished and can be walked through", async ({ page }) => {
  test.skip(!catalog.stamps.some((s) => s.id === "steps-piston-push"), "Needs the example: see docs/build-steps.md");
  const errors = watchErrors(page);
  const probe = () => page.evaluate(() => (window as any).__stampDebug.snapshot());
  await page.goto("/");
  // The grid holds only the rows near its viewport.
  await page.locator("#hud-search").fill(catalog.stamps.find((s) => s.id === "steps-piston-push")!.name);
  await page.locator('#hud-library-grid [data-id="steps-piston-push"]').click();
  const pager = page.locator("#steps-pager");
  const setup = page.locator('[data-list="settings"]');
  await expect(pager).toBeHidden();
  await setup.click();
  await expect(pager.locator(".step-heading")).toHaveText("Build it yourself in 8 steps");
  await expect(page.locator("#hud-settings-list")).not.toContainText("Nothing to set by hand");
  await expect(pager.locator("[aria-current]")).toHaveCount(0);
  await expect(pager.locator(".step-ready li")).toHaveText(["1 Piston", "1 Redstone Block"]);
  const finished = (await probe()).vertices;

  // The key that starts the steps opens them from any tab; after that it leaves the tab alone.
  await page.locator('[data-list="visibility"]').click();
  await page.keyboard.press(".");
  await expect(pager.locator(".step-heading")).toHaveText("Step 1 of 8");
  await expect(pager).toBeVisible();
  await page.keyboard.press(".");
  await expect(pager.locator(".step-place li")).toHaveText("1 Piston");
  await expect.poll(async () => (await probe()).hiddenBlocks.length).toBe(0);
  await pager.locator('[data-step="4"]').click();
  await expect(pager.locator(".step-auto")).toContainText("Watch");
  // The mouse is still on it, and its number must stay readable.
  const [ink, paper] = await pager.locator("[aria-current]").evaluate((each) => [getComputedStyle(each).color, getComputedStyle(each).backgroundColor]);
  expect(ink).not.toBe(paper);
  await page.locator('[data-list="shopping"]').click();
  await expect(page.locator("#hud-materials-list")).toContainText("Redstone Block");
  await expect(page.locator("#hud-materials-list")).not.toContainText("Piston Head");
  await expect.poll(async () => (await probe()).vertices).toBeGreaterThan(finished);
  await page.keyboard.press(".");
  await expect(pager.locator(".step-remove li")).toHaveText("1 Redstone Block");
  await expect(pager).toBeHidden();
  await setup.click();
  await pager.locator('[data-step="end"]').click();
  await expect.poll(async () => (await probe()).vertices).toBe(finished);
  await expect(pager.locator(".step-page")).toContainText("Made in 8 steps");
  const track = (await pager.locator(".step-track").boundingBox())!;
  const parts = await pager.locator(".step-track button").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().width));
  expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(1);
  expect(track.width - parts.reduce((sum, width) => sum + width, 0)).toBeLessThan(4 * parts.length);

  await pager.getByRole("button", { name: "Start again" }).click();
  await expect(pager.locator(".step-heading")).toHaveText("Step 1 of 8");

  // Another stamp takes the steps away.
  await page.locator("#hud-home").click();
  await page.locator("#hud-library-grid .hud-thumb").first().click();
  await expect(pager).toBeHidden();
  expect(errors).toEqual([]);
});

test("a build in steps with blocks to set: Start stays in view above them, and each step lists its own", async ({ page }) => {
  test.skip(!catalog.stamps.some((s) => s.id === "steps-food-stall"), "Needs the example: see docs/build-steps.md");
  await page.setViewportSize({ width: 1024, height: 768 });
  await openLoaded(page, "/#/all/steps-food-stall");
  await page.locator('[data-list="settings"]').click();
  const pager = page.locator("#steps-pager");
  const rows = page.locator("#hud-settings-list li[data-setting]");
  await expect(rows).toHaveCount(5);
  const start = pager.getByRole("button", { name: "Start" });
  await expect(start).toBeInViewport({ ratio: 1 });
  const [button, tools] = [(await start.boundingBox())!, (await page.locator("#hud-list-tools").boundingBox())!];
  expect(button.y + button.height).toBeLessThanOrEqual(tools.y);
  await expect(rows.first()).toBeInViewport();
  const told: string[] = [];
  for (let at = 0; at < 10; at += 1) {
    await pager.locator(`.step-track [data-step="${at}"]`).click();
    await expect(pager.locator(".step-heading")).toHaveText(`Step ${at + 1} of 10`);
    told.push(...(await pager.locator(".step-hand li small").allTextContents()));
  }
  await expect(rows.first()).toBeHidden();
  expect(told.sort()).toEqual(["Open", "Shows Apple", "Shows Bread", "Shows Carrot", "Shows Melon Slice"]);
  await pager.locator('.step-track [data-step="end"]').click();
  await expect(rows.first()).toBeVisible();
});

test("viewer: a still view stops drawing, and a stamp reads only its own blocks", async ({ page }) => {
  const errors = watchErrors(page);
  const read = new Set<string>();
  let asked = 0;
  page.on("request", (request) => {
    const names = new URL(request.url()).pathname === "/mc-assets/models" ? new URL(request.url()).searchParams.get("blocks")!.split(",") : [/\/mc-assets\/blocks\/(.+)\.json/.exec(request.url())?.[1] ?? ""];
    if (names[0]) asked += 1;
    for (const name of names) if (name) read.add(name);
  });
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const debug = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { frames: number; vertices: number } } }).__stampDebug.snapshot());
  expect((await debug()).vertices).toBeGreaterThan(0);
  expect(read.size).toBeGreaterThan(0);
  expect(read.size).toBeLessThan(40);
  // All of a build's blocks come in one answer; what the lists draw may ask once more.
  expect(asked).toBeLessThan(4);
  await page.waitForTimeout(1500);
  const still = (await debug()).frames;
  await page.waitForTimeout(2000);
  // One frame each half second is drawn in any case.
  expect((await debug()).frames - still).toBeLessThan(10);
  const before = (await debug()).frames;
  await page.keyboard.press("m");
  await expect.poll(async () => (await debug()).frames).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

test("pretty: the P key or its button changes the light, survives a reload, and switches back to the very same picture", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const debug = () => page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): { pretty: boolean; frames: number } } }).__stampDebug.snapshot());
  const button = page.locator("button[data-pretty]");
  const picture = async () => {
    await page.mouse.move(700, 880);
    await page.waitForTimeout(700);
    // The view alone: a thumbnail in the panel over it may still be loading.
    return (await page.locator("#world canvas").screenshot({ style: "#hud-root, #camera-root { visibility: hidden !important; }" })).toString("base64");
  };
  const plain = await picture();
  await page.keyboard.press("p");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect((await debug()).pretty).toBe(true);
  const pretty = await picture();
  expect(pretty).not.toBe(plain);
  // Nothing moves here, so it rests like the usual view.
  const still = (await debug()).frames;
  await page.waitForTimeout(2000);
  expect((await debug()).frames - still).toBeLessThan(10);
  await page.keyboard.press("p");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await picture()).toBe(plain);
  await button.click();
  await reload(page);
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("pretty: a page that starts with it on still shows the build after switching off and on", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => /GL_INVALID|INVALID_OPERATION|Shader Error/.test(message.text()) && problems.push(message.text()));
  await page.addInitScript(() => localStorage.setItem("schematic-stamp-pretty", "on"));
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const picture = async () => {
    await page.mouse.move(700, 880);
    await page.waitForTimeout(700);
    return (await page.locator("#world canvas").screenshot({ style: "#hud-root, #camera-root { visibility: hidden !important; }" })).toString("base64");
  };
  const first = await picture();
  await page.keyboard.press("p");
  const plain = await picture();
  expect(plain).not.toBe(first);
  await page.keyboard.press("p");
  expect(await picture()).toBe(first);
  await page.keyboard.press("p");
  expect(await picture()).toBe(plain);
  expect(problems).toEqual([]);
});

test("block panel: the block is drawn as the view draws it, follows Pretty, and leaves the view alone", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const world = async () => {
    await page.waitForTimeout(700);
    return (await page.locator("#world canvas").screenshot({ style: "#hud-root, #camera-root { visibility: hidden !important; }" })).toString("base64");
  };
  await page.mouse.move(700, 880);
  const before = await world();
  await page.locator("#hud-visible-list li", { hasText: "Redstone Lamp" }).first().hover();
  await page.locator('[data-list="settings"]').click();
  const picture = page.locator("#hud-info-body canvas.block-picture");
  await expect(picture).toBeVisible();
  const look = () => picture.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let filled = 0;
    let light = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) { filled++; light += data[i] + data[i + 1] + data[i + 2]; }
    return { filled: filled / (data.length / 4), light: light / filled };
  });
  const plain = await look();
  expect(plain.filled).toBeGreaterThan(0.3);
  expect(plain.filled).toBeLessThan(0.95);
  // All of it can be seen without scrolling.
  // Once the panel has grown in.
  await expect.poll(() => page.evaluate(() => {
    const [panel, box] = ["#hud-info", "#hud-info canvas.block-picture"].map((each) => document.querySelector(each)!.getBoundingClientRect());
    return box.bottom <= panel.bottom;
  })).toBe(true);
  await page.keyboard.press("p");
  await expect.poll(async () => (await look()).light).toBeGreaterThan(plain.light * 1.05);
  await page.keyboard.press("p");
  await expect.poll(async () => (await look()).light).toBe(plain.light);
  await page.mouse.move(700, 880);
  expect(await world()).toBe(before);
  expect(errors).toEqual([]);
});

test("block lists: icons turn into the view's pictures on every tab, and follow Pretty", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const lamp = (list: string) => page.locator(`${list} li`, { hasText: "Redstone Lamp" }).locator(".list-picture");
  const shown = (list: string) => lamp(list).evaluate((element) => element.style.backgroundImage);
  await expect(lamp("#hud-visible-list")).toBeVisible();
  // Dust is clearer as the game's icon.
  await expect(page.locator("#hud-visible-list li", { hasText: "Redstone Dust" }).locator("canvas.item-icon")).toBeVisible();
  const plain = await shown("#hud-visible-list");
  await page.locator('[data-list="shopping"]').click();
  // Already drawn, so it is there at once and the same.
  expect(await shown("#hud-materials-list")).toBe(plain);
  // Without a graphics card, and with other tests drawing too, this takes a few seconds.
  await page.keyboard.press("p");
  await expect.poll(() => shown("#hud-materials-list"), { timeout: 20_000 }).not.toBe(plain);
  await page.keyboard.press("p");
  await expect.poll(() => shown("#hud-materials-list"), { timeout: 20_000 }).toBe(plain);
  await page.locator('[data-list="design"]').click();
  await expect(page.locator("#hud-design-blocks .list-picture").first()).toBeVisible();
  // Below the gradients and combinations, and drawn once in view.
  await page.locator('[aria-label="Materials"]').scrollIntoViewIfNeeded();
  await expect(page.locator("#hud-palettes .design-icons .list-picture").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("list: raw resources to gather instead of the blocks, with ticks of their own", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="shopping"]').click();
  const raw = page.locator('[data-gather="raw"]');
  const rows = page.locator("#hud-materials-list li");
  await expect(raw).toBeVisible();
  const blocks = await rows.count();
  await raw.click();
  await expect(raw).toHaveAttribute("aria-pressed", "true");
  // A redstone torch or repeater takes redstone; nothing listed is itself a block to craft.
  const dust = page.locator('#hud-materials-list li[data-raw="minecraft:redstone"]');
  await expect(dust).toBeVisible();
  await expect(page.locator('#hud-materials-list li[data-raw="minecraft:redstone_torch"]')).toHaveCount(0);
  await expect(page.locator("#hud-list-head [data-swap-mode]")).toBeHidden();
  const one = Number(await dust.locator(".count").innerText());
  await page.locator('[data-builds="1"]').click();
  await expect(dust.locator(".count")).toHaveText(String(one * 2));
  await page.locator('[data-builds="-1"]').click();

  // Ticks are kept apart from the blocks', and both choices last.
  await dust.click();
  await expect(page.locator(".ticked")).toHaveText(/^1 of /);
  await page.locator('[data-gather="blocks"]').click();
  await expect(rows).toHaveCount(blocks);
  await expect(page.locator(".ticked")).toHaveText(/^0 of /);
  await raw.click();
  await reload(page);
  await page.locator('[data-list="shopping"]').click();
  await expect(dust).toHaveClass(/done/);
  await page.locator("[data-clear]").click();
  await expect(dust).not.toHaveClass(/done/);
  // X goes back to the blocks, which are what can be swapped.
  await page.keyboard.press("x");
  await expect(page.locator('[data-gather="blocks"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#hud-list-head [data-swap-mode]")).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("list: filter, sort and pictures with stack counts, for blocks and raw resources", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.locator('[data-list="shopping"]').click();
  const list = page.locator("#hud-materials-list");
  const rows = list.locator("li:visible");
  const box = page.locator("#hud-list .block-filter");
  const sort = page.locator("#hud-list-sort");
  const counts = async () => (await rows.locator(".count").allTextContents()).map(Number);
  await expect(page.locator('[data-gather="raw"]')).toBeVisible();

  for (const gather of ["blocks", "raw"]) {
    await page.locator(`[data-gather="${gather}"]`).click();
    const all = await rows.count();
    await sort.selectOption("fewest");
    expect(await counts()).toEqual((await counts()).sort((a, b) => a - b));
    await sort.selectOption("most");
    expect(await counts()).toEqual((await counts()).sort((a, b) => b - a));
    // What is ticked goes last when sorting by what is left.
    await sort.selectOption("left");
    await rows.first().click();
    await expect(rows.last()).toHaveClass(/done/);
    await page.locator("[data-clear]").click();
    await sort.selectOption("most");
    await box.fill("redstone");
    await expect.poll(() => rows.count()).toBeLessThan(all);
    expect(await rows.count()).toBeGreaterThan(0);
    await box.fill("zzz");
    await expect(page.locator("#hud-list .block-none")).toHaveText("Nothing here matches “zzz”.");
    await box.fill("");
    await expect(rows).toHaveCount(all);
  }

  // A resource is found by what it is for.
  const forWhat = (await rows.locator(".free", { hasText: "For " }).first().textContent())!.match(/For ([^,]+)/)![1].replace(/ and \d+ more$/, "");
  await box.fill(forWhat);
  await expect(rows.first()).toBeVisible();
  await box.fill("");

  // Pictures: the count is in stacks and what is left, the name and the whole count under them. Visibility keeps its own choice.
  await page.locator('#hud-list [data-blocks-layout="gallery"]').click();
  await expect(list).toHaveClass(/gallery/);
  await expect(page.locator("#hud-visible-list")).not.toHaveClass(/gallery/);
  const first = rows.first();
  await expect(first.locator(".item-name")).toBeHidden();
  const inOneStack = Number(await first.locator(".count").textContent());
  for (let i = 0; i < 19; i++) await page.locator('[data-builds="1"]').click();
  const count = inOneStack * 20;
  const [stacks, rest] = [Math.floor(count / 64), count % 64];
  await expect(first.locator(".stack-pill")).toHaveText(`${stacks || ""}${stacks && rest ? "+" : ""}${rest || ""}`);
  // Read as "3 stacks + 5": the number, then what it counts.
  if (stacks) expect(await first.locator(".stack-pill b").evaluate((full) => full.firstChild!.nodeType === Node.TEXT_NODE && full.lastElementChild!.tagName === "svg")).toBe(true);
  await first.hover();
  await expect(page.locator("#hud-block-name span")).toHaveText(String(count));
  const tile = (await first.boundingBox())!;
  const pill = (await first.locator(".stack-pill").boundingBox())!;
  expect(pill.x).toBeGreaterThanOrEqual(tile.x);
  expect(pill.x + pill.width).toBeLessThanOrEqual(tile.x + tile.width);
  await first.click();
  await expect(first).toHaveClass(/done/);
  await page.locator("[data-clear]").click();

  await sort.selectOption("name");
  await reload(page);
  await page.locator('[data-list="shopping"]').click();
  await expect(list).toHaveClass(/gallery/);
  await expect(sort).toHaveValue("name");
  // Swapping works from the pictures too.
  await page.locator('[data-gather="blocks"]').click();
  await page.locator("#hud-list [data-swap-mode]").click();
  // The button is in the same corner on every tab's pictures.
  const corner = async (tile: Locator, button: string) => {
    await tile.hover();
    const [t, b] = [(await tile.boundingBox())!, (await tile.locator(button).boundingBox())!];
    return [b.y - t.y < 6, t.x + t.width - b.x - b.width < 6];
  };
  expect(await corner(list.locator("li:not(.fixed)").first(), ".swap-icon")).toEqual([true, true]);
  await page.locator('[data-list="visibility"]').click();
  await page.locator('#hud-visibility [data-blocks-layout="gallery"]').click();
  expect(await corner(page.locator("#hud-visible-list li:not(.fixed)").first(), ".swap-icon")).toEqual([true, true]);
  await page.locator('[data-list="design"]').click();
  expect(await corner(page.locator("#hud-design-blocks li:has(.design-swap)").first(), ".design-swap")).toEqual([true, true]);
  await page.locator('[data-list="shopping"]').click();
  await page.locator("#hud-list [data-swap-mode]").click();
  const swappable = list.locator("li:not(.fixed)").first();
  await expect(swappable.locator(".swap-icon")).toBeVisible();
  const swapBox = (await swappable.locator(".swap-icon").boundingBox())!;
  expect(swapBox.y + swapBox.height).toBeLessThanOrEqual((await swappable.locator(".stack-pill").boundingBox())!.y);
  expect(errors).toEqual([]);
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

test("book: a card has its star in the top right corner and its number of palettes in the bottom right, at any size", async ({ page }) => {
  const all = catalog.stamps as Stamp[];
  const build = all.find(({ id, shape }) => shape && all.some((other) => other.shape === shape && other.id !== id));
  test.skip(!build, "No build with palettes in the library");
  await openLoaded(page, `/#/${build!.category}/${build!.id}`);
  await page.locator("#hud-book-open").click();
  const count = page.locator(".card-count").first();
  const stacked = page.locator(".book-tile:has(.stacked)").first();
  await stacked.click();
  await page.keyboard.press("f");
  const star = page.locator(".book-tile.focus .card > .book-star svg");
  await expect(star).toBeVisible();
  const palettes = (await page.locator(".book-tile.focus").getAttribute("title"))!.match(/, (\d+) palettes$/)![1];
  await expect(page.locator(".book-tile.focus .card-count")).toHaveText(palettes);
  await expect(page.locator(".book-tile:not(:has(.stacked)) .card-count")).toHaveCount(0);

  // How far each is from the card's own corner, wherever the card lies in its tile.
  const gaps = () =>
    page.locator(".book-tile.focus .card").evaluate((card) => {
      const box = card.getBoundingClientRect();
      const mark = card.querySelector(".book-star svg")!.getBoundingClientRect();
      const ear = card.querySelector(".card-count")!.getBoundingClientRect();
      return [mark.top - box.top, box.right - mark.right, box.right - ear.right, box.bottom - ear.bottom].map(Math.round);
    });
  const size = page.locator(".book-view input[type=range]");
  for (const end of ["min", "max"]) {
    await size.evaluate((input: HTMLInputElement, at) => {
      input.value = at === "min" ? input.min : input.max;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, end);
    await expect(star).toBeVisible();
    const [top, right, ...ear] = await gaps();
    for (const gap of [top, right]) expect(Math.abs(gap - 5), end).toBeLessThanOrEqual(4);
    // Right over the edge, so nothing of the picture shows around it.
    for (const gap of ear) expect(Math.abs(gap), end).toBeLessThanOrEqual(2);
  }

  // The list says it in words, with the star at the end of the row.
  await page.keyboard.press("b");
  await expect(page.locator(".book-row.focus .row-tags")).toContainText(`${palettes} palettes`);
  await expect(page.locator(".book-row.focus > .book-star svg")).toBeVisible();
  // Each thing once.
  const said = await page.locator(".book-row.focus .row-tags small").allTextContents();
  expect(new Set(said).size).toBe(said.length);
  expect(said.filter((text) => / blocks$/.test(text))).toHaveLength(1);
  await expect(page.locator(".book-row.focus .book-row-line").first()).not.toContainText(" blocks");
  await expect(count).toHaveCount(0);

  // The color dot sits in the middle of its button.
  const off = await page.locator(".book-backdrop").evaluate((button) => {
    const [a, b] = [button, button.firstElementChild!].map((el) => el.getBoundingClientRect());
    return [a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2].map(Math.abs);
  });
  expect(Math.max(...off)).toBeLessThan(0.6);
});

test("pictures or a list carry over between the Stamps panel and the gallery, and the palettes are said in both", async ({ page }) => {
  const all = catalog.stamps as Stamp[];
  const build = all.find(({ id, shape }) => shape && all.some((other) => other.shape === shape && other.id !== id));
  test.skip(!build, "No build with palettes in the library");
  await openLoaded(page, `/#/${build!.category}/${build!.id}`);
  const panel = page.locator("#hud-library-grid");
  const gallery = page.locator(".book-grid");
  const inGallery = async (list: boolean) => {
    await page.locator("#hud-book-open").click();
    await (list ? expect(gallery).toHaveClass(/as-list/) : expect(gallery).not.toHaveClass(/as-list/));
  };
  const palettes = (await panel.locator(".hud-thumb.selected").getAttribute("title"))!.match(/, (\d+) palettes/)![1];
  await page.locator("#hud-size").fill("4");
  const count = panel.locator(".hud-thumb.selected .card-count");
  await expect(count).toHaveText(palettes);
  // In the corner of the card, over its edge.
  const off = await count.evaluate((ear) => {
    const [a, b] = [ear, ear.closest(".card")!].map((el) => el.getBoundingClientRect());
    return [a.right - b.right, a.bottom - b.bottom].map(Math.abs);
  });
  expect(Math.max(...off)).toBeLessThanOrEqual(2.5);

  await page.locator('[data-layout="list"]').click();
  await expect(panel.locator(".hud-thumb.selected .row-tags small").first()).toHaveText(`${palettes} palettes`);
  // Whole at every size: nothing of a row is cut off at its foot.
  for (const size of ["0", "1", "2", "3", "4"]) {
    await page.locator("#hud-size").fill(size);
    await expect(panel).toHaveAttribute("data-size", size);
    const over = await panel.locator(".hud-thumb.selected").evaluate((row) => row.querySelector(".hud-row-text")!.getBoundingClientRect().height - row.clientHeight);
    expect(over, `size ${size}`).toBeLessThanOrEqual(0);
  }
  await inGallery(true);
  await expect(page.locator(".book-row.focus .row-tags small").first()).toHaveText(`${palettes} palettes`);
  // The one chosen has its border on all four sides, over the other's where they meet.
  for (const as of ["pictures", "list"]) {
    const button = page.locator(`[data-book-layout="${as}"]`);
    await button.click();
    const edges = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const top = [box.left + 0.5, box.right - 0.5].map((x) => document.elementFromPoint(x, box.top + box.height / 2)?.closest("button") === el);
      return { colors: new Set([style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor]).size, widths: new Set([style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]).size, top };
    });
    expect(edges, as).toEqual({ colors: 1, widths: 1, top: [true, true] });
  }
  await page.locator('[data-book-layout="pictures"]').click();
  await page.locator(".book-close").click();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(panel).not.toHaveClass(/as-list/);
  await expect(panel.locator(".hud-thumb.selected .card")).toBeVisible();
  await expect(page.locator('[data-layout="grid"]')).toHaveAttribute("aria-pressed", "true");
  await inGallery(false);
  await page.keyboard.press("b");
  await page.locator(".book-close").click();
  await expect(panel).toHaveClass(/as-list/);
  await expect(panel.locator(".hud-thumb.selected")).toBeInViewport();
  await reload(page);
  await inGallery(true);
});

test("the gallery is the Stamps panel pulled out: what both have stays in its place, and the handle opens it", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const corner = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    return [box.x, box.y];
  };
  const same = [
    ["#hud-home", ".book-home"],
    [".hud-library", ".book-drawer"],
    ['.hud-corner [data-extra="theme"]', '.book-foot [data-extra="theme"]'],
    ['.hud-library-foot [data-size-step="-1"]', '.book-foot [data-book-size="-1"]'],
    ['.hud-library-foot [data-size-step="1"]', '.book-foot [data-book-size="1"]'],
  ];
  const before = [];
  for (const [viewer] of same) before.push(await corner(viewer));
  const grip = (await page.locator("#hud-pull").boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 6 });
  await page.mouse.up();
  const book = page.locator(".book-view");
  await expect(book).toHaveCount(1);
  const still = () => expect.poll(() => page.evaluate(() => document.querySelector(".book-drawer, .hud-library")!.getAnimations().length + document.querySelector("#hud-materials")!.getAnimations().length)).toBe(0);
  await still();
  for (const [i, [, gallery]] of same.entries()) for (const axis of [0, 1]) expect(Math.abs((await corner(gallery))[axis] - before[i][axis]), gallery).toBeLessThan(1);

  // The app's buttons work here too, and Escape closes what they open before it closes the gallery.
  await page.locator('.book-foot [data-extra="about"]').click();
  await expect(page.locator(".dialog-overlay:not([hidden])")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".dialog-overlay:not([hidden])")).toHaveCount(0);
  await expect(book).toHaveCount(1);

  // The book leads to all stamps, as it does in the viewer.
  await page.locator(".book-search").fill("piston");
  await expect(page.locator(".book-place")).toHaveText("Stamps");
  await page.locator(".book-home").click();
  await expect(page.locator(".book-place")).toHaveText("All stamps");
  await expect(page.locator(".book-search")).toHaveValue("");
  await expect(page.locator(".book-home")).toBeDisabled();
  await page.locator(".book-close").click();
  await expect(book).toHaveCount(0);
  await still();
  await expect(page.locator(".hud-corner")).toHaveCount(1);
  await expect(page.locator(".hud-col-left > .hud-corner")).toBeVisible();

  // Turned around on the way, it ends where it was asked to, with nothing left behind.
  await page.keyboard.press("o");
  await page.keyboard.press("o");
  await page.keyboard.press("o");
  await expect(book).toHaveCount(1);
  await page.keyboard.press("o");
  await expect(book).toHaveCount(0);
  await expect(page.locator("#hud-materials")).toHaveCSS("transform", "none");
  await expect(page.locator(".hud-corner")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("book page: palettes keep the picture's angle and mark new blocks; similar builds come and go in place", async ({ page }) => {
  const errors = watchErrors(page);
  const byShape = new Map<string, Stamp[]>();
  for (const stamp of catalog.stamps as Stamp[]) if (stamp.shape) byShape.set(stamp.shape, [...(byShape.get(stamp.shape) ?? []), stamp]);
  // Drawn pictures only: photos have angles of their own.
  const house = [...byShape.values()].find((all) => all.length > 7 && all.every((stamp) => !stamp.photos));
  test.skip(!house, "No build with palettes in the library");
  const [first, , third] = house!;
  await openLoaded(page, `/#/${first.category}/${first.id}`);
  await page.keyboard.press("o");
  const about = page.locator(".book-facing");
  const picture = about.locator(".page-shot img");
  await expect(about.locator("h2")).toHaveText(first.name);
  await expect(about.locator("[data-palette]")).toHaveCount(house!.length);
  await expect(about.locator(".page-effort")).toHaveText(/stacks? .*to bring/);
  await expect(about.locator(".page-block").first()).toBeVisible();
  await expect(about.locator(".page-block.new")).toHaveCount(0);
  // The same pictures as the lists of the view.
  await expect(about.locator(".page-block .list-picture").first()).toBeVisible({ timeout: 20_000 });

  // The pager only shows with the pointer on the picture.
  await page.mouse.move(5, 5);
  await expect(about.locator(".page-pager")).toHaveCSS("opacity", "0");
  await about.locator(".page-shot").hover();
  await expect(about.locator(".page-pager")).toHaveCSS("opacity", "1");
  await about.locator('[data-shot="1"]').click();
  await expect(picture).toHaveAttribute("src", /preview_1\.png$/);
  await expect(about.locator("[data-palette] img").first()).toHaveAttribute("src", /preview_1\.png$/);
  await expect(about.locator("[data-palette]").first()).toHaveClass(/outlined/);

  // Another palette: the same angle, the same place in the gallery, and still the book.
  await about.locator(`[data-palette="${third.id}"]`).click();
  await expect(about.locator("h2")).toHaveText(third.name);
  await expect(picture).toHaveAttribute("src", new RegExp(`${third.id}/preview_1\\.png$`));
  await expect(about.locator('[data-palette][aria-pressed="true"]')).toHaveAttribute("data-palette", third.id);
  await expect(about.locator(".page-block.new").first()).toBeVisible();
  await expect(page.locator(".book-tile.focus")).toHaveCount(1);

  // A similar build is another build: the first picture, nothing new, and a way back.
  const like = about.locator("[data-visit]").first();
  const name = await like.getAttribute("aria-label");
  await like.click();
  await expect(about.locator("h2")).toHaveText(name!);
  await expect(picture).toHaveAttribute("src", /(preview_0\.png|photo_0\.webp.*)$/);
  await expect(about.locator(".page-block").first()).toBeVisible();
  await expect(about.locator(".page-block.new")).toHaveCount(0);
  await about.locator("[data-back]").click();
  await expect(about.locator("h2")).toHaveText(third.name);
  await expect(about.locator("[data-back]")).toBeHidden();

  // Open is the way out, on the palette shown.
  await about.locator(".page-open").click();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(about).toBeHidden();
  await expect(page.locator("#hud-materials-title")).toHaveText(third.name);
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("book page: the description, tags, setup notes and blocks open in place, and the game's menu", async ({ page }) => {
  const errors = watchErrors(page);
  const kept = { description: Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of what it does.`).join("\n"), author: "Ada", source: "https://example.com/build", setup: ["Fill the hopper.", "Press the button."] };
  // Tags that several stamps here share, so that one can be looked for.
  const shared = "test wiring";
  const stamps = (catalog.stamps as Stamp[]).map((stamp) => (stamp.id === andGate.id ? { ...stamp, tags: [shared, "a", "b", "c", "d"] } : stamp.id === redstone[3].id ? { ...stamp, tags: [shared] } : stamp));
  await page.route("**/catalog.json", (route) => route.fulfill({ json: { ...catalog, stamps } }));
  await page.route(`**/${andGate.id}/stamp.json`, (route) => route.fulfill({ json: { id: andGate.id, ...kept } }));
  await page.route("**/photos", (route) => route.fulfill({ json: { ready: false } }));
  await page.route("**/import/game", (route) => route.fulfill({ json: { ready: true } }));
  await page.route("**/import/send", (route) => route.fulfill({ status: 400, json: { error: "Not in a test." } }));
  await page.route("**/import/describe", (route) => route.fulfill({ json: { value: route.request().postDataJSON().value, summary: "Short." } }));
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.keyboard.press("o");
  const book = page.locator(".book-view");
  const about = book.locator(".book-facing");
  await expect(about.locator(".page-credit")).toContainText("By Ada · source");

  // Three lines, then all of it, moving the rest down.
  const words = about.locator(".about-words");
  const tall = async () => (await words.boundingBox())!.height;
  await expect(words).toContainText("Line 12");
  const short = await tall();
  const more = about.locator(".about-text .about-more");
  await more.click();
  await expect(more).toHaveText("less");
  await expect.poll(tall).toBeGreaterThan(short * 3);
  await more.click();
  await expect.poll(tall).toBeLessThan(short + 2);

  // The keys belong to the typing: Enter saves, and none of them moves the gallery or opens the stamp.
  await words.click({ position: { x: 20, y: 8 } });
  await expect(words).toHaveAttribute("contenteditable", /.+/);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("bcf / Now short.");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await about.locator(".type-save").click();
  await expect(words).toHaveText("bcf / Now short.");
  await expect(more).toBeHidden();
  await expect(about.locator("h2")).toHaveText(andGate.name);

  await expect(about.locator(".page-steps")).toBeHidden();
  await about.locator('[data-more="setup"]').click();
  await expect(about.locator(".page-steps li")).toHaveText(kept.setup);
  await expect(about.locator(".page-tag")).toHaveCount(4);
  await about.locator('[data-more="tags"]').click();
  await expect(about.locator(".page-tag")).toHaveCount(5);

  // A block narrows the gallery once, and again widens it; the page stays.
  const block = about.locator(".page-block").first();
  await block.click();
  await expect(book.locator(".book-filters .block-chip.on")).toHaveCount(1);
  await expect(block).toHaveAttribute("aria-pressed", "true");
  await expect(about.locator("h2")).toHaveText(andGate.name);
  await block.click();
  await expect(book.locator(".block-chip.on")).toHaveCount(0);
  await expect(book.locator(".book-count")).toHaveText(`${builds.toLocaleString("en-US")} stamps`);
  await about.locator(`[data-tag="${shared}"]`).click();
  await expect(book.locator(".book-count")).toHaveText("2 stamps");
  await expect(about.locator(`[data-tag="${shared}"]`)).toHaveAttribute("aria-pressed", "true");
  await about.locator(`[data-tag="${shared}"]`).click();
  await expect(book.locator(".book-count")).toHaveText(`${builds.toLocaleString("en-US")} stamps`);

  // Only what this computer can do is in the menu, and it tells how it went.
  await about.locator("[data-game]").click();
  const game = page.locator(".game-menu");
  await expect(game.locator("[data-photo]")).toBeHidden();
  await game.locator("[data-put]").click();
  await expect(game.locator(".game-said")).toHaveText("Not in a test.");
  await page.keyboard.press("Escape");
  await expect(game).toBeHidden();
  await expect(book).toBeVisible();
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("game: the button beside the stamp's name puts it in the game and takes photos, counting along at the foot of the panel", async ({ page }) => {
  const errors = watchErrors(page);
  let status: object = { ready: true };
  const asked: { ids?: string[]; stop?: boolean }[] = [];
  await page.route("**/photos", (route) => {
    const body = route.request().postDataJSON();
    if (body) asked.push(body);
    if (body?.ids) status = { state: "running", done: 0, total: 1, ready: true };
    return route.fulfill({ json: status });
  });
  await page.route("**/import/game", (route) => route.fulfill({ json: { ready: true } }));
  await page.route("**/import/send", (route) => route.fulfill({ status: 400, json: { error: "Not in a test." } }));
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const button = page.locator("#hud-game");
  const game = page.locator(".game-menu");
  const photos = page.locator("#hud-photos");
  // It is there on every tab.
  for (const tab of ["design", "settings", "shopping", "visibility"]) {
    await page.locator(`[data-list="${tab}"]`).click();
    await expect(button).toBeVisible();
  }
  await expect(photos).toBeHidden();
  await button.click();
  // It grows down out of the button and stays in the window, also with more to tell.
  await game.locator("[data-put]").click();
  await expect(game.locator(".game-said")).toHaveText("Not in a test.");
  await expect.poll(async () => {
    const [menu, own] = [(await game.boundingBox())!, (await button.evaluate((el) => el.getBoundingClientRect().top))];
    return Math.abs(menu.y - own) < 1.5 && menu.y + menu.height < page.viewportSize()!.height;
  }).toBe(true);
  await game.locator("[data-photo]").click();
  await expect(game).toBeHidden();
  await expect(photos).toHaveText("Photos 0 of 1");
  expect(asked).toEqual([{ ids: [andGate.id] }]);
  await photos.click();
  await expect.poll(() => asked[1]).toEqual({ stop: true });
  status = { state: "done", ready: true };
  await expect(photos).toBeHidden({ timeout: 8000 });
  await button.click();
  await expect(game).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(game).toBeHidden();
  await expect(button).toBeFocused();
  expect(errors.filter((text) => !text.startsWith("Failed to load resource"))).toEqual([]);
});

test("book page: without a game set up there is no Minecraft button", async ({ page }) => {
  await page.route("**/photos", (route) => route.fulfill({ json: { ready: false } }));
  await page.route("**/import/game", (route) => route.fulfill({ json: { ready: false } }));
  const asked = page.waitForResponse("**/import/game");
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await asked;
  await expect(page.locator("#hud-block-name")).toBeVisible();
  await expect(page.locator("#hud-game")).toBeHidden();
  await page.keyboard.press("o");
  await expect(page.locator(".book-facing [data-keep-open]")).toBeVisible();
  await expect(page.locator(".book-facing [data-game]")).toBeHidden();
});

test("favorites and collections: the server's list shows, this browser's joins it, and every change is sent", async ({ page }) => {
  const other = redstone.find((s) => s.id !== andGate.id)!;
  let kept: Kept = { favorites: [other.id], collections: [{ id: "benches", name: "Benches", ids: [other.id] }] };
  const sent: string[] = [];
  await page.route("**/import/kept", (route) => {
    if (route.request().method() === "POST") {
      const { changes } = route.request().postDataJSON() as { changes: KeptChange[] };
      sent.push(...changes.map((change) => change.do));
      kept = changes.reduce(applyChange, kept);
    }
    return route.fulfill({ json: kept });
  });
  await page.addInitScript((id) => {
    if (!localStorage.getItem("stamp-book:collections")) localStorage.setItem("stamp-book:collections", JSON.stringify([{ id: "gates", name: "Gates", ids: [id] }]));
  }, andGate.id);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await expect.poll(() => kept.collections.map(({ name }) => name)).toEqual(["Benches", "Gates"]);
  await page.locator("#hud-keep").click();
  const row = page.locator('#hud-keep-in [data-keep="c:benches"]');
  await expect(row).not.toBeChecked();
  await page.locator("#hud-keep-in .keep-list label", { hasText: "Benches" }).click();
  await expect.poll(() => kept.collections[0].ids).toEqual([other.id, andGate.id]);
  await page.keyboard.press("Escape");
  await page.locator("#hud-library-title").click();
  await expect(page.locator('.place-menu [data-place="c:benches"]')).toContainText("2");
  expect(sent[0]).toBe("merge");
  expect(sent.slice(1)).not.toContain("merge");
});

test("two tabs keep each other's favorites and ticks", async ({ page, context }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const second = await context.newPage();
  await second.addInitScript(() => sessionStorage.setItem("e2e-cleared", "1"));
  const other = redstone.find((s) => s.id !== andGate.id)!;
  await openLoaded(second, `/#/redstone/${other.id}`);
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem("schematic-stamp-book")!).favorites as string[]);
  await page.locator("#hud-keep").click();
  await expect.poll(kept).toEqual([andGate.id]);
  // The tab that was opened before that draws again, then adds its own.
  await second.locator('[data-layout="list"]').click();
  await expect.poll(kept).toEqual([andGate.id]);
  await second.locator("#hud-keep").click();
  await expect.poll(kept).toEqual([andGate.id, other.id]);
  await page.keyboard.press("Escape");
  await page.locator('[data-layout="list"]').click();
  await expect.poll(kept).toEqual([andGate.id, other.id]);
});

test("going back to a stamp while the next one loads keeps it in the view", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const other = redstone.find((s) => s.id !== andGate.id)!;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/${other.id}/schematic.schem*`, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest((request) => request.url().includes(`/${other.id}/schematic.schem`));
  await page.evaluate((hash) => (location.hash = hash), `#/redstone/${other.id}`);
  await asked;
  await page.evaluate((hash) => (location.hash = hash), `#/redstone/${andGate.id}`);
  await expect(page.locator("#hud-materials-title")).toHaveText(andGate.name);
  const layers = await page.locator("#hud-slice-list").innerText();
  const arrived = page.waitForResponse((response) => response.url().includes(`/${other.id}/schematic.schem`));
  release();
  await (await arrived).finished();
  await page.waitForTimeout(1500);
  expect(await page.locator("#hud-slice-list").innerText()).toBe(layers);
  await expect(page.locator("#status")).toHaveText("");
});

test("lists that cannot be read are not asked for over and over", async ({ page }) => {
  let asked = 0;
  await page.route(`**/${andGate.id}/materials.json*`, (route) => {
    asked += 1;
    return route.abort();
  });
  await page.goto(`/#/redstone/${andGate.id}`);
  await expect(page.locator("#hud-materials-title")).toHaveText(andGate.name);
  await page.waitForTimeout(2500);
  expect(asked).toBeGreaterThan(0);
  expect(asked).toBeLessThan(10);
});

test("texts of a stamp are checked for changes, pictures are kept a while", async ({ request }) => {
  const at = `/library/redstone/${andGate.id}`;
  expect((await request.get(`${at}/stamp.json`)).headers()["cache-control"]).toBe("no-cache");
  expect((await request.get(`${at}/schematic.schem`)).headers()["cache-control"]).toBe("max-age=300");
});

test("the start page fills the view while no stamp is open, and brings back the last ones", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  const start = page.locator("#start-page");
  await expect(start).toBeVisible();
  await expect(start).not.toContainText("Pick up where you left off");
  await expect(page.locator("#camera-root")).toBeHidden();

  await page.goto(`/#/redstone/${andGate.id}`);
  await expect(page.locator("#hud-materials-title")).toHaveText(andGate.name);
  await expect(start).toBeHidden();
  await page.getByRole("button", { name: /^Start page/ }).click();
  await expect(start).toContainText("Pick up where you left off");
  await expect(start.locator(".start-hero-name")).toHaveText(andGate.name);
  await expect(page.locator("#hud-materials")).toBeHidden();

  // A new visit starts here too, and a reload stays.
  await page.reload();
  await expect(start.locator(".start-hero-name")).toHaveText(andGate.name);
  await start.getByRole("button", { name: "Open", exact: true }).click();
  await expect(start).toBeHidden();
  await expect(page.locator("#hud-materials-title")).toHaveText(andGate.name);
  await expect(page.locator("#hud-library-title")).toHaveText("All stamps");

  await page.keyboard.press("h");
  await start.getByRole("button", { name: "Surprise me" }).click();
  await expect(start).toBeHidden();
  await expect(page.locator("#hud-materials")).toBeVisible();
  expect(errors).toEqual([]);
});

test("on a phone the build and one panel share the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/redstone/${andGate.id}`);
  const world = page.locator("#world");
  const tab = (name: string) => page.locator("#phone-tabs").getByRole("button", { name });
  const height = async () => (await world.boundingBox())!.height;
  await expect(tab("View")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".hud-library")).toBeHidden();
  await expect(page.locator("#hud-materials")).toBeHidden();
  const whole = await height();
  expect(whole).toBeGreaterThan(700);

  await tab("Build").click();
  await expect(page.locator("#hud-materials")).toBeVisible();
  await expect.poll(height).toBeLessThan(whole / 2);
  // Side by side, never one over the other.
  const panel = (await page.locator("#hud-materials").boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual((await height()) - 1);
  await expect(page.locator("#world canvas")).toHaveJSProperty("clientHeight", Math.round(await height()));

  // The panel's own handle, tapped or dragged, gives it the screen, half of it, or puts it away.
  const handle = page.locator("#phone-handle");
  const drag = async (by: number) => {
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + by, { steps: 4 });
    await page.mouse.up();
  };
  await handle.click();
  await expect.poll(height).toBe(0);
  await handle.click();
  await expect.poll(height).toBeGreaterThan(200);
  await drag(-120);
  await expect.poll(height).toBe(0);
  await drag(120);
  await expect.poll(height).toBeGreaterThan(200);
  await drag(120);
  await expect(tab("View")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(height).toBe(whole);

  // Stamps is the gallery itself, and opening a build from it leads to the build.
  await tab("Stamps").click();
  await expect(page.locator(".book-view")).toBeVisible();
  // Its button opens the one just chosen, however soon it is pressed: what is beside the gallery takes a moment.
  const other = page.locator(`.book-tile:not([data-id="${andGate.id}"])`).first();
  await other.click();
  await expect(tab("Stamps")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Open in 3D" }).click();
  await expect(tab("View")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".book-view")).toHaveCount(0);
  expect(page.url()).not.toContain(andGate.id);
  await tab("Home").click();
  await expect(page.locator("#start-page")).toBeVisible();
  await expect(tab("Home")).toHaveAttribute("aria-pressed", "true");
  await expect(tab("View")).toBeDisabled();
  await page.locator(".start-card").first().click();
  await expect(tab("View")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.setViewportSize({ width: 1400, height: 900 });
  await expect(page.locator("#phone-tabs")).toBeHidden();
  await expect(page.locator("#hud-materials")).toBeVisible();
  await expect(page.locator(".hud-library")).toBeVisible();
});

test("a background color set for everything or a tag is behind its pictures everywhere, and can be switched off", async ({ page }) => {
  const errors = watchErrors(page);
  const stamp = (catalog.stamps as Stamp[]).find((s) => s.category === "redstone" && !s.photos && s.tags?.length)!;
  const tag = stamp.tags![0];
  await openLoaded(page, `/#/redstone/${stamp.id}`);
  const tile = page.locator(`#hud-library-grid [data-id="${stamp.id}"]`);
  const filter = () => tile.locator("img").first().evaluate((img) => getComputedStyle(img).filter);
  const swatch = page.locator("#hud-backdrop");
  const picker = page.locator(".backdrop-picker");
  await expect.poll(filter).toMatch(/picture-outline-\d"?\)$/);

  await swatch.click();
  await expect(picker).toContainText("everything else");
  await picker.getByRole("button", { name: "Honey" }).click();
  await expect.poll(filter).toMatch(/picture-outline-\d-honey/);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();

  // A tag says more.
  await page.locator("#hud-search").fill(tag);
  await expect(tile).toBeVisible();
  await swatch.click();
  await expect(picker).toContainText(`“${tag}” tag`);
  await picker.getByRole("button", { name: "Rose" }).click();
  await expect.poll(filter).toMatch(/-rose/);
  await page.keyboard.press("Escape");
  await page.locator("#hud-search").fill("");

  // Kept, and the same in the full-screen book, where its own swatch opens the panel.
  await page.reload();
  await expect.poll(filter).toMatch(/-rose/);
  await page.locator("#hud-book-open").click();
  await expect(page.locator(".page-shot")).toHaveAttribute("data-backdrop", "rose");
  await page.locator(".book-backdrop").click();
  await picker.getByText("Show background colors").click();
  await expect(page.locator(".page-shot")).toHaveAttribute("data-backdrop", "sky");
  await expect(page.locator('.book-tile [data-backdrop]:not([data-backdrop="sky"])')).toHaveCount(0);
  await picker.getByText("Show background colors").click();
  await picker.getByRole("button", { name: `Remove the color of “${tag}” tag` }).click();
  await expect(page.locator(".page-shot")).toHaveAttribute("data-backdrop", "honey");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(page.locator(".book-view")).toBeVisible();
  expect(errors).toEqual([]);
});

test("on a phone choosing a block has the panel to itself, from wherever it was scrolled, and fits above the keyboard", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 402, height: 760 });
  // An iPhone's keyboard covers the page and only tells the visual viewport.
  await page.addInitScript(() => {
    const seen = Object.assign(new EventTarget(), { height: 760, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: seen });
    Object.assign(window, { keyboard: (height: number, offsetTop = 0) => seen.dispatchEvent(Object.assign(seen, { height: 760 - height, offsetTop }) && new Event("resize")) });
  });
  const keyboard = (height: number, top = 0) => page.evaluate(([h, t]) => (window as unknown as { keyboard(h: number, t: number): void }).keyboard(h, t), [height, top]);
  await page.goto(`/#/redstone/${andGate.id}`);
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe(andGate.id);
  await page.locator('[data-pane-tab="build"]').click();
  await page.locator('[data-list="design"]').click();
  const panel = page.locator("#hud-root");
  const top = () => panel.evaluate((el) => el.scrollTop);
  const inPanel = async (selector: string) => {
    const [box, own] = [(await page.locator(selector).first().boundingBox())!, (await panel.boundingBox())!];
    return box.y >= own.y - 1 && box.y + box.height <= own.y + own.height + 1;
  };
  await expect(page.locator("#hud-mix")).toBeVisible();
  await panel.evaluate((el) => el.scrollTo(0, 150));
  const before = await top();
  expect(before).toBeGreaterThan(50);

  await page.locator("[data-design-swap]").first().evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator(".swap-search")).toBeVisible();
  await expect(page.locator("#hud-mix")).toBeHidden();
  expect(await top()).toBe(0);
  // No keyboard until the box is tapped.
  await expect(page.locator(".swap-search")).not.toBeFocused();
  for (const part of [".swap-back", ".swap-search", ".swap-tile"]) await expect.poll(() => inPanel(part)).toBe(true);

  await page.locator(".swap-search").click();
  await keyboard(390, 40);
  await expect.poll(() => panel.boundingBox()).toMatchObject({ y: 40, height: 370 });
  await expect(page.locator(".hud-corner")).toBeHidden();
  await page.locator(".swap-search").fill("cy con");
  for (const part of [".swap-back", ".swap-search", ".swap-tile"]) await expect.poll(() => inPanel(part)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator(".swap-search")).not.toBeFocused();
  await keyboard(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-typing", "");
  await page.locator(".swap-back").click();
  await expect(page.locator("#hud-mix")).toBeVisible();
  await expect.poll(top).toBe(before);
  expect(errors).toEqual([]);
});

test("on a phone a block tapped in the build is the next one to swap, or shows its row", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 402, height: 760 });
  await page.goto("/#/redstone/redstone-brewing-tower");
  await expect.poll(async () => (await snapshot(page).catch(() => null))?.viewingId, { timeout: 20_000 }).toBe("redstone-brewing-tower");
  await page.locator('[data-pane-tab="build"]').click();
  await page.locator('[data-list="design"]').click();
  const panel = page.locator("#hud-root");
  const picked = page.locator("#hud-design-blocks li.picked");
  const own = () => picked.getAttribute("data-design-block");
  /** Taps down the middle of the build until `done`. */
  const tapUntil = async (done: () => Promise<boolean>) => {
    for (let y = 110; y <= 290; y += 12) {
      await page.mouse.click(201, y);
      if (await done()) return;
    }
    throw new Error("No such block under the taps");
  };
  const first = await own();
  await tapUntil(async () => (await own()) !== first);

  // The same block again, with its row scrolled away: it comes back, clear of the tabs above it.
  const clear = async () => {
    const [row, tabs, all] = [(await picked.boundingBox())!, (await page.locator(".list-tabs").boundingBox())!, (await panel.boundingBox())!];
    return row.y >= tabs.y + tabs.height - 1 && row.y + row.height <= all.y + all.height;
  };
  await expect.poll(clear).toBe(true);
  await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  expect(await clear()).toBe(false);
  await tapUntil(async () => clear());

  // While swapping, another block takes over, and Back still leads to the list.
  await picked.locator("[data-design-swap]").click();
  await expect(page.locator(".swap-search")).toBeVisible();
  const before = await page.locator(".swap-head h3").textContent();
  await tapUntil(async () => (await page.locator(".swap-head h3").textContent()) !== before);
  await expect(page.locator(".swap-search")).toBeVisible();
  const [tile, screen] = [(await page.locator(".swap-tile").last().boundingBox())!, (await panel.boundingBox())!];
  expect(tile.x + tile.width).toBeLessThanOrEqual(screen.x + screen.width - 8);
  await page.locator(".swap-back").click();
  await expect(page.locator(".swap-search")).toBeHidden();
  await expect(picked).toBeVisible();
  expect(errors).toEqual([]);
});

test("a wide screen starts with the start page and has none of the phone's buttons", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#start-page .start-card").first()).toBeVisible();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await expect(page.locator("#hud-book-open")).toBeVisible();
  await expect(page.locator(".hud-library .hud-thumb").first()).toBeVisible();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await page.locator("#hud-book-open").click();
  await expect(page.locator(".book-close")).toBeVisible();
  await expect(page.locator(".page-open")).toBeVisible();
  for (const own of await page.locator(".book-only-phone, .page-go, #phone-tabs, #phone-handle").all()) await expect(own).toBeHidden();
  await page.locator(".page-open").click();
  await expect(page.locator(".stamp-nav")).toBeVisible();
  await expect(page.locator(".hud-library")).toBeVisible();
  await expect(page.locator("#hud-materials")).toBeVisible();
});

test("looking down from above never turns the view over, and Reset takes over from a move", async ({ page }) => {
  await page.goto(`/#/redstone/${andGate.id}`);
  type Debug = { __stampDebug: { snapshot(): { camera: number[]; vertices: number } } };
  await expect.poll(() => page.evaluate(() => (window as unknown as Debug).__stampDebug.snapshot().vertices)).toBeGreaterThan(0);
  const camera = () => page.evaluate(() => (window as unknown as Debug).__stampDebug.snapshot().camera);
  const usual = await camera();
  const sides = page.evaluate(async () => {
    const seen: number[] = [];
    const until = performance.now() + 1500;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const [x, , z, tx, , tz] = (window as unknown as Debug).__stampDebug.snapshot().camera;
      seen.push(x - tx + z - tz);
    }
    return Math.min(...seen);
  });
  for (let i = 0; i < 4; i++) await page.keyboard.press("w");
  expect(await sides).toBeGreaterThanOrEqual(-0.02);

  await page.keyboard.press("d");
  await page.keyboard.press("r");
  await expect.poll(async () => (await camera()).every((n, i) => Math.abs(n - usual[i]) < 0.05)).toBe(true);
});

test("every drawn picture of a build has a line around it, and no photo does", async ({ page }) => {
  const drawn = (catalog.stamps as Stamp[]).find((s) => s.category === "redstone" && !s.photos);
  test.skip(!drawn, "needs a stamp without photos");
  await openLoaded(page, `/#/redstone/${drawn!.id}`);
  /** Pictures under `area` whose line does not match what they are, once there are any. */
  const wrong = async (area: string) => {
    await expect(page.locator(`${area} img`).first()).toBeAttached();
    return page.locator(`${area} img`).evaluateAll((all) =>
      (all as HTMLImageElement[])
        .map((img) => [img.getAttribute("src") ?? img.dataset.src ?? "", getComputedStyle(img).filter] as const)
        .filter(([src, filter]) => /\/photo_/.test(src) === /picture-outline/.test(filter)));
  };
  expect(await wrong("#hud-library-grid")).toEqual([]);
  await page.locator('[data-layout="list"]').click();
  expect(await wrong("#hud-library-grid")).toEqual([]);
  await page.locator("#hud-library-title").click();
  expect(await wrong(".place-menu")).toEqual([]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("h");
  await expect(page.locator(".start-big .traced")).toHaveCSS("filter", /picture-outline-3/);
  expect(await wrong("#start-page")).toEqual([]);
});

test("a build's picture flies into the 3D view and back to its tile, and leaves nothing behind", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/#/redstone");
  await expect(page.locator("#start-page")).toBeVisible();
  // What goes on is noted as it happens: a flight takes half a second.
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { flights: string[] }).flights = []);
    new MutationObserver((all) => all.forEach(({ addedNodes }) => addedNodes.forEach((node) => (node as HTMLElement).matches?.(".flight") && seen.push((node as HTMLElement).className)))).observe(document.body, { childList: true });
  });
  const flights = () => page.evaluate(() => (window as unknown as { flights: string[] }).flights.length);
  const over = async () => {
    await expect(page.locator(".flight, .in-flight")).toHaveCount(0);
    await expect(page.locator("html[data-flying]")).toHaveCount(0);
  };
  const tile = page.locator("#hud-library-grid .hud-thumb").first();
  await expect.poll(() => tile.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await tile.click();
  expect(await flights()).toBe(1);
  await expect(page.locator("#start-page")).toBeHidden();
  await page.waitForFunction(() => (window as unknown as { __stampDebug: { snapshot(): { vertices: number } } }).__stampDebug.snapshot().vertices > 0);
  await over();
  await expect(page.locator("#world canvas").first()).toHaveCSS("opacity", "1");
  // Into the book and out again, without choosing another.
  await page.keyboard.press("o");
  // The tile it lands on is the one it set out for: nothing draws the gallery anew meanwhile.
  await page.locator(".book-grid .focus").evaluate((tile) => tile.setAttribute("data-first", ""));
  await expect.poll(flights).toBe(2);
  await over();
  await expect(page.locator(".book-grid .focus[data-first]")).toBeInViewport();
  await expect(page.locator(".book-grid .squared")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(flights).toBe(3);
  // To the viewer the picture goes under the panels, where the build stands; back to its tile it goes over them.
  const under = await page.evaluate(() => (window as unknown as { flights: string[] }).flights.map((name) => name.includes("under")));
  expect(under).toEqual([true, false, true]);
  await expect(page.locator(".book-view")).toHaveCount(0);
  await over();
  // To the start page, where it is the last one opened.
  await page.keyboard.press("h");
  await expect.poll(flights).toBe(4);
  await over();
  // The same one again is still in the view, so it is there as soon as its picture is.
  await page.locator(".start-big").click();
  expect(await flights()).toBe(5);
  await expect(page.locator("#world canvas").first()).toHaveCSS("opacity", "1", { timeout: 2000 });
  await over();
  // Turning around halfway ends where it was asked to.
  await page.evaluate(() => {
    const press = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
    press(".stamp-nav button");
    press(".start-big");
    press(".stamp-nav button");
  });
  await page.waitForTimeout(600);
  await expect(page.locator("#start-page")).toBeVisible();
  await expect(page.locator("#start-page")).toHaveCSS("pointer-events", "auto");
  await over();
  const flown = await flights();
  // With motion turned off nothing flies.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".start-big").click();
  await expect(page.locator("#start-page")).toBeHidden();
  expect(await flights()).toBe(flown);
  expect(errors).toEqual([]);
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

test("while the stamps are on their way, an opening view covers the page, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  let send = () => {};
  const held = new Promise<void>((done) => (send = done));
  await page.route("**/catalog.json", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("#opening")).toBeVisible();
  await expect(page.locator(".camera-toolbar")).toBeAttached();
  await expect(page.locator(".camera-toolbar")).toBeHidden();
  await expect(page.locator("#opening")).toHaveCSS("opacity", "1");
  send();
  await expect(page.locator(".book-view")).toBeVisible();
  await expect(page.locator("#opening")).toHaveCount(0);
  await expect(page.locator("#phone-tabs")).toBeVisible();
});

test("on a phone no two buttons lie on each other, and icons sit in the middle of theirs", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  await page.setViewportSize({ width: 390, height: 760 });
  for (const pane of ["stamps", "build"]) {
    await page.locator(`[data-pane-tab="${pane}"]`).click();
    if (pane === "stamps") await page.locator("[data-to-panel]").click();
    await expect(page.locator(".book-view")).toHaveCount(0);
    const covered = await page.locator("#hud-root button").evaluateAll((all) =>
      all.flatMap((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const [cx, cy] = [x + width / 2, y + height / 2];
        // What is scrolled out of its list is cut off there, not covered.
        const list = button.closest(".hud-library-scroll")?.getBoundingClientRect();
        if (list && (cy < list.top || cy > list.bottom)) return [];
        if (!width || cy < 0 || cy > innerHeight || cx < 0 || cx > innerWidth || getComputedStyle(button).visibility === "hidden") return [];
        const top = document.elementFromPoint(cx, cy)?.closest("button");
        return top && top !== button && !top.contains(button) && top.closest("#hud-root") ? [`${button.className || button.title} under ${top.className || top.title}`] : [];
      }));
    expect(covered).toEqual([]);
  }
  await page.locator('[data-pane-tab="stamps"]').click();
  await page.locator("[data-to-panel]").click();
  for (const layout of ["grid", "list"]) {
    const off = await page.locator(`[data-layout="${layout}"]`).evaluate((button) => {
      const [outer, inner] = [button, button.querySelector("svg")!].map((el) => el.getBoundingClientRect());
      return [outer.x + outer.width / 2 - inner.x - inner.width / 2, outer.y + outer.height / 2 - inner.y - inner.height / 2].map(Math.abs);
    });
    expect(Math.max(...off)).toBeLessThan(0.6);
  }
  // Nothing folds the panel and leaves the screen empty; its tab leads back to the gallery.
  await page.locator("#hud-library-title").dblclick();
  await page.locator(".hud-library .panel-fold").evaluate((fold: HTMLButtonElement) => fold.click());
  await expect(page.locator(".hud-library-scroll")).toBeVisible();
  await expect(page.locator(".hud-library")).not.toHaveClass(/collapsed/);
  await page.locator('[data-pane-tab="stamps"]').click();
  await expect(page.locator(".book-view")).toHaveCount(1);
  await expect(page.locator(".book-view")).toBeVisible();
});

test("the bars cast a shadow on the stamps only while some lie beneath them", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/#/redstone");
  const list = page.locator(".book-pages");
  const shadows = () => list.evaluate((el) => ["::before", "::after"].map((edge) => Number(getComputedStyle(el, edge).opacity)));
  await expect.poll(shadows).toEqual([0, 1]);
  await list.evaluate((el) => el.scrollTo(0, 120));
  await expect.poll(shadows).toEqual([1, 1]);
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(shadows).toEqual([1, 0]);
  // The view chosen is marked inside the frame around the two.
  await page.locator("[data-to-panel]").click();
  await expect(page.locator(".book-view")).toHaveCount(0);
  await page.locator('[data-layout="list"]').click();
  const [frame, chosen] = await page.locator('[data-layout="list"]').evaluate((button) => [button.parentElement!, button].map((el) => el.getBoundingClientRect().right));
  expect(chosen).toBeLessThan(frame);
});

test("a book that cannot open says so", async ({ page }) => {
  await page.route("**/catalog.json", (route) => route.fulfill({ body: "not a list" }));
  await page.goto("/");
  await expect(page.locator("#status")).toHaveText(/could not open/);
  await expect(page.locator("#opening")).toHaveCount(0);
});

test("start page: a missing picture gives way to another of the build, and on a phone nothing lies over what is scrolled", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.route(/\/cover_\d\.webp/, (route) => route.fulfill({ json: {} }));
  await page.goto("/");
  await page.locator('[data-pane-tab="home"]').click();
  const drawn = page.locator("#start-page .traced").first();
  test.skip(!(await drawn.count().then((n) => n || page.waitForSelector("#start-page .start-card").then(() => drawn.count()))), "needs a drawn picture on the page");
  await drawn.scrollIntoViewIfNeeded();
  await expect.poll(() => drawn.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(drawn).toHaveAttribute("src", /preview_0\.png$/);
  await page.locator("#start-page").evaluate((el) => el.scrollTo(0, 200));
  await expect(page.locator(".hud-corner")).toHaveCSS("opacity", "0");
  await page.locator("#start-page").evaluate((el) => el.scrollTo(0, 0));
  await expect(page.locator(".hud-corner")).toHaveCSS("opacity", "1");
});

/** On a phone or a small tablet: nothing past the edge, nothing a finger cannot hit, nothing under something else. */
const unfit = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) problems.push(`the page is ${document.documentElement.scrollWidth} wide`);
    // The topmost layer counts; what a dialog or the full-screen book covers does not.
    const top = document.querySelector(".book-view") ?? (document.documentElement.hasAttribute("data-start") && document.documentElement.dataset.pane === "view" ? document.querySelector("#start-page")! : document.body);
    const start = document.querySelector("#start-page");
    for (const button of top.querySelectorAll<HTMLElement>("button, select, input")) {
      const box = button.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      if (!box.width || y < 0 || y > innerHeight || !button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (top !== start && start?.contains(button)) continue;
      const name = button.id || button.getAttribute("aria-label") || button.textContent!.trim();
      if (Math.min(box.width, box.height) < 26) problems.push(`${name} is ${Math.round(box.width)}×${Math.round(box.height)}`);
      // Lists that scroll cut off what lies past their edges.
      let cut = false;
      for (let up = button.parentElement; up; up = up.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(up);
        const edge = up.getBoundingClientRect();
        if (/auto|scroll/.test(overflowY) && (y < edge.top + up.clientTop || y > edge.bottom)) cut = true;
        if (/auto|scroll/.test(overflowX) && up.scrollWidth > up.clientWidth + 1) cut = true;
      }
      if (cut) continue;
      if (box.left < -1 || box.right > innerWidth + 1) problems.push(`${name} runs off the side`);
      if ((button as HTMLButtonElement).disabled) continue;
      const over = document.elementFromPoint(x, y)?.closest("button, select, input");
      if (over && over !== button && !over.contains(button) && !over.closest(".list-tabs, .panel-foot")) problems.push(`${name} is under ${over.id || over.getAttribute("aria-label") || over.textContent!.trim()}`);
    }
    return problems;
  });

for (const [device, width, height] of [["a very small phone", 320, 568], ["a phone", 390, 760], ["a phone on its side", 740, 360], ["a small tablet", 768, 1024]] as const) {
  test(`everything fits on ${device}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: true, isMobile: true });
    // A window of its own, which the answers above do not reach. With a favorite, as the start page has more on it then.
    await context.route("**/import/kept", (route) => route.fulfill({ json: { favorites: [andGate.id], collections: [] } }));
    const page = await context.newPage();
    const errors = watchErrors(page);
    const pane = (name: string) => page.locator(`[data-pane-tab="${name}"]`).click();
    const fits = async (where: string) => expect.poll(() => unfit(page), { message: where }).toEqual([]);
    await page.goto("/");
    await expect(page.locator(".book-tile").first()).toBeVisible();
    await fits("every stamp");
    await pane("home");
    await expect(page.locator("#start-page [data-favorites]")).toBeVisible();
    await fits("start page");
    await pane("stamps");
    await page.locator("[data-to-panel]").click();
    await expect(page.locator(".book-view")).toHaveCount(0);
    await fits("stamps panel");
    await pane("stamps");
    await expect(page.locator(".book-tile").first()).toBeVisible();
    await fits("stamps as pictures");
    // The stamps get at least a third of the screen, and the way into 3D is in sight.
    expect((await page.locator(".book-pages").boundingBox())!.height).toBeGreaterThan(height / 3);
    await expect(page.locator(".page-go")).toBeInViewport({ ratio: 1 });
    await page.locator('[data-book-layout="list"]').click();
    await fits("stamps as a list");
    await page.goto(`/#/redstone/${andGate.id}`);
    await page.reload();
    await expect(page.locator("#hud-visible-list li").first()).toBeAttached();
    await pane("view");
    await fits("the build");
    await pane("build");
    await fits("the build's panel");
    // One finger gets from the name to the last block, with the tabs in reach, and hides no layer or block on its way.
    const scrolled = () => page.locator("#hud-root").evaluate((el) => el.scrollTop);
    const swipe = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      const touch = await context.newCDPSession(page);
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - i * 12 }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await swipe(page.locator("#hud-slice-list .hud-slice").first());
    if (await page.locator("#hud-root").evaluate((el) => el.scrollHeight > el.clientHeight + 20)) await expect.poll(scrolled).toBeGreaterThan(5);
    await expect(page.locator(".hud-slice.hidden, #hud-visible-list li.off")).toHaveCount(0);
    await page.locator("#hud-root").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(page.locator("#hud-visible-list li").last()).toBeInViewport();
    await expect(page.locator(".list-tabs")).toBeInViewport();
    for (const list of ["design", "settings", "shopping"]) {
      const tab = page.locator(`.list-tabs [data-list="${list}"]`);
      if (!(await tab.isVisible())) continue;
      await tab.click();
      await fits(`the ${list} tab`);
    }
    // An iPhone zooms in on a box with smaller letters, and on a double tap.
    const zooms = await page.evaluate(() => [
      ...[...document.querySelectorAll<HTMLElement>("input:not([type=range], [type=checkbox], [type=file]), select, textarea")].filter((box) => parseFloat(getComputedStyle(box).fontSize) < 16),
      ...[...document.querySelectorAll<HTMLElement>("button")].filter((button) => getComputedStyle(button).touchAction === "auto"),
    ].map((el) => el.id || el.className || el.textContent));
    expect(zooms).toEqual([]);
    await pane("view");
    await page.waitForTimeout(500);
    await page.locator('[data-pane-tab="build"]').dblclick();
    await expect(page.locator("#hud-materials")).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
}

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

/** A schematic of one barrel. */
function barrelSchem(): Buffer {
  const text = (value: string) => Buffer.concat([Buffer.from([value.length >> 8, value.length & 255]), Buffer.from(value)]);
  const named = (type: number, name: string, value: Buffer) => Buffer.concat([Buffer.from([type]), text(name), value]);
  const end = Buffer.from([0]);
  const one = Buffer.from([0, 1]);
  return gzipSync(Buffer.concat([
    named(10, "", Buffer.alloc(0)),
    ...["Width", "Height", "Length"].map((name) => named(2, name, one)),
    named(3, "PaletteMax", Buffer.from([0, 0, 0, 1])),
    named(10, "Palette", Buffer.concat([named(3, "minecraft:barrel[facing=south,open=false]", Buffer.alloc(4)), end])),
    named(7, "BlockData", Buffer.from([0, 0, 0, 1, 0])),
    end,
  ]));
}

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

test("library file: the whole library is saved as one file and opened again, from home and the gallery", async ({ page }) => {
  const errors = watchErrors(page);
  const asked: Record<string, unknown>[] = [];
  let status: Record<string, unknown> = { state: "idle" };
  let sent = 0;
  await page.route("**/import/library", (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      sent += 1;
      return route.fulfill({ json: {} });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      asked.push(body);
      status = {
        save: { state: "saved", file: "Stamp library 2027-01-01.stampbook", size: 251_584_834, stamps: 12, made: "2027-01-01", pictures: true },
        check: { state: "checked", stamps: 12, made: "2027-01-01", missing: 2, new: 2, changed: 1, onlyHere: 3, keptDiffers: true, keptMissing: true },
        bring: { state: "done", same: true, added: 2, changed: 1, removed: 3, backup: "before-library-file", mine: { "stamp-book:palettes": '[{"name":"Theirs","blocks":[]}]' } },
        forget: { state: "idle" },
      }[body.do as string]!;
    }
    return route.fulfill({ json: status });
  });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("stamp-book:palettes", '[{"name":"Mine","blocks":[]}]'));
  const panel = page.locator(".library-file");
  await page.locator("#start-page [data-library-file]").click();
  await panel.locator("[data-library-pictures]").check();
  await panel.locator('[data-library="save"]').click();
  await expect(panel).toContainText("12 stamps, 252 MB, with pictures");
  expect(asked[0]).toEqual({ do: "save", pictures: true, mine: { "stamp-book:palettes": '[{"name":"Mine","blocks":[]}]' } });
  await expect(panel.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/import/library/Stamp%20library%202027-01-01.stampbook");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  await openLoaded(page, `/#/all/${andGate.id}`);
  await page.keyboard.press("o");
  await page.locator(".book-view [data-library-file]").click();
  await panel.locator("input[type=file]").setInputFiles({ name: "all.stampbook", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(panel.locator('[data-library="add"]')).toContainText("2 stamps added");
  await expect(panel.locator('[data-library="same"]')).toContainText("2 stamps added, 1 stamp changed, 3 stamps taken out");
  expect(sent).toBe(1);
  await panel.locator('[data-library="same"]').click();
  await expect(panel).toContainText("2 stamps added, 1 stamp changed, 3 stamps taken out.");
  expect(asked.at(-1)).toEqual({ do: "bring", how: "same" });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("stamp-book:palettes")!).map(({ name }: { name: string }) => name))).toEqual(["Mine", "Theirs"]);
  expect(errors).toEqual([]);
});
