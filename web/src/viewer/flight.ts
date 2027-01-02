/**
 * The picture of a build on its way between where it was picked and the 3D view: it grows out of its tile to where the
 * build stands and turns into it, and on the way back to the library or the start page it settles on its tile again.
 */
import { EASE, reducedMotion } from "./panelMotion";

const FLY_MS = 420;
const FADE_MS = 320;
/** A build that takes longer than this to load is not waited for: the view shows what it has. */
const LONGEST_MS = 6000;
/** A picture on its tile that is not there this soon stays where it is. */
const PICTURE_MS = 250;
/** By now the picture is all but on its tile. */
const NEARLY_MS = 230;

/** A square on the screen, by its middle. */
export type Spot = { x: number; y: number; size: number };

export type Field = {
  /** Where a build comes to stand in the 3D view. */
  landing: () => Spot;
  /** Where the build in the 3D view stands now, and which it is. */
  standing: () => { id: string; spot: Spot } | null;
};

type Flight = { id: string; picture: number; node: HTMLElement; size: number; arrived: Promise<unknown>; late: number };

let field: Field | null = null;
let flight: Flight | null = null;

export function setFlightField(next: Field): void {
  field = next;
}

export const spotOf = (rect: { left: number; top: number; width: number; height: number }): Spot => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
  size: Math.min(rect.width, rect.height),
});

/** The transform that puts a square of `size` in the corner of the window at a spot. */
export const placeAt = (spot: Spot, size: number): string =>
  `translate(${spot.x - spot.size / 2}px, ${spot.y - spot.size / 2}px) scale(${spot.size / size})`;

/** `under` the panels and buttons, where the build itself stands, or over them, to a picture among them. */
function launch(from: HTMLImageElement, size: number, under: boolean): HTMLElement {
  const src = from.currentSrc;
  const node = document.createElement("div");
  node.className = `flight${/\/photo_/.test(addressOf(from)) ? " photo" : ""}${under ? " under" : ""}`;
  node.setAttribute("aria-hidden", "true");
  node.style.width = node.style.height = `${size}px`;
  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "sync";
  img.src = src;
  node.append(img);
  document.body.append(node);
  return node;
}

/** Where a picture comes from, also when it shows a copy with its white line drawn in (book/drawnOutline.ts). */
const addressOf = (img: HTMLImageElement) => img.dataset.plain ?? img.currentSrc;

const seen = (rect: DOMRect) => rect.width > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
const settled = (animation: Animation) => animation.finished.then(() => {}, () => {});

/** The picture leaves its tile for the 3D view, where the stamp is about to load. */
export function takeOff(id: string, img: HTMLImageElement | null | undefined): void {
  abort();
  if (!field || !img?.naturalWidth || reducedMotion()) return;
  const rect = img.getBoundingClientRect();
  if (!seen(rect)) return;
  const there = field.standing();
  const to = there?.id === id ? there.spot : field.landing();
  const src = addressOf(img);
  const node = launch(img, to.size, true);
  const fly = node.animate([{ transform: placeAt(spotOf(rect), to.size) }, { transform: placeAt(to, to.size) }], { duration: FLY_MS, easing: EASE, fill: "forwards" });
  flight = { id, picture: Number(/preview_(\d)/.exec(src)?.[1] ?? 0), node, size: to.size, arrived: settled(fly), late: window.setTimeout(abort, LONGEST_MS) };
  document.documentElement.toggleAttribute("data-flying", true);
  if (there?.id === id) land(id);
}

/** Which picture of this stamp is on its way to the 3D view, if one is. */
export const arriving = (id: string): number | null => (flight?.id === id ? flight.picture : null);

/** The build is in the view: its picture comes to where it stands and gives way to it. */
export function land(id: string): void {
  if (!flight) return;
  if (flight.id !== id) return abort();
  const mine = flight;
  void mine.arrived.then(() => {
    if (flight !== mine) return;
    flight = null;
    clearTimeout(mine.late);
    document.documentElement.toggleAttribute("data-flying", false);
    const there = field?.standing();
    // In place first, then gone, so that the two are never seen apart.
    const place = there?.id === id ? { transform: placeAt(there.spot, mine.size) } : {};
    const to = [{ opacity: 1 }, { ...place, opacity: 1, offset: 0.55 }, { ...place, opacity: 0 }];
    void settled(mine.node.animate(to, { duration: FADE_MS, easing: "ease-in-out", fill: "forwards" })).then(() => mine.node.remove());
  });
}

/** No build is coming, or another one is: show the view as it is. */
export function abort(): void {
  if (!flight) return;
  clearTimeout(flight.late);
  flight.node.remove();
  flight = null;
  document.documentElement.toggleAttribute("data-flying", false);
}

/** The build in the 3D view goes back to its picture, on a page that has just come up over the view. */
export function returnTo(id: string, img: HTMLImageElement | null | undefined): void {
  abort();
  const from = field?.standing();
  if (!img || from?.id !== id || reducedMotion()) return;
  const start = from.spot;
  const ready = img.complete ? Promise.resolve(true) : Promise.race([img.decode().then(() => true, () => false), new Promise<false>((done) => setTimeout(done, PICTURE_MS, false))]);
  void ready.then((loaded) => {
    const rect = img.getBoundingClientRect();
    if (!loaded || !img.naturalWidth || !img.isConnected || !seen(rect)) return;
    const to = spotOf(rect);
    const node = launch(img, start.size, false);
    img.classList.add("in-flight");
    // It lands on a single card, and the others of its stack come out from under that.
    const cards = img.closest<HTMLElement>(".cards.stacked");
    cards?.classList.add("squared");
    setTimeout(() => cards?.classList.remove("squared"), NEARLY_MS);
    const fly = node.animate([{ transform: placeAt(start, start.size) }, { transform: placeAt(to, start.size) }], { duration: FLY_MS, easing: EASE, fill: "forwards" });
    void settled(fly).then(() => {
      img.classList.remove("in-flight");
      void settled(node.animate([{ opacity: 0 }], { duration: 120, fill: "forwards" })).then(() => node.remove());
    });
  });
}

/** A ring that closes on a tile, to lead the eye to it. */
export function pointOut(tile: HTMLElement | null | undefined, delay = 0): void {
  if (!tile || reducedMotion()) return;
  const ring = (size: number, opacity: number) => ({ outline: `3px solid rgba(var(--accent-rgb), ${opacity})`, outlineOffset: `${size}px` });
  tile.animate([ring(26, 0), { ...ring(14, 1), offset: 0.4 }, { ...ring(3, 1), offset: 0.8 }, ring(3, 0)], { duration: 650, delay, easing: "ease-out" });
}
