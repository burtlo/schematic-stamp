/**
 * Armour stands, cushions, fish, bees, sheep, boats and carts, and item frames that share their cell with a block, kept beside a schematic's
 * blocks because one can share its space with a block. Drawn from a pseudo block state, which tools/armor_stand.py writes and bakes the same way.
 */
import { asNumber, type NbtCompound, type NbtValue } from "./nbt";

/** `x`, `y`, `z` are the middle of the base, from the schematic's minimum corner; for a frame, of its cell's bottom. */
export type Stand = { x: number; y: number; z: number; state: string };

const ARMOR_STAND = "minecraft:armor_stand";
const CUSHION = "minecraft:cushion";
export const FRAME = /^minecraft:(glow_)?item_frame\b/;
const FISH = "minecraft:tropical_fish";
const BEE = "minecraft:bee";
const BOAT = /^minecraft:(?!.*_chest_boat)[a-z_]+_boat\b/;
const SHEEP = "minecraft:sheep";
const CART = /^minecraft:([a-z]+_)?minecart\b/;
const FISH_PATTERNS = ["kob", "sunstreak", "snooper", "dasher", "brinely", "spotty", "flopper", "stripey", "glitter", "blockfish", "betty", "clayfish"];
const DYES = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
const SLOTS = ["head", "chest", "legs", "feet"] as const;
/** The order of the ArmorItems list used before `equipment`. */
const OLD_SLOTS = ["feet", "legs", "chest", "head"];

const isCompound = (value: NbtValue | undefined): value is NbtCompound =>
  !!value && typeof value === "object" && !ArrayBuffer.isView(value) && !Array.isArray(value);

/** Every stand, cushion, tropical fish, bee, sheep, boat and cart among a schematic's entities; invisible stands are left out. */
export function readStands(root: NbtCompound): Stand[] {
  if (!Array.isArray(root.Entities)) return [];
  const out: Stand[] = [];
  for (const entity of root.Entities) {
    if (!isCompound(entity)) continue;
    const data = isCompound(entity.Data) ? entity.Data : entity;
    const pos = entity.Pos;
    const kind = String(entity.Id ?? data.id ?? "");
    if ((![ARMOR_STAND, CUSHION, FISH, BEE, SHEEP].includes(kind) && !BOAT.test(kind) && !CART.test(kind)) || !Array.isArray(pos) || pos.length < 3 || Number(data.Invisible ?? 0)) continue;
    const [x, y, z] = pos.map((v) => asNumber(v, "Pos"));
    if (kind === CUSHION) {
      out.push({ x, y, z, state: `${CUSHION}[color=${typeof data.color === "string" ? data.color : "white"}]` });
      continue;
    }
    const turn = entity.Rotation ?? data.Rotation;
    const yaw = Array.isArray(turn) && turn.length ? asNumber(turn[0], "Rotation") : 0;
    const rotation = ((Math.floor(yaw / 45 + 0.5) % 8) + 8) % 8;
    if (CART.test(kind)) {
      out.push({ x, y, z, state: `${kind}[rotation=${rotation}]` });
      continue;
    }
    if (kind === SHEEP) {
      out.push({ x, y, z, state: `${SHEEP}[rotation=${rotation},color=${DYES[Number(data.Color ?? 0) & 15]},sheared=${Number(data.Sheared ?? 0) !== 0}]` });
      continue;
    }
    if (kind === BEE || BOAT.test(kind)) {
      const post = data.leash;
      const away = ArrayBuffer.isView(post) ? Array.from(post as Int32Array, Number) : [];
      const rope = away.length === 3 ? `,rope=${[away[0] + 0.5 - x, away[1] - y, away[2] + 0.5 - z].map((v) => Math.floor(v * 100 + 0.5)).join(":")}` : "";
      out.push({ x, y, z, state: `${kind}[rotation=${rotation}${rope}]` });
      continue;
    }
    if (kind === FISH) {
      const variant = Number(data.Variant ?? 0);
      const pattern = FISH_PATTERNS[(variant & 1) * 6 + (((variant >> 8) & 255) % 6)];
      out.push({ x, y, z, state: `${FISH}[rotation=${rotation},base=${DYES[(variant >> 16) & 15]},color=${DYES[(variant >> 24) & 15]},pattern=${pattern}]` });
      continue;
    }
    const old = Array.isArray(data.ArmorItems) ? data.ArmorItems : [];
    const worn: Record<string, NbtValue> = isCompound(data.equipment) ? data.equipment : Object.fromEntries(old.map((item, i) => [OLD_SLOTS[i], item]));
    const props = [`rotation=${rotation}`];
    for (const slot of SLOTS) {
      const item = worn[slot];
      if (isCompound(item) && typeof item.id === "string") props.push(`${slot}=${item.id.replace(/^minecraft:/, "")}`);
    }
    out.push({ x, y, z, state: `${ARMOR_STAND}[${props.join(",")}]` });
  }
  return out;
}

/** A cart on a sloped rail is drawn tilted; its state says which way is up, as tools/armor_stand.py has it. */
export function onSlope(stand: Stand, blockAt: (x: number, y: number, z: number) => string): Stand {
  if (!CART.test(stand.state)) return stand;
  const [x, y, z] = [stand.x, stand.y, stand.z].map(Math.floor);
  const rail = [blockAt(x, y - 1, z), blockAt(x, y, z)].find((state) => state.includes("rail[")) ?? "";
  const slope = /shape=ascending_(\w+)/.exec(rail)?.[1];
  return slope ? { ...stand, state: `${stand.state.slice(0, -1)},uphill=${slope}]` } : stand;
}

/** A bee or a boat, which may hold a rope. */
const tied = (stand: Stand) => stand.state.startsWith(BEE) || BOAT.test(stand.state);

/** Item ids a stand is made up of: itself, then what it wears or holds. A bee or a sheep is no item. */
export function standItems(stand: Stand): string[] {
  const props = new Map(stand.state.slice(stand.state.indexOf("[") + 1, -1).split(",").map((part) => part.split("=") as [string, string]));
  if (stand.state.startsWith(CUSHION)) return [`minecraft:${props.get("color")}_cushion`];
  if (stand.state.startsWith(SHEEP)) return [];
  if (CART.test(stand.state)) return [stand.state.split("[")[0]];
  if (tied(stand)) return [...(stand.state.startsWith(BEE) ? [] : [stand.state.split("[")[0]]), ...(props.has("rope") ? ["minecraft:lead"] : [])];
  if (stand.state.startsWith(FISH)) return [`${FISH}_bucket`];
  if (FRAME.test(stand.state)) return [stand.state.split("[")[0], ...(props.has("item") ? [`minecraft:${props.get("item")}`] : [])];
  return [ARMOR_STAND, ...SLOTS.flatMap((slot) => (props.has(slot) ? [`minecraft:${props.get(slot)}`] : []))];
}

/** The space one takes up. An armour stand is half a block wide and just under two high. */
export function standBox(stand: Stand): { min: [number, number, number]; max: [number, number, number] } {
  if (stand.state.startsWith(CUSHION)) return { min: [stand.x - 0.5, stand.y, stand.z - 0.5], max: [stand.x + 0.5, stand.y + 0.25, stand.z + 0.5] };
  if (FRAME.test(stand.state)) return frameBox(stand);
  if (CART.test(stand.state)) return { min: [stand.x - 0.625, stand.y - 0.0625, stand.z - 0.625], max: [stand.x + 0.625, stand.y + 1, stand.z + 0.625] };
  if (stand.state.startsWith(SHEEP)) return { min: [stand.x - 0.45, stand.y, stand.z - 0.45], max: [stand.x + 0.45, stand.y + 1.3, stand.z + 0.45] };
  if (BOAT.test(stand.state)) return { min: [stand.x - 0.7, stand.y, stand.z - 0.7], max: [stand.x + 0.7, stand.y + 0.5625, stand.z + 0.7] };
  if (stand.state.startsWith(FISH) || stand.state.startsWith(BEE)) return { min: [stand.x - 0.25, stand.y, stand.z - 0.25], max: [stand.x + 0.25, stand.y + 0.5, stand.z + 0.25] };
  return { min: [stand.x - 0.25, stand.y, stand.z - 0.25], max: [stand.x + 0.25, stand.y + 1.975, stand.z + 0.25] };
}

/** A frame lies against one side of its cell: twelve pixels square and one thick. */
function frameBox({ x, y, z, state }: Stand): { min: [number, number, number]; max: [number, number, number] } {
  const middle: [number, number, number] = [x, y + 0.5, z];
  const min = middle.map((v) => v - 0.375) as [number, number, number];
  const max = middle.map((v) => v + 0.375) as [number, number, number];
  const facing = /facing=(\w+)/.exec(state)?.[1] ?? "north";
  const axis = { west: 0, east: 0, down: 1, up: 1, north: 2, south: 2 }[facing] ?? 2;
  const forwards = facing === "up" || facing === "south" || facing === "east";
  min[axis] = middle[axis] + (forwards ? -0.5 : 0.4375);
  max[axis] = middle[axis] + (forwards ? -0.4375 : 0.5);
  return { min, max };
}
