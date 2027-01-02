import { icon } from "../icons/icons";
import { animateResize } from "../viewer/panelMotion";
import { popOut } from "../viewer/popOut";
import type { TagCount } from "./tags";

/** As many letters as tools/add_stamps.py takes. */
export const MAX_TAG = 40;
const HEAD = 36;

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** A tag as it is kept: lower case words with one space between them. */
export const tidyTag = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The button that opens the editor, after the tags; in words while there are none. */
export const editTagsHtml = (some: boolean) =>
  `<button type="button" class="edit-tags" data-edit-tags title="Add or remove tags" aria-label="Add or remove tags">${icon("plus", 12)}${some ? "" : "<span>Add tags</span>"}</button>`;

export type TagEditorOptions = {
  /** The button on screen now; the tags around it are drawn anew. */
  button: () => HTMLButtonElement;
  /** The stamp open in the 3D view: when it changes, the editor is about another one and closes. */
  openStamp: () => string;
  tagsOf: (id: string) => string[];
  /** How many palettes the build has, which all get the same change. */
  palettes: (id: string) => number;
  /** Tags there are with this in their name, the best first; with nothing typed, ones that may suit the stamp. */
  ideas: (typed: string, id: string) => TagCount[];
  change: (id: string, change: { add?: string[]; remove?: string[] }) => Promise<void>;
  /** It closed after something changed. */
  done: () => void;
};

export type TagEditor = { press: (id: string) => void; refresh: () => void; close: () => void };

/** The tags of a stamp to take off or add to, in a panel that grows out of its button. Every change is saved at once. */
export function mountTagEditor({ button, openStamp, tagsOf, palettes, ideas, change, done }: TagEditorOptions): TagEditor {
  const pop = document.createElement("section");
  pop.className = "pop-out tag-editor";
  pop.setAttribute("aria-label", "Tags");
  pop.innerHTML = `
    <button type="button" class="pop-head" aria-label="Close"><h3>Tags</h3>${icon("close", 16)}</button>
    <div class="tags-on" role="group" aria-label="Tags of this stamp"></div>
    <input type="text" maxlength="${MAX_TAG}" placeholder="Add a tag" aria-label="Add a tag" autocomplete="off" spellcheck="false" enterkeyhint="done">
    <p class="tags-wrong" role="alert"></p>
    <div class="tag-ideas" role="group" aria-label="Tags to add"></div>
    <p class="tags-note"></p>`;
  document.body.append(pop);
  const $ = <T extends HTMLElement>(selector: string) => pop.querySelector<T>(selector)!;
  const head = $<HTMLButtonElement>(".pop-head");
  const on = $(".tags-on");
  const box = $<HTMLInputElement>("input");
  const list = $(".tag-ideas");
  const wrong = $(".tags-wrong");
  let stampId = "";
  let openThen = "";
  /** What it has once everything asked for is saved. */
  let tags: string[] = [];
  /** Taken off just now, and offered first, so that a slip is one press to mend. */
  let removed: string[] = [];
  let changed = false;
  let saving = Promise.resolve();
  let waiting = 0;
  let at = 0;

  function place(rect: DOMRect): void {
    const width = Math.min(300, window.innerWidth - 16);
    const height = Math.max(HEAD, rect.height);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - 8 - width))}px`;
    head.style.height = `${height - 1}px`;
    head.style.setProperty("--button", `${HEAD}px`);
    pop.style.maxHeight = "";
    const top = Math.max(8, Math.min(rect.top - (height - rect.height) / 2, window.innerHeight - 8 - pop.offsetHeight));
    pop.style.top = `${top}px`;
    pop.style.maxHeight = `${window.innerHeight - 8 - top}px`;
  }
  const panel = popOut({
    button,
    pop,
    place,
    mayClose: () => true,
    closed: () => {
      if (!changed) return;
      changed = false;
      void saving.then(done);
    },
  });

  function draw(): void {
    on.innerHTML = tags.map((tag) => `<button type="button" data-drop-tag="${esc(tag)}" title="Take off “${esc(tag)}”" aria-label="Take off ${esc(tag)}"><span>${esc(tag)}</span>${icon("close", 11)}</button>`).join("");
    on.hidden = !tags.length;
    const typed = tidyTag(box.value);
    const known = ideas(typed, stampId).filter(({ tag }) => !tags.includes(tag));
    const back = typed ? [] : removed.filter((tag) => !tags.includes(tag));
    const rows = [...back.map((tag) => ({ tag, said: "put back" })), ...known.filter(({ tag }) => !back.includes(tag)).map(({ tag, count }) => ({ tag, said: count.toLocaleString("en-US") }))];
    if (typed && !tags.includes(typed) && !known.some(({ tag }) => tag === typed)) rows.push({ tag: typed, said: "new tag" });
    at = Math.min(at, Math.max(0, rows.length - 1));
    list.innerHTML = rows.map(({ tag, said }, i) => `<button type="button" data-add-tag="${esc(tag)}"${typed && i === at ? ' class="now"' : ""}><span>${esc(tag)}</span><small>${esc(said)}</small></button>`).join("");
    list.hidden = !rows.length;
  }

  function ask(what: { add?: string[]; remove?: string[] }): void {
    const id = stampId;
    const from = pop.offsetHeight;
    changed = true;
    wrong.textContent = "";
    at = 0;
    draw();
    animateResize(pop, from);
    waiting += 1;
    saving = saving
      .then(() => change(id, what))
      .catch((error) => {
        if (stampId !== id) return;
        wrong.textContent = error instanceof Error ? error.message : String(error);
        // As it is kept, with nothing that was asked for after it lost on the way.
        tags = tags.filter((tag) => !what.add?.includes(tag));
        tags.push(...(what.remove ?? []).filter((tag) => !tags.includes(tag)));
        draw();
      })
      .then(() => {
        waiting -= 1;
        if (waiting || stampId !== id) return;
        tags = [...tagsOf(id)];
        draw();
      });
  }

  function add(tag: string): void {
    box.value = "";
    if (tags.includes(tag)) return draw();
    removed = removed.filter((other) => other !== tag);
    tags = [...tags, tag];
    ask({ add: [tag] });
  }

  head.addEventListener("click", () => panel.close());
  pop.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const drop = target.closest<HTMLElement>("[data-drop-tag]")?.dataset.dropTag;
    const take = target.closest<HTMLElement>("[data-add-tag]")?.dataset.addTag;
    if (drop !== undefined) {
      const next = tags.indexOf(drop);
      tags = tags.filter((tag) => tag !== drop);
      removed = [drop, ...removed.filter((tag) => tag !== drop)];
      ask({ remove: [drop] });
      (on.children[Math.min(next, tags.length - 1)] as HTMLElement | undefined ?? box).focus({ preventScroll: true });
    } else if (take !== undefined) {
      add(take);
      if (!document.documentElement.hasAttribute("data-phone")) box.focus({ preventScroll: true });
    }
  });
  box.addEventListener("input", () => {
    at = 0;
    wrong.textContent = "";
    draw();
  });
  box.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-add-tag]")];
    if (event.key === "Enter") {
      event.preventDefault();
      if (!tidyTag(box.value)) return;
      if (rows[at]) add(rows[at].dataset.addTag!);
      else {
        box.value = "";
        draw();
      }
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length && box.value) {
      event.preventDefault();
      at = (at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
      draw();
      list.children[at].scrollIntoView({ block: "nearest" });
    }
  });

  return {
    press(id) {
      if (panel.isOpen()) {
        panel.close();
        if (id === stampId) return;
      }
      stampId = id;
      openThen = openStamp();
      tags = [...tagsOf(id)];
      removed = [];
      at = 0;
      box.value = wrong.textContent = "";
      const many = palettes(id);
      $(".tags-note").textContent = many > 1 ? `Changes all ${many} palettes of this build.` : "";
      draw();
      panel.open();
      // On a phone the keyboard would cover what there is to choose from.
      if (!document.documentElement.hasAttribute("data-phone")) box.focus({ preventScroll: true });
    },
    refresh() {
      if (panel.isOpen() && openStamp() !== openThen) panel.close(false);
    },
    close: () => panel.close(false),
  };
}
