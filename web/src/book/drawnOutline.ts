/**
 * The white line of pictureOutline.ts, drawn once into a copy of the picture instead of by a filter.
 *
 * A filter is run again every time its picture is painted. WebKit takes long over that: with some sixty pictures in the
 * gallery, and a large one beside them, opening it held single frames for 250 to 450 ms, and so did the picture on its
 * way to the 3D view. Here the line is worked out when a picture has loaded, a few at a time, and the picture then shows
 * the copy, which paints like any other. Other browsers keep the filter, which they run fast and at the size on screen.
 */

/** The blue the pictures are drawn on (SKY in tools/render_ingame_preview.py). */
const SKY = [120, 166, 255];
/** As the filter tells the build from the sky: how far a colour is from it, and where that counts as build. */
const GAIN = 6;
const FLOOR = 0.6;

/** The pictures the filters of styles.css are on. A photo has a real sky, and none of these classes. */
const OUTLINED = ".cards.outlined > .card img, .traced, .page-shot.outlined img, .page-thumb.outlined img, .build-palettes .outlined img, .flight:not(.photo) img";
/** The width of the line on screen for a picture this wide, as styles.css chooses the filter. */
const lineFor = (width: number) => (width >= 260 ? 3 : width >= 105 ? 2 : 1);

/** Working the lines out gives way to the page this often. */
const SLICE_MS = 6;
/** Copies kept. One is some 200 kB at most, and those on screen are never let go. */
const KEPT = 300;

/**
 * Cut the build out of its sky and put a white line around it, `radius` pixels wide, in place.
 * `pixels` are RGBA, as a canvas gives them.
 */
export function traceOutline(pixels: Uint8ClampedArray, width: number, height: number, radius: number): void {
  const count = width * height;
  const build = new Float32Array(count);
  const near = new Uint8Array(count);
  for (let i = 0, at = 0; i < count; i++, at += 4) {
    const apart = (Math.abs(pixels[at] - SKY[0]) + Math.abs(pixels[at + 1] - SKY[1]) + Math.abs(pixels[at + 2] - SKY[2])) / 255;
    build[i] = Math.max(0, Math.min(1, apart * GAIN - FLOOR));
    near[i] = build[i] >= 0.5 ? 1 : 0;
  }
  spread(near, width, height, radius, 1, width);
  spread(near, height, width, radius, width, 1);
  for (let i = 0, at = 0; i < count; i++, at += 4) {
    if (!near[i]) {
      pixels[at] = pixels[at + 1] = pixels[at + 2] = pixels[at + 3] = 0;
      continue;
    }
    const part = build[i];
    for (let c = 0; c < 3; c++) pixels[at + c] = pixels[at + c] * part + 255 * (1 - part);
    pixels[at + 3] = 255;
  }
}

/** Mark what lies within `radius` of a marked pixel along its line; `step` leads along a line and `skip` to the next. */
function spread(marks: Uint8Array, length: number, lines: number, radius: number, step: number, skip: number): void {
  const reached = new Uint8Array(length);
  for (let line = 0; line < lines; line++) {
    const start = line * skip;
    let since = radius + 1;
    for (let i = 0; i < length; i++) {
      since = marks[start + i * step] ? 0 : since + 1;
      reached[i] = since <= radius ? 1 : 0;
    }
    since = radius + 1;
    for (let i = length - 1; i >= 0; i--) {
      since = marks[start + i * step] ? 0 : since + 1;
      if (since <= radius) reached[i] = 1;
    }
    for (let i = 0; i < length; i++) marks[start + i * step] = reached[i];
  }
}

/** Whether this browser gets the drawn line. `?outlines=drawn` or `?outlines=filter` chooses for it. */
export function drawsOutlines(agent = navigator.userAgent, search = location.search): boolean {
  const asked = new URLSearchParams(search).get("outlines");
  if (asked === "drawn" || asked === "filter") return asked === "drawn";
  return /AppleWebKit/.test(agent) && !/Chrome|Chromium|Edg\//.test(agent);
}

/** The copies, by picture and width of line; the one used last is last. */
const copies = new Map<string, Promise<string>>();
/** The addresses of the copies, to know one of them when it loads. */
const ours = new Set<string>();
const waiting: (() => Promise<unknown>)[] = [];
let busy = false;

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  let started = performance.now();
  while (waiting.length) {
    await waiting.shift()!();
    if (performance.now() - started < SLICE_MS) continue;
    await new Promise((go) => setTimeout(go));
    started = performance.now();
  }
  busy = false;
}

async function draw(img: HTMLImageElement, src: string, radius: number): Promise<string> {
  let from = img;
  // The tile may show another picture by now.
  if (img.currentSrc !== src || !img.complete) {
    from = new Image();
    from.src = src;
    await from.decode();
  }
  const canvas = document.createElement("canvas");
  canvas.width = from.naturalWidth;
  canvas.height = from.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(from, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  traceOutline(data.data, canvas.width, canvas.height, radius);
  ctx.putImageData(data, 0, 0);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("no picture");
  const url = URL.createObjectURL(blob);
  ours.add(url);
  return url;
}

function copyOf(img: HTMLImageElement, src: string): Promise<string> {
  const shown = img.offsetWidth || img.naturalWidth;
  const radius = Math.max(1, Math.round((lineFor(shown) * img.naturalWidth) / shown));
  const key = `${radius} ${src}`;
  let copy = copies.get(key);
  copies.delete(key);
  if (!copy) {
    copy = new Promise<string>((done, failed) => waiting.push(() => draw(img, src, radius).then(done, failed)));
    copy.catch(() => copies.delete(key));
    void work();
  }
  copies.set(key, copy);
  if (copies.size > KEPT) void letGo();
  return copy;
}

/** Let the oldest copies go that no picture shows. */
async function letGo(): Promise<void> {
  for (const [key, copy] of [...copies].slice(0, copies.size - KEPT)) {
    const url = await copy.catch(() => "");
    if (url && document.querySelector(`img[src="${url}"]`)) continue;
    copies.delete(key);
    ours.delete(url);
    if (url) URL.revokeObjectURL(url);
  }
}

function onLoad(event: Event): void {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  const src = img.currentSrc;
  if (ours.has(src)) return void img.classList.add("drawn");
  delete img.dataset.plain;
  img.classList.remove("drawn");
  if (!img.matches(OUTLINED)) return;
  copyOf(img, src).then(
    (url) => {
      // It shows another picture by now, which gets a line of its own.
      if (img.currentSrc !== src) return;
      img.dataset.plain = src;
      img.src = url;
    },
    // Better without a line than not at all.
    () => img.classList.add("drawn"),
  );
}

/**
 * From now on, pictures that would get the filter show a copy with the line drawn in, where the browser needs it.
 * Such a picture has its own address in `data-plain`, and is `drawn`; styles.css hides it until then.
 */
export function mountDrawnOutlines(): void {
  if (document.documentElement.dataset.outlines || !drawsOutlines()) return;
  document.documentElement.dataset.outlines = "drawn";
  document.addEventListener("load", onLoad, true);
}
