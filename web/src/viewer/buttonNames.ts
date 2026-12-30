/** Names beside the icons of the top toolbar, the Pictures / List switch and the Block panel's Edit, Discard and Keep: off at first. Sets <html data-names> for styles.css. */

const STORAGE_KEY = "stamp-book:button-names";
const listeners = new Set<(on: boolean) => void>();

export const namesShown = (): boolean => document.documentElement.dataset.names === "on";

export function onNamesChange(fn: (on: boolean) => void): void {
  listeners.add(fn);
}

export function showNames(on: boolean): void {
  document.documentElement.dataset.names = on ? "on" : "off";
  localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  listeners.forEach((fn) => fn(on));
}

/** Call as the page starts, to show them as last chosen. */
export function restoreNames(): void {
  if (localStorage.getItem(STORAGE_KEY) === "on") document.documentElement.dataset.names = "on";
}
