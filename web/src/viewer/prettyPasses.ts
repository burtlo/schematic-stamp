/** Contact shading and far blur for the pretty view: three.js's own passes, fed with the depth the scene was drawn with. */
import * as THREE from "three";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { BokehShader } from "three/examples/jsm/shaders/BokehShader.js";

/** Parts of GTAOPass its types leave out. */
type Insides = {
  setGBuffer(depth: THREE.Texture, normals?: THREE.Texture): void;
  renderPass(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget | null): void;
  blendMaterial: THREE.ShaderMaterial;
  pdRenderTarget: THREE.WebGLRenderTarget;
};

/** How far apart surfaces may be to shade each other, in blocks. */
const REACH = 0.8;
const CONTACT = 0.8;

/** Soft shade where blocks meet, drawn at half size. */
export class ContactShade extends GTAOPass {
  amount = 1;

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    super(scene, camera, 1, 1);
    this.needsSwap = false;
    this.output = GTAOPass.OUTPUT.Off;
    this.updateGtaoMaterial({ radius: REACH, distanceExponent: 1.4, thickness: 1, scale: 1.1, samples: 12, screenSpaceRadius: false });
    this.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 12 });
  }

  override setSize(width: number, height: number): void {
    super.setSize(Math.max(1, Math.round(width / 2)), Math.max(1, Math.round(height / 2)));
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const inside = this as unknown as Insides;
    inside.setGBuffer(readBuffer.depthTexture!);
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    // Its own output copies the whole picture to shade the copy; shading the picture itself does the same.
    inside.blendMaterial.uniforms.intensity.value = CONTACT * this.amount;
    inside.blendMaterial.uniforms.tDiffuse.value = inside.pdRenderTarget.texture;
    inside.renderPass(renderer, inside.blendMaterial, this.renderToScreen ? null : readBuffer);
  }
}

/** Blurs what is much nearer or farther than the build, as a camera close to a small model does. */
export class FarBlur extends ShaderPass {
  amount = 0;
  /** How far away things are sharp, and how far before and behind that they stay nearly so. */
  focus = 20;
  depth = 10;

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super({ ...BokehShader, defines: { ...BokehShader.defines, DEPTH_PACKING: 0 } }, "tColor");
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const { uniforms } = this;
    uniforms.tDepth.value = readBuffer.depthTexture;
    uniforms.focus.value = this.focus;
    uniforms.aspect.value = this.camera.aspect;
    uniforms.aperture.value = (0.006 * this.amount) / this.depth;
    uniforms.maxblur.value = 0.01 * this.amount;
    uniforms.nearClip.value = this.camera.near;
    uniforms.farClip.value = this.camera.far;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}
