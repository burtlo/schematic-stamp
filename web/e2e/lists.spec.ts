/** The lists beside the view: blocks and raw resources, the Block panel, Block setup and builds made in steps. */
import { expect, test, type Locator } from "@playwright/test";
import { andGate, answerForEveryTest, built, catalog, NO_LIBRARY, openLoaded, redstone, reload, snapshot, watchErrors, withSettings } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
