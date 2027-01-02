/** Text typed over in place: a stamp's name, its description and its setup notes. */
import { expect, test } from "@playwright/test";
import { andGate, answerForEveryTest, built, NO_LIBRARY, openLoaded, snapshot, watchErrors } from "./helpers";

test.skip(!built, NO_LIBRARY);
test.beforeEach(answerForEveryTest);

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
