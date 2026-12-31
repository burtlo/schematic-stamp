import { icon } from "../icons/icons";
import { EASE, reducedMotion } from "../viewer/panelMotion";

export type TypeOver = {
  /** The text as it is. */
  value: string;
  /** What it is, for a screen reader. */
  label: string;
  /** Enter starts a new line, and Ctrl+Enter saves. */
  lines?: boolean;
  tidy: (text: string) => string;
  /** What is wrong with a tidied text, or null. */
  problem: (text: string) => string | null;
  /** Rejects with a message to show. */
  save: (text: string) => Promise<void>;
  /** Puts the check and the X, and the line for what went wrong, where they cover none of the text. */
  place: (choice: HTMLElement, problem: HTMLElement) => void;
  /**
   * Typing is over: saved, or given up. The place for the text draws itself again.
   * `here` is false when the focus moved elsewhere while it was being saved; it is not to be taken back then.
   */
  done: (saved: boolean, here: boolean) => void;
};

export type Typing = { cancel: () => void };

/** Where someone started: the point they clicked, or the keyboard, which selects all of it. */
export type StartedAt = { x: number; y: number } | null;

/** Puts the bar between the letters that were clicked. */
function caretAt(text: HTMLElement, { x, y }: { x: number; y: number }): void {
  const range = document.caretRangeFromPoint?.(x, y);
  if (!range || !text.contains(range.startContainer)) return;
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
}

/**
 * Text that is typed over where it stands: the same letters in the same place, with a check and an X beside or under
 * it. When saving fails it says why, and what was typed is still there to change, save again or cancel.
 */
export function typeOver(text: HTMLElement, at: StartedAt, options: TypeOver): Typing {
  const choice = document.createElement("span");
  choice.className = "type-choice";
  choice.innerHTML = `
    <button type="button" class="star type-save" aria-label="Save" title="Save (${options.lines ? "Ctrl+Enter" : "Enter"})">${icon("check", 20)}</button>
    <button type="button" class="star type-cancel" aria-label="Cancel" title="Leave it as it was (Escape)">${icon("close", 20)}</button>`;
  const problem = document.createElement("p");
  problem.className = "type-problem";
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  const saveButton = choice.querySelector<HTMLButtonElement>(".type-save")!;
  const cancelButton = choice.querySelector<HTMLButtonElement>(".type-cancel")!;
  const listening = new AbortController();
  const { signal } = listening;
  let busy = false;
  let over = false;

  const typed = () => options.tidy(text.innerText);

  function say(message: string): void {
    problem.textContent = message;
    problem.hidden = !message;
    if (message && !reducedMotion()) problem.animate([{ opacity: 0, translate: "0 -4px" }, { opacity: 1, translate: "0 0" }], { duration: 180, easing: EASE });
  }

  function setBusy(on: boolean): void {
    busy = on;
    text.setAttribute("aria-busy", String(on));
    choice.classList.toggle("busy", on);
    saveButton.disabled = cancelButton.disabled = on;
  }

  function end(saved: boolean): void {
    if (over) return;
    over = true;
    listening.abort();
    const focused = document.activeElement;
    const here = !focused || focused === document.body || text.contains(focused) || choice.contains(focused);
    choice.remove();
    problem.remove();
    for (const name of ["contenteditable", "aria-busy", "aria-label"]) text.removeAttribute(name);
    text.setAttribute("role", "button");
    text.scrollTop = 0;
    options.done(saved, here);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const value = typed();
    if (value === options.value) return end(false);
    let wrong = options.problem(value);
    if (!wrong) {
      say("");
      setBusy(true);
      try {
        await options.save(value);
      } catch (error) {
        wrong = error instanceof Error ? error.message : String(error);
      }
      // Given up meanwhile, because another stamp was opened.
      if (over) return;
      setBusy(false);
    }
    if (!wrong) return end(true);
    say(`Not saved. ${wrong}`);
    text.focus({ preventScroll: true });
  }

  text.textContent = options.value;
  text.setAttribute("contenteditable", "plaintext-only");
  // Older browsers only know "true"; pasted looks are dropped when it is saved.
  if (!text.isContentEditable) text.setAttribute("contenteditable", "true");
  text.setAttribute("role", "textbox");
  text.setAttribute("aria-label", options.label);
  if (options.lines) text.setAttribute("aria-multiline", "true");
  text.removeAttribute("title");
  text.spellcheck = false;
  options.place(choice, problem);
  text.focus({ preventScroll: true });
  if (at) caretAt(text, at);
  else getSelection()?.selectAllChildren(text);
  if (!reducedMotion()) choice.animate([{ opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1 }], { duration: 180, easing: EASE });

  text.addEventListener("keydown", (event) => {
    // Letters and arrows are for the text, not for the viewer's shortcuts.
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Enter" && (!options.lines || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (!busy) end(false);
    }
  }, { signal });
  // While it is being saved it stays as sent; taking its focus away would lose the place in it.
  text.addEventListener("beforeinput", (event) => busy && event.preventDefault(), { signal });
  text.addEventListener("input", () => !problem.hidden && say(""), { signal });
  // The bar stays in the text when a button is pressed.
  choice.addEventListener("pointerdown", (event) => event.preventDefault());
  choice.addEventListener("mousedown", (event) => event.preventDefault());
  choice.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    event.stopPropagation();
    end(false);
  });
  saveButton.addEventListener("click", () => void submit());
  cancelButton.addEventListener("click", () => end(false));
  // Clicking elsewhere without having changed anything is done with it; a changed text waits for the check or the X.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (busy || text.contains(target) || choice.contains(target) || problem.contains(target)) return;
    if (typed() === options.value) end(false);
  }, { capture: true, signal });

  return { cancel: () => end(false) };
}

/** Clicking a text that matches, or Enter on it, starts typing over it. */
export function startsTyping(root: HTMLElement, selector: string, start: (text: HTMLElement, at: StartedAt) => void): void {
  const idle = (target: EventTarget | null) => {
    const text = (target as HTMLElement | null)?.closest<HTMLElement>(selector);
    return text && !text.hasAttribute("contenteditable") && !text.closest(".collapsed") ? text : null;
  };
  root.addEventListener("click", (event) => {
    const text = idle(event.target);
    // Dragging over it selects it, to copy.
    if (text && getSelection()?.isCollapsed !== false) start(text, { x: event.clientX, y: event.clientY });
  });
  root.addEventListener("keydown", (event) => {
    const text = idle(event.target);
    if (!text || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    event.stopPropagation();
    start(text, null);
  });
}

/** Back on the text with the keyboard, without the outline, which would look like still typing; a new text glows once. */
export function settle(text: HTMLElement | null, saved: boolean): void {
  if (!text) return;
  text.classList.add("done");
  text.addEventListener("blur", () => text.classList.remove("done"), { once: true });
  text.focus({ preventScroll: true });
  if (saved && !reducedMotion()) text.animate([{ backgroundColor: "rgba(var(--accent-rgb), 0.45)" }, { backgroundColor: "transparent" }], { duration: 700, easing: "ease-out" });
}
