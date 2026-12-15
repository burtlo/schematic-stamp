/**
 * The Test Builder's model: a test as a sequence of instructions (SET an input, WAIT some ticks, EXPECT an output)
 * that can be edited, moved, copied and inserted anywhere. Instructions are stored exactly as the bench runs them
 * ({set}, {press}, {run}, {expect}, …), so tests written by hand or by earlier versions open unchanged.
 */
import type { Port, Step, Test } from "./benchDebug";
import { TRUTH_ROW_TICKS, inputChoices, type Truth } from "./benchWords";

export type InstructionKind = "set" | "wait" | "expect" | "other";

/** Which of the three instruction types a step is; notes, marks and rarer steps are "other". */
export function kindOfStep(step: Step): InstructionKind {
  if ("set" in step || "press" in step || "bump" in step) return "set";
  if ("run" in step) return "wait";
  if ("expect" in step || "changed" in step || "count" in step || "seen" in step || "window" in step || "items" in step) return "expect";
  return "other";
}

export const KIND_WORDS: Record<InstructionKind, string> = { set: "SET", wait: "WAIT", expect: "EXPECT", other: "NOTE" };

/** The ticks the test plans to wait, from its WAIT instructions (a truth table waits after every row). */
export function plannedTicks(test: Test): number {
  if (test.truth) {
    const truth = test.truth as Truth;
    return truth.rows.length * (truth.ticks ?? TRUTH_ROW_TICKS);
  }
  return (test.steps ?? []).reduce((sum, s) => sum + ("run" in s ? Math.max(0, Number(s.run) || 0) : 0), 0);
}

/** Ticks as seconds, at the game's 20 ticks a second: 30 → "1.5 s". */
export function seconds(ticks: number): string {
  return `${Number((ticks / 20).toFixed(2))} s`;
}

/** Ticks in both units: "30 ticks (1.5 s)". */
export function duration(ticks: number): string {
  return `${ticks} tick${ticks === 1 ? "" : "s"} (${seconds(ticks)})`;
}

/** How far into the test each instruction starts, in planned ticks. */
export function startTicks(steps: Step[]): number[] {
  let at = 0;
  return steps.map((s) => {
    const start = at;
    if ("run" in s) at += Math.max(0, Number(s.run) || 0);
    return start;
  });
}

/** A truth table as the instructions the bench plays for it: per row, set the inputs, wait, expect the outputs. */
export function truthToSteps(truth: Truth): Step[] {
  const ticks = truth.ticks ?? TRUTH_ROW_TICKS;
  const values = (names: string[], digits: string) => Object.fromEntries(names.map((n, k) => [n, parseInt(digits[k] ?? "0", 16) || 0]));
  return truth.rows.flatMap((row) => {
    const [a = "", b = ""] = row.split(":");
    return [{ set: values(truth.in, a) }, { run: ticks }, { expect: values(truth.out, b) }];
  });
}

/** Moves the step at `from` so it lands before the step now at `to` (`to` = length puts it last). */
export function moveStep(steps: Step[], from: number, to: number): void {
  if (from < 0 || from >= steps.length || to < 0 || to > steps.length) return;
  const [step] = steps.splice(from, 1);
  steps.splice(to > from ? to - 1 : to, 0, step);
}

/** A deep copy of a step or test, so editing the copy leaves the original alone. */
export function copyOf<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A name no test has yet: "lamps light (copy)", "lamps light (copy 2)", or "new test 3". */
export function freeName(base: string, tests: Test[]): string {
  const taken = new Set(tests.map((t) => t.name ?? ""));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** The inputs a SET can change (buttons are pressed, not set). */
export function settable(ports: Port[]): Port[] {
  return ports.filter((p) => p.kind === "input" && inputChoices(p) !== "press");
}

export function pressable(ports: Port[]): Port[] {
  return ports.filter((p) => p.kind === "input" && inputChoices(p) === "press");
}

/** A value an input is usually turned to first: "on", "night", one item. */
export function firstValue(port: Port, inverted = false): number {
  const choices = inputChoices(port, inverted);
  if (choices === "number") return 1;
  if (choices === "press") return 1;
  return choices.find((c) => c.value === 1)?.value ?? choices[0]?.value ?? 1;
}

/** A new SET for an input (the first one when none is named), or a press for a button. */
export function newSet(ports: Port[], name?: string, inverted: (name: string) => boolean = () => false): Step {
  const port = ports.find((p) => p.name === name) ?? settable(ports)[0] ?? pressable(ports)[0];
  if (!port) return { set: {} };
  if (inputChoices(port) === "press") return { press: port.name };
  return { set: { [port.name]: firstValue(port, inverted(port.name)) } };
}

/** A new EXPECT for an output (the first one when none is named), expecting `value`. */
export function newExpect(ports: Port[], name?: string, value = 1): Step {
  const target = name ?? ports.find((p) => p.kind === "output")?.name;
  return { expect: target ? { [target]: value } : {} };
}

/** Whether a value is read as a strength (0–15) rather than on/off: dust, comparators, or a number already above 1. */
export function isStrength(port: Port | undefined, value: number): boolean {
  if (!port || value > 1) return true;
  return port.kind === "output" && /redstone_wire|comparator/.test(port.block ?? "");
}

export type StepResult = { tick: number; ok?: boolean };

/**
 * What the last run did with each step of a test: the tick each one ran at and, for checks, whether it passed.
 * `log` is the run's log for this test without its "start" line, one entry per step in order; `failed` says whether
 * the check logged at a tick failed. Returns nothing when the log does not line up with the steps (the test changed since).
 */
export function stepResults(steps: Step[], log: { tick: number; step: string }[], failed: (tick: number, step: string) => boolean): StepResult[] | null {
  if (!log.length || log.length !== steps.length) return null;
  return steps.map((s, i) => ({ tick: log[i].tick, ...(kindOfStep(s) === "expect" ? { ok: !failed(log[i].tick, log[i].step) } : {}) }));
}
