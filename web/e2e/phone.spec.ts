/** On a phone and a small tablet. */
import { expect, test, type Locator } from "@playwright/test";
import { andGate, answerForEveryTest, built, NO_LIBRARY, openLoaded, snapshot, unfit, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
