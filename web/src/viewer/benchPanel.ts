/**
 * The circuit debugger: step through a circuit's last bench run tick by tick and see its blocks as the game had them;
 * pick blocks to watch or break on; continue to the next breakpoint; build a test from inputs, waits and what the run
 * shows; run it on the bench and save the test file (the last two need the dev server).
 */
import { BenchRun, loadBenchRun } from "./benchRun";
import {
  OPS,
  breakpointHits,
  cellOf,
  describe,
  expectAt,
  forBench,
  joinCondition,
  splitCondition,
  stepText,
  targets,
  valueAt,
  watchName,
  type Breakpoint,
  type CircuitFile,
  type Hit,
  type Op,
  type Step,
  type Test,
} from "./benchDebug";

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type PickedBlock = { x: number; y: number; z: number; state: string };

export type BenchHooks = {
  /** Show the run at a tick, or (null) the schematic as saved. */
  onTick: (run: BenchRun | null, tick: number) => void;
  /** Outline the watched and breakpoint cells (empty to clear). */
  onCells: (cells: [number, number, number][]) => void;
  /** Reload the viewer's block models (a bench run baked new states). */
  reloadAssets: () => Promise<void>;
};

export type BenchPanel = {
  /** Loads the stamp's test file and last bench run; shows the panel (folded) when there is either. */
  show: (stamp: { id: string; schem: string }) => Promise<void>;
  hide: () => void;
  /** True while the panel waits for a block to be clicked in the view. */
  picking: () => boolean;
  pick: (block: PickedBlock) => void;
};

type Tab = "timeline" | "debug" | "test";

async function loadCircuit(schem: string): Promise<CircuitFile | null> {
  const get = (url: string) => fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const file = await get(schem.replace(/\.schem$/, ".circuit.json"));
  if (file?.ports && file.tests) return file as CircuitFile;
  const stamp = await get(schem.replace(/schematic\.schem$/, "stamp.json"));
  return stamp?.circuit?.ports ? ({ format: "stamp-circuit/1", ...stamp.circuit, tests: stamp.circuit.tests ?? [] } as CircuitFile) : null;
}

const blockName = (state: string) => state.replace(/^minecraft:/, "").replace(/\[.*$/, "");
const shortState = (state: string) => state.replace(/^minecraft:/, "");

export function mountBenchPanel(parent: HTMLElement, hooks: BenchHooks): BenchPanel {
  const panel = document.createElement("section");
  panel.className = "bench-panel";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Circuit debugger");
  parent.append(panel);

  let run: BenchRun | null = null;
  let circuit: CircuitFile | null = null;
  let saved = "";
  let stampId = "";
  let tick = 0;
  let open = false;
  let tab: Tab = "timeline";
  let timer = 0;
  let pickMode = false;
  let picked: PickedBlock | null = null;
  let draft: Test = { name: "", description: "", steps: [] };
  let canRun = false;
  let busy = false;
  let status = "";
  let output = "";
  let hits: Hit[] = [];
  let loadToken = 0;

  const dirty = () => Boolean(circuit) && JSON.stringify(forBench(circuit!)) !== saved;
  const ensureDebug = () => (circuit!.debug ??= {});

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
    window.clearInterval(timer);
    timer = 0;
  }

  function go(next: number): void {
    if (!run) return;
    tick = Math.max(0, Math.min(run.circuit.ticks, Math.round(next)));
    hooks.onTick(run, tick);
    update();
  }

  function play(untilBreak: boolean): void {
    if (!run) return;
    if (timer) {
      stop();
      update();
      return;
    }
    if (tick >= run.circuit.ticks) go(0);
    const stops = new Set(run.marks.filter((m) => m.kind === "break" || m.kind === "fail").map((m) => m.tick));
    timer = window.setInterval(() => {
      if (!run || tick >= run.circuit.ticks) {
        stop();
        update();
        return;
      }
      go(tick + 1);
      if (untilBreak && stops.has(tick)) {
        stop();
        update();
      }
    }, untilBreak ? 10 : 50);
    update();
  }

  function folded(): string {
    const tests = circuit ? `${circuit.tests.length} test${circuit.tests.length === 1 ? "" : "s"}` : "";
    const state = run
      ? `last run ${run.circuit.passed ? `<span class="bench-pass">passed</span>` : `<span class="bench-fail">failed</span>`} in ${run.circuit.ticks} ticks`
      : "not run yet";
    return `<button type="button" class="bench-open" data-act="open">Circuit debugger: ${[tests, state].filter(Boolean).join(" · ")} ▸</button>`;
  }

  function lineHtml(name: string, value: number | undefined, state?: string): string {
    return `<span class="bench-line${(value ?? 0) > 0 ? " on" : ""}" title="${esc(state ?? "")}"><b>${esc(name)}</b> ${value ?? "–"}</span>`;
  }

  function timelineHtml(): string {
    if (!run) {
      return `<p class="bench-hint">No bench run of this stamp yet. ${canRun ? "Press <b>Run on bench</b>." : "Run <code>npm run stamp -- test --trace " + esc(stampId) + "</code>, or open the viewer with <code>npm run dev</code> to run it from here."}</p>`;
    }
    const c = run.circuit;
    const notches = run.marks
      .map((m) => `<span class="bench-notch ${m.kind}" style="left:${(m.tick / Math.max(1, c.ticks)) * 100}%" title="tick ${m.tick}: ${esc(m.label)}"></span>`)
      .join("");
    return `
      ${run.traced ? "" : `<p class="bench-hint">This run has no block trace, so the view stays as saved. Run it again with a trace (Run on bench, or <code>stamp test --trace</code>).</p>`}
      <div class="bench-controls">
        <button type="button" data-act="prev" title="Previous mark ([)">⏮</button>
        <button type="button" data-act="back" title="One tick back (,)">◀</button>
        <button type="button" data-act="play" class="bench-play" title="Play or pause (P)">▶</button>
        <button type="button" data-act="continue" title="Continue to the next breakpoint or failure (C)">▶▶</button>
        <button type="button" data-act="fwd" title="One tick on (.)">▶|</button>
        <button type="button" data-act="next" title="Next mark (])">⏭</button>
        <div class="bench-track">
          <input type="range" min="0" max="${c.ticks}" value="${tick}" aria-label="Tick" data-act="scrub">
          <div class="bench-notches">${notches}</div>
        </div>
        <span class="bench-tick"></span>
      </div>
      <p class="bench-step"></p>
      <div class="bench-lines"></div>
      <ol class="bench-marks">${run.marks
        .map((m) => `<li><button type="button" class="${m.kind}" data-act="goto" data-tick="${m.tick}"><span>tick ${m.tick}</span> ${esc(m.label)}</button></li>`)
        .join("")}</ol>`;
  }

  function selectHtml(act: string, options: string[], value: string, attrs = "", labels?: string[]): string {
    return `<select data-act="${act}" ${attrs}>${options
      .map((o, i) => `<option value="${esc(o)}"${o === value ? " selected" : ""}>${esc(labels?.[i] ?? o)}</option>`)
      .join("")}</select>`;
  }

  function breakpointHtml(bp: Breakpoint, i: number): string {
    const names = targets(circuit!);
    const kind = bp.at !== undefined ? "at" : bp.changes ? "changes" : "when";
    const [target, cond] = bp.when ? Object.entries(bp.when)[0] ?? [names[0], 1] : [bp.changes ?? names[0], 1];
    const [op, n] = splitCondition(cond);
    const extra = bp.when && Object.keys(bp.when).length > 1 ? `<span class="bench-meta">+ ${Object.keys(bp.when).length - 1} more</span>` : "";
    const testNames = ["", ...circuit!.tests.map((t, k) => t.name || `test ${k + 1}`)];
    const count = hits.filter((h) => h.breakpoint === i);
    const hitsText = bp.hits === undefined ? "" : Array.isArray(bp.hits) ? `${bp.hits[0]}-${bp.hits[1]}` : String(bp.hits);
    return `<li class="bench-bp${bp.enabled === false ? " off" : ""}" data-bp="${i}">
      <input type="checkbox" data-act="bp-enabled" ${bp.enabled === false ? "" : "checked"} title="On or off">
      <input type="text" class="bench-name" data-act="bp-name" value="${esc(bp.name ?? "")}" placeholder="${esc(describe(bp))}" aria-label="Name">
      ${selectHtml("bp-kind", ["when", "changes", "at"], kind, "", ["when", "on change of", "at tick"])}
      ${kind === "at" ? `<input type="number" min="0" data-act="bp-at" value="${bp.at}" aria-label="Tick">`
        : selectHtml("bp-target", names, String(target)) + (kind === "when" ? selectHtml("bp-op", [...OPS], op) + `<input type="number" data-act="bp-value" value="${n}" aria-label="Value">` + extra : "")}
      ${selectHtml("bp-test", testNames, bp.test ?? "", "title=\"Only during this test\"", ["any test", ...testNames.slice(1)])}
      <input type="text" class="bench-hits" data-act="bp-hits" value="${esc(hitsText)}" placeholder="every hit" title="Only these hits: 2, or 2-4" aria-label="Hits">
      <label title="A logpoint records the values but takes no block snapshot"><input type="checkbox" data-act="bp-log" ${bp.log ? "checked" : ""}> log</label>
      <button type="button" class="bench-link" data-act="bp-first" ${count.length ? "" : "disabled"} title="Go to its first hit">${count.length} hit${count.length === 1 ? "" : "s"}</button>
      <button type="button" class="bench-x" data-act="bp-remove" aria-label="Remove breakpoint">×</button>
    </li>`;
  }

  function debugHtml(): string {
    if (!circuit) return `<p class="bench-hint">This stamp has no circuit test file. Write one with <code>npm run stamp -- circuit new</code>.</p>`;
    const watches = circuit.debug?.watch ?? [];
    const pickedHtml = picked
      ? `<div class="bench-picked">
          <b>${esc(blockName(picked.state))}</b> at ${picked.x},${picked.y},${picked.z}
          <span class="bench-meta">${esc(shortState(picked.state))}${run?.traced ? ` · now ${esc(run.stateAt(picked.x, picked.y, picked.z, tick) ?? "as saved")}` : ""}</span>
          <input type="text" class="bench-name" data-act="pick-name" value="${esc(defaultName(picked))}" aria-label="Name">
          <button type="button" data-act="pick-watch">Watch it</button>
          <button type="button" data-act="pick-changes">Break when it changes</button>
          <button type="button" data-act="pick-on">Break when it turns on</button>
          <button type="button" class="bench-x" data-act="pick-cancel" aria-label="Forget this block">×</button>
        </div>`
      : "";
    return `
      <div class="bench-row">
        <button type="button" data-act="pick" class="${pickMode ? "active" : ""}">${pickMode ? "Click a block in the view… (Esc to stop)" : "＋ Pick a block"}</button>
        <button type="button" data-act="bp-add">＋ Breakpoint</button>
        <span class="bench-meta">Ports:</span>
        ${circuit.ports.map((p) => `<span class="bench-chip" title="${esc(p.description ?? p.block ?? "")}">${esc(p.name)} <small>${p.kind === "input" ? "in" : "out"}</small>
          <button type="button" data-act="port-watch" data-name="${esc(p.name)}" title="Watch ${esc(p.name)}">👁</button>
          <button type="button" data-act="port-break" data-name="${esc(p.name)}" title="Break when ${esc(p.name)} changes">⏸</button></span>`).join("")}
      </div>
      ${pickedHtml}
      <h4>Watches</h4>
      ${watches.length ? `<ul class="bench-watches">${watches.map((w, i) => {
        const name = watchName(w);
        const cell = cellOf(circuit!, name);
        const v = run ? valueAt(run, circuit!, name, tick) : undefined;
        const state = run && cell ? run.stateAt(cell.x, cell.y, cell.z, tick) : undefined;
        return `<li>${lineHtml(name, v, state)} <span class="bench-meta">${cell ? `${cell.x},${cell.y},${cell.z}` : "not a port"}${state ? " · " + esc(state) : ""}</span>
          <button type="button" class="bench-x" data-act="watch-remove" data-i="${i}" aria-label="Stop watching ${esc(name)}">×</button></li>`;
      }).join("")}</ul>` : `<p class="bench-meta">None. Pick a block, or 👁 a port.</p>`}
      <h4>Breakpoints</h4>
      ${(circuit.debug?.breakpoints ?? []).length ? `<ol class="bench-bps">${circuit.debug!.breakpoints!.map(breakpointHtml).join("")}</ol>` : `<p class="bench-meta">None. ⏸ a port, pick a block, or add one.</p>`}
      <p class="bench-meta">Breakpoints show on the timeline as you edit them, worked out from the last run; Run on bench takes their block snapshots.</p>`;
  }

  function testHtml(): string {
    if (!circuit) return `<p class="bench-hint">This stamp has no circuit test file. Write one with <code>npm run stamp -- circuit new</code>.</p>`;
    const inputs = circuit.ports.filter((p) => p.kind === "input").map((p) => p.name);
    const presses = circuit.ports.filter((p) => p.kind === "input" && /button|lever|plate/.test(p.block ?? "")).map((p) => p.name);
    const steps = draft.steps ?? [];
    return `
      <div class="bench-row">
        <input type="text" data-act="draft-name" value="${esc(draft.name ?? "")}" placeholder="Test name" aria-label="Test name">
        <input type="text" class="bench-wide" data-act="draft-description" value="${esc(draft.description ?? "")}" placeholder="What it shows" aria-label="Description">
      </div>
      <ol class="bench-steps">${steps.map((s, i) => `<li>${esc(stepText(s))}
        <button type="button" class="bench-x" data-act="step-up" data-i="${i}" ${i ? "" : "disabled"} aria-label="Move up">↑</button>
        <button type="button" class="bench-x" data-act="step-remove" data-i="${i}" aria-label="Remove step">×</button></li>`).join("") || `<li class="bench-meta">No steps yet: add them below.</li>`}</ol>
      <div class="bench-row bench-add">
        ${inputs.length ? `<span>Set ${selectHtml("add-set-port", inputs, inputs[0], "data-keep")} to <input type="number" min="0" max="15" value="1" data-keep data-act="add-set-value" aria-label="Value"> <button type="button" data-act="add-set">Add</button></span>` : ""}
        ${presses.length ? `<span>Press ${selectHtml("add-press-port", presses, presses[0], "data-keep")} <button type="button" data-act="add-press">Add</button></span>` : ""}
        <span>Run <input type="number" min="1" value="20" data-keep data-act="add-run-ticks" aria-label="Ticks"> ticks <button type="button" data-act="add-run">Add</button></span>
        <span><button type="button" data-act="add-expect" ${run ? "" : "disabled"} title="Expect every output to be as the run shows it at this tick">Expect the outputs at tick ${tick}</button></span>
        <span><input type="text" data-keep data-act="add-note-text" placeholder="Note" aria-label="Note"> <button type="button" data-act="add-note">Add</button></span>
      </div>
      <div class="bench-row">
        <button type="button" data-act="draft-keep" ${steps.length ? "" : "disabled"}>Add to the test file</button>
        <span class="bench-meta">Run on bench runs the file's tests, then this one.</span>
      </div>
      <h4>Tests in the file</h4>
      <ol class="bench-tests">${circuit.tests.map((t, i) => `<li><b>${esc(t.name || `test ${i + 1}`)}</b> <span class="bench-meta">${esc(t.description ?? (t.truth ? "truth table" : `${t.steps?.length ?? 0} steps`))}</span>
        <button type="button" class="bench-x" data-act="test-remove" data-i="${i}" aria-label="Remove test">×</button></li>`).join("")}</ol>`;
  }

  function render(): void {
    if (!run && !circuit) return;
    if (!open) {
      panel.innerHTML = folded();
      return;
    }
    const passed = run ? (run.circuit.passed ? `<span class="bench-pass">passed</span>` : `<span class="bench-fail">failed</span>`) : "";
    const bps = circuit?.debug?.breakpoints?.length ?? 0;
    const ws = circuit?.debug?.watch?.length ?? 0;
    panel.innerHTML = `
      <header class="bench-head">
        <strong>Circuit debugger</strong> ${passed}${run ? ` · ${run.circuit.ticks} ticks` : ""}
        <nav class="bench-tabs" role="tablist">
          ${(["timeline", "debug", "test"] as Tab[]).map((t) => `<button type="button" role="tab" data-act="tab" data-tab="${t}" aria-selected="${t === tab}">${
            t === "timeline" ? "Timeline" : t === "debug" ? `Breakpoints &amp; watches${bps + ws ? ` (${bps + ws})` : ""}` : `Build a test${draft.steps?.length ? ` (${draft.steps.length})` : ""}`}</button>`).join("")}
        </nav>
        <span class="bench-status">${esc(status)}</span>
        ${canRun && circuit ? `<button type="button" data-act="run" ${busy ? "disabled" : ""} title="Run this stamp's tests, with your edits, in a headless Minecraft server">${busy ? "Running…" : "Run on bench"}</button>
          <button type="button" data-act="save" ${dirty() && !busy ? "" : "disabled"} title="Write schematic.circuit.json (the old one is kept in build/bench/backups)">Save</button>` : ""}
        <button type="button" class="bench-close" data-act="close" title="Close: show the schematic as saved" aria-label="Close the circuit debugger">×</button>
      </header>
      <div class="bench-body">${tab === "timeline" ? timelineHtml() : tab === "debug" ? debugHtml() : testHtml()}</div>
      ${output ? `<details class="bench-output"><summary>Bench output</summary><pre>${esc(output)}</pre></details>` : ""}`;
    update();
  }

  function update(): void {
    if (!open) return;
    const range = panel.querySelector<HTMLInputElement>('input[type="range"]');
    if (range) range.value = String(tick);
    const tickLabel = panel.querySelector(".bench-tick");
    if (tickLabel) tickLabel.textContent = `tick ${tick} · ${(tick / 20).toFixed(2)} s`;
    const playButton = panel.querySelector(".bench-play");
    if (playButton) playButton.textContent = timer ? "❚❚" : "▶";
    const step = panel.querySelector(".bench-step");
    if (step && run) step.textContent = run.stepAt(tick);
    const lines = panel.querySelector(".bench-lines");
    if (lines && run) {
      const names = circuit ? [...circuit.ports.filter((p) => p.kind === "output").map((p) => p.name), ...(circuit.debug?.watch ?? []).map(watchName)] : [];
      const shown = circuit
        ? [...new Set(names)].map((n) => {
          const cell = cellOf(circuit!, n);
          return lineHtml(n, valueAt(run!, circuit!, n, tick), cell ? run!.stateAt(cell.x, cell.y, cell.z, tick) : undefined);
        })
        : run.linesAt(tick).map(({ name, value }) => {
          const [number, ...state] = value.split(" ");
          return lineHtml(name, number === "" ? undefined : Number(number), state.join(" "));
        });
      lines.innerHTML = shown.join("");
    }
    panel.querySelectorAll<HTMLButtonElement>("[data-tick]").forEach((b) => b.classList.toggle("here", Number(b.dataset.tick) === tick));
    const expect = panel.querySelector<HTMLButtonElement>('[data-act="add-expect"]');
    if (expect) expect.textContent = `Expect the outputs at tick ${tick}`;
  }

  function defaultName(block: PickedBlock): string {
    return `${blockName(block.state).replace(/^redstone_/, "")} ${block.x},${block.y},${block.z}`;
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
        body: JSON.stringify({ id: stampId, circuit: forBench(circuit, draft) }),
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
        tick = Math.min(tick, run.circuit.ticks);
        recompute();
        hooks.onTick(run, tick);
      }
      status = reply.passed ? "Passed on the bench." : "Failed on the bench: see the red marks and the output.";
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
      case "open":
        open = true;
        render();
        recompute();
        if (run) go(tick);
        return;
      case "close":
        stop();
        open = false;
        pickMode = false;
        render();
        hooks.onCells([]);
        hooks.onTick(null, 0);
        return;
      case "tab":
        tab = el.dataset.tab as Tab;
        render();
        return;
      case "play":
        play(false);
        return;
      case "continue":
        play(true);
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
        const to = run?.nextMark(tick, what === "next" ? 1 : -1);
        if (to !== undefined) go(to);
        return;
      }
      case "scrub":
        stop();
        go(Number(val));
        return;
      case "goto":
        stop();
        go(Number(el.dataset.tick));
        return;
      case "run":
        void runOnBench();
        return;
      case "save":
        void save();
        return;
      case "pick":
        pickMode = !pickMode;
        render();
        return;
      case "pick-cancel":
        picked = null;
        render();
        return;
      case "pick-watch":
      case "pick-changes":
      case "pick-on": {
        if (!picked || !circuit) return;
        const nameInput = panel.querySelector<HTMLInputElement>('[data-act="pick-name"]');
        const name = watchCell(picked.x, picked.y, picked.z, nameInput?.value.trim() || defaultName(picked));
        addWatch(name);
        if (what === "pick-changes") addBreakpoint({ name: `${name} changes`, changes: name });
        if (what === "pick-on") addBreakpoint({ name: `${name} turns on`, when: { [name]: 1 } });
        picked = null;
        changed();
        return;
      }
      case "port-watch":
        addWatch(el.dataset.name!);
        changed();
        return;
      case "port-break":
        addBreakpoint({ name: `${el.dataset.name} changes`, changes: el.dataset.name });
        changed();
        return;
      case "watch-remove": {
        const watch = circuit?.debug?.watch;
        if (watch) watch.splice(i, 1);
        changed();
        return;
      }
      case "bp-add": {
        const outs = circuit?.ports.filter((p) => p.kind === "output") ?? [];
        addBreakpoint({ when: { [outs[0]?.name ?? targets(circuit!)[0]]: 1 } });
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
          tab = "timeline";
          render();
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
    const field = (act: string) => panel.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-act="${act}"]`)?.value ?? "";
    const steps = (draft.steps ??= []);
    const push = (step: Step) => {
      steps.push(step);
      render();
    };
    switch (what) {
      case "draft-name":
        draft.name = val;
        return;
      case "draft-description":
        draft.description = val;
        return;
      case "add-set":
        push({ set: { [field("add-set-port")]: Number(field("add-set-value")) || 0 } });
        return;
      case "add-press":
        push({ press: field("add-press-port") });
        return;
      case "add-run":
        push({ run: Math.max(1, Number(field("add-run-ticks")) || 1) });
        return;
      case "add-expect":
        if (run) push(expectAt(run, circuit, tick));
        return;
      case "add-note":
        if (field("add-note-text").trim()) push({ note: field("add-note-text").trim() });
        return;
      case "step-remove":
        steps.splice(i, 1);
        render();
        return;
      case "step-up":
        if (i > 0) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
        render();
        return;
      case "draft-keep":
        circuit.tests.push({ ...draft, name: draft.name || `test ${circuit.tests.length + 1}` });
        draft = { name: "", description: "", steps: [] };
        status = "Added. Save to write it to the test file.";
        changed();
        return;
      case "test-remove":
        if (window.confirm(`Remove “${circuit.tests[i].name || `test ${i + 1}`}” from the test file? (Nothing is written until you save.)`)) {
          circuit.tests.splice(i, 1);
          changed();
        }
        return;
    }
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
      case "bp-kind":
        delete bp.at;
        delete bp.when;
        delete bp.changes;
        if (value === "at") bp.at = tick;
        else if (value === "changes") bp.changes = target;
        else bp.when = { [target]: 1 };
        return;
      case "bp-target":
      case "bp-op":
      case "bp-value":
        if (bp.changes !== undefined) bp.changes = target;
        else {
          const rest = Object.entries(bp.when ?? {}).slice(1);
          bp.when = { [target]: joinCondition(read("bp-op") as Op, Number(read("bp-value")) || 0), ...Object.fromEntries(rest) };
        }
        return;
    }
  }

  panel.addEventListener("click", (event) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el || el.tagName === "INPUT" || el.tagName === "SELECT") return;
    act(el.dataset.act!, el);
  });
  panel.addEventListener("change", (event) => {
    const el = event.target as HTMLElement;
    if (!el.dataset.act || el.dataset.act === "scrub" || el.hasAttribute("data-keep")) return;
    act(el.dataset.act, el);
  });
  panel.addEventListener("input", (event) => {
    const el = event.target as HTMLElement;
    if (el.dataset.act === "scrub" || el.dataset.act === "draft-name" || el.dataset.act === "draft-description") act(el.dataset.act, el);
  });

  document.addEventListener("keydown", (event) => {
    if (panel.hidden || !open) return;
    const target = event.target as HTMLElement | null;
    if (target && ((target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range") || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
    if (event.key === "Escape" && pickMode) {
      pickMode = false;
      render();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!run) return;
    const keys: Record<string, string> = { ",": "back", ".": "fwd", "[": "prev", "]": "next", p: "play", c: "continue" };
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
      open = false;
      pickMode = false;
      picked = null;
      draft = { name: "", description: "", steps: [] };
      status = "";
      output = "";
      hits = [];
      recompute();
      panel.hidden = !run && !circuit;
      render();
    },
    hide() {
      stop();
      loadToken++;
      stampId = "";
      run = null;
      circuit = null;
      panel.hidden = true;
      hooks.onCells([]);
    },
    picking: () => open && pickMode && !panel.hidden && Boolean(circuit),
    pick(block) {
      picked = block;
      pickMode = false;
      tab = "debug";
      render();
    },
  };
}

