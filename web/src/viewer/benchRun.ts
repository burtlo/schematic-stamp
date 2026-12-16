/**
 * A circuit's bench run (build/bench/report.json, written by `stamp test --trace`) replayed tick by tick:
 * the schematic's blocks as the game had them at any tick, and the moments worth stopping at.
 */
import type { McAssets } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";

export type BenchSnapshot = { tick: number; test?: string; reason: string };
export type BenchFailure = { tick: number; test?: string; message: string };
export type BenchStep = { tick: number; test: string; step: string };

export type BenchCircuit = {
  id: string;
  passed: boolean;
  ticks: number;
  size?: number[];
  failures: BenchFailure[];
  outputs: Record<string, string[]>;
  watch?: Record<string, string[]>;
  snapshots?: BenchSnapshot[];
  trace?: Record<string, string[]>;
  log?: BenchStep[];
};

export type BenchReport = { circuits: BenchCircuit[] };

/** A moment on the timeline: a breakpoint, a failure or the start of a test. */
export type BenchMark = { tick: number; kind: "break" | "log" | "fail" | "test" | "input" | "output"; label: string };

export type Change = { tick: number; value: string };

function parseChanges(changes: string[]): Change[] {
  return changes.map((change) => {
    const at = change.indexOf(":");
    return { tick: Number(change.slice(0, at)), value: change.slice(at + 1) };
  });
}

/** The last change at or before the tick, or undefined before the first one. */
function valueAt(changes: Change[], tick: number): string | undefined {
  let lo = 0;
  let hi = changes.length - 1;
  let found: string | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (changes[mid].tick <= tick) {
      found = changes[mid].value;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The closest baked state: the exact one, else the same block with the most matching properties. */
export function resolveState(state: string, assets: McAssets, byBase: Map<string, string[]>): string {
  if (assets.states[state] || state === "minecraft:air") return state;
  const bracket = state.indexOf("[");
  const base = bracket < 0 ? state : state.slice(0, bracket);
  const props = new Set(bracket < 0 ? [] : state.slice(bracket + 1, -1).split(","));
  let best = state;
  let score = -1;
  for (const candidate of byBase.get(base) ?? []) {
    const open = candidate.indexOf("[");
    const have = open < 0 ? [] : candidate.slice(open + 1, -1).split(",");
    const matched = have.filter((p) => props.has(p)).length;
    if (matched > score) {
      score = matched;
      best = candidate;
    }
  }
  return best;
}

export class BenchRun {
  readonly circuit: BenchCircuit;
  marks: BenchMark[];
  private readonly cells: { x: number; y: number; z: number; changes: Change[] }[];
  private readonly byCell = new Map<string, Change[]>();
  private readonly lines: Record<string, Change[]>;

  constructor(circuit: BenchCircuit) {
    this.circuit = circuit;
    this.cells = Object.entries(circuit.trace ?? {}).map(([key, changes]) => {
      const [x, y, z] = key.split(",").map(Number);
      return { x, y, z, changes: parseChanges(changes) };
    });
    for (const cell of this.cells) this.byCell.set(`${cell.x},${cell.y},${cell.z}`, cell.changes);
    this.lines = {};
    for (const [name, changes] of Object.entries({ ...circuit.outputs, ...(circuit.watch ?? {}) })) {
      this.lines[name] = parseChanges(changes);
    }
    const marks: BenchMark[] = [];
    let test = "";
    for (const step of circuit.log ?? []) {
      if (step.test !== test && step.test) {
        test = step.test;
        marks.push({ tick: step.tick, kind: "test", label: test });
      }
      if (/^(set|press|bump) /.test(step.step)) marks.push({ tick: step.tick, kind: "input", label: step.step });
    }
    const changes = new Map<number, string[]>();
    for (const [name, list] of Object.entries(circuit.outputs ?? {})) {
      for (const change of list) {
        const [at, value] = change.split(":");
        if (Number(at) <= 1) continue;
        changes.set(Number(at), [...(changes.get(Number(at)) ?? []), `${name}=${value.split(" ")[0]}`]);
      }
    }
    for (const [at, list] of changes) marks.push({ tick: at, kind: "output", label: list.join(",") });
    for (const snap of circuit.snapshots ?? []) marks.push({ tick: snap.tick, kind: "break", label: snap.reason });
    for (const failure of circuit.failures) marks.push({ tick: failure.tick, kind: "fail", label: failure.message });
    this.marks = marks.sort((a, b) => a.tick - b.tick);
  }

  /** Replaces the breakpoint marks (the debugger works them out from the breakpoints being edited). */
  setBreaks(hits: { tick: number; label: string; log: boolean }[]): void {
    this.marks = [
      ...this.marks.filter((m) => m.kind !== "break" && m.kind !== "log"),
      ...hits.map((h) => ({ tick: h.tick, kind: h.log ? ("log" as const) : ("break" as const), label: h.label })),
    ].sort((a, b) => a.tick - b.tick);
  }

  /** An output's or watch's recorded number at the tick, if the run recorded it. */
  numberAt(name: string, tick: number): number | undefined {
    const changes = this.lines[name];
    const value = changes && valueAt(changes, tick);
    if (value === undefined || value === "") return undefined;
    const n = Number(value.split(" ")[0]);
    return Number.isFinite(n) ? n : undefined;
  }

  /** Every recorded state of the block at x,y,z, in tick order (empty if it was not traced). */
  changesAt(x: number, y: number, z: number): Change[] {
    return this.byCell.get(`${x},${y},${z}`) ?? [];
  }

  /** The bench's own reading of an output or watch over the run ("1", or "7 comparator[...]"), in tick order. */
  lineChanges(name: string): Change[] {
    return this.lines[name] ?? [];
  }

  /** The traced block at x,y,z at the tick ("redstone_lamp[lit=true]", "air"), if it was traced. */
  stateAt(x: number, y: number, z: number, tick: number): string | undefined {
    const changes = this.byCell.get(`${x},${y},${z}`);
    return changes && valueAt(changes, tick);
  }

  /** The test running when the bench checks breakpoints at the tick (before that tick's steps), or "" while settling. */
  testAt(tick: number): string {
    let test = "";
    for (const step of this.circuit.log ?? []) {
      if (step.tick >= tick) break;
      if (step.step.startsWith("start ") && step.test) test = step.test;
    }
    return test;
  }

  get traced(): boolean {
    return this.cells.length > 0;
  }

  /** Each output's and watched cell's value at the tick, as the report wrote it ("1", or "1 redstone_lamp[lit=true]"). */
  linesAt(tick: number): { name: string; value: string }[] {
    return Object.entries(this.lines).map(([name, changes]) => ({ name, value: valueAt(changes, tick) ?? "" }));
  }

  /** What the last finished step was at the tick: "test · step". */
  stepAt(tick: number): string {
    let at: BenchStep | undefined;
    for (const step of this.circuit.log ?? []) {
      if (step.tick > tick) break;
      at = step;
    }
    return at ? `${at.test} · ${at.step}` : "settling";
  }

  /** The schematic's blocks as the game had them at the tick. */
  volumeAt(volume: SchematicVolume, tick: number, assets: McAssets): { blocks: Uint16Array; palette: string[] } {
    const blocks = volume.blocks.slice();
    const palette = volume.palette.slice();
    const index = new Map(palette.map((state, i) => [state, i]));
    const byBase = new Map<string, string[]>();
    for (const state of Object.keys(assets.states)) {
      const open = state.indexOf("[");
      const base = open < 0 ? state : state.slice(0, open);
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base)!.push(state);
    }
    const { width, height, length } = volume;
    for (const cell of this.cells) {
      if (cell.x >= width || cell.y >= height || cell.z >= length) continue;
      const value = valueAt(cell.changes, tick);
      if (value === undefined) continue;
      const state = resolveState(value === "air" ? "minecraft:air" : "minecraft:" + value, assets, byBase);
      let i = index.get(state);
      if (i === undefined) {
        i = palette.push(state) - 1;
        index.set(state, i);
      }
      blocks[cell.x + cell.z * width + cell.y * width * length] = i;
    }
    return { blocks, palette };
  }

  /** The next (or previous) marked tick after (before) the given one. */
  nextMark(tick: number, direction: 1 | -1): number | undefined {
    const ticks = [...new Set(this.marks.map((m) => m.tick))].sort((a, b) => a - b);
    return direction > 0 ? ticks.find((t) => t > tick) : ticks.reverse().find((t) => t < tick);
  }
}

/** The bench report's run for a stamp, if the last bench run included it. */
export async function loadBenchRun(id: string): Promise<BenchRun | null> {
  try {
    const res = await fetch("/bench/report.json", { cache: "no-store" });
    if (!res.ok) return null;
    const report = (await res.json()) as BenchReport;
    const circuit = report.circuits?.find((c) => c.id === id);
    return circuit ? new BenchRun(circuit) : null;
  } catch {
    return null;
  }
}
