/** How the page is laid out on a wide screen: scroll bars, the corner, the toolbar, button names and shadows. */
import { expect, test } from "@playwright/test";
import { andGate, answerForEveryTest, built, NO_LIBRARY, openLoaded, reload, withSettings } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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

test("dropdowns: the arrow has as much room as the text", async ({ page }) => {
  await openLoaded(page, `/#/redstone/${withSettings.id}`);
  const room = (list: string) => page.locator(list).evaluate((el) => [getComputedStyle(el).appearance, parseFloat(getComputedStyle(el).paddingRight)]);
  await expect.poll(() => room("#hud-sort")).toEqual(["none", 28]);
  await page.locator("#hud-book-open").click();
  expect((await room(".book-sort"))[0]).toBe("none");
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
