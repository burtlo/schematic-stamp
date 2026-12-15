/**
 * The replay as signals over time, for the logic-analyzer timeline. Everything comes from what a bench run already
 * records: the block trace (every block's state changes), the bench's own readings of outputs and watches (which
 * carry analog strengths a block state can't, like a comparator's), and the step log with its failures.
 */
import type { BenchRun, Change } from "./benchRun";
import { propValue, stateValue, type CircuitFile, type Port } from "./benchDebug";

/** How a signal is drawn: a digital waveform, a 0–15 redstone strength, a stepped number, or event markers. */
export type SignalKind = "bool" | "power" | "number";

export type SignalGroup = "Inputs" | "Outputs" | "Watches" | "Selected";

export type SignalPoint = { tick: number; value: number; state: string };

export type Signal = {
  key: string;
  /** The port or watch name, or the block id. */
  name: string;
  group: SignalGroup;
  kind: SignalKind;
  cell?: { x: number; y: number; z: number };
  /** One point per change of value, in tick order. */
  points: SignalPoint[];
  /** The highest value it reaches, for scaling a number track. */
  max: number;
};

export type EventKind = "test" | "input" | "check" | "fail" | "break" | "log";

export type TimelineEvent = { tick: number; kind: EventKind; step: string; test: string; ok?: boolean };

const NUMBER_PROPS = ["level", "note", "delay", "age", "charges", "honey_level", "bites", "layers", "moisture", "candles", "pickles"];

const prop = (state: string, key: string) => state.match(new RegExp(`[\\[,]${key}=([^,\\]]+)`))?.[1];

/** The kind of track a block's states call for. */
export function kindOf(states: string[]): { kind: SignalKind; prop?: string } {
  if (states.some((s) => prop(s, "power") !== undefined)) return { kind: "power", prop: "power" };
  if (states.some((s) => /lit=|powered=|extended=|enabled=|open=|triggered=/.test(s))) return { kind: "bool" };
  for (const key of NUMBER_PROPS) {
    const values = new Set(states.map((s) => prop(s, key)).filter((v) => v !== undefined));
    if (values.size > 1) return { kind: "number", prop: key };
  }
  return { kind: "bool" };
}

/** A state's value on its track. */
function valueOf(state: string, kind: { kind: SignalKind; prop?: string }): number {
  if (kind.prop) return Number(prop(state, kind.prop) ?? 0);
  return stateValue(state);
}

/** Drops points that repeat the value before them. */
function squash(points: SignalPoint[]): SignalPoint[] {
  const out: SignalPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last.value === p.value) continue;
    out.push(p);
  }
  return out;
}

const stateAtTick = (changes: Change[], tick: number) => {
  let found = "";
  for (const c of changes) {
    if (c.tick > tick) break;
    found = c.value;
  }
  return found;
};

/**
 * One signal from a block's trace and, when the bench recorded one, its own reading: the reading wins for the
 * value (it has analog strengths), the trace gives the state shown beside it.
 */
export function blockSignal(
  run: BenchRun,
  key: string,
  name: string,
  group: SignalGroup,
  cell: { x: number; y: number; z: number } | undefined,
  line: Change[] = [],
  property?: string,
): Signal {
  const trace = cell ? run.changesAt(cell.x, cell.y, cell.z) : [];
  if (property && trace.length) {
    const values = trace.map((c) => propValue(c.value, property) ?? 0);
    const kind: SignalKind = property === "power" ? "power" : values.every((v) => v <= 1) && /lit|powered|extended|enabled|open|triggered|locked|inverted/.test(property) ? "bool" : "number";
    const points = squash(trace.map((c, i) => ({ tick: c.tick, value: values[i], state: c.value })));
    return { key, name, group, kind, cell, points, max: Math.max(kind === "power" ? 15 : 1, ...points.map((p) => p.value)) };
  }
  const readings = line.map((c) => ({ tick: c.tick, n: Number(c.value.split(" ")[0]) })).filter((r) => Number.isFinite(r.n));
  let kind = kindOf(trace.map((c) => c.value));
  let points: SignalPoint[];
  if (readings.length) {
    if (readings.some((r) => r.n > 1) && kind.kind === "bool") kind = { kind: "power" };
    points = readings.map((r) => ({ tick: r.tick, value: r.n, state: stateAtTick(trace, r.tick) || line.find((c) => c.tick === r.tick)!.value.split(" ").slice(1).join(" ") }));
  } else {
    points = trace.map((c) => ({ tick: c.tick, value: valueOf(c.value, kind), state: c.value }));
  }
  points = squash(points);
  const max = Math.max(kind.kind === "power" ? 15 : 1, ...points.map((p) => p.value));
  return { key, name, group, kind: kind.kind, cell, points, max };
}

/** An input the bench fills rather than switches (a chest, a hopper): its value is what each step set it to. */
function setSignal(run: BenchRun, port: Port): Signal {
  const points: SignalPoint[] = [{ tick: 0, value: 0, state: "" }];
  for (const step of run.circuit.log ?? []) {
    const m = step.step.match(/^set \{(.*)\}$/);
    if (!m) continue;
    for (const kv of m[1].split(",")) {
      const [k, v] = kv.trim().split("=");
      if (k === port.name) points.push({ tick: step.tick, value: Number(v), state: `${v} items` });
    }
  }
  const pts = squash(points);
  return { key: `port:${port.name}`, name: port.name, group: "Inputs", kind: "number", cell: port, points: pts, max: Math.max(1, ...pts.map((p) => p.value)) };
}

const CONTAINER = /chest|barrel|hopper|dropper|dispenser|furnace|smoker|shulker_box|brewing_stand|crafter/;

/**
 * The timeline's signals: inputs, outputs, watched blocks, then the selected block if it is none of those.
 * `idOf` names a watched or selected block by its id.
 */
export function signalsOf(
  run: BenchRun,
  circuit: CircuitFile,
  selected: { x: number; y: number; z: number } | null,
  idOf: (cell: { x: number; y: number; z: number }) => string | undefined,
): Signal[] {
  const out: Signal[] = [];
  const seen = new Set<string>();
  const cellKey = (c: { x: number; y: number; z: number }) => `${c.x},${c.y},${c.z}`;
  for (const kind of ["input", "output"] as const) {
    for (const port of circuit.ports.filter((p) => p.kind === kind)) {
      const signal = kind === "input" && CONTAINER.test(port.block ?? "")
        ? setSignal(run, port)
        : blockSignal(run, `port:${port.name}`, port.name, kind === "input" ? "Inputs" : "Outputs", port, run.lineChanges(port.name));
      out.push(signal);
      seen.add(cellKey(port));
    }
  }
  const watched = new Set<string>();
  for (const watch of circuit.debug?.watch ?? []) {
    if (typeof watch === "string") continue;
    watched.add(cellKey(watch));
    if (watch.hidden || (!watch.prop && seen.has(cellKey(watch)))) continue;
    out.push(blockSignal(run, `watch:${watch.name}`, watch.name, "Watches", watch, run.lineChanges(watch.name), watch.prop));
  }
  if (selected && !seen.has(cellKey(selected)) && !watched.has(cellKey(selected))) {
    out.push(blockSignal(run, `cell:${cellKey(selected)}`, idOf(selected) ?? cellKey(selected), "Selected", selected));
  }
  return out;
}

/** A signal's point at the tick: the last change at or before it, or its first one before recording starts. */
export function pointAt(signal: Signal, tick: number): SignalPoint | undefined {
  let found: SignalPoint | undefined = signal.points[0];
  for (const p of signal.points) {
    if (p.tick > tick) break;
    found = p;
  }
  return found;
}

/**
 * The test's own events against the same timeline: tests starting, inputs changing, every check (passed or failed at
 * its tick), failures no check accounts for, and pause point and logpoint hits.
 */
/**
 * Whether the check logged as `step` failed. A failure names its check at the start of its message
 * ("expect {"L2":1}: L2 should be 1 but is 0"), so two checks on one tick are told apart; a failure that names none of
 * the steps logged at its tick counts against all of them.
 */
export function failedStep(
  failures: { tick: number; test?: string; message: string }[],
  log: { tick: number; step: string; test: string }[],
  tick: number,
  test: string,
  step: string,
): boolean {
  const here = failures.filter((f) => f.tick === tick && (f.test ?? "") === test);
  if (!here.length) return false;
  const steps = log.filter((e) => e.tick === tick && e.test === test).map((e) => e.step);
  return here.some((f) => f.message.startsWith(step) || !steps.some((s) => f.message.startsWith(s)));
}

export function eventsOf(run: BenchRun): TimelineEvent[] {
  const failures = run.circuit.failures;
  const log = run.circuit.log ?? [];
  const failedAt = (tick: number, test: string, step: string) => failedStep(failures, log, tick, test, step);
  const events: TimelineEvent[] = [];
  const checked = new Set<number>();
  for (const e of log) {
    if (e.step.startsWith("start ") && e.test) events.push({ tick: e.tick, kind: "test", step: e.step, test: e.test });
    else if (/^(set|press|bump) /.test(e.step)) events.push({ tick: e.tick, kind: "input", step: e.step, test: e.test });
    else if (/^(expect|row|changed|count) /.test(e.step)) {
      const ok = !failedAt(e.tick, e.test, e.step);
      if (!ok) checked.add(e.tick);
      events.push({ tick: e.tick, kind: "check", step: e.step, test: e.test, ok });
    }
  }
  for (const f of failures) {
    if (!checked.has(f.tick)) events.push({ tick: f.tick, kind: "fail", step: f.message, test: f.test ?? "", ok: false });
  }
  for (const m of run.marks) {
    if (m.kind === "break" || m.kind === "log") events.push({ tick: m.tick, kind: m.kind, step: m.label, test: "" });
  }
  return events.sort((a, b) => a.tick - b.tick);
}
