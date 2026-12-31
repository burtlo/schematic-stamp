import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { bookLabel } from "./bookLabel.server";

/** The port of this folder's own book, so that its tests never run against another one. */
const port = Number(process.env.STAMP_PORT ?? bookLabel(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")).port ?? 5174);

/** Browser tests for the stamp book. They need a built library: npm run stamp -- build. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices["Desktop Chrome"],
    viewport: { width: 1400, height: 900 },
    // Scroll bars are hidden by default; a test checks where they sit.
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
