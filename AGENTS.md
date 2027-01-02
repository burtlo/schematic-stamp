# AGENTS.md

**Schematic Stamp**: a Python pipeline (`tools/`) that turns Minecraft schematics into a library of "stamps", and the
**Stamp Book** (`web/`), a Three.js + TypeScript + Vite viewer for browsing them. `mod/`, `photo/` and
`buildprint-voice/` are Fabric mods. The README describes the features; this file is how to work on the code.

## Commands

Run these from the repository root.

```bash
npm run stamp -- doctor      # is the setup complete, and is a build due?
npm run stamp -- build       # previews, thumbnails, catalog, web assets (hours for a large library)
npm run dev                  # the Stamp Book at http://localhost:5174 (viewer.port in stamp.config.json)
npm test                     # Python tests, then the web unit tests
npm run build                # type check, then build the viewer
npm run e2e                  # browser tests; need a built library and the viewer's port free or running
npm run stamp -- check       # redstone lint, Python tests, web tests
```

Python runs through `node scripts/python.mjs`, which uses `.venv` when there is one.

## Before you say a change works

1. `npm run build` and `npm test` pass. Pull requests run both (`.github/workflows/checks.yml`).
2. For anything seen in the viewer, run the browser tests, and look at the screen you changed. They are not run on
   pull requests, because they need a built library.
3. A change to how the page moves or draws is measured in Safari or Playwright's WebKit as well as Chrome. WebKit is
   slower at layout and at SVG filters, and has been the one that shows a problem.

## Things that will trip you up

- **Generated files are not in Git**: `library/`, `build/`, `guides/`, `web/public/catalog.json`,
  `web/public/mc-assets/`. Change the tool that writes them and build again. An empty viewer usually means no build.
- **Unit tests** are every `web/src/**/*.test.ts`, run by Node with no DOM. Keep what is tested in modules that need
  no document, beside the file they test. Python tests are `tools/test_*.py`.
- **Tests that need the game** (its jar, a headless server, a built library) skip themselves where it is missing.
  A test that fails only on your machine may be reading your own game files.
- **Browser tests are written for every platform**: `ControlOrMeta+a`, not `Control+a`; compare positions by what
  is seen, not by font metrics. Each test gives its own answers for the server's `/import/...` requests, so none
  writes to the real library; a new request that writes needs the same.
- **The gallery stays in the page when closed**, hidden, as `.book-kept` instead of `.book-view`. Look for gallery
  elements under `.book-view`, or a closed gallery's are found too.
- **A build is read and drawn on a worker** (`web/src/schem/build.worker.ts`). What it needs is sent to it: only
  `empty` and `states` of the block assets. If `buildSchematicMesh` starts reading anything else from them, send
  that too (`web/src/viewer/buildWorker.ts`).
- **Hot files.** `web/src/book/stampBook.ts`, `web/src/main.ts` and `web/src/styles.css` are large and change in
  most pull requests. Put new code in a module of its own with a `mount…` function, as `bookView.ts` and
  `tagEditor.ts` do, and merge `main` often.
- **Browser tests are one file for each part of the book** in `web/e2e/` (`library`, `viewer`, `lists`, `design`,
  `gallery`, `sharing`, `text`, `layout`, `phone`, `house`), with what they share in `helpers.ts`. A new test goes in
  the file for its part; a new file starts with the same two lines as the others (`test.skip` and `test.beforeEach`).
  One part alone: `npm run e2e -- gallery`.
- **Names and licences.** Schematics made by others are not in the repository; `import/sources.json` says where each
  comes from. Block textures are read from the user's own game jar and never distributed.

## Conventions

- Comments and commit messages are plain sentences that say what and why. No section-heading comments.
- One pull request per change, squash-merged; its title becomes the commit on `main`.
- Work on a branch, never on `main`.

## Docs

`docs/pipeline.md` (each build step and what it reads and writes), `docs/decisions.md` (why things are as they are),
`docs/local-viewer.md` (importing your own schematics), `docs/circuit-tests.md`, `docs/build-steps.md`.
