/** The Rooms tab of a floor plan: the rooms found on the floor, with a name of one's own, a size and what is in them. */
export type RoomRow = {
  name: string;
  /** Whether someone gave it that name. */
  named: boolean;
  /** As on the plan. */
  color: string;
  size: string;
  /** What it offers, as names and values. */
  facts: [string, string][];
  /** What is in it, the most first. */
  holds: { id: string; name: string; count: number }[];
};

/** `key` tells one floor of one build from another. */
export type RoomsInfo = { key: string; rooms: RoomRow[]; selected: number };

export type RoomActions = {
  pick: (room: number) => void;
  /** Point a room out on the plan, or none. */
  point: (room: number | null) => void;
  name: (room: number, name: string) => void;
  /** Go on to what fits in the chosen room; null without any furniture. */
  furnish: (() => void) | null;
};

const NAMES = ["Bedroom", "Kitchen", "Living room", "Dining room", "Bathroom", "Hall", "Library", "Workshop", "Storage", "Enchanting room", "Stable", "Balcony"];
/** Kinds of thing in a room shown before asking for more. */
const FEW = 8;

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function mountRoomsPanel(root: HTMLElement, iconHtml: (id: string) => string, actions: RoomActions): (info: RoomsInfo | null) => void {
  root.innerHTML = `
    <h3>Rooms on this floor</h3>
    <ol class="room-list" role="radiogroup" aria-label="Rooms on this floor"></ol>
    <p class="meta room-none" hidden>No rooms found here. If the floor is at the wrong height, move it with the pencil under the house.</p>
    <section class="room-about" aria-label="Chosen room">
      <label class="room-name"><span>Name</span><input type="text" aria-label="Name of this room" maxlength="24" list="room-names" autocomplete="off" spellcheck="false"></label>
      <datalist id="room-names">${NAMES.map((name) => `<option value="${name}"></option>`).join("")}</datalist>
      <button type="button" class="room-furnish"${actions.furnish ? "" : " hidden"}>Furnish this room</button>
      <dl class="room-facts"></dl>
      <h3>In it now</h3>
      <ul class="room-holds"></ul>
      <button type="button" class="link room-more"></button>
    </section>`;
  const list = root.querySelector<HTMLElement>(".room-list")!;
  const about = root.querySelector<HTMLElement>(".room-about")!;
  const input = root.querySelector<HTMLInputElement>(".room-name input")!;
  const holdsList = root.querySelector<HTMLElement>(".room-holds")!;
  const more = root.querySelector<HTMLButtonElement>(".room-more")!;
  let info: RoomsInfo | null = null;
  let all = false;

  function paint(): void {
    const room = info?.rooms[info.selected];
    root.querySelector<HTMLElement>(".room-none")!.hidden = Boolean(room);
    about.hidden = !room;
    const focused = list.contains(document.activeElement);
    list.innerHTML = (info?.rooms ?? [])
      .map(({ name, color, size }, i) => `<li role="radio" tabindex="${i === info!.selected ? 0 : -1}" aria-checked="${i === info!.selected}" data-room="${i}"><i style="--room: ${color}"></i><span>${esc(name)}</span><b>${esc(size)}</b></li>`)
      .join("");
    if (focused) list.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true });
    if (!room) return;
    input.value = room.named ? room.name : "";
    input.placeholder = room.name;
    root.querySelector(".room-facts")!.innerHTML = room.facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("");
    holdsList.innerHTML = room.holds.slice(0, all ? undefined : FEW).map(({ id, name, count }) => `<li>${iconHtml(id)}<b>${count}</b><span>${esc(name)}</span></li>`).join("") || `<li class="meta">Nothing yet</li>`;
    more.hidden = room.holds.length <= FEW;
    more.textContent = all ? "Show fewer" : `${room.holds.length - FEW} more`;
  }

  const roomOf = (target: EventTarget | null) => {
    const row = (target as HTMLElement | null)?.closest<HTMLElement>("[data-room]");
    return row ? Number(row.dataset.room) : null;
  };
  list.addEventListener("click", (event) => {
    const room = roomOf(event.target);
    if (room !== null) actions.pick(room);
  });
  list.addEventListener("keydown", (event) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!by || !info) return;
    event.preventDefault();
    event.stopPropagation();
    actions.pick((info.selected + by + info.rooms.length) % info.rooms.length);
  });
  list.addEventListener("pointerover", (event) => actions.point(roomOf(event.target)));
  list.addEventListener("pointerleave", () => actions.point(null));
  input.addEventListener("change", () => info && actions.name(info.selected, input.value));
  // Done with the name, so the next key is a shortcut again.
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.stopPropagation();
    if (event.key === "Escape") paint();
    input.blur();
  });
  root.querySelector(".room-furnish")!.addEventListener("click", () => actions.furnish?.());
  more.addEventListener("click", () => {
    all = !all;
    paint();
  });

  return (next) => {
    if (next?.key !== info?.key || next?.selected !== info?.selected) all = false;
    info = next;
    paint();
  };
}
