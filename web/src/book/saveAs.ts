import { changesText, hasChanges, layerChoice, saveNote, saveProblem, suggestedName, type StampChanges } from "./saveOffer";

export type SaveAsOptions = {
  /** Saves what is shown as a new stamp, without its hidden layers when `cut`; rejects with a message to show. */
  onSave: (name: string, cut: boolean) => Promise<void>;
  /** Shows the stamp as built, with every layer. */
  onUndo: () => void;
};

const NOTE_KEY = "stamp-book:saved-note";

/** Shows a line under this stamp's title once the page has reloaded with it. */
export function keepSavedNote(stampId: string, note: string): void {
  if (note) sessionStorage.setItem(NOTE_KEY, JSON.stringify({ stampId, note }));
}

/** The line kept for after the reload, once. */
function takeSavedNote(): { stampId: string; note: string } | null {
  const kept = sessionStorage.getItem(NOTE_KEY);
  sessionStorage.removeItem(NOTE_KEY);
  return kept ? JSON.parse(kept) : null;
}

/**
 * Saving the open stamp as a new one while it differs from its file: `saveButton` beside its title, and `root`
 * under the title with what changed, a way back, and the name box. The line stays when nothing has changed, so
 * hiding a layer never moves the squares below it mid-drag. Returns the function that tells it the changes.
 */
export function mountSaveAs(root: HTMLElement, saveButton: HTMLButtonElement, { onSave, onUndo }: SaveAsOptions): (changes: StampChanges | null) => void {
  root.innerHTML = `
    <p class="save-line"><span class="save-changes" role="status"></span><button type="button" id="hud-save-undo" title="Show the stamp as built, with every layer">Undo all</button></p>
    <p class="meta saved-note" role="status" hidden></p>
    <form class="save-form" hidden>
      <label for="hud-save-name">Name for the new stamp</label>
      <input id="hud-save-name" type="text" maxlength="120" required autocomplete="off">
      <label class="save-cut" hidden><input type="checkbox" id="hud-save-cut" checked> Leave out hidden layers</label>
      <p class="meta save-note"></p>
      <span class="save-form-actions"><button type="submit" class="primary">Save</button><button type="button" data-cancel>Cancel</button></span>
      <p class="meta" role="status"></p>
    </form>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const line = $(".save-changes");
  const undoButton = $<HTMLButtonElement>("#hud-save-undo");
  const form = $<HTMLFormElement>("form");
  const nameBox = $<HTMLInputElement>("#hud-save-name");
  const cutRow = $(".save-cut");
  const cutBox = $<HTMLInputElement>("#hud-save-cut");
  const status = $("form [role=status]");
  const noteLine = $(".saved-note");
  const saved = takeSavedNote();
  let changes: StampChanges | null = null;
  let suggested = "";
  let busy = false;

  const cuts = () => {
    const choice = changes ? layerChoice(changes) : "keep";
    return choice === "cut" || (choice === "ask" && cutBox.checked);
  };

  /** New wording for the open form; a name someone typed stays. */
  function suggest(): void {
    if (!changes || busy) return;
    const untouched = nameBox.value === suggested;
    suggested = suggestedName(changes, cuts()).slice(0, nameBox.maxLength);
    if (untouched) nameBox.value = suggested;
    cutRow.hidden = layerChoice(changes) !== "ask";
    $(".save-note").textContent = saveNote(changes, cuts());
  }

  function open(): void {
    status.textContent = "";
    nameBox.value = suggested = "";
    cutBox.checked = true;
    suggest();
    form.hidden = false;
    saveButton.setAttribute("aria-expanded", "true");
    nameBox.focus();
    nameBox.select();
  }

  function close(): void {
    if (busy || form.hidden) return;
    const focused = form.contains(document.activeElement);
    form.hidden = true;
    saveButton.setAttribute("aria-expanded", "false");
    if (focused) saveButton.focus({ preventScroll: true });
  }

  saveButton.addEventListener("click", () => (form.hidden ? open() : close()));
  undoButton.addEventListener("click", onUndo);
  $("[data-cancel]").addEventListener("click", close);
  cutBox.addEventListener("change", suggest);
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    form.classList.add("busy");
    status.textContent = "Saving and drawing its pictures…";
    try {
      await onSave(nameBox.value.trim(), cuts());
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
      form.classList.remove("busy");
    }
  });

  return (next) => {
    const problem = next ? saveProblem(next) : "";
    if (!next || next.stampId !== changes?.stampId || !hasChanges(next) || problem) close();
    changes = next;
    const changed = Boolean(next && hasChanges(next));
    root.hidden = !next;
    noteLine.hidden = !saved || next?.stampId !== saved.stampId || changed;
    noteLine.textContent = noteLine.hidden ? "" : saved!.note;
    root.classList.toggle("changed", changed);
    undoButton.hidden = !changed;
    saveButton.hidden = !changed || Boolean(problem);
    line.textContent = line.title = problem || (next && changed ? changesText(next) : "As built");
    if (!next || !changed) return;
    suggest();
  };
}
