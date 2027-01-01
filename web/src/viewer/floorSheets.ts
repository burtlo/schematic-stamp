/** Plans of all floors of a house laid out on one sheet of paper: in which rows and columns, and how large it all is. */

/** Between two plans, in blocks: beside each other, and below each other, where the name of the lower one goes. */
const GAP = { across: 3, down: 4.5 };
/** Above the top row, for its names. */
export const TITLE = 3.6;
/** How much of the view the paper may take: bars lie over the rest. */
const USED = { across: 0.95, down: 0.8 };

export type SheetGrid = {
  columns: number;
  /** All plans with their names, in blocks as seen on the screen. */
  across: number;
  down: number;
  /** From the middle of the first plan to the middle of another: to the right, and down. */
  place: (floor: number) => [number, number];
};

/** How high a view of this shape has to be, in blocks, to show a paper of this size. */
export const viewFor = (across: number, down: number, aspect: number): number => Math.max(down / USED.down, across / USED.across / aspect);

/** The lowest floor first, and as many beside each other as makes them largest in a view of this shape. */
export function sheetGrid(floors: number, house: { across: number; down: number }, below: number, aspect: number): SheetGrid {
  const size = (columns: number) => {
    const rows = Math.ceil(floors / columns);
    return { across: columns * house.across + (columns - 1) * GAP.across, down: TITLE + rows * house.down + (rows - 1) * GAP.down };
  };
  const needs = (columns: number) => viewFor(size(columns).across, size(columns).down + below, aspect);
  let columns = floors;
  for (let fewer = floors - 1; fewer > 0; fewer--) if (needs(fewer) < needs(columns) - 1e-6) columns = fewer;
  return {
    columns,
    ...size(columns),
    place: (floor) => [(floor % columns) * (house.across + GAP.across), Math.floor(floor / columns) * (house.down + GAP.down)],
  };
}
