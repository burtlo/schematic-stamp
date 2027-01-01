/** The Furnish tab of a floor plan: furniture that fits the chosen room, and what was put in it. */
export type FurnishTile = { id: string; name: string; thumb: string; size: string; group: "furniture" | "sets" | "more"; fits: boolean };

export type FurnishInfo = {
  rooms: string[];
  selected: number;
  /** Kinds of room to choose furniture for, and the one chosen, "" for all. */
  kinds: string[];
  kind: string;
  /** Whether it is known yet what fits. */
  ready: boolean;
  /** Whether the library has any furniture. */
  offered: boolean;
  tiles: FurnishTile[];
  /** The stamp in hand. */
  hand: string | null;
  /** `warning` says what is awkward about where it stands, "" for nothing. */
  placed: { name: string; chosen: boolean; warning: string; index: number }[];
  /** How many pieces Undo all took away. */
  cleared: number;
  /** Kinds of room that can be furnished at once, the one this room is, and why it did not become another. */
  ideas: { name: string; fits: boolean }[];
  idea: string;
  ideaSaid: string;
  /** Whether the room had another idea before. */
  earlier: boolean;
};

export type FurnishActions = {
  room: (room: number) => void;
  kind: (kind: string) => void;
  take: (id: string) => void;
  /** A tile is dragged off the panel. */
  drag: (id: string) => void;
  choose: (index: number) => void;
  putBack: () => void;
  furnishAs: (kind: string) => void;
  shuffle: () => void;
  earlier: () => void;
};

const GROUPS: [FurnishTile["group"], string][] = [["furniture", "Furniture"], ["sets", "Whole sets"], ["more", "Barrels, chests and plants"]];
const DRAG_PX = 5;
const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function mountFurnishPanel(root: HTMLElement, actions: FurnishActions): (info: FurnishInfo) => void {
  root.innerHTML = `
    <div class="furnish-for">
      <label><span>Room</span><select data-furnish="room"></select></label>
      <label><span>Show</span><select data-furnish="kind"></select></label>
    </div>
    <section class="furnish-kinds" aria-label="Make this room a">
      <h3>Make this room a…</h3>
      <div></div>
    </section>
    <div class="furnish-idea">
      <label><span>Room idea</span><select data-furnish="idea"></select></label>
      <button type="button" data-idea="shuffle" title="Furnish it another way. Pieces you moved or added stay">Shuffle</button>
      <button type="button" data-idea="earlier" title="Back to what it was before">Back</button>
      <p class="meta" role="status"></p>
    </div>
    <section class="furnish-placed" aria-label="Put in this room">
      <h3>Put in this room</h3>
      <ul></ul>
    </section>
    <button type="button" class="link furnish-back"></button>
    <p class="meta furnish-none" hidden></p>
    <p class="meta furnish-count"></p>
    <div class="furnish-tiles"></div>
    <button type="button" class="link furnish-more"></button>`;
  const roomBox = root.querySelector<HTMLSelectElement>('[data-furnish="room"]')!;
  const kindBox = root.querySelector<HTMLSelectElement>('[data-furnish="kind"]')!;
  const ideaBox = root.querySelector<HTMLSelectElement>('[data-furnish="idea"]')!;
  const ideaRow = root.querySelector<HTMLElement>(".furnish-idea")!;
  const kindsOf = root.querySelector<HTMLElement>(".furnish-kinds")!;
  const count = root.querySelector<HTMLElement>(".furnish-count")!;
  const placed = root.querySelector<HTMLElement>(".furnish-placed")!;
  const tiles = root.querySelector<HTMLElement>(".furnish-tiles")!;
  const none = root.querySelector<HTMLElement>(".furnish-none")!;
  const more = root.querySelector<HTMLButtonElement>(".furnish-more")!;
  const back = root.querySelector<HTMLButtonElement>(".furnish-back")!;
  let info: FurnishInfo | null = null;
  let all = false;
  let drawnTiles = "";

  const tileHtml = ({ id, name, thumb, size, fits }: FurnishTile) =>
    `<button type="button" data-tile="${esc(id)}" aria-pressed="${id === info!.hand}"${fits ? "" : " disabled"} title="${esc(name)}${fits ? "" : ": does not fit in this room"}"><img src="${esc(thumb)}" alt="" loading="lazy" draggable="false"><span>${esc(name)}</span><small>${size}</small></button>`;

  function paint(): void {
    if (!info) return;
    const { rooms, selected, kinds, kind, ready, offered, hand } = info;
    roomBox.innerHTML = rooms.map((name, i) => `<option value="${i}"${i === selected ? " selected" : ""}>${esc(name)}</option>`).join("");
    kindBox.innerHTML = [["", "All furniture"], ...kinds.map((each) => [each, title(each)])].map(([value, text]) => `<option value="${value}"${value === kind ? " selected" : ""}>${text}</option>`).join("");
    root.querySelector<HTMLElement>(".furnish-for")!.hidden = !offered || !rooms.length;
    const makes = info.ideas.filter(({ fits }) => fits);
    kindsOf.hidden = Boolean(info.idea) || !rooms.length || !makes.length;
    kindsOf.querySelector("div")!.innerHTML = makes.map(({ name }) => `<button type="button" data-make="${name}">${title(name)}</button>`).join("");
    ideaRow.hidden = !rooms.length || (!info.idea && !info.earlier && !info.ideaSaid);
    ideaRow.classList.toggle("none", !info.idea);
    ideaBox.innerHTML = `<option value="">${info.idea ? "None" : "Choose one"}</option>` + info.ideas.map(({ name, fits }) => `<option value="${name}"${name === info!.idea ? " selected" : ""}${fits ? "" : " disabled"}>${title(name)}${fits ? "" : " (no room)"}</option>`).join("");
    ideaRow.querySelector<HTMLButtonElement>('[data-idea="shuffle"]')!.disabled = !info.idea;
    ideaRow.querySelector<HTMLButtonElement>('[data-idea="earlier"]')!.disabled = !info.earlier;
    ideaRow.querySelector("p")!.textContent = info.ideaSaid;
    placed.hidden = !info.placed.length;
    placed.querySelector("ul")!.innerHTML = info.placed
      .map(({ name, chosen, warning, index }) => `<li class="${chosen ? "chosen" : ""}"><button type="button" class="furnish-name" data-choose="${index}" aria-pressed="${chosen}">${esc(name)}${warning ? `<small>${esc(warning)}</small>` : ""}</button></li>`)
      .join("");
    back.hidden = !info.cleared;
    back.textContent = `Put back ${info.cleared} ${info.cleared === 1 ? "piece" : "pieces"} of furniture`;
    const fitting = info.tiles.filter(({ fits }) => fits);
    const others = info.tiles.filter(({ fits }) => !fits);
    none.hidden = offered && rooms.length > 0 && ready && fitting.length > 0;
    none.textContent = !offered
      ? 'No furniture in your library yet. Stamps with "interior piece" or "interior set" among their tags or words show up here.'
      : !rooms.length ? "No rooms found on this floor to furnish." : !ready ? "Measuring the furniture…" : "Nothing here fits in this room.";
    count.hidden = !ready || !rooms.length || !fitting.length;
    count.textContent = `${fitting.length} ${fitting.length === 1 ? "piece" : "pieces"}${kind ? ` for ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}` : ""} ${fitting.length === 1 ? "fits" : "fit"} in ${rooms[selected] ?? "this room"}`;
    const shown = !offered || !rooms.length || !ready ? [] : all ? info.tiles : fitting;
    const group = (name: string, list: FurnishTile[]) => (list.length ? `<h3>${name}</h3><div class="furnish-grid">${list.map(tileHtml).join("")}</div>` : "");
    const html = GROUPS.map(([own, name]) => group(name, shown.filter((tile) => tile.group === own))).join("");
    if (html.replace(/aria-pressed="\w+"/g, "") !== drawnTiles) {
      tiles.innerHTML = html;
      drawnTiles = html.replace(/aria-pressed="\w+"/g, "");
    } else for (const tile of tiles.querySelectorAll<HTMLElement>("[data-tile]")) tile.setAttribute("aria-pressed", String(tile.dataset.tile === hand));
    more.hidden = !ready || !others.length || !rooms.length;
    more.textContent = all ? "Hide what does not fit" : `Show ${others.length} more that ${others.length === 1 ? "does" : "do"} not fit`;
  }

  roomBox.addEventListener("change", () => (actions.room(Number(roomBox.value)), roomBox.blur()));
  kindBox.addEventListener("change", () => (actions.kind(kindBox.value), kindBox.blur()));
  ideaBox.addEventListener("change", () => (actions.furnishAs(ideaBox.value), ideaBox.blur()));
  kindsOf.addEventListener("click", (event) => {
    const make = (event.target as HTMLElement).closest<HTMLElement>("[data-make]")?.dataset.make;
    if (make) actions.furnishAs(make);
  });
  ideaRow.addEventListener("click", (event) => {
    const does = (event.target as HTMLElement).closest<HTMLElement>("[data-idea]")?.dataset.idea;
    if (does === "shuffle") actions.shuffle();
    if (does === "earlier") actions.earlier();
  });
  more.addEventListener("click", () => {
    all = !all;
    paint();
  });
  back.addEventListener("click", actions.putBack);
  placed.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("button");
    if (button?.dataset.choose) actions.choose(Number(button.dataset.choose));
  });
  let press: { id: string; x: number; y: number } | null = null;
  let dragged = false;
  tiles.addEventListener("click", (event) => {
    const tile = (event.target as HTMLElement).closest<HTMLElement>("[data-tile]");
    if (tile && !dragged) actions.take(tile.dataset.tile!);
  });
  // A finger scrolls the tiles; it taps one, then the plan.
  tiles.addEventListener("pointerdown", (event) => {
    const tile = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-tile]");
    dragged = false;
    press = tile && !tile.disabled && event.button === 0 && event.pointerType !== "touch" ? { id: tile.dataset.tile!, x: event.clientX, y: event.clientY } : null;
  });
  document.addEventListener("pointermove", (event) => {
    if (!press || Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PX) return;
    dragged = true;
    actions.drag(press.id);
    press = null;
  });
  document.addEventListener("pointerup", () => (press = null));

  return (next) => {
    if (next.selected !== info?.selected || next.kind !== info?.kind) all = false;
    info = next;
    paint();
  };
}
