/** The page the Stamp Book starts from: its panels, empty, before anything is filled in. */
import { icon } from "../icons/icons";
import { blockToolsHtml } from "./blockTools";
import { LIST_SORTS } from "./blockRows";
import { esc, LIBRARY_SIZES, LIBRARY_SORTS } from "./libraryList";

/** A finger points at nothing: it taps. */
export const TOUCH = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;

export const PLAN_INFO_HINT = `<p class="meta">A click on the plan chooses a room. ${TOUCH ? "Tap a row above" : "Point at a row above"} to see its block here, or leave the plan to pick one in the house.</p>`;

export const BLOCK_INFO_HINT = `<p class="meta">${TOUCH ? "Tap a block in the view, or a row above, to see it here and edit how it is set." : "Point at a block in the view, or at a row above. Click a block to keep it here and edit how it is set."}</p>`;

export const swapButton = `<button type="button" class="swap-mode" data-swap-mode aria-pressed="false" title="Swap blocks for others (X)">${icon("swap", 15)}<span>Swap</span></button>`;

export const swapHint = `<p class="meta swap-hint">Click ${icon("swap", 14)} on a block to show another in its place.</p>`;

/** Everything inside the book's root element, with nothing listed yet. */
export function hudHtml(): string {
  return `
    <div class="hud-col hud-col-left">
    <aside class="hud-library" aria-label="Stamps">
      <div class="hud-library-head">
        <div class="hud-nav">
          <button type="button" class="hud-home" id="hud-home" title="All stamps (Backspace)" aria-label="All stamps">${icon("bookOpen", 18)}</button>
          <h2><button type="button" class="hud-place" id="hud-library-title" title="Tags, Favorites and collections" aria-haspopup="dialog"></button></h2>
          <span class="hud-nav-count" id="hud-library-count"></span>
        </div>
        <input id="hud-search" type="search" placeholder="Search stamps or blocks" title="Type tag: for a tag or has: for a block" autocomplete="off">
        <div class="hud-block-filter" id="hud-block-filter" hidden></div>
        <div class="hud-library-tools has-sort">
          <span class="hud-layout" role="group" aria-label="Show as">
            <button type="button" data-layout="grid" title="Show as pictures (B switches)" aria-label="Pictures">${icon("grid", 15)}<b>Pictures</b></button>
            <button type="button" data-layout="list" title="Show as a list with names (B switches)" aria-label="List">${icon("rows", 15)}<b>List</b></button>
          </span>
          <select id="hud-sort" class="hud-sort" aria-label="Sort stamps" title="Sort by: Smallest/Largest = ground area the build covers; types = different blocks it uses">
            ${LIBRARY_SORTS.map((option) => `<option value="${option.value}">${esc(option.label)}</option>`).join("")}
          </select>
          <button type="button" class="backdrop-button" id="hud-backdrop"><i class="backdrop-chip"></i></button>
        </div>
        <div class="hud-place-tools" id="hud-place-tools" hidden></div>
      </div>
      <div class="hud-library-scroll">
        <div id="hud-library-grid" class="hud-library-grid"></div>
      </div>
      <button type="button" class="hud-pull" id="hud-pull" title="Pull out into the gallery (O)" aria-label="Open the gallery" tabindex="-1"></button>
      <div class="hud-library-foot" id="hud-library-foot">
        <span class="hud-size" role="group" aria-label="Size of the stamps">
          <button type="button" data-size-step="-1" title="Smaller" aria-label="Smaller">${icon("grid", 12)}</button>
          <input type="range" id="hud-size" min="0" max="${LIBRARY_SIZES.grid.length - 1}" step="1" title="Size of the stamps" aria-label="Size">
          <button type="button" data-size-step="1" title="Larger" aria-label="Larger">${icon("grid", 19)}</button>
        </span>
        <button type="button" class="hud-share-toggle hud-book-open" id="hud-book-open" title="Open the gallery (O)" aria-label="Open the gallery">${icon("maximize", 15)}</button>
        <button type="button" class="hud-share-toggle" id="hud-share-toggle" title="Share stamps: pick some to download as a pack, with their licences" aria-label="Share stamps" aria-pressed="false">${icon("share", 16)}</button>
      </div>
      <div class="hud-share-bar" id="hud-share-bar" hidden>
        <div class="hud-share-line">
          <span class="hud-share-count" id="hud-share-count"></span>
          <button type="button" class="link" id="hud-share-all"></button>
        </div>
        <div class="hud-share-mix" id="hud-share-mix"></div>
        <div class="hud-share-actions">
          <button type="button" id="hud-share-clear" title="Leave Share and clear the picks (Esc)">Cancel</button>
          <button type="button" class="primary" id="hud-share-go">Share</button>
        </div>
      </div>
    </aside>
    <aside class="hud-side hud-palettes" id="hud-palettes" aria-label="Palettes" hidden>
      <h2 class="hud-side-head">Palettes</h2>
      <div class="design-ui design-scroll"><section id="hud-build-palettes" aria-label="This build's palettes" hidden></section><div class="design-picks"></div></div>
    </aside>
    <div class="hud-corner" role="group" aria-label="App"></div>
    </div>
    <div class="hud-col hud-col-right">
    <aside class="hud-materials" id="hud-materials" hidden aria-label="Stamp lists">
      <div class="hud-materials-head">
        <h2 id="hud-materials-title"></h2>
        <div class="stamp-about">
          <div class="about-row">
            <p class="about-line"><span class="meta credit" id="hud-materials-credit" hidden></span><button type="button" id="hud-describe" hidden>Add a description</button></p>
            <p class="save-line" id="hud-changes"></p>
            <div id="hud-description" hidden></div>
            <div class="about-tags" id="hud-about-tags" role="group" aria-label="Tags" hidden></div>
          </div>
          <p class="meta in-collections" id="hud-in-collections" hidden></p>
          <dl class="stamp-facts" id="hud-facts" hidden></dl>
        </div>
        <span class="head-actions">
          <button type="button" class="star" id="hud-save-undo" aria-label="Undo all" disabled>${icon("undo", 20)}</button>
          <button type="button" class="star save-as" id="hud-save-new" aria-label="Save as" aria-expanded="false" aria-controls="hud-save" disabled>${icon("save", 20)}</button>
          <button type="button" class="star keep" id="hud-keep"></button>
          <button type="button" class="star" id="hud-game" title="Minecraft: put it in the game, or take photos" aria-label="Minecraft" aria-haspopup="dialog" aria-expanded="false" hidden>${icon("cube", 18)}</button>
        </span>
      </div>
      <div class="hud-stage">
      <div class="hud-lists">
      <section class="hud-floors" id="hud-floors" aria-label="Floors" hidden></section>
      <div class="list-tabs" role="tablist" aria-label="List">
        <button type="button" role="tab" data-list="visibility">Visibility<span class="tab-off" hidden></span></button>
        <button type="button" role="tab" data-list="design" title="Mix other blocks into one, in a pattern (L switches tabs)">Design</button>
        <button type="button" role="tab" data-list="settings">Block setup</button>
        <button type="button" role="tab" data-list="shopping" title="Everything to gather before you build (L switches tabs)">List</button>
        <button type="button" role="tab" data-list="rooms" title="The rooms on this floor: name them, and see what fits (L switches tabs)">Rooms</button>
        <button type="button" role="tab" data-list="furnish" title="Put furniture in the rooms (L switches tabs)">Furnish</button>
      </div>
      <div class="gather-as floor-scope" id="hud-floor-scope" role="group" aria-label="What to change and count" hidden>
        <button type="button" data-scope="floor">This floor</button>
        <button type="button" data-scope="house" title="Every floor, the walls and the roof">Whole house</button>
      </div>
      <div class="hud-plans" id="hud-plans" hidden></div>
      <div id="hud-steps" hidden></div>
      <div class="list-tools" id="hud-list-tools"></div>
      <div class="hud-visibility" id="hud-visibility">
        <section class="hud-blocks" aria-label="Blocks">
          <h3><span class="hud-slices-title">Blocks <small id="hud-block-count" title="Blocks and items in all"></small></span>
            ${swapButton}
            <button type="button" class="hud-slice-all" id="hud-blocks-all" title="Show every kind of block again">All</button>
          </h3>
          ${swapHint}
          <p class="meta" id="hud-hidden-elsewhere" hidden></p>
          ${blockToolsHtml()}
          <ol id="hud-visible-list"></ol>
        </section>
      </div>
      <section class="hud-list" id="hud-list" aria-label="List" hidden>
      <div class="list-head" id="hud-list-head">
        <h3><span class="hud-slices-title">Blocks</span>
          <span class="gather-as" role="group" aria-label="List" hidden>
            <button type="button" data-gather="blocks" title="The blocks to build with">Blocks</button>
            <button type="button" data-gather="raw" title="What to collect to make them: logs, sand, iron ingots">Raw resources</button>
          </span>
          ${swapButton}</h3>
        ${swapHint}
        <p class="meta gather-note" hidden></p>
        ${blockToolsHtml(`<select id="hud-list-sort" aria-label="Sort the list" title="Sort the list">${LIST_SORTS.map((option) => `<option value="${option.value}">${option.label}</option>`).join("")}</select>`)}
      </div>
      <ol id="hud-materials-list"></ol>
      </section>
      <ol id="hud-settings-list" data-motion="settings" hidden></ol>
      <div class="hud-design design-ui" id="hud-design" hidden></div>
      <div class="hud-rooms" id="hud-rooms" hidden></div>
      <div class="hud-rooms hud-furnish" id="hud-furnish" hidden></div>
      <div class="panel-foot">
        <p class="block-name" id="hud-block-name" aria-live="polite"></p>
        <button type="button" class="foot-photos" id="hud-photos" hidden></button>
      </div>
      </div>
      <section class="swap-screen" id="hud-swap-screen" aria-label="Choose a block"></section>
      </div>
    </aside>
    <aside class="hud-side hud-mix" id="hud-mix" aria-label="Composition" hidden>
      <h2 class="hud-side-head">Composition</h2>
      <div class="design-ui design-scroll"></div>
    </aside>
    <aside class="hud-info" id="hud-info" hidden aria-label="Block info" aria-live="polite">
      <h2 class="hud-info-head">Block</h2>
      <div id="hud-info-body">${BLOCK_INFO_HINT}</div>
    </aside>
    </div>
  `;
}
