/**
 * Orbit camera toolbar: yaw, pitch, zoom, recenter.
 * Same button set as the character editor, scaled to the loaded schematic.
 */
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { icon, type IconName } from "../icons/icons";

const TWEEN_MS = 350;
/** How much faster than the zoom the focus closes in on the middle: at twice as close, 1/16 of the way is left. */
const CENTERING = 4;
const PHI_MIN = 0.01;
const PHI_MAX = Math.PI - 0.01;
const ZOOM_SCALE: [number, number, number, number] = [0.55, 0.8, 1.15, 1.65];

export type CameraAction = "left" | "right" | "up" | "down" | "in" | "out" | "recenter";

export type CameraHandle = {
  /** Frame a model: move the camera to the default view of it. */
  setFit: (center: THREE.Vector3, extent: number) => void;
  /**
   * Swap the model without moving the camera, so the stage stays put between stamps.
   * Zoom steps and Recenter follow the new model's size.
   */
  setSubject: (center: THREE.Vector3, extent: number) => void;
  recenter: () => void;
  /** While set, zooming in also brings this point to the middle of the view. Null zooms on the middle as it is. */
  setFocus: (point: THREE.Vector3 | null) => void;
  /** Run a toolbar camera move, as its button or hotkey would. */
  act: (action: CameraAction) => void;
  toggleRulers: () => void;
  toggleNumbers: () => void;
  toggleNight: () => void;
  togglePretty: () => void;
  /** Where extra buttons (theme, help, about) go, after a divider. */
  extras: HTMLElement;
};

const BUTTONS: { action: CameraAction; icon: IconName; label: string; title: string }[] = [
  { action: "left", icon: "rotateLeft", label: "Left", title: "Rotate left 45° (A)" },
  { action: "up", icon: "up", label: "Up", title: "Look from higher (W)" },
  { action: "in", icon: "zoomIn", label: "In", title: "Move closer (E or +)" },
  { action: "recenter", icon: "recenter", label: "Recenter", title: "Reset the view (R)" },
  { action: "out", icon: "zoomOut", label: "Out", title: "Move farther (Q or −)" },
  { action: "down", icon: "down", label: "Down", title: "Look from lower (S)" },
  { action: "right", icon: "rotateRight", label: "Right", title: "Rotate right 45° (D)" },
];

export type CameraToolbarOptions = {
  /** Rulers around the build on or off; starts as `rulersOn`. */
  onRulersToggle?: (on: boolean) => void;
  rulersOn?: boolean;
  /** Redstone numbers (dust power, repeater delay) on or off; starts as `numbersOn`. */
  onNumbersToggle?: (on: boolean) => void;
  numbersOn?: boolean;
  /** Night, with only the build's own lights and the moon, or day; starts as `nightOn`. */
  onNightToggle?: (on: boolean) => void;
  nightOn?: boolean;
  /** Sun shadows, glow and reflections, or the plain game's look; starts as `prettyOn`. */
  onPrettyToggle?: (on: boolean) => void;
  prettyOn?: boolean;
};

type SphericalState = { radius: number; phi: number; theta: number };

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function mountCameraToolbar(
  root: HTMLElement,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  options: CameraToolbarOptions = {},
): CameraHandle {
  let tweening = false;
  let fitRadius = 18;
  let fitTarget = new THREE.Vector3(0, 2, 0);
  let focus: THREE.Vector3 | null = null;
  let distance = camera.position.distanceTo(controls.target);

  root.innerHTML = `
    <div class="camera-toolbar" role="group" aria-label="Camera controls">
      ${BUTTONS.map((b) => `<button type="button" data-cam="${b.action}" title="${b.title}" aria-label="${b.title}">${icon(b.icon)}<span>${b.label}</span></button>`).join("")}
      <span class="toolbar-divider" aria-hidden="true"></span>
      <button type="button" data-rulers aria-pressed="false" title="Rulers around the build, one tick per block (G)" aria-label="Rulers (G)">${icon("ruler")}<span>Rulers</span></button>
      <button type="button" data-numbers aria-pressed="false" title="Redstone numbers: dust power, repeater delay (N)" aria-label="Redstone numbers (N)">${icon("hash")}<span>Numbers</span></button>
      <button type="button" data-night aria-pressed="false" title="Night: see the build by its own lights (M)" aria-label="Night (M)">${icon("lamp")}<span>Night</span></button>
      <button type="button" data-pretty aria-pressed="false" title="Pretty: sun shadows, glowing lamps, shiny water and glass (P)" aria-label="Pretty (P)">${icon("sparkles")}<span>Pretty</span></button>
      <span class="toolbar-divider" aria-hidden="true"></span>
      <span class="toolbar-extras"></span>
    </div>
  `;

  function currentSpherical(): THREE.Spherical {
    return new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  }

  function applySpherical(s: THREE.Spherical): void {
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
    camera.lookAt(controls.target);
    controls.update();
  }

  function tweenTo(end: SphericalState, target: THREE.Vector3 | null = null): void {
    if (tweening) return;
    const start = currentSpherical();
    const from = controls.target.clone();
    const to = target?.clone() ?? null;
    tweening = true;
    const started = performance.now();
    const tick = () => {
      const t = Math.min((performance.now() - started) / TWEEN_MS, 1);
      const eased = easeOutBack(t);
      if (to) controls.target.lerpVectors(from, to, THREE.MathUtils.smoothstep(t, 0, 1));
      const s = new THREE.Spherical(
        THREE.MathUtils.lerp(start.radius, end.radius, eased),
        THREE.MathUtils.lerp(start.phi, end.phi, eased),
        THREE.MathUtils.lerp(start.theta, end.theta, eased),
      );
      applySpherical(s);
      if (t < 1) requestAnimationFrame(tick);
      else tweening = false;
    };
    requestAnimationFrame(tick);
  }

  /** Slide the view part of the way to the focus, without turning it or changing the distance. */
  function towardFocus(part: number): void {
    if (!focus) return;
    const step = focus.clone().sub(controls.target).multiplyScalar(part);
    controls.target.add(step);
    camera.position.add(step);
  }
  // Wheel and pinch: the closer the zoom, the nearer the focus gets to the middle.
  controls.addEventListener("change", () => {
    const before = distance;
    distance = camera.position.distanceTo(controls.target);
    if (!tweening && distance < before * 0.9999) towardFocus(1 - (distance / before) ** CENTERING);
  });
  // As close as it goes: zooming in further still brings the focus to the middle.
  controls.domElement?.addEventListener("wheel", (event) => {
    if ((event as WheelEvent).deltaY < 0 && distance <= controls.minDistance * 1.001) towardFocus(0.2);
  }, { passive: true });

  function zoomLevel(radius: number): number {
    const scaled = ZOOM_SCALE.map((m) => m * fitRadius);
    let best = 2;
    let bestDist = Infinity;
    scaled.forEach((value, index) => {
      const dist = Math.abs(radius - value);
      if (dist < bestDist) {
        best = index;
        bestDist = dist;
      }
    });
    return best;
  }

  function recenter(): void {
    controls.target.copy(fitTarget);
    tweenTo({ radius: ZOOM_SCALE[2] * fitRadius, phi: 1.05, theta: 0.7 });
  }

  /** Make a button that stays pressed work, starting as `on`; returns what flips it. */
  function toggleButton(name: string, on = false, report?: (on: boolean) => void): () => void {
    const button = root.querySelector<HTMLButtonElement>(`button[data-${name}]`)!;
    const set = (next: boolean) => {
      on = next;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
      report?.(on);
    };
    const flip = () => set(!on);
    button.addEventListener("click", flip);
    set(on);
    return flip;
  }
  const toggleRulers = toggleButton("rulers", options.rulersOn, options.onRulersToggle);
  const toggleNumbers = toggleButton("numbers", options.numbersOn, options.onNumbersToggle);
  const toggleNight = toggleButton("night", options.nightOn, options.onNightToggle);
  const togglePretty = toggleButton("pretty", options.prettyOn, options.onPrettyToggle);

  root.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button[data-cam]");
    if (!btn) return;
    act(btn.getAttribute("data-cam") as CameraAction);
  });

  function act(action: CameraAction): void {
    const s = currentSpherical();
    const deg = (n: number) => (n * Math.PI) / 180;
    if (action === "left") tweenTo({ radius: s.radius, phi: s.phi, theta: s.theta - deg(45) });
    if (action === "right") tweenTo({ radius: s.radius, phi: s.phi, theta: s.theta + deg(45) });
    if (action === "up") tweenTo({ radius: s.radius, phi: Math.max(PHI_MIN, s.phi - deg(30)), theta: s.theta });
    if (action === "down") tweenTo({ radius: s.radius, phi: Math.min(PHI_MAX, s.phi + deg(30)), theta: s.theta });
    if (action === "in") {
      const next = Math.max(0, zoomLevel(s.radius) - 1);
      // Already closer than the nearest step: stay there rather than back off.
      tweenTo({ radius: Math.min(s.radius, ZOOM_SCALE[next] * fitRadius), phi: s.phi, theta: s.theta }, focus);
    }
    if (action === "out") {
      const next = Math.min(3, zoomLevel(s.radius) + 1);
      tweenTo({ radius: ZOOM_SCALE[next] * fitRadius, phi: s.phi, theta: s.theta });
    }
    if (action === "recenter") recenter();
  }

  /** Remember the model's framing and set zoom limits that never pull the current view. */
  function setSubject(center: THREE.Vector3, extent: number): void {
    fitTarget = center.clone();
    fitRadius = Math.max(4, extent * 1.15);
    const distance = camera.position.distanceTo(controls.target);
    controls.minDistance = Math.min(Math.max(1, fitRadius * 0.25), distance);
    controls.maxDistance = Math.max(fitRadius * 6, distance);
  }

  return {
    setFit(center, extent) {
      setSubject(center, extent);
      controls.minDistance = Math.max(1, fitRadius * 0.25);
      controls.maxDistance = fitRadius * 6;
      controls.target.copy(fitTarget);
      const s = new THREE.Spherical(ZOOM_SCALE[2] * fitRadius, 1.05, 0.7);
      applySpherical(s);
    },
    setSubject,
    recenter,
    setFocus: (point) => (focus = point),
    act,
    toggleRulers,
    toggleNumbers,
    toggleNight,
    togglePretty,
    extras: root.querySelector<HTMLElement>(".toolbar-extras")!,
  };
}
