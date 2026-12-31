/**
 * Hotkey help and About & credits dialogs, opened from the corner buttons or their hotkeys.
 */
import { namesShown, onNamesChange, showNames } from "./buttonNames";
import { hotkeyGroups, type Hotkey } from "./hotkeys";

type Credit = { name: string; detail: string; license: string; url?: string };

const LIBRARIES: Credit[] = [
  { name: "three.js", detail: "3D rendering and orbit controls", license: "MIT", url: "https://threejs.org" },
  { name: "fflate", detail: "Reading gzipped schematic files", license: "MIT", url: "https://github.com/101arrowz/fflate" },
  { name: "Vite, TypeScript", detail: "Build tooling", license: "MIT / Apache-2.0" },
];

const ASSETS: Credit[] = [
  {
    name: "Block and item textures",
    detail: "Read from the Minecraft game files installed on this computer; they belong to Mojang Studios.",
    license: "Minecraft EULA",
    url: "https://www.minecraft.net/eula",
  },
  { name: "Lucide", detail: "Interface icons", license: "ISC", url: "https://lucide.dev" },
  {
    name: "Stamps",
    detail: "Each stamp's author and source are shown under its name in the materials panel.",
    license: "Per stamp",
  },
];

const DISCLAIMER =
  "Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft. " +
  "Minecraft is a trademark of Mojang Synergies AB.";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type Dialog = { open: () => void; close: () => void; toggle: () => void; isOpen: () => boolean };

let openDialog: Dialog | null = null;

function makeDialog(id: string, title: string, body: string): Dialog {
  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
      <header class="dialog-header">
        <h2 id="${id}-title">${esc(title)}</h2>
        <button type="button" class="dialog-close" aria-label="Close">×</button>
      </header>
      <div class="dialog-body">${body}</div>
    </div>`;
  document.body.append(overlay);
  let returnFocus: HTMLElement | null = null;
  const dialog: Dialog = {
    open() {
      if (openDialog && openDialog !== dialog) openDialog.close();
      returnFocus = document.activeElement as HTMLElement | null;
      overlay.hidden = false;
      openDialog = dialog;
      overlay.querySelector<HTMLButtonElement>(".dialog-close")!.focus();
    },
    close() {
      if (overlay.hidden) return;
      overlay.hidden = true;
      if (openDialog === dialog) openDialog = null;
      returnFocus?.focus?.();
    },
    toggle() {
      if (overlay.hidden) dialog.open();
      else dialog.close();
    },
    isOpen: () => !overlay.hidden,
  };
  overlay.querySelector(".dialog-close")!.addEventListener("click", () => dialog.close());
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) dialog.close();
  });
  return dialog;
}

/** Close whichever dialog is open; false when none was. */
export const isDialogOpen = (): boolean => openDialog !== null;

export function closeOpenDialog(): boolean {
  if (!openDialog) return false;
  openDialog.close();
  return true;
}

export function mountHotkeyHelp(bindings: Hotkey[]): Dialog {
  const body = hotkeyGroups(bindings)
    .map(
      ({ group, rows }) => `
      <section class="dialog-section">
        <h3>${esc(group)}</h3>
        <dl class="hotkey-list">
          ${rows
            .filter((row) => row.keys.length)
            .map(
              (row) =>
                `<dt>${row.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join("<span class=\"or\">or</span>")}</dt><dd>${esc(row.label)}</dd>`,
            )
            .join("")}
        </dl>
      </section>`,
    )
    .join("");
  const names = `<label class="dialog-switch"><input type="checkbox" id="show-names">Show names on the buttons <kbd>M</kbd></label>`;
  const dialog = makeDialog("hotkeys", "Keyboard shortcuts", names + body + `<p class="dialog-note">Shortcuts pause while you type in the search box.</p>`);
  const box = document.getElementById("show-names") as HTMLInputElement;
  box.checked = namesShown();
  box.addEventListener("change", () => showNames(box.checked));
  onNamesChange((on) => (box.checked = on));
  return dialog;
}

function creditList(title: string, items: Credit[]): string {
  return `
    <section class="dialog-section">
      <h3>${esc(title)}</h3>
      <ul class="credit-list">
        ${items
          .map((item) => {
            const name = item.url
              ? `<a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.name)}</a>`
              : `<span>${esc(item.name)}</span>`;
            return `<li><div class="credit-head">${name}<span class="credit-license">${esc(item.license)}</span></div><div class="credit-detail">${esc(item.detail)}</div></li>`;
          })
          .join("")}
      </ul>
    </section>`;
}

/** Describes the textures in use and the setting that chooses them. */
export function texturesNote(packName: string | undefined): string {
  const using = packName ? `the resource pack <strong>${esc(packName)}</strong>` : "vanilla textures";
  return `Showing ${using}. To change it, set <code>resourcePack</code> in <code>stamp.config.json</code> ` +
    `to a pack's file name in your game profile's <code>resourcepacks</code> folder (or a full path), ` +
    `leave it empty for vanilla, then run <code>npm run stamp -- build</code>.`;
}

export function mountAbout(): Dialog & { setTextures: (packName: string | undefined) => void } {
  const body =
    `<p>A schematic stamp book: browse builds and redstone circuits in 3D, with the blocks to gather and the settings to make by hand. A personal hobby project.</p>` +
    `<section class="dialog-section"><h3>Textures</h3><p class="dialog-note" id="about-textures">${texturesNote(undefined)}</p></section>` +
    creditList("Libraries", LIBRARIES) +
    creditList("Assets", ASSETS) +
    `<p class="dialog-note">${esc(DISCLAIMER)}</p>`;
  const dialog = makeDialog("about", "About & credits", body);
  return {
    ...dialog,
    setTextures(packName) {
      document.getElementById("about-textures")!.innerHTML = texturesNote(packName);
    },
  };
}
