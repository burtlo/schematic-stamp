/** Which floor plan of the house shows, over the Rooms and Furnish tabs: switch, add, copy, name or take one away. */
import { icon } from "../icons/icons";

export type PlansInfo = {
  plans: { name: string; pieces: number }[];
  shown: number;
  /** The plan just taken away, to bring back. */
  dropped: string | null;
};

export type PlanActions = {
  show: (index: number) => void;
  add: (copy: boolean) => void;
  name: (name: string) => void;
  drop: () => void;
  bringBack: () => void;
};

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function mountPlansBar(root: HTMLElement, longest: number, actions: PlanActions): (info: PlansInfo) => void {
  root.innerHTML = `
    <p><span>Floor plan</span>
      <button type="button" class="link" data-plan="new" title="Start another plan for this house, with empty rooms">New</button>
      <button type="button" class="link" data-plan="copy" title="Start another plan from this one">Copy</button></p>
    <select aria-label="Floor plan"></select>
    <input type="text" aria-label="Name of this plan" maxlength="${longest}" autocomplete="off" spellcheck="false" hidden>
    <button type="button" data-plan="name" title="Name this plan" aria-label="Name this plan">${icon("pencil", 16)}</button>
    <button type="button" data-plan="drop" title="Take this plan away" aria-label="Take this plan away">${icon("trash", 16)}</button>
    <button type="button" class="link plan-back" data-plan="back"></button>`;
  const box = root.querySelector("select")!;
  const input = root.querySelector("input")!;
  const button = (what: string) => root.querySelector<HTMLButtonElement>(`[data-plan="${what}"]`)!;
  let info: PlansInfo | null = null;

  function rename(on: boolean): void {
    if (on === !input.hidden) return;
    [box.hidden, input.hidden] = [on, !on];
    if (!on) return;
    input.value = info!.plans[info!.shown].name;
    input.select();
  }

  box.addEventListener("change", () => (actions.show(Number(box.value)), box.blur()));
  root.addEventListener("click", (event) => {
    const does = (event.target as HTMLElement).closest<HTMLElement>("[data-plan]")?.dataset.plan;
    if (does === "name") rename(input.hidden);
    if (does === "new") actions.add(false);
    if (does === "copy") actions.add(true);
    if (does === "drop") actions.drop();
    if (does === "back") actions.bringBack();
  });
  // Leaving the box keeps the name; Escape does not.
  input.addEventListener("blur", () => {
    if (input.hidden) return;
    const name = input.value;
    rename(false);
    actions.name(name);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.stopPropagation();
    if (event.key === "Escape") rename(false);
    input.blur();
  });
  // So a press on the pencil while naming is done with it, not a start anew.
  button("name").addEventListener("pointerdown", (event) => !input.hidden && event.preventDefault());

  return (next) => {
    info = next;
    box.innerHTML = next.plans.map(({ name, pieces }, i) => `<option value="${i}"${i === next.shown ? " selected" : ""}>${esc(name)}${next.plans.length > 1 ? ` (${pieces ? `${pieces} ${pieces === 1 ? "piece" : "pieces"}` : "empty"})` : ""}</option>`).join("");
    button("drop").hidden = next.plans.length < 2;
    button("back").hidden = next.dropped === null;
    button("back").textContent = `Bring back ${next.dropped}`;
  };
}
