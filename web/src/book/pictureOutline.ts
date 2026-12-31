/**
 * A white line around the build in a library picture, so it stands out from the sky. The pictures are drawn on one flat
 * blue (SKY in tools/render_ingame_preview.py), so whatever differs from it is the build, and an SVG filter can trace
 * it without drawing any picture again. The picture is laid on that blue first: one still loading is then sky, not build.
 * styles.css picks the width for the size of the tile (.outlined).
 * The filters come in every colour a background can have (backdrops.ts).
 */
import { BACKDROPS } from "./backdrops";

const SKY = "rgb(120,166,255)";
const WIDTHS = [1, 2, 3];

function filterSvg(width: number, color: string, rgb: string): string {
  return `<filter id="picture-outline-${width}${color === "sky" ? "" : `-${color}`}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
    <feFlood flood-color="${SKY}" result="sky"/>
    <feMerge result="whole"><feMergeNode in="sky"/><feMergeNode in="SourceGraphic"/></feMerge>
    <feBlend in="whole" in2="sky" mode="difference"/>
    <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  6 6 6 0 -0.6" result="build"/>
    <feMorphology in="build" operator="dilate" radius="${width}" result="wider"/>
    <feFlood flood-color="#fff"/>
    <feComposite in2="wider" operator="in" result="line"/>
    <feComposite in="SourceGraphic" in2="build" operator="in" result="picture"/>
    <feFlood flood-color="rgb(${rgb})" result="behind"/>
    <feMerge><feMergeNode in="behind"/><feMergeNode in="line"/><feMergeNode in="picture"/></feMerge>
  </filter>`;
}

/** The build and its line alone, without the sky, for a picture on the move (viewer/flight.ts). */
const cutout = `<filter id="picture-cutout" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
    <feFlood flood-color="${SKY}" result="sky"/>
    <feMerge result="whole"><feMergeNode in="sky"/><feMergeNode in="SourceGraphic"/></feMerge>
    <feBlend in="whole" in2="sky" mode="difference"/>
    <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  6 6 6 0 -0.6" result="build"/>
    <feMorphology in="build" operator="dilate" radius="2" result="wider"/>
    <feFlood flood-color="#fff"/>
    <feComposite in2="wider" operator="in" result="line"/>
    <feComposite in="SourceGraphic" in2="build" operator="in" result="picture"/>
    <feMerge><feMergeNode in="line"/><feMergeNode in="picture"/></feMerge>
  </filter>`;

/** The class of a picture that gets the line: a drawn one. A photo has a real sky, which cannot be told from the build. */
export const outlineOf = (stamp: { photos?: unknown }) => (stamp.photos ? "" : "traced");

/** Put the filters in the page, once. */
export function mountPictureOutlines(): void {
  if (document.getElementById("picture-outlines")) return;
  document.body.insertAdjacentHTML(
    "beforeend",
    `<svg id="picture-outlines" width="0" height="0" style="position:absolute" aria-hidden="true">${BACKDROPS.flatMap(({ id, rgb }) => WIDTHS.map((width) => filterSvg(width, id, rgb))).join("")}${cutout}</svg>`,
  );
}
