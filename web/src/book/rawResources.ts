/** What a build takes when nothing is bought ready-made: logs for its stairs, sand for its glass (tools/recipes.py). */

/** How many it makes, how, and what goes in. */
export type Recipe = [makes: number, how: "craft" | "cut" | "smelt" | "treat", goesIn: Record<string, number>];

export type Recipes = {
  /** Each wood's planks, slab and log, for recipes any wood will do for ("#planks"). */
  woods: Record<string, Record<string, string>>;
  made: Record<string, Recipe>;
};

export type RawRow = {
  id: string;
  count: number;
  /** The blocks of the build it goes into, the build's most used first; empty when it is placed as it is. */
  into: string[];
};

export type RawResources = {
  rows: RawRow[];
  /** Coal to smelt everything that is smelted. */
  fuel: number;
  /** Whether counts are for cutting with a stonecutter. */
  cut: boolean;
};

const PREFIX = "minecraft:";
/** Items one coal smelts. */
const PER_COAL = 8;

/** The recipes, or null until they have been exported. */
export function loadRecipes(): Promise<Recipes | null> {
  return fetch("/mc-assets/recipes.json")
    .then((res) => (res.ok && res.headers.get("content-type")?.includes("json") ? (res.json() as Promise<Recipes>) : null))
    .catch(() => null);
}

/** The wood most of these blocks are made of, for what any wood will do for; oak when there is none. */
function mainWood(needs: Map<string, number>, recipes: Recipes): string {
  const woodOf = new Map(Object.entries(recipes.woods).map(([wood, parts]) => [parts["#log"], wood]));
  const logs = new Map<string, number>();
  const follow = (id: string, count: number) => {
    const wood = woodOf.get(id);
    if (wood) logs.set(wood, (logs.get(wood) ?? 0) + count);
    const recipe = recipes.made[id];
    if (recipe) for (const [part, each] of Object.entries(recipe[2])) follow(part, (count * each) / recipe[0]);
  };
  needs.forEach((count, id) => follow(id, count));
  return [...logs].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "oak";
}

/**
 * Everything to gather for these blocks. Each step is worked out for the whole build at once, after all that needs it:
 * stairs and fences share their planks, so what is left over from one goes into the other.
 */
export function rawResources(blocks: { id: string; count: number }[], recipes: Recipes): RawResources {
  const needs = new Map<string, number>();
  const into = new Map<string, Set<string>>();
  for (const { id, count } of blocks) {
    const name = id.replace(PREFIX, "");
    needs.set(name, (needs.get(name) ?? 0) + count);
  }
  const wood = recipes.woods[mainWood(needs, recipes)] ?? {};
  const partsOf = (id: string) => Object.entries(recipes.made[id]?.[2] ?? {}).map(([part, each]) => [wood[part] ?? part, each] as const);

  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    partsOf(id).forEach(([part]) => visit(part));
    order.push(id);
  };
  [...needs.keys()].reverse().forEach(visit);
  const placed = new Set(needs.keys());

  const rows: RawRow[] = [];
  let smelted = 0;
  let cut = false;
  for (const id of order.reverse()) {
    const count = needs.get(id) ?? 0;
    const recipe = recipes.made[id];
    const uses = new Set([...(placed.has(id) ? [id] : []), ...(into.get(id) ?? [])]);
    if (!recipe) {
      uses.delete(id);
      rows.push({ id: PREFIX + id, count, into: blocks.map((block) => block.id).filter((block) => uses.has(block.replace(PREFIX, ""))) });
      continue;
    }
    const times = Math.ceil(count / recipe[0]);
    if (recipe[1] === "smelt") smelted += times;
    if (recipe[1] === "cut") cut = true;
    for (const [part, each] of partsOf(id)) {
      needs.set(part, (needs.get(part) ?? 0) + times * each);
      into.set(part, new Set([...(into.get(part) ?? []), ...uses]));
    }
  }
  return { rows, fuel: Math.ceil(smelted / PER_COAL), cut };
}
