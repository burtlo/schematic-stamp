import { animateResize } from "../viewer/panelMotion";
import { tellingTags } from "./similar";
import type { Stamp } from "./stampBook";
import { editTagsHtml } from "./tagEditor";

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** The tag of builds that do not come right from placing the blocks alone: it goes first, so it shows without opening the rest. */
const REQUIRES_SETUP = "requires setup";

/** As much of the line as the description keeps when it is longer than that. */
const WORDS_SHARE = 0.45;
const GAP = 8;

/**
 * A stamp's tags at the end of the line with its description, so that they take no height of their own. What does not
 * fit waits behind "+2"; pressed, that gives them lines of their own. Last comes the button to `edit` them.
 */
export function mountAboutTags(box: HTMLElement, toggle: (tag: string) => void, edit: () => void): (stamp: Stamp, chosen: string[]) => void {
  const row = box.parentElement!;
  const line = row.querySelector<HTMLElement>(".about-line")!;
  let drawn = "";
  box.innerHTML = editTagsHtml(false);
  let shownId = "";

  /** What the other things on the line need. */
  function taken(): number {
    const beside = [...line.children].filter((each) => !(each as HTMLElement).hidden);
    if (!beside.length) return row.querySelector<HTMLElement>(".about-text:not([hidden])") ? row.clientWidth * WORDS_SHARE : 0;
    return beside.reduce((sum, each) => sum + each.scrollWidth + GAP, 0);
  }

  function fit(): void {
    const tags = [...box.querySelectorAll<HTMLElement>("[data-about-tag]")];
    const more = box.querySelector<HTMLElement>("[data-more-tags]");
    const last = box.querySelector<HTMLElement>("[data-edit-tags]")!;
    if (!tags.length || !more || !row.clientWidth) return;
    for (const tag of tags) tag.hidden = false;
    const all = box.classList.contains("all") || row.querySelector(".about-text.open") !== null;
    more.hidden = !box.classList.contains("all");
    more.textContent = "less";
    more.setAttribute("aria-expanded", String(box.classList.contains("all")));
    if (all) return;
    const room = row.clientWidth - taken();
    // They overflow to the left, which scrollWidth leaves out.
    const wide = () => [...tags, more, last].reduce((sum, each) => sum + (each.hidden ? 0 : each.offsetWidth + GAP / 2), 0);
    for (let left = tags.length - 1; left >= 0 && wide() > room; left -= 1) {
      tags[left].hidden = true;
      more.hidden = false;
      more.textContent = `+${tags.length - left}`;
    }
    more.title = tags.filter((tag) => tag.hidden).map((tag) => tag.textContent).join(", ");
  }

  box.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const tag = target.closest<HTMLElement>("[data-about-tag]");
    if (tag) return toggle(tag.dataset.aboutTag!);
    if (target.closest("[data-edit-tags]")) return edit();
    if (!target.closest("[data-more-tags]")) return;
    const from = row.getBoundingClientRect().height;
    box.classList.toggle("all");
    fit();
    animateResize(row, from);
  });
  new ResizeObserver(fit).observe(row);
  // The description comes, goes and opens beside them. What `fit` does itself is no reason to fit again.
  new MutationObserver((changes) => {
    if (changes.some(({ target }) => !box.contains(target))) fit();
  }).observe(row, { subtree: true, attributes: true, attributeFilter: ["hidden", "class"], childList: true, characterData: true });

  return (stamp, chosen) => {
    const tags = tellingTags(stamp).sort((a, b) => Number(b === REQUIRES_SETUP) - Number(a === REQUIRES_SETUP));
    const html = tags
      .map((tag) => `<button type="button" data-about-tag="${esc(tag)}" aria-pressed="${chosen.includes(tag)}" title="Show only stamps tagged ${esc(tag)}">${esc(tag)}</button>`)
      .join("");
    if (stamp.id !== shownId) box.classList.remove("all");
    shownId = stamp.id;
    box.hidden = false;
    if (drawn !== html) {
      drawn = html;
      // The plus keeps the keyboard: the tags chosen beside it come back after its list has closed.
      const held = box.querySelector("[data-edit-tags]") === document.activeElement;
      box.innerHTML = (html && `${html}<button type="button" class="more" data-more-tags aria-label="All tags"></button>`) + editTagsHtml(Boolean(html));
      if (held) box.querySelector<HTMLElement>("[data-edit-tags]")?.focus();
    }
    fit();
  };
}
