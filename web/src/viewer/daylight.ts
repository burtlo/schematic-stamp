/**
 * Daylight for the scene. Colors come out as in the game: the formula and its numbers are those of Minecraft's
 * own lightmap (shaders/core/lightmap.fsh, dimension_type/overworld.json and timeline/day.json), at the brightness
 * setting it starts with.
 */
import * as THREE from "three";
import { prettyBlocks, prettyGround, prettyUniforms } from "./prettyLight";

const groundMap = { value: new THREE.DataTexture(new Uint8Array([0, 255, 0, 255]), 1, 1) };
groundMap.value.needsUpdate = true;
/** Color of the lamp light on the ground, for the pretty view. */
const groundTones = { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) };
/** Where the lit ground starts, and its size, in blocks. */
const groundArea = { value: new THREE.Vector4(0, 0, 1, 1) };

/**
 * What both looks need. A material gets all of it whichever look it is made in: three.js keeps only the uniforms of
 * the look it compiled last, and goes on using those when it switches back to one it compiled before.
 */
const lightUniforms = { ...prettyUniforms, groundMap, groundTones, groundArea };

let pretty = false;

/** Whether blocks and ground are drawn in the light of prettyLight.ts instead of the game's. */
export const isPretty = (): boolean => pretty;

/** Materials already drawn need `needsUpdate` to follow. */
export function setPretty(on: boolean): void {
  pretty = on;
}

const LIGHTMAP = /* glsl */ `
  float lightBrightness(float level) { return level / (4.0 - 3.0 * level); }
  /** Color of block light and sky light, each 0 to 1, falling on a face. */
  vec3 lightColor(vec2 levels) {
    vec3 color = vec3(10.0 / 255.0 + lightBrightness(levels.y));
    float edge = (2.0 * levels.x - 1.0) * (2.0 * levels.x - 1.0);
    color += mix(vec3(1.0, 216.0 / 255.0, 140.0 / 255.0), vec3(1.0), 0.9 * edge) * lightBrightness(levels.x) * 1.4;
    color = clamp(color, 0.0, 1.0);
    float most = max(max(color.r, color.g), color.b);
    float left = 1.0 - most;
    return mix(color, color * ((1.0 - left * left * left * left) / most), 0.5);
  }
`;

/**
 * Blocks landing one by one: `drop` is the middle of a corner's block, and how late that block comes, 0 to 1. `landing`
 * is how far along all of it is, and how high blocks come from. A build without `drop` stands as it is.
 */
const LANDING = /* glsl */ `
  attribute vec4 drop;
  uniform vec2 landing;
  vec3 landed(vec3 at) {
    float part = landing.x >= 1.0 ? 1.0 : clamp((landing.x - 0.6 * drop.w) / 0.4, 0.0, 1.0);
    return mix(drop.xyz, at, smoothstep(0.0, 0.3, part)) + vec3(0.0, landing.y * (1.0 - part * part), 0.0);
  }
`;

/** Draw blocks lit by their "light" attribute, with texture, tint, shade and light multiplied as sRGB values. */
export function gameLit(material: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  material.userData.lit = true;
  const landing = { value: new THREE.Vector2(1, 0) };
  material.userData.landing = landing;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, lightUniforms, { landing });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${LANDING}`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed = landed(transformed);");
    if (pretty) return prettyBlocks(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec2 light;\n${LIGHTMAP}`)
      .replace("#include <color_vertex>", "#include <color_vertex>\nvColor *= lightColor(light / 15.0);");
    shader.fragmentShader = shader.fragmentShader.replace("#include <colorspace_fragment>", "");
  };
  material.customProgramCacheKey = () => (pretty ? "pretty" : "game-lit");
  return material;
}

/** Light the ground by day, and by the lamps of the build standing on it. */
export function groundLit(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  material.userData.lit = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, lightUniforms);
    if (pretty) return prettyGround(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 groundAt;")
      .replace("#include <project_vertex>", "#include <project_vertex>\ngroundAt = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 groundAt;\nuniform sampler2D groundMap;\nuniform vec4 groundArea;\n${LIGHTMAP}`)
      .replace(
        "#include <colorspace_fragment>",
        `#include <colorspace_fragment>
        vec2 groundUv = (groundAt - groundArea.xy) / groundArea.zw;
        bool lampLit = all(greaterThan(groundUv, vec2(0.0))) && all(lessThan(groundUv, vec2(1.0)));
        gl_FragColor.rgb *= lightColor(lampLit ? texture2D(groundMap, groundUv).rg : vec2(0.0, 1.0));`,
      );
  };
  material.customProgramCacheKey = () => (pretty ? "pretty-ground" : "game-ground");
  return material;
}

/** Take the light on the ground from a build whose middle is at (x, z). */
export function setGroundLight(light: { data: Uint8Array<ArrayBuffer>; colors: Uint8Array<ArrayBuffer>; width: number; length: number }, x: number, z: number): void {
  for (const [target, data] of [[groundMap, light.data], [groundTones, light.colors]] as const) {
    const map = new THREE.DataTexture(data, light.width, light.length);
    map.magFilter = map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    target.value.dispose();
    target.value = map;
  }
  groundArea.value.set(x - light.width / 2, z - light.length / 2, light.width, light.length);
}
