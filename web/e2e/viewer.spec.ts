/** The 3D view: what it draws, holding a block, layers, what is hidden, rulers, the light and the camera. */
import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { andGate, answerForEveryTest, built, catalog, NO_LIBRARY, openLoaded, redstone, reload, snapshot, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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

test("pretty: its settings are behind the button, change the view while the panel stays open, and are kept", async ({ page }) => {
  const errors = watchErrors(page);
  await openLoaded(page, `/#/redstone/${andGate.id}`);
  const more = page.locator("[data-pretty-more]");
  const panel = page.locator(".pretty-panel");
  await expect(more).toBeHidden();
  await page.keyboard.press("p");
  const picture = async () => {
    await page.mouse.move(700, 880);
    await page.waitForTimeout(700);
    return (await page.locator("#world canvas").screenshot({ style: "#hud-root, #camera-root, .pretty-panel { visibility: hidden !important; }" })).toString("base64");
  };
  const made = await picture();
  await more.click();
  await expect(panel).toBeVisible();
  await expect(panel.locator(".pretty-reset")).toBeDisabled();
  await panel.locator('[data-amount="haze"]').fill("2");
  await panel.locator('[data-amount="contact"]').fill("0");
  await expect(panel.locator("label", { has: page.locator('[data-amount="contact"]') }).locator("output")).toHaveText("Off");
  // Turning the build doesn't close it.
  await page.locator("#world canvas").click({ position: { x: 700, y: 820 } });
  await expect(panel).toBeVisible();
  const changed = await picture();
  expect(changed).not.toBe(made);
  await panel.locator(".pretty-reset").click();
  await expect(panel.locator('[data-amount="haze"]')).toHaveValue("1");
  expect(await picture()).toBe(made);
  await panel.locator('[data-amount="haze"]').fill("2");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await reload(page);
  await more.click();
  await expect(panel.locator('[data-amount="haze"]')).toHaveValue("2");
  await page.keyboard.press("p");
  await expect(panel).toBeHidden();
  await expect(more).toBeHidden();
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
