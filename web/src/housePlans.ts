/** Switching a house between its floor plans: what each holds is put in the house, and what was there is kept with its plan. */
import type { PlanActions, PlansInfo } from "./book/plansBar";
import { addPlan, bringBack, dropPlan, namePlan, onePlan, readPlans, showPlan, writePlans, type Held, type HousePlan, type HousePlans } from "./viewer/floorPlans";

type Deps = {
  /** The house looked at. */
  house: () => string | null;
  held: (key: string) => Held;
  /** Put other furniture and names in the house, and draw it again. */
  hold: (key: string, now: Held) => void;
  panel: (info: PlansInfo) => void;
  /** The plan shown has another name. */
  named: () => void;
};

export function createHousePlans({ house, held, hold, panel, named }: Deps) {
  const all = readPlans();
  /** The plan last taken away from each house, to bring back while the page is open. */
  const dropped = new Map<string, { plan: HousePlan; at: number }>();
  const plansOf = (key: string) => all.get(key) ?? onePlan();

  function paint(): void {
    const key = house();
    if (!key) return;
    const { shown, plans } = plansOf(key);
    panel({
      shown,
      plans: plans.map(({ name, furniture }, i) => ({ name, pieces: (i === shown ? held(key).furniture : furniture).length })),
      dropped: dropped.get(key)?.plan.name ?? null,
    });
  }

  function change(make: (was: HousePlans, now: Held, key: string) => HousePlans): void {
    const key = house();
    if (!key) return;
    const was = plansOf(key);
    const next = make(was, held(key), key);
    if (next !== was) {
      all.set(key, next);
      writePlans(all);
      const { furniture, names } = next.plans[next.shown];
      if (next.shown !== was.shown || next.plans.length !== was.plans.length) hold(key, { furniture, names });
      else named();
    }
    paint();
  }

  const actions: PlanActions = {
    show: (index) => change((was, now) => (index === was.shown ? was : showPlan(was, now, index))),
    add: (copy) => change((was, now) => addPlan(was, now, copy)),
    name: (name) => change((was) => namePlan(was, name)),
    drop: () => change((was, now, key) => {
      const { house: next, dropped: plan } = dropPlan(was, now);
      if (plan) dropped.set(key, { plan, at: was.shown });
      return next;
    }),
    bringBack: () => change((was, now, key) => {
      const back = dropped.get(key);
      dropped.delete(key);
      return back ? bringBack(was, now, back.plan, back.at) : was;
    }),
  };
  return {
    actions,
    paint,
    /** The name of the plan shown, for a house with more than one. */
    nameOf(key: string): string | null {
      const { shown, plans } = plansOf(key);
      return plans.length > 1 ? plans[shown].name : null;
    },
  };
}
