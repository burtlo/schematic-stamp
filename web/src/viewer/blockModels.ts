import { baseName, type BakedState, type McAssets } from "../schem/meshBuild";
import { parseState } from "../schem/itemId";

/** Every state of one block, from mc-assets/blocks, with each face stored once and named by its place in `quads`. */
type BlockFile = { quads: BakedState["quads"]; states: Record<string, { opaque: boolean; quads: number[] }> };

/** Files read so far; without states for a block that has none. */
const files = new Map<string, Promise<BlockFile>>();

function blockFile(base: string): Promise<BlockFile> {
  let file = files.get(base);
  if (!file) {
    // The dev server answers a missing file with a page, which does not parse.
    file = fetch(`/mc-assets/blocks/${base.replace("minecraft:", "")}.json`)
      .then((res) => (res.ok ? (res.json() as Promise<BlockFile>) : { quads: [], states: {} }))
      .catch(() => ({ quads: [], states: {} }));
    files.set(base, file);
  }
  return file;
}

/** The drawn state that fits: files name only the settings that change how a block looks. */
export function matchingState(states: string[], state: string): string | undefined {
  const { props } = parseState(state);
  return states.find((key) => Object.entries(parseState(key).props).every(([name, value]) => (props[name] ?? value) === value));
}

/** Read the models of any states the page has none for, so they can be drawn. */
export async function loadModels(assets: McAssets, states: string[]): Promise<void> {
  const missing = states.filter((state) => !assets.states[state] && !assets.empty.includes(baseName(state)));
  await Promise.all(
    missing.map(async (state) => {
      const file = await blockFile(baseName(state));
      const key = matchingState(Object.keys(file.states), state);
      if (key) assets.states[state] = { opaque: file.states[key].opaque, quads: file.states[key].quads.map((i) => file.quads[i]) };
    }),
  );
}

/** Read block files again: they were exported since. */
export function forgetModels(): void {
  files.clear();
}
