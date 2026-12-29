/**
 * Light for the pretty view: a sun or moon that casts shadows, warm lamps, and reflections in water and glass.
 * It is made to look good, not to match the game; daylight.ts has the game's own light.
 */
import * as THREE from "three";

type Sky = { sun: number[]; fill: number[]; lamp: number[]; horizon: number[]; zenith: number[] };

/** Linear colors. */
const DAY: Sky = { sun: [1.25, 1.06, 0.78], fill: [0.33, 0.4, 0.54], lamp: [1.0, 0.62, 0.3], horizon: [0.62, 0.78, 0.95], zenith: [0.16, 0.36, 0.78] };
const NIGHT: Sky = { sun: [0.1, 0.145, 0.27], fill: [0.032, 0.043, 0.088], lamp: [1.5, 0.86, 0.4], horizon: [0.02, 0.03, 0.075], zenith: [0.006, 0.01, 0.035] };

/** Toward the sun: from the side of the usual view, so that shadows can be seen. */
export const SUN_DIRECTION = new THREE.Vector3(10, 13, 4).normalize();

const vector = (from: number[]) => ({ value: new THREE.Vector3(...from) });

export const prettyUniforms = {
  sunMap: { value: null as THREE.Texture | null },
  /** From the world to a place on the shadow map. */
  sunMatrix: { value: new THREE.Matrix4() },
  /** Size of the shadow map's pixels, on the map and in blocks. */
  sunTexel: { value: new THREE.Vector2(1, 0) },
  sunDirection: { value: SUN_DIRECTION },
  sunColor: vector(DAY.sun),
  fillColor: vector(DAY.fill),
  lampColor: vector(DAY.lamp),
  horizonColor: vector(DAY.horizon),
  zenithColor: vector(DAY.zenith),
  /** What the ground fades into, from `fadeFrom` blocks away. */
  backdropColor: { value: new THREE.Color() },
  fadeFrom: { value: 26 },
  /** Seconds, for ripples. */
  time: { value: 0 },
};

export function setPrettyNight(on: boolean): void {
  const sky = on ? NIGHT : DAY;
  prettyUniforms.sunColor.value.fromArray(sky.sun);
  prettyUniforms.fillColor.value.fromArray(sky.fill);
  prettyUniforms.lampColor.value.fromArray(sky.lamp);
  prettyUniforms.horizonColor.value.fromArray(sky.horizon);
  prettyUniforms.zenithColor.value.fromArray(sky.zenith);
}

const LIGHT = /* glsl */ `
  uniform highp sampler2DShadow sunMap;
  uniform mat4 sunMatrix;
  uniform vec2 sunTexel;
  uniform vec3 sunDirection;
  uniform vec3 sunColor;
  uniform vec3 fillColor;
  uniform vec3 lampColor;
  uniform vec3 horizonColor;
  uniform vec3 zenithColor;
  uniform float time;
  /** How much of the sun reaches a point, 0 to 1, with a soft edge. */
  float sunlight(vec3 at, vec3 normal) {
    vec3 spot = (sunMatrix * vec4(at + normal * sunTexel.y * 2.0, 1.0)).xyz;
    bool mapped = all(greaterThan(spot, vec3(0.0))) && all(lessThan(spot, vec3(1.0)));
    float lit = 0.0;
    for (int x = -2; x <= 2; x++)
      for (int y = -2; y <= 2; y++)
        lit += textureLod(sunMap, vec3(spot.xy + vec2(x, y) * sunTexel.x, spot.z - 0.0008), 0.0);
    return mapped ? lit / 25.0 : 1.0;
  }
  /** Levels dip a little under 0 at the edges of a triangle, which pow can't take. */
  float reach(float level) { level = clamp(level, 0.0, 1.0); return pow(level / (4.0 - 3.0 * level), 1.5); }
  /** Light on a surface: levels are block and sky light, 0 to 1; sun is what falls on it directly. */
  vec3 prettyLight(vec2 levels, float up, float sun) {
    return vec3(0.012)
      + fillColor * reach(levels.y) * (0.8 + 0.2 * up)
      + sunColor * sun * smoothstep(0.0, 0.3, levels.y)
      + lampColor * reach(levels.x);
  }
  /** Bring bright colors under 1 without changing their hue. */
  vec3 tame(vec3 color) {
    float most = max(max(color.r, color.g), color.b);
    return most <= 0.6 ? color : color * (0.6 + 0.4 * (1.0 - exp((0.6 - most) / 0.4))) / most;
  }
  vec3 skyAt(vec3 direction) {
    return mix(horizonColor, zenithColor, smoothstep(0.0, 0.7, direction.y)) * mix(0.35, 1.0, smoothstep(-0.25, 0.05, direction.y));
  }
`;

/** Draw blocks in pretty light. Colors come out linear, and above 1 where a lamp shines. */
export function prettyBlocks(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, prettyUniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 light;\nattribute vec2 surface;\nvarying vec2 levels;\nvarying vec2 made;\nvarying vec3 worldAt;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nlevels = light / 15.0;\nmade = surface;\nworldAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\nvarying vec2 levels;\nvarying vec2 made;\nvarying vec3 worldAt;\n${LIGHT}`)
    .replace("#include <color_fragment>", "")
    .replace(
      "#include <alphatest_fragment>",
      /* glsl */ `
      vec3 across = cross(dFdx(worldAt), dFdy(worldAt));
      // A sliver of a triangle has no direction.
      vec3 normal = dot(across, across) > 0.0 ? across * inversesqrt(dot(across, across)) : vec3(0.0, 1.0, 0.0);
      vec3 facing = abs(normal);
      bool leaning = max(max(facing.x, facing.y), facing.z) < 0.95;
      bool water = made.y > 0.5 && made.y < 1.5;
      bool glass = made.y > 1.5;
      if (!water && !glass && diffuseColor.a < alphaTest) discard;
      // The game's fixed shade for each side comes out again: here the sun does that.
      float side = leaning ? 1.0 : dot(facing * facing, vec3(0.6, normal.y > 0.0 ? 1.0 : 0.5, 0.8));
      vec3 color = pow(clamp(diffuseColor.rgb * vColor / side, 0.0, 1.0), vec3(2.2));
      vec3 surfaceNormal = normal;
      if (water && normal.y > 0.5) {
        vec2 p = worldAt.xz;
        vec2 slope = vec2(cos(p.x * 2.1 + p.y * 0.7 + time * 1.1) + 0.6 * cos(p.x * 4.3 - p.y * 3.1 + time * 1.7),
                          cos(p.y * 2.4 - p.x * 0.9 + time * 0.9) + 0.6 * cos(p.y * 4.9 + p.x * 2.7 - time * 1.4));
        surfaceNormal = normalize(vec3(slope.x * 0.05, 1.0, slope.y * 0.05));
      }
      // Thin leaves and petals catch the sun from both sides.
      float unshaded = sunlight(worldAt, normal);
      float sun = unshaded * (leaning ? 0.65 : max(dot(normal, sunDirection), 0.0));
      vec3 shown = tame(color * prettyLight(levels, normal.y, sun));
      // Only the bright parts of a lamp shine, not its frame.
      shown += color * pow(made.x / 15.0, 2.0) * smoothstep(0.25, 0.8, max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b)) * 2.2;
      float solidity = diffuseColor.a;
      if (water || glass) {
        vec3 toEye = normalize(cameraPosition - worldAt);
        vec3 mirrored = reflect(-toEye, surfaceNormal);
        float grazing = 1.0 - clamp(dot(surfaceNormal, toEye), 0.0, 1.0);
        float mirror = (water ? 0.04 : 0.05) + (water ? 0.8 : 0.55) * pow(grazing, 4.0);
        mirror *= smoothstep(0.0, 0.4, levels.y);
        float glint = pow(max(dot(mirrored, sunDirection), 0.0), water ? 240.0 : 500.0) * unshaded;
        if (water) solidity = 0.72;
        else if (solidity < alphaTest) solidity = 0.0;
        float whole = clamp(mirror + solidity * (1.0 - mirror) + glint, 0.02, 1.0);
        shown = (shown * solidity * (1.0 - mirror) + skyAt(mirrored) * mirror + sunColor * glint * 1.5) / whole;
        solidity = whole;
      }
      // One bad value would spread over the whole picture with the glow.
      diffuseColor = vec4(clamp(shown, 0.0, 16.0), solidity);`,
    );
}

/** Draw the ground in the same light, fading out at its edge. */
export function prettyGround(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, prettyUniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 worldAt;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nworldAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\nvarying vec3 worldAt;\nuniform sampler2D groundMap;\nuniform vec4 groundArea;\nuniform vec3 backdropColor;\nuniform float fadeFrom;\n${LIGHT}`)
    .replace(
      "#include <colorspace_fragment>",
      /* glsl */ `
      vec2 groundUv = (worldAt.xz - groundArea.xy) / groundArea.zw;
      bool near = all(greaterThan(groundUv, vec2(0.0))) && all(lessThan(groundUv, vec2(1.0)));
      vec2 levels = near ? texture2D(groundMap, groundUv).rg : vec2(0.0, 1.0);
      float sun = sunlight(worldAt, vec3(0.0, 1.0, 0.0)) * sunDirection.y;
      vec3 lit = tame(diffuse * 0.5 * prettyLight(levels, 1.0, sun));
      gl_FragColor = vec4(mix(lit, backdropColor, smoothstep(fadeFrom, 40.0, length(worldAt.xz))), 1.0);`,
    );
}
