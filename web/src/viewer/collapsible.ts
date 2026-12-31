import { animateFold, settleFold } from "./panelMotion";

const STORAGE_PREFIX = "stamp-book:collapsed:";

function stored(key: string): boolean {
  try {
    return localStorage.getItem(STORAGE_PREFIX + key) === "1";
  } catch {
    return false;
  }
}

function remember(key: string, collapsed: boolean): void {
  try {
    if (collapsed) localStorage.setItem(STORAGE_PREFIX + key, "1");
    else localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    /* storage unavailable: the panel still folds for this visit */
  }
}

/** Controls inside a panel heading keep their own double-click behaviour. */
const OWN_DOUBLE_CLICK = "button, input, select, textarea, a, [role='tab'], .collapsible:not(.collapsed) .type-over";

/**
 * Lets a HUD panel fold down to its heading. A fold button goes into `head` (a direct child of `panel`
 * that stays visible); everything else in the panel hides while folded. Double-clicking the heading
 * folds it too. The state survives reloads.
 */
export function makeCollapsible(panel: HTMLElement, head: HTMLElement, key: string, name: string): void {
  panel.classList.add("collapsible");
  head.classList.add("collapsible-head");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "panel-fold";
  button.innerHTML = `<span class="panel-fold-chevron" aria-hidden="true"></span>`;

  function apply(collapsed: boolean): void {
    panel.classList.toggle("collapsed", collapsed);
    button.setAttribute("aria-expanded", String(!collapsed));
    button.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} ${name}`);
    button.title = collapsed ? `Show ${name} (or double-click the heading)` : `Hide ${name} (or double-click the heading)`;
  }

  function toggle(): void {
    settleFold(panel);
    const collapsed = !panel.classList.contains("collapsed");
    // On a phone the button is gone: folding would leave the panel's half of the screen empty (phoneLayout.ts).
    if (collapsed && getComputedStyle(button).display === "none") return;
    animateFold(panel, collapsed, () => apply(collapsed));
    remember(key, collapsed);
  }

  const ownsDoubleClick = (target: EventTarget | null) =>
    target instanceof Element && target.closest(OWN_DOUBLE_CLICK) !== null;

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    toggle();
  });
  head.addEventListener("mousedown", (event) => {
    if (event.detail > 1 && !ownsDoubleClick(event.target)) event.preventDefault();
  });
  head.addEventListener("dblclick", (event) => {
    if (ownsDoubleClick(event.target)) return;
    toggle();
  });
  head.append(button);
  apply(stored(key));
}
