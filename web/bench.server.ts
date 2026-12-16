import { spawn } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import type { Plugin, ViteDevServer } from "vite";
import { python } from "./import.server";

/** A library stamp's folder by id (library/<category>/<id>), or null. */
function stampDir(repo: string, id: string): string | null {
  if (!/^[a-z0-9][a-z0-9_.-]*$/i.test(id)) return null;
  const library = path.join(repo, "library");
  if (!fs.existsSync(library)) return null;
  for (const category of fs.readdirSync(library)) {
    const dir = path.join(library, category, id);
    if (fs.existsSync(path.join(dir, "schematic.schem"))) return dir;
  }
  return null;
}

function readJson(req: IncomingMessage, limit = 4 * 1024 ** 2): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) reject(new Error("Too large"));
      else chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function run(repo: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(python(repo), args, { cwd: repo, env: { ...process.env, PYTHONUTF8: "1" } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => resolve({ code: 1, out: `Could not start Python: ${e.message}` }));
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

function isCircuit(value: unknown): value is { ports: unknown[]; tests: unknown[] } {
  const c = value as { ports?: unknown; tests?: unknown } | null;
  return Boolean(c && Array.isArray(c.ports) && Array.isArray(c.tests));
}

/**
 * The viewer's debugger, in the dev server only:
 * - GET /bench/report.json: the last bench run (stamp test --trace writes it);
 * - GET /bench/available: says the dev server can run and save;
 * - POST /bench/run {id, circuit}: runs the stamp in the bench with that (unsaved) test file and a trace, then bakes
 *   any block states the run went through that the viewer has no model for;
 * - POST /bench/save {id, circuit}: writes the stamp's schematic.circuit.json, keeping the old one in
 *   build/bench/backups/.
 */
export function benchDebugger(repo: string): Plugin {
  let busy = false;
  return {
    name: "bench-debugger",
    configureServer(server: ViteDevServer) {
      const send = (res: ServerResponse, status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader("Content-Type", "application/json");
        res.end(typeof body === "string" ? body : JSON.stringify(body));
      };
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://local");
        if (!url.pathname.startsWith("/bench/")) {
          next();
          return;
        }
        if (req.method === "GET" && url.pathname === "/bench/report.json") {
          const report = path.join(repo, "build", "bench", "report.json");
          if (fs.existsSync(report)) send(res, 200, fs.readFileSync(report, "utf8"));
          else send(res, 404, { error: "No bench run yet: npm run stamp -- test --trace" });
          return;
        }
        if (req.method === "GET" && url.pathname === "/bench/available") {
          send(res, 200, { run: true, save: true, busy });
          return;
        }
        if (req.method !== "POST" || !["/bench/run", "/bench/save"].includes(url.pathname)) {
          next();
          return;
        }
        if (req.headers["x-stamp-bench"] !== "1" || req.headers.origin !== `http://${req.headers.host ?? ""}`) {
          send(res, 403, { error: "Forbidden" });
          return;
        }
        let body: Record<string, unknown>;
        try {
          body = await readJson(req);
        } catch {
          send(res, 400, { error: "Send JSON: {id, circuit}" });
          return;
        }
        const id = String(body.id ?? "");
        const dir = stampDir(repo, id);
        if (!dir) {
          send(res, 404, { error: `No library stamp ${id}` });
          return;
        }
        if (!isCircuit(body.circuit)) {
          send(res, 400, { error: "The circuit needs ports and tests" });
          return;
        }
        const text = JSON.stringify(body.circuit, null, 2) + "\n";
        if (url.pathname === "/bench/save") {
          const file = path.join(dir, "schematic.circuit.json");
          if (fs.existsSync(file)) {
            const backups = path.join(repo, "build", "bench", "backups");
            fs.mkdirSync(backups, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            fs.copyFileSync(file, path.join(backups, `${id}-${stamp}.circuit.json`));
          }
          fs.writeFileSync(file, text);
          send(res, 200, { saved: path.relative(repo, file) });
          return;
        }
        if (busy) {
          send(res, 409, { error: "The bench is already running." });
          return;
        }
        busy = true;
        try {
          const edits = path.join(repo, "build", "bench", "edit");
          fs.mkdirSync(edits, { recursive: true });
          const file = path.join(edits, `${id}.circuit.json`);
          fs.writeFileSync(file, text);
          const started = Date.now();
          const test = await run(repo, [path.join(repo, "tools", "stamp.py"), "test", dir, "--trace", "--circuit", file]);
          const report = path.join(repo, "build", "bench", "report.json");
          if (!fs.existsSync(report) || fs.statSync(report).mtimeMs < started) {
            send(res, 500, { error: "The bench did not finish.", output: test.out.split(/\r?\n/).slice(-30).join("\n") });
            return;
          }
          const bake = await run(repo, [path.join(repo, "tools", "export_web_assets.py"), "--if-bench-new"]);
          send(res, 200, {
            passed: test.code === 0,
            output: test.out.split(/\r?\n/).filter((line) => !line.startsWith("$")).slice(-40).join("\n").trim(),
            assetsChanged: /Wrote .*states\.json/.test(bake.out),
          });
        } finally {
          busy = false;
        }
      });
    },
  };
}
