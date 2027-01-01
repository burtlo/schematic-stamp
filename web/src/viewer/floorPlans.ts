/** Several floor plans for one house: its furniture and room names, a different way in each. */
import type { Placed } from "./furniture";
import type { RoomName } from "./rooms";

export type Held = { furniture: Placed[]; names: RoomName[] };
export type HousePlan = Held & { name: string };
/**
 * The plans of a house. What the one shown holds is kept with the furniture and the room names of every house, so its
 * own copy here is only as it was when it was last left.
 */
export type HousePlans = { shown: number; plans: HousePlan[] };

const KEY = "stamp-book:plans";
const NOTHING: Held = { furniture: [], names: [] };
export const LONGEST_NAME = 24;

/** A house never given a second plan has one. */
export const onePlan = (): HousePlans => ({ shown: 0, plans: [{ name: "Plan 1", ...NOTHING }] });

const tidy = (name: string) => name.trim().slice(0, LONGEST_NAME);

/** A name not used yet: the one asked for, or that with a number after it. */
function freeName(plans: HousePlan[], wanted: string): string {
  const taken = new Set(plans.map(({ name }) => name.toLowerCase()));
  if (wanted !== "Plan" && !taken.has(wanted.toLowerCase())) return wanted;
  for (let i = wanted === "Plan" ? 1 : 2; ; i++) {
    const end = ` ${i}`;
    const name = wanted.slice(0, LONGEST_NAME - end.length).trimEnd() + end;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** With what the plan shown holds now written into it. */
function kept({ shown, plans }: HousePlans, now: Held): HousePlan[] {
  return plans.map((plan, i) => (i === shown ? { name: plan.name, furniture: now.furniture, names: now.names } : plan));
}

export function showPlan(house: HousePlans, now: Held, index: number): HousePlans {
  return house.plans[index] ? { shown: index, plans: kept(house, now) } : house;
}

/** Another plan after the others, and shown: an empty one, or a copy of the one shown. */
export function addPlan(house: HousePlans, now: Held, copy: boolean): HousePlans {
  const plans = kept(house, now);
  const from = plans[house.shown];
  const added = copy ? { ...from, name: freeName(plans, `${from.name.slice(0, LONGEST_NAME - 5).trimEnd()} copy`) } : { name: freeName(plans, "Plan"), ...NOTHING };
  return { shown: plans.length, plans: [...plans, added] };
}

/** Give the plan shown another name; an empty one changes nothing. */
export function namePlan(house: HousePlans, name: string): HousePlans {
  const wanted = tidy(name);
  if (!wanted) return house;
  const others = house.plans.filter((_, i) => i !== house.shown);
  return { ...house, plans: house.plans.map((plan, i) => (i === house.shown ? { ...plan, name: freeName(others, wanted) } : plan)) };
}

/** Without the plan shown; the one before it shows instead. The last one stays. */
export function dropPlan(house: HousePlans, now: Held): { house: HousePlans; dropped: HousePlan | null } {
  if (house.plans.length < 2) return { house, dropped: null };
  const plans = kept(house, now);
  const [dropped] = plans.splice(house.shown, 1);
  return { house: { shown: Math.max(0, house.shown - 1), plans }, dropped };
}

/** One taken away is there again, where it was, and shown. */
export function bringBack(house: HousePlans, now: Held, plan: HousePlan, at: number): HousePlans {
  const plans = kept(house, now);
  const shown = Math.min(at, plans.length);
  plans.splice(shown, 0, { ...plan, name: freeName(plans, plan.name) });
  return { shown, plans };
}

const isPlan = (value: unknown): value is HousePlan => {
  const { name, furniture, names } = (value ?? {}) as Partial<HousePlan>;
  return typeof name === "string" && Array.isArray(furniture) && Array.isArray(names);
};

export function readPlans(storage: Pick<Storage, "getItem"> = localStorage): Map<string, HousePlans> {
  try {
    const raw = Object.entries(JSON.parse(storage.getItem(KEY) || "{}") as Record<string, Partial<HousePlans>>);
    return new Map(raw.filter((entry): entry is [string, HousePlans] => {
      const { shown, plans } = entry[1] ?? {};
      return Array.isArray(plans) && plans.every(isPlan) && Number.isInteger(shown) && plans[shown!] !== undefined;
    }));
  } catch {
    return new Map();
  }
}

/** A house with one plan of no name of its own is not kept. */
export function writePlans(all: Map<string, HousePlans>, storage: Pick<Storage, "setItem"> = localStorage): void {
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries([...all].filter(([, { plans }]) => plans.length > 1 || plans[0].name !== "Plan 1"))));
  } catch {
    /* holds for this visit */
  }
}
