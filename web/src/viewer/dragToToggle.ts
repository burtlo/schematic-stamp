/** Same threshold as the character-editor layer visibility drag. */
export const DRAG_THRESHOLD_PX = 4;

export type DragToToggleOptions = {
  itemSelector: string;
  getKey: (el: HTMLElement) => string | null;
  getValue: (key: string) => boolean;
  setValue: (key: string, value: boolean) => void;
};

function keyUnderPoint(
  root: HTMLElement,
  itemSelector: string,
  getKey: (el: HTMLElement) => string | null,
  clientX: number,
  clientY: number,
): string | null {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el) return null;
  const item = el.closest(itemSelector);
  if (!(item instanceof HTMLElement) || !root.contains(item)) return null;
  return getKey(item);
}

/**
 * Click toggles one item. Pointer-down + drag paints the inverted start
 * value across every item the cursor crosses (character-editor layers).
 * Alt is left to the caller, for "only this one".
 */
export function setupDragToToggle(root: HTMLElement, options: DragToToggleOptions): () => void {
  const { itemSelector, getKey, getValue, setValue } = options;

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.altKey) return;
    const startEl = (event.target as HTMLElement | null)?.closest(itemSelector);
    if (!(startEl instanceof HTMLElement) || !root.contains(startEl)) return;
    const startKey = getKey(startEl);
    if (startKey == null) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const dragValue = !getValue(startKey);
    let hasDragged = false;
    let suppressor: ((clickEv: Event) => void) | null = null;

    const handleMove = (moveEv: PointerEvent) => {
      if (!hasDragged) {
        const dx = moveEv.clientX - startX;
        const dy = moveEv.clientY - startY;
        if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
        // Where a finger moving up or down scrolls the panel, it paints nothing on its way.
        if (moveEv.pointerType === "touch" && Math.abs(dy) > Math.abs(dx) && getComputedStyle(root).touchAction !== "none") return handleUp();
        hasDragged = true;
        moveEv.preventDefault();
        setValue(startKey, dragValue);
        suppressor = (clickEv: Event) => {
          clickEv.preventDefault();
          clickEv.stopPropagation();
        };
        startEl.addEventListener("click", suppressor, true);
      }
      const key = keyUnderPoint(root, itemSelector, getKey, moveEv.clientX, moveEv.clientY);
      if (key != null) setValue(key, dragValue);
    };

    const handleUp = () => {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleUp, true);
      document.removeEventListener("pointercancel", handleUp, true);
      if (suppressor) {
        const stop = suppressor;
        requestAnimationFrame(() => startEl.removeEventListener("click", stop, true));
      }
    };

    document.addEventListener("pointermove", handleMove);
    document.addEventListener("pointerup", handleUp, true);
    document.addEventListener("pointercancel", handleUp, true);
  };

  root.addEventListener("pointerdown", onPointerDown);
  return () => root.removeEventListener("pointerdown", onPointerDown);
}
