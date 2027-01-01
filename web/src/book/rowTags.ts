import type { Stamp } from "./stampBook";

const esc = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const counted = (count: number | undefined, one: string, many = `${one}s`) => (count ? `${count} ${count === 1 ? one : many}` : "");

/**
 * The pills under a stamp's name, the same in the gallery's list and the Stamps panel's. The palettes come first, as what
 * does not fit is left out from the end. `category` only where stamps of others are around it.
 */
export function rowTagsHtml(stamp: Stamp, palettes: number, { before = "", category = "" } = {}): string {
  const facts = [palettes > 1 ? `${palettes} palettes` : "", stamp.fit ? stamp.fit.join("×") : stamp.size, counted(stamp.blocks, "block"), counted(stamp.kinds, "kind"), counted(stamp.steps, "step"), category];
  const name = stamp.name.toLowerCase();
  const own = (stamp.tags ?? []).filter((tag) => tag !== stamp.category && !name.includes(tag.toLowerCase())).slice(0, 6);
  const chips = [...facts.filter(Boolean).map((text) => `<small>${esc(text!)}</small>`), ...own.map((tag) => `<small class="own">${esc(tag)}</small>`)];
  return `<span class="row-tags">${before}${chips.join("")}</span>`;
}
