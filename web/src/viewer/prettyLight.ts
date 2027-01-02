/**
 * Light for the pretty view: a sun that casts shadows, warm lamps, textures with relief and shine, and reflections in water and glass.
 * It is made to look good, not to match the game; daylight.ts has the game's own light.
 */
import * as THREE from "three";
import { GROUND_RADIUS } from "./stage";

/** Linear colors, but for the lamps, which have their own: that is how strongly they shine. */
const DAY = { sun: [1.75, 1.6, 0.98], fill: [0.62, 0.63, 0.63], lamp: 0.95, horizon: [0.58, 0.59, 0.7], zenith: [0.4, 0.45, 0.64], water: [0.002, 0.011, 0.055] };
/** The sky behind the build in the dark theme: it stays dark to look at. */
const DIM = { horizon: [0.012, 0.014, 0.03], zenith: [0.002, 0.003, 0.008] };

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
  lampStrength: { value: DAY.lamp },
  waterColor: vector(DAY.water),
  horizonColor: vector(DAY.horizon),
  zenithColor: vector(DAY.zenith),
  /** The sky seen behind the build; reflections always show the real one above. */
  backdropLow: vector(DAY.horizon),
  backdropHigh: vector(DAY.zenith),
  /** How far away the haze starts, in blocks: about where the build is. */
  hazeFrom: { value: 20 },
  /** The ground fades into the sky from this many blocks away. */
  fadeFrom: { value: 26 },
  /** And is all sky here, at its edge. */
  fadeTo: { value: GROUND_RADIUS },
  /** Seconds, for ripples. */
  time: { value: 0 },
};

/** Keep the sky behind the build dark, for the dark theme. */
export function setPrettyDim(on: boolean): void {
  const behind = on ? DIM : DAY;
  prettyUniforms.backdropLow.value.fromArray(behind.horizon);
  prettyUniforms.backdropHigh.value.fromArray(behind.zenith);
}

const BACKDROP = /* glsl */ `
  uniform vec3 backdropLow;
  uniform vec3 backdropHigh;
  /** The sky behind the build, looking this way. */
  vec3 backdrop(vec3 direction) { return mix(backdropLow, backdropHigh, smoothstep(-0.05, 0.75, direction.y)); }
`;

const LIGHT = /* glsl */ `
  ${BACKDROP}
  uniform highp sampler2DShadow sunMap;
  uniform mat4 sunMatrix;
  uniform vec2 sunTexel;
  uniform vec3 sunDirection;
  uniform vec3 sunColor;
  uniform vec3 fillColor;
  uniform float lampStrength;
  uniform float hazeFrom;
  uniform vec3 waterColor;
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
  vec3 prettyLight(vec2 levels, vec3 tone, float up, float sun) {
    return vec3(0.012)
      + fillColor * reach(levels.y) * (0.8 + 0.2 * up)
      + sunColor * sun * smoothstep(0.0, 0.3, levels.y)
      + tone * lampStrength * reach(levels.x);
  }
  /** Bring bright colors under 1. Mostly each channel by itself, so that they turn golden and creamy. */
  vec3 tame(vec3 color) {
    float most = max(max(color.r, color.g), color.b);
    vec3 curved = mix(color, 0.4 + 0.45 * (1.0 - exp((0.4 - color) / 0.45)), step(0.4, color));
    float whole = most <= 0.4 ? most : 0.4 + 0.45 * (1.0 - exp((0.4 - most) / 0.45));
    return mix(color * whole / max(most, 1e-4), curved, 0.75);
  }
  /** Paler, as through hazy air. */
  vec3 soften(vec3 color) { return mix(vec3(dot(color, vec3(0.3, 0.6, 0.1))), color, 0.95); }
  /** Fade what lies behind the build into the sky. */
  vec3 haze(vec3 color, vec3 at) {
    vec3 toward = at - cameraPosition;
    float far = length(toward);
    return mix(color, backdrop(toward / far), 0.03 + 0.5 * (1.0 - exp(-max(far - hazeFrom, 0.0) / 45.0)));
  }
  vec2 scatter(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
  /** Thin lines where cells of wandering points meet, 0 to 1. */
  float ripples(vec2 p) {
    vec2 cell = floor(p);
    float first = 8.0;
    float second = 8.0;
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++) {
        vec2 other = cell + vec2(x, y);
        vec2 apart = other + 0.5 + 0.4 * sin(time * 0.6 + 6.2832 * scatter(other)) - p;
        float found = length(apart);
        if (found < first) { second = first; first = found; }
        else second = min(second, found);
      }
    return 1.0 - smoothstep(0.03, 0.085, second - first);
  }
  /** How high a pixel of a texture stands: its brightness, or that of the pixel asking where there is none. */
  float heightAt(sampler2D from, vec2 uv, float fallback) {
    vec4 found = textureLod(from, uv, 0.0);
    return found.a < 0.5 ? fallback : dot(found.rgb, vec3(0.3, 0.6, 0.1));
  }
  vec3 skyAt(vec3 direction) {
    return mix(horizonColor, zenithColor, smoothstep(0.0, 0.7, direction.y)) * mix(0.35, 1.0, smoothstep(-0.25, 0.05, direction.y));
  }
`;

/** Draw blocks in pretty light. Colors come out linear, and above 1 where a lamp shines. */
export function prettyBlocks(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 light;\nattribute vec2 surface;\nvarying vec2 levels;\nvarying vec2 made;\nattribute vec4 tone;\nvarying vec3 lampTone;\nvarying float finish;\nvarying vec3 worldAt;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nlevels = light / 15.0;\nmade = surface;\nlampTone = pow(tone.rgb, vec3(1.8));\nfinish = tone.a;\nworldAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\nvarying vec2 levels;\nvarying vec2 made;\nvarying vec3 lampTone;\nvarying float finish;\nvarying vec3 worldAt;\n${LIGHT}`)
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
      bool glass = made.y > 1.5 && made.y < 2.5;
      bool ember = made.y > 2.5;
      bool plain = !water && !glass;
      if (!water && !glass && diffuseColor.a < alphaTest) discard;
      // The game's fixed shade for each side comes out again: here the sun does that.
      float side = leaning ? 1.0 : dot(facing * facing, vec3(0.6, normal.y > 0.0 ? 1.0 : 0.5, 0.8));
      vec3 color = pow(clamp(diffuseColor.rgb * vColor / side, 0.0, 1.0), vec3(2.2));
      vec3 surfaceNormal = normal;
      vec3 toEye = normalize(cameraPosition - worldAt);
      float height = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
      #ifdef USE_MAP
      // Every pixel of a texture leans by how much brighter its neighbours are, as if the painting were carved.
      vec3 acrossX = dFdx(worldAt);
      vec3 acrossY = dFdy(worldAt);
      vec2 mapX = dFdx(vMapUv);
      vec2 mapY = dFdy(vMapUv);
      float pixels = 0.0625 * inversesqrt(max(max(dot(acrossX, acrossX), dot(acrossY, acrossY)), 1e-12));
      float relief = plain && !leaning ? smoothstep(1.5, 4.0, pixels) : 0.0;
      vec3 sideX = cross(acrossY, normal);
      vec3 sideY = cross(normal, acrossX);
      float area = dot(acrossX, sideX);
      if (relief > 0.0 && abs(area) > 1e-12) {
        vec3 along = facing.y > 0.5 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), normal));
        vec3 upward = cross(normal, along);
        vec2 stepAlong = (mapX * dot(along, sideX) + mapY * dot(along, sideY)) * 0.0625 / area;
        vec2 stepUpward = (mapX * dot(upward, sideX) + mapY * dot(upward, sideY)) * 0.0625 / area;
        float riseAlong = heightAt(map, vMapUv + stepAlong, height) - heightAt(map, vMapUv - stepAlong, height);
        float riseUpward = heightAt(map, vMapUv + stepUpward, height) - heightAt(map, vMapUv - stepUpward, height);
        surfaceNormal = normalize(normal - relief * 1.3 * (riseAlong * along + riseUpward * upward));
      }
      #endif
      float foam = 0.0;
      if (water && normal.y > 0.5) {
        vec2 p = worldAt.xz;
        vec2 slope = vec2(cos(p.x * 2.1 + p.y * 0.7 + time * 1.1) + 0.6 * cos(p.x * 4.3 - p.y * 3.1 + time * 1.7),
                          cos(p.y * 2.4 - p.x * 0.9 + time * 0.9) + 0.6 * cos(p.y * 4.9 + p.x * 2.7 - time * 1.4));
        surfaceNormal = normalize(vec3(slope.x * 0.05, 1.0, slope.y * 0.05));
        // In pixels, like everything else, and only here and there.
        vec2 pixel = (floor(p * 16.0) + 0.5) / 16.0;
        foam = ripples(pixel * 0.9 + slope * 0.12) * smoothstep(0.1, 0.9, sin(pixel.x * 0.9 + time * 0.2) * sin(pixel.y * 0.7 - pixel.x * 0.3) + 0.45);
      }
      if (water) color = waterColor;
      // Thin leaves and petals catch the sun from both sides.
      float unshaded = sunlight(worldAt, normal);
      float towardSun = dot(normal, sunDirection);
      float turned = plain ? max(dot(surfaceNormal, sunDirection), 0.0) * smoothstep(0.0, 0.12, towardSun) : max(towardSun, 0.0);
      float sun = unshaded * (leaning ? 0.65 : turned);
      vec3 light = prettyLight(levels, lampTone, normal.y, sun);
      // Out of the sun the carving shows in the light that comes back off the ground.
      if (plain) light *= 1.0 + 0.5 * dot(surfaceNormal - normal, normalize(vec3(-sunDirection.x, 0.5, -sunDirection.z)));
      vec3 shown = tame(soften(color * light));
      shown += 0.3 * foam * light;
      // Only the bright parts of a lamp shine, not its frame.
      float most = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b);
      float least = min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b);
      // Ore glows, the stone around it doesn't; nor do a flower's leaves.
      float vivid = smoothstep(0.18, 0.45, (most - least) / max(most, 1e-4)) * smoothstep(0.15, 0.5, most);
      if (made.y > 3.5) vivid *= step(diffuseColor.g, max(diffuseColor.r, diffuseColor.b));
      float shine = pow(made.x / 15.0, 2.0) * (ember ? vivid : smoothstep(0.25, 0.8, most));
      // Just over white, and deeper in color, so that a wall of lamps still shows what it is made of.
      shown = mix(shown, pow(color, vec3(1.6)) * 1.25, shine);
      float solidity = diffuseColor.a;
      if (plain && !leaning) {
        // Brighter pixels are the smoother ones.
        float gloss = finish * (0.55 + 0.9 * height) * (1.0 - shine);
        float glint = pow(max(dot(surfaceNormal, normalize(toEye + sunDirection)), 0.0), mix(6.0, 90.0, gloss)) * gloss * (0.4 + 1.4 * gloss);
        glint *= unshaded * smoothstep(0.0, 0.12, towardSun) * smoothstep(0.0, 0.3, levels.y);
        float grazing = 1.0 - clamp(dot(surfaceNormal, toEye), 0.0, 1.0);
        float mirror = gloss * (0.02 + 0.6 * pow(grazing, 4.0)) * smoothstep(0.0, 0.4, levels.y);
        shown = mix(shown, skyAt(reflect(-toEye, surfaceNormal)), mirror) + sunColor * mix(vec3(1.0), color + 0.15, 0.5) * glint;
      }
      if (water || glass) {
        vec3 mirrored = reflect(-toEye, surfaceNormal);
        float grazing = 1.0 - clamp(dot(surfaceNormal, toEye), 0.0, 1.0);
        float mirror = (water ? 0.015 : 0.05) + (water ? 0.6 : 0.55) * pow(grazing, 4.0);
        mirror *= smoothstep(0.0, 0.4, levels.y);
        float glint = pow(max(dot(mirrored, sunDirection), 0.0), water ? 240.0 : 500.0) * unshaded;
        if (water) solidity = 0.86 + 0.14 * foam;
        else if (solidity < alphaTest) solidity = 0.0;
        float whole = clamp(mirror + solidity * (1.0 - mirror) + glint, 0.02, 1.0);
        shown = (shown * solidity * (1.0 - mirror) + skyAt(mirrored) * mirror + sunColor * glint * 1.5) / whole;
        solidity = whole;
      }
      shown = haze(shown, worldAt);
      // One bad value would spread over the whole picture with the glow.
      diffuseColor = vec4(clamp(shown, 0.0, 16.0), solidity);`,
    );
}

/** Draw the ground in the same light, fading out at its edge. */
export function prettyGround(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 worldAt;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nworldAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\nvarying vec3 worldAt;\nuniform sampler2D groundMap;\nuniform sampler2D groundTones;\nuniform vec4 groundArea;\nuniform float fadeFrom;\nuniform float fadeTo;\n${LIGHT}`)
    .replace(
      "#include <colorspace_fragment>",
      /* glsl */ `
      vec2 groundUv = (worldAt.xz - groundArea.xy) / groundArea.zw;
      bool near = all(greaterThan(groundUv, vec2(0.0))) && all(lessThan(groundUv, vec2(1.0)));
      vec2 levels = near ? texture2D(groundMap, groundUv).rg : vec2(0.0, 1.0);
      float sun = sunlight(worldAt, vec3(0.0, 1.0, 0.0)) * sunDirection.y;
      vec3 tone = near ? pow(texture2D(groundTones, groundUv).rgb, vec3(1.8)) : vec3(0.0);
      vec3 lit = haze(tame(soften(diffuse * vec3(0.31, 0.215, 0.15) * prettyLight(levels, tone, 1.0, sun))), worldAt);
      gl_FragColor = vec4(mix(lit, backdrop(normalize(worldAt - cameraPosition)), smoothstep(fadeFrom, fadeTo, length(worldAt.xz))), 1.0);`,
    );
}

/** The sky, drawn behind everything whatever the camera does. */
export function createSky(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: { backdropLow: prettyUniforms.backdropLow, backdropHigh: prettyUniforms.backdropHigh, ahead: { value: new THREE.Matrix4() } },
    vertexShader: /* glsl */ `
      uniform mat4 ahead;
      varying vec3 toward;
      void main() {
        vec4 far = ahead * vec4(position.xy, 1.0, 1.0);
        toward = far.xyz / far.w - cameraPosition;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }`,
    fragmentShader: `varying vec3 toward;\n${BACKDROP}\nvoid main() { gl_FragColor = vec4(backdrop(normalize(toward)), 1.0); }`,
    depthTest: false,
    depthWrite: false,
  });
  const triangle = new THREE.BufferGeometry();
  triangle.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(triangle, material);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  sky.onBeforeRender = (_renderer, _scene, camera) => {
    material.uniforms.ahead.value.multiplyMatrices(camera.matrixWorld, (camera as THREE.PerspectiveCamera).projectionMatrixInverse);
  };
  return sky;
}
