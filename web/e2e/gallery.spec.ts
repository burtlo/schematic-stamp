/** The gallery (the book, full screen): its tiles, its page about a build, and the way between it and the 3D view. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { type Stamp } from "../src/book/stampBook";
import { andGate, answerForEveryTest, builds, built, catalog, NO_LIBRARY, onlyCircuits, openLoaded, redstone, reload, snapshot, watchErrors, web } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
