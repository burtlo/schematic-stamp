import { icon } from "../icons/icons";
import { popOut } from "../viewer/popOut";

/** How the work goes, as tools/library_file.py writes it down. */
export type LibraryStatus = {
  state: "idle" | "working" | "saved" | "checked" | "drawing" | "done" | "failed" | "stopped";
  doing?: "save" | "check" | "bring" | "index";
  done?: number;
  total?: number;
  /** The file that was made. */
  file?: string;
  size?: number;
  stamps?: number;
  made?: string;
  pictures?: boolean;
  /** What is in a chosen file, next to this library. */
  missing?: number;
  new?: number;
  changed?: number;
  onlyHere?: number;
  keptDiffers?: boolean;
  keptMissing?: boolean;
  /** What was brought in. */
  added?: number;
  removed?: number;
  backup?: string;
  same?: boolean;
  shown?: boolean;
  mine?: Record<string, string>;
  problem?: string;
  error?: string;
  was?: string;
};

const ROUTE = "/import/library";
/** What someone made that only the browser keeps: palettes, names of rooms and floors, and furniture put in houses. */
const OWN_KEYS = ["stamp-book:palettes", "stamp-book:floors", "stamp-book:rooms", "stamp-book:furniture"];
/** Set while a file is brought in, so that what its browser kept goes in once, also when this page was loaded again meanwhile. */
const WAITING_KEY = "stamp-book:library-coming";
const HEAD = 36;

type Store = Pick<Storage, "getItem" | "setItem">;

const esc = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const number = (n = 0) => n.toLocaleString("en-US");
const some = (n: number | undefined, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

export const sizeOf = (bytes = 0) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

export function readOwn(store: Store = localStorage): Record<string, string> {
  return Object.fromEntries(OWN_KEYS.flatMap((key) => {
    const value = store.getItem(key);
    return value ? [[key, value]] : [];
  }));
}

/** Two lists as one: by name where things have one. What is on top wins. */
function joined(under: unknown, top: unknown): unknown {
  if (Array.isArray(under) && Array.isArray(top)) {
    const nameOf = (item: any) => (typeof item?.name === "string" ? item.name : JSON.stringify(item));
    const names = new Set(top.map(nameOf));
    return [...under.filter((item) => !names.has(nameOf(item))), ...top];
  }
  if (Array.isArray(under) || Array.isArray(top) || !under || !top || typeof under !== "object" || typeof top !== "object") return top ?? under;
  return { ...under, ...top };
}

/** Put what another browser kept with what this one keeps; `theirsWin` where both have something. Nothing is taken out. */
export function addOwn(theirs: Record<string, unknown>, theirsWin: boolean, store: Store = localStorage): void {
  for (const key of OWN_KEYS) {
    if (typeof theirs[key] !== "string") continue;
    try {
      const [mine, other] = [JSON.parse(store.getItem(key) || "null"), JSON.parse(theirs[key])];
      if (!other || typeof other !== "object") continue;
      store.setItem(key, JSON.stringify(theirsWin ? joined(mine, other) : joined(other, mine)));
    } catch {
      // Not something this book can read: what is here stays.
    }
  }
}

export type LibraryFileOptions = {
  /** The button that was pressed, or the one on screen now. */
  button: () => HTMLButtonElement;
  stamps: number;
  /** Whether some of the stamps come from packs that were bought. */
  bought: boolean;
};

export type LibraryFile = { press: () => void; close: () => void };

async function ask(body?: object): Promise<LibraryStatus> {
  const response = await fetch(ROUTE, body && { method: "POST", headers: { "X-Stamp-Import": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const said = response.headers.get("Content-Type")?.includes("json") ? await response.json() : null;
  if (!said || !response.ok || (said.error && !said.state)) throw new Error(said?.error ?? "");
  return said;
}

/** Save the whole library as one file, or open such a file here. The work goes on when the panel is closed. */
export function mountLibraryFile({ button, stamps, bought }: LibraryFileOptions): LibraryFile {
  const pop = document.createElement("section");
  pop.className = "pop-out library-file";
  pop.setAttribute("aria-label", "Library file");
  pop.innerHTML = `<button type="button" class="pop-head" aria-label="Close"><h3>Library file</h3>${icon("close", 16)}</button><div class="library-body"></div>
    <input type="file" accept=".stampbook" hidden>`;
  document.body.append(pop);
  const head = pop.querySelector<HTMLButtonElement>(".pop-head")!;
  const body = pop.querySelector<HTMLElement>(".library-body")!;
  const input = pop.querySelector<HTMLInputElement>("input[type=file]")!;
  let now: LibraryStatus = { state: "idle" };
  let wrong = "";
  let lookOnly = false;
  let pictures = false;
  let sending: XMLHttpRequest | null = null;
  let sent = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let drawn = "";

  function place(rect: DOMRect): void {
    const width = Math.min(360, window.innerWidth - 16);
    const height = Math.max(HEAD, rect.height);
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - 8 - width))}px`;
    const over = (height - rect.height) / 2;
    const up = rect.top > window.innerHeight / 2;
    pop.classList.toggle("up", up);
    pop.style.top = up ? "auto" : `${rect.top - over}px`;
    pop.style.bottom = up ? `${window.innerHeight - rect.bottom - over}px` : "auto";
    pop.style.maxHeight = `${(up ? rect.bottom : window.innerHeight - rect.top) - 8}px`;
    head.style.height = `${height - 1}px`;
    head.style.setProperty("--button", `${HEAD}px`);
  }
  const panel = popOut({ button, pop, place, mayClose: () => !sending, closed: () => clearTimeout(timer) });

  const bar = (text: string, done = 0, total = 0) =>
    `<div class="library-going" role="status"><p>${text}${total ? ` <small>${number(done)} of ${number(total)}</small>` : ""}</p><progress${total ? ` max="${total}" value="${done}"` : ""}></progress></div>`;

  const saving = () => `
    <section><h4>Save your whole library</h4>
      <p>All ${number(stamps)} stamps in one file, with their tags, favorites, collections, photos from the game and your own palettes. Use it as a backup, or to take your library to another computer.</p>
      <label class="library-choice"><input type="checkbox" data-library-pictures${pictures ? " checked" : ""}><span>Put the small pictures in too<small>A larger file, but the other computer can show the book straight away.</small></span></label>
      <button type="button" class="library-go" data-library="save">Make the file</button>
      ${bought ? `<p class="library-note">It holds stamps from packs you bought, so keep the file to yourself. To share with others, use Share.</p>` : ""}</section>`;
  const opening = () => `
    <section class="library-drop"><h4>Open a library file</h4>
      <p>Bring in a file from another Stamp Book. You see what it changes first.</p>
      <button type="button" data-library="choose">Choose a file…</button> <span class="library-note">or drag it here</span></section>`;

  function checked(): string {
    const { missing = 0, changed = 0, onlyHere = 0, keptDiffers, keptMissing, made = "" } = now;
    const differs = Boolean(now.new || changed || onlyHere || keptDiffers);
    const adds = Boolean(missing || keptMissing);
    const parts = [now.new ? `${some(now.new, "stamp")} added` : "", changed ? `${some(changed, "stamp")} changed` : "", onlyHere ? `${some(onlyHere, "stamp")} taken out` : "", keptDiffers ? "favorites and collections as in the file" : ""].filter(Boolean);
    return `<section><h4>${some(now.stamps, "stamp")} in this file</h4><p>${made ? `Saved ${esc(made)}. ` : ""}${differs ? "What should happen here?" : "This book has everything in it already."}</p>
      ${adds ? `<button type="button" class="library-way" data-library="add"><b>Add what is missing</b><span>${missing ? `${some(missing, "stamp")} added. ` : ""}${keptMissing ? "Favorites and collections are put together. " : ""}Yours stay as they are.</span></button>` : ""}
      ${differs ? `<button type="button" class="library-way" data-library="same"><b>Make this book the same as the file</b><span>${esc(parts.join(", ").replace(/^./, (ch) => ch.toUpperCase()))}. What is replaced or taken out goes in a backup folder first.</span></button>` : ""}
      <button type="button" data-library="forget">${differs ? "Cancel" : "Done"}</button></section>`;
  }

  function done(): string {
    const { added = 0, changed = 0, removed = 0, backup, problem } = now;
    const parts = [added || !(changed || removed) ? `${some(added, "stamp")} added` : "", changed ? `${some(changed, "stamp")} changed` : "", removed ? `${some(removed, "stamp")} taken out` : ""].filter(Boolean).join(", ");
    return `<section><h4>Your library is in</h4><p>${parts}.</p>
      ${now.state === "drawing" ? bar("The large pictures are still being made, which can take long. You can use the book already.") : ""}
      ${problem ? `<p class="library-wrong">${esc(problem)}</p>` : ""}
      ${backup ? `<p class="library-note">What was replaced is in <code>${esc(backup)}</code></p>` : ""}
      <button type="button" class="library-go" data-library="reload">Show it</button></section>`;
  }

  function html(): string {
    if (lookOnly) return `<section><p>This Stamp Book is open for looking only. Use the computer that keeps the library to save or open a library file.</p></section>`;
    const trouble = wrong ? `<p class="library-wrong" role="alert">${esc(wrong)}</p>` : "";
    if (sending) return `<section>${bar("Reading the file…", sent, 100).replace(/<small>.*?<\/small>/, `<small>${sent}%</small>`)}<button type="button" data-library="stop">Cancel</button></section>`;
    switch (now.state) {
      case "working": {
        const text = { save: "Packing your library…", check: "Comparing it with this library…", bring: "Putting the stamps in…", index: "Making the index. This can take some minutes…" }[now.doing ?? "save"];
        return `<section>${bar(text, now.done, now.total)}<p class="library-note">This goes on when you close this panel.</p></section>`;
      }
      case "saved":
        return `${trouble}<section><h4>Your library file is ready</h4><p>${some(now.stamps, "stamp")}, ${sizeOf(now.size)}${now.pictures ? ", with pictures" : ""}, saved ${esc(now.made ?? "")}.</p>
          <a class="library-go" href="${ROUTE}/${encodeURIComponent(now.file ?? "")}" download="${esc(now.file ?? "")}">${icon("download", 16)}Download</a> <button type="button" data-library="forget">Make another</button></section>${opening()}`;
      case "checked":
        return trouble + checked();
      case "drawing":
      case "done":
        return trouble + done();
      case "stopped":
        return `<p class="library-wrong">It was stopped halfway, maybe because the computer was restarted. You can start again.</p>${saving()}${opening()}`;
      default:
        return trouble + saving() + opening();
    }
  }

  function draw(): void {
    const next = html();
    if (next === drawn) return;
    const going = body.querySelector(".library-going");
    const fresh = document.createElement("div");
    fresh.innerHTML = next;
    // Only the numbers moved: what someone is about to press stays the same element.
    const freshGoing = fresh.querySelector(".library-going");
    const shape = (el: Element) => el.innerHTML.replace(/<div class="library-going".*?<\/div>/s, "");
    if (going && freshGoing && shape(body) === shape(fresh)) going.replaceWith(freshGoing);
    else body.innerHTML = next;
    drawn = next;
  }

  function show(status: LibraryStatus): void {
    now = status;
    if (["idle", "stopped", "failed"].includes(status.state)) localStorage.removeItem(WAITING_KEY);
    if (status.state === "failed") wrong = status.error || "Something went wrong.";
    if (localStorage.getItem(WAITING_KEY) && (status.state === "done" || status.state === "drawing")) {
      localStorage.removeItem(WAITING_KEY);
      addOwn(status.mine ?? {}, Boolean(status.same));
    }
    draw();
    clearTimeout(timer);
    if (panel.isOpen() && (status.state === "working" || status.state === "drawing")) timer = setTimeout(look, status.state === "working" ? 700 : 4000);
  }

  async function look(): Promise<void> {
    try {
      show(await ask());
      lookOnly = false;
    } catch {
      lookOnly = now.state === "idle";
      if (!lookOnly) timer = setTimeout(look, 4000);
      draw();
    }
  }

  async function start(request: object): Promise<void> {
    wrong = "";
    // One thing at a time: a second press could undo the first.
    body.inert = true;
    try {
      show(await ask(request));
    } catch (error) {
      wrong = error instanceof Error && error.message && !(error instanceof TypeError) ? error.message : "The Stamp Book's server is not answering. Is it still running?";
      draw();
    } finally {
      body.inert = false;
    }
  }

  function send(file: File): void {
    wrong = "";
    const request = new XMLHttpRequest();
    sending = request;
    sent = 0;
    request.open("PUT", ROUTE);
    request.setRequestHeader("X-Stamp-Import", "1");
    request.responseType = "json";
    request.upload.onprogress = ({ loaded, total }) => {
      sent = total ? Math.floor((100 * loaded) / total) : 0;
      draw();
    };
    request.onloadend = () => {
      sending = null;
      if (request.status === 200) return void start({ do: "check" });
      if (request.status) wrong = request.response?.error ?? "The file could not be read.";
      else if (!stopped) wrong = "The file could not be sent. Is the Stamp Book still running?";
      stopped = false;
      draw();
    };
    request.send(file);
    draw();
  }
  let stopped = false;

  body.addEventListener("click", (event) => {
    const what = (event.target as HTMLElement).closest<HTMLElement>("[data-library]")?.dataset.library;
    if (what === "save") void start({ do: "save", pictures, mine: readOwn() });
    else if (what === "choose") input.click();
    else if (what === "forget") void start({ do: "forget" });
    else if (what === "add" || what === "same") {
      localStorage.setItem(WAITING_KEY, "1");
      void start({ do: "bring", how: what });
    } else if (what === "stop") {
      stopped = true;
      sending?.abort();
    } else if (what === "reload") {
      // While the pictures are made it can still be looked at again.
      if (now.state === "done") void start({ do: "forget" }).finally(() => location.reload());
      else location.reload();
    }
  });
  body.addEventListener("change", (event) => {
    const box = event.target as HTMLInputElement;
    if (!box.matches("[data-library-pictures]")) return;
    pictures = box.checked;
    drawn = html();
  });
  input.addEventListener("change", () => {
    if (input.files?.[0]) send(input.files[0]);
    input.value = "";
  });
  const mayDrop = () => !body.inert && Boolean(body.querySelector(".library-drop"));
  pop.addEventListener("dragover", (event) => {
    event.preventDefault();
    body.querySelector(".library-drop")?.classList.add("over");
  });
  pop.addEventListener("dragleave", () => body.querySelector(".library-drop")?.classList.remove("over"));
  pop.addEventListener("drop", (event) => {
    event.preventDefault();
    body.querySelector(".library-drop")?.classList.remove("over");
    const file = event.dataTransfer?.files[0];
    if (file && mayDrop()) send(file);
  });
  head.addEventListener("click", () => panel.close());

  if (localStorage.getItem(WAITING_KEY)) void look();

  return {
    press() {
      if (panel.isOpen()) return panel.close();
      wrong = "";
      draw();
      panel.open();
      head.focus({ preventScroll: true });
      void look();
    },
    close: () => panel.close(false),
  };
}
