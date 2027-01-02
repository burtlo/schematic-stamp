/**
 * Keyboard shortcuts as data: each binding is both the handler and its row in the hotkey help panel.
 */

export type Hotkey = {
  /** Keys as shown in the help panel, e.g. ["←", "A"]; none for a binding that shares the row of another. */
  keys: string[];
  /** KeyboardEvent.key values that trigger it (case-insensitive for letters). */
  match: string[];
  label: string;
  group: string;
  run: () => void;
};

/** True when typing in a field, where plain keys must stay text. A slider only needs arrows and the like, not letters. */
export function isTyping(target: EventTarget | null, key = ""): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if ((el as HTMLInputElement).type === "checkbox") return false;
  if ((el as HTMLInputElement).type === "range" && key.length === 1) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/** The binding a key press triggers, ignoring presses with Ctrl, Alt or Meta held. */
export function findHotkey(
  bindings: Hotkey[],
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">,
): Hotkey | null {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return bindings.find((binding) => binding.match.some((m) => (m.length === 1 ? m.toLowerCase() : m) === key)) ?? null;
}

/** Bindings grouped in first-seen order, for the help panel. */
export function hotkeyGroups(bindings: Hotkey[]): { group: string; rows: Hotkey[] }[] {
  const groups = new Map<string, Hotkey[]>();
  for (const binding of bindings) {
    const rows = groups.get(binding.group) ?? [];
    rows.push(binding);
    groups.set(binding.group, rows);
  }
  return [...groups].map(([group, rows]) => ({ group, rows }));
}

export function installHotkeys(bindings: Hotkey[]): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.repeat && !/^Arrow/.test(event.key)) return;
    if (isTyping(event.target, event.key)) return;
    const binding = findHotkey(bindings, event);
    if (!binding) return;
    event.preventDefault();
    binding.run();
  };
  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}
