/** The pretty view: draws the sun's shadow map when the build changes, then the scene with a glow around its lamps. */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { isPretty, setPretty } from "./daylight";
import { stageFor } from "./stage";
import { applyPretty, createSky, prettyUniforms, SUN_DIRECTION } from "./prettyLight";
import type { PrettySettings } from "./prettySettings";
import { ContactShade, FarBlur } from "./prettyPasses";
import { SunRays } from "./sunRays";

/** Width of a shadow map pixel, in blocks: fine enough for a fence post, wide enough for a soft edge. */
const SHADOW_PIXEL = 0.03;
const SHADOW_SIZES = [1024, 2048, 4096];
/** Strength of the glow. */
const BLOOM = 0.32;
/** How far clouds move in a second. */
const WIND = 0.012;
/** Moving water, plants and clouds are drawn this often. */
const RIPPLE_MS = 50;

export type PrettyView = {
  toggle(on: boolean): void;
  /** Cast shadows from this build; call again when its blocks change. */
  castFrom(display: THREE.Mesh, moving: { water: boolean; plants: boolean }): void;
  draw(now: number): void;
  /** Make each effect as strong as this. */
  set(settings: PrettySettings): void;
  /** Whether water, plants or clouds are due to move. */
  due(sinceLastMs: number): boolean;
};

export function createPrettyView(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, target: THREE.Vector3, first: PrettySettings): PrettyView {
  const sunCamera = new THREE.OrthographicCamera();
  const shadowScene = new THREE.Scene();
  const cutout = new THREE.MeshBasicMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, colorWrite: false });
  // Clear blocks cast no shadow.
  const none = new THREE.MeshBasicMaterial({ visible: false });
  const caster = new THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>(new THREE.BufferGeometry(), [cutout, none]);
  caster.frustumCulled = false;
  shadowScene.add(caster);
  const sky = createSky();
  sky.visible = false;
  scene.add(sky);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  let settings = first;
  applyPretty(first);
  let lastDrawn = 0;
  let source: THREE.Mesh | null = null;
  let has = { water: false, plants: false };
  let shadowsOld = true;
  let shadowMap: THREE.WebGLRenderTarget | null = null;
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  const rays = new SunRays(camera);
  const contact = new ContactShade(scene, camera);
  const blur = new FarBlur(camera);
  const size = new THREE.Vector2();
  const drawnSize = new THREE.Vector2();

  function drawShadows(): void {
    shadowsOld = false;
    // The ground needs a map before the first build is there, if only an empty one.
    const geometry = source?.geometry ?? caster.geometry;
    if (source && !geometry.boundingSphere) geometry.computeBoundingSphere();
    const { center, radius: found } = geometry.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(), 1);
    const radius = Math.max(1, found) + 0.5;
    const wanted = Math.min(renderer.capabilities.maxTextureSize, SHADOW_SIZES.find((each) => (2 * radius) / each <= SHADOW_PIXEL) ?? SHADOW_SIZES[SHADOW_SIZES.length - 1]);
    if (shadowMap?.width !== wanted) {
      shadowMap?.depthTexture?.dispose();
      shadowMap?.dispose();
      const depthTexture = new THREE.DepthTexture(wanted, wanted, THREE.UnsignedIntType);
      depthTexture.compareFunction = THREE.LessEqualCompare;
      depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
      shadowMap = new THREE.WebGLRenderTarget(wanted, wanted, { depthTexture });
    }
    rays.air.set(center.x, center.y, center.z, radius);
    sunCamera.left = sunCamera.bottom = -radius;
    sunCamera.right = sunCamera.top = radius;
    sunCamera.near = 0;
    // Far enough to reach the ground beyond the build along its shadow.
    sunCamera.far = 2 * radius + (2 * radius) / SUN_DIRECTION.y;
    sunCamera.position.copy(center).addScaledVector(SUN_DIRECTION, radius);
    sunCamera.lookAt(center);
    sunCamera.updateProjectionMatrix();
    sunCamera.updateMatrixWorld();
    prettyUniforms.sunMatrix.value
      .makeTranslation(0.5, 0.5, 0.5)
      .multiply(new THREE.Matrix4().makeScale(0.5, 0.5, 0.5))
      .multiply(sunCamera.projectionMatrix)
      .multiply(sunCamera.matrixWorldInverse);
    prettyUniforms.sunTexel.value.set(1 / wanted, (2 * radius) / wanted);
    const { ground } = stageFor(2 * found);
    prettyUniforms.fadeTo.value = ground;
    prettyUniforms.fadeFrom.value = Math.min(ground - 2, Math.max(24, radius));
    caster.geometry = geometry;
    caster.visible = source !== null;
    if (source) cutout.map = (source.material as THREE.MeshBasicMaterial[])[0].map;
    renderer.setRenderTarget(shadowMap);
    renderer.clear();
    renderer.render(shadowScene, sunCamera);
    renderer.setRenderTarget(null);
    prettyUniforms.sunMap.value = shadowMap.depthTexture;
  }

  function prepare(): EffectComposer {
    renderer.getSize(size);
    if (composer && bloom) {
      if (!size.equals(drawnSize)) composer.setSize(size.x, size.y);
      drawnSize.copy(size);
      return composer;
    }
    drawnSize.copy(size);
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) }));
    // Only what is brighter than white glows, and only lamps and glints are.
    bloom = new UnrealBloomPass(size.clone(), BLOOM, 0.55, 1);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(contact);
    composer.addPass(rays);
    composer.addPass(bloom);
    composer.addPass(blur);
    composer.addPass(new OutputPass());
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.x, size.y);
    return composer;
  }

  const moving = () => !still.matches && (has.water || (settings.sway && has.plants));
  const drifting = () => settings.drift && settings.clouds > 0 && !still.matches;

  return {
    set(next) {
      settings = next;
      applyPretty(next);
    },
    toggle(on) {
      setPretty(on);
      sky.visible = on;
      // The usual view's shadow on the ground isn't drawn here.
      renderer.shadowMap.autoUpdate = !on;
      scene.traverse((object) => {
        const material = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const each of Array.isArray(material) ? material : material ? [material] : []) if (each.userData.lit) each.needsUpdate = true;
      });
    },
    castFrom(display, moving) {
      source = display;
      has = moving;
      shadowsOld = true;
    },
    draw(now) {
      if (!isPretty()) {
        renderer.render(scene, camera);
        return;
      }
      if (shadowsOld) drawShadows();
      prettyUniforms.time.value = still.matches ? 0 : (now / 1000) % 3600;
      prettyUniforms.hazeFrom.value = camera.position.distanceTo(target);
      // After a rest the clouds go on from where they were.
      if (drifting()) prettyUniforms.drift.value += (Math.min(now - lastDrawn, 2 * RIPPLE_MS) / 1000) * WIND;
      lastDrawn = now;
      const drawing = prepare();
      rays.enabled = settings.rays > 0 && source !== null;
      rays.amount = settings.rays;
      contact.enabled = settings.contact > 0 && source !== null;
      contact.amount = settings.contact;
      blur.enabled = settings.blur > 0;
      blur.amount = settings.blur;
      blur.focus = prettyUniforms.hazeFrom.value;
      blur.depth = rays.air.w;
      bloom!.enabled = settings.glow > 0;
      bloom!.strength = BLOOM * settings.glow;
      drawing.render();
    },
    due: (sinceLastMs) => isPretty() && (moving() || drifting()) && sinceLastMs >= RIPPLE_MS,
  };
}
