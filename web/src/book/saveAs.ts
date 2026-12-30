import { changesText, hasChanges, layerChoice, saveNote, saveProblem, suggestedName, type StampChanges } from "./saveOffer";

export type SaveAsOptions = {
  /** Saves what is shown as a new stamp, without its hidden layers when `cut`; rejects with a message to show. */
  onSave: (name: string, cut: boolean) => Promise<void>;
  /** Shows the stamp as built, with every layer. */
  onUndo: () => void;
};

/** What the form and the message after saving need from the stamp book. */
export type SaveAsBook = {
  /** Name of the category the open stamp is in; a new one goes there too. */
  place: () => string;
  /** How many palettes the open stamp's build has. */
  palettes: () => number;
  open: (stampId: string) => void;
};

/** A stamp just saved, to tell about once the page has reloaded with it. */
export type SavedStamp = {
  id: string;
  name: string;
  from: { id: string; name: string };
  /** Its name in the game, when it was copied there. */
  say?: string;
  /** Why it was not copied to the game. */
  gameProblem?: string;
};

const SAVED_KEY = "stamp-book:saved";
/** Saving usually takes a few seconds; after this many it says that it is still going. */
const SLOW_AFTER = 8;

export function keepSaved(saved: SavedStamp): void {
  sessionStorage.setItem(SAVED_KEY, JSON.stringify(saved));
}

/** The stamp kept for after the reload, once. */
function takeSaved(): SavedStamp | null {
  const kept = sessionStorage.getItem(SAVED_KEY);
  sessionStorage.removeItem(SAVED_KEY);
  return kept ? JSON.parse(kept) : null;
}

/** Where the parts go: the name box and what comes of it, the line that says what changed, and the two buttons. */
export type SaveAsPlaces = { root: HTMLElement; row: HTMLElement; undo: HTMLButtonElement; save: HTMLButtonElement };

/**
 * Saving the open stamp as a new one while it differs from its file: `row` says what changed, `undo` goes back and
 * `save` opens the name box in `root`, which also has how saving goes and what came of it. The buttons are always there,
 * dimmed while there is nothing to undo or save, so the title beside them never moves. The row lies over the stamp's size and
 * shows instead of it, so hiding a layer never moves the squares below it mid-drag. Returns the function that tells it
 * the changes.
 */
export function mountSaveAs({ root, row, undo: undoButton, save: saveButton }: SaveAsPlaces, { onSave, onUndo }: SaveAsOptions, book: SaveAsBook): (changes: StampChanges | null) => void {
  row.innerHTML = `<span class="save-changes" role="status"></span>`;
  root.innerHTML = `
    <div class="save-card saved" role="status" hidden>
      <h3></h3>
      <p class="saved-where"></p>
      <p class="saved-game"></p>
      <span class="save-form-actions"><button type="button" data-original></button><button type="button" class="primary" data-ok>OK</button></span>
    </div>
    <form class="save-card save-form" hidden>
      <h3>Save as a new stamp</h3>
      <label for="hud-save-name">Name</label>
      <input id="hud-save-name" type="text" maxlength="120" required autocomplete="off">
      <label class="save-cut" hidden><input type="checkbox" id="hud-save-cut" checked> Leave out hidden layers</label>
      <p class="meta save-where"></p>
      <p class="meta save-note"></p>
      <p class="save-problem" role="alert"></p>
      <span class="save-form-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Save new stamp</button></span>
    </form>
    <div class="save-card saving" role="status" hidden>
      <h3></h3>
      <span class="save-bar" aria-hidden="true"></span>
      <p class="meta saving-now"></p>
    </div>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const line = row.querySelector<HTMLElement>(".save-changes")!;
  const form = $<HTMLFormElement>("form");
  const submit = $<HTMLButtonElement>("form [type=submit]");
  const nameBox = $<HTMLInputElement>("#hud-save-name");
  const cutRow = $(".save-cut");
  const cutBox = $<HTMLInputElement>("#hud-save-cut");
  const problemLine = $(".save-problem");
  const savingCard = $(".saving");
  const savedCard = $(".saved");
  let saved = takeSaved();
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
    $(".save-where").textContent = `Goes in ${book.place()}. ${changes.stampName} stays as it is.`;
    $(".save-note").textContent = saveNote(changes, cuts());
  }

  function showProblem(text: string): void {
    problemLine.textContent = text && `Not saved. ${text}`;
    submit.textContent = text ? "Try again" : "Save new stamp";
  }

  function open(): void {
    showProblem("");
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

  /** The form makes way for how it is going, and comes back as it was if saving fails. */
  function setBusy(on: boolean): void {
    busy = on;
    form.hidden = on;
    savingCard.hidden = !on;
    enableButtons();
  }

  function enableButtons(): void {
    const changed = Boolean(changes && hasChanges(changes));
    const problem = changes ? saveProblem(changes) : "";
    undoButton.disabled = busy || !changed;
    saveButton.disabled = busy || !changed || Boolean(problem);
    undoButton.title = changed ? "Undo all: show the stamp as built, with every layer" : "Undo all: nothing has changed";
    saveButton.title = problem ? `Save as: ${problem}` : changed ? "Save as: keep this version as a stamp of its own" : "Save as: swap, texture or set a block, or hide a layer first";
  }

  function showSaved(shown: boolean): void {
    savedCard.hidden = !shown;
    if (!shown || !saved) return;
    const palettes = book.palettes();
    $(".saved h3").textContent = `Saved “${saved.name}”`;
    $(".saved-where").textContent = `This is your new stamp, in ${book.place()}.${palettes > 1 ? ` It is also one of this build's ${palettes} palettes, under Design.` : ""}`;
    $(".saved-game").textContent = saved.say ? `It is in your game too. Say “show me ${saved.say}”.` : saved.gameProblem ? `It could not be copied to your game: ${saved.gameProblem}` : "";
    $(".saved-game").classList.toggle("save-problem", Boolean(saved.gameProblem));
    $("[data-original]").textContent = `Back to ${saved.from.name}`;
  }

  saveButton.addEventListener("click", () => (form.hidden ? open() : close()));
  undoButton.addEventListener("click", onUndo);
  $("[data-cancel]").addEventListener("click", close);
  $("[data-ok]").addEventListener("click", () => {
    saved = null;
    showSaved(false);
  });
  $("[data-original]").addEventListener("click", () => saved && book.open(saved.from.id));
  cutBox.addEventListener("change", suggest);
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const name = nameBox.value.trim();
    const started = Date.now();
    const tell = () => {
      const seconds = Math.round((Date.now() - started) / 1000);
      $(".saving-now").textContent = seconds < SLOW_AFTER ? "Drawing its pictures and adding it to your stamps. It opens here in a few seconds." : `Still working, ${seconds} seconds so far. It opens here when it is ready.`;
    };
    showProblem("");
    $(".saving h3").textContent = `Saving “${name}”…`;
    tell();
    const ticking = setInterval(tell, 1000);
    const cut = cuts();
    setBusy(true);
    let problem = "";
    try {
      await onSave(name, cut);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    clearInterval(ticking);
    // Once saved, the page is reloading with the new stamp, so it goes on saying so until then.
    if (!problem) return;
    setBusy(false);
    showProblem(problem);
    submit.focus({ preventScroll: true });
  });

  return (next) => {
    const problem = next ? saveProblem(next) : "";
    if (!next || next.stampId !== changes?.stampId || !hasChanges(next) || problem) close();
    changes = next;
    const changed = Boolean(next && hasChanges(next));
    root.hidden = !next && !busy;
    showSaved(Boolean(saved && next?.stampId === saved.id && !changed));
    row.parentElement!.classList.toggle("changed", changed);
    enableButtons();
    line.textContent = line.title = problem || (next && changed ? changesText(next) : "As built");
    if (!next || !changed) return;
    suggest();
  };
}
