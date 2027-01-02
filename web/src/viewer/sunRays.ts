/**
 * Beams of sunlight in the air for the pretty view. Each pixel looks along its line of sight and asks the sun's shadow
 * map how much of the air before it is lit. Drawn at half size and blurred: light in the air has no sharp edges.
 */
import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { prettyUniforms } from "./prettyLight";

const FILL_VIEW = /* glsl */ `
  varying vec2 at;
  void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class SunRays extends Pass {
  /** How strong the beams are; 1 is as they were made to look. */
  amount = 1;
  /** The ball of air around the build that the shadow map covers. */
  readonly air = new THREE.Vector4(0, 0, 0, 1);
  private readonly half = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly march = new THREE.ShaderMaterial({
    uniforms: {
      sunMap: prettyUniforms.sunMap,
      sunMatrix: prettyUniforms.sunMatrix,
      sunDirection: prettyUniforms.sunDirection,
      depthMap: { value: null as THREE.Texture | null },
      toWorld: { value: new THREE.Matrix4() },
      eye: { value: new THREE.Vector3() },
      air: { value: this.air },
      amount: { value: 1 },
    },
    vertexShader: FILL_VIEW,
    fragmentShader: /* glsl */ `
      varying vec2 at;
      uniform highp sampler2DShadow sunMap;
      uniform highp sampler2D depthMap;
      uniform mat4 sunMatrix;
      uniform mat4 toWorld;
      uniform vec3 sunDirection;
      uniform vec3 eye;
      uniform vec4 air;
      uniform float amount;
      const int STEPS = 24;
      /** A 4 by 4 pattern whose every square holds each sixteenth once, so that a blur of that size leaves none of it. */
      float scattered(ivec2 p) {
        int x = p.x & 3;
        int y = p.y & 3;
        int mixed = x ^ y;
        return (float(((mixed & 1) << 3) | ((y & 1) << 2) | ((mixed & 2)) | ((y & 2) >> 1)) + 0.5) / 16.0;
      }
      void main() {
        gl_FragColor = vec4(0.0);
        vec4 end = toWorld * vec4(vec3(at, texture2D(depthMap, at).r) * 2.0 - 1.0, 1.0);
        vec3 line = end.xyz / end.w - eye;
        float far = length(line);
        vec3 along = line / far;
        vec3 apart = eye - air.xyz;
        float middle = -dot(apart, along);
        float inside = air.w * air.w - dot(apart, apart) + middle * middle;
        if (inside <= 0.0) return;
        float from = max(middle - sqrt(inside), 0.0);
        float to = min(middle + sqrt(inside), far);
        if (to <= from) return;
        float stride = (to - from) / float(STEPS);
        float lit = 0.0;
        float whole = 0.0;
        float turn = scattered(ivec2(gl_FragCoord.xy));
        for (int i = 0; i < STEPS; i++) {
          vec3 here = eye + along * (from + (float(i) + turn) * stride);
          vec3 off = (here - air.xyz) / air.w;
          float thick = max(1.0 - dot(off, off), 0.0);
          vec3 spot = (sunMatrix * vec4(here, 1.0)).xyz;
          lit += thick * textureLod(sunMap, vec3(spot.xy, spot.z - 0.001), 0.0);
          whole += thick;
        }
        if (whole <= 0.0) return;
        // Beams are seen against shade. Air that is lit nearly all the way through would only be a pale veil.
        float shade = 1.0 - lit / whole;
        float beam = lit * stride / air.w * smoothstep(0.2, 0.85, shade);
        float toward = 0.5 + 0.5 * dot(along, sunDirection);
        gl_FragColor = vec4(vec3(1.0, 0.8, 0.48) * min(amount * beam * (0.22 + 0.5 * toward * toward), 0.85), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  private readonly add = new THREE.ShaderMaterial({
    uniforms: { rays: { value: this.half.texture }, pixel: { value: new THREE.Vector2(1, 1) } },
    vertexShader: FILL_VIEW,
    fragmentShader: /* glsl */ `
      varying vec2 at;
      uniform sampler2D rays;
      uniform vec2 pixel;
      void main() {
        vec3 sum = texture2D(rays, at + pixel * vec2(-1.0, -1.0)).rgb + texture2D(rays, at + pixel * vec2(1.0, -1.0)).rgb
          + texture2D(rays, at + pixel * vec2(-1.0, 1.0)).rgb + texture2D(rays, at + pixel * vec2(1.0, 1.0)).rgb;
        gl_FragColor = vec4(sum * 0.25, 0.0);
      }`,
    // Light on top of what is there, that never makes it brighter than white.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    depthTest: false,
    depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.march);

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = false;
  }

  setSize(width: number, height: number): void {
    this.half.setSize(Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2)));
    this.add.uniforms.pixel.value.set(1 / this.half.width, 1 / this.half.height);
  }

  render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const { uniforms } = this.march;
    uniforms.depthMap.value = readBuffer.depthTexture;
    uniforms.toWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    uniforms.eye.value.setFromMatrixPosition(this.camera.matrixWorld);
    uniforms.amount.value = this.amount;
    const clears = renderer.autoClear;
    renderer.autoClear = false;
    this.quad.material = this.march;
    renderer.setRenderTarget(this.half);
    this.quad.render(renderer);
    this.quad.material = this.add;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.quad.render(renderer);
    renderer.autoClear = clears;
  }

  dispose(): void {
    this.half.dispose();
    this.march.dispose();
    this.add.dispose();
    this.quad.dispose();
  }
}
