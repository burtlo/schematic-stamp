/** Finding stamps: the Stamps panel, search, tags, Favorites, collections, the start page and the address. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { type Stamp } from "../src/book/catalog";
import { filterStamps } from "../src/book/libraryList";
import { onePerShape } from "../src/book/shapes";
import { applyChange, type Kept, type KeptChange } from "../src/book/kept";
import { andGate, answerForEveryTest, builds, built, catalog, count, NO_LIBRARY, openLoaded, redstone, reload, snapshot, watchErrors, web } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
