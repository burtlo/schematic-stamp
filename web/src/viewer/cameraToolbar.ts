/**
 * Orbit camera toolbar: yaw, pitch, zoom, recenter.
 * Same button set as the character editor, scaled to the loaded schematic.
 */
import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { USUAL_LOOK, type Look } from "./pictureAngle";
import { stepBack, tiltWithin } from "./stage";
import { icon, type IconName } from "../icons/icons";

const TWEEN_MS = 350;
/** Going in and out of a house, and between its floors. */
const VISIT_MS = 720;
const LONGEST_STEP = 34;
/** How much faster than the zoom the focus closes in on the middle: at twice as close, 1/16 of the way is left. */
const CENTERING = 4;
/** The usual lens, and the one a plan is seen through: so long that walls hardly lean. */
const USUAL_FOV = 45;
const PLAN_FOV = 9;
const lens = (fov: number) => Math.tan((USUAL_FOV * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
const ZOOM_SCALE: [number, number, number, number] = [0.55, 0.8, 1.15, 1.65];
/** A camera on a zoom step counts as on it, not nearer, whatever the rounding. */
const NEARLY = 0.98;

export type CameraAction = "left" | "right" | "up" | "down" | "in" | "out" | "recenter";

export type CameraHandle = {
  /** Frame a model: move the camera to its own view, or to `look`. */
  setFit: (center: THREE.Vector3, extent: number, look?: Look) => void;
  /** Where the view of this model starts, and Recenter brings it back to. */
  setHome: (look: Look) => void;
  /**
   * Swap the model without moving the camera, so the stage stays put between stamps.
   * Zoom steps and Recenter follow the new model's size.
   */
  setSubject: (center: THREE.Vector3, extent: number) => void;
  recenter: () => void;
  /** Glide to another middle and size, as when looking at one floor; `plan` looks straight down from far off, as on a drawing. */
  visit: (center: THREE.Vector3, extent: number, phi: number, plan: boolean) => void;
  /** As `visit` to a plan, as near as shows this many blocks from top to bottom. */
  visitPaper: (center: THREE.Vector3, high: number) => void;
  /** What is looked at lies somewhere else now: go along, so nothing seems to move. */
  shift: (by: THREE.Vector3) => void;
  /** The view has another shape: stand as far back as that needs, keeping the zoom. */
  refit: () => void;
  /** While set, zooming in also brings this point to the middle of the view. Null zooms on the middle as it is. */
  setFocus: (point: THREE.Vector3 | null) => void;
  /** Run a toolbar camera move, as its button or hotkey would. */
  act: (action: CameraAction) => void;
  toggleRulers: () => void;
  toggleNumbers: () => void;
  togglePretty: () => void;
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
  /** Sun shadows, glow and reflections, or the plain game's look; starts as `prettyOn`. */
  onPrettyToggle?: (on: boolean) => void;
  prettyOn?: boolean;
};

type SphericalState = { radius: number; phi: number; theta: number };

/** Starts and ends gently, for a move that comes with the house changing. */
const easeInOut = (t: number): number => t * t * (3 - 2 * t);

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
  /** Which camera move is running; 0 is none. A new one takes over from it. */
  let tweening = 0;
  let moves = 0;
  /** Where the running move ends, so pressing a button twice goes twice as far. */
  let heading: SphericalState | null = null;
  let subjectRadius = 18;
  /** The usual distance to a build, farther back in a tall, narrow view so its sides fit. */
  const fitRadius = (fov = camera.fov) => subjectRadius * stepBack(camera.aspect, USUAL_FOV) * lens(fov);
  let home = USUAL_LOOK;
  let fitTarget = new THREE.Vector3(0, 2, 0);
  let focus: THREE.Vector3 | null = null;
  let distance = camera.position.distanceTo(controls.target);

  root.innerHTML = `
    <div class="camera-toolbar" role="group" aria-label="Camera controls">
      ${BUTTONS.map((b) => `<button type="button" data-cam="${b.action}" title="${b.title}" aria-label="${b.title}">${icon(b.icon)}<span>${b.label}</span></button>`).join("")}
      <span class="toolbar-divider" aria-hidden="true"></span>
      <button type="button" data-rulers aria-pressed="false" title="Rulers around the build, one tick per block (G)" aria-label="Rulers (G)">${icon("ruler")}<span>Rulers</span></button>
      <button type="button" data-numbers aria-pressed="false" title="Redstone numbers: dust power, repeater delay (N)" aria-label="Redstone numbers (N)">${icon("hash")}<span>Numbers</span></button>
      <span class="pretty-pair"><button type="button" data-pretty aria-pressed="false" title="Pretty: sun shadows, glowing lamps, shiny water and glass (P)" aria-label="Pretty (P)">${icon("sparkles")}<span>Pretty</span></button><button type="button" data-pretty-more title="Pretty settings" aria-label="Pretty settings">${icon("chevronDown", 14)}</button></span>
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

  /** Both ends of a move that is running. */
  let path: THREE.Vector3[] = [];
  function tweenTo(end: SphericalState, target: THREE.Vector3 | null = null, fov = camera.fov, ms = TWEEN_MS, ease = easeOutBack): void {
    const start = currentSpherical();
    const startFov = camera.fov;
    const from = controls.target.clone();
    const to = target?.clone() ?? null;
    path = to ? [from, to] : [];
    const move = (tweening = ++moves);
    heading = end;
    let passed = 0;
    let last = performance.now();
    const tick = () => {
      if (tweening !== move) return;
      const now = performance.now();
      // Drawing a build again can hold up a picture; the move then waits instead of jumping ahead.
      passed += Math.min(now - last, LONGEST_STEP);
      last = now;
      const t = Math.min(passed / ms, 1);
      const eased = ease(t);
      if (to) controls.target.lerpVectors(from, to, THREE.MathUtils.smoothstep(t, 0, 1));
      if (camera.fov !== fov) {
        camera.fov = THREE.MathUtils.lerp(startFov, fov, THREE.MathUtils.smoothstep(t, 0, 1));
        camera.updateProjectionMatrix();
      }
      const s = new THREE.Spherical(
        THREE.MathUtils.lerp(start.radius / lens(startFov), end.radius / lens(fov), eased) * lens(camera.fov),
        // The move goes a little past its end and settles back, which must not tip it over the top.
        tiltWithin(THREE.MathUtils.lerp(start.phi, end.phi, eased), controls.maxPolarAngle),
        THREE.MathUtils.lerp(start.theta, end.theta, eased),
      );
      applySpherical(s);
      if (t < 1) requestAnimationFrame(tick);
      else stopMove();
    };
    requestAnimationFrame(tick);
  }

  function stopMove(): void {
    tweening = 0;
    heading = null;
  }
  // A drag or the wheel takes over from a move still running.
  controls.addEventListener("start", stopMove);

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
    const scaled = ZOOM_SCALE.map((m) => m * fitRadius());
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
    // The short way round, however many turns were made.
    const turns = Math.round((currentSpherical().theta - home.theta) / (2 * Math.PI));
    tweenTo({ radius: ZOOM_SCALE[2] * fitRadius(), phi: home.phi, theta: home.theta + turns * 2 * Math.PI }, fitTarget);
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
  const togglePretty = toggleButton("pretty", options.prettyOn, options.onPrettyToggle);

  root.addEventListener("click", (event) => {
    const btn = (event.target as HTMLElement).closest("button[data-cam]");
    if (!btn) return;
    act(btn.getAttribute("data-cam") as CameraAction);
  });

  function act(action: CameraAction): void {
    const s = heading ?? currentSpherical();
    const deg = (n: number) => (n * Math.PI) / 180;
    if (action === "left") tweenTo({ radius: s.radius, phi: s.phi, theta: s.theta - deg(45) });
    if (action === "right") tweenTo({ radius: s.radius, phi: s.phi, theta: s.theta + deg(45) });
    if (action === "up") tweenTo({ radius: s.radius, phi: tiltWithin(s.phi - deg(30), controls.maxPolarAngle), theta: s.theta });
    if (action === "down") tweenTo({ radius: s.radius, phi: tiltWithin(s.phi + deg(30), controls.maxPolarAngle), theta: s.theta });
    if (action === "in") {
      const next = Math.max(0, zoomLevel(s.radius) - 1);
      // Already closer than the nearest step: stay there rather than back off.
      tweenTo({ radius: Math.min(s.radius, ZOOM_SCALE[next] * fitRadius()), phi: s.phi, theta: s.theta }, focus);
    }
    if (action === "out") {
      const next = Math.min(3, zoomLevel(s.radius) + 1);
      tweenTo({ radius: ZOOM_SCALE[next] * fitRadius(), phi: s.phi, theta: s.theta });
    }
    if (action === "recenter") recenter();
  }

  /** Which way one looked before a plan turned the view square. */
  let beforePlan: number | null = null;
  function visit(center: THREE.Vector3, extent: number, phi: number, plan: boolean): void {
    fitTarget = center.clone();
    subjectRadius = Math.max(4, extent * 1.35);
    const fov = plan ? PLAN_FOV : USUAL_FOV;
    controls.minDistance = Math.max(1, subjectRadius * 0.25);
    controls.maxDistance = Math.max(fitRadius(fov), fitRadius()) * 6;
    const quarter = Math.PI / 2;
    const now = currentSpherical().theta;
    if (plan) beforePlan ??= now;
    const theta = plan ? now : (beforePlan ?? now);
    if (!plan) beforePlan = null;
    tweenTo({ radius: ZOOM_SCALE[2] * fitRadius(fov), phi: tiltWithin(phi, controls.maxPolarAngle), theta: plan ? Math.round(theta / quarter) * quarter : theta }, fitTarget, fov, VISIT_MS, easeInOut);
  }

  function visitPaper(center: THREE.Vector3, high: number): void {
    // What `visit` makes of an extent, the other way round.
    const shown = 2 * Math.tan((USUAL_FOV * Math.PI) / 360) * ZOOM_SCALE[2] * 1.35 * stepBack(camera.aspect, USUAL_FOV);
    visit(center, high / shown, 0, true);
  }

  function shift(by: THREE.Vector3): void {
    for (const each of [fitTarget, controls.target, camera.position, ...path]) each.add(by);
    controls.update();
  }

  let stoodBack = stepBack(camera.aspect, USUAL_FOV);
  function refit(): void {
    const needs = stepBack(camera.aspect, USUAL_FOV);
    if (needs === stoodBack) return;
    const s = currentSpherical();
    s.radius *= needs / stoodBack;
    stoodBack = needs;
    stopMove();
    controls.maxDistance = Math.max(fitRadius() * 6, s.radius);
    applySpherical(s);
  }

  /** Remember the model's framing and set zoom limits that never pull the current view. */
  function setSubject(center: THREE.Vector3, extent: number): void {
    fitTarget = center.clone();
    subjectRadius = Math.max(4, extent * 1.15);
    const distance = camera.position.distanceTo(controls.target);
    controls.minDistance = Math.min(Math.max(1, subjectRadius * 0.25), distance);
    controls.maxDistance = Math.max(fitRadius() * 6, distance);
    // Nearer than the closest zoom step, the camera stands in or against a build much larger than the last one,
    // and there would be walls to see instead of the build: step out of it, looking the same way.
    if (camera.position.distanceTo(center) < ZOOM_SCALE[0] * fitRadius() * NEARLY) {
      const { phi, theta } = currentSpherical();
      tweenTo({ radius: ZOOM_SCALE[2] * fitRadius(), phi, theta }, fitTarget);
    }
  }

  return {
    setHome: (look) => (home = look),
    setFit(center, extent, look = home) {
      setSubject(center, extent);
      stopMove();
      beforePlan = null;
      camera.fov = USUAL_FOV;
      camera.updateProjectionMatrix();
      controls.minDistance = Math.max(1, subjectRadius * 0.25);
      controls.maxDistance = fitRadius() * 6;
      controls.target.copy(fitTarget);
      const s = new THREE.Spherical(ZOOM_SCALE[2] * fitRadius(), look.phi, look.theta);
      applySpherical(s);
    },
    setSubject,
    recenter,
    visit,
    visitPaper,
    shift,
    refit,
    setFocus: (point) => (focus = point),
    act,
    toggleRulers,
    toggleNumbers,
    togglePretty,
  };
}
