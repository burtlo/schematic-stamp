/** Furnish a room as a bedroom, a kitchen and so on, out of whatever furniture the library has, a little different each time. */
import { baseName, idxXyz } from "../schem/meshBuild";
import type { SchematicVolume } from "../schem/parseSchem";
import type { FloorPlan } from "./floors";
import { backing, columnsOf, fitter, furnish, furnishedPlan, turnPiece, type Piece, type Placed } from "./furniture";
import { roomRules } from "./placement";

/** Where something goes best: with its back to a wall, in a corner, or in the middle. */
type Place = "wall" | "corner" | "middle";
/** One thing a room has: a stamp with any of these tags, and none of `not`. */
type Part = { tags: string[]; not?: string[]; place: Place };

const LAMP: Part = { tags: ["lamp", "potted plant"], not: ["sofa", "kitchen", "chandelier", "sunroom"], place: "corner" };
const RUG: Part = { tags: ["rug"], not: ["sofa"], place: "middle" };
const CLOCK: Part = { tags: ["clock"], place: "wall" };
const CHANDELIER: Part = { tags: ["chandelier"], not: ["table"], place: "middle" };
const BOOKS: Part = { tags: ["bookcase", "bookshelf"], not: ["secret", "witch", "desk", "nook", "redstone"], place: "wall" };
const MUSIC: Part = { tags: ["music room", "piano", "jukebox"], not: ["restaurant", "stage"], place: "wall" };

/** By kind of room, its parts in the order they matter, but a rug goes on what floor is left. Without the first it is not that room. */
const IDEAS: Record<string, Part[]> = {
  bedroom: [{ tags: ["bed"], not: ["crib", "attic", "hospital", "ship"], place: "wall" }, { tags: ["wardrobe", "dresser"], not: ["bed"], place: "wall" }, { tags: ["dressing table", "writing desk", "window seat"], not: ["bed"], place: "wall" }, LAMP, { tags: ["bureau", "dresser"], not: ["bed"], place: "wall" }, LAMP, RUG],
  kitchen: [{ tags: ["fridge", "cooker"], place: "wall" }, { tags: ["pantry", "sink"], not: ["bathroom", "fridge"], place: "wall" }, { tags: ["food"], not: ["restaurant", "shop", "dining room", "sink"], place: "middle" }, { tags: ["cooker", "tap"], place: "wall" }, LAMP, LAMP],
  "living room": [{ tags: ["sofa"], not: ["cinema"], place: "wall" }, { tags: ["fireplace", "hearth"], not: ["sofa"], place: "wall" }, { tags: ["piano", "jukebox", "aquarium", "cat tree"], not: ["restaurant", "stage"], place: "wall" }, LAMP, BOOKS, { tags: ["hanging chair", "chess"], place: "middle" }, CLOCK, LAMP, RUG],
  "dining room": [{ tags: ["table"], not: ["redstone", "piston", "sofa", "board", "casino", "sport", "war room", "japanese"], place: "middle" }, { tags: ["drawers", "tap"], not: ["bedroom"], place: "wall" }, CLOCK, LAMP, { tags: ["fireplace"], not: ["sofa"], place: "wall" }, LAMP],
  bathroom: [{ tags: ["toilet", "bath", "shower"], not: ["hot tub"], place: "wall" }, { tags: ["shower", "laundry"], place: "wall" }, { tags: ["vanity"], place: "wall" }, LAMP],
  study: [{ tags: ["desk"], not: ["bed", "school", "telescope"], place: "wall" }, BOOKS, CLOCK, LAMP, BOOKS, { tags: ["statue"], place: "corner" }, RUG],
  library: [BOOKS, { tags: ["reading", "lectern"], not: ["school"], place: "wall" }, BOOKS, LAMP, BOOKS, CLOCK, LAMP, RUG],
  hall: [{ tags: ["bench", "hallway", "coat rack"], not: ["spa", "gym"], place: "wall" }, { tags: ["statue"], place: "corner" }, CHANDELIER, CLOCK, { tags: ["armoury"], place: "wall" }, LAMP, LAMP],
  workshop: [{ tags: ["workshop"], not: ["decor"], place: "wall" }, { tags: ["workshop"], not: ["decor"], place: "wall" }, { tags: ["smelter", "renewable"], place: "corner" }, { tags: ["storage"], not: ["secret", "bookshelf", "cellar"], place: "wall" }, LAMP],
  "games room": [{ tags: ["games room"], not: ["pub", "sport"], place: "middle" }, { tags: ["games room", "pub"], place: "wall" }, { tags: ["games room"], place: "middle" }, MUSIC, LAMP, LAMP],
  "music room": [{ tags: ["music room", "piano"], place: "wall" }, MUSIC, { tags: ["music room"], place: "wall" }, LAMP, LAMP, RUG],
  cellar: [{ tags: ["cellar"], not: ["interior piece"], place: "wall" }, { tags: ["cellar"], place: "wall" }, { tags: ["cellar"], place: "corner" }, { tags: ["cellar"], place: "wall" }, { tags: ["cellar"], place: "corner" }, { tags: ["tap"], place: "wall" }],
  attic: [{ tags: ["attic"], place: "wall" }, { tags: ["dresser", "storage"], not: ["bed", "secret", "cellar"], place: "wall" }, LAMP, BOOKS, RUG],
};

/** A stamp to furnish with. */
export type Offer = { id: string; tags: string[]; piece: Piece };

const suits = ({ tags, not = [] }: Part, offer: Pick<Offer, "tags">) => offer.tags.some((tag) => tags.includes(tag)) && !offer.tags.some((tag) => not.includes(tag));

/** Kinds of room there is enough furniture for. */
export const ideasFor = (offers: Pick<Offer, "tags">[]): string[] => Object.keys(IDEAS).filter((kind) => offers.some((offer) => suits(IDEAS[kind][0], offer)));

/** The most of the open floor that furniture takes up, and one piece of it. */
const COVERS = 0.42;
const ONE_COVERS = 0.3;
const MOST_PIECES = 10;
/** From this height on, this much of its back is against a wall. */
const TALL = 3;
const LEAST_BACK = 0.6;
/** How much chance has a say in where a piece goes, next to a back against the wall at 4. */
const CHANCE = 1.4;

export type Empty = {
  plan: FloorPlan;
  volume: SchematicVolume;
  room: { cells: number[]; doorsteps: number[] };
  isFull: (state: string) => boolean;
  /** What is to stay as it is. */
  others: { at: Placed; piece: Piece }[];
};

/**
 * Furniture to make a room one of a kind, or null when its main piece has no place in it. Only spots without a warning
 * are used. Parts the room has already, among what is to stay, are left out. With `mainOnly` it stops after the main one.
 */
export function furnishRoom(kind: string, { plan, volume, room, isFull, others }: Empty, offers: Offer[], random: () => number = Math.random, mainOnly = false): Placed[] | null {
  const parts = IDEAS[kind]?.slice(0, mainOnly ? 1 : undefined);
  const { width, length } = volume;
  if (!parts) return null;
  const mine = new Set(room.cells);
  const open = room.cells.filter((cell) => plan.level[cell]).length;
  const most = Math.min(MOST_PIECES, 3 + Math.floor(open / 14));
  const windows = windowsOf(plan, width);
  const mean = (of: (cell: number) => number) => room.cells.reduce((sum, cell) => sum + of(cell), 0) / room.cells.length + 0.5;
  const [midX, midZ] = [mean((cell) => cell % width), mean((cell) => Math.floor(cell / width))];

  const byId = new Map(offers.map((offer) => [offer.id, offer]));
  const here = others.filter(({ at, piece }) => columnsOf(piece, at.x, at.z, width).some((cell) => mine.has(cell)));
  const had: Pick<Offer, "tags">[] = here.flatMap(({ at }) => byId.get(at.stamp) ?? []);
  // Of what houses come with, beds are what one has enough of.
  const beds = new Set(volume.palette.flatMap((state, i) => (baseName(state).endsWith("_bed") ? [i] : [])));
  if (beds.size && room.cells.some((cell) => [0, 1].some((up) => beds.has(volume.blocks[idxXyz(cell % width, plan.base + up, Math.floor(cell / width), width, length)])))) had.push({ tags: ["bed"] });
  const put: { at: Placed; piece: Piece }[] = [];
  let covered = 0;
  let main: [number, number] | null = null;

  for (const [number, part] of parts.entries()) {
    if (put.length >= most) break;
    const already = had.findIndex((offer) => suits(part, offer));
    if (already >= 0) {
      had.splice(already, 1);
      continue;
    }
    const all = [...others, ...put];
    const now = { plan: furnishedPlan(plan, all, width), volume: furnish(volume, all), room, isFull };
    const [fit, rules] = [fitter(now), roomRules(now, all)];
    const clear = Uint8Array.from(now.plan.level, (level) => (level ? 1 : 0));
    const used = new Set(put.map(({ at }) => at.stamp));
    // A lamp may have a twin, so two of them look meant.
    const twin = part === LAMP ? put.find(({ at }) => suits(LAMP, byId.get(at.stamp)!)) : undefined;
    const choice = shuffled(offers.filter((offer) => (twin ? offer.id === twin.at.stamp : suits(part, offer) && !used.has(offer.id))), random);
    let found: { at: Placed; piece: Piece } | null = null;
    // Something tall looks lost away from the walls; only the main piece may stand there, when none has a place at one.
    const ways = choice.map((offer) => ({ ...offer, freely: false })).concat(number ? [] : choice.map((offer) => ({ ...offer, freely: true })));
    for (const { id, piece, freely } of ways) {
      const size = columnsOf(piece, 0, 0, piece.width, 2).length;
      if (number ? covered + size > open * COVERS || size > open * ONE_COVERS : size > open * COVERS) continue;
      const spot = spotFor(piece, part.place, freely);
      if (!spot) continue;
      found = { at: { stamp: id, ...spot.at }, piece: spot.piece };
      covered += size;
      break;
    }
    if (!found) {
      if (!number) return null;
      continue;
    }
    put.push(found);
    main ??= [found.at.x + found.piece.width / 2, found.at.z + found.piece.length / 2];

    /** The best spot in the room without anything to say against it. */
    function spotFor(piece: Piece, place: Place, freely: boolean): { at: Omit<Placed, "stamp">; piece: Piece } | null {
      let spots: { at: Omit<Placed, "stamp">; piece: Piece; score: number; back: number }[] = [];
      for (const turn of [0, 1, 2, 3]) {
        const turned = turnPiece(piece, turn);
        for (let z = 0; z + turned.length <= length; z++) for (let x = 0; x + turned.width <= width; x++) {
          if (!mine.has((z + (turned.length >> 1)) * width + x + (turned.width >> 1))) continue;
          const { problem, warning, y } = fit(turned, x, z);
          if (problem || warning) continue;
          spots.push({ at: { x, y, z, turn }, piece: turned, back: backing(turned, turn, x, z, plan.room, width), score: worth(turned, turn, x, z, place) + random() * CHANCE });
        }
      }
      if (place === "wall" && piece.height >= TALL && !freely) spots = spots.filter(({ back }) => back >= LEAST_BACK);
      spots.sort((a, b) => b.score - a.score);
      return spots.find(({ at, piece: turned }) => !rules(turned, at.x, at.y, at.z)) ?? null;
    }

    function worth(piece: Piece, turn: number, x: number, z: number, place: Place): number {
      const back = backing(piece, turn, x, z, plan.room, width);
      const touching = [0, 1, 2, 3].reduce((sum, side) => sum + backing(piece, side, x, z, plan.room, width), 0);
      const [cx, cz] = [x + piece.width / 2, z + piece.length / 2];
      const fromMiddle = Math.hypot(cx - midX, cz - midZ);
      const fromMain = main ? Math.hypot(cx - main[0], cz - main[1]) : 0;
      const front = backing(piece, turn + 2, x, z, clear, width);
      const shades = piece.height > 1 && !piece.hangs ? shaded(piece, x, z) : 0;
      // In a large hall the rest gathers round the main piece.
      const close = -0.12 * Math.max(0, fromMain - 5);
      if (place === "middle" && !piece.backed) return close - 0.5 * fromMiddle - 2 * [0, 1, 2, 3].reduce((sum, side) => sum + backing(piece, side, x, z, clear, width), 0);
      if (place === "corner" && !piece.backed) return close + 2 * touching - shades;
      // Stamps are built with their front to the south, so they have a back even when it is not much to look at.
      return close + 4 * back + 0.4 * touching - 2.5 * front - 1.5 * shades - 0.05 * fromMiddle;
    }

    /** How many windows something tall would stand before. */
    function shaded(piece: Piece, x: number, z: number): number {
      const before = new Set<number>();
      for (const block of piece.blocks) if (block.y >= 1) {
        const cell = (z + block.z) * width + x + block.x;
        for (const next of [cell - 1, cell + 1, cell - width, cell + width]) if (windows.has(next)) before.add(next);
      }
      return Math.min(2, before.size);
    }
  }
  return put.map(({ at }) => ({ ...at, idea: kind }));
}

/** Places in the walls that are windows. */
function windowsOf({ openings }: FloorPlan, width: number): Set<number> {
  return new Set(openings.filter(({ kind }) => kind === "window").flatMap(({ along, across, from, to }) => Array.from({ length: to - from + 1 }, (_, i) => (along === "x" ? across * width + from + i : (from + i) * width + across))));
}

function shuffled<T>(list: T[], random: () => number): T[] {
  return list.map((each) => ({ each, by: random() })).sort((a, b) => a.by - b.by).map(({ each }) => each);
}
