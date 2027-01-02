import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { bookLabel, showBookLabel } from "./bookLabel.server";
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
    if (file.startsWith(base + path.sep) && fs.existsSync(file) && !fs.statSync(file).isDirectory()) return file;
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
        // Revalidate cheaply so tab switches don't re-download thousands of images. Texts can be edited, so those are always checked.
        const etag = `"${fs.statSync(file).mtimeMs.toString(36)}"`;
        res.setHeader("Cache-Control", ext === ".json" ? "no-cache" : "max-age=300");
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

/** The lists of a large library are megabytes of text: sent zipped, about a tenth of that, for a phone on the same network. */
function zipLists(): Plugin {
  const zipped = new Map<string, { etag: string; body: Buffer }>();
  return {
    name: "zip-lists",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = /^\/(catalog|blocks)\.json(?:\?|$)/.exec(req.url ?? "")?.[1];
        const file = path.join(root, "public", `${name}.json`);
        if (!name || req.method !== "GET" || !/\bgzip\b/.test(String(req.headers["accept-encoding"])) || !fs.existsSync(file)) return next();
        const { mtimeMs, size } = fs.statSync(file);
        const etag = `"${mtimeMs.toString(36)}-${size.toString(36)}"`;
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("ETag", etag);
        if (req.headers["if-none-match"] === etag) {
          res.statusCode = 304;
          return res.end();
        }
        if (zipped.get(name)?.etag !== etag) zipped.set(name, { etag, body: zlib.gzipSync(fs.readFileSync(file)) });
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Content-Encoding", "gzip");
        res.end(zipped.get(name)!.body);
      });
    },
  };
}

/** The models of a build's blocks in one answer: asked for one by one, a large build waits on over a hundred requests. */
function modelsTogether(): Plugin {
  const assets = path.resolve(root, "public", "mc-assets");
  /** Each file as it was read, or null for a block without one; kept until the models are exported again. */
  const read = new Map<string, string | null>();
  const text = (name: string): string | null => {
    if (!read.has(name)) {
      const file = path.join(assets, "blocks", `${name}.json`);
      read.set(name, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
    }
    return read.get(name)!;
  };
  return {
    name: "models-together",
    configureServer(server) {
      // The exporter writes states.json last, after every block's file.
      const exported = path.join(assets, "states.json");
      const forget = (file: string) => {
        if (path.resolve(file) === exported) read.clear();
      };
      server.watcher.add(exported);
      server.watcher.on("change", forget);
      server.watcher.on("add", forget);
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" || !req.url?.startsWith("/mc-assets/models?")) return next();
        const names = (new URL(req.url, "http://book").searchParams.get("blocks") ?? "").split(",").filter((name) => /^[a-z0-9_.-]+$/.test(name));
        // Each file as it is written, so nothing is read into objects and written out again.
        const body = `{${names.map((name) => `${JSON.stringify(name)}:${text(name) ?? "null"}`).join(",")}}`;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-cache");
        if (!/\bgzip\b/.test(String(req.headers["accept-encoding"]))) return res.end(body);
        res.setHeader("Content-Encoding", "gzip");
        res.end(zlib.gzipSync(body, { level: 1 }));
      });
    },
  };
}

/** Tell open pages when the block models or the item pictures are exported again, so they redraw without a reload. */
function announceExports(): Plugin {
  return {
    name: "announce-exports",
    configureServer(server) {
      const assets = path.resolve(root, "public", "mc-assets");
      const events = new Map([
        [path.join(assets, "states.json"), "stamp:block-models"],
        [path.join(assets, "items.json"), "stamp:items"],
      ]);
      const timers = new Map<string, ReturnType<typeof setTimeout>>();
      const onWrite = (file: string) => {
        const event = events.get(path.resolve(file));
        if (!event) return;
        clearTimeout(timers.get(event));
        timers.set(event, setTimeout(() => server.ws.send({ type: "custom", event }), 1000));
      };
      server.watcher.add([...events.keys()]);
      server.watcher.on("change", onWrite);
      server.watcher.on("add", onWrite);
    },
  };
}

const label = bookLabel(repo);

export default defineConfig({
  root,
  publicDir: "public",
  server: {
    port: label.port ?? 5174,
    // A port that was chosen is kept or not used at all: on another one, this would be taken for a different book.
    strictPort: label.port !== null,
    fs: { allow: [root, repo] },
  },
  plugins: [showBookLabel(label), serveLibrary(), zipLists(), modelsTogether(), announceExports(), importStamps(repo)],
});
