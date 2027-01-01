/** Putting furniture in a house: what fits the room chosen on a plan, the piece in hand, and those already there. */
import type { FurnishInfo, FurnishTile } from "./book/furnishPanel";
import type { Stamp } from "./book/stampBook";
import { buildSchematicMesh, type McAssets, type MeshArrays } from "./schem/meshBuild";
import type { SchematicVolume } from "./schem/parseSchem";
import { turnedPlace } from "./schem/turnState";
import { loadModels } from "./viewer/blockModels";
import type { FloorPlan } from "./viewer/floors";
import { bestSpot, columnsOf, coveredItems, fitsSomewhere, fitter, furnish, furnishedPlan, liftPiece, pieceItems, readFurniture, turnPiece, worstOf, writeFurniture, type Piece, type Placed, type Spot } from "./viewer/furniture";
import { roomRules } from "./viewer/placement";
import { furnishRoom, ideasFor } from "./viewer/roomIdeas";
import { loadVolume } from "./viewer/schematicMesh";
import type { RoomFacts } from "./viewer/rooms";

/** The floor being furnished. `bare` is the house without furniture put in it, `plan` its floor without any. */
export type FurnishScene = { key: string; plan: FloorPlan; bare: SchematicVolume; rooms: RoomFacts[]; names: string[]; selected: number };

/** Places on a plan to mark, by z * width + x. */
export type PieceMark = { columns: number[]; kind: "fits" | "careful" | "problem" | "chosen" | "pointed" };
export type Ghost = { mesh: MeshArrays; x: number; y: number; z: number };

/** One piece as sent to be saved: `offset` takes a place in its stamp, once that is turned, to the house. */
export type PutPiece = { category: string; id: string; turn: number; offset: [number, number, number]; blocks: { state: string; cells: number[] }[] };

type Deps = {
  stamps: Stamp[];
  scene: () => FurnishScene | null;
  assets: () => McAssets | null;
  isPlain: (state: string) => boolean;
  show: (marks: PieceMark[], ghost: Ghost | null) => void;
  panel: (info: FurnishInfo) => void;
  /** Say something over the plan, with what can be done to the piece chosen. */
  tip: (text: string, chosen: boolean) => void;
  pickRoom: (room: number) => void;
  /** Draw the house again, with the furniture as it is now. */
  redraw: () => Promise<void>;
};

const KINDS = ["bedroom", "kitchen", "living room", "dining room", "bathroom", "study", "library", "hall", "workshop", "games room", "music room", "cellar", "attic"];
const ANY = "any room";
const ALL_TURNS = [0, 1, 2, 3];
/** How many ways to furnish a room are tried to find a new one. */
const TRIES = 5;

const isFurniture = ({ category, tags = [] }: Stamp) => category !== "redstone" && (tags.includes("interior piece") || tags.includes("interior set"));
/** Furniture made for a room first, then whole corners of one, then barrels and the like. */
const groupOf = ({ tags = [], steps }: Stamp): FurnishTile["group"] => (tags.includes("interior set") ? "sets" : tags.includes("furniture") || steps ? "furniture" : "more");

export type Furnishing = ReturnType<typeof createFurnishing>;

export function createFurnishing({ stamps: listed, scene, assets, isPlain, show, panel, tip, pickRoom, redraw }: Deps) {
  // What a piece is for is among its words, or its tags if nobody sorted them.
  const stamps = listed.map((stamp) => (stamp.words ? { ...stamp, tags: [...(stamp.tags ?? []), ...stamp.words] } : stamp));
  const offered = stamps.filter(isFurniture).sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(stamps.map((stamp) => [stamp.id, stamp]));
  const kinds = KINDS.filter((kind) => offered.some(({ tags }) => tags?.includes(kind)));
  const furniture = readFurniture();
  /** Taken away by Undo all, to put back while the page is open. */
  const cleared = new Map<string, Placed[]>();
  const pieces = new Map<string, Piece | null>();
  const loading = new Map<string, Promise<Piece | null>>();
  let everyLoaded = false;
  let isOpen = false;
  /** The piece in hand. `from` is where it stood, if it did. */
  let hand: { stamp: string; piece: Piece; turn: number; byHand: boolean; from: Placed | null; place: number | null; spot: Spot | null } | null = null;
  let chosen: Placed | null = null;
  let pointed: Placed | null = null;
  /** The kind of furniture asked for in a room; without one its name decides. */
  let kind: { room: string; value: string } | null = null;
  const fits = new Map<string, boolean>();
  let fitsFor = "";
  /** What fitted before the furniture changed, shown until it is worked out again. */
  let stale = false;
  let run = 0;

  function pieceOf(id: string): Promise<Piece | null> {
    let found = loading.get(id);
    if (!found) {
      const stamp = byId.get(id);
      found = (stamp ? loadVolume(stamp.schem).then((volume) => liftPiece(volume, isPlain)) : Promise.resolve(null)).then(
        (piece) => (pieces.set(id, piece), piece),
        (error: unknown) => {
          console.warn(error);
          // Asked for again the next time.
          loading.delete(id);
          return null;
        },
      );
      loading.set(id, found);
    }
    return found;
  }

  const NONE: Placed[] = [];
  const listOf = (key: string) => furniture.get(key) ?? NONE;
  const known = (list: Placed[]) => list.flatMap((at) => {
    const piece = pieces.get(at.stamp);
    return piece ? [{ at, piece: turnPiece(piece, at.turn) }] : [];
  });
  const nameOf = (id: string) => byId.get(id)?.name ?? id;

  /** The ideas a room had before the one it has now, until something else is changed. */
  const past = new Map<string, Placed[][]>();
  let ideas: string[] = [];
  let ideaSaid = { room: "", text: "" };

  function change(key: string, list: Placed[], byIdea = false): void {
    if (!byIdea) past.clear();
    ideaSaid = { room: "", text: "" };
    if (list.length) furniture.set(key, list);
    else furniture.delete(key);
    writeFurniture(furniture);
    stale = true;
    troubled = null;
  }

  /** What a piece has to fit in with: all but the one in hand, or but `without`. */
  function setting(here: FurnishScene, room = here.selected, without: Placed | null = null) {
    const others = known(listOf(here.key).filter((at) => at !== without));
    const { width } = here.bare;
    return { plan: furnishedPlan(here.plan, others, width), volume: furnish(here.bare, others), room: here.rooms[room], isFull: isPlain, others };
  }

  /** The room last aimed in, as the pointer stays in one for a while. */
  let aimed: { bare: SchematicVolume; plan: FloorPlan; list: Placed[]; room: RoomFacts; fit: ReturnType<typeof fitter>; rules: ReturnType<typeof roomRules> } | null = null;
  function tries(here: FurnishScene, room: number) {
    const list = listOf(here.key);
    const facts = here.rooms[room];
    if (!aimed || aimed.bare !== here.bare || aimed.plan !== here.plan || aimed.room !== facts || aimed.list !== list) {
      const all = setting(here, room);
      aimed = { bare: here.bare, plan: here.plan, list, room: facts, fit: fitter(all), rules: roomRules(all, all.others) };
    }
    return aimed;
  }

  /** What is awkward about each piece on the floor where it stands now. */
  let troubled: { bare: SchematicVolume; plan: FloorPlan; known: number; of: Map<Placed, string> } | null = null;
  function troubles(here: FurnishScene): Map<Placed, string> {
    const list = onFloor(here);
    const read = known(list).length;
    if (troubled?.bare === here.bare && troubled.plan === here.plan && troubled.known === read) return troubled.of;
    const of = new Map<Placed, string>();
    for (const at of list) {
      const piece = pieces.get(at.stamp);
      const own = new Set(columns(here, at));
      const room = here.rooms.findIndex(({ cells }) => cells.some((cell) => own.has(cell)));
      if (!piece || room < 0) continue;
      const turned = turnPiece(piece, at.turn);
      const all = setting(here, room, at);
      const said = worstOf(fitter(all)(turned, at.x, at.z).warning, roomRules(all, all.others)(turned, at.x, at.y, at.z));
      if (said) of.set(at, said);
    }
    troubled = { bare: here.bare, plan: here.plan, known: read, of };
    return of;
  }

  const roomAt = (here: FurnishScene, place: number) => here.rooms.findIndex(({ cells }) => cells.includes(place));
  const columns = (here: FurnishScene, at: Placed) => {
    const piece = pieces.get(at.stamp);
    return piece ? columnsOf(turnPiece(piece, at.turn), at.x, at.z, here.bare.width) : [];
  };
  const onFloor = (here: FurnishScene) => listOf(here.key).filter(({ y }) => y < here.plan.top && y + 1 >= here.plan.base);
  const pieceAt = (here: FurnishScene, place: number) => onFloor(here).filter((at) => columns(here, at).includes(place)).pop() ?? null;

  let ghostOf = "";
  let ghostMesh: MeshArrays | null = null;
  function ghost(piece: Piece, id: string, turn: number): MeshArrays | null {
    const ready = assets();
    if (!ready) return null;
    const key = `${id} ${turn}`;
    if (key !== ghostOf) {
      ghostOf = key;
      // One layer below for what is sunk in the floor, which is not shown.
      const { width, height, length } = piece;
      const alone = furnish({ width, height, length, blocks: new Uint16Array(width * height * length), palette: ["minecraft:air"] }, [{ at: { stamp: id, x: 0, y: 0, z: 0, turn: 0 }, piece }]);
      ghostMesh = buildSchematicMesh(width, height, length, alone.blocks, alone.palette, ready, undefined, alone.stands);
    }
    return ghostMesh;
  }

  function draw(): void {
    const here = isOpen ? scene() : null;
    if (!here) return show([], null);
    const marks: PieceMark[] = [];
    let shown: Ghost | null = null;
    if (hand?.spot) {
      const { spot, stamp } = hand;
      const piece = turnPiece(hand.piece, spot.turn);
      const { width, length } = here.bare;
      const inside = columnsOf(piece, 0, 0, piece.width).flatMap((column) => {
        const [x, z] = [spot.x + (column % piece.width), spot.z + Math.floor(column / piece.width)];
        return x < 0 || z < 0 || x >= width || z >= length ? [] : [z * width + x];
      });
      marks.push({ columns: inside, kind: spot.problem ? "problem" : spot.warning ? "careful" : "fits" });
      const mesh = ghost(piece, stamp, spot.turn);
      if (mesh) shown = { mesh, x: spot.x, y: spot.y, z: spot.z };
    } else if (!hand) {
      for (const at of troubles(here).keys()) if (at !== chosen && at !== pointed) marks.push({ columns: columns(here, at), kind: "careful" });
      if (pointed && pointed !== chosen) marks.push({ columns: columns(here, pointed), kind: "pointed" });
      if (chosen) marks.push({ columns: columns(here, chosen), kind: "chosen" });
    }
    show(marks, shown);
    tip(words(here), !hand && chosen !== null);
  }

  function words(here: FurnishScene): string {
    if (!hand) {
      const said = chosen && troubles(here).get(chosen);
      return chosen ? nameOf(chosen.stamp) + (said ? `: ${said.charAt(0).toLowerCase()}${said.slice(1)}` : "") : "";
    }
    if (!hand.spot) return `Point at the plan to place ${nameOf(hand.stamp)}.`;
    if (hand.spot.problem) return hand.spot.problem;
    return hand.spot.warning ? `${hand.spot.warning}. Click to put it here anyway.` : "Click to put it here. R turns it, Esc puts it away.";
  }

  const roomKeyOf = (here: FurnishScene) => `${here.key} ${here.plan.base} ${here.selected}`;
  /** What the idea of the chosen room put there; a piece turned or moved since is one's own. */
  function ofIdea(here: FurnishScene): Placed[] {
    const own = new Set(here.rooms[here.selected]?.cells);
    return onFloor(here).filter((at) => at.idea && columns(here, at).some((column) => own.has(column)));
  }

  function offersNow() {
    return offered.flatMap(({ id, tags = [] }) => {
      const piece = pieces.get(id);
      return piece ? [{ id, tags, piece }] : [];
    });
  }

  /** What the chosen room is like without its idea. */
  function emptied(here: FurnishScene) {
    const was = ofIdea(here);
    return { plan: here.plan, volume: here.bare, room: here.rooms[here.selected], isFull: isPlain, others: known(listOf(here.key).filter((at) => !was.includes(at))) };
  }

  /** The ideas there is a place for in the chosen room. */
  let possible: { of: string; ideas: Set<string> } = { of: "", ideas: new Set() };
  function possibleIdeas(here: FurnishScene): Set<string> {
    const room = emptied(here);
    const of = [roomKeyOf(here), room.room?.cells.length, ...room.others.map(({ at }) => `${at.stamp} ${at.x} ${at.y} ${at.z} ${at.turn}`)].join();
    if (possible.of !== of) {
      const offers = offersNow();
      possible = { of, ideas: new Set(room.room ? ideas.filter((idea) => furnishRoom(idea, room, offers, Math.random, true)) : []) };
    }
    return possible.ideas;
  }

  /** Put other furniture in place of what the last idea left in the chosen room. */
  function swapIdea(here: FurnishScene, was: Placed[], now: Placed[]): void {
    chosen = null;
    cleared.delete(here.key);
    change(here.key, [...listOf(here.key).filter((at) => !was.includes(at)), ...now], true);
    void settled();
  }

  /** Furnish the chosen room as some kind, "" to take the idea out again. Asked for the same once more it is another way. */
  function furnishAs(value: string): void {
    const here = isOpen ? scene() : null;
    const room = here?.rooms[here.selected];
    if (!here || !room || !everyLoaded) return;
    if (hand) stop();
    const was = ofIdea(here);
    const key = roomKeyOf(here);
    const keep = () => past.set(key, [...(past.get(key) ?? []), was]);
    if (!value) {
      if (was.length) keep();
      return swapIdea(here, was, []);
    }
    const offers = offersNow();
    const looks = (list: Placed[]) => list.map(({ stamp, x, z, turn }) => `${stamp} ${x} ${z} ${turn}`).sort().join();
    const a = `${/^[aeiou]/.test(value) ? "an" : "a"} ${value}`;
    const empty = emptied(here);
    const before = new Set(was.map(({ stamp }) => stamp));
    // Of a few ways, the one with the most that was not there before.
    const ways = Array.from({ length: TRIES }, () => furnishRoom(value, empty, offers)).filter((way) => way !== null);
    const fresh = (way: Placed[]) => new Set(way.map(({ stamp }) => stamp).filter((stamp) => !before.has(stamp))).size + (looks(way) === looks(was) ? -1 : 0);
    const now = ways.sort((x, y) => fresh(y) - fresh(x))[0] ?? null;
    if (!now?.length || looks(now) === looks(was)) {
      ideaSaid = { room: key, text: now?.length ? "There is no other way to furnish it with what is in your library." : now ? `This room has all that makes ${a} already.` : `There is no good place for ${a} here.` };
      return refresh();
    }
    keep();
    if (kinds.includes(value)) kind = { room: key, value };
    swapIdea(here, was, now);
  }

  function paint(): void {
    const here = isOpen ? scene() : null;
    if (!here) return;
    const room = here.rooms[here.selected];
    const roomKey = roomKeyOf(here);
    const name = here.names[here.selected] ?? "";
    const idea = room ? ofIdea(here)[0]?.idea ?? "" : "";
    const value = kind?.room === roomKey ? kind.value : kinds.find((each) => each === idea) ?? kinds.find((each) => name.toLowerCase().includes(each)) ?? "";
    const asked = value ? offered.filter(({ tags }) => tags?.includes(value) || tags?.includes(ANY)) : offered;
    if (value) asked.sort((a, b) => Number(b.tags!.includes(value)) - Number(a.tags!.includes(value)));
    if (room && everyLoaded && !hand) {
      if (fitsFor !== roomKey || stale) fits.clear();
      fitsFor = roomKey;
      stale = false;
      const all = setting(here);
      const fit = fitter(all);
      for (const { id } of asked) if (!fits.has(id)) fits.set(id, fitsSomewhere(fit, pieces.get(id) ?? null, room.cells, here.bare.width));
    }
    const own = new Set(room?.cells);
    const placed = onFloor(here).filter((at) => columns(here, at).some((column) => own.has(column)));
    panel({
      rooms: here.names,
      selected: here.selected,
      kinds,
      kind: value,
      ready: everyLoaded,
      offered: offered.length > 0,
      // Not one without a piece to lift out of its stamp, or whose stamp could not be read.
      tiles: asked.filter(({ id }) => (everyLoaded ? pieces.get(id) : pieces.get(id) !== null)).map((stamp) => {
        const piece = pieces.get(stamp.id);
        return { id: stamp.id, name: stamp.name, thumb: stamp.thumb ?? stamp.previews[0] ?? "", size: piece ? `${piece.width} × ${piece.length}` : "", group: groupOf(stamp), fits: fits.get(stamp.id) ?? true };
      }),
      hand: hand?.stamp ?? null,
      placed: placed.map((at) => ({ name: nameOf(at.stamp), chosen: at === chosen, warning: troubles(here).get(at) ?? "", index: listOf(here.key).indexOf(at) })),
      cleared: cleared.get(here.key)?.length ?? 0,
      ideas: everyLoaded ? ideas.map((name) => ({ name, fits: possibleIdeas(here).has(name) })) : [],
      idea,
      ideaSaid: ideaSaid.room === roomKey ? ideaSaid.text : "",
      earlier: (past.get(roomKey)?.length ?? 0) > 0,
    });
  }

  function aim(place: number | null): void {
    const here = scene();
    if (!hand || !here) return;
    hand.place = place;
    // It goes in the room pointed at, whichever is chosen.
    const under = place === null ? -1 : roomAt(here, place);
    const room = under < 0 ? here.selected : under;
    if (place === null || !here.rooms[room]) hand.spot = null;
    else {
      const turns = hand.byHand || !hand.piece.backed ? [hand.turn] : ALL_TURNS;
      const { fit, rules } = tries(here, room);
      hand.spot = bestSpot(fit, hand.piece, place, turns, hand.turn, here.plan.room, here.bare.width, rules);
      hand.turn = hand.spot.turn;
    }
    draw();
  }

  /** After the list changed: the house again, with the marks and the panel to go with it. */
  async function settled(): Promise<void> {
    const mine = ++run;
    paint();
    await redraw();
    if (mine === run) refresh();
  }

  async function take(id: string, from: Placed | null = null): Promise<void> {
    const piece = await pieceOf(id);
    const here = isOpen ? scene() : null;
    if (!piece || !here) return;
    if (hand?.stamp === id && !from && !hand.from) return stop();
    if (hand) stop();
    chosen = from;
    hand = { stamp: id, piece, turn: from?.turn ?? 0, byHand: from !== null, from, place: null, spot: null };
    const ready = assets();
    if (ready) await loadModels(ready, ALL_TURNS.flatMap((turn) => { const turned = turnPiece(piece, turn); return [...turned.blocks, ...turned.stands].map(({ state }) => state); }));
    ghostOf = "";
    if (from) {
      change(here.key, listOf(here.key).filter((at) => at !== from));
      void settled();
    } else paint();
    draw();
  }

  /** Put away the piece in hand; one that stood somewhere goes back there. */
  function stop(): void {
    const here = scene();
    const was = hand;
    hand = null;
    if (was?.from && here) {
      change(here.key, [...listOf(here.key), was.from]);
      chosen = was.from;
      void settled();
    }
    refresh();
  }

  function drop(): boolean {
    const here = scene();
    if (!hand?.spot || hand.spot.problem || !here) return false;
    const { x, y, z, turn } = hand.spot;
    const room = hand.place === null ? -1 : roomAt(here, hand.place);
    chosen = { stamp: hand.stamp, x, y, z, turn };
    change(here.key, [...listOf(here.key), chosen]);
    cleared.delete(here.key);
    hand = null;
    if (room >= 0 && room !== here.selected) pickRoom(room);
    void settled();
    return true;
  }

  function refresh(): void {
    draw();
    paint();
  }

  function turn(): boolean {
    const here = isOpen ? scene() : null;
    if (!here) return false;
    if (hand) {
      hand.turn = (hand.turn + 1) & 3;
      hand.byHand = true;
      if (hand.place === null) draw();
      else aim(hand.place);
      return true;
    }
    const piece = chosen && pieces.get(chosen.stamp);
    if (!chosen || !piece) return false;
    const at = chosen;
    const rest = listOf(here.key).filter((each) => each !== at);
    const { width } = here.bare;
    const now = turnPiece(piece, at.turn);
    const middle = (at.z + Math.floor(now.length / 2)) * width + at.x + Math.floor(now.width / 2);
    const own = new Set(columns(here, at));
    const room = here.rooms.findIndex(({ cells }) => cells.some((cell) => own.has(cell)));
    if (room < 0) return false;
    const all = setting(here, room, at);
    const [fit, rules] = [fitter(all), roomRules(all, all.others)];
    for (const by of [1, 2, 3]) {
      const next = (at.turn + by) & 3;
      const spot = bestSpot(fit, piece, middle, [next], next, here.plan.room, width, rules);
      if (spot.problem) continue;
      chosen = { stamp: at.stamp, x: spot.x, y: spot.y, z: spot.z, turn: next };
      change(here.key, [...rest, chosen]);
      void settled();
      return true;
    }
    tip("There is no room to turn it here.", true);
    return true;
  }

  function remove(): boolean {
    const here = isOpen ? scene() : null;
    if (!here || (!chosen && !hand)) return false;
    if (hand) hand = null;
    else change(here.key, listOf(here.key).filter((at) => at !== chosen));
    chosen = null;
    void settled();
    return true;
  }

  return {
    /** Whether the library has any furniture. */
    hasAny: offered.length > 0,
    /** The tab is opened or left, or its floor changed. */
    open(now: boolean): void {
      isOpen = now;
      if (!now) {
        if (hand) stop();
        [chosen, pointed] = [null, null];
        show([], null);
        return tip("", false);
      }
      refresh();
      if (everyLoaded) return;
      void Promise.all(offered.map(({ id }) => pieceOf(id))).then(() => {
        everyLoaded = true;
        ideas = ideasFor(offered.filter(({ id }) => pieces.get(id)).map(({ tags = [] }) => ({ tags })));
        refresh();
      });
    },
    /** Rooms or blocks changed. */
    refresh() {
      const here = scene();
      if (here && chosen && !hand && !listOf(here.key).includes(chosen)) chosen = null;
      refresh();
    },
    isOpen: () => isOpen && scene() !== null,
    inHand: () => hand !== null,
    take,
    drop,
    turn,
    remove,
    aim,
    /** Point at a place on the plan, or none; says whether a piece is there. */
    point(place: number | null): boolean {
      const here = scene();
      if (hand) {
        if (place !== hand.place || !hand.spot) aim(place);
        return true;
      }
      const next = here && place !== null ? pieceAt(here, place) : null;
      if (next !== pointed) {
        pointed = next;
        draw();
      }
      return next !== null;
    },
    /** Choose the piece at a place, or let go of the one chosen; says whether that did anything. */
    choose(place: number | null): boolean {
      const here = scene();
      const next = here && place !== null ? pieceAt(here, place) : null;
      if (next === chosen) return next !== null;
      chosen = next;
      refresh();
      return next !== null;
    },
    chooseNumber(index: number) {
      const here = scene();
      chosen = (here && listOf(here.key)[index]) ?? null;
      refresh();
    },
    /** Take the piece at a place in hand, to move it. */
    lift(place: number | null): Promise<void> {
      const here = scene();
      const at = here && place !== null ? pieceAt(here, place) : null;
      return at ? take(at.stamp, at) : Promise.resolve();
    },
    liftChosen: () => (chosen ? take(chosen.stamp, chosen) : Promise.resolve()),
    isPieceAt: (place: number | null) => {
      const here = scene();
      return here !== null && place !== null && pieceAt(here, place) !== null;
    },
    /** Put the piece away or let go of the one chosen; says whether there was one. */
    escape(): boolean {
      if (!isOpen || (!hand && !chosen)) return false;
      if (hand) stop();
      else {
        chosen = null;
        refresh();
      }
      return true;
    },
    ask(value: string) {
      const here = scene();
      if (here) kind = { room: roomKeyOf(here), value };
      paint();
    },
    /** Everything in a house, once read. */
    async placed(key: string): Promise<{ at: Placed; piece: Piece }[]> {
      const list = listOf(key);
      await Promise.all(list.map(({ stamp }) => pieceOf(stamp)));
      return known(list);
    },
    /** Those read so far: all, once the house was drawn. */
    known: (key: string) => known(listOf(key)),
    count: (key: string) => known(listOf(key)).length,
    /** What the furniture in a house takes to make, less what it took the place of. */
    items(key: string, bare: SchematicVolume): Map<string, number> {
      const here = known(listOf(key));
      const items = pieceItems(here.map(({ piece }) => piece));
      for (const [id, count] of coveredItems(bare, here)) items.set(id, (items.get(id) ?? 0) - count);
      return items;
    },
    /** All of a house's furniture, a piece in hand back where it stood. */
    held(key: string): Placed[] {
      if (hand) stop();
      return listOf(key);
    },
    /** Other furniture in a house, as another plan has it. */
    hold(key: string, list: Placed[]) {
      hand = chosen = pointed = kind = null;
      cleared.delete(key);
      change(key, list);
    },
    clear(key: string) {
      if (!listOf(key).length) return;
      cleared.set(key, listOf(key));
      hand = chosen = null;
      change(key, []);
    },
    furnishAs,
    /** Another way to furnish the chosen room as what it is. */
    shuffle() {
      const here = scene();
      const idea = here && ofIdea(here)[0]?.idea;
      if (idea) furnishAs(idea);
    },
    /** Back to what the room's idea was before. */
    earlier() {
      const here = scene();
      const back = here && past.get(roomKeyOf(here));
      if (!here || !back?.length) return;
      if (hand) stop();
      const list = back.pop()!;
      swapIdea(here, ofIdea(here), list);
    },
    putBack() {
      const here = scene();
      const back = here && cleared.get(here.key);
      if (!back) return;
      cleared.delete(here.key);
      change(here.key, [...listOf(here.key), ...back]);
      void settled();
    },
    /** The house's furniture as the server needs it to save a copy. */
    toSave(key: string): PutPiece[] {
      return listOf(key).flatMap((at) => {
        const stamp = byId.get(at.stamp);
        const piece = pieces.get(at.stamp);
        if (!stamp || !piece) return [];
        const [ox, oy, oz] = piece.origin;
        // Where the stamp's corner goes when the piece is turned, and when the whole stamp is.
        let [mine, whole] = [[ox, oz], [0, 0]];
        let [a, b] = [[piece.width, piece.length], piece.stampSize];
        for (let i = 0; i < at.turn; i++) {
          mine = turnedPlace(mine[0], mine[1], a[1]);
          whole = turnedPlace(whole[0], whole[1], b[1]);
          [a, b] = [[a[1], a[0]], [b[1], b[0]]];
        }
        const states = new Map<string, number[]>();
        for (const { state, from } of turnPiece(piece, at.turn).blocks) states.set(state, [...(states.get(state) ?? []), from]);
        return [{ category: stamp.category, id: stamp.id, turn: at.turn, offset: [at.x + mine[0] - whole[0], at.y + oy, at.z + mine[1] - whole[1]] as [number, number, number], blocks: [...states].map(([state, cells]) => ({ state, cells })) }];
      });
    },
  };
}
