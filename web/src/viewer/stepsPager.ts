/** The pages in Block setup for a build made in steps: a start page with what to have ready, then one page for each step. */
import { icon } from "../icons/icons";
import type { SettingsRow } from "../schem/blockSettings";
import type { BuildStep, StepItem, StepWork } from "./buildSteps";

export type StepsPager = {
  /** Offer these steps, with none marked yet, while the whole build shows; null takes the pages away. */
  open(steps: BuildStep[] | null, extras?: StepItem[]): void;
  /** Turn to a step's page, with what there is to do in it and to set by hand; null is the finished build. */
  show(at: number | null, work?: StepWork, settings?: SettingsRow[]): void;
  /** Draw the page again, once the pictures of the blocks have arrived. */
  redraw(): void;
};

type Icons = {
  html: (itemId: string) => string;
  paint: (within: ParentNode) => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function mountStepsPager(host: HTMLElement, icons: Icons, go: (at: number | null) => void): StepsPager {
  const root = document.createElement("section");
  root.id = "steps-pager";
  root.hidden = true;
  root.setAttribute("aria-label", "Build steps");
  host.append(root);
  let steps: BuildStep[] = [];
  let extras: StepItem[] = [];
  /** Whether a step has been opened: until then the start page shows, and does not say the build is finished. */
  let begun = false;
  let page: { at: number | null; work?: StepWork; settings?: SettingsRow[] } = { at: null };

  root.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-step]");
    if (btn) go(btn.dataset.step === "end" ? null : Number(btn.dataset.step));
  });

  const itemsHtml = (kind: string, label: string, items: StepItem[]) =>
    items.length
      ? `<div class="step-${kind}"><h4>${label}</h4><ul>${items.map(({ id, name, count }) => `<li>${icons.html(id)}<b>${count}</b> <span>${esc(name)}</span></li>`).join("")}</ul></div>`
      : "";

  function settingsHtml(rows: SettingsRow[]): string {
    const lines = rows.map(({ label, count, itemId }) => {
      const cut = label.indexOf(": ");
      return `<li>${icons.html(itemId)}<b>${count}</b> <span>${esc(label.slice(0, cut))}<small>${esc(label.slice(cut + 2))}</small></span></li>`;
    });
    return lines.length ? `<div class="step-hand"><h4>Set by hand</h4><ul>${lines.join("")}</ul></div>` : "";
  }

  function startPage(): string {
    const back = `You get ${extras.length === 1 && extras[0].count === 1 ? "it" : "them"} back.`;
    return `
      ${itemsHtml("ready", "Also have ready", extras)}
      ${extras.length ? `<p class="step-note">${back}</p>` : ""}
      <button type="button" class="step-start" data-role="next" data-step="0" title="First step (.)">Start${icon("chevronRight", 18)}</button>`;
  }

  function stepPage(step: BuildStep, work?: StepWork, settings: SettingsRow[] = []): string {
    const told = new Set(settings.map(({ itemId }) => itemId));
    const todo = step.auto
      ? `<div class="step-auto"><h4>Watch</h4><p>The game does this by itself</p></div>`
      : work ? itemsHtml("place", "Place", work.place) + itemsHtml("remove", "Break", work.remove) + itemsHtml("set", "Set", work.set.filter(({ id }) => !told.has(id))) + settingsHtml(settings) : "";
    return `
      <p class="step-title">${esc(step.title)}</p>
      ${step.note ? `<p class="step-note">${esc(step.note)}</p>` : ""}
      ${todo}`;
  }

  function draw(): void {
    const { at, work, settings } = page;
    root.toggleAttribute("data-paging", at !== null);
    const count = `${steps.length} step${steps.length === 1 ? "" : "s"}`;
    const finished = at === null && begun;
    const heading = at !== null ? `<b>Step ${at + 1}</b> of ${steps.length}` : begun ? "<b>Finished</b>" : `<b>Build it yourself</b> in ${count}`;
    const back = finished ? steps.length - 1 : (at ?? 0) - 1;
    const after = at === null ? 0 : at + 1 < steps.length ? at + 1 : "end";
    const afterName = after === "end" ? "The finished build" : at === null ? "First step" : "Next step";
    const dot = (each: BuildStep, i: number) => {
      const state = finished || (at !== null && i < at) ? "done" : "";
      return `<button type="button" class="${[state, each.auto ? "auto" : ""].filter(Boolean).join(" ")}" data-step="${i}" data-role="dot-${i}" title="${esc(each.title)}" aria-label="Step ${i + 1}: ${esc(each.title)}" ${i === at ? 'aria-current="step"' : ""}>${i + 1}</button>`;
    };
    // Buttons are drawn again on every page, so keyboard focus is put back on the one that was pressed.
    const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.role : undefined;
    root.innerHTML = `
      <div class="step-head">
        <button type="button" class="step-move" data-role="back" data-step="${back}" title="Step before (,)" aria-label="Step before" ${back < 0 ? "disabled" : ""}>${icon("chevronLeft", 20)}</button>
        <h3 class="step-heading">${heading}</h3>
        <button type="button" class="step-move" data-role="${at === null && !begun ? "first" : "next"}" data-step="${after}" title="${afterName} (.)" aria-label="${afterName}" ${finished ? "disabled" : ""}>${icon("chevronRight", 20)}</button>
      </div>
      <div class="step-track" role="group" aria-label="Go to a step">${steps.map(dot).join("")}<button type="button" class="end" data-step="end" data-role="dot-end" title="The finished build" aria-label="The finished build" ${finished ? 'aria-current="step"' : ""}>${icon("check", 16)}</button></div>
      <div class="step-page" aria-live="polite">${
        at !== null
          ? stepPage(steps[at], work, settings)
          : begun
            ? `<p class="step-title">Made in ${count}</p><button type="button" class="step-start" data-role="again" data-step="0" title="First step (.)">Start again${icon("chevronRight", 18)}</button>`
            : startPage()
      }</div>`;
    icons.paint(root);
    if (focused) root.querySelector<HTMLElement>(`[data-role="${focused}"]:not(:disabled)`)?.focus();
  }

  return {
    open(list, ready = []) {
      steps = list ?? [];
      extras = ready;
      begun = false;
      page = { at: null };
      root.hidden = !steps.length;
      if (steps.length) draw();
      else root.innerHTML = "";
    },
    show(at, work, settings) {
      if (at !== null) begun = true;
      page = { at, work, settings };
      draw();
    },
    redraw() {
      if (steps.length) draw();
    },
  };
}
