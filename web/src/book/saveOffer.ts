/** How the open stamp differs from its file, and what saving it as a new stamp would keep. */
export type StampChanges = {
  stampId: string;
  stampName: string;
  /** Names of the blocks shown in place of the build's own, one for each kind swapped. */
  swappedTo: string[];
  /** Names of the blocks with others mixed into them. */
  textured: string[];
  /** How many blocks are set differently, like a gate closed, and what that comes to in words. */
  settings: { count: number; words: string[] };
  /** How many pieces of furniture were put in. */
  furniture: number;
  /** The name of the floor plan shown, in a house with several. */
  plan?: string | null;
  /** The layers shown while others are hidden, e.g. "Y 9–45"; null when every layer shows. */
  layers: string | null;
  /** Whether the layers shown hold any block. */
  layersHoldBlocks: boolean;
  /** Whether some kinds of block are hidden; those are saved all the same. */
  kindsHidden: boolean;
  /** Whether a swap or setting could change how a circuit works, so the copy leaves its tests out. */
  testsLost: boolean;
};

/** Hidden layers when saving: always left out ("cut"), up to the person ("ask"), or never ("keep"). */
export type LayerChoice = "cut" | "ask" | "keep";

/** With nothing swapped, keeping hidden layers would only copy the stamp, so there is no choice to offer. */
export function layerChoice(changes: StampChanges): LayerChoice {
  if (!changes.layers || !changes.layersHoldBlocks) return "keep";
  return blocksChanged(changes) ? "ask" : "cut";
}

const blocksChanged = (changes: StampChanges) => changes.swappedTo.length + changes.textured.length + changes.settings.count + changes.furniture > 0;

export function hasChanges(changes: StampChanges): boolean {
  return blocksChanged(changes) || changes.layers !== null;
}

/** Why there is nothing to save, or "". */
export function saveProblem(changes: StampChanges): string {
  return changes.layers && !changes.layersHoldBlocks && !blocksChanged(changes) ? "No blocks in these layers, so nothing to save." : "";
}

/** For example "1 kind of block swapped · layers Y 9–45 shown". */
export function changesText({ swappedTo, textured, settings, furniture, layers }: StampChanges): string {
  const count = swappedTo.length;
  const text = [count ? `${count} ${count === 1 ? "kind" : "kinds"} of block swapped` : "", textured.length ? `${textured.join(", ")} textured` : "", settings.count ? `${settings.count} ${settings.count === 1 ? "block" : "blocks"} set differently` : "", furniture ? `${furniture} ${furniture === 1 ? "piece" : "pieces"} of furniture` : "", layers ? (/\d/.test(layers) ? `layers ${layers} shown` : "no layers shown") : ""].filter(Boolean).join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function suggestedName(changes: StampChanges, cut: boolean): string {
  const { words } = changes.settings;
  const parts = [...new Set(changes.swappedTo), ...changes.textured.map((name) => `textured ${name}`), ...(words.length > 2 ? ["other settings"] : words), ...(changes.furniture ? [changes.plan ?? "furnished"] : []), ...(cut && changes.layers ? [`layers ${changes.layers}`] : [])];
  return parts.length ? `${changes.stampName} (${parts.join(", ")})` : changes.stampName;
}

/** What to know before saving, shown under the name. */
export function saveNote(changes: StampChanges, cut: boolean): string {
  return [
    cut ? "Saves only the layers shown. Hidden layers between them stay empty." : "",
    changes.layers && !cut ? (changes.layersHoldBlocks ? "Saves every layer, hidden ones too." : "The layers shown have no blocks in them, so every layer is saved.") : "",
    changes.testsLost ? "Circuit tests are left out, since these changes could affect how it works." : "",
    changes.kindsHidden ? "Kinds of block you have hidden are still saved." : "",
  ]
    .filter(Boolean)
    .join(" ");
}
