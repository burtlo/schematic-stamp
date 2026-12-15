/**
 * Three.js scene: camera, lights, ground, renderer.
 * Camera and lighting follow the character editor viewer, without character/skin tools.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export type SceneContext = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  ground: THREE.Mesh;
  container: HTMLElement;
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

  addLights(scene);
  const ground = addGround(scene);

  window.addEventListener("resize", () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  });

  return { scene, camera, renderer, controls, ground, container };
}

export function addLights(scene: THREE.Scene): void {
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x202030, 1.0);
  hemiLight.position.set(0, 4, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
  dirLight.position.set(8, 16, 10);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 80;
  dirLight.shadow.camera.left = -24;
  dirLight.shadow.camera.right = 24;
  dirLight.shadow.camera.top = 24;
  dirLight.shadow.camera.bottom = -24;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0xffffff, 0.35);
  fillLight.position.set(0, -6, 4);
  scene.add(fillLight);
}

export function addGround(scene: THREE.Scene): THREE.Mesh {
  const geo = new THREE.CircleGeometry(40, 64);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1b1f3b,
    metalness: 0.0,
    roughness: 0.8,
  });
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  return ground;
}

export function startLoop(ctx: SceneContext, onFrame?: () => void): void {
  const tick = () => {
    ctx.controls.update();
    ctx.renderer.render(ctx.scene, ctx.camera);
    onFrame?.();
    requestAnimationFrame(tick);
  };
  tick();
}
