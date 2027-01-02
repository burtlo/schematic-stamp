/**
 * What the browser tests share: the built library they read, the answers every test starts with, and ways to open
 * a stamp and look at the view. The tests themselves are in the files beside this one, one for each part of the book.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { expect, type Page, type BrowserContext } from "@playwright/test";
import { type Stamp } from "../src/book/stampBook";
import { onePerShape } from "../src/book/shapes";

export const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const built = ["public/catalog.json", "public/mc-assets/states.json", "public/mc-assets/atlas.png"].every((f) =>
  fs.existsSync(path.join(web, f)),
);

export type Catalog = { stamps: { id: string; category: string; name: string }[] };

export const catalog: Catalog = built ? JSON.parse(fs.readFileSync(path.join(web, "public/catalog.json"), "utf8")) : { stamps: [] };

export const redstone = catalog.stamps.filter((s) => s.category === "redstone");

export const andGate = redstone.find((s) => s.id === "redstone-and-gate") ?? redstone[0];

export const withSettings = redstone.find((s) => s.id === "redstone-brewer-chest") ?? redstone.find((s) => s.id === "redstone-clock-face-12") ?? andGate;

export const builds = onePerShape(catalog.stamps as Stamp[]).length;

/** A library of the circuits alone, for tests that count what is there. */
export const onlyCircuits = (page: Page) => page.route("**/catalog.json*", (route) => route.fulfill({ json: { ...catalog, stamps: redstone } }));

export const count = async (page: Page) => Number((await page.locator("#hud-library-count").innerText()).replace(/\D/g, ""));

/** Fails the test on any page error or console error. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/WebSocket|favicon|\.circuit\.json/.test(`${m.text()} ${m.location().url}`)) errors.push(m.text());
  });
  return errors;
}

export type Snapshot = { viewingId: string; vertices: number; hiddenBlocks: string[]; outlined: number; volume: [number, number, number] | null; slices: { axis: string; count: number; hidden: number[] } };

export const snapshot = (page: Page) =>
  page.evaluate(() => (window as unknown as { __stampDebug: { snapshot(): Snapshot } }).__stampDebug.snapshot());

export async function openLoaded(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("#status:not([data-busy])")).toHaveText("", { timeout: 20_000 });
  await expect(page.locator("#hud-slice-list .hud-slice").first()).toBeVisible({ timeout: 20_000 });
}

/** Reloads and waits for the stamps panel, so the checks after it don't spend their own time on the page load. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
  await expect(page.locator("#hud-library-title")).toBeAttached({ timeout: 20_000 });
}

/** Swap the first solid block of the open stamp, leaving Swap mode on. */
export async function swapSolid(page: Page, query: string): Promise<void> {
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

/** On a phone or a small tablet: nothing past the edge, nothing a finger cannot hit, nothing under something else. */
export const unfit = (page: Page) =>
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

/** A schematic of one barrel. */
export function barrelSchem(): Buffer {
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

/** What every test starts from. Each file hands this to `test.beforeEach`. */
export async function answerForEveryTest({ page, context }: { page: Page; context: BrowserContext }): Promise<void> {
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
}

/** Why the tests are skipped where nothing is built. */
export const NO_LIBRARY = "No built library: run npm run stamp -- import, then npm run stamp -- build";
