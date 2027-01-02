/**
 * Player-set details of a block that its item alone does not give: non-default block state
 * (a repeater's delay, a comparator in subtract mode, an open trapdoor) and what a block
 * entity holds (container slots, sign text, a lectern's book).
 */

export type ContainerSlot = { slot: number; id: string; count: number };

export type BlockContents = {
  items?: ContainerSlot[];
  text?: string[];
  /** Item id of a lectern's book, e.g. writable_book (book and quill). */
  book?: string;
  page?: number;
  pages?: number;
};

const BOOK_NAMES: Record<string, string> = { writable_book: "Book and quill", written_book: "Written book" };

export type ItemNamer = (itemId: string) => string;

export function titleCaseId(itemId: string): string {
  const path = itemId.includes(":") ? itemId.slice(itemId.indexOf(":") + 1) : itemId;
  return path.replaceAll("_", " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function stateProps(state: string): { base: string; props: Record<string, string> } {
  const open = state.indexOf("[");
  const base = (open < 0 ? state : state.slice(0, open)).replace(/^minecraft:/, "");
  const props: Record<string, string> = {};
  if (open >= 0) {
    for (const part of state.slice(open + 1, state.lastIndexOf("]")).split(",")) {
      const eq = part.indexOf("=");
      if (eq > 0) props[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }
  }
  return { base, props };
}

const clicks = (n: number) => (n === 1 ? "right-click once" : `right-click ${n} times`);

/** A setting a builder makes by hand: when it is one, what it says, and how it is done. */
type HandSetting = { prop: string; made: (base: string, value: string) => boolean; says: (value: string, name: ItemNamer) => string; how?: (value: string) => string };

const HAND_SETTINGS: HandSetting[] = [
  { prop: "delay", made: (base, value) => base === "repeater" && value !== "1", says: (value) => `Delay ${value} ticks`, how: (value) => `${clicks(Number(value) - 1)} after placing` },
  { prop: "mode", made: (base, value) => base === "comparator" && value === "subtract", says: () => "Subtract mode", how: () => "right-click once; front torch lit" },
  { prop: "note", made: (base, value) => base === "note_block" && value !== "0", says: (value) => `Note ${value}`, how: (value) => clicks(Number(value)) },
  { prop: "inverted", made: (base, value) => base === "daylight_detector" && value === "true", says: () => "Inverted", how: () => "right-click once" },
  { prop: "open", made: (base, value) => /(_trapdoor|_door|fence_gate)$/.test(base) && value === "true", says: () => "Open" },
  { prop: "powered", made: (base, value) => base === "lever" && value === "true", says: () => "Switched on" },
  { prop: "waterlogged", made: (_, value) => value === "true", says: () => "Waterlogged", how: () => "pour a water bucket into it" },
  { prop: "item", made: (base, value) => /item_frame$/.test(base) && Boolean(value), says: (value, name) => `Shows ${name(value)}` },
  { prop: "lit", made: (base, value) => /candle/.test(base) && value === "true", says: () => "Lit" },
  { prop: "lit", made: (base, value) => /campfire$/.test(base) && value === "false", says: () => "Put out" },
];

const handSettings = (base: string, props: Record<string, string>) => HAND_SETTINGS.filter(({ prop, made }) => props[prop] !== undefined && made(base, props[prop]));

/** Non-default settings a builder must make by hand, each as a short instruction. */
export function stateSettings(state: string, name: ItemNamer = titleCaseId): string[] {
  const { base, props } = stateProps(state);
  return handSettings(base, props).map(({ prop, says, how }) => says(props[prop], name) + (how ? ` (${how(props[prop])})` : ""));
}

/** One setting of a block for the Block panel; `how` is there when it is made by hand, "" when there is nothing to explain. */
export type BlockDetail = { prop: string; label: string; value: string; how?: string };

/** What the game works out by itself from the blocks around. */
const AUTOMATIC = /^(north|east|south|west|up|down|in_wall|shape|distance|persistent|attached|occupied|unstable|disarmed|snowy|short|triggered|enabled|bottom)$/;
const DETAIL_LABELS: Record<string, string> = { half: "Half", type: "Half", axis: "Runs", face: "Fixed to", power: "Power" };
const DETAIL_VALUES: Record<string, string> = { true: "Yes", false: "No", "axis=x": "East to west", "axis=y": "Up", "axis=z": "North to south", "half=upper": "Top", "half=lower": "Bottom" };

/** A block's settings in words, the ones made by hand first. The game's own workings, like which way a fence joins, are left out. */
export function blockDetails(state: string, name: ItemNamer = titleCaseId): BlockDetail[] {
  const { base, props } = stateProps(state);
  const byHand = new Map(handSettings(base, props).map((setting) => [setting.prop, setting]));
  const rows = Object.entries(props)
    .filter(([prop]) => !AUTOMATIC.test(prop) || byHand.has(prop))
    .map(([prop, value]): BlockDetail => {
      const label = (prop === "type" && !/_slab$/.test(base) ? "Type" : DETAIL_LABELS[prop]) ?? titleCaseId(prop);
      const hand = byHand.get(prop);
      const words = prop === "delay" ? `${value} tick${value === "1" ? "" : "s"}` : prop === "item" ? name(value) : DETAIL_VALUES[`${prop}=${value}`] ?? DETAIL_VALUES[value] ?? titleCaseId(value);
      return { prop, label, value: words, ...(hand && { how: hand.how?.(value) ?? "" }) };
    });
  return rows.sort((a, b) => Number(b.how !== undefined) - Number(a.how !== undefined));
}

/** The settings of several blocks of one kind at once: "Varies" where they differ. */
export function sharedDetails(states: string[], name: ItemNamer = titleCaseId): BlockDetail[] {
  const [first = [], ...others] = states.map((state) => blockDetails(state, name));
  return first.map((row) => (others.every((rows) => rows.some((other) => other.prop === row.prop && other.value === row.value)) ? row : { prop: row.prop, label: row.label, value: "Varies" }));
}

/** What a block entity holds, as lines; slots are numbered from 1 as players count them. */
export function contentsLines(contents: BlockContents | undefined, name: ItemNamer = titleCaseId): string[] {
  if (!contents) return [];
  const out: string[] = [];
  const items = (contents.items ?? []).filter((item) => item.count > 0).sort((a, b) => a.slot - b.slot);
  if (items.length) {
    out.push("Holds " + items.map((item) => `${item.count} ${name(item.id)} in slot ${item.slot + 1}`).join(", "));
  }
  const text = (contents.text ?? []).filter((line) => line.trim());
  if (text.length) out.push(`Reads "${text.join(" ")}"`);
  if (contents.book) {
    const book = BOOK_NAMES[contents.book] ?? name(contents.book);
    const pages = contents.pages ? `${contents.pages} pages, turned to page ${(contents.page ?? 0) + 1}` : "no pages";
    out.push(`${book} on it: ${pages}`);
  }
  return out;
}

export type StampBlockNote = { x: number; y: number; z: number; note: string };

export type SettingsRow = {
  label: string;
  count: number;
  itemId: string;
  /** Block indices (x + z*width + y*width*length) of every block with this setting. */
  cells: number[];
};

/**
 * The Settings-list labels for one block: its non-default state, then what it holds, each prefixed by the block's
 * name, e.g. "Redstone Repeater: Delay 4 ticks (right-click 3 times after placing)".
 */
export function blockSettingLabels(state: string, held: BlockContents | undefined, name: ItemNamer = titleCaseId): string[] {
  const block = name(stateProps(state).base);
  const labels: string[] = [];
  const settings = stateSettings(state, name);
  if (settings.length) labels.push(`${block}: ${settings.join("; ")}`);
  const lines = contentsLines(held, name);
  if (lines.length) labels.push(`${block}: ${lines.join("; ")}`);
  return labels;
}

/**
 * Every distinct non-default setting and filled block entity (lectern book, container slots, sign text) in a volume,
 * with how many blocks need it and the item that block is placed from. `only` leaves out every other block.
 */
export function settingsSummary(
  blocks: Uint16Array,
  palette: string[],
  name: ItemNamer = titleCaseId,
  contents?: Map<number, BlockContents>,
  itemOf: (state: string) => string = (state) => `minecraft:${stateProps(state).base}`,
  only?: ReadonlySet<number>,
): SettingsRow[] {
  const perPalette = palette.map((state) => blockSettingLabels(state, undefined, name)[0] ?? "");
  const rows = new Map<string, SettingsRow>();
  const add = (label: string, state: string, cell: number) => {
    if (only && !only.has(cell)) return;
    // A door's two halves are one door.
    const count = stateProps(state).props.half === "upper" ? 0 : 1;
    const row = rows.get(label);
    if (row) {
      row.count += count;
      row.cells.push(cell);
    } else rows.set(label, { label, count, itemId: itemOf(state), cells: [cell] });
  };
  blocks.forEach((index, cell) => {
    if (perPalette[index]) add(perPalette[index], palette[index], cell);
  });
  for (const [cell, held] of contents ?? []) {
    const state = palette[blocks[cell]] ?? "";
    const lines = contentsLines(held, name);
    if (lines.length) add(`${name(stateProps(state).base)}: ${lines.join("; ")}`, state, cell);
  }
  return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
}
