import type { SchematicVolume } from "../schem/parseSchem";

/** Which way the build is cut into layers: by height (Y), east to west (X) or front to back (Z). */
export type SliceAxis = "y" | "x" | "z";

/** In the order of the size beside them, width × height × length. A build opens cut by height. */
export const SLICE_AXES: SliceAxis[] = ["x", "y", "z"];

export type SliceState = {
  axis: SliceAxis;
  /** Layer visibility per axis; `true` means the layer is shown. */
  layers: Record<SliceAxis, boolean[]>;
};

/** Layers shown or hidden so far, kept while switching stamps; may reach past the open one. */
export type SliceMemory = Record<SliceAxis, boolean[]>;

/**
 * The remembered layers cut or stretched to `count`. Layers past the remembered ones follow the top
 * one, so "only 2 and 3" stays only 2 and 3 in a taller build.
 */
export function carriedLayers(memory: readonly boolean[], count: number): boolean[] {
  const beyond = memory.length ? memory[memory.length - 1] : true;
  return Array.from({ length: Math.max(0, count) }, (_, index) => memory[index] ?? beyond);
}

export function createSliceState(
  size: { width: number; height: number; length: number },
  axis: SliceAxis = "y",
  memory: SliceMemory = { y: [], x: [], z: [] },
): SliceState {
  return {
    axis,
    layers: { y: carriedLayers(memory.y, size.height), x: carriedLayers(memory.x, size.width), z: carriedLayers(memory.z, size.length) },
  };
}

/** The memory updated with a stamp's layers; what it knew of higher layers stays. */
export function rememberSlices(memory: SliceMemory, state: SliceState): SliceMemory {
  const merge = (axis: SliceAxis) => [...state.layers[axis], ...memory[axis].slice(state.layers[axis].length)];
  return { y: merge("y"), x: merge("x"), z: merge("z") };
}

export function sliceCount(state: SliceState): number {
  return state.layers[state.axis].length;
}

/** Layers in display order: 0 first, counting up, on every axis. */
export function sliceIndices(state: SliceState): number[] {
  return Array.from({ length: sliceCount(state) }, (_, i) => i);
}

export function sliceLabel(axis: SliceAxis, index: number): string {
  return `${axis.toUpperCase()} ${index}`;
}

/** The axis after this one, for the V hotkey: from Y to Z, then X, as the buttons go round. */
export function nextAxis(axis: SliceAxis): SliceAxis {
  return SLICE_AXES[(SLICE_AXES.indexOf(axis) + 1) % SLICE_AXES.length];
}

export function isSliceVisible(state: SliceState, index: number): boolean {
  return state.layers[state.axis][index] !== false;
}

export function setSliceVisible(state: SliceState, index: number, visible: boolean): boolean {
  const list = state.layers[state.axis];
  if (index < 0 || index >= list.length || list[index] === visible) return false;
  list[index] = visible;
  return true;
}

/** Memory for one layer alone: everything else hidden, layers of taller builds included. */
export function soloLayers(index: number, count: number): boolean[] {
  return [...Array.from({ length: count }, (_, i) => i === index), false];
}

/** Layers of the current axis that are hidden. */
export function hiddenSlices(state: SliceState): number[] {
  return state.layers[state.axis].flatMap((shown, index) => (shown ? [] : [index]));
}

/**
 * Layer visibility during a drag, like selecting text: layers from `from` to `to` take `value`,
 * and every other layer goes back to how it was when the drag began, so overshoot can be walked back.
 */
export function dragRange(start: readonly boolean[], from: number, to: number, value: boolean): boolean[] {
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  return start.map((before, index) => (index >= low && index <= high ? value : before));
}

export function voxelHiddenBySlices(state: SliceState, x: number, y: number, z: number): boolean {
  const index = state.axis === "y" ? y : state.axis === "x" ? x : z;
  return state.layers[state.axis][index] === false;
}

/** The layers of the current axis that are shown, as sent to save them; null when none are hidden. */
export function layersToSave(state: SliceState): { axis: SliceAxis; shown: number[] } | null {
  if (!hiddenSlices(state).length) return null;
  return { axis: state.axis, shown: sliceIndices(state).filter((index) => isSliceVisible(state, index)) };
}

/** Layer numbers with runs joined: [0, 1, 2, 5] is "0–2, 5". */
export function layerRanges(layers: number[]): string {
  const runs: [number, number][] = [];
  for (const layer of layers) {
    const last = runs[runs.length - 1];
    if (last && layer === last[1] + 1) last[1] = layer;
    else runs.push([layer, layer]);
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(", ");
}

/** Whether the layers shown hold any block, whatever kinds of block are hidden. */
export function layersHoldBlocks(state: SliceState, volume: SchematicVolume, isEmpty: (blockState: string) => boolean): boolean {
  const { width, height, length, blocks, palette } = volume;
  const empty = palette.map(isEmpty);
  let cell = 0;
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) if (!empty[blocks[cell++]] && !voxelHiddenBySlices(state, x, y, z)) return true;
    }
  }
  return false;
}
