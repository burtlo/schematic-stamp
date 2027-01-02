/** Pictures of single blocks for the panels, drawn by the 3D view's own renderer: the same textures, light and turn. */
import * as THREE from "three";
import { parseState } from "../schem/itemId";
import { buildSchematicMesh, type McAssets } from "../schem/meshBuild";
import { gameLit, isPretty } from "./daylight";
import { applyPretty, prettyUniforms, SUN_DIRECTION } from "./prettyLight";
import { PRETTY_DEFAULTS, type PrettySettings } from "./prettySettings";
import { geometryFromArrays } from "./schematicMesh";

/** Drawn this large, then scaled down smoothly. */
const SIZE = 256;
/** From the side the sun is on, as the build is first seen. */
const FROM = new THREE.Vector3(1, 0.85, 1.15).normalize();
/** Half the width shown at least, in blocks, so that a button is not as large as a block. */
const LEAST = 0.32;
/** Lamps shine this much at most: more, without the glow of the view, is plain white. */
const SHINE = 4;

export type BlockPictures = {
  /** Draw a block over what the canvas shows; false when the icon should stay, and nothing is drawn. */
  paint(canvas: HTMLCanvasElement, state: string, pixels: number): boolean;
  /** A new picture of a block, or null when its icon should stay. */
  draw(state: string, pixels: number): HTMLCanvasElement | null;
  /** Draw every block anew: textures or models changed. */
  forget(): void;
};

/** Drawn plainly in the view, or too faint by themselves: the game's icon says more. */
const ICON_IS_CLEARER = /(_bed|_sign|:redstone_wire|:bell|:tripwire|:glow_lichen|:resin_clump|:sculk_vein)(\[|$)/;
export const hasPicture = (state: string): boolean => !ICON_IS_CLEARER.test(state);

/** The parts of a block from the ground up: both halves of a door or a tall plant. */
export function wholeBlock(state: string): string[] {
  const { half } = parseState(state).props;
  if (half !== "upper" && half !== "lower") return [state];
  return ["lower", "upper"].map((each) => state.replace(`half=${half}`, `half=${each}`));
}

/** Whether a block has to be seen from the other side to show its front. */
export function facesAway(state: string): boolean {
  const { facing } = parseState(state).props;
  const away = facing === "north" || facing === "west";
  // Stairs face the way they climb, so their steps are at the back.
  return /_stairs(\[|$)/.test(state) ? facing === "south" || facing === "east" : away;
}

const toSrgb = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

export function createBlockPictures(renderer: THREE.WebGLRenderer, ready: () => { assets: McAssets; texture: THREE.Texture } | null, settings: () => PrettySettings): BlockPictures {
  const drawn = new Map<string, HTMLCanvasElement | null>();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera();
  const block = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial[]>(new THREE.BufferGeometry(), [
    gameLit(new THREE.MeshBasicMaterial({ vertexColors: true, alphaTest: 0.08 })),
    gameLit(new THREE.MeshBasicMaterial({ vertexColors: true, alphaTest: 0.08, transparent: true, depthWrite: false })),
  ]);
  block.frustumCulled = false;
  scene.add(block);
  /** A map with nothing on it: the build's own may not be drawn yet, and the block stands in full sun. */
  const noShadow = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  noShadow.compareFunction = THREE.LessEqualCompare;
  noShadow.needsUpdate = true;
  let target: THREE.WebGLRenderTarget | null = null;
  let madePretty: boolean | null = null;
  const pixels = new Uint16Array(SIZE * SIZE * 4);

  /** Point the camera at the block and fill the picture with it. */
  function frame(from: THREE.Vector3): void {
    const box = new THREE.Box3().setFromBufferAttribute(block.geometry.getAttribute("position") as THREE.BufferAttribute);
    const middle = box.getCenter(new THREE.Vector3());
    camera.position.copy(middle).addScaledVector(from, 10);
    camera.lookAt(middle);
    camera.updateMatrixWorld();
    const seen = new THREE.Box3();
    for (let i = 0; i < 8; i++)
      seen.expandByPoint(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(camera.matrixWorldInverse));
    const reach = Math.max(LEAST, (seen.max.x - seen.min.x) / 2, (seen.max.y - seen.min.y) / 2) * 1.03;
    camera.left = camera.bottom = -reach;
    camera.right = camera.top = reach;
    camera.near = 0.1;
    camera.far = 20;
    camera.updateProjectionMatrix();
  }

  function render(sunDirection: THREE.Vector3): void {
    target ??= new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, samples: 4 });
    const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
    const { sunMap, sunMatrix, hazeFrom } = prettyUniforms;
    const map = sunMap.value;
    const sun = sunMatrix.value;
    const haze = hazeFrom.value;
    const direction = prettyUniforms.sunDirection.value;
    prettyUniforms.sunDirection.value = sunDirection;
    // Off the shadow map, and with no air in front of it.
    sunMap.value = noShadow;
    sunMatrix.value = new THREE.Matrix4().makeTranslation(100, 100, 100);
    hazeFrom.value = 1000;
    // A picture is kept, so it shows the look as it was made whatever the view is set to.
    applyPretty({ ...PRETTY_DEFAULTS, clouds: 0 });
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    } finally {
      sunMap.value = map;
      sunMatrix.value = sun;
      hazeFrom.value = haze;
      applyPretty(settings());
      prettyUniforms.sunDirection.value = direction;
      renderer.setRenderTarget(before.target);
      renderer.setClearColor(before.color, before.alpha);
    }
  }

  function draw(state: string): HTMLCanvasElement | null {
    const about = ready();
    const states = wholeBlock(state);
    if (!hasPicture(state) || !about?.assets.states[state]?.quads.length) return null;
    const mesh = buildSchematicMesh(1, states.length, 1, Uint16Array.from(states, (_, i) => i), states, about.assets);
    if (!mesh.positions.length) return null;
    for (let i = 0; i < mesh.surfaces.length; i += 2) mesh.surfaces[i] = Math.min(SHINE, mesh.surfaces[i]);
    block.geometry.dispose();
    block.geometry = geometryFromArrays(mesh, mesh);
    for (const material of block.material) {
      if (material.map !== about.texture || madePretty !== isPretty()) material.needsUpdate = true;
      material.map = about.texture;
    }
    madePretty = isPretty();
    // The sun goes round with the view, so that a front is never in the shade.
    const turned = new THREE.Vector3(facesAway(state) ? -1 : 1, 1, facesAway(state) ? -1 : 1);
    frame(FROM.clone().multiply(turned));
    render(SUN_DIRECTION.clone().multiply(turned));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(SIZE, SIZE);
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = Math.min(1, THREE.DataUtils.fromHalfFloat(pixels[i + 3]));
      if (alpha <= 0) continue;
      // The picture is stored from the bottom up, with colors already multiplied by alpha.
      const at = (SIZE - 1 - Math.floor(i / 4 / SIZE)) * SIZE * 4 + (i % (SIZE * 4));
      for (let k = 0; k < 3; k++) {
        const value = Math.min(1, THREE.DataUtils.fromHalfFloat(pixels[i + k]) / alpha);
        image.data[at + k] = 255 * (madePretty ? toSrgb(value) : value);
      }
      image.data[at + 3] = 255 * alpha;
    }
    context.putImageData(image, 0, 0);
    return canvas;
  }

  function fit(canvas: HTMLCanvasElement, picture: HTMLCanvasElement, side: number): void {
    const context = canvas.getContext("2d")!;
    canvas.width = canvas.height = side;
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, 0, 0, side, side);
  }

  return {
    paint(canvas, state, side) {
      const key = `${isPretty()} ${state}`;
      if (!drawn.has(key)) drawn.set(key, draw(state));
      const picture = drawn.get(key);
      if (!picture) return false;
      fit(canvas, picture, side);
      return true;
    },
    draw(state, side) {
      const picture = draw(state);
      if (!picture) return null;
      const canvas = document.createElement("canvas");
      fit(canvas, picture, side);
      return canvas;
    },
    forget: () => drawn.clear(),
  };
}
