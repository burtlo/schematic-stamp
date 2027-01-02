import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";
import { bookLabel } from "./bookLabel.server";

/** The port of this folder's own book, so that its tests never run against another one. */
const port = Number(process.env.STAMP_PORT ?? bookLabel(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")).port ?? 5174);

/**
 * The 3D view is drawn by the graphics card: drawn by the processor, a few tests at once take all of it and time out.
 * STAMP_GL=software draws without a card.
 */
const drawing = process.env.STAMP_GL === "software" ? "swiftshader" : ({ win32: "d3d11", darwin: "metal" } as Record<string, string>)[process.platform] ?? "swiftshader";
const software = drawing === "swiftshader";

/** Tests at once. More than six are no faster. */
const workers = Number(process.env.STAMP_WORKERS) || (software ? 3 : Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2))));

/** Playwright's own browser where it is installed (npx playwright install chromium), else the Chrome on this computer. */
const channel = fs.existsSync(chromium.executablePath()) ? undefined : "chrome";

/** Browser tests for the stamp book. They need a built library: npm run stamp -- build. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers,
  timeout: 30_000,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices["Desktop Chrome"],
    viewport: { width: 1400, height: 900 },
    channel,
    // Scroll bars are hidden by default; a test checks where they sit.
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"], args: [`--use-angle=${drawing}`, software ? "--enable-unsafe-swiftshader" : "--ignore-gpu-blocklist"] },
  },
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    // Nothing is imported while the tests run.
    env: { STAMP_NO_WATCH: "1" },
    timeout: 60_000,
  },
});
