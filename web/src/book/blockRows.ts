/** The rows of a build's block lists: which blocks, in what order, and how their counts are said in stacks. */
import { icon } from "../icons/icons";
import { titleCaseId } from "../schem/blockSettings";
import { type BlockRow } from "../viewer/visibility";
import { swapMaterials } from "../viewer/blockSwap";
import { type MaterialRole, type MaterialRow, type Stamp } from "./catalog";

/** One row of the List: `free` of the blocks can be any solid block, as strictly as `role` says; `noItem` ones, like water, come in no stacks. */
export type ListRow = { id: string; name: string; count: number; free: number; role?: MaterialRole; noItem?: true };

/** Most used first; the same count goes by name. */
export const byCount = (a: { count: number; name: string }, b: { count: number; name: string }) => b.count - a.count || a.name.localeCompare(b.name);

/**
 * Every block of a build, once each, from the most used to the least. `kinds` are the blocks counted in the
 * schematic: they add the ones that are no item to gather, like water.
 */
export function blockList(materials: MaterialRow[], kinds: BlockRow[] = []): ListRow[] {
  const rows = new Map<string, ListRow>();
  for (const { id, name, count, role } of materials) {
    const row = rows.get(id) ?? { id, name, count: 0, free: 0 };
    row.count += count;
    if (role) {
      row.free += count;
      row.role = row.role === "power" ? "power" : role;
    }
    rows.set(id, row);
  }
  for (const { id, count } of kinds) if (!rows.has(id)) rows.set(id, { id, name: titleCaseId(id), count, free: 0, noItem: true });
  return [...rows.values()].sort(byCount);
}

/** The List's rows for what is shown. */
export function listRows(stamp: Stamp): ListRow[] {
  return blockList(shownMaterials(stamp), stamp.blockKinds);
}

/** The List's rows to gather: a piston's head comes out of the piston, so there is none to find. */
export function gatherRows(stamp: Stamp): ListRow[] {
  return listRows(stamp).filter((row) => row.id !== "minecraft:piston_head");
}

/** What to gather for what is shown: the stamp's own with swapped blocks in place, and any blocks only used on the way.
 * An extra below 0 is what is no longer needed. */
export function shownMaterials(stamp: Stamp): MaterialRow[] {
  const rows: MaterialRow[] = swapMaterials(stamp.materials ?? [], stamp.swapped ?? []);
  const extras = stamp.extras ?? [];
  const less = new Map(extras.filter(({ count }) => count < 0).map(({ id, count }) => [id, count]));
  const left = less.size ? rows.map((row) => ({ ...row, count: row.count + (less.get(row.id) ?? 0) })).filter(({ count }) => count > 0) : rows;
  return [...left, ...extras.filter(({ count }) => count > 0)];
}

/** How many of an item fit in one inventory slot, by item id; most items stack to 64. */
export function stackSize(itemId: string): number {
  const id = itemId.replace(/^minecraft:/, "");
  if (/(_sword|_pickaxe|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots|_bed|_boat|_raft|minecart|potion|_bucket|_horse_armor)$/.test(id)) return 1;
  if (/^(bow|crossbow|trident|shield|elytra|saddle|cake|totem_of_undying|flint_and_steel|shears|fishing_rod|writable_book|written_book|enchanted_book|music_disc_.*)$/.test(id)) return 1;
  if (/(_sign|_hanging_sign|_banner)$/.test(id)) return 16;
  if (/^(bucket|ender_pearl|snowball|egg|honey_bottle|armor_stand)$/.test(id)) return 16;
  return 64;
}

/** What a build takes to carry: each kind of block fills its own slots, and 27 of them fill a shulker box. */
export function effortText(rows: Pick<ListRow, "id" | "count" | "noItem">[]): string {
  const slots = rows.reduce((sum, { id, count, noItem }) => sum + (noItem ? 0 : Math.ceil(count / stackSize(id))), 0);
  if (!slots) return "";
  const boxes = Math.ceil(slots / 27);
  return `${slots.toLocaleString("en-US")} ${slots === 1 ? "stack" : "stacks"}${boxes > 1 ? ` · ${boxes.toLocaleString("en-US")} shulker boxes` : ""} to bring`;
}

/** A count as full slots and what is left; things that don't stack are all left over. */
export function stackParts(count: number, size: number): { stacks: number; rest: number } {
  return size <= 1 ? { stacks: 0, rest: count } : { stacks: Math.floor(count / size), rest: count % size };
}

/** "2 stacks + 5" for a count that fills at least one slot, else "". */
export function stackText(count: number, size: number): string {
  const { stacks, rest } = stackParts(count, size);
  if (!stacks) return "";
  return `${stacks} stack${stacks === 1 ? "" : "s"}${rest ? ` + ${rest}` : ""}`;
}

/** The count on a picture, read as "3 stacks + 59": full stacks before their symbol, then what is left. */
export function stackPillHtml(count: number, size: number): string {
  const { stacks, rest } = stackParts(count, size);
  const full = stacks ? `<b>${stacks}${icon("layers", 12)}</b>` : "";
  const left = rest || !stacks ? `<span>${stacks ? "<i>+</i>" : ""}${rest}</span>` : "";
  return `<span class="stack-pill">${full}${left}</span>`;
}

export type ListSort = "most" | "fewest" | "name" | "left";

export const LIST_SORTS: { value: ListSort; label: string }[] = [
  { value: "most", label: "Most" },
  { value: "fewest", label: "Fewest" },
  { value: "name", label: "Name" },
  { value: "left", label: "Not ticked" },
];

/** The rows of the List in the order chosen; "left" puts what is ticked off last. */
export function sortRows<T extends { count: number; name: string }>(rows: T[], sort: ListSort, done: (row: T) => boolean): T[] {
  const order: Record<ListSort, (a: T, b: T) => number> = {
    most: byCount,
    fewest: (a, b) => a.count - b.count || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    left: (a, b) => Number(done(a)) - Number(done(b)) || byCount(a, b),
  };
  return [...rows].sort(order[sort]);
}
