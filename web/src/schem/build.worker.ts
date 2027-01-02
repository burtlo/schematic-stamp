/**
 * Reads schematics and works out what is drawn of them, away from the page: a large build takes long enough
 * that the page would stand still meanwhile. `viewer/buildWorker.ts` is the only one that talks to this.
 */
import { buildSchematicMesh, type BakedState, type McAssets, type MeshArrays } from "./meshBuild";
import { parseSchematicBytes, type SchematicVolume } from "./parseSchem";

export type BuildJob =
  | { job: number; kind: "read"; bytes: Uint8Array }
  | {
      job: number;
      kind: "draw";
      /** Which set of block drawings, and the ones of it this side has not been sent yet. */
      assets: number;
      empty: string[];
      states: Record<string, BakedState>;
      volume: Pick<SchematicVolume, "width" | "height" | "length" | "blocks" | "palette" | "stands">;
    };

/** The light's `cell` is left out: a function cannot be sent, and the page makes it again from the size. */
export type DrawnMesh = Omit<MeshArrays, "grid"> & { grid: Omit<MeshArrays["grid"], "cell"> };

export type BuildAnswer = { job: number; volume?: SchematicVolume; mesh?: DrawnMesh; error?: string };

const known = new Map<number, Pick<McAssets, "empty" | "states">>();

/** Every buffer in an answer, once each, to hand over instead of copying. */
function buffersIn(value: unknown, found = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === "object" && !(value instanceof Map)) for (const part of Object.values(value)) buffersIn(part, found);
  return [...found];
}

function answer(message: BuildJob): BuildAnswer {
  if (message.kind === "read") return { job: message.job, volume: parseSchematicBytes(message.bytes) };
  const assets = known.get(message.assets) ?? { empty: message.empty, states: {} };
  known.set(message.assets, assets);
  Object.assign(assets.states, message.states);
  const { width, height, length, blocks, palette, stands } = message.volume;
  const { grid, ...mesh } = buildSchematicMesh(width, height, length, blocks, palette, assets as McAssets, undefined, stands);
  const { cell: _, ...light } = grid;
  return { job: message.job, mesh: { ...mesh, grid: light } };
}

const scope = self as unknown as { onmessage: (event: MessageEvent<BuildJob>) => void; postMessage: (message: BuildAnswer, transfer: Transferable[]) => void };
scope.onmessage = ({ data }) => {
  try {
    const reply = answer(data);
    scope.postMessage(reply, buffersIn(reply.mesh ?? { blocks: reply.volume?.blocks }));
  } catch (error) {
    scope.postMessage({ job: data.job, error: error instanceof Error ? error.message : String(error) }, []);
  }
};
