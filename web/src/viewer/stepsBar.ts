/** The bar under a build made in steps: which step shows, what to do in it, and the way to the next. */
import { icon } from "../icons/icons";
import type { BuildStep, StepItem, StepWork } from "./buildSteps";

export type StepsBar = {
  /** Offer these steps with the finished build showing; null takes the bar away. */
  open(steps: BuildStep[] | null, extras?: StepItem[]): void;
  /** Mark a step as showing; null is the finished build. */
  show(at: number | null, work?: StepWork): void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const itemsText = (items: StepItem[]) => items.map(({ name, count }) => `${count} ${name}`).join(", ");

export function mountStepsBar(after: HTMLElement, go: (at: number | null) => void): StepsBar {
  const root = document.createElement("section");
  root.id = "steps-bar";
  root.hidden = true;
  root.setAttribute("aria-label", "Build steps");
  after.after(root);
  let steps: BuildStep[] = [];
  let extras: StepItem[] = [];

  root.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-step]");
    if (btn) go(btn.dataset.step === "end" ? null : Number(btn.dataset.step));
  });

  function show(at: number | null, work?: StepWork): void {
    const step = at === null ? null : steps[at];
    const back = at === null ? steps.length - 1 : at - 1;
    const next = at === null ? 0 : at + 1 < steps.length ? at + 1 : "end";
    const line = (kind: string, label: string, items: StepItem[]) => (items.length ? `<li class="step-${kind}"><b>${label}</b> ${esc(itemsText(items))}</li>` : "");
    const todo = step?.auto
      ? `<li class="step-auto"><b>Watch</b> The game does this by itself</li>`
      : work ? line("place", "Place", work.place) + line("remove", "Break", work.remove) + line("set", "Set", work.set) : "";
    const spare = extras.length ? `<li><b>Also have ready</b> ${esc(itemsText(extras))}. You get ${extras.length === 1 && extras[0].count === 1 ? "it" : "them"} back.</li>` : "";
    // Buttons are drawn again on every step, so keyboard focus is put back on the one that was pressed.
    const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.role : undefined;
    root.innerHTML = `
      <button type="button" class="step-move" data-role="back" data-step="${back}" title="Step before (,)" aria-label="Step before" ${at === 0 ? "disabled" : ""}>${icon("chevronLeft", 20)}</button>
      <div class="step-body" aria-live="polite">
        <p class="step-title"><span>${at === null ? "Finished" : `Step ${at + 1} of ${steps.length}`}</span> ${esc(step ? step.title : `Made in ${steps.length} steps`)}</p>
        ${step?.note ? `<p class="step-note">${esc(step.note)}</p>` : ""}
        <ul class="step-work">${step ? todo : spare}</ul>
        <div class="step-dots" role="group" aria-label="Go to a step">${steps
          .map((each, i) => `<button type="button" class="${each.auto ? "auto" : ""}" data-step="${i}" data-role="dot-${i}" title="${esc(each.title)}" aria-label="Step ${i + 1}: ${esc(each.title)}" ${i === at ? 'aria-current="step"' : ""}>${i + 1}</button>`)
          .join("")}<button type="button" class="end" data-step="end" data-role="dot-end" title="The finished build" ${at === null ? 'aria-current="step"' : ""}>Finished</button></div>
      </div>
      ${at === null
        ? `<button type="button" class="step-move step-start" data-role="next" data-step="0" title="First step (.)">Start</button>`
        : `<button type="button" class="step-move" data-role="next" data-step="${next}" title="${next === "end" ? "The finished build" : "Next step"} (.)" aria-label="${next === "end" ? "The finished build" : "Next step"}">${icon("chevronRight", 20)}</button>`}`;
    if (focused) root.querySelector<HTMLElement>(`[data-role="${focused}"]:not(:disabled)`)?.focus();
  }

  return {
    open(list, ready = []) {
      steps = list ?? [];
      extras = ready;
      root.hidden = !steps.length;
      if (steps.length) show(null);
      else root.innerHTML = "";
    },
    show,
  };
}
