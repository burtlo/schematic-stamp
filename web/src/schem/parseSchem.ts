import { gunzipSync } from "fflate";
import type { BlockContents, ContainerSlot } from "./blockSettings";
import { FRAME, onSlope, readStands, type Stand } from "./armorStand";
import { asBytes, asCompound, asNumber, parseNbt, type NbtCompound, type NbtValue } from "./nbt";

export type SchematicVolume = {
  width: number;
  height: number;
  length: number;
  blocks: Uint16Array;
  palette: string[];
  /** Block entity contents (items, sign text, lectern book) by block index; only blocks holding something. */
  contents?: Map<number, BlockContents>;
  stands?: Stand[];
};

export function readVarInt(data: Uint8Array, index: number): [number, number] {
  let num = 0;
  let shift = 0;
  let i = index;
  while (true) {
    const byte = data[i++];
    num |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [num, i];
    shift += 7;
  }
}

export function decodeBlockData(blockData: Uint8Array, count: number): Uint16Array {
  const out = new Uint16Array(count);
  let i = 0;
  for (let n = 0; n < count; n++) {
    const [value, next] = readVarInt(blockData, i);
    out[n] = value;
    i = next;
  }
  return out;
}

export function idxXyz(x: number, y: number, z: number, width: number, length: number): number {
  return x + z * width + y * width * length;
}

function paletteFromNbt(compound: NbtCompound, size: number): string[] {
  const names = new Array<string>(Math.max(1, size)).fill("minecraft:air");
  for (const [name, value] of Object.entries(compound)) {
    names[asNumber(value, name)] = name;
  }
  return names;
}

const FRAME_ENTITIES = new Set(["minecraft:item_frame", "minecraft:glow_item_frame"]);
const FRAME_FACINGS = ["down", "up", "north", "south", "west", "east"];
/** Invisible blocks an item frame may be drawn over, matching EMPTY_BLOCKS in tools/schem_io.py. */
const FRAME_REPLACEABLE = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:structure_void",
  "minecraft:barrier",
  "minecraft:light",
  "minecraft:moving_piston",
]);

export type FrameCell = { x: number; y: number; z: number; state: string };

function isCompound(value: NbtValue | undefined): value is NbtCompound {
  return !!value && typeof value === "object" && !ArrayBuffer.isView(value) && !Array.isArray(value);
}

/**
 * Item frame entities as pseudo block states in the cell each one hangs in, e.g.
 * `minecraft:item_frame[facing=up,item=nether_wart]`. Positions are relative to the
 * schematic's minimum corner.
 */
export function frameCells(root: NbtCompound): FrameCell[] {
  const entities = root.Entities;
  if (!Array.isArray(entities)) return [];
  const out: FrameCell[] = [];
  for (const entity of entities) {
    if (!isCompound(entity)) continue;
    const data = isCompound(entity.Data) ? entity.Data : entity;
    const id = String(entity.Id ?? data.id ?? "");
    const pos = entity.Pos;
    if (!FRAME_ENTITIES.has(id) || !Array.isArray(pos) || pos.length < 3) continue;
    const [x, y, z] = pos.map((v) => Math.floor(asNumber(v, "Pos")));
    const facing = FRAME_FACINGS[((asNumber(data.Facing ?? 2, "Facing") % 6) + 6) % 6];
    const props = [`facing=${facing}`];
    const item = data.Item;
    if (isCompound(item) && typeof item.id === "string") props.push(`item=${item.id.replace(/^minecraft:/, "")}`);
    const turn = Number(data.ItemRotation ?? 0) & 7;
    if (turn) props.push(`turn=${turn}`);
    out.push({ x, y, z, state: `${id}[${props.join(",")}]` });
  }
  return out;
}

function plainText(value: NbtValue): string {
  if (typeof value !== "string") return "";
  if (!value.startsWith("{") && !value.startsWith('"')) return value;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed === "object" && "text" in parsed) return String((parsed as { text: unknown }).text);
  } catch {
    /* keep raw */
  }
  return value;
}

function containerSlots(items: NbtValue | undefined): ContainerSlot[] {
  if (!Array.isArray(items)) return [];
  const out: ContainerSlot[] = [];
  for (const item of items) {
    if (!isCompound(item) || typeof item.id !== "string") continue;
    const count = Number(item.count ?? item.Count ?? 1);
    out.push({ slot: Number(item.Slot ?? out.length), id: item.id.replace(/^minecraft:/, ""), count });
  }
  return out;
}

function bookPages(book: NbtValue | undefined): number {
  if (!isCompound(book)) return 0;
  const components = isCompound(book.components) ? book.components : {};
  for (const key of ["minecraft:writable_book_content", "minecraft:written_book_content"]) {
    const content = components[key];
    if (isCompound(content) && Array.isArray(content.pages)) return content.pages.length;
  }
  const tag = isCompound(book.tag) ? book.tag : {};
  return Array.isArray(tag.pages) ? tag.pages.length : 0;
}

/** What banners with patterns add to their states, as tools/schem_io.py does: `patterns=stripe_left:black+border:white`. */
function bannerCells(root: NbtCompound): { x: number; y: number; z: number; patterns: string }[] {
  const out = [];
  for (const entity of Array.isArray(root.BlockEntities) ? root.BlockEntities : []) {
    if (!isCompound(entity)) continue;
    const data = isCompound(entity.Data) ? entity.Data : entity;
    const pos = entity.Pos;
    if (!ArrayBuffer.isView(pos) || !Array.isArray(data.patterns) || !String(entity.Id ?? data.id ?? "").endsWith("banner")) continue;
    const rows = data.patterns.flatMap((row) => (isCompound(row) && typeof row.pattern === "string" ? [`${row.pattern.replace(/^minecraft:/, "")}:${String(row.color)}`] : []));
    const [x, y, z] = Array.from(pos as Int32Array, Number);
    if (rows.length) out.push({ x, y, z, patterns: `patterns=${rows.join("+")}` });
  }
  return out;
}

/** Contents of block entities that hold something, keyed by block index. */
export function blockEntityContents(root: NbtCompound, width: number, height: number, length: number): Map<number, BlockContents> {
  const out = new Map<number, BlockContents>();
  const list = root.BlockEntities;
  if (!Array.isArray(list)) return out;
  for (const entity of list) {
    if (!isCompound(entity)) continue;
    const data = isCompound(entity.Data) ? entity.Data : entity;
    const pos = entity.Pos;
    if (!pos || typeof pos !== "object" || !("length" in pos) || Number(pos.length) < 3) continue;
    const [x, y, z] = Array.from(pos as ArrayLike<number | bigint>, Number);
    if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length) continue;
    const contents: BlockContents = {};
    const items = containerSlots(data.Items);
    if (items.length) contents.items = items;
    const front = isCompound(data.front_text) ? data.front_text.messages : undefined;
    if (Array.isArray(front)) {
      const text = front.map(plainText);
      if (text.some((line) => line.trim())) contents.text = text;
    }
    if (isCompound(data.Book) && typeof data.Book.id === "string") {
      contents.book = data.Book.id.replace(/^minecraft:/, "");
      contents.pages = bookPages(data.Book);
      contents.page = Number(data.Page ?? 0);
    }
    if (Object.keys(contents).length) out.set(idxXyz(x, y, z, width, length), contents);
  }
  return out;
}

export function parseSchematicNbt(root: NbtCompound): SchematicVolume {
  const width = asNumber(root.Width, "Width");
  const height = asNumber(root.Height, "Height");
  const length = asNumber(root.Length, "Length");
  const paletteMax = asNumber(root.PaletteMax ?? Object.keys(asCompound(root.Palette, "Palette")).length, "PaletteMax");
  const palette = paletteFromNbt(asCompound(root.Palette, "Palette"), paletteMax);
  const blocks = decodeBlockData(asBytes(root.BlockData, "BlockData"), width * height * length);
  const blockAt = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length ? "" : palette[blocks[idxXyz(x, y, z, width, length)]];
  const stands = readStands(root).map((stand) => onSlope(stand, blockAt));
  const put = (cell: number, state: string) => {
    const index = palette.indexOf(state);
    blocks[cell] = index < 0 ? palette.push(state) - 1 : index;
  };
  for (const { x, y, z, patterns } of bannerCells(root)) {
    const cell = idxXyz(x, y, z, width, length);
    const [base, props] = (palette[blocks[cell]] ?? "").split(/[[\]]/);
    if (base.endsWith("_banner")) put(cell, `${base}[${[...(props ? [props] : []), patterns].join(",")}]`);
  }
  for (const { x, y, z, state } of frameCells(root)) {
    if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= length) continue;
    const i = idxXyz(x, y, z, width, length);
    const beneath = palette[blocks[i]];
    if (!FRAME_REPLACEABLE.has(beneath.split("[")[0])) {
      if (!FRAME.test(beneath)) stands.push({ x: x + 0.5, y, z: z + 0.5, state });
      continue;
    }
    put(i, state);
  }
  const contents = blockEntityContents(root, width, height, length);
  return { width, height, length, blocks, palette, contents, stands };
}

export function parseSchematicBytes(bytes: Uint8Array): SchematicVolume {
  const unzipped = gunzipSync(bytes);
  return parseSchematicNbt(parseNbt(unzipped));
}
