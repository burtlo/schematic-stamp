/**
 * Windowed rendering for the stamp library grid.
 *
 * The library holds tens of thousands of stamps. Putting every tile in the DOM makes tab
 * switches expensive far beyond layout: the browser rebuilds its accessibility
 * tree for every node, which stalled network requests for seconds. Only the
 * rows near the viewport are rendered; padding keeps the scrollbar honest.
 */
export type VirtualGrid = {
  /** Replace the items (e.g. new tab or search) and scroll to the top, or so that item `show` is in the middle. */
  setItems: (count: number, show?: number) => void;
  /** Re-render the current window (e.g. selection changed). */
  refresh: () => void;
  /** Scroll so item `index` is visible, then render; without `redraw`, the tiles still in view are kept as they are. */
  reveal: (index: number, redraw?: boolean) => void;
  /** Make a change to the tile size, keeping `index` (or, if it is out of view, the first tile showing) where it is. */
  rescale: (change: () => void, index?: number) => void;
  /** Where item `index` ends, from the top of what scrolls, whether or not it is in the DOM. */
  endOf: (index: number) => number;
  /** First/last item index currently in the DOM. */
  range: () => [number, number];
  /**
   * As `setItems` with `show`, for a grid made to remember its tiles that was out of sight for a while: the tiles that
   * are there stay, with their pictures, if they would be drawn the same now.
   */
  resume: (count: number, show: number) => void;
};

export function rowWindow(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  rows: number,
  overscan: number,
): [number, number] {
  if (rows <= 0 || rowHeight <= 0) return [0, -1];
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(rows - 1, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);
  return [first, last];
}

/**
 * `columns` and `fixedRowHeight` are read on every render, so a layout switch (grid ↔ list) only needs
 * a refresh. With no fixed row height, tiles are square: as tall as one column is wide. With `remembers`,
 * `renderTiles` is asked for one tile at a time, and what it gave is kept for `resume` to compare.
 */
export function createVirtualGrid(
  scroller: HTMLElement,
  grid: HTMLElement,
  columnsOf: number | (() => number),
  renderTiles: (start: number, end: number) => string,
  afterRender: () => void,
  overscan = 3,
  fixedRowHeight: () => number | null = () => null,
  remembers = false,
): VirtualGrid {
  const cols = () => Math.max(1, typeof columnsOf === "function" ? columnsOf() : columnsOf);
  let count = 0;
  let shown: [number, number] = [0, -1];
  let raf = 0;
  /** What the tiles were last all drawn for. */
  let width = -1;
  /** What each tile in place was drawn from, if they are remembered. */
  let drawn: string[] = [];
  const htmlOf = (from: number, to: number): string[] =>
    remembers ? Array.from({ length: to - from }, (_, i) => renderTiles(from + i, from + i + 1)) : [renderTiles(from, to)];

  function metrics() {
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.rowGap || style.gap || "0") || 0;
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const columns = cols();
    const tile = fixedRowHeight() ?? Math.max(1, (grid.clientWidth - padX - gap * (columns - 1)) / columns);
    // Content above the grid in the same scroller shifts every row down.
    const offset = grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    return { gap, rowHeight: tile + gap, offset, columns };
  }

  function render(force = false): void {
    const { gap, rowHeight, offset, columns } = metrics();
    const rows = Math.ceil(count / columns);
    const top = Math.max(0, scroller.scrollTop - offset);
    const [firstRow, lastRow] = rowWindow(top, scroller.clientHeight || 400, rowHeight, rows, overscan);
    const start = firstRow * columns;
    const end = Math.min(count, (lastRow + 1) * columns);
    if (!force && start === shown[0] && end - 1 === shown[1]) return;
    if (force) width = scroller.clientWidth;
    const [oldStart, oldLast] = shown;
    const overlaps = !force && count > 0 && start <= oldLast && end - 1 >= oldStart && grid.childElementCount === oldLast - oldStart + 1;
    shown = [start, end - 1];
    grid.style.paddingTop = `${firstRow * rowHeight}px`;
    const after = Math.max(0, rows - lastRow - 1);
    grid.style.paddingBottom = `${Math.max(0, after * rowHeight - (after ? 0 : gap))}px`;
    if (force && remembers && count > 0 && start === oldStart && end - 1 === oldLast && grid.childElementCount === drawn.length) {
      // The same tiles again: only those that come out differently are made anew, so the others keep their pictures.
      const fresh = htmlOf(start, end);
      const tiles = [...grid.children];
      fresh.forEach((html, i) => {
        if (html !== drawn[i]) tiles[i].outerHTML = html;
      });
      drawn = fresh;
    } else if (overlaps) {
      // Scrolling: keep the tiles still in view so their pictures never reload or flash.
      for (let i = oldStart; i < start; i++) grid.firstElementChild?.remove();
      for (let i = oldLast; i > end - 1; i--) grid.lastElementChild?.remove();
      const before = start < oldStart ? htmlOf(start, oldStart) : [];
      const behind = end - 1 > oldLast ? htmlOf(oldLast + 1, end) : [];
      if (before.length) grid.insertAdjacentHTML("afterbegin", before.join(""));
      if (behind.length) grid.insertAdjacentHTML("beforeend", behind.join(""));
      if (remembers) drawn = [...before, ...drawn.slice(Math.max(0, start - oldStart), drawn.length - Math.max(0, oldLast - end + 1)), ...behind];
    } else {
      const all = count ? htmlOf(start, end) : [];
      grid.innerHTML = count ? all.join("") : renderTiles(0, 0);
      drawn = remembers ? all : [];
    }
    afterRender();
  }

  function schedule(): void {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
    });
  }

  scroller.addEventListener("scroll", schedule, { passive: true });
  // A new width changes the tile size, so every tile is redrawn. A new height (a panel easing open
  // below) only changes which rows are near the view: keep the tiles, so they never restart or flash.
  new ResizeObserver(() => {
    const next = scroller.clientWidth;
    // Folded away: nothing to see, and the same tiles are wanted when it opens again.
    if (!next) return;
    render(next !== width);
  }).observe(scroller);

  /** Where to scroll to for item `show` in the middle, and how high all the rows are. */
  function middle(show: number): { top: number; all: number } {
    const { gap, rowHeight, offset, columns } = metrics();
    return { top: Math.max(0, offset + Math.floor(show / columns) * rowHeight - (scroller.clientHeight - rowHeight + gap) / 2), all: Math.ceil(count / columns) * rowHeight };
  }

  function setItems(next: number, show = -1): void {
    count = next;
    scroller.scrollTop = 0;
    if (show >= 0 && show < count) {
      const { top, all } = middle(show);
      if (top > 0) {
        // Room for the scroll position before the tiles are drawn, so they are drawn once, where they are seen.
        grid.style.paddingBottom = `${all}px`;
        scroller.scrollTop = top;
      }
    }
    render(true);
  }

  return {
    setItems,
    resume(next, show) {
      const same = next === count && drawn.length > 0 && drawn.length === shown[1] - shown[0] + 1
        && drawn.every((html, i) => html === renderTiles(shown[0] + i, shown[0] + i + 1));
      if (!same) return setItems(next, show);
      scroller.scrollTop = show >= 0 && show < count ? middle(show).top : 0;
      const before = shown;
      // Only the rows that come into view are drawn; the others keep their tiles.
      render();
      if (shown === before) afterRender();
    },
    refresh: () => render(true),
    endOf(index) {
      const { gap, rowHeight, offset, columns } = metrics();
      return offset + (Math.floor(index / columns) + 1) * rowHeight - gap;
    },
    reveal(index, redraw = true) {
      if (index < 0 || index >= count) return;
      const { rowHeight, offset, columns } = metrics();
      const top = offset + Math.floor(index / columns) * rowHeight;
      if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (top + rowHeight > scroller.scrollTop + scroller.clientHeight) {
        scroller.scrollTop = top + rowHeight - scroller.clientHeight;
      }
      render(redraw);
    },
    rescale(change, index = -1) {
      const before = metrics();
      const topOf = (i: number, at: typeof before) => at.offset + Math.floor(i / at.columns) * at.rowHeight;
      const from = scroller.scrollTop;
      const inView = index >= 0 && index < count
        && topOf(index, before) + before.rowHeight > from && topOf(index, before) < from + scroller.clientHeight;
      const first = Math.max(0, Math.floor((from - before.offset) / before.rowHeight)) * before.columns;
      const kept = inView ? index : first;
      const down = topOf(kept, before) - from;
      change();
      const after = metrics();
      // Room for the new scroll position before the tiles are redrawn; render() sets the real padding.
      grid.style.paddingBottom = `${Math.ceil(count / after.columns) * after.rowHeight}px`;
      if (from > 0) {
        const room = Math.max(0, scroller.clientHeight - after.rowHeight);
        scroller.scrollTop = topOf(kept, after) - Math.min(down, room);
      } else if (inView) {
        // The list stays at its top, unless that would push the open stamp out of sight.
        scroller.scrollTop = Math.max(0, topOf(kept, after) + after.rowHeight - scroller.clientHeight);
      }
      render(true);
    },
    range: () => shown,
  };
}
