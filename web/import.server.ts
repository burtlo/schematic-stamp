import { spawn, type ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Plugin, ViteDevServer } from "vite";
import { KeptFile } from "./kept.server";

/** The Python that runs the tools: STAMP_PYTHON, else stamp.config.json "python", else the repo's .venv, else python. */
function python(repo: string): string {
  if (process.env.STAMP_PYTHON) return process.env.STAMP_PYTHON;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(repo, "stamp.config.json"), "utf8"));
    if (typeof config.python === "string") return config.python;
  } catch {
    // No config file.
  }
  const venv = path.join(repo, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return fs.existsSync(venv) ? venv : "python";
}

function readBody(req: NodeJS.ReadableStream, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) reject(new Error("Upload too large"));
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

type Reply = { status: number; json: string };

/** Run a tool whose last line of output is JSON. */
function runTool(repo: string, args: string[], body?: Buffer): Promise<Reply> {
  return new Promise((resolve) => {
    const child = spawn(python(repo), args, { cwd: repo, env: { ...process.env, PYTHONUTF8: "1" } });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ status: 500, json: JSON.stringify({ error: `Could not start Python: ${e.message}` }) }));
    child.on("close", (code) => {
      const json = out.split(/\r?\n/).filter((line) => line.startsWith("{")).pop();
      if (json) {
        resolve({ status: code ? 400 : 200, json });
        return;
      }
      fs.mkdirSync(path.join(repo, "build"), { recursive: true });
      fs.writeFileSync(path.join(repo, "build", "import-error.log"), out + err);
      resolve({ status: 500, json: JSON.stringify({ error: "Import failed. See build/import-error.log." }) });
    });
    child.stdin.end(body ?? Buffer.alloc(0));
  });
}

/** The inbox folder, as tools/watch_stamps.py works it out. */
function whereInbox(repo: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(python(repo), [path.join(repo, "tools", "watch_stamps.py"), "--where"], { cwd: repo });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(path.join(repo, "import", "inbox")));
    child.on("close", () => resolve(out.trim() || path.join(repo, "import", "inbox")));
  });
}

/** Longer than this without a word, and the work is over (the tool says something every few seconds). */
const SILENT = 30;
const MAX_LIBRARY = 32 * 1024 ** 3;

/** The whole library as one file; the work itself is done by tools/library_file.py, in a process of its own. */
async function libraryFile(repo: string, req: IncomingMessage, res: ServerResponse, name: string, send: (res: ServerResponse, status: number, json: string) => void): Promise<void> {
  const state = path.join(repo, "build", "library-file");
  if (req.method === "GET" && name) {
    const file = decodeURIComponent(name);
    const from = path.join(state, file);
    if (!/^Stamp library [\d-]+\.stampbook$/.test(file) || !fs.existsSync(from)) return send(res, 404, JSON.stringify({ error: "That file is not there any more. Make it again." }));
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", fs.statSync(from).size);
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    await pipeline(fs.createReadStream(from), res).catch(() => undefined);
    return;
  }
  if (req.method === "GET") {
    let status: Record<string, unknown> = { state: "idle" };
    try {
      status = JSON.parse(fs.readFileSync(path.join(state, "status.json"), "utf8"));
    } catch {
      // Nothing was ever asked.
    }
    if (["working", "drawing"].includes(String(status.state)) && Date.now() / 1000 - Number(status.time) > SILENT) status = { state: "stopped" };
    return send(res, 200, JSON.stringify(status));
  }
  if (req.headers["x-stamp-import"] !== "1" || req.headers.origin !== `http://${req.headers.host ?? ""}`) return send(res, 403, JSON.stringify({ error: "Forbidden" }));
  try {
    if (req.method === "POST") {
      const reply = await runTool(repo, [path.join(repo, "tools", "library_file.py"), "--web"], await readBody(req, 64 * 1024 ** 2));
      return send(res, reply.status, reply.json);
    }
    if (req.method !== "PUT") return send(res, 405, JSON.stringify({ error: "Forbidden" }));
    if (Number(req.headers["content-length"] ?? Infinity) > MAX_LIBRARY) return send(res, 413, JSON.stringify({ error: "This file is too large to be a library." }));
    fs.mkdirSync(state, { recursive: true });
    const part = path.join(state, `incoming-${process.pid}-${Date.now()}.part`);
    try {
      await pipeline(req, fs.createWriteStream(part));
      fs.renameSync(part, path.join(state, "incoming.stampbook"));
    } finally {
      fs.rmSync(part, { force: true });
    }
    send(res, 200, "{}");
  } catch (error) {
    if (!res.destroyed) send(res, 400, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
  }
}

/**
 * Imports for the dev viewer, matching tools/open_viewer.py:
 * - GET /import/info?category=NAME gives the inbox folder for that category (and makes it);
 * - POST /import/NAME adds an upload to a category; POST /import/category makes a new one;
 *   POST /import/swap saves a stamp with other solid blocks, furniture put in, or only some of its layers, as a new stamp;
 *   POST /import/send puts a stamp in the game folders; POST /import/rename gives one another name;
 *   POST /import/describe changes its description or setup notes;
 *   POST /import/tags puts tags on stamps or takes them off;
 * - /import/library is the whole library as one file (tools/library_file.py): GET tells how it goes, POST starts something, PUT takes
 *   a file in, and GET /import/library/NAME gives the one that was made;
 * - GET /import/game tells whether there are game folders to put stamps in;
 * - GET /photos tells how photographing goes; POST /photos starts or stops it (tools/photos.py --web);
 * - tools/watch_stamps.py runs alongside, importing whatever is dropped in the inbox;
 * - open pages hear "stamp:catalog" whenever web/public/catalog.json changes.
 */
export function importStamps(repo: string): Plugin {
  let busy = false;
  let watcher: ChildProcess | undefined;
  return {
    name: "import-stamps",
    configureServer(server: ViteDevServer) {
      const catalog = path.join(repo, "web", "public", "catalog.json");
      const library = path.join(repo, "library");
      const inbox = whereInbox(repo);
      let timer: ReturnType<typeof setTimeout> | undefined;
      server.watcher.add(catalog);
      server.watcher.on("change", (file) => {
        if (path.resolve(file) !== catalog) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          server.ws.send({ type: "custom", event: "stamp:catalog" });
          tellGames();
        }, 300);
      });

      const keptFile = new KeptFile(process.env.STAMP_KEPT ?? path.join(library, "collections.json"));
      let gameTimer: ReturnType<typeof setTimeout> | undefined;
      let telling = Promise.resolve();
      /** Give the games the favorites and collections, once a few changes in a row are over. */
      const tellGames = () => {
        if (process.env.STAMP_NO_WATCH) return;
        clearTimeout(gameTimer);
        gameTimer = setTimeout(() => {
          telling = telling.then(async () => {
            const { json } = await runTool(repo, [path.join(repo, "tools", "game_collections.py")]);
            const said = JSON.parse(json);
            const problems = said.error ? [said.error] : said.problems ?? [];
            if (problems.length) server.config.logger.warn(`[collections] ${problems.join("; ")}`);
          });
        }, 1500);
      };
      tellGames();

      if (!process.env.STAMP_NO_WATCH) {
        watcher = spawn(python(repo), [path.join(repo, "tools", "watch_stamps.py")], {
          cwd: repo,
          env: { ...process.env, PYTHONUTF8: "1" },
          stdio: ["ignore", "ignore", "pipe"],
        });
        watcher.stderr?.on("data", (d) => server.config.logger.info(`[inbox] ${String(d).trim()}`));
        watcher.on("error", () => (watcher = undefined));
        server.httpServer?.on("close", () => watcher?.kill());
      }

      const send = (res: ServerResponse, status: number, json: string) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.end(json);
      };

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://local");
        if (req.method === "GET" && url.pathname === "/import/info") {
          const folder = await inbox;
          const category = url.searchParams.get("category") ?? "";
          const known = /^[a-z0-9_]+$/.test(category) && fs.existsSync(path.join(library, category));
          const here = known ? path.join(folder, category) : folder;
          fs.mkdirSync(here, { recursive: true });
          send(res, 200, JSON.stringify({ inbox: folder, folder: here, watching: Boolean(watcher) }));
          return;
        }
        if (req.method === "GET" && url.pathname === "/import/game") {
          const reply = await runTool(repo, [path.join(repo, "tools", "add_stamps.py"), "--game"]);
          send(res, reply.status, reply.json);
          return;
        }
        if (url.pathname === "/import/kept" && (req.method === "GET" || req.method === "POST")) {
          try {
            if (req.method === "GET") {
              send(res, 200, JSON.stringify(keptFile.read()));
              return;
            }
            if (req.headers["x-stamp-import"] !== "1" || req.headers.origin !== `http://${req.headers.host ?? ""}`) {
              send(res, 403, JSON.stringify({ error: "Forbidden" }));
              return;
            }
            const { kept, changed } = keptFile.change(JSON.parse((await readBody(req, 8 * 1024 ** 2)).toString("utf8")));
            send(res, 200, JSON.stringify(kept));
            if (!changed) return;
            server.ws.send({ type: "custom", event: "stamp:kept" });
            tellGames();
          } catch (error) {
            send(res, 400, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
          return;
        }
        if (url.pathname === "/photos") {
          if (req.method === "POST" && (req.headers["x-stamp-import"] !== "1" || req.headers.origin !== `http://${req.headers.host ?? ""}`)) {
            send(res, 403, JSON.stringify({ error: "Forbidden" }));
            return;
          }
          const body = req.method === "POST" ? await readBody(req, 1024 ** 2).catch(() => undefined) : undefined;
          const reply = await runTool(repo, [path.join(repo, "tools", "photos.py"), "--web"], body);
          send(res, reply.status, reply.json);
          return;
        }
        if (url.pathname === "/import/library" || url.pathname.startsWith("/import/library/")) {
          await libraryFile(repo, req, res, url.pathname.slice("/import/library/".length), send);
          return;
        }
        const match = url.pathname.match(/^\/import\/([a-z0-9_]+)$/);
        if (!match || req.method !== "POST") {
          next();
          return;
        }
        if (req.headers["x-stamp-import"] !== "1" || req.headers.origin !== `http://${req.headers.host ?? ""}`) {
          send(res, 403, JSON.stringify({ error: "Forbidden" }));
          return;
        }
        if (busy) {
          send(res, 409, JSON.stringify({ error: "Something else is being added to your stamps. Wait a moment, then try again." }));
          return;
        }
        busy = true;
        try {
          const body = await readBody(req, 129 * 1024 ** 2);
          const reply =
            match[1] === "category"
              ? await runTool(repo, [path.join(repo, "tools", "add_stamps.py"), "--new-category", String(JSON.parse(body.toString("utf8")).title ?? "")])
              : ["swap", "send", "rename", "describe", "tags"].includes(match[1])
                ? await runTool(repo, [path.join(repo, "tools", "add_stamps.py"), `--${match[1]}`], body)
                : await runTool(repo, [path.join(repo, "tools", "add_stamps.py"), "--batch", match[1]], body);
          send(res, reply.status, reply.json);
        } catch (error) {
          send(res, 400, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        } finally {
          busy = false;
        }
      });
    },
  };
}
