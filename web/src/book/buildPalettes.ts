/** The palettes a build comes in, at the top of the Design tab's palettes: click one to see the build in it. */
import { backdropAttrs } from "./backdrops";
import { byVersion, paletteName } from "./shapes";
import type { Stamp } from "./stampBook";

export type BuildPalettesOptions = {
  onPick: (stamp: Stamp) => void;
  /** Put a stamp in the game's schematics; returns what to tell. */
  onSend: (stamp: Stamp) => Promise<string>;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** Returns a function that shows the open stamp among its build's palettes. */
export function mountBuildPalettes(root: HTMLElement, { onPick, onSend }: BuildPalettesOptions): (open: Stamp | null, palettes: Stamp[]) => void {
  root.innerHTML = `
    <h3><span>This build's palettes</span><small></small></h3>
    <div class="build-palettes" role="group" aria-label="This build's palettes"></div>
    <button type="button" class="build-send" title="Copy this palette, as built, to the game's schematics folder">Put in BuildPrint</button>
    <p class="meta build-sent" role="status"></p>`;
  const list = root.querySelector<HTMLElement>(".build-palettes")!;
  const send = root.querySelector<HTMLButtonElement>(".build-send")!;
  const sent = root.querySelector<HTMLElement>(".build-sent")!;
  let open: Stamp | null = null;
  let palettes: Stamp[] = [];

  list.addEventListener("click", (event) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-build-palette]")?.dataset.buildPalette;
    const stamp = palettes.find((other) => other.id === id);
    if (stamp && stamp !== open) onPick(stamp);
  });
  send.addEventListener("click", async () => {
    const stamp = open;
    if (!stamp) return;
    send.disabled = true;
    sent.textContent = "Copying…";
    const said = await onSend(stamp).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    send.disabled = false;
    if (open === stamp) sent.textContent = said;
  });

  return (stamp, all) => {
    root.hidden = !stamp || all.length < 2;
    if (stamp === open && all === palettes) return;
    if (stamp !== open) sent.textContent = "";
    if (all !== palettes) {
      list.innerHTML = all.length < 2 ? "" : byVersion(all)
        .map(([version, some]) => (version ? `<h4>${esc(version)}</h4>` : "") + some.map((one) => {
          const { id, name, thumb, previews, main, photos } = one;
          return `<button type="button"${photos ? "" : ` class="outlined"`} data-build-palette="${esc(id)}"${backdropAttrs({ id })} title="${esc([paletteName(one), main?.join(", ")].filter(Boolean).join("\n"))}" aria-label="${esc(name)}"><img src="${esc(thumb ?? previews[0] ?? "")}" alt="" loading="lazy" decoding="async"></button>`;
        }).join(""))
        .join("");
    }
    open = stamp;
    palettes = all;
    if (root.hidden || !stamp) return;
    root.querySelector("h3 small")!.textContent = `${all.indexOf(stamp) + 1} of ${all.length}`;
    for (const button of list.querySelectorAll<HTMLElement>("[data-build-palette]")) {
      const on = button.dataset.buildPalette === stamp.id;
      button.setAttribute("aria-pressed", String(on));
      if (on) button.scrollIntoView({ block: "nearest" });
    }
  };
}
