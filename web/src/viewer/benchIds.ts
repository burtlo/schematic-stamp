/**
 * Every block a circuit is made of gets one identity the whole debugger uses: an id like `lamp#2` and a label like
 * "Lamp #2". Blocks are numbered per kind in reading order of the saved schematic (bottom layer first, then north to
 * south, then west to east), so a block keeps its number through the whole replay. Named ports (L1, D) keep their
 * names: a port's block is labelled by its port ("Lamp L1"), never "Lamp #1", though it keeps its id underneath.
 */
import type { Port } from "./benchDebug";
import type { MapSize, StateAt } from "./benchMap";

export type BlockId = { id: string; label: string; kind: string; x: number; y: number; z: number; state: string; port?: Port };

/** Blocks worth inspecting in a circuit: anything that carries, makes or reacts to a signal. */
const INSPECTABLE =
  /redstone|repeater|comparator|lever|_button$|pressure_plate|piston|observer|daylight_detector|hopper|dropper|dispenser|note_block|^target$|chest|barrel|door|fence_gate|rail$|tripwire|sculk|^bell$|crafter|bulb|^tnt$|lectern|jukebox|furnace|smoker|composter|cauldron|torch/;

const KINDS: [RegExp, string][] = [
  [/^redstone_wire$/, "dust"],
  [/^redstone_lamp$/, "lamp"],
  [/^redstone_(wall_)?torch$/, "torch"],
  [/^redstone_block$/, "redstone_block"],
  [/^sticky_piston$/, "sticky_piston"],
  [/^(piston|piston_head|moving_piston)$/, "piston"],
  [/^daylight_detector$/, "detector"],
  [/_button$/, "button"],
  [/_pressure_plate$/, "plate"],
  [/^trapped_chest$/, "trapped_chest"],
  [/_trapdoor$/, "trapdoor"],
  [/_door$/, "door"],
  [/_fence_gate$/, "gate"],
  [/(^|_)wall_torch$|^torch$/, "torch"],
];

const WORDS: Record<string, string> = {
  dust: "Dust",
  lamp: "Lamp",
  torch: "Torch",
  detector: "Daylight detector",
  plate: "Pressure plate",
  gate: "Fence gate",
};

const base = (state: string) => state.replace(/^minecraft:/, "").replace(/\[.*$/, "");

/** The kind a block is numbered under: `lamp`, `dust`, `repeater`. */
export function kindOf(state: string): string {
  const b = base(state);
  return KINDS.find(([re]) => re.test(b))?.[1] ?? b;
}

export function inspectable(state: string | undefined): boolean {
  return Boolean(state) && INSPECTABLE.test(base(state!));
}

/** "Lamp #2" for `lamp#2`; null when the name is not a block id. */
export function idLabel(id: string): string | null {
  const m = id.match(/^([a-z_]+)#(\d+)$/);
  if (!m) return null;
  const word = WORDS[m[1]] ?? m[1].replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return `${word} #${m[2]}`;
}

/** The ids of a schematic's inspectable blocks, numbered per kind in reading order. */
export function blockIds(size: MapSize, stateAt: StateAt, ports: Port[]): BlockId[] {
  const portAt = new Map(ports.map((p) => [`${p.x},${p.y},${p.z}`, p]));
  const counts = new Map<string, number>();
  const out: BlockId[] = [];
  for (let y = 0; y < size.height; y++) {
    for (let z = 0; z < size.length; z++) {
      for (let x = 0; x < size.width; x++) {
        const state = stateAt(x, y, z);
        const port = portAt.get(`${x},${y},${z}`);
        if (!state || (!port && !inspectable(state))) continue;
        const kind = kindOf(state);
        const n = (counts.get(kind) ?? 0) + 1;
        counts.set(kind, n);
        const id = `${kind}#${n}`;
        const label = port ? `${idLabel(id)!.replace(/ #\d+$/, "")} ${port.name}` : idLabel(id)!;
        out.push({ id, label, kind, x, y, z, state, port });
      }
    }
  }
  return out;
}

export const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;
