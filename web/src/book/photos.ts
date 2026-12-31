/**
 * Photos of stamps taken in the real game (tools/photos.py): shown as their pictures in place of the drawn ones,
 * and taken from the book, while a separate game works in the background. The 3D view never uses them.
 */
import { icon } from "../icons/icons";
import type { Stamp } from "./stampBook";

/** How many photos a stamp has, and when they were taken. */
export type PhotoInfo = [count: number, taken: number];

/** Stamps in one go from the button; the rest wait for another click. */
export const PHOTO_RUN = 200;
const SECONDS_EACH = 11;
const SECONDS_TO_START = 100;
const POLL_MS = 3000;

type PhotoStatus = { ready?: boolean; state?: string; done?: number; total?: number; name?: string; error?: string };

/**
 * A stamp's pictures: its photos with the first drawn one after them, or the drawn ones when it has no photos.
 * `front` is the drawn one that shows the front door; it comes first, and has a cover cut close around the build.
 */
export function picturesOf(base: string, drawn: number, photos?: PhotoInfo, front?: number): Pick<Stamp, "previews" | "thumb" | "cover"> {
  if (!photos) {
    const order = Array.from({ length: drawn }, (_, i) => ((front ?? 0) + i) % drawn);
    const previews = order.map((i) => `${base}/preview_${i}.png`);
    return { previews, thumb: `${base}/thumb.webp`, ...(front === undefined ? {} : { cover: `${base}/cover_${front}.webp` }) };
  }
  const [count, taken] = photos;
  const shots = Array.from({ length: count }, (_, i) => `${base}/photo_${i}.webp?v=${taken}`);
  return { previews: [...shots, `${base}/preview_0.png`], cover: shots[0], thumb: `${base}/photo_thumb.webp?v=${taken}` };
}

/** About how long photographing takes, in words. */
export function photoTime(count: number): string {
  const minutes = Math.round((SECONDS_TO_START + count * SECONDS_EACH) / 60);
  return `about ${minutes} minutes`;
}

export type PhotoButton = {
  /** The stamps shown changed. */
  update: (stamps: Stamp[]) => void;
  /** Photograph these, whether or not they have photos. */
  take: (stamps: Stamp[]) => void;
  /** Photos can be taken on this computer. */
  ready: () => boolean;
  /** Photos can be taken here, and none are being taken now. */
  free: () => boolean;
  /** Ask again how it goes: photos may have been started or stopped elsewhere. */
  check: () => void;
  close: () => void;
};

/** The button that photographs the stamps shown; it counts along while the game works, and a click then stops it. */
export function mountPhotoButton(button: HTMLButtonElement, onChange: () => void): PhotoButton {
  let missing: Stamp[] = [];
  let status: PhotoStatus = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let told = "";

  const working = () => status.state === "starting" || status.state === "running" || status.state === "stopping";

  function draw(): void {
    const count = Math.min(missing.length, PHOTO_RUN);
    button.hidden = !status.ready || (!working() && !count);
    button.classList.toggle("working", working());
    button.disabled = status.state === "stopping";
    let text = `Take photos (${count})`;
    let title = `Photograph the ${count === 1 ? "stamp" : `${count} stamps`} here without photos, in a Minecraft window of its own with your shaders: ${photoTime(count)}. You can keep working.`;
    if (missing.length > count) title += ` ${(missing.length - count).toLocaleString("en-US")} more can follow after that.`;
    if (status.state === "failed") title += ` Last time it stopped: ${status.error ?? "see build/photos/photos.log"}`;
    if (status.state === "starting") text = "Starting Minecraft…";
    if (status.state === "running") text = `Photos ${status.done} of ${status.total}`;
    if (status.state === "stopping") text = "Stopping…";
    if (working()) title = "Click to stop after the stamp in front of the camera. What is done is kept.";
    button.innerHTML = `${icon("camera", 16)}<span>${text}</span>`;
    button.title = title;
    const now = `${status.ready} ${working()}`;
    if (now === told) return;
    told = now;
    onChange();
  }

  async function ask(body?: object): Promise<void> {
    clearTimeout(timer);
    try {
      const response = await fetch("/photos", body ? { method: "POST", headers: { "X-Stamp-Import": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
      const next = response.headers.get("Content-Type")?.includes("json") ? ((await response.json()) as PhotoStatus) : {};
      // Until the stamp in hand is done, the tool still says it is running.
      if (status.state === "stopping" && next.state === "running") next.state = "stopping";
      status = next;
    } catch {
      status = {};
    }
    if (closed) return;
    draw();
    if (working()) timer = setTimeout(() => void ask(), POLL_MS);
  }

  function take(stamps: Stamp[]): void {
    if (working() || !stamps.length) return;
    status = { ...status, state: "starting" };
    draw();
    void ask({ ids: stamps.slice(0, PHOTO_RUN).map((stamp) => stamp.id) });
  }

  button.addEventListener("click", () => {
    if (!working()) return take(missing);
    status = { ...status, state: "stopping" };
    draw();
    void ask({ stop: true });
  });
  draw();
  void ask();
  return {
    update: (stamps) => {
      missing = stamps.filter((stamp) => !stamp.photos);
      draw();
    },
    take,
    ready: () => Boolean(status.ready),
    free: () => Boolean(status.ready) && !working(),
    check: () => void ask(),
    close: () => {
      closed = true;
      clearTimeout(timer);
    },
  };
}
