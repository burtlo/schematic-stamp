/**
 * The page's side of `schem/build.worker.ts`: a schematic is read and its drawing worked out off the page, so that
 * the page keeps moving meanwhile. Where that cannot be done, or goes wrong, both are done here, as before.
 */
import { buildSchematicMesh, type BakedState, type McAssets, type MeshArrays } from "../schem/meshBuild";
import { lightCell } from "../schem/light";
import { parseSchematicBytes, type SchematicVolume } from "../schem/parseSchem";
import type { BuildAnswer, BuildJob } from "../schem/build.worker";

type Waiting = { done: (answer: BuildAnswer) => void; failed: (error: Error) => void };

let worker: Worker | null = null;
let broken = false;
let jobs = 0;
const waiting = new Map<number, Waiting>();
/** Each set of block drawings by number, and which of its drawings the worker has. */
const sent = new WeakMap<McAssets, { id: number; states: Set<string> }>();
let sets = 0;

function giveUp(error: Error): void {
  broken = true;
  worker?.terminate();
  worker = null;
  for (const { failed } of waiting.values()) failed(error);
  waiting.clear();
}

/** Start the worker ahead of the first build, which would otherwise wait for it. */
export function startBuildWorker(): void {
  if (worker || broken || typeof Worker === "undefined") return;
  try {
    worker = new Worker(new URL("../schem/build.worker.ts", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return;
  }
  worker.onmessage = ({ data }: MessageEvent<BuildAnswer>) => {
    const mine = waiting.get(data.job);
    waiting.delete(data.job);
    if (data.error) mine?.failed(new Error(data.error));
    else mine?.done(data);
  };
  worker.onerror = (event) => giveUp(new Error(event.message || "The build worker stopped"));
}

function ask(message: BuildJob, transfer: Transferable[] = []): Promise<BuildAnswer> {
  return new Promise((done, failed) => {
    waiting.set(message.job, { done, failed });
    worker!.postMessage(message, transfer);
  });
}

/** Read a schematic's bytes. They are given away: nothing else may use them afterwards. */
export async function readSchematic(bytes: Uint8Array): Promise<SchematicVolume> {
  startBuildWorker();
  if (!worker) return parseSchematicBytes(bytes);
  // A copy stays here in case the worker fails, since the bytes go over to it.
  const spare = bytes.slice();
  try {
    return (await ask({ job: ++jobs, kind: "read", bytes }, [bytes.buffer])).volume!;
  } catch {
    return parseSchematicBytes(spare);
  }
}

/** What is drawn of a whole build, as `buildSchematicMesh` gives it. */
export async function drawSchematic(volume: SchematicVolume, assets: McAssets): Promise<MeshArrays> {
  const here = () => buildSchematicMesh(volume.width, volume.height, volume.length, volume.blocks, volume.palette, assets, undefined, volume.stands);
  startBuildWorker();
  if (!worker) return here();
  const has = sent.get(assets) ?? { id: ++sets, states: new Set<string>() };
  sent.set(assets, has);
  const states: Record<string, BakedState> = {};
  for (const [state, drawing] of Object.entries(assets.states)) if (!has.states.has(state)) states[state] = drawing;
  const { width, height, length, blocks, palette, stands } = volume;
  try {
    const asked = ask({ job: ++jobs, kind: "draw", assets: has.id, empty: assets.empty, states, volume: { width, height, length, blocks, palette, stands } });
    for (const state of Object.keys(states)) has.states.add(state);
    const { grid, ...mesh } = (await asked).mesh!;
    return { ...mesh, grid: { ...grid, cell: lightCell(grid.width, grid.length) } };
  } catch {
    return here();
  }
}
