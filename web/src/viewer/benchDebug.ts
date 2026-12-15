/**
 * The debugger's model of a circuit test file: ports, tests, watches and breakpoints, edited in the viewer, run on the
 * bench and saved back as schematic.circuit.json. Breakpoints are also worked out here over the last run, so the
 * timeline shows where they hit as soon as they change, before the bench runs again.
 */
import type { BenchRun } from "./benchRun";

export type Port = { name: string; kind: "input" | "output"; x: number; y: number; z: number; block?: string; description?: string };
export type Cell = { name: string; x: number; y: number; z: number };
export type Watch = string | Cell;
export type Condition = number | string;
export type Breakpoint = {
  name?: string;
  at?: number;
  when?: Record<string, Condition>;
  changes?: string;
  test?: string;
  hits?: number | [number, number];
  log?: boolean;
  enabled?: boolean;
};
export type Step = Record<string, unknown>;
export type Test = { name?: string; description?: string; truth?: unknown; steps?: Step[] };
export type CircuitFile = {
  format?: string;
  name?: string;
  ports: Port[];
  tests: Test[];
  debug?: { watch?: Watch[]; breakpoints?: Breakpoint[]; trace?: boolean };
  [key: string]: unknown;
};

export const OPS = ["=", "!=", ">", ">=", "<", "<="] as const;
export type Op = (typeof OPS)[number];

/** A condition split into operator and number: 1 is ["=", 1], ">=8" is [">=", 8]. */
export function splitCondition(condition: Condition): [Op, number] {
  if (typeof condition === "number") return ["=", condition];
  const c = condition.replace(/\s/g, "");
  const op = (["<=", ">=", "!=", ">", "<", "="] as const).find((o) => c.startsWith(o)) ?? "=";
  return [op, Number(c.slice(c.startsWith(op) ? op.length : 0))];
}

/** The condition as the test file writes it: equality as a plain number. */
export function joinCondition(op: Op, value: number): Condition {
  return op === "=" ? value : `${op}${value}`;
}

/** Whether a value meets a condition, the way the bench decides it. */
export function holds(value: number, condition: Condition): boolean {
  const [op, n] = splitCondition(condition);
  switch (op) {
    case ">=": return value >= n;
    case "<=": return value <= n;
    case "!=": return value !== n;
    case ">": return value > n;
    case "<": return value < n;
    default: return value === n;
  }
}

function prop(state: string, key: string): string | undefined {
  return state.match(new RegExp(`[\\[,]${key}=([^,\\]]+)`))?.[1];
}

/** A block state's value as the bench reads it: 1 for a lit lamp, an extended piston, powered dust or a switch. */
export function stateValue(state: string): number {
  const s = state.replace(/^minecraft:/, "");
  if (s.startsWith("redstone_lamp")) return prop(s, "lit") === "true" ? 1 : 0;
  const extended = prop(s, "extended");
  if (extended) return extended === "true" ? 1 : 0;
  if (s.startsWith("moving_piston")) return 1;
  const power = prop(s, "power");
  if (power) return Number(power) > 0 ? 1 : 0;
  const enabled = prop(s, "enabled");
  if (enabled) return enabled === "true" ? 1 : 0;
  const powered = prop(s, "powered");
  if (powered) return powered === "true" ? 1 : 0;
  const lit = prop(s, "lit");
  if (lit) return lit === "true" ? 1 : 0;
  return 0;
}

export const watchName = (watch: Watch): string => (typeof watch === "string" ? watch : watch.name);

/** Where a port or watched cell is, by name. */
export function cellOf(circuit: CircuitFile, name: string): Cell | undefined {
  const port = circuit.ports.find((p) => p.name === name);
  if (port) return { name, x: port.x, y: port.y, z: port.z };
  const watch = circuit.debug?.watch?.find((w) => typeof w !== "string" && w.name === name);
  return watch && typeof watch !== "string" ? watch : undefined;
}

/** Every name a breakpoint can test: ports, then watched cells. */
export function targets(circuit: CircuitFile): string[] {
  const names = circuit.ports.map((p) => p.name);
  for (const w of circuit.debug?.watch ?? []) if (!names.includes(watchName(w))) names.push(watchName(w));
  return names;
}

/** A name's value at a tick: the run's recorded line if it has one, else the traced block there. */
export function valueAt(run: BenchRun, circuit: CircuitFile, name: string, tick: number): number | undefined {
  const line = run.numberAt(name, tick);
  if (line !== undefined) return line;
  const cell = cellOf(circuit, name);
  const state = cell && run.stateAt(cell.x, cell.y, cell.z, tick);
  return state === undefined ? undefined : stateValue(state);
}

/** What a breakpoint waits for, in words. */
export function describe(bp: Breakpoint): string {
  const parts: string[] = [];
  if (bp.at !== undefined) parts.push(`tick ${bp.at}`);
  if (bp.when) parts.push(Object.entries(bp.when).map(([k, c]) => { const [op, n] = splitCondition(c); return `${k} ${op} ${n}`; }).join(" and "));
  if (bp.changes) parts.push(`${bp.changes} changes`);
  let text = parts.join("; ") || "nothing yet";
  if (bp.test) text += ` in “${bp.test}”`;
  if (bp.hits !== undefined) text += Array.isArray(bp.hits) ? ` (hits ${bp.hits[0]}–${bp.hits[1]})` : ` (hit ${bp.hits})`;
  return text;
}

export type Hit = { tick: number; breakpoint: number; label: string; log: boolean };

/** The ticks of the run where each enabled breakpoint fires, as the bench would fire them. */
export function breakpointHits(run: BenchRun, circuit: CircuitFile): Hit[] {
  const out: Hit[] = [];
  const breakpoints = circuit.debug?.breakpoints ?? [];
  const ticks = run.circuit.ticks;
  breakpoints.forEach((bp, i) => {
    if (bp.enabled === false) return;
    const label = bp.name || describe(bp);
    const names = [...Object.keys(bp.when ?? {}), ...(bp.changes ? [bp.changes] : [])];
    if (names.some((n) => !targets(circuit).includes(n))) return;
    let held = false;
    let last: number | undefined;
    let hit = 0;
    for (let t = 1; t <= ticks; t++) {
      if (bp.test && run.testAt(t) !== bp.test) {
        continue;
      }
      let fired = bp.at === t;
      if (bp.when) {
        const now = Object.entries(bp.when).every(([k, c]) => holds(valueAt(run, circuit, k, t) ?? 0, c));
        if (now && !held) fired = true;
        held = now;
      }
      if (bp.changes) {
        const v = valueAt(run, circuit, bp.changes, t);
        if (last !== undefined && v !== undefined && v !== last) fired = true;
        if (v !== undefined) last = v;
      }
      if (!fired) continue;
      hit++;
      const inHits = bp.hits === undefined || (Array.isArray(bp.hits) ? hit >= bp.hits[0] && hit <= bp.hits[1] : hit === bp.hits);
      if (inHits) out.push({ tick: t, breakpoint: i, label: hit > 1 ? `${label} (hit ${hit})` : label, log: Boolean(bp.log) });
    }
  });
  return out.sort((a, b) => a.tick - b.tick);
}

/** An expect step with every output's value at the tick: what the run shows there becomes the test. */
export function expectAt(run: BenchRun, circuit: CircuitFile, tick: number): Step {
  const expect: Record<string, number> = {};
  for (const port of circuit.ports) {
    if (port.kind !== "output") continue;
    const v = valueAt(run, circuit, port.name, tick);
    if (v !== undefined) expect[port.name] = v;
  }
  return { expect };
}

/** A step in words, for the test builder's list. */
export function stepText(step: Step): string {
  if ("note" in step) return `note: ${step.note}`;
  if ("set" in step) return "set " + Object.entries(step.set as Record<string, number>).map(([k, v]) => `${k}=${v}`).join(", ");
  if ("run" in step) return `run ${step.run} ticks`;
  if ("press" in step) return `press ${step.press}`;
  if ("expect" in step) return "expect " + Object.entries(step.expect as Record<string, number>).map(([k, v]) => `${k}=${v}`).join(", ");
  return JSON.stringify(step);
}

/** A copy of the circuit ready to run or save: the draft test (if it has steps) added last, empty debug dropped. */
export function forBench(circuit: CircuitFile, draft?: Test): CircuitFile {
  const out: CircuitFile = { ...circuit, tests: [...circuit.tests] };
  if (draft?.steps?.length) out.tests.push({ ...draft, name: draft.name || "new test" });
  const debug = { ...(circuit.debug ?? {}) };
  if (!debug.watch?.length) delete debug.watch;
  if (!debug.breakpoints?.length) delete debug.breakpoints;
  if (Object.keys(debug).length) out.debug = debug;
  else delete out.debug;
  return out;
}
