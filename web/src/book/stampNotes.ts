import { icon } from "../icons/icons";
import { animateResize } from "../viewer/panelMotion";
import { oneLine } from "./renameTitle";
import { settle, startsTyping, typeOver, type StartedAt, type Typing } from "./typeOver";

/** As many as tools/add_stamps.py takes. */
const MAX_DESCRIPTION = 5000;
const MAX_STEP = 1000;

export type Described = { id: string; description?: string; setup?: string[] };

/** A description as it is kept: tidy lines, with one empty line at most between them. */
export const tidyLines = (text: string) =>
  text.split(/\r?\n/).map(oneLine).join("\n").replace(/\n{3,}/g, "\n\n").trim();

const tooLong = (most: number) => (text: string) => (text.length > most ? `Use up to ${most} letters; this has ${text.length}.` : null);

/** The steps with one changed, taken out when it is empty, or added at the end. */
export function withStep(steps: string[], index: number, text: string): string[] {
  const next = [...steps];
  next[index] = text;
  return next.filter(Boolean);
}

/**
 * The description under the title: one line of it, with a quiet "more" after it when there is more, so it never pushes
 * the lists far down. With room for more `lines` styles.css shows that many.
 * Without one there is only `add`, a few words on the line above.
 */
export function mountDescription(row: HTMLElement, add: HTMLButtonElement, save: (id: string, text: string) => Promise<void>, lines = 1): (stamp: Described) => void {
  row.className = "about-text";
  row.innerHTML = `<p class="about-words type-over" role="button" tabindex="0"></p><button type="button" class="about-more" aria-expanded="false" hidden>more</button>`;
  const text = row.querySelector<HTMLElement>(".about-words")!;
  const more = row.querySelector<HTMLButtonElement>(".about-more")!;
  let shown: Described = { id: "" };
  let typing: Typing | null = null;

  /** "more" only when there is more. */
  function measure(): void {
    if (row.classList.contains("open") || typing || !row.clientWidth) return;
    more.hidden = lines > 1 ? text.scrollHeight <= text.clientHeight + 2 : text.scrollWidth <= text.clientWidth + 1 && !text.textContent!.includes("\n");
  }

  function open(on: boolean): void {
    row.classList.toggle("open", on);
    more.textContent = on ? "less" : "more";
    more.setAttribute("aria-label", on ? "Show less of the description" : "Show the whole description");
    more.setAttribute("aria-expanded", String(on));
    text.scrollTop = 0;
    measure();
  }

  function paint(): void {
    text.textContent = shown.description ?? "";
    text.title = "Click to edit the description";
    row.hidden = !shown.description;
    // Not known yet is not the same as none.
    add.hidden = shown.description !== "";
    measure();
  }

  function start(at: { x: number; y: number } | null): void {
    if (typing) return;
    const { id } = shown;
    const wasOpen = row.classList.contains("open");
    row.hidden = false;
    add.hidden = true;
    row.classList.add("open", "typing");
    typing = typeOver(text, at, {
      value: shown.description ?? "",
      label: "Description",
      lines: true,
      tidy: tidyLines,
      problem: tooLong(MAX_DESCRIPTION),
      save: async (next) => {
        await save(id, next);
        if (shown.id === id) shown = { ...shown, description: next };
      },
      place: (choice, problem) => row.append(choice, problem),
      done: (saved, here) => {
        typing = null;
        row.classList.remove("typing");
        paint();
        open(wasOpen);
        if (here) settle(row.hidden ? add : text, saved && !row.hidden);
      },
    });
  }

  startsTyping(row, ".about-words", (_, at) => start(at));
  add.addEventListener("click", () => start(null));
  more.addEventListener("click", () => {
    const from = row.getBoundingClientRect().height;
    open(!row.classList.contains("open"));
    animateResize(row, from);
  });
  new ResizeObserver(measure).observe(row);

  return (stamp) => {
    if (typing && stamp.id === shown.id) return;
    const another = stamp.id !== shown.id;
    shown = stamp;
    typing?.cancel();
    paint();
    if (another) open(false);
  };
}

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** Rows for what to do before the build works, each to click and type over, and one to add another. */
export function stepsHtml(steps: string[]): string {
  return (
    (steps.length ? `<li class="role-head"><strong>Before it works</strong></li>` : "") +
    steps.map((step, index) => `<li class="setting setup-step"><span class="item-name type-over" role="button" tabindex="0" data-step="${index}" title="Click to edit">${esc(step)}</span></li>`).join("") +
    `<li class="add-step"><button type="button" class="link" data-add-step>${icon("plus", 14)} Add a setup note</button></li>`
  );
}

export type SetupSteps = {
  /** A step is being typed over for this stamp, so the list must not be drawn again now. */
  typing: (stampId: string) => boolean;
  cancel: () => void;
};

/** Makes the steps in the Block setup list editable; `redraw` draws the list as it is kept. */
export function mountSetupSteps(list: HTMLElement, open: () => Described | null, save: (id: string, steps: string[]) => Promise<void>, redraw: () => void): SetupSteps {
  let typing: Typing | null = null;
  let typingId = "";
  let saving = false;
  /** The step clicked while another was being saved: it opens once that is done. */
  let next: { index: number; at: StartedAt } | null = null;

  const stepAt = (index: number) => list.querySelector<HTMLElement>(`[data-step="${index}"]`);

  function start(text: HTMLElement, at: StartedAt): void {
    const stamp = open();
    const index = Number(text.dataset.step);
    if (typing && saving) next = { index, at };
    if (typing || !stamp) return;
    next = null;
    const steps = stamp.setup ?? [];
    let removed = false;
    const row = text.closest("li")!;
    row.classList.add("typing");
    typingId = stamp.id;
    typing = typeOver(text, at, {
      value: steps[index] ?? "",
      label: "Setup note",
      tidy: oneLine,
      problem: tooLong(MAX_STEP),
      save: async (value) => {
        saving = true;
        try {
          await save(stamp.id, withStep(steps, index, value));
          removed = !value;
        } catch (error) {
          next = null;
          throw error;
        } finally {
          saving = false;
        }
      },
      place: (choice, problem) => row.append(choice, problem),
      done: (saved, here) => {
        typing = null;
        const then = next;
        next = null;
        // Another stamp's list is on its way already.
        if (open()?.id !== stamp.id) return;
        /** Where a step is now: those after one taken out moved up. */
        const moved = (step: number) => (removed && step > index ? step - 1 : step);
        const focused = document.activeElement;
        const inList = !here && list.contains(focused);
        const step = focused?.closest<HTMLElement>("[data-step]")?.dataset.step;
        redraw();
        const chosen = then && stepAt(moved(then.index));
        if (chosen) return start(chosen, then.at);
        const now = stepAt(index);
        const add = list.querySelector<HTMLElement>("[data-add-step]");
        if (here) settle(now ?? add, saved && now !== null);
        // Drawing the list again took the focus with it.
        else if (inList) ((step === undefined ? null : stepAt(moved(Number(step)))) ?? add)?.focus({ preventScroll: true });
      },
    });
    row.scrollIntoView({ block: "nearest" });
  }

  startsTyping(list, "[data-step]", start);
  list.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("[data-add-step]");
    if (!button || typing) return;
    const row = document.createElement("li");
    row.className = "setting setup-step";
    row.innerHTML = `<span class="item-name type-over" data-step="${open()?.setup?.length ?? 0}"></span>`;
    button.closest("li")!.before(row);
    start(row.querySelector<HTMLElement>("[data-step]")!, null);
  });

  return {
    typing: (id) => typing !== null && id === typingId,
    cancel: () => typing?.cancel(),
  };
}
