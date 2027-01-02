/** In and out of the book: import, sharing, the library file and putting a stamp in the game. */
import { expect, test } from "@playwright/test";
import { andGate, answerForEveryTest, built, NO_LIBRARY, openLoaded, snapshot, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
