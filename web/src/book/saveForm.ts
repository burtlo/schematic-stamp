export type SaveForm = {
  form: HTMLFormElement;
  open: (name: string, note?: string) => void;
  /** New wording while it is open; a name someone typed stays. */
  suggest: (name: string, note?: string) => void;
  /** Does nothing while saving. */
  close: () => void;
};

/** A name box with Save and Cancel, for keeping what is shown as a new stamp. `onSave` rejects with a message to show. */
export function createSaveForm(inputId: string, onSave: (name: string) => Promise<void>): SaveForm {
  const form = document.createElement("form");
  form.className = "save-form";
  form.hidden = true;
  form.innerHTML = `
    <label for="${inputId}">Name for the new stamp</label>
    <input id="${inputId}" type="text" maxlength="120" required autocomplete="off">
    <p class="meta save-note"></p>
    <span class="save-form-actions"><button type="submit" class="primary">Save</button><button type="button" data-cancel>Cancel</button></span>
    <p class="meta" role="status"></p>`;
  const nameBox = form.querySelector("input")!;
  const noteLine = form.querySelector<HTMLElement>(".save-note")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;
  let suggested = "";
  let busy = false;
  let opener: Element | null = null;

  function suggest(name: string, note = ""): void {
    if (busy) return;
    const untouched = nameBox.value === suggested;
    suggested = name.slice(0, nameBox.maxLength);
    if (untouched) nameBox.value = suggested;
    noteLine.textContent = note;
  }

  function close(): void {
    if (busy || form.hidden) return;
    const focused = form.contains(document.activeElement);
    form.hidden = true;
    if (focused && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
  }

  form.querySelector("[data-cancel]")!.addEventListener("click", close);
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
      await onSave(nameBox.value.trim());
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
      form.classList.remove("busy");
    }
  });

  return {
    form,
    open(name, note) {
      if (busy) return;
      status.textContent = "";
      opener = document.activeElement;
      nameBox.value = suggested = "";
      suggest(name, note);
      form.hidden = false;
      nameBox.focus();
      nameBox.select();
    },
    suggest,
    close,
  };
}
