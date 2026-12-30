import { icon } from "../icons/icons";
import { animateResize } from "../viewer/panelMotion";
import { popOut } from "../viewer/popOut";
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

/** Where the parts are: the line that says what changed, and the two buttons. */
export type SaveAsPlaces = { row: HTMLElement; undo: HTMLButtonElement; save: HTMLButtonElement };

/**
 * Saving the open stamp as a new one while it differs from its file: `row` says what changed, `undo` goes back and
 * `save` pops out into a panel with the name box, how saving goes and what came of it. The buttons are always there,
 * dimmed while there is nothing to undo or save, so the title beside them never moves. The row lies over the stamp's size and
 * shows instead of it, so hiding a layer never moves the squares below it mid-drag. Returns the function that tells it
 * the changes.
 */
export function mountSaveAs({ row, undo: undoButton, save: saveButton }: SaveAsPlaces, { onSave, onUndo }: SaveAsOptions, book: SaveAsBook): (changes: StampChanges | null) => void {
  row.innerHTML = `<span class="save-changes" role="status"></span>`;
  const root = document.createElement("section");
  root.className = "pop-out hud-save";
  root.id = "hud-save";
  root.setAttribute("aria-label", "Save as");
  root.innerHTML = `
    <button type="button" class="save-title" aria-label="Close Save as"><h3></h3>${icon("save", 20)}<span class="caret" aria-hidden="true">▴</span></button>
    <div class="save-card saved" role="status" hidden>
      <p class="save-name"></p>
      <p class="saved-where"></p>
      <p class="saved-game"></p>
      <span class="save-form-actions"><button type="button" data-original></button><button type="button" class="primary" data-ok>OK</button></span>
    </div>
    <form class="save-card save-form" hidden>
      <label for="hud-save-name">Name</label>
      <input id="hud-save-name" type="text" maxlength="120" required autocomplete="off">
      <label class="save-cut" hidden><input type="checkbox" id="hud-save-cut" checked> Leave out hidden layers</label>
      <p class="meta save-where"></p>
      <p class="meta save-note"></p>
      <p class="save-problem" role="alert"></p>
      <span class="save-form-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Save new stamp</button></span>
    </form>
    <div class="save-card saving" role="status" hidden>
      <p class="save-name"></p>
      <span class="save-bar" aria-hidden="true"></span>
      <p class="meta saving-now"></p>
    </div>`;
  document.body.append(root);
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const heading = $("h3");
  const title = $<HTMLButtonElement>(".save-title");
  const line = row.querySelector<HTMLElement>(".save-changes")!;
  const form = $<HTMLFormElement>("form");
  const submit = $<HTMLButtonElement>("form [type=submit]");
  const nameBox = $<HTMLInputElement>("#hud-save-name");
  const cutRow = $(".save-cut");
  const cutBox = $<HTMLInputElement>("#hud-save-cut");
  const problemLine = $(".save-problem");
  const savingCard = $(".saving");
  const savedCard = $(".saved");
  let kept = takeSaved();
  let original = "";
  let changes: StampChanges | null = null;
  let suggested = "";
  let busy = false;

  /** Over the head of the stamp's panel, as wide as that is, with the picture on the button staying where it was. */
  function place(rect: DOMRect): void {
    const beside = saveButton.closest("aside")!.getBoundingClientRect();
    const inset = 8;
    root.style.left = `${beside.left + inset}px`;
    root.style.width = `${beside.width - 2 * inset}px`;
    root.style.top = `${rect.top}px`;
    title.style.height = `${rect.height}px`;
    title.style.setProperty("--picture-right", `${beside.right - inset - rect.right}px`);
  }
  const panel = popOut({ button: saveButton, pop: root, place, mayClose: () => !busy });

  /** Which of the three the panel has, easing to its new height. */
  function show(card: HTMLElement, text: string): void {
    const from = root.getBoundingClientRect().height;
    for (const each of [savedCard, form, savingCard]) each.hidden = each !== card;
    heading.textContent = text;
    title.disabled = card === savingCard;
    if (panel.isOpen()) animateResize(root, from);
  }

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

  /** Back to the suggested name. A press outside only closes the panel, so what was typed is there when it opens again. */
  function forget(): void {
    nameBox.value = suggested = "";
    cutBox.checked = true;
  }

  function open(): void {
    showProblem("");
    suggest();
    show(form, "Save as a new stamp");
    panel.open();
    nameBox.focus({ preventScroll: true });
    nameBox.select();
  }

  /** The form makes way for how it is going, and comes back as it was if saving fails. */
  function setBusy(on: boolean, name: string): void {
    busy = on;
    $(".saving .save-name").textContent = name;
    if (on) show(savingCard, "Saving…");
    else show(form, "Save as a new stamp");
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

  function showSaved(saved: SavedStamp): void {
    const palettes = book.palettes();
    $(".saved-where").textContent = `This is your new stamp, in ${book.place()}.${palettes > 1 ? ` It is also one of this build's ${palettes} palettes, under Design.` : ""}`;
    $(".saved-game").textContent = saved.say ? `It is in your game too. Say “show me ${saved.say}”.` : saved.gameProblem ? `It could not be copied to your game: ${saved.gameProblem}` : "";
    $(".saved-game").classList.toggle("save-problem", Boolean(saved.gameProblem));
    $("[data-original]").textContent = `Back to ${saved.from.name}`;
    $(".saved .save-name").textContent = saved.name;
    original = saved.from.id;
    show(savedCard, "✓ Saved");
    panel.open();
  }

  saveButton.addEventListener("click", () => (panel.isOpen() ? panel.close() : open()));
  title.addEventListener("click", () => panel.close());
  undoButton.addEventListener("click", onUndo);
  $("[data-cancel]").addEventListener("click", () => {
    panel.close();
    forget();
  });
  $("[data-ok]").addEventListener("click", () => panel.close());
  $("[data-original]").addEventListener("click", () => {
    panel.close(false);
    book.open(original);
  });
  cutBox.addEventListener("change", suggest);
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
    tell();
    const ticking = setInterval(tell, 1000);
    const cut = cuts();
    setBusy(true, name);
    let problem = "";
    try {
      await onSave(name, cut);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    clearInterval(ticking);
    // Once saved, the page is reloading with the new stamp, so it goes on saying so until then.
    if (!problem) return;
    setBusy(false, name);
    showProblem(problem);
    submit.focus({ preventScroll: true });
  });

  return (next) => {
    const problem = next ? saveProblem(next) : "";
    const another = next?.stampId !== changes?.stampId;
    if (savedCard.hidden ? another || !hasChanges(next!) || problem : another || hasChanges(next!)) panel.close();
    if (another) forget();
    changes = next;
    const changed = Boolean(next && hasChanges(next));
    if (kept && next?.stampId === kept.id && !changed) {
      showSaved(kept);
      kept = null;
    }
    row.parentElement!.classList.toggle("changed", changed);
    enableButtons();
    line.textContent = line.title = problem || (next && changed ? changesText(next) : "As built");
    if (!next || !changed) return;
    suggest();
  };
}
