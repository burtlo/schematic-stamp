import { defineConfig, devices } from "@playwright/test";

/** Another port tests this copy of the viewer while a different one has 5174. */
const port = Number(process.env.STAMP_PORT ?? 5174);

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
