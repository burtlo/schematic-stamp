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

function blockFile(base: string): Promise<BlockFile> {
  let file = files.get(base);
  if (!file) {
    // The dev server answers a missing file with a page, which does not parse.
    file = fetch(`/mc-assets/blocks/${fileName(base)}`).then(
      (res) => (res.ok ? (res.json() as Promise<BlockFile>).catch(() => ({ quads: [], states: {} })) : { quads: [], states: {} }),
      (error: unknown) => {
        // Not remembered, so opening the stamp again asks again.
        files.delete(base);
        throw error;
      },
    );
    files.set(base, file);
  }
  return file;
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
}
