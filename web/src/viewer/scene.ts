/**
 * Three.js scene: camera, lights, ground, renderer.
 * Camera and lighting follow the character editor viewer, without character/skin tools.
 */
import * as THREE from "three";
import { groundLit } from "./daylight";
import { GROUND_RADIUS, LIGHT_FROM, stageFor, type Stage } from "./stage";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type SceneContext = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  ground: THREE.Mesh;
  light: THREE.DirectionalLight;
  container: HTMLElement;
  /** Called once the view has another size. */
  onResize: () => void;
};

export function initScene(container: HTMLElement): SceneContext {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050710);

  const aspect = container.clientWidth / container.clientHeight || 1;
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 500);
  camera.position.set(12, 10, 14);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 2, 0);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.minDistance = 2;
  controls.maxDistance = 160;

  const light = addLights(scene);
  const ground = addGround(scene);

  const ctx: SceneContext = { scene, camera, renderer, controls, ground, light, container, onResize: () => {} };
  // The view changes size with the window, and on a phone with the panel under it.
  new ResizeObserver(() => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    ctx.onResize();
  }).observe(container);

  return ctx;
}

/** Give a build the ground, shadow and sight it needs, however big it is. */
export function sizeStage({ camera, ground, light }: SceneContext, center: THREE.Vector3, extent: number): void {
  const stage = stageFor(extent);
  ground.scale.setScalar(stage.ground / GROUND_RADIUS);
  camera.near = stage.near;
  camera.far = stage.far;
  camera.updateProjectionMatrix();
  shineOn(light, center, stage);
}

/** Ground and sight for a view this many blocks high, however far off a plan is seen from; the next build sets its own. */
export function widenStage({ camera, ground }: SceneContext, high: number): void {
  ground.scale.setScalar(Math.max(ground.scale.x, (high * 3) / GROUND_RADIUS));
  camera.far = Math.max(camera.far, high * 14);
  camera.updateProjectionMatrix();
}

/** Aim the light at a point, with a shadow as wide as the stage asks. */
function shineOn(light: THREE.DirectionalLight, center: THREE.Vector3, { shadow, shadowDepth, shadowPixels }: Stage): void {
  light.target.position.copy(center);
  light.position.set(...LIGHT_FROM).setLength(shadow + 1).add(center);
  light.target.updateMatrixWorld();
  const { camera, mapSize, map } = light.shadow;
  camera.left = camera.bottom = -shadow;
  camera.right = camera.top = shadow;
  camera.near = 0.5;
  camera.far = shadowDepth;
  camera.updateProjectionMatrix();
  if (mapSize.x === shadowPixels) return;
  mapSize.set(shadowPixels, shadowPixels);
  map?.dispose();
  light.shadow.map = null;
}

export function addLights(scene: THREE.Scene): THREE.DirectionalLight {
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x202030, 1.0);
  hemiLight.position.set(0, 4, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
  dirLight.castShadow = true;
  shineOn(dirLight, new THREE.Vector3(), stageFor(0));
  scene.add(dirLight, dirLight.target);

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
  fillLight.position.set(0, -6, 4);
  scene.add(fillLight);
  return dirLight;
}

export function addGround(scene: THREE.Scene): THREE.Mesh {
  const geo = new THREE.CircleGeometry(GROUND_RADIUS, 96);
  const mat = groundLit(new THREE.MeshStandardMaterial({
    color: 0x1b1f3b,
    metalness: 0.0,
    roughness: 0.8,
  }));
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  return ground;
}

/** With nothing changing, the view is still redrawn this often, in case a change did not ask for a frame. */
const IDLE_REDRAW_MS = 500;
/** Frames drawn per request, so a change made later in the same frame (another rAF callback) still shows. */
const FRAMES_PER_REQUEST = 2;
/** Any of these may change what is on screen: a hover, a toggle, a slice, the theme. */
const INPUT_EVENTS = ["pointerdown", "pointermove", "pointerup", "wheel", "keydown", "keyup", "click", "input", "change"];

export type RenderLoop = {
  /** Draw the next frames; call after changing the scene outside a user input event. */
  requestRender(): void;
  /** Frames drawn since the loop started. */
  frames(): number;
};

/**
 * Draws a frame only when something may have changed: the camera moved or is still settling, the user did
 * something, a resize, or requestRender. A still view costs almost nothing instead of a full shadowed,
 * antialiased redraw on every display refresh.
 */
export function startLoop(ctx: SceneContext, view: { draw(now: number): void; due(sinceLastMs: number): boolean }): RenderLoop {
  let pending = FRAMES_PER_REQUEST;
  let frames = 0;
  let lastDraw = 0;
  const lastView = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  const requestRender = () => {
    pending = FRAMES_PER_REQUEST;
  };
  ctx.controls.addEventListener("change", requestRender);
  window.addEventListener("resize", requestRender);
  for (const type of INPUT_EVENTS) window.addEventListener(type, requestRender, { capture: true, passive: true });

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const settling = ctx.controls.update();
    ctx.camera.updateMatrixWorld();
    const cameraMoved =
      !lastView.equals(ctx.camera.matrixWorld) || !lastProjection.equals(ctx.camera.projectionMatrix);
    if (!settling && !cameraMoved && pending === 0 && now - lastDraw < IDLE_REDRAW_MS && !view.due(now - lastDraw)) return;
    if (pending > 0) pending--;
    lastDraw = now;
    lastView.copy(ctx.camera.matrixWorld);
    lastProjection.copy(ctx.camera.projectionMatrix);
    view.draw(now);
    frames++;
  };
  requestAnimationFrame(tick);
  return { requestRender, frames: () => frames };
}
