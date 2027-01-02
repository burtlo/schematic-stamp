import { baseName, type BakedState, type McAssets } from "../schem/meshBuild";
import { parseState } from "../schem/itemId";
import { turnModel, turnState } from "../schem/turnState";
import type { SchematicVolume } from "../schem/parseSchem";

/** Every state of one block, from mc-assets/blocks, with each face stored once and named by its place in `quads`. */
type BlockFile = { quads: BakedState["quads"]; states: Record<string, Omit<BakedState, "quads"> & { quads: number[] }> };

/** The file a block is stored in; other mods' blocks keep their namespace. */
export const fileName = (base: string): string => `${base.replace("minecraft:", "").replace(":", "__")}.json`;

/** Files read so far; without states for a block that has none. */
const files = new Map<string, Promise<BlockFile>>();

const NONE: BlockFile = { quads: [], states: {} };

/** Blocks asked for in one request: an address can only be so long. */
const AT_ONCE = 120;

/** Whether the server answers for many blocks at once; one that only hands out files does not. */
let together = true;

/** One block's file by itself. The dev server answers a missing file with a page, which does not parse. */
const oneFile = (base: string): Promise<BlockFile> =>
  fetch(`/mc-assets/blocks/${fileName(base)}`).then((res) => (res.ok ? (res.json() as Promise<BlockFile>).catch(() => NONE) : NONE));

/** The files of these blocks in one answer, by file name without its ending; null from a server that has no such answer. */
async function filesTogether(bases: string[]): Promise<Record<string, BlockFile | null> | null> {
  if (!together) return null;
  const res = await fetch(`/mc-assets/models?blocks=${bases.map((base) => fileName(base).slice(0, -".json".length)).join(",")}`);
  const found = res.ok ? await (res.json() as Promise<Record<string, BlockFile | null>>).catch(() => null) : null;
  if (!found) together = false;
  return found;
}

/** Start reading the files of blocks not read yet: a build's hundred blocks in one request, not a hundred. */
function readFiles(bases: string[]): void {
  const unread = [...new Set(bases)].filter((base) => !files.has(base));
  for (let from = 0; from < unread.length; from += AT_ONCE) {
    const group = unread.slice(from, from + AT_ONCE);
    const answer = filesTogether(group);
    for (const base of group) {
      const file = answer
        .then((found) => (found ? (found[fileName(base).slice(0, -".json".length)] ?? NONE) : oneFile(base)))
        .catch((error: unknown) => {
          // Not remembered, so opening the stamp again asks again.
          if (files.get(base) === file) files.delete(base);
          throw error;
        });
      files.set(base, file);
    }
  }
}

function blockFile(base: string): Promise<BlockFile> {
  readFiles([base]);
  return files.get(base)!;
}

/** The drawn state that fits: the very same one, or else one that names only the settings that change how a block looks. */
export function matchingState(states: string[], state: string): string | undefined {
  if (states.includes(state)) return state;
  const { props } = parseState(state);
  return states.find((key) => Object.entries(parseState(key).props).every(([name, value]) => (props[name] ?? value) === value));
}

/** All there is to draw in a build: its blocks, and the carts, cushions and armour stands among them. */
export const drawnStates = ({ palette, stands = [] }: Pick<SchematicVolume, "palette" | "stands">): string[] => [...palette, ...stands.map(({ state }) => state)];

/** Read the models of any states the page has none for yet, so they can be drawn. */
export async function loadModels(assets: McAssets, states: string[]): Promise<void> {
  const missing = states.filter((state) => !assets.states[state] && !assets.empty.includes(baseName(state)));
  readFiles(missing.map(baseName));
  await Promise.all(
    missing.map(async (state) => {
      const file = await blockFile(baseName(state));
      const drawing = (key: string): BakedState => ({ ...file.states[key], quads: file.states[key].quads.map((i) => file.quads[i]) });
      // Furniture put in a house can face a way it has no drawing for.
      const turns = file.states[state] ? 0 : [1, 2, 3].find((n) => file.states[turnState(state, n)]);
      const key = matchingState(Object.keys(file.states), state);
      if (turns) assets.states[state] = turnModel(drawing(turnState(state, turns)), 4 - turns);
      else if (key) assets.states[state] = drawing(key);
    }),
  );
}

/** Read block files again: they were exported since. */
export function forgetModels(): void {
  files.clear();
  together = true;
}
