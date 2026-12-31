import { settle, startsTyping, typeOver, type StartedAt, type Typing } from "./typeOver";

/** As many as tools/add_stamps.py takes. */
const MAX_NAME = 120;

type Named = { id: string; name: string };

export type RenameTitle = {
  /** The stamp now in the panel; one whose name is being typed keeps what is typed. */
  show: (stamp: Named) => void;
  /** Type over the name, with all of it selected. */
  start: () => void;
};

/** Text as it is kept on one line, without spaces around it. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** What is wrong with a name, or null. */
export function nameProblem(name: string): string | null {
  if (!name) return "A stamp needs a name.";
  if (name.length > MAX_NAME) return `Use up to ${MAX_NAME} letters; this has ${name.length}.`;
  return null;
}

/** The title, to click and type over. The check and the X take the place of the buttons on its right. */
export function mountRenameTitle(heading: HTMLElement, buttons: HTMLElement, save: (id: string, name: string) => Promise<void>): RenameTitle {
  heading.innerHTML = `<span class="title-name type-over" role="button" tabindex="0"></span>`;
  const text = heading.querySelector<HTMLElement>(".title-name")!;
  let shown: Named = { id: "", name: "" };
  let typing: Typing | null = null;

  function paint(): void {
    text.textContent = shown.name;
    text.title = `${shown.name}\nClick to rename`;
    text.setAttribute("aria-label", `${shown.name}, rename`);
  }

  function start(at: StartedAt): void {
    if (typing || !shown.id || heading.closest(".collapsed")) return;
    const { id, name } = shown;
    buttons.classList.add("away");
    typing = typeOver(text, at, {
      value: name,
      label: "Name",
      tidy: oneLine,
      problem: nameProblem,
      save: async (next) => {
        await save(id, next);
        if (shown.id === id) shown = { id, name: next };
      },
      place: (choice, problem) => buttons.after(choice, problem),
      done: (saved, here) => {
        typing = null;
        buttons.classList.remove("away");
        paint();
        if (here) settle(text, saved);
      },
    });
  }
  startsTyping(heading, ".title-name", (_, at) => start(at));

  return {
    show(stamp) {
      if (typing && stamp.id === shown.id) return;
      shown = { id: stamp.id, name: stamp.name };
      if (typing) typing.cancel();
      else paint();
    },
    start: () => start(null),
  };
}
