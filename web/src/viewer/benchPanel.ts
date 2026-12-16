/**
 * The circuit debugger: step through a circuit's last bench run tick by tick and see its blocks as the game had them;
 * pick blocks to watch or break on; continue to the next breakpoint; build a test from inputs, waits and what the run
 * shows; run it on the bench and save the test file (the last two need the dev server).
 */
import { type BenchMark, BenchRun, loadBenchRun } from "./benchRun";
import { icon } from "../icons/icons";
import {
  OPS,
  breakpointHits,
  cellOf,
  describe,
  expectAt,
  forBench,
  joinCondition,
  splitCondition,
  stateValue,
  targets,
  valueAt,
  watchName,
  type Breakpoint,
  type Port,
  type CircuitFile,
  type Hit,
  type Op,
  type Step,
  type Test,
  CONDITIONS,
  breakpointFor,
  conditionOf,
  propValue,
  watchableProps,
  type Cell,
  type ConditionKind,
} from "./benchDebug";
import { type BlockId, blockIds, cellKey, idLabel } from "./benchIds";
import { NAME_WIDTH, eventsSvg, rulerSvg, trackSvg } from "./benchTimeline";
import { eventsOf, failedStep, pointAt, signalsOf, type Signal, type SignalPoint, type TimelineEvent } from "./benchWaves";
import { mapGrid, mapLayers, type MapSize, type StateAt } from "./benchMap";
import type { CalloutInfo } from "./blockCallout";
import {
  KIND_WORDS,
  copyOf,
  duration,
  firstValue,
  freeName,
  isStrength,
  kindOfStep,
  moveStep,
  newExpect,
  newSet,
  plannedTicks,
  pressable,
  seconds,
  settable,
  startTicks,
  stepResults,
  truthToSteps,
  type InstructionKind,
  type StepResult,
} from "./benchBuilder";
import {
  TRUTH_ROW_TICKS,
  blockWord,
  checksSomething,
  failWords,
  inputChoices,
  logWords,
  nameLabel,
  portLabel,
  stateWords,
  stepWords,
  testTitle,
  testWords,
  truthRows,
  valueWords,
  type Truth,
} from "./benchWords";

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type PickedBlock = { x: number; y: number; z: number; state: string };

export type BenchHooks = {
  /** Show the run at a tick, or (null) the schematic as saved. */
  onTick: (run: BenchRun | null, tick: number) => void;
  /** Outline the selected block in the 3D view (null to clear). */
  onSelect: (cell: [number, number, number] | null) => void;
  /** The tag hanging off the selected block in the 3D view: its name and state at the replay's tick (null to hide). */
  onCallout?: (info: CalloutInfo | null) => void;
  /** Outline the watched and breakpoint cells (empty to clear). */
  onCells: (cells: [number, number, number][]) => void;
  /** Reload the viewer's block models (a bench run baked new states). */
  reloadAssets: () => Promise<void>;
  /** The open schematic as saved: its size and the block at a cell. */
  schematic: () => { size: MapSize; stateAt: StateAt } | null;
  /** Where the Debug side panel goes (the right column), so the dock below keeps its width for the timeline. */
  sideHost: () => HTMLElement | null;
  /** The dock's height in pixels from the bottom of the window (0 when hidden), so the 3D view can centre above it. */
  onDock: (height: number) => void;
};

export type BenchPanel = {
  /** Loads the stamp's test file and last bench run; shows the panel's toolbar when there is either. */
  show: (stamp: { id: string; schem: string; title?: string }) => Promise<void>;
  hide: () => void;
  /** True while the panel waits for a block to be clicked in the view. */
  picking: () => boolean;
  pick: (block: PickedBlock) => void;
  /** Selects a block and opens its watch and pause menu at the pointer (a right-click in the 3D view). */
  menu: (block: PickedBlock, clientX: number, clientY: number) => void;
};

type Tab = "debug" | "test";

const DOCK_MIN = 160;
const dockMax = () => Math.max(DOCK_MIN, Math.round(window.innerHeight * 0.75));

async function loadCircuit(schem: string): Promise<CircuitFile | null> {
  const get = (url: string) => fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const file = await get(schem.replace(/\.schem$/, ".circuit.json"));
  if (file?.ports && file.tests) return file as CircuitFile;
  const stamp = await get(schem.replace(/schematic\.schem$/, "stamp.json"));
  return stamp?.circuit?.ports ? ({ format: "stamp-circuit/1", ...stamp.circuit, tests: stamp.circuit.tests ?? [] } as CircuitFile) : null;
}


export function mountBenchPanel(parent: HTMLElement, hooks: BenchHooks): BenchPanel {
  const panel = document.createElement("section");
  panel.className = "bench-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Circuit debugger");
  parent.append(panel);
  /** The Debug side panel: the map and the inspector, in the right column while debugging. */
  const side = document.createElement("aside");
  side.className = "bench-side";
  side.hidden = true;
  side.setAttribute("aria-label", "Debug");
  /** The selected block, at the bottom right of the right column where the Block panel sits outside debugging. */
  const selBox = document.createElement("aside");
  selBox.className = "hud-info bench-selected";
  selBox.hidden = true;
  selBox.setAttribute("aria-label", "Selected block");
  let stampTitle = "";

  let run: BenchRun | null = null;
  let circuit: CircuitFile | null = null;
  let saved = "";
  let stampId = "";
  let tick = 0;
  let open = false;
  let collapsed = localStorage.getItem("bench-collapsed") === "yes";
  let dockHeight = Number(localStorage.getItem("bench-dock-h")) || 320;
  let tab: Tab = localStorage.getItem("bench-tab") === "test" ? "test" : "debug";
  /** The test the toolbar runs and jumps to: its index in the file, or -1 for all of them. */
  let testPick = -1;
  let timer = 0;
  /** Pixels per tick on the timeline; 0 fits the whole run in the width. */
  let zoom = 0;
  let pxPerTick = 1;
  let speed = Number(localStorage.getItem("bench-speed")) || 1;
  let signals: Signal[] = [];
  /** The selected block's property the inspector watches and pauses on, and the pause condition being set up. */
  let pickProp = "";
  let pickCond: ConditionKind = "becomes";
  let pickValue = 1;
  /** Whether play stops at a failed check, like a debugger stopping on an exception. */
  let pauseOnFail = localStorage.getItem("bench-pause-fail") !== "off";
  const menu = document.createElement("div");
  menu.className = "bench-menu";
  menu.hidden = true;
  document.body.append(menu);
  let events: TimelineEvent[] = [];
  /** The selected block: one selection the inspector, map, 3D view, replay and Test Builder all show. */
  let picked: PickedBlock | null = null;
  let idCache: { stamp: string; list: BlockId[]; map: Map<string, BlockId> } = { stamp: "", list: [], map: new Map() };
  /** The test open in the Test Builder (its index in the file), and where the inline add menu is open in its sequence. */
  let editIndex = 0;
  let insertAt: number | null = null;
  /** The instruction being dragged to a new place. */
  let dragFrom = -1;
  /** Tests edited since the last run, whose results it no longer shows. */
  let stale = new WeakSet<Test>();
  let canRun = false;
  let busy = false;
  let status = "";
  let output = "";
  let hits: Hit[] = [];
  let loadToken = 0;
  let help = localStorage.getItem("bench-help") !== "hidden";
  let showMap = localStorage.getItem("bench-map") !== "hidden";
  let showInspector = localStorage.getItem("bench-inspector") !== "hidden";
  /** The map layer shown, or -1 for every layer. */
  let mapLayer = Number(localStorage.getItem("bench-map-layer") ?? 0);

  const dirty = () => Boolean(circuit) && JSON.stringify(forBench(circuit!)) !== saved;
  const ensureDebug = () => (circuit!.debug ??= {});
  const portOf = (name: string) => circuit?.ports.find((p) => p.name === name);
  /** A name's label: a port's ("Lamp L1"), a block id's ("Lamp #2"), or a watched block's, with its own name if it has one. */
  const label = (name: string): string => {
    const cell = circuit ? cellOf(circuit, name) : undefined;
    if (cell?.prop) {
      const id = idMap().get(cellKey(cell.x, cell.y, cell.z));
      const port = portAtCell(cell);
      return `${port ? portLabel(port) : id?.label ?? `${cell.x},${cell.y},${cell.z}`} · ${cell.prop}`;
    }
    if (idLabel(name)) return idName(name);
    if (circuit?.ports.some((p) => p.name === name)) return nameLabel(circuit, name);
    const id = cell && idMap().get(cellKey(cell.x, cell.y, cell.z));
    return id ? `${id.label} “${name}”` : name;
  };
  /** A block id's label: its port's ("Lamp L1") when it is one, else "Lamp #2". */
  const idName = (id: string): string => ids().find((b) => b.id === id)?.label ?? idLabel(id) ?? id;
  /** Whether a daylight detector port is inverted in the schematic (on at night). */
  const inverted = (name: string) => {
    const p = portOf(name);
    return Boolean(p && hooks.schematic()?.stateAt(p.x, p.y, p.z)?.includes("inverted=true"));
  };
  const words = (name: string, value: number | undefined) =>
    value === undefined ? "–" : portOf(name) ? valueWords(portOf(name), value, inverted(name)) : value === 0 ? "off" : value === 1 ? "on" : String(value);

  function recompute(): void {
    if (run && circuit) {
      hits = breakpointHits(run, circuit);
      run.setBreaks(hits);
    }
    const cells: [number, number, number][] = [];
    if (circuit && open) {
      const names = new Set<string>((circuit.debug?.watch ?? []).map(watchName));
      for (const bp of circuit.debug?.breakpoints ?? []) {
        for (const n of Object.keys(bp.when ?? {})) names.add(n);
        if (bp.changes) names.add(bp.changes);
      }
      for (const n of names) {
        const c = cellOf(circuit, n);
        if (c) cells.push([c.x, c.y, c.z]);
      }
    }
    hooks.onCells(cells);
  }

  function stop(): void {
    window.cancelAnimationFrame(timer);
    timer = 0;
  }

  function go(next: number): void {
    if (!run) return;
    tick = Math.max(0, Math.min(run.circuit.ticks, Math.round(next)));
    hooks.onTick(run, tick);
    update();
  }

  /**
   * Plays the replay at the chosen speed (1× is the game's own 20 ticks a second). Like a debugger's continue, it
   * stops at a pause point or a failed check. The view is redrawn once a frame, however many ticks that covers.
   */
  function play(): void {
    if (!run) return;
    if (timer) {
      stop();
      update();
      return;
    }
    if (tick >= run.circuit.ticks) go(0);
    const stops = new Set([
      ...run.marks.filter((m) => m.kind === "break" || (pauseOnFail && m.kind === "fail")).map((m) => m.tick),
      ...(pauseOnFail ? events.filter((e) => e.kind === "check" && !e.ok).map((e) => e.tick) : []),
    ]);
    let last = performance.now();
    let carry = 0;
    const frame = (now: number) => {
      if (!run) return stop();
      carry += ((now - last) / 1000) * 20 * speed;
      last = now;
      let next = tick;
      while (carry >= 1 && next < run.circuit.ticks) {
        carry -= 1;
        next += 1;
        if (stops.has(next)) {
          stop();
          go(next);
          return;
        }
      }
      if (next !== tick) go(next);
      if (tick >= run.circuit.ticks) {
        stop();
        update();
        return;
      }
      timer = window.requestAnimationFrame(frame);
    };
    timer = window.requestAnimationFrame(frame);
    update();
  }

  /** Every tick worth jumping to: marks (tests, inputs, outputs, pause points, failures) and checks. */
  function eventTicks(): number[] {
    return [...new Set([...(run?.marks ?? []).map((m) => m.tick), ...events.map((e) => e.tick)])].sort((a, b) => a - b);
  }

  const HELP: Record<Tab, string> = {
    debug: `<b>Debugger</b> replays the last time the circuit ran in Minecraft as a timeline, like a logic analyzer.
      Each row is a signal over time: on/off blocks as a high or low line, redstone power as steps from 0 to 15.
      The <b>Test</b> row shows what the test did: ▶ a test starts, ◆ it changes an input, ✓ a check passed, ✗ a check failed.
      Click or drag on the timeline to move the playhead: the 3D view, the map and the inspector follow it.
      Ctrl + wheel zooms. Select a block (click its name, the 3D view or the map) to add its row and compare when things change.`,
    test: `<b>A test</b> is a sequence of instructions the bench plays in a real Minecraft in the background (nothing in your world changes):
      <b class="tb-k set">SET</b> changes an input, <b class="tb-k wait">WAIT</b> lets ticks pass (20 ticks is 1 s), <b class="tb-k expect">EXPECT</b> checks an output.
      Edit any row in place; drag ⠿ or use ↑ ↓ to reorder; hover between rows and press + to insert. <b>Run test</b> plays it (about 30 s) and marks each check ✓ or ✗; <b>Save</b> writes the file.`,
  };

  function helpHtml(): string {
    return help
      ? `<div class="bench-help"><p>${HELP[tab]}</p><button type="button" class="bench-link" data-act="help-hide">Hide help</button></div>`
      : "";
  }

  /** Cells watched, and cells a pause point reads, as "x,y,z". */
  function debugCells(): { watched: Set<string>; breaks: Set<string> } {
    const watched = new Set<string>();
    const breaks = new Set<string>();
    if (!circuit) return { watched, breaks };
    for (const w of circuit.debug?.watch ?? []) {
      const c = cellOf(circuit, watchName(w));
      if (c) watched.add(cellKey(c.x, c.y, c.z));
    }
    for (const bp of circuit.debug?.breakpoints ?? []) {
      if (bp.enabled === false) continue;
      for (const n of [...Object.keys(bp.when ?? {}), ...(bp.changes ? [bp.changes] : [])]) {
        const c = cellOf(circuit, n);
        if (c) breaks.add(cellKey(c.x, c.y, c.z));
      }
    }
    return { watched, breaks };
  }

  /** The layers with something in them, bottom first. */
  function mapLayerList(): number[] {
    const schem = hooks.schematic();
    if (!schem) return [];
    const out: number[] = [];
    for (let y = 0; y < schem.size.height; y++) {
      let any = false;
      for (let z = 0; z < schem.size.length && !any; z++) {
        for (let x = 0; x < schem.size.width && !any; x++) {
          const st = schem.stateAt(x, y, z);
          if (st && !/:(air|cave_air|void_air|structure_void|light)$/.test(st)) any = true;
        }
      }
      if (any) out.push(y);
    }
    return out;
  }

  /**
   * The map in the Debug side panel: one layer at a time (or all), seen from above, live at the replay's tick, with the
   * selected block, inputs, outputs, watched blocks and pause points marked. Folds to its heading.
   */
  function mapHtml(): string {
    const schem = hooks.schematic();
    if (!schem || !circuit) return "";
    const fold = (shown: boolean) => `<button type="button" class="bench-side-fold" data-act="map-toggle" aria-expanded="${shown}" title="${shown ? "Fold the map away" : "Show the map"}">${shown ? "▾" : "▸"} <b>Circuit map</b></button>`;
    if (!showMap) return `<div class="bench-map-head">${fold(false)}<span class="bench-meta">2D, from above</span></div>`;
    const layers = mapLayerList();
    if (mapLayer >= 0 && !layers.includes(mapLayer)) mapLayer = layers[0] ?? 0;
    const at: StateAt = (x, y, z) => (run?.traced ? run.stateAt(x, y, z, tick) : undefined) ?? schem.stateAt(x, y, z);
    const shown = mapLayer < 0 ? layers : [mapLayer];
    const avail = (side.querySelector<HTMLElement>(".bench-side-body")?.clientWidth || 360) - 34;
    const { cols, cell } = mapGrid(shown.length, schem.size, avail, { min: shown.length > 1 ? 18 : 14 });
    const { watched, breaks } = debugCells();
    const drawn = mapLayers(schem.size, at, circuit.ports, cell, {
      ids: idMap(),
      selected: picked ? cellKey(picked.x, picked.y, picked.z) : undefined,
      watched,
      breaks,
      only: shown,
    });
    const index = layers.indexOf(mapLayer);
    const where = (y: number) => (y === layers[0] && layers.length > 1 ? " (bottom)" : y === layers[layers.length - 1] && layers.length > 1 ? " (top)" : "");
    const options = [`<option value="-1"${mapLayer < 0 ? " selected" : ""}>All ${layers.length} layers</option>`]
      .concat(layers.map((y) => `<option value="${y}"${mapLayer === y ? " selected" : ""}>Layer ${y + 1} of ${layers.length}${where(y)}${picked?.y === y ? " ★" : ""}</option>`))
      .join("");
    const caption = (y: number) => (shown.length > 1 ? `Layer ${y + 1}${where(y)}${picked?.y === y ? " ★" : ""}` : `Layer ${y + 1} of ${layers.length}${where(y)}`);
    return `<div class="bench-map-head">${fold(true)}
        <span class="bench-map-layers" role="group" aria-label="Layer">
          <button type="button" data-act="map-layer" data-layer="${layers[Math.max(0, index - 1)] ?? 0}" ${index > 0 ? "" : "disabled"} title="Layer below" aria-label="Layer below">▾</button>
          <select data-act="map-layer" aria-label="Layer shown" title="★ marks the selected block's layer">${options}</select>
          <button type="button" data-act="map-layer" data-layer="${layers[index + 1] ?? layers[layers.length - 1]}" ${index >= 0 && index < layers.length - 1 ? "" : "disabled"} title="Layer above" aria-label="Layer above">▴</button>
        </span></div>
      <p class="bench-map-about">The circuit drawn flat: each layer of blocks seen from above, north up. Click a block to select it.</p>
      <div class="bench-map" style="grid-template-columns: repeat(${cols}, ${schem.size.width * cell}px)">${drawn.map((l) => `<figure><figcaption>${caption(l.y)}</figcaption>${l.svg}</figure>`).join("")}</div>
      <p class="bench-map-key"><span class="k-sel"></span>selected <span class="k-in"></span>input <span class="k-out"></span>output <span class="k-watch"></span>watched <span class="k-break"></span>pause point</p>`;
  }

  const markWords = (m: BenchMark) =>
    m.kind === "fail" ? failWords(m.label, circuit, inverted)
      : m.kind === "input" ? logWords(m.label, circuit, inverted)
        : m.kind === "test" ? `Starting ${testWords(m.label, circuit)}`
          : m.kind === "output" ? m.label.split(",").map((kv) => { const [n, v] = kv.split("="); const w = words(n, Number(v)); return `${label(n)} ${/^(on|off)$/.test(w) ? "turns" : "is now"} ${w}`; }).join(", ")
            : m.label;

  /** A timeline event in words: "Starting Test 1: truth table", "Check: Lamp L1 is on ✓". */
  function eventWords(e: TimelineEvent): string {
    if (e.kind === "test") return `Starting ${testWords(e.test, circuit)}`;
    if (e.kind === "fail") return failWords(e.step, circuit, inverted);
    if (e.kind === "check") {
      const failure = e.ok ? undefined : run?.circuit.failures.find((f) => f.tick === e.tick && (f.test ?? "") === e.test);
      return failure ? failWords(failure.message, circuit, inverted) : `${stepLine(e.step, e.test)}: passed`;
    }
    if (e.kind === "input") return logWords(e.step, circuit, inverted);
    return e.kind === "break" ? `Pause point: ${e.step}` : `Logpoint: ${e.step}`;
  }

  const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

  function replayHtml(): string {
    if (!run) {
      return `<p class="bench-hint">No bench run of this stamp yet. ${canRun ? "Press <b>▶ Run</b>." : "Run <code>npm run stamp -- test --trace " + esc(stampId) + "</code>, or open the viewer with <code>npm run dev</code> to run it from here."}</p>`;
    }
    return `
      ${run.traced ? "" : `<p class="bench-hint">This run has no block trace, so the view stays as saved. Run it again with a trace (▶ Run, or <code>stamp test --trace</code>).</p>`}
      <div class="bench-controls">
        <button type="button" class="bench-tr" data-act="start" title="Back to the start (Home)" aria-label="To the start">⏮</button>
        <button type="button" class="bench-tr" data-act="prev" title="Previous event ([)" aria-label="Previous event">◂◆</button>
        <button type="button" class="bench-tr" data-act="back" title="Previous tick (,)" aria-label="Previous tick">−1</button>
        <button type="button" class="bench-tr bench-play" data-act="play" title="Play or pause (P); stops at pause points and failed checks" aria-label="Play">▶</button>
        <button type="button" class="bench-tr" data-act="fwd" title="Next tick (.)" aria-label="Next tick">+1</button>
        <button type="button" class="bench-tr" data-act="next" title="Next event (])" aria-label="Next event">◆▸</button>
        <button type="button" class="bench-tr" data-act="end" title="To the end (End)" aria-label="To the end">⏭</button>
        ${selectHtml("speed", SPEEDS.map(String), String(speed), `title="Playback speed: 1× is the game's 20 ticks a second" aria-label="Speed"`, SPEEDS.map((v) => `${v === 0.25 ? "¼" : v === 0.5 ? "½" : v}×`))}
        <span class="bench-tick"></span>
        <span class="wave-zoom" title="Zoom the timeline (Ctrl + wheel over it)">
          <button type="button" data-act="zoom-out" aria-label="Zoom out">−</button>
          <button type="button" data-act="zoom-fit">Fit</button>
          <button type="button" data-act="zoom-in" aria-label="Zoom in">+</button>
        </span>
      </div>
      <div class="bench-scope"><div class="wave"></div></div>
      <p class="bench-step"></p>
      <div class="bench-script-wrap"></div>
      <details class="bench-events"><summary>All events (${run.marks.length})</summary><ol class="bench-marks">${run.marks
        .map((m) => `<li><button type="button" class="${m.kind}" data-act="goto" data-tick="${m.tick}"><span>tick ${m.tick}</span> ${esc(markWords(m))}</button></li>`)
        .join("")}</ol></details>`;
  }

  /** The words beside a signal's name for its value at the tick. */
  function valueText(signal: Signal, point: SignalPoint | undefined): string {
    if (!point) return "–";
    if (signal.group === "Inputs" || signal.group === "Outputs") return words(signal.name, point.value);
    if (signal.kind === "power") return point.value ? `power ${point.value}` : "off";
    if (signal.kind === "number") return String(point.value);
    return point.value > 0 ? "on" : "off";
  }

  function signalLabel(signal: Signal): string {
    return signal.group === "Selected" ? idName(signal.name) : label(signal.name);
  }

  /** Builds the timeline: a ruler, the test's events, then each signal group. Keeps the scroll where it was. */
  function drawWave(): void {
    const host = panel.querySelector<HTMLElement>(".wave");
    if (!host || !run || !circuit) return;
    const oldScroll = host.querySelector<HTMLElement>(".wave-scroll");
    const keep = oldScroll ? [oldScroll.scrollLeft, oldScroll.scrollTop] : [0, 0];
    signals = signalsOf(run, circuit, picked, (c) => idOf(c)?.id);
    events = eventsOf(run);
    const ticks = Math.max(1, run.circuit.ticks);
    const fit = Math.max(100, host.clientWidth - NAME_WIDTH - 16) / ticks;
    pxPerTick = zoom ? Math.max(fit, zoom) : fit;
    const describe = (state: string, value: number) => (state ? stateWords(state) : String(value));
    const rows: string[] = [
      `<div class="wave-row wave-ruler-row"><div class="wave-name"><span class="bench-meta">tick</span></div><div class="wave-lane">${rulerSvg(ticks, pxPerTick)}</div></div>`,
      `<div class="wave-row"><div class="wave-name"><b>Test</b> <span class="wave-val wave-test"></span></div><div class="wave-lane">${eventsSvg(events, ticks, pxPerTick, eventWords)}</div></div>`,
    ];
    let group = "";
    for (const signal of signals) {
      if (signal.group !== group) {
        group = signal.group;
        rows.push(`<div class="wave-group"><span>${group}</span></div>`);
      }
      const cell = signal.cell;
      const name = `<b>${esc(signalLabel(signal))}</b> <span class="wave-val" data-key="${esc(signal.key)}"></span>`;
      rows.push(`<div class="wave-row${cell && isSelected(cell) ? " selected" : ""}">${cell
        ? `<button type="button" class="wave-name" data-act="select" data-x="${cell.x}" data-y="${cell.y}" data-z="${cell.z}" title="Select ${esc(signalLabel(signal))}">${name}</button>`
        : `<div class="wave-name">${name}</div>`}<div class="wave-lane">${trackSvg(signal, ticks, pxPerTick, describe)}</div></div>`);
    }
    host.innerHTML = `<div class="wave-scroll"><div class="wave-inner" style="width:${NAME_WIDTH + ticks * pxPerTick}px">${rows.join("")}<div class="wave-head"></div></div></div>`;
    const scroll = host.querySelector<HTMLElement>(".wave-scroll")!;
    scroll.scrollLeft = keep[0];
    scroll.scrollTop = keep[1];
  }

  /** Zooms the timeline by a factor, keeping the tick under the pointer (or the playhead) where it is. */
  function zoomBy(factor: number, clientX?: number): void {
    const scroll = panel.querySelector<HTMLElement>(".wave-scroll");
    if (!scroll || !run) return;
    const rect = scroll.getBoundingClientRect();
    const anchor = clientX !== undefined ? clientX - rect.left - NAME_WIDTH : tick * pxPerTick - scroll.scrollLeft;
    const anchorTick = (scroll.scrollLeft + anchor) / pxPerTick;
    zoom = Math.min(80, pxPerTick * factor);
    drawWave();
    const fresh = panel.querySelector<HTMLElement>(".wave-scroll");
    if (fresh) fresh.scrollLeft = anchorTick * pxPerTick - anchor;
    update();
  }

  /** The tick under a pointer on the timeline. */
  function tickAt(clientX: number): number | null {
    const inner = panel.querySelector<HTMLElement>(".wave-inner");
    if (!inner) return null;
    return Math.round((clientX - inner.getBoundingClientRect().left - NAME_WIDTH) / pxPerTick);
  }

  function selectHtml(act: string, options: string[], value: string, attrs = "", labels?: string[]): string {
    return `<select data-act="${act}" ${attrs}>${options
      .map((o, i) => `<option value="${esc(o)}"${o === value ? " selected" : ""}>${esc(labels?.[i] ?? o)}</option>`)
      .join("")}</select>`;
  }

  const CONDITION_WORDS: Record<ConditionKind, string> = {
    changes: "when it changes",
    becomes: "when it becomes",
    equals: "while it equals",
    exceeds: "when it goes above",
    below: "when it drops below",
    at: "at tick",
  };

  /** One pause point in the list, editable in place: on/off, what it waits for, and how often it hit in the run. */
  function breakpointHtml(bp: Breakpoint, i: number): string {
    const names = targets(circuit!);
    const kind = conditionOf(bp);
    const [target, cond] = bp.when ? Object.entries(bp.when)[0] ?? [names[0], 1] : [bp.changes ?? names[0], 1];
    const [op, n] = splitCondition(cond);
    const extra = bp.when && Object.keys(bp.when).length > 1 ? `<span class="bench-meta">+ ${Object.keys(bp.when).length - 1} more</span>` : "";
    const testNames = ["", ...circuit!.tests.map((t, k) => t.name || `test ${k + 1}`)];
    const count = hits.filter((h) => h.breakpoint === i);
    const hitsText = bp.hits === undefined ? "" : Array.isArray(bp.hits) ? `${bp.hits[0]}-${bp.hits[1]}` : String(bp.hits);
    const kinds: string[] = kind === "other" ? ["other", ...CONDITIONS] : [...CONDITIONS];
    const kindSelect = selectHtml("bp-kind", kinds, kind, `aria-label="Condition"`, kinds.map((k) => (k === "other" ? "when" : CONDITION_WORDS[k as ConditionKind])));
    const value = kind === "at"
      ? `<input type="number" min="0" data-act="bp-at" value="${bp.at}" aria-label="Tick">`
      : kind === "changes" ? ""
        : (kind === "other" ? selectHtml("bp-op", [...OPS], op) : "") + `<input type="number" data-act="bp-value" value="${n}" aria-label="Value">` + extra;
    return `<li class="bench-bp${bp.enabled === false ? " off" : ""}" data-bp="${i}">
      <div class="bench-bp-line">
        <input type="checkbox" data-act="bp-enabled" ${bp.enabled === false ? "" : "checked"} title="On or off" aria-label="On">
        <b>⏸</b>
        ${kind === "at" ? "" : selectHtml("bp-target", names, String(target), `aria-label="Block"`, names.map(label))}
        ${kindSelect}${value}
        <button type="button" class="bench-link" data-act="bp-first" ${count.length ? "" : "disabled"} title="Go to its first hit">${count.length} hit${count.length === 1 ? "" : "s"}</button>
        <button type="button" class="bench-x" data-act="bp-remove" aria-label="Remove pause point">×</button>
      </div>
      <details class="bench-bp-more"><summary>more</summary>
        <input type="text" class="bench-name" data-act="bp-name" value="${esc(bp.name ?? "")}" placeholder="${esc(describe(bp, label))}" aria-label="Name">
        ${selectHtml("bp-test", testNames, bp.test ?? "", "title=\"Only during this test\"", ["any test", ...circuit!.tests.map((t, k) => testTitle(t, k))])}
        <input type="text" class="bench-hits" data-act="bp-hits" value="${esc(hitsText)}" placeholder="every hit" title="Only these hits: 2, or 2-4" aria-label="Hits">
        <label title="A logpoint records the values but does not pause"><input type="checkbox" data-act="bp-log" ${bp.log ? "checked" : ""}> log only</label>
      </details>
    </li>`;
  }

  /** The watch on a block that follows a property, if there is one. */
  function watchOf(cell: { x: number; y: number; z: number }, prop: string): Cell | undefined {
    return (circuit?.debug?.watch ?? []).find((w): w is Cell => typeof w !== "string" && w.x === cell.x && w.y === cell.y && w.z === cell.z && w.prop === prop);
  }

  /** Watches a block's property (or shows a hidden watch again); returns the watch's name. */
  function watchProp(cell: { x: number; y: number; z: number }, prop: string, hidden = false): string {
    const existing = watchOf(cell, prop);
    if (existing) {
      if (!hidden) delete existing.hidden;
      return existing.name;
    }
    const debug = ensureDebug();
    debug.watch ??= [];
    const base = portAtCell(cell)?.name ?? idOf(cell)?.id ?? `${cell.x},${cell.y},${cell.z}`;
    let name = `${base}.${prop}`;
    while (targets(circuit!).includes(name)) name += "'";
    debug.watch.push({ name, x: cell.x, y: cell.y, z: cell.z, prop, ...(hidden ? { hidden: true } : {}) });
    return name;
  }

  /** Adds a pause point on a block's property; the property is watched (hidden if it was not) so the bench can read it. */
  function breakOn(cell: { x: number; y: number; z: number }, prop: string, kind: ConditionKind, value: number): void {
    const name = watchProp(cell, prop, !watchOf(cell, prop));
    const bp = breakpointFor(kind, name, value, tick);
    addBreakpoint({ name: `${label(name)} ${CONDITION_WORDS[kind]}${kind === "changes" ? "" : ` ${kind === "at" ? tick : value}`}`, ...bp });
  }

  /** The selected block's state now, before its last change, and the tick it changed. */
  function history(cell: { x: number; y: number; z: number }): { now?: string; before?: string; changed?: number } {
    const changes = run?.changesAt(cell.x, cell.y, cell.z) ?? [];
    let at = -1;
    for (let k = 0; k < changes.length && changes[k].tick <= tick; k++) at = k;
    if (at < 0) return { now: changes[0]?.value };
    return { now: changes[at].value, before: at > 0 ? changes[at - 1].value : undefined, changed: at > 0 ? changes[at].tick : undefined };
  }

  /** The properties the selected block offers, with the one in use first if none is chosen yet. */
  function propsOf(block: PickedBlock): string[] {
    const now = (run?.traced ? run.stateAt(block.x, block.y, block.z, tick) : undefined) ?? block.state;
    const props = watchableProps(now);
    if (!props.includes(pickProp)) pickProp = props[0] ?? "";
    return props;
  }

  /**
   * Starts the pause value from the selected block as it is at the playhead: a number's value now, or for on/off the
   * other value, so "when it becomes" stops at its next change.
   */
  function pickFromNow(): void {
    if (!picked || !pickProp) return;
    const now = (run?.traced ? run.stateAt(picked.x, picked.y, picked.z, tick) : undefined) ?? picked.state;
    const v = propValue(now, pickProp) ?? 0;
    pickValue = /^(lit|powered|extended|enabled|open|triggered|locked|inverted)$/.test(pickProp) ? (v ? 0 : 1) : v;
  }

  const propWords = (prop: string) => (prop === "power" ? "power (0–15)" : /^(lit|powered|extended|enabled|open|triggered|locked|inverted)$/.test(prop) ? `${prop} (on/off)` : prop);

  /** The selected block: what it is, where, its state now and before, and the watch and pause actions for it. */
  function pickedHtml(block: PickedBlock): string {
    const props = propsOf(block);
    const h = history(block);
    const now = h.now ?? block.state;
    const watch = pickProp ? watchOf(block, pickProp) : undefined;
    const value = pickProp ? propValue(now, pickProp) : undefined;
    const bool = /^(lit|powered|extended|enabled|open|triggered|locked|inverted)$/.test(pickProp);
    const names = new Set((circuit?.debug?.watch ?? []).filter((w): w is Cell => typeof w !== "string" && w.x === block.x && w.y === block.y && w.z === block.z).map((w) => w.name));
    const port = portAtCell(block);
    if (port) names.add(port.name);
    const mine = (circuit?.debug?.breakpoints ?? []).map((bp, k) => [bp, k] as const).filter(([bp]) => [...Object.keys(bp.when ?? {}), bp.changes].some((n) => n && names.has(n)));
    return `<div class="bench-picked">
      <div class="bench-picked-head">${selectedHead(block)}
        <button type="button" class="bench-x" data-act="pick-cancel" aria-label="Clear the selection">×</button></div>
      <dl class="bench-facts">
        <dt>Now</dt><dd>${esc(stateWords(now))}</dd>
        <dt>Before</dt><dd>${h.before ? esc(stateWords(h.before)) : `<span class="bench-meta">no change yet</span>`}</dd>
        <dt>Changed</dt><dd>${h.changed !== undefined ? `<button type="button" class="bench-link" data-act="goto" data-tick="${h.changed}">at tick ${h.changed}</button>` : `<span class="bench-meta">${run?.traced ? "not yet in this run" : "no trace in this run"}</span>`}</dd>
      </dl>
      ${props.length ? `<div class="sel-form">
          <span class="sel-label">Property</span>
          <span class="sel-ctl">${selectHtml("pick-prop", props, pickProp, `aria-label="Property" class="sel-wide"`, props.map(propWords))}
            <span class="bench-state sel-value${(value ?? 0) > 0 ? " on" : ""}">${value === undefined ? "–" : bool ? (value ? "on" : "off") : value}</span></span>
          <span class="sel-label">Watch</span>
          <span class="sel-ctl">${watch && !watch.hidden
            ? `<button type="button" class="sel-btn sel-eye on" data-act="pick-unwatch" aria-pressed="true" title="On the timeline under Watches. Click to stop watching.">${icon("eye", 18)}<span>Watching</span></button>`
            : `<button type="button" class="sel-btn sel-eye" data-act="pick-watch" aria-pressed="false" title="Add it to the timeline under Watches">${icon("eyeClosed", 18)}<span>Not watched</span></button>`}</span>
          <span class="sel-label">Pause</span>
          <span class="sel-ctl">${selectHtml("pick-cond", CONDITIONS.filter((c) => c !== "at"), pickCond, `aria-label="Condition" class="sel-cond"`, CONDITIONS.filter((c) => c !== "at").map((c) => CONDITION_WORDS[c]))}
            ${pickCond === "changes" ? `<span class="sel-val-slot"></span>` : bool
              ? selectHtml("pick-value", ["1", "0"], String(pickValue ? 1 : 0), `aria-label="Value" class="sel-val-slot"`, ["on", "off"])
              : `<input type="number" class="sel-val-slot" data-act="pick-value" value="${pickValue}" min="0" aria-label="Value">`}
</span>
          <span></span>
          <span class="sel-ctl"><button type="button" class="sel-btn sel-add" data-act="pick-break" title="Add a pause point: the replay stops when this happens">${icon("pause", 16)}<span>Add pause point</span></button></span>
        </div>`
        : `<p class="bench-meta">This block has no state to watch.</p>`}
      ${mine.length ? `<ol class="bench-bps">${mine.map(([bp, k]) => breakpointHtml(bp, k)).join("")}</ol>` : ""}
    </div>`;
  }

  /**
   * A block in the same four columns wherever it is listed: its name, input or output (blank for neither), its
   * state at the replay's tick, and where it is (x,y,z).
   */
  function blockCells(name: string, port: Port | undefined, now: string, at: { x: number; y: number; z: number }): string {
    return `<b class="bb-name">${esc(name)}</b>
      <span class="bb-type">${port ? `<span class="bench-chip ${port.kind}">${port.kind}</span>` : ""}</span>
      <span class="bb-state"><span class="bench-state${stateValue(now) > 0 ? " on" : ""}">${esc(stateWords(now))}</span></span>
      <span class="bb-pos" title="x, y, z">${at.x},${at.y},${at.z}</span>`;
  }

  /** The selected block's name, port, state at the replay's tick and where it is, in the Blocks list's columns. */
  function selectedHead(block: PickedBlock): string {
    const id = idOf(block);
    const now = (run?.traced ? run.stateAt(block.x, block.y, block.z, tick) : undefined) ?? block.state;
    const port = portAtCell(block);
    return `<span class="bench-block-row">${blockCells(id ? id.label : port ? portLabel(port) : blockWord(block.state), port, now, block)}</span>`;
  }

  function inspectorHtml(): string {
    if (!circuit) return `<p class="bench-hint">This stamp has no circuit test file. Write one with <code>npm run stamp -- circuit new</code>.</p>`;
    const watches = circuit.debug?.watch ?? [];
    const breakpoints = circuit.debug?.breakpoints ?? [];
    return `
      <h4>Watches <span class="bench-meta">${watches.length}</span></h4>
      ${watches.length ? `<ul class="bench-watches">${watches.map((w, i) => {
        const name = watchName(w);
        const cell = cellOf(circuit!, name);
        const v = run ? valueAt(run, circuit!, name, tick) : undefined;
        const hidden = typeof w !== "string" && w.hidden;
        const shown = cell ? selectButton(cell, `<b>${esc(label(name))}</b> <span class="bench-state${(v ?? 0) > 0 ? " on" : ""}">${esc(watchValueWords(name, v))}</span>`) : `<b>${esc(label(name))}</b>`;
        return `<li class="${cell && isSelected(cell) ? "selected" : ""}${hidden ? " hidden-watch" : ""}" data-i="${i}">
          <button type="button" class="bench-eye" data-act="watch-hide" data-i="${i}" title="${hidden ? "Hidden: click to show it on the timeline" : "On the timeline: click to hide it"}" aria-pressed="${!hidden}">${icon(hidden ? "eyeClosed" : "eye", 18)}</button>
          ${shown}
          <span class="bench-order">
            <button type="button" data-act="watch-up" data-i="${i}" ${i ? "" : "disabled"} aria-label="Move up">▲</button>
            <button type="button" data-act="watch-down" data-i="${i}" ${i < watches.length - 1 ? "" : "disabled"} aria-label="Move down">▼</button>
          </span>
          <button type="button" class="bench-x" data-act="watch-remove" data-i="${i}" aria-label="Stop watching ${esc(label(name))}">×</button></li>`;
      }).join("")}</ul>` : `<p class="bench-meta bench-pad">None. Select a block and click <b>Not watched</b> in the Selected panel.</p>`}
      <h4>Pause points <span class="bench-meta">${breakpoints.length}</span></h4>
      <label class="bench-pad bench-check"><input type="checkbox" data-act="pause-fail" ${pauseOnFail ? "checked" : ""}> Pause on a failed check</label>
      ${breakpoints.length ? `<ol class="bench-bps">${breakpoints.map(breakpointHtml).join("")}</ol>` : `<p class="bench-meta bench-pad">None. Select a block and add one in the Selected panel.</p>`}
      <h4>Blocks <span class="bench-meta">${ids().length}</span></h4>
      <ul class="bench-blocks">${ids().map((b) => {
        const now = (run?.traced ? run.stateAt(b.x, b.y, b.z, tick) : undefined) ?? b.state;
        return `<li class="${isSelected(b) ? "selected" : ""}"><button type="button" class="bench-block-row" data-act="select" data-x="${b.x}" data-y="${b.y}" data-z="${b.z}"${b.port?.description ? ` title="${esc(b.port.description)}"` : ""}>${blockCells(b.label, b.port, now, b)}</button></li>`;
      }).join("")}</ul>`;
  }

  /** A watch's value in words: on/off for a switch-like property, the number for power and counts. */
  function watchValueWords(name: string, v: number | undefined): string {
    const prop = circuit ? cellOf(circuit, name)?.prop : undefined;
    if (v === undefined) return "–";
    if (!prop) return words(name, v);
    if (/^(lit|powered|extended|enabled|open|triggered|locked|inverted)$/.test(prop)) return v ? "on" : "off";
    return prop === "power" ? `power ${v}` : String(v);
  }

  /** The quick menu for a block, opened by right-clicking it in the 3D view or on the map. */
  function openMenu(clientX: number, clientY: number): void {
    if (!picked || !circuit) return;
    const props = propsOf(picked).slice(0, 3);
    const id = idOf(picked);
    const items: string[] = [];
    for (const prop of props) {
      const w = watchOf(picked, prop);
      items.push(w && !w.hidden
        ? `<button type="button" data-act="menu-unwatch" data-prop="${prop}">Remove watch on ${esc(prop)}</button>`
        : `<button type="button" data-act="menu-watch" data-prop="${prop}">👁 Watch ${esc(propWords(prop))}</button>`);
    }
    const main = props[0];
    if (main) {
      items.push(`<button type="button" data-act="menu-break" data-prop="${main}" data-cond="changes">⏸ Pause when ${esc(main)} changes</button>`);
      if (main === "power") items.push(`<button type="button" data-act="menu-break" data-prop="power" data-cond="exceeds" data-n="0">⏸ Pause when it gets power</button>`);
      else items.push(`<button type="button" data-act="menu-break" data-prop="${main}" data-cond="becomes" data-n="1">⏸ Pause when it turns on</button>`);
    }
    menu.innerHTML = `<div class="bench-menu-head">${esc(id?.label ?? blockWord(picked.state))}</div>${items.join("") || `<span class="bench-meta">Nothing to watch here.</span>`}`;
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.min(clientX, window.innerWidth - r.width - 8)}px`;
    menu.style.top = `${Math.min(clientY, window.innerHeight - r.height - 8)}px`;
  }

  function closeMenu(): void {
    menu.hidden = true;
  }

  /** A button that selects the block at a cell, wrapping what it shows. */
  function selectButton(cell: { x: number; y: number; z: number }, inner: string): string {
    return `<button type="button" class="bench-select" data-act="select" data-x="${cell.x}" data-y="${cell.y}" data-z="${cell.z}">${inner}</button>`;
  }

  const isSelected = (cell: { x: number; y: number; z: number }) => Boolean(picked && picked.x === cell.x && picked.y === cell.y && picked.z === cell.z);
  const portAtCell = (cell: { x: number; y: number; z: number }) => circuit?.ports.find((p) => p.x === cell.x && p.y === cell.y && p.z === cell.z);
  const idOf = (cell: { x: number; y: number; z: number }) => idMap().get(cellKey(cell.x, cell.y, cell.z));

  /** The block ids of the open schematic, worked out once per stamp. */
  function ids(): BlockId[] {
    if (idCache.stamp !== stampId || !idCache.list.length) {
      const schem = hooks.schematic();
      idCache = { stamp: stampId, list: schem && circuit ? blockIds(schem.size, schem.stateAt, circuit.ports) : [], map: new Map() };
      for (const b of idCache.list) idCache.map.set(cellKey(b.x, b.y, b.z), b);
    }
    return idCache.list;
  }

  function idMap(): Map<string, BlockId> {
    ids();
    return idCache.map;
  }

  /** Selects the block at a cell in every view: the inspector, the map, the 3D view and the Test Builder. */
  function select(x: number, y: number, z: number): void {
    const state = (run?.traced ? run.stateAt(x, y, z, tick) : undefined) ?? hooks.schematic()?.stateAt(x, y, z);
    if (!state || /:(air|cave_air|void_air)$/.test(state)) return;
    picked = { x, y, z, state: hooks.schematic()?.stateAt(x, y, z) ?? state };
    propsOf(picked);
    pickFromNow();
    if (mapLayer >= 0) mapLayer = y;
    hooks.onSelect([x, y, z]);
    render();
  }

  function clearSelection(): void {
    picked = null;
    hooks.onSelect(null);
    render();
  }

  /** The Debugger workspace: the replay on the left, what to watch and pause on at the right. */
  function debuggerHtml(): string {
    return `<div class="bench-debugger"><div class="bench-replay">${replayHtml()}</div></div>`;
  }

  /**
   * The Debug side panel in the right column while debugging: the map, then the inspector (selected block, ports,
   * watches, pause points, blocks). It stands in for the shopping list and block info, which come back on leaving.
   */
  function sideHtml(): string {
    return `<header class="bench-side-head"><div><h2>Debug</h2><p class="meta">${esc(stampTitle || stampId)}</p></div>
        <button type="button" data-act="close" title="Stop debugging: back to the shopping list and the schematic as saved">Exit debug</button></header>
      <div class="bench-side-body bench-body">
        <section class="bench-map-wrap">${mapHtml()}</section>
        <section class="bench-inspect">
          <div class="bench-map-head"><button type="button" class="bench-side-fold" data-act="inspector-toggle" aria-expanded="${showInspector}" title="${showInspector ? "Fold" : "Show"} the inspector">${showInspector ? "▾" : "▸"} <b>Inspector</b></button></div>
          ${showInspector ? `<div class="bench-inspector">${inspectorHtml()}</div>` : ""}
        </section>
      </div>`;
  }

  /** The Selected panel's body: the picked block with its state, watch and pause tools, or how to pick one. */
  function selectedHtml(): string {
    return picked
      ? pickedHtml(picked)
      : `<p class="bench-meta">Click a block in the 3D view, on the map or in the Blocks list. Right-click one for a quick watch or pause.</p>`;
  }

  function renderSelected(on: boolean): void {
    selBox.hidden = !on || !circuit;
    selBox.innerHTML = selBox.hidden ? "" : `<h2 class="hud-info-head">Selected</h2><div class="bench-body bench-selected-body">${selectedHtml()}</div>`;
  }

  /** Shows the Debug side panel while debugging, in the right column in place of the stamp's lists. */
  function renderSide(): void {
    const host = hooks.sideHost();
    const on = open && !panel.hidden && Boolean(circuit || run) && Boolean(host);
    if (host && side.parentElement !== host) host.append(side);
    if (host && selBox.parentElement !== host) host.append(selBox);
    document.body.classList.toggle("bench-debugging", on);
    side.hidden = !on;
    renderSelected(on);
    if (!on) {
      side.innerHTML = "";
      return;
    }
    const body = side.querySelector(".bench-side-body");
    const top = body?.scrollTop ?? 0;
    side.innerHTML = sideHtml();
    side.querySelector(".bench-side-body")!.scrollTop = top;
  }

  /** The test open in the Test Builder, or undefined when the file has none. */
  function editing(): Test | undefined {
    if (!circuit?.tests.length) return undefined;
    editIndex = Math.max(0, Math.min(editIndex, circuit.tests.length - 1));
    return circuit.tests[editIndex];
  }

  /** The name the bench logs a test under. */
  function benchName(t: Test, i: number): string {
    return t.name || `test ${i + 1}`;
  }

  /** What the last run did with each instruction of a test, or null when it did not run it as it is now. */
  function resultsOf(t: Test, i: number): StepResult[] | null {
    if (!run || stale.has(t) || !t.steps) return null;
    const name = benchName(t, i);
    const log = (run.circuit.log ?? []).filter((e) => e.test === name && !e.step.startsWith("start "));
    return stepResults(t.steps, log, (at, step) => failedStep(run!.circuit.failures, run!.circuit.log ?? [], at, name, step));
  }

  /** Whether the last run passed a test: true, false, or undefined when it did not run it. */
  function passedTest(t: Test, i: number): boolean | undefined {
    if (!run || stale.has(t)) return undefined;
    const name = benchName(t, i);
    if (!(run.circuit.log ?? []).some((e) => e.test === name)) return undefined;
    return !run.circuit.failures.some((f) => (f.test ?? "") === name);
  }

  /** The Test Builder workspace: the saved tests at the left, the open test's details and instruction sequence at the right. */
  function testHtml(): string {
    if (!circuit) return `<p class="bench-hint">This stamp has no circuit test file. Write one with <code>npm run stamp -- circuit new</code>.</p>`;
    const t = editing();
    const list = circuit.tests.map((test, i) => {
      const passed = passedTest(test, i);
      const size = test.truth ? `truth table · ${(test.truth as Truth).rows.length} rows` : `${test.steps?.length ?? 0} instruction${test.steps?.length === 1 ? "" : "s"}`;
      return `<li><button type="button" data-act="tb-pick" data-i="${i}" aria-current="${i === editIndex}" class="${i === editIndex ? "on" : ""}">
          <span class="tb-test-name" data-name-of="${i}">${esc(testTitle(test, i))}</span>
          <span class="bench-meta">${size} · ${seconds(plannedTicks(test))}</span>
          ${passed === undefined ? "" : `<span class="tb-result ${passed ? "pass" : "fail"}" title="${passed ? "Passed" : "Failed"} on the last run">${passed ? "✓" : "✗"}</span>`}
        </button></li>`;
    }).join("");
    return `<div class="tb">
      <nav class="tb-tests" aria-label="Saved tests">
        <div class="tb-tests-head"><b>Tests</b> <button type="button" data-act="tb-new" title="Start a new, empty test">+ New</button></div>
        <ol>${list || `<li class="bench-meta">No tests yet.</li>`}</ol>
      </nav>
      <div class="tb-main">${t ? editorHtml(t, editIndex) : `<p class="bench-hint">This file has no tests yet. Press <b>+ New</b> to write one.</p>`}</div>
    </div>`;
  }

  function editorHtml(t: Test, index: number): string {
    const steps = t.steps ?? [];
    const results = resultsOf(t, index);
    const starts = startTicks(steps);
    const counts = { set: 0, wait: 0, expect: 0, other: 0 };
    for (const s of steps) counts[kindOfStep(s)]++;
    const planned = plannedTicks(t);
    const gap = (at: number) => insertAt === at
      ? `<li class="tb-gap open">${addButtons(at)} <button type="button" class="bench-link" data-act="tb-insert-cancel">cancel</button></li>`
      : `<li class="tb-gap"><button type="button" data-act="tb-insert" data-at="${at}" title="Insert an instruction here" aria-label="Insert an instruction before ${at + 1}">+</button></li>`;
    const sequence = t.truth
      ? `<div class="tb-truth">${testBodyHtml(t)}
          <p class="bench-row"><button type="button" data-act="tb-unroll" title="Write each row out as SET, WAIT and EXPECT instructions; the bench plays them exactly as it plays the table">Edit as instructions</button>
          <span class="bench-meta">A truth table runs each row as SET the inputs, WAIT ${duration((t.truth as Truth).ticks ?? TRUTH_ROW_TICKS)}, EXPECT the outputs.</span></p></div>`
      : `<ol class="tb-seq">${gap(0)}${steps.map((s, i) => rowHtml(s, i, i === steps.length - 1, starts[i], results?.[i]) + gap(i + 1)).join("")}</ol>
        ${steps.length ? "" : `<p class="bench-meta bench-pad">No instructions yet: add them below. A test usually goes SET an input, WAIT, EXPECT an output, and again.</p>`}`;
    const warn = !t.truth && steps.length && !checksSomething(steps) ? `<span class="bench-warn">No EXPECT yet, so this test always passes.</span>` : "";
    const last = results ? `<span class="bench-meta">Results from the last run: click a tick to see it in the Debugger.</span>` : stale.has(t) ? `<span class="bench-meta">Changed since the last run.</span>` : "";
    return `<div class="tb-meta">
        <label class="tb-field"><span>Name</span><input type="text" data-act="tb-name" value="${esc(t.name ?? "")}" placeholder="e.g. lamps light at night" aria-label="Test name"></label>
        <label class="tb-field tb-desc"><span>Description</span><textarea rows="2" data-act="tb-description" placeholder="What the test shows, e.g. the lamps come on when it gets dark and go off at day" aria-label="Description">${esc(t.description ?? "")}</textarea></label>
        <div class="tb-test-acts">
          <button type="button" data-act="tb-duplicate" title="Copy this test as a new one">⧉ Duplicate</button>
          <button type="button" data-act="tb-delete" title="Remove this test from the file (nothing is written until Save)">Delete</button>
        </div>
      </div>
      <div class="tb-summary">
        <span><b>${t.truth ? (t.truth as Truth).rows.length * 3 : steps.length}</b> instruction${steps.length === 1 ? "" : "s"}</span>
        ${t.truth ? "" : `<span class="tb-count set">${counts.set} SET</span><span class="tb-count wait">${counts.wait} WAIT</span><span class="tb-count expect">${counts.expect} EXPECT</span>`}
        <span>waits <b>${duration(planned)}</b> in all</span>
        ${last} ${warn}
      </div>
      ${sequence}
      ${t.truth ? "" : `<div class="tb-add"><span class="bench-meta">Add at the end:</span> ${addButtons(steps.length)} ${selectionAdds()}</div>`}
      <div class="tb-foot">
        ${canRun ? `<button type="button" class="tb-run" data-act="tb-run" ${busy ? "disabled" : ""} title="Run this test in a headless Minecraft server (about half a minute); the Debugger replays it">${busy ? "Running…" : "▶ Run test"}</button>` : `<span class="bench-meta">Run and Save need the dev server.</span>`}
        ${canRun ? `<button type="button" data-act="save" ${dirty() && !busy ? "" : "disabled"} title="Write schematic.circuit.json (the old one is kept in build/bench/backups)">Save</button>` : ""}
        <span class="bench-meta">${dirty() ? "Unsaved changes." : "Saved."}</span>
      </div>`;
  }

  /** Buttons that add a SET, WAIT, EXPECT or note at a position. */
  function addButtons(at: number): string {
    return (["set", "wait", "expect", "other"] as InstructionKind[])
      .map((k) => `<button type="button" class="tb-new ${k}" data-act="tb-add" data-kind="${k}" data-at="${at}">+ ${KIND_WORDS[k]}</button>`).join("");
  }

  /** Quick adds for the selected block: SET it if it is an input, EXPECT it as the replay shows it now. */
  function selectionAdds(): string {
    const out: string[] = [];
    if (picked) {
      const port = portAtCell(picked);
      const name = port?.name ?? idOf(picked)?.id;
      if (name && port?.kind === "input") out.push(`<button type="button" class="tb-new set" data-act="tb-add" data-kind="set" data-name="${esc(name)}">+ SET ${esc(label(name))}</button>`);
      else if (name) out.push(`<button type="button" class="tb-new expect" data-act="tb-add" data-kind="expect" data-name="${esc(name)}">+ EXPECT ${esc(label(name))}</button>`);
    }
    if (run) out.push(`<button type="button" class="tb-new expect" data-act="tb-add-replay" title="EXPECT every output as the replay shows it at tick ${tick}">+ EXPECT outputs as at tick ${tick}</button>`);
    return out.length ? `<span class="tb-quick">${out.join("")}</span>` : "";
  }

  /** One instruction as an editable row. */
  function rowHtml(s: Step, i: number, lastRow: boolean, start: number, result: StepResult | undefined): string {
    const kind = kindOfStep(s);
    const res = result
      ? `<button type="button" class="tb-result${result.ok === undefined ? "" : result.ok ? " pass" : " fail"}" data-act="tb-goto" data-tick="${result.tick}" title="Show tick ${result.tick} in the Debugger">${result.ok === undefined ? "" : result.ok ? "✓ " : "✗ "}tick ${result.tick}</button>`
      : "";
    return `<li class="tb-row ${kind}" data-step="${i}">
      <span class="tb-grip" draggable="true" title="Drag to move" aria-hidden="true">⠿</span>
      <span class="tb-num">${i + 1}</span>
      <span class="tb-kind">${KIND_WORDS[kind]}</span>
      <span class="tb-edit">${editHtml(s, kind)}</span>
      <span class="tb-at" title="Starts ${duration(start)} into the test">+${seconds(start)}</span>
      ${res}
      <span class="tb-acts">
        <button type="button" class="bench-x" data-act="tb-up" ${i ? "" : "disabled"} title="Move up" aria-label="Move up">↑</button>
        <button type="button" class="bench-x" data-act="tb-down" ${lastRow ? "disabled" : ""} title="Move down" aria-label="Move down">↓</button>
        <button type="button" class="bench-x" data-act="tb-copy" title="Duplicate" aria-label="Duplicate">⧉</button>
        <button type="button" class="bench-x" data-act="tb-remove" title="Delete" aria-label="Delete">×</button>
      </span>
    </li>`;
  }

  /** The controls that edit an instruction in place. */
  function editHtml(s: Step, kind: InstructionKind): string {
    const ports = circuit!.ports;
    if ("run" in s) {
      const n = Math.max(1, Number(s.run) || 1);
      return `wait <input type="number" min="1" step="1" value="${n}" data-act="tb-ticks" aria-label="Ticks"> ticks
        <span class="tb-or">=</span> <input type="number" min="0.05" step="0.05" value="${n / 20}" data-act="tb-seconds" aria-label="Seconds"> s`;
    }
    if ("press" in s || "bump" in s) {
      const mode = "press" in s ? "press" : "bump";
      const names = [...new Set([...(mode === "press" ? pressable(ports) : ports.filter((p) => p.kind === "input")).map((p) => p.name), String(s[mode])])];
      return `${modeSelect(mode)} ${selectHtml("tb-target", names, String(s[mode]), `data-key="${esc(String(s[mode]))}" aria-label="Input"`, names.map(label))}`;
    }
    if ("set" in s) {
      const set = s.set as Record<string, number>;
      const inputs = settable(ports);
      const pairs = Object.entries(set).map(([name, v]) => {
        const names = [...new Set([...inputs.map((p) => p.name), name])];
        const p = portOf(name);
        const choices = p ? inputChoices(p, inverted(name)) : "number";
        const value = Array.isArray(choices)
          ? selectHtml("tb-value", choices.map((c) => String(c.value)), String(v), `data-key="${esc(name)}" aria-label="Value"`, choices.map((c) => c.label))
          : `<input type="number" min="0" max="${choices === "number" && /container|chest|barrel|hopper|dropper|dispenser|shulker/.test(p?.block ?? "") ? 64 : 15}" value="${v}" data-act="tb-value" data-key="${esc(name)}" aria-label="Value">${choices === "number" ? " items" : ""}`;
        return `<span class="tb-pair">${selectHtml("tb-target", names, name, `data-key="${esc(name)}" aria-label="Input"`, names.map(label))} to ${value}
          ${Object.keys(set).length > 1 ? `<button type="button" class="bench-x" data-act="tb-unpair" data-key="${esc(name)}" title="Take this input out" aria-label="Take ${esc(label(name))} out">×</button>` : ""}</span>`;
      });
      const more = inputs.some((p) => !(p.name in set)) ? `<button type="button" class="bench-link" data-act="tb-pair" title="Change another input at the same moment">+ input</button>` : "";
      return `${pressable(ports).length ? modeSelect("set") : "set"} ${pairs.join(" ")} ${more}`;
    }
    if ("expect" in s) {
      const expect = s.expect as Record<string, number>;
      const outputs = ports.filter((p) => p.kind === "output").map((p) => p.name);
      const pairs = Object.entries(expect).map(([name, v]) => {
        const names = [...new Set([...outputs, name])];
        const p = portOf(name);
        const value = isStrength(p, v)
          ? `<input type="number" min="0" max="15" value="${v}" data-act="tb-value" data-key="${esc(name)}" aria-label="Value">`
          : selectHtml("tb-value", ["1", "0"], String(v ? 1 : 0), `data-key="${esc(name)}" aria-label="Value"`, [valueWords(p, 1, inverted(name)), valueWords(p, 0, inverted(name))]);
        return `<span class="tb-pair">${selectHtml("tb-target", names, name, `data-key="${esc(name)}" aria-label="Output"`, names.map(label))} is ${value}
          ${Object.keys(expect).length > 1 ? `<button type="button" class="bench-x" data-act="tb-unpair" data-key="${esc(name)}" title="Take this output out" aria-label="Take ${esc(label(name))} out">×</button>` : ""}</span>`;
      });
      const more = outputs.some((n) => !(n in expect)) ? `<button type="button" class="bench-link" data-act="tb-pair" title="Check another output at the same moment">+ output</button>` : "";
      return `${pairs.join(" ")} ${more}`;
    }
    if ("note" in s && Object.keys(s).length === 1) {
      return `<input type="text" class="tb-note" value="${esc(String(s.note))}" data-act="tb-note" placeholder="A note for the log" aria-label="Note">`;
    }
    return `<span class="bench-meta">${esc(stepWords(s, circuit, inverted))}</span>
      <input type="text" class="tb-raw" value="${esc(JSON.stringify(s))}" data-act="tb-raw" title="As the test file writes it" aria-label="${KIND_WORDS[kind]} as JSON">`;
  }

  /** The SET row's verb: set an input, or press (or bump) one. */
  function modeSelect(mode: "set" | "press" | "bump"): string {
    const modes = ["set", "press", ...(mode === "bump" ? ["bump"] : [])];
    return selectHtml("tb-mode", modes, mode, `aria-label="Change"`, modes.map((m) => (m === "set" ? "set" : m === "press" ? "press" : "bump")));
  }

  /** A test written out: a truth table as a table, a step test as its steps. */
  function testBodyHtml(t: Test): string {
    if (t.truth) {
      const truth = t.truth as Truth;
      const ticks = truth.ticks ?? TRUTH_ROW_TICKS;
      return `<p class="bench-meta">For each row, in order: set the inputs, wait ${ticks} ticks (${ticks / 20} s), then check the outputs.</p>
        <table class="bench-truth"><thead><tr><th></th><th>Set</th><th>Then check</th></tr></thead><tbody>${truthRows(truth, circuit, inverted)
          .map((r, k) => `<tr><td>${k + 1}</td><td>${esc(r.inputs)}</td><td>${esc(r.outputs)}</td></tr>`).join("")}</tbody></table>`;
    }
    const steps = t.steps ?? [];
    return steps.length ? `<ol class="bench-steps">${steps.map((st) => `<li>${esc(stepWords(st, circuit, inverted))}</li>`).join("")}</ol>` : `<p class="bench-meta">No steps.</p>`;
  }

  /** A test by the name the bench logs it under ("test 1" for the first test when it has no name). */
  function testNamed(name: string): Test | undefined {
    const index = Number(name.match(/^test (\d+)$/)?.[1] ?? 0) - 1;
    return index >= 0 ? circuit?.tests[index] : circuit?.tests.find((t) => t.name === name);
  }

  /** A logged step in words; a truth table row's check names the outputs it checks. */
  function stepLine(step: string, testName: string): string {
    const test = testNamed(testName);
    if (!step.startsWith("row ") || !test?.truth) return logWords(step, circuit, inverted);
    const row = truthRows({ ...(test.truth as Truth), rows: [step.slice(4)] }, circuit, inverted)[0];
    return `Check: ${row.outputs}`;
  }

  /** The running test's steps as the bench played them, with the ones done at this tick marked; click one to go there. */
  function scriptHtml(): string {
    if (!run) return "";
    const log = run.circuit.log ?? [];
    const firstTest = run.marks.find((m) => m.kind === "test")?.tick;
    if (firstTest === undefined || tick < firstTest) return "";
    let name = "";
    for (const entry of log) {
      if (entry.tick > tick) break;
      if (entry.step.startsWith("start ") && entry.test) name = entry.test;
    }
    const entries = log.filter((e) => e.test === name && !e.step.startsWith("start "));
    const at = Math.max(...entries.filter((e) => e.tick <= tick).map((e) => e.tick), -1);
    const test = testNamed(name);
    return `<div class="bench-script"><b>${esc(testWords(name, circuit))}</b>${test?.description ? ` <span class="bench-meta">${esc(test.description)}</span>` : ""}
      <ol>${entries.map((e) => `<li class="${e.tick === at ? "now" : e.tick < at ? "done" : ""}"><button type="button" data-act="goto" data-tick="${e.tick}"><span>tick ${e.tick}</span> ${esc(entryWords(e.step))}</button></li>`).join("")}</ol></div>`;

    function entryWords(step: string): string {
      return stepLine(step, name);
    }
  }

  /** The toolbar both workspaces share: fold, result, workspace tabs, which test, run, save, help and close. */
  function toolbarHtml(): string {
    const result = run
      ? `${run.circuit.passed ? `<span class="bench-pass">passed</span>` : `<span class="bench-fail">failed</span>`} <span class="bench-meta">${run.circuit.ticks} ticks</span>`
      : `<span class="bench-meta">not run yet</span>`;
    const shown = open && !collapsed;
    const tabs = (["debug", "test"] as Tab[]).map((t) => `<button type="button" role="tab" data-act="tab" data-tab="${t}" aria-selected="${open && t === tab}">${
      t === "debug" ? "Debugger" : "Test Builder"}</button>`).join("");
    const tests = circuit?.tests ?? [];
    const picker = tests.length
      ? selectHtml("test-pick", ["-1", ...tests.map((_, i) => String(i))], String(testPick), `title="Which test Run plays, and where the replay jumps" aria-label="Test"`,
        [`All tests (${tests.length})`, ...tests.map((t, i) => testTitle(t, i))])
      : "";
    return `<header class="bench-head">
        <button type="button" class="bench-fold" data-act="fold" title="${shown ? "Fold the panel down (the replay stays)" : "Open the panel"}" aria-label="${shown ? "Fold" : "Open"}" aria-expanded="${shown}">${shown ? "▾" : "▴"}</button>
        <strong>Circuit</strong> ${result}
        <nav class="bench-tabs" role="tablist">${tabs}</nav>
        ${picker}
        ${canRun && circuit ? `<button type="button" class="bench-tool" data-act="run" ${busy ? "disabled" : ""} title="Run ${testPick < 0 ? "the tests" : "this test"} in a headless Minecraft server">${busy ? "Running…" : "▶ Run"}</button>
          <button type="button" class="bench-tool" data-act="save" ${dirty() && !busy ? "" : "disabled"} title="Write schematic.circuit.json (the old one is kept in build/bench/backups)">Save</button>` : ""}
        <span class="bench-status" title="${esc(status)}">${esc(status)}</span>
        ${open && !help ? `<button type="button" class="bench-x" data-act="help-show" title="How this works" aria-label="How this works">?</button>` : ""}
        ${open ? `<button type="button" class="bench-close" data-act="close" title="Stop debugging: show the schematic as saved" aria-label="Stop debugging">×</button>` : ""}
      </header>`;
  }

  function render(): void {
    if (!run && !circuit) return;
    const shown = open && !collapsed;
    panel.classList.toggle("folded", !shown);
    panel.style.height = shown ? `${Math.min(dockHeight, dockMax())}px` : "";
    panel.innerHTML = `${shown ? `<div class="bench-grip" data-grip title="Drag to resize" aria-hidden="true"></div>` : ""}${toolbarHtml()}
      ${shown ? `<div class="bench-body">${helpHtml()}${tab === "debug" ? debuggerHtml() : testHtml()}</div>
      ${output ? `<details class="bench-output"><summary>Bench output</summary><pre>${esc(output)}</pre></details>` : ""}` : ""}`;
    reportDock();
    renderSide();
    if (shown && tab === "debug") drawWave();
    update();
  }

  /** Starts debugging: the panel opens and the 3D view shows the run. */
  function begin(): void {
    open = true;
    collapsed = false;
    localStorage.setItem("bench-collapsed", "no");
    render();
    recompute();
    if (run) go(tick);
  }

  function setCollapsed(value: boolean): void {
    collapsed = value;
    localStorage.setItem("bench-collapsed", value ? "yes" : "no");
    render();
  }

  /** Tells the viewer how much of the window the dock covers. */
  function reportDock(): void {
    const rect = panel.hidden ? null : panel.getBoundingClientRect();
    hooks.onDock(rect && rect.height ? window.innerHeight - rect.top : 0);
  }

  /** Names the selected block and its state at this tick for the 3D view's tag; nothing while not debugging. */
  function reportCallout(): void {
    if (!hooks.onCallout) return;
    if (!open || panel.hidden || !picked) return hooks.onCallout(null);
    const id = idOf(picked);
    const port = portAtCell(picked);
    const now = (run?.traced ? run.stateAt(picked.x, picked.y, picked.z, tick) : undefined) ?? picked.state;
    hooks.onCallout({
      title: port ? portLabel(port) : id ? id.label : blockWord(picked.state),
      kind: port?.kind,
      value: stateWords(now),
      on: stateValue(now) > 0,
    });
  }

  function update(): void {
    reportCallout();
    if (!open) return;
    const total = run?.circuit.ticks ?? 0;
    const tickLabel = panel.querySelector(".bench-tick");
    if (tickLabel) tickLabel.textContent = `tick ${tick} / ${total} · ${(tick / 20).toFixed(2)} s of ${(total / 20).toFixed(2)} s`;
    const playButton = panel.querySelector(".bench-play");
    if (playButton) playButton.textContent = timer ? "❚❚" : "▶";
    const head = panel.querySelector<HTMLElement>(".wave-head");
    if (head) {
      head.style.left = `${NAME_WIDTH + tick * pxPerTick}px`;
      const scroll = panel.querySelector<HTMLElement>(".wave-scroll")!;
      const x = tick * pxPerTick;
      const view = scroll.clientWidth - NAME_WIDTH;
      if (x < scroll.scrollLeft || x > scroll.scrollLeft + view) scroll.scrollLeft = Math.max(0, x - view * 0.2);
    }
    panel.querySelectorAll<HTMLElement>(".wave-val[data-key]").forEach((el) => {
      const signal = signals.find((k) => k.key === el.dataset.key);
      const point = signal && pointAt(signal, tick);
      el.textContent = signal ? valueText(signal, point) : "–";
      el.classList.toggle("on", (point?.value ?? 0) > 0);
    });
    const testVal = panel.querySelector(".wave-test");
    if (testVal && run) {
      const latest = [...events].reverse().find((e) => e.tick <= tick && (e.kind === "check" || e.kind === "fail"));
      testVal.textContent = latest ? (latest.ok ? "✓ last check passed" : "✗ a check failed") : "";
      testVal.classList.toggle("bad", Boolean(latest && !latest.ok));
    }
    const step = panel.querySelector(".bench-step");
    if (step && run) {
      const first = run.marks.find((m) => m.kind === "test")?.tick;
      if (run.stepAt(tick) === "settling" || (first !== undefined && tick < first)) {
        step.textContent = `Before the tests: the bench has built the circuit and waits for it to settle down. The first test starts at tick ${first ?? 60}.`;
      } else {
        const [test, ...rest] = run.stepAt(tick).split(" · ");
        step.textContent = rest.length ? `${testWords(test, circuit)}: ${logWords(rest.join(" · "), circuit, inverted)}` : logWords(test, circuit, inverted);
      }
    }
    panel.querySelectorAll<HTMLButtonElement>("button[data-tick]").forEach((b) => b.classList.toggle("here", Number(b.dataset.tick) === tick));
    const now = panel.querySelector(".bench-now");
    if (now && run && circuit) {
      now.textContent = `${circuit.ports.filter((p) => p.kind === "output").map((p) => `${portLabel(p)} ${words(p.name, valueAt(run!, circuit!, p.name, tick))}`).join(", ")} (replay at tick ${tick})`;
    }
    const script = panel.querySelector(".bench-script-wrap");
    if (script) script.innerHTML = scriptHtml();
    const map = side.querySelector(".bench-map-wrap");
    if (map?.contains(document.activeElement) && document.activeElement?.tagName === "SELECT") {
      const next = document.createElement("div");
      next.innerHTML = mapHtml();
      const grid = map.querySelector(".bench-map");
      const fresh = next.querySelector(".bench-map");
      if (grid && fresh) grid.replaceWith(fresh);
    } else if (map) map.innerHTML = mapHtml();
    refreshInspector();
  }

  let inspectorAt = 0;
  let inspectorTimer = 0;
  /**
   * Redraws the inspector for the tick (states, watch values, what changed), at most a few times a second while
   * playing, and never under a field being edited.
   */
  function refreshInspector(): void {
    const aside = side.querySelector<HTMLElement>(".bench-inspector");
    const chosen = selBox.querySelector<HTMLElement>(".bench-selected-body");
    if (!aside && !chosen) return;
    const focus = document.activeElement;
    if (focus && (aside?.contains(focus) || chosen?.contains(focus)) && /^(INPUT|SELECT|TEXTAREA)$/.test(focus.tagName)) return;
    const wait = inspectorAt + 150 - performance.now();
    if (wait > 0) {
      window.clearTimeout(inspectorTimer);
      inspectorTimer = window.setTimeout(refreshInspector, wait);
      return;
    }
    inspectorAt = performance.now();
    for (const [box, html] of [[aside, inspectorHtml], [chosen, selectedHtml]] as const) {
      if (!box) continue;
      const open = [...box.querySelectorAll<HTMLDetailsElement>("details[open]")].map((d) => d.closest<HTMLElement>("[data-bp]")?.dataset.bp);
      box.innerHTML = html();
      for (const i of open) box.querySelector<HTMLDetailsElement>(`[data-bp="${i}"] details`)?.setAttribute("open", "");
    }
  }

  /** The name for a cell: its port's, else an existing watch's, else a new watch. */
  function watchCell(x: number, y: number, z: number, name: string): string {
    const port = circuit!.ports.find((p) => p.x === x && p.y === y && p.z === z);
    if (port) return port.name;
    const debug = ensureDebug();
    debug.watch ??= [];
    const existing = debug.watch.find((w) => typeof w !== "string" && w.x === x && w.y === y && w.z === z);
    if (existing) return watchName(existing);
    let unique = name || `${x},${y},${z}`;
    while (targets(circuit!).includes(unique)) unique += "'";
    debug.watch.push({ name: unique, x, y, z });
    return unique;
  }

  function addWatch(name: string): void {
    const debug = ensureDebug();
    debug.watch ??= [];
    if (!debug.watch.some((w) => watchName(w) === name)) debug.watch.push(name);
  }

  function addBreakpoint(bp: Breakpoint): void {
    const debug = ensureDebug();
    debug.breakpoints ??= [];
    debug.breakpoints.push(bp);
  }

  function changed(): void {
    recompute();
    render();
  }

  async function runOnBench(): Promise<void> {
    if (!circuit || busy) return;
    busy = true;
    status = "Running in Minecraft… (about half a minute)";
    stop();
    render();
    try {
      const res = await fetch("/bench/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Stamp-Bench": "1" },
        body: JSON.stringify({ id: stampId, circuit: forBench(testPick < 0 ? circuit : { ...circuit, tests: circuit.tests.filter((_, k) => k === testPick) }) }),
      });
      const reply = await res.json().catch(() => ({ error: `The dev server said ${res.status}` }));
      output = reply.output ?? "";
      if (!res.ok) {
        status = reply.error ?? "The run failed.";
        return;
      }
      if (reply.assetsChanged) {
        status = "Loading new block models…";
        render();
        await hooks.reloadAssets();
      }
      const fresh = await loadBenchRun(stampId);
      if (fresh) {
        run = fresh;
        stale = new WeakSet();
        tick = Math.min(tick, run.circuit.ticks);
        recompute();
        hooks.onTick(run, tick);
      }
      status = reply.passed ? "Passed on the bench: the Debugger replays the run." : "Failed on the bench: the red marks in the Debugger show where.";
    } catch (error) {
      status = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
      render();
    }
  }

  async function save(): Promise<void> {
    if (!circuit) return;
    const body = forBench(circuit);
    const res = await fetch("/bench/save", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Stamp-Bench": "1" },
      body: JSON.stringify({ id: stampId, circuit: body }),
    }).catch(() => null);
    const reply = res ? await res.json().catch(() => ({})) : {};
    if (res?.ok) {
      saved = JSON.stringify(body);
      status = `Saved ${reply.saved ?? "the test file"}.`;
    } else status = reply.error ?? "Could not save.";
    render();
  }

  function act(what: string, el: HTMLElement): void {
    const bpIndex = Number(el.closest<HTMLElement>("[data-bp]")?.dataset.bp ?? -1);
    const bp = bpIndex >= 0 ? circuit?.debug?.breakpoints?.[bpIndex] : undefined;
    const i = Number(el.dataset.i ?? -1);
    const val = (el as HTMLInputElement).value;
    switch (what) {
      case "fold":
        if (!open) begin();
        else setCollapsed(!collapsed);
        return;
      case "close":
        stop();
        open = false;
        render();
        hooks.onCells([]);
        hooks.onTick(null, 0);
        return;
      case "tab":
        tab = el.dataset.tab as Tab;
        localStorage.setItem("bench-tab", tab);
        if (!open) begin();
        else if (collapsed) setCollapsed(false);
        else render();
        return;
      case "test-pick": {
        testPick = Number(val);
        const name = testPick >= 0 ? circuit?.tests[testPick]?.name || `test ${testPick + 1}` : "";
        const start = name ? run?.marks.find((m) => m.kind === "test" && m.label === name) : undefined;
        if (start) {
          stop();
          go(start.tick);
        }
        render();
        return;
      }
      case "play":
        play();
        return;
      case "back":
        stop();
        go(tick - 1);
        return;
      case "fwd":
        stop();
        go(tick + 1);
        return;
      case "prev":
      case "next": {
        stop();
        const ticks = eventTicks();
        const to = what === "next" ? ticks.find((t) => t > tick) : [...ticks].reverse().find((t) => t < tick);
        if (to !== undefined) go(to);
        return;
      }
      case "speed":
        speed = Number(val) || 1;
        localStorage.setItem("bench-speed", String(speed));
        return;
      case "zoom-in":
      case "zoom-out":
        zoomBy(what === "zoom-in" ? 2 : 0.5);
        return;
      case "zoom-fit":
        zoom = 0;
        drawWave();
        update();
        return;
      case "start":
      case "end":
        stop();
        go(what === "start" ? 0 : run?.circuit.ticks ?? tick);
        return;
      case "goto":
        stop();
        go(Number(el.dataset.tick));
        return;
      case "run":
        void runOnBench();
        return;
      case "help-hide":
      case "help-show":
        help = what === "help-show";
        localStorage.setItem("bench-help", help ? "shown" : "hidden");
        render();
        return;
      case "map-layer":
        mapLayer = Number(el.dataset.layer ?? (el as HTMLSelectElement).value);
        localStorage.setItem("bench-map-layer", String(mapLayer));
        update();
        return;
      case "map-toggle":
        showMap = !showMap;
        localStorage.setItem("bench-map", showMap ? "shown" : "hidden");
        renderSide();
        return;
      case "inspector-toggle":
        showInspector = !showInspector;
        localStorage.setItem("bench-inspector", showInspector ? "shown" : "hidden");
        renderSide();
        return;
      case "save":
        void save();
        return;
      case "select":
        select(Number(el.dataset.x), Number(el.dataset.y), Number(el.dataset.z));
        return;
      case "pick-cancel":
        clearSelection();
        return;
      case "pick-prop":
        pickProp = val;
        pickFromNow();
        render();
        return;
      case "pick-cond":
        pickCond = val as ConditionKind;
        render();
        return;
      case "pick-value":
        pickValue = Number(val) || 0;
        return;
      case "pick-watch":
      case "menu-watch":
        if (!picked || !circuit) return;
        watchProp(picked, el.dataset.prop ?? pickProp);
        closeMenu();
        changed();
        return;
      case "pick-unwatch":
      case "menu-unwatch": {
        if (!picked || !circuit) return;
        const w = watchOf(picked, el.dataset.prop ?? pickProp);
        const used = w && (circuit.debug?.breakpoints ?? []).some((bp) => bp.changes === w.name || (bp.when && w.name in bp.when));
        const list = circuit.debug?.watch ?? [];
        if (w && used) w.hidden = true;
        else if (w) list.splice(list.indexOf(w), 1);
        closeMenu();
        changed();
        return;
      }
      case "pick-break":
        if (!picked || !circuit || !pickProp) return;
        breakOn(picked, pickProp, pickCond, Number(selBox.querySelector<HTMLInputElement | HTMLSelectElement>('[data-act="pick-value"]')?.value ?? pickValue) || 0);
        changed();
        return;
      case "menu-break":
        if (!picked || !circuit) return;
        breakOn(picked, el.dataset.prop!, el.dataset.cond as ConditionKind, Number(el.dataset.n ?? 0));
        closeMenu();
        changed();
        return;
      case "pause-fail":
        pauseOnFail = (el as HTMLInputElement).checked;
        localStorage.setItem("bench-pause-fail", pauseOnFail ? "on" : "off");
        return;
      case "watch-remove": {
        const watch = circuit?.debug?.watch;
        if (watch) watch.splice(i, 1);
        changed();
        return;
      }
      case "watch-hide": {
        const w = circuit?.debug?.watch?.[i];
        if (w === undefined) return;
        if (typeof w === "string") return;
        if (w.hidden) delete w.hidden;
        else w.hidden = true;
        changed();
        return;
      }
      case "watch-up":
      case "watch-down": {
        const watch = circuit?.debug?.watch;
        const j = what === "watch-up" ? i - 1 : i + 1;
        if (!watch || j < 0 || j >= watch.length) return;
        [watch[i], watch[j]] = [watch[j], watch[i]];
        changed();
        return;
      }
      case "bp-remove":
        circuit?.debug?.breakpoints?.splice(bpIndex, 1);
        changed();
        return;
      case "bp-first": {
        const first = hits.find((h) => h.breakpoint === bpIndex);
        if (first) {
          stop();
          go(first.tick);
        }
        return;
      }
    }
    if (bp) {
      editBreakpoint(bp, what, el);
      changed();
      return;
    }
    if (!circuit) return;
    const t = editing();
    const steps = t?.steps;
    const row = Number(el.closest<HTMLElement>("[data-step]")?.dataset.step ?? -1);
    const step = steps && row >= 0 ? steps[row] : undefined;
    const key = el.dataset.key ?? "";
    /** Records an edit to the open test: it is now unsaved, and the last run no longer says how it does. */
    const edited = (rerender = true) => {
      if (t) stale.add(t);
      if (rerender) render();
    };
    const rename = <V,>(record: Record<string, V>, from: string, to: string): Record<string, V> =>
      Object.fromEntries(Object.entries(record).map(([k, v]) => (k === from ? [to, v] : [k, v])));
    switch (what) {
      case "tb-pick":
        editIndex = i;
        insertAt = null;
        testPick = i;
        render();
        return;
      case "tb-new": {
        const test: Test = { name: freeName("new test", circuit.tests), description: "", steps: [] };
        circuit.tests.push(test);
        editIndex = testPick = circuit.tests.length - 1;
        insertAt = null;
        changed();
        panel.querySelector<HTMLInputElement>('[data-act="tb-name"]')?.select();
        return;
      }
      case "tb-duplicate":
        if (!t) return;
        circuit.tests.splice(editIndex + 1, 0, { ...copyOf(t), name: freeName(`${testTitle(t, editIndex)} (copy)`, circuit.tests) });
        editIndex = testPick = editIndex + 1;
        changed();
        return;
      case "tb-delete":
        if (t && window.confirm(`Delete “${testTitle(t, editIndex)}”? (Nothing is written until you save.)`)) {
          circuit.tests.splice(editIndex, 1);
          editIndex = Math.max(0, editIndex - 1);
          testPick = -1;
          changed();
        }
        return;
      case "tb-name":
        if (!t) return;
        if (val) t.name = val;
        else delete t.name;
        panel.querySelectorAll<HTMLElement>(`[data-name-of="${editIndex}"]`).forEach((n) => (n.textContent = testTitle(t, editIndex)));
        return;
      case "tb-description":
        if (!t) return;
        if (val) t.description = val;
        else delete t.description;
        return;
      case "tb-unroll":
        if (!t?.truth) return;
        t.steps = truthToSteps(t.truth as Truth);
        delete t.truth;
        edited();
        return;
      case "tb-insert":
        insertAt = Number(el.dataset.at);
        render();
        return;
      case "tb-insert-cancel":
        insertAt = null;
        render();
        return;
      case "tb-add":
      case "tb-add-replay": {
        if (!t) return;
        const list = (t.steps ??= []);
        const at = el.dataset.at !== undefined ? Number(el.dataset.at) : list.length;
        const name = el.dataset.name;
        const kind = el.dataset.kind as InstructionKind | undefined;
        let made: Step;
        if (what === "tb-add-replay") {
          if (!run) return;
          made = expectAt(run, circuit, tick);
        } else if (kind === "set") made = newSet(circuit.ports, name, inverted);
        else if (kind === "wait") made = { run: 20 };
        else if (kind === "expect") {
          if (name && picked && !portOf(name)) {
            addWatch(watchCell(picked.x, picked.y, picked.z, name));
            recompute();
          }
          const target = name ?? circuit.ports.find((p) => p.kind === "output")?.name;
          const now = run && target ? valueAt(run, circuit, target, tick) : undefined;
          made = newExpect(circuit.ports, target, now ?? 1);
        } else made = { note: "" };
        list.splice(at, 0, made);
        insertAt = null;
        edited();
        panel.querySelector<HTMLElement>(`[data-step="${at}"] input, [data-step="${at}"] select`)?.focus();
        return;
      }
      case "tb-up":
      case "tb-down":
        if (!steps || row < 0) return;
        moveStep(steps, row, what === "tb-up" ? row - 1 : row + 2);
        edited();
        panel.querySelector<HTMLElement>(`[data-step="${what === "tb-up" ? row - 1 : Math.min(row + 1, steps.length - 1)}"] [data-act="${what}"]`)?.focus();
        return;
      case "tb-copy":
        if (!steps || !step) return;
        steps.splice(row + 1, 0, copyOf(step));
        edited();
        return;
      case "tb-remove":
        if (!steps || !step) return;
        steps.splice(row, 1);
        edited();
        return;
      case "tb-goto":
        tab = "debug";
        localStorage.setItem("bench-tab", tab);
        stop();
        go(Number(el.dataset.tick));
        render();
        return;
      case "tb-run":
        if (!t) return;
        testPick = editIndex;
        void runOnBench();
        return;
    }
    if (!steps || !step) return;
    switch (what) {
      case "tb-ticks":
        step.run = Math.max(1, Math.round(Number(val)) || 1);
        break;
      case "tb-seconds":
        step.run = Math.max(1, Math.round(Number(val) * 20) || 1);
        break;
      case "tb-mode": {
        const from = "set" in step ? Object.keys(step.set as object)[0] : String(step.press ?? step.bump ?? "");
        const fresh: Step = val === "set" ? newSet(circuit.ports, settable(circuit.ports).some((p) => p.name === from) ? from : undefined, inverted)
          : { [val]: val === "press" && !pressable(circuit.ports).some((p) => p.name === from) ? pressable(circuit.ports)[0]?.name ?? from : from };
        steps[row] = fresh;
        break;
      }
      case "tb-target": {
        if ("press" in step) step.press = val;
        else if ("bump" in step) step.bump = val;
        else if ("set" in step) {
          const p = portOf(val);
          step.set = rename(step.set as Record<string, number>, key, val);
          if (p) (step.set as Record<string, number>)[val] = firstValue(p, inverted(val));
        } else if ("expect" in step) step.expect = rename(step.expect as Record<string, number>, key, val);
        break;
      }
      case "tb-value": {
        const record = (step.set ?? step.expect) as Record<string, number> | undefined;
        if (record) record[key] = Math.max(0, Math.round(Number(val)) || 0);
        break;
      }
      case "tb-pair": {
        if ("set" in step) {
          const p = settable(circuit.ports).find((q) => !(q.name in (step.set as object)));
          if (p) (step.set as Record<string, number>)[p.name] = firstValue(p, inverted(p.name));
        } else if ("expect" in step) {
          const p = circuit.ports.find((q) => q.kind === "output" && !(q.name in (step.expect as object)));
          if (p) (step.expect as Record<string, number>)[p.name] = run ? valueAt(run, circuit, p.name, tick) ?? 1 : 1;
        }
        break;
      }
      case "tb-unpair":
        delete ((step.set ?? step.expect) as Record<string, number>)[key];
        break;
      case "tb-note":
        step.note = val;
        break;
      case "tb-raw":
        try {
          const parsed = JSON.parse(val);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) steps[row] = parsed as Step;
        } catch {
          status = "That is not valid JSON: the instruction is unchanged.";
        }
        break;
      default:
        return;
    }
    edited();
  }

  function editBreakpoint(bp: Breakpoint, what: string, el: HTMLElement): void {
    const value = (el as HTMLInputElement).value;
    const row = el.closest<HTMLElement>("[data-bp]")!;
    const read = (act: string) => row.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-act="${act}"]`)?.value ?? "";
    const target = read("bp-target") || targets(circuit!)[0];
    switch (what) {
      case "bp-enabled":
        if ((el as HTMLInputElement).checked) delete bp.enabled;
        else bp.enabled = false;
        return;
      case "bp-name":
        if (value.trim()) bp.name = value.trim();
        else delete bp.name;
        return;
      case "bp-log":
        if ((el as HTMLInputElement).checked) bp.log = true;
        else delete bp.log;
        return;
      case "bp-test":
        if (value) bp.test = value;
        else delete bp.test;
        return;
      case "bp-hits": {
        const m = value.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
        if (!m) delete bp.hits;
        else bp.hits = m[2] ? [Number(m[1]), Number(m[2])] : Number(m[1]);
        return;
      }
      case "bp-at":
        bp.at = Math.max(0, Number(value) || 0);
        return;
      case "bp-kind": {
        if (value === "other") return;
        const n = Number(read("bp-value")) || (value === "exceeds" ? 0 : 1);
        delete bp.at;
        delete bp.when;
        delete bp.changes;
        delete bp.every;
        Object.assign(bp, breakpointFor(value as ConditionKind, target, n, tick));
        return;
      }
      case "bp-target":
      case "bp-op":
      case "bp-value":
        if (bp.changes !== undefined) bp.changes = target;
        else {
          const kind = conditionOf(bp);
          const rest = Object.entries(bp.when ?? {}).slice(1);
          const op: Op = kind === "exceeds" ? ">" : kind === "below" ? "<" : kind === "other" ? (read("bp-op") as Op) : "=";
          bp.when = { [target]: joinCondition(op, Number(read("bp-value")) || 0), ...Object.fromEntries(rest) };
        }
        return;
    }
  }

  panel.addEventListener("pointerdown", (event) => {
    const lane = (event.target as Element).closest(".wave-lane");
    if (!lane || event.button !== 0 || (event.target as Element).closest(".wave-ev")) return;
    event.preventDefault();
    stop();
    const at = tickAt(event.clientX);
    if (at !== null) go(at);
    document.body.classList.add("wave-scrubbing");
    const move = (e: PointerEvent) => {
      const t = tickAt(e.clientX);
      if (t !== null && t !== tick) go(t);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("wave-scrubbing");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  panel.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey) || !(event.target as Element).closest(".wave-scroll")) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.25 : 0.8, event.clientX);
  }, { passive: false });

  panel.addEventListener("pointerdown", (event) => {
    if (!(event.target as Element).closest("[data-grip]")) return;
    event.preventDefault();
    const startY = event.clientY;
    const startH = panel.getBoundingClientRect().height;
    document.body.classList.add("bench-resizing");
    const move = (e: PointerEvent) => {
      dockHeight = Math.max(DOCK_MIN, Math.min(dockMax(), Math.round(startH + startY - e.clientY)));
      panel.style.height = `${dockHeight}px`;
      reportDock();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("bench-resizing");
      localStorage.setItem("bench-dock-h", String(dockHeight));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  window.addEventListener("resize", () => {
    if (panel.hidden) return;
    if (open && !collapsed) panel.style.height = `${Math.min(dockHeight, dockMax())}px`;
    reportDock();
    if (!zoom && open && !collapsed && tab === "debug") {
      drawWave();
      update();
    }
  });

  for (const root of [panel, side, selBox]) root.addEventListener("contextmenu", (event) => {
    const cell = (event.target as Element).closest<HTMLElement | SVGGElement>(".map-cell, [data-act=select][data-x]");
    if (!cell) return;
    event.preventDefault();
    const [x, y, z] = ["x", "y", "z"].map((k) => Number(cell.dataset[k]));
    select(x, y, z);
    openMenu(event.clientX, event.clientY);
  });
  menu.addEventListener("click", (event) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (el) act(el.dataset.act!, el);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !menu.contains(event.target as Node)) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      closeMenu();
      event.stopPropagation();
    }
  }, true);

  for (const root of [panel, side, selBox]) root.addEventListener("click", (event) => {
    const cell = (event.target as Element).closest<SVGGElement>(".map-cell");
    if (cell) {
      const [x, y, z] = ["x", "y", "z"].map((k) => Number(cell.dataset[k]));
      select(x, y, z);
      return;
    }
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el || el.tagName === "INPUT" || el.tagName === "SELECT") return;
    act(el.dataset.act!, el);
  });
  for (const root of [panel, side, selBox]) root.addEventListener("change", (event) => {
    const el = event.target as HTMLElement;
    if (!el.dataset.act || el.dataset.act === "scrub" || el.hasAttribute("data-keep")) return;
    act(el.dataset.act, el);
  });
  panel.addEventListener("dragstart", (event) => {
    const grip = (event.target as Element).closest?.(".tb-grip");
    const row = grip?.closest<HTMLElement>("[data-step]");
    if (!row || !event.dataTransfer) return;
    dragFrom = Number(row.dataset.step);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(dragFrom));
    event.dataTransfer.setDragImage(row, 12, 12);
    row.classList.add("dragging");
  });
  /** Where a drop over a row puts the dragged instruction: before it, or after it when over its lower half. */
  const dropAt = (event: DragEvent): { row: HTMLElement; at: number } | null => {
    const row = (event.target as Element).closest?.<HTMLElement>(".tb-row, .tb-gap");
    if (!row || dragFrom < 0) return null;
    if (row.classList.contains("tb-gap")) {
      const next = row.nextElementSibling as HTMLElement | null;
      return { row, at: next?.dataset.step ? Number(next.dataset.step) : panel.querySelectorAll(".tb-row").length };
    }
    const box = row.getBoundingClientRect();
    return { row, at: Number(row.dataset.step) + (event.clientY > box.top + box.height / 2 ? 1 : 0) };
  };
  const clearDrop = () => panel.querySelectorAll(".drop-before, .drop-after").forEach((n) => n.classList.remove("drop-before", "drop-after"));
  panel.addEventListener("dragover", (event) => {
    const target = dropAt(event);
    if (!target) return;
    event.preventDefault();
    clearDrop();
    const box = target.row.getBoundingClientRect();
    target.row.classList.add(target.row.classList.contains("tb-row") && event.clientY > box.top + box.height / 2 ? "drop-after" : "drop-before");
  });
  panel.addEventListener("drop", (event) => {
    const target = dropAt(event);
    const t = circuit?.tests[editIndex];
    clearDrop();
    if (!target || !t?.steps) return;
    event.preventDefault();
    moveStep(t.steps, dragFrom, target.at);
    dragFrom = -1;
    stale.add(t);
    render();
  });
  panel.addEventListener("dragend", () => {
    dragFrom = -1;
    clearDrop();
    panel.querySelectorAll(".dragging").forEach((n) => n.classList.remove("dragging"));
  });
  for (const root of [panel, side, selBox]) root.addEventListener("input", (event) => {
    const el = event.target as HTMLElement;
    if (el.dataset.act === "scrub" || el.dataset.act === "tb-name" || el.dataset.act === "tb-description") act(el.dataset.act, el);
  });

  document.addEventListener("keydown", (event) => {
    if (panel.hidden || !open) return;
    const target = event.target as HTMLElement | null;
    if (target && ((target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range") || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
    if (event.key === "Escape" && picked) {
      clearSelection();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!run) return;
    const keys: Record<string, string> = { ",": "back", ".": "fwd", "[": "prev", "]": "next", Home: "start", End: "end", p: "play", c: "next" };
    const what = keys[event.key];
    if (!what) return;
    event.preventDefault();
    event.stopPropagation();
    act(what, panel);
  }, true);

  return {
    async show(stamp) {
      const token = ++loadToken;
      stampId = stamp.id;
      stampTitle = stamp.title ?? "";
      const [foundRun, foundCircuit, available] = await Promise.all([
        loadBenchRun(stamp.id),
        loadCircuit(stamp.schem),
        fetch("/bench/available", { cache: "no-store" }).then((r) => r.ok).catch(() => false),
      ]);
      if (token !== loadToken) return;
      stop();
      run = foundRun;
      circuit = foundCircuit;
      saved = circuit ? JSON.stringify(forBench(circuit)) : "";
      canRun = available;
      tick = 0;
      testPick = -1;
      open = false;
      picked = null;
      hooks.onSelect(null);
      editIndex = 0;
      insertAt = null;
      stale = new WeakSet();
      status = "";
      output = "";
      hits = [];
      recompute();
      panel.hidden = !run && !circuit;
      render();
      renderSide();
      if (panel.hidden) hooks.onDock(0);
    },
    hide() {
      stop();
      loadToken++;
      stampId = "";
      run = null;
      circuit = null;
      panel.hidden = true;
      renderSide();
      hooks.onCells([]);
      hooks.onSelect(null);
      hooks.onCallout?.(null);
      hooks.onDock(0);
    },
    picking: () => open && !collapsed && !panel.hidden && Boolean(circuit),
    pick(block) {
      select(block.x, block.y, block.z);
    },
    menu(block, clientX, clientY) {
      select(block.x, block.y, block.z);
      openMenu(clientX, clientY);
    },
  };
}

