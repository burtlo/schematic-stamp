import { icon } from "../icons/icons";
import { EASE, reducedMotion } from "../viewer/panelMotion";

/** As many as tools/add_stamps.py takes. */
const MAX_NAME = 120;

type Named = { id: string; name: string };

export type RenameTitle = {
  /** The stamp now in the panel; one whose name is being typed keeps what is typed. */
  show: (stamp: Named) => void;
  /** Type over the name, with all of it selected. */
  start: () => void;
};

/** A name as it is kept: on one line, without spaces around it. */
export const tidyName = (text: string) => text.replace(/\s+/g, " ").trim();

/** What is wrong with a name, or null. */
export function nameProblem(name: string): string | null {
  if (!name) return "A stamp needs a name.";
  if (name.length > MAX_NAME) return `Use up to ${MAX_NAME} letters; this has ${name.length}.`;
  return null;
}

/**
 * The title as text to click and type in: the same letters in the same place, with a check and an X in place of the
 * buttons on its right, so neither ever lies over the name. `save` rejects with a message to show; what was typed is
 * then still there to change, save again or cancel.
 */
export function mountRenameTitle(heading: HTMLElement, buttons: HTMLElement, save: (id: string, name: string) => Promise<void>): RenameTitle {
  heading.innerHTML = `<span class="title-name" role="button" tabindex="0"></span>`;
  const text = heading.querySelector<HTMLElement>(".title-name")!;
  const choice = document.createElement("span");
  choice.className = "title-choice";
  choice.hidden = true;
  choice.innerHTML = `
    <button type="button" class="star title-save" aria-label="Save the name" title="Save the name (Enter)">${icon("check", 20)}</button>
    <button type="button" class="star title-cancel" aria-label="Cancel" title="Keep the old name (Escape)">${icon("close", 20)}</button>`;
  buttons.after(choice);
  const problem = document.createElement("p");
  problem.className = "title-problem";
  problem.setAttribute("role", "alert");
  problem.hidden = true;
  choice.after(problem);
  const saveButton = choice.querySelector<HTMLButtonElement>(".title-save")!;
  const cancelButton = choice.querySelector<HTMLButtonElement>(".title-cancel")!;
  let shown: Named = { id: "", name: "" };
  let editing = false;
  let busy = false;

  function paint(): void {
    text.textContent = shown.name;
    text.title = `${shown.name}\nClick to rename`;
    text.setAttribute("aria-label", `${shown.name}, rename`);
  }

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

  function begin(): void {
    if (editing || !shown.id || heading.closest(".collapsed")) return;
    editing = true;
    text.setAttribute("contenteditable", "plaintext-only");
    // Older browsers only know "true"; pasted looks are dropped when it is saved.
    if (!text.isContentEditable) text.setAttribute("contenteditable", "true");
    text.setAttribute("role", "textbox");
    text.setAttribute("aria-label", "Name");
    text.removeAttribute("title");
    text.spellcheck = false;
    choice.hidden = false;
    buttons.classList.add("away");
    text.focus({ preventScroll: true });
    if (!reducedMotion()) choice.animate([{ opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1 }], { duration: 180, easing: EASE });
  }

  function end(): void {
    if (!editing) return;
    editing = false;
    setBusy(false);
    say("");
    text.removeAttribute("contenteditable");
    text.setAttribute("role", "button");
    text.scrollTop = 0;
    choice.hidden = true;
    buttons.classList.remove("away");
    paint();
  }

  /** Back to the title, with the keyboard still on it but no outline, which would look like still typing. */
  function finish(): void {
    end();
    text.classList.add("done");
    text.focus({ preventScroll: true });
  }

  async function submit(): Promise<void> {
    if (!editing || busy) return;
    const { id } = shown;
    const name = tidyName(text.textContent ?? "");
    if (name === shown.name) return finish();
    let wrong = nameProblem(name);
    if (!wrong) {
      say("");
      setBusy(true);
      try {
        await save(id, name);
      } catch (error) {
        wrong = error instanceof Error ? error.message : String(error);
      }
      // Another stamp was opened meanwhile, so this title is not about that name any more.
      if (!editing || shown.id !== id) return;
      setBusy(false);
    }
    if (wrong) {
      say(`Not saved. ${wrong}`);
      text.focus({ preventScroll: true });
      return;
    }
    shown = { id, name };
    finish();
    if (!reducedMotion()) text.animate([{ backgroundColor: "rgba(var(--accent-rgb), 0.45)" }, { backgroundColor: "transparent" }], { duration: 700, easing: "ease-out" });
  }

  function selectAll(): void {
    getSelection()?.selectAllChildren(text);
  }

  /** Puts the bar between the letters that were clicked. */
  function caretAt(x: number, y: number): void {
    const range = document.caretRangeFromPoint?.(x, y);
    if (!range || !text.contains(range.startContainer)) return;
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
  }

  text.addEventListener("blur", () => text.classList.remove("done"));
  text.addEventListener("click", (event) => {
    if (editing) return;
    begin();
    if (editing) caretAt(event.clientX, event.clientY);
  });
  text.addEventListener("keydown", (event) => {
    if (!editing) {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      begin();
      selectAll();
      return;
    }
    // Letters and arrows are for the name, not for the viewer's shortcuts.
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (!busy) finish();
    }
  });
  // While it is being saved it stays as sent; taking its focus away would lose the place in it.
  text.addEventListener("beforeinput", (event) => busy && event.preventDefault());
  text.addEventListener("input", () => !problem.hidden && say(""));
  // The bar stays in the name when a button is pressed.
  choice.addEventListener("pointerdown", (event) => event.preventDefault());
  choice.addEventListener("mousedown", (event) => event.preventDefault());
  choice.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || busy) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  });
  saveButton.addEventListener("click", () => void submit());
  cancelButton.addEventListener("click", finish);
  // Clicking elsewhere without having changed anything is done with it; a changed name waits for the check or the X.
  document.addEventListener("pointerdown", (event) => {
    if (!editing || busy || heading.contains(event.target as Node) || choice.contains(event.target as Node)) return;
    if (tidyName(text.textContent ?? "") === shown.name) end();
  }, true);

  return {
    show(stamp) {
      if (editing && stamp.id === shown.id) return;
      end();
      shown = { id: stamp.id, name: stamp.name };
      paint();
    },
    start() {
      begin();
      if (editing) selectAll();
    },
  };
}
