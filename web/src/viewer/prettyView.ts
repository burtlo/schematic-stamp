/** The pretty view: draws the sun's shadow map when the build changes, then the scene with a glow around its lamps. */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { isPretty, setPretty } from "./daylight";
import { stageFor } from "./stage";
import { createSky, prettyUniforms, SUN_DIRECTION } from "./prettyLight";

/** Width of a shadow map pixel, in blocks: fine enough for a fence post, wide enough for a soft edge. */
const SHADOW_PIXEL = 0.03;
const SHADOW_SIZES = [1024, 2048, 4096];
/** Moving water is drawn this often. */
const RIPPLE_MS = 50;

export type PrettyView = {
  toggle(on: boolean): void;
  /** Cast shadows from this build; call again when its blocks change. */
  castFrom(display: THREE.Mesh, water: boolean): void;
  draw(now: number): void;
  /** Whether water is due to move. */
  due(sinceLastMs: number): boolean;
};

export function createPrettyView(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, target: THREE.Vector3): PrettyView {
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

  let source: THREE.Mesh | null = null;
  let hasWater = false;
  let shadowsOld = true;
  let shadowMap: THREE.WebGLRenderTarget | null = null;
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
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
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    // Only what is brighter than white glows, and only lamps and glints are.
    bloom = new UnrealBloomPass(size.clone(), 0.32, 0.55, 1);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(size.x, size.y);
    return composer;
  }

  return {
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
    castFrom(display, water) {
      source = display;
      hasWater = water;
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
      prepare().render();
    },
    due: (sinceLastMs) => isPretty() && hasWater && !still.matches && sinceLastMs >= RIPPLE_MS,
  };
}
