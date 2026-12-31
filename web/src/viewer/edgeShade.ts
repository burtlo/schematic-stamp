/** Marks a scrolling list with data-above and data-below while more of it lies past that edge: styles.css then lets the bar there cast a shadow on it. */
export function shadeEdges(scroller: HTMLElement): void {
  const mark = () => {
    const past = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    scroller.toggleAttribute("data-above", scroller.scrollTop > 2);
    scroller.toggleAttribute("data-below", past > 2);
  };
  scroller.classList.add("shade-edges");
  scroller.addEventListener("scroll", mark, { passive: true });
  // Its own size, and that of what is in it.
  const sizes = new ResizeObserver(mark);
  sizes.observe(scroller);
  for (const part of scroller.children) sizes.observe(part);
}
