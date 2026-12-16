import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { benchDebugger } from "./bench.server";
import { importStamps } from "./import.server";

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, "..");
const library = path.resolve(repo, "library");
/** Generated files (previews, thumbnails, materials.json) live apart from the sources. */
const built = path.resolve(repo, "build", "library");

/** The generated copy wins; sources (schematic.schem, stamp.json) stay in library/. */
function libraryFile(rel: string): string | null {
  for (const base of [built, library]) {
    const file = path.resolve(base, rel);
    if (file.startsWith(base) && fs.existsSync(file) && !fs.statSync(file).isDirectory()) return file;
  }
  return null;
}

function serveLibrary(): Plugin {
  return {
    name: "serve-library",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/library/")) {
          next();
          return;
        }
        const rel = decodeURIComponent(req.url.slice("/library/".length).split("?")[0]);
        const file = libraryFile(rel);
        if (!file) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        const ext = path.extname(file).toLowerCase();
        const types: Record<string, string> = {
          ".png": "image/png",
          ".webp": "image/webp",
          ".json": "application/json",
          ".schem": "application/octet-stream",
        };
        // Revalidate cheaply so tab switches don't re-download thousands of images.
        const etag = `"${fs.statSync(file).mtimeMs.toString(36)}"`;
        res.setHeader("Cache-Control", "max-age=300");
        res.setHeader("ETag", etag);
        if (req.headers["if-none-match"] === etag) {
          res.statusCode = 304;
          res.end();
          return;
        }
        res.setHeader("Content-Type", types[ext] ?? "application/octet-stream");
        fs.createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  root,
  publicDir: "public",
  server: {
    port: 5174,
    fs: { allow: [root, repo] },
  },
  plugins: [serveLibrary(), importStamps(repo), benchDebugger(repo)],
});
