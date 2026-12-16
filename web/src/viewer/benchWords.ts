/**
 * Plain words for the circuit debugger: a port is "Lever A" or "Daylight detector D", not just "A"; an input is set
 * "on" or "night", not to 1; a step reads "Make it night" or "Check: Lamp L1 is on".
 */
import { stateValue, type CircuitFile, type Port, type Step, type Test } from "./benchDebug";
import { idLabel } from "./benchIds";

const NAMES: [RegExp, string][] = [
  [/daylight_detector/, "Daylight detector"],
  [/redstone_lamp/, "Lamp"],
  [/sticky_piston/, "Sticky piston"],
  [/piston/, "Piston"],
  [/lever/, "Lever"],
  [/_button$/, "Button"],
  [/_pressure_plate$/, "Pressure plate"],
  [/redstone_wire/, "Redstone dust"],
  [/redstone_(wall_)?torch/, "Redstone torch"],
  [/repeater/, "Repeater"],
  [/comparator/, "Comparator"],
  [/observer/, "Observer"],
  [/trapped_chest/, "Trapped chest"],
  [/chest/, "Chest"],
  [/hopper/, "Hopper"],
  [/note_block/, "Note block"],
];

const CONTAINER = /chest|barrel|hopper|dropper|dispenser|furnace|smoker|shulker_box|brewing_stand|crafter/;

/** The block's name the way a player says it: "Daylight detector", "Lamp". */
export function blockWord(block: string | undefined): string {
  const b = (block ?? "").replace(/^minecraft:/, "").replace(/\[.*$/, "");
  const known = NAMES.find(([re]) => re.test(b));
  if (known) return known[1];
  const words = b.replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Block";
}

/** "Lever A", "Lamp L1": the block and the port's letter. */
export function portLabel(port: Port): string {
  return `${blockWord(port.block)} ${port.name}`;
}

/** The label for any name the debugger uses: a port's label, a block id's ("Lamp #2"), else the name itself. */
export function nameLabel(circuit: CircuitFile | null, name: string): string {
  const port = circuit?.ports.find((p) => p.name === name);
  return port ? portLabel(port) : idLabel(name) ?? name;
}

/**
 * A block state in the same words the debugger uses for a port's value ("on", "power 11", "pushed out"), then any
 * settings that matter: "power 11, inverted", "off, delay 2, locked".
 */
export function stateWords(state: string): string {
  const s = state.replace(/^minecraft:/, "");
  const block = s.replace(/\[.*$/, "");
  const props = Object.fromEntries([...s.matchAll(/[\[,](\w+)=([^,\]]+)/g)].map((m) => [m[1], m[2]]));
  const value = "power" in props ? Number(props.power) : stateValue(state);
  const out = [valueWords({ name: "", kind: "output", x: 0, y: 0, z: 0, block }, value)];
  if (props.inverted === "true") out.push("inverted");
  if ("delay" in props) out.push(`delay ${props.delay}`);
  if (props.locked === "true") out.push("locked");
  if (props.mode) out.push(props.mode);
  return out.join(", ");
}

export type Choice = { value: number; label: string };

/**
 * What an input can be set to, in words. `inverted` is the daylight detector's own setting in the schematic: the
 * bench's value is whether the detector gives a signal, which for an inverted one is at night.
 */
export function inputChoices(port: Port, inverted = false): Choice[] | "number" | "press" {
  const b = port.block ?? "";
  if (/_button$/.test(b)) return "press";
  if (/lever/.test(b)) return [{ value: 0, label: "off" }, { value: 1, label: "on" }];
  if (/_pressure_plate$/.test(b)) return [{ value: 0, label: "nobody on it" }, { value: 1, label: "someone on it" }];
  if (/daylight_detector/.test(b)) {
    return inverted
      ? [{ value: 0, label: "day" }, { value: 1, label: "night" }]
      : [{ value: 1, label: "day" }, { value: 0, label: "night" }];
  }
  if (CONTAINER.test(b)) return "number";
  return [{ value: 0, label: "off" }, { value: 1, label: "on" }];
}

/** A port's value in words: "on", "night", "3 items", "power 12". */
export function valueWords(port: Port | undefined, value: number, inverted = false): string {
  const b = port?.block ?? "";
  if (port?.kind === "input") {
    const choices = inputChoices(port, inverted);
    if (Array.isArray(choices)) {
      const exact = choices.find((c) => c.value === value) ?? choices.find((c) => (c.value > 0) === value > 0);
      if (exact) return exact.label;
    }
    if (choices === "number") return `${value} item${value === 1 ? "" : "s"}`;
    if (choices === "press") return value > 0 ? "pressed" : "not pressed";
  }
  if (/redstone_lamp/.test(b)) return value > 0 ? "on" : "off";
  if (/piston/.test(b)) return value > 0 ? "pushed out" : "pulled in";
  if (/hopper/.test(b)) return value > 0 ? "moving items" : "locked";
  if (/redstone_wire|comparator/.test(b) || value > 1) return value > 0 ? `power ${value}` : "off";
  return value > 0 ? "on" : "off";
}

/** One test step as a sentence. */
export function stepWords(step: Step, circuit: CircuitFile | null, inverted: (name: string) => boolean = () => false): string {
  const port = (name: string) => circuit?.ports.find((p) => p.name === name);
  const label = (name: string) => nameLabel(circuit, name);
  if ("note" in step) return `Note: ${step.note}`;
  if ("set" in step) {
    return Object.entries(step.set as Record<string, number>)
      .map(([name, v]) => {
        const p = port(name);
        if (p && /daylight_detector/.test(p.block ?? "")) return `Make it ${valueWords(p, v, inverted(name))} (${label(name)})`;
        if (p && /lever/.test(p.block ?? "")) return `Turn ${label(name)} ${valueWords(p, v)}`;
        return `Set ${label(name)} to ${valueWords(p, v, inverted(name))}`;
      })
      .join(", ");
  }
  if ("run" in step) {
    const ticks = Number(step.run);
    return `Wait ${ticks} tick${ticks === 1 ? "" : "s"} (${(ticks / 20).toFixed(ticks % 20 ? 2 : 0)} s)`;
  }
  if ("press" in step) return `Press ${label(String(step.press))}`;
  if ("expect" in step) {
    return "Check: " + Object.entries(step.expect as Record<string, number>)
      .map(([name, v]) => `${label(name)} is ${valueWords(port(name), v, inverted(name))}`)
      .join(", ");
  }
  return JSON.stringify(step);
}

/** Whether a test checks anything: without a check it always passes. */
export function checksSomething(steps: Step[]): boolean {
  return steps.some((s) => "expect" in s || "changed" in s || "count" in s);
}

/** A line of the bench's log ("set {D=15}", "wait 30 ticks", "row f:11") in the same words as the test steps. */
export function logWords(line: string, circuit: CircuitFile | null, inverted: (name: string) => boolean = () => false): string {
  const pairs = (body: string): Record<string, number> => {
    try {
      return JSON.parse(`{${body}}`);
    } catch {
      return Object.fromEntries(body.split(",").map((kv) => kv.trim().split("=")).filter((kv) => kv.length === 2).map(([k, v]) => [k, Number(v)]));
    }
  };
  let m = line.match(/^(set|expect) \{(.*)\}$/);
  if (m) return stepWords({ [m[1]]: pairs(m[2]) }, circuit, inverted);
  m = line.match(/^(?:run|wait) (\d+) ticks?$/);
  if (m) return stepWords({ run: Number(m[1]) }, circuit, inverted);
  m = line.match(/^press (\S+)$/);
  if (m) return stepWords({ press: m[1] }, circuit, inverted);
  if (line.startsWith("row ")) return `Check this row of the table: ${line.slice(4)}`;
  if (line === "let the circuit settle") return "Letting the circuit settle after it is built";
  if (line === "set noon and clear weather" || line === "start at noon") return "Setting the time to noon, clear weather, before settling";
  if (line.startsWith("start ")) return `Starting ${testWords(line.slice(6), circuit)}`;
  return line;
}

/** A test's title: its name, or "Test 1: truth table" / "Test 2" when the file gives it none. */
export function testTitle(test: Test | undefined, index: number): string {
  return test?.name || (test?.truth ? `Test ${index + 1}: truth table` : `Test ${index + 1}`);
}

/** A test's name as the bench logs it ("test 1" for a test without a name) as its title. */
export function testWords(name: string, circuit?: CircuitFile | null): string {
  const m = name.match(/^test (\d+)$/);
  if (!m) return name;
  const i = Number(m[1]) - 1;
  const test = circuit?.tests[i];
  return test && !test.name ? testTitle(test, i) : `Test ${m[1]}`;
}

export type TruthRow = { inputs: string; outputs: string };
export type Truth = { in: string[]; out: string[]; rows: string[]; ticks?: number };

/** The bench waits this long after setting a truth table row's inputs, unless the test says otherwise. */
export const TRUTH_ROW_TICKS = 30;

/** A truth table's rows in words: "Daylight detector D night" → "Lamp L1 on, Lamp L2 on". */
export function truthRows(truth: Truth, circuit: CircuitFile | null, inverted: (name: string) => boolean = () => false): TruthRow[] {
  const port = (name: string) => circuit?.ports.find((p) => p.name === name);
  const say = (names: string[], digits: string) =>
    names.map((n, k) => `${nameLabel(circuit, n)} ${valueWords(port(n), parseInt(digits[k] ?? "0", 16), inverted(n))}`).join(", ");
  return truth.rows.map((row) => {
    const [a, b] = row.split(":");
    return { inputs: say(truth.in, a), outputs: say(truth.out, b) };
  });
}

/** A bench failure ("expect {"L1":0}: L1 should be 0 but is 1") in words: "Check failed: Lamp L1 should be off but is on". */
export function failWords(message: string, circuit: CircuitFile | null, inverted: (name: string) => boolean = () => false): string {
  const m = message.match(/(\S+) should be (-?\d+) but is (-?\d+)/);
  if (!m) return message;
  const port = circuit?.ports.find((p) => p.name === m[1]);
  const say = (v: string) => valueWords(port, Number(v), inverted(m[1]));
  return `Check failed: ${nameLabel(circuit, m[1])} should be ${say(m[2])} but is ${say(m[3])}`;
}
