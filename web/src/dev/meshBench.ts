/**
 * Times the mesh builder on real stamps, outside the browser, and fingerprints what it makes so a faster
 * builder can be shown to draw exactly the same.
 *
 *   npm run bench:mesh --prefix web                      // the usual five stamps of this book
 *   npm run bench:mesh --prefix web -- --book ../other   // another book's library and block models
 *   npm run bench:mesh --prefix web -- category/stamp-id // stamps of your own choosing
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchematicMesh, type McAssets, type MeshArrays, type VoxelHidden } from "../schem/meshBuild";
import { parseSchematicBytes } from "../schem/parseSchem";
import { drawnStates, loadModels } from "../viewer/blockModels";

const USUAL = [
  "japanese_houses/japanese-houses-0740-x-81-z-364",
  "japanese_houses/japanese-houses-1285-x-84-z524",
  "others/others-hillside-waterfall-pools",
  "modern_houses/modern-houses-0038-x-1177-z-699",
  "fantasy_houses/fantasy-houses-5472-x-9121-z317",
];
const RUNS = 15;

const args = process.argv.slice(2);
const bookAt = args.indexOf("--book");
const book = path.resolve(bookAt === -1 ? path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..") : args[bookAt + 1]);
const chosen = args.filter((arg, i) => !arg.startsWith("--") && i !== bookAt + 1);
const modelFolder = path.join(book, "web/public/mc-assets");

/** The block models are asked for as the page asks: here they come from the folder. */
globalThis.fetch = (async (url: string) => {
  const file = path.join(modelFolder, decodeURIComponent(String(url).replace(/^\/mc-assets\//, "")));
  return !String(url).includes("?") && fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response("", { status: 404 });
}) as typeof fetch;

function fingerprint(mesh: MeshArrays): string {
  const hash = createHash("sha1");
  for (const list of [mesh.positions, mesh.uvs, mesh.colors, mesh.lights, mesh.surfaces, mesh.tones, mesh.cells ?? new Uint16Array()]) {
    hash.update(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
  }
  hash.update(JSON.stringify([mesh.opaqueVertices ?? null, mesh.center, mesh.min, mesh.max, mesh.extent]));
  return hash.digest("hex").slice(0, 12);
}

/** The fastest run: the others were held up by whatever else the computer was doing. */
function best(times: number[]): number {
  return Math.round(Math.min(...times) * 10) / 10;
}

const about = JSON.parse(fs.readFileSync(path.join(modelFolder, "states.json"), "utf8"));
const assets: McAssets = { ...about, states: about.states ?? {} };
const rows: Record<string, unknown>[] = [];

for (const name of chosen.length ? chosen : USUAL) {
  const file = path.join(book, "library", name, "schematic.schem");
  if (!fs.existsSync(file)) {
    rows.push({ stamp: name, missing: true });
    continue;
  }
  const volume = parseSchematicBytes(new Uint8Array(fs.readFileSync(file)));
  await loadModels(assets, drawnStates(volume));
  const { width, height, length, blocks, palette, stands } = volume;
  const build = (hidden?: VoxelHidden, apart = false) => buildSchematicMesh(width, height, length, blocks, palette, assets, hidden, stands, undefined, apart);
  /** Every other layer, and a corner cut away: what hiding layers and looking inside ask of the builder. */
  const cut: VoxelHidden = (x, y, z) => y % 2 === 1 || (x > width / 2 && z > length / 2);

  const whole = build();
  const times: number[] = [];
  const cutTimes: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    let started = performance.now();
    build();
    times.push(performance.now() - started);
    started = performance.now();
    build(cut);
    cutTimes.push(performance.now() - started);
  }
  rows.push({
    stamp: name.split("/")[1],
    size: `${width}x${height}x${length}`,
    corners: whole.positions.length / 3,
    ms: best(times),
    cutMs: best(cutTimes),
    whole: fingerprint(whole),
    cut: fingerprint(build(cut)),
    apart: fingerprint(build(cut, true)),
  });
}

console.table(rows);
