import * as THREE from "three";
import { buildSchematicMesh, type McAssets, type MeshArrays, type VoxelHidden } from "../schem/meshBuild";
import { groundLight, type LightGrid } from "../schem/light";
import { gameLit, setGroundLight } from "./daylight";
import { parseSchematicBytes, type SchematicVolume } from "../schem/parseSchem";
import { drawSchematic, readSchematic, startBuildWorker } from "./buildWorker";

export type LoadedSchematic = {
  group: THREE.Group;
  display: THREE.Mesh;
  mesh: MeshArrays;
  /** Light in the blocks shown now. */
  grid: LightGrid;
  /** What is drawn: the schematic, or a copy with other blocks. */
  volume: SchematicVolume;
  /** The schematic as built, or the step of it showing. */
  original: SchematicVolume;
};

export function geometryFromArrays(mesh: MeshArrays, origin: MeshArrays): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(mesh.uvs, 2));
  geometry.setAttribute("color", new THREE.BufferAttribute(mesh.colors, 3));
  geometry.setAttribute("light", new THREE.BufferAttribute(mesh.lights, 2));
  geometry.setAttribute("surface", new THREE.BufferAttribute(mesh.surfaces, 2));
  geometry.setAttribute("tone", new THREE.BufferAttribute(mesh.tones, 4, true));
  const by = new THREE.Vector3(-origin.center[0], -origin.min[1], -origin.center[2]);
  geometry.translate(by.x, by.y, by.z);
  // The builder knows how large the build is: found here, every corner would be gone through twice more before the first frame.
  if (mesh.positions.length) {
    geometry.boundingBox = new THREE.Box3(new THREE.Vector3(...mesh.min).add(by), new THREE.Vector3(...mesh.max).add(by));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...mesh.center).add(by), mesh.radius);
  }
  const total = mesh.positions.length / 3;
  const opaque = mesh.opaqueVertices ?? total;
  if (opaque) geometry.addGroup(0, opaque, 0);
  if (total > opaque) geometry.addGroup(opaque, total - opaque, 1);
  return geometry;
}

export async function loadMcAssets(): Promise<{ assets: McAssets; texture: THREE.Texture }> {
  const root = "/mc-assets";
  const res = await fetch(root + "/states.json");
  if (!res.ok) throw new Error("Missing " + root + "/states.json — run tools/export_web_assets.py");
  const about = (await res.json()) as Omit<McAssets, "states"> & Partial<McAssets>;
  startBuildWorker();
  const assets: McAssets = { ...about, states: about.states ?? {} };
  const loader = new THREE.TextureLoader();
  const [texture, ...smaller] = await Promise.all(["atlas.png", ...(assets.mips ?? [])].map((name) => loader.loadAsync(`${root}/${name}`)));
  // The game multiplies shade, tint and light into the sRGB values as they are, so nothing converts them here.
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.NearestFilter;
  if (smaller.length) {
    // Made by the exporter: ones made here would blend each texture with its neighbours in the atlas.
    texture.mipmaps = [texture, ...smaller].map((each) => each.image as HTMLImageElement);
    texture.minFilter = THREE.NearestMipmapLinearFilter;
  } else texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  return { assets, texture };
}

export function disposeSchematic(scene: THREE.Scene, loaded: LoadedSchematic | null): void {
  if (!loaded) return;
  scene.remove(loaded.group);
  const total = loaded.mesh.positions.length / 3;
  const solid = loaded.mesh.opaqueVertices ?? total;
  const drawn = [solid > 0, total > solid];
  loaded.group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material, kind) => {
      if (mesh !== loaded.display || !drawn[kind] || kind >= kept.length) return material.dispose();
      kept[kind]?.dispose();
      kept[kind] = material;
    });
  });
}

/**
 * The last material that drew solid blocks, and the last that drew clear ones, of builds taken away. The renderer
 * deletes a shader with the last material that uses it, and a later build would then compile the same shader again
 * in its first frame. A build without clear blocks never had the shader for them, so each kind is kept by itself.
 */
const kept: (THREE.Material | null)[] = [null, null];

/** Phase timings of the most recent load (read by the dev probe). */
export let lastLoadPhases = { fetchMs: 0, parseMs: 0, meshMs: 0 };

/** Read a schematic without drawing it. */
export async function loadVolume(schemUrl: string): Promise<SchematicVolume> {
  const res = await fetch(schemUrl);
  if (!res.ok) throw new Error(`Could not load ${schemUrl}`);
  return parseSchematicBytes(new Uint8Array(await res.arrayBuffer()));
}

export async function loadSchematicMesh(
  schemUrl: string,
  assets: McAssets,
  texture: THREE.Texture,
  prepare: (volume: SchematicVolume) => SchematicVolume | Promise<SchematicVolume> = (volume) => volume,
): Promise<LoadedSchematic> {
  // High priority: the grid may have hundreds of thumbnail requests in flight.
  const t0 = performance.now();
  const res = await fetch(schemUrl, { priority: "high" } as RequestInit);
  if (!res.ok) throw new Error(`Could not load ${schemUrl}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const t1 = performance.now();
  const original = await readSchematic(bytes);
  const volume = await prepare(original);
  const t2 = performance.now();
  const mesh = await drawSchematic(volume, assets);
  const t3 = performance.now();
  lastLoadPhases = { fetchMs: Math.round(t1 - t0), parseMs: Math.round(t2 - t1), meshMs: Math.round(t3 - t2) };
  // Front faces only, as in game: back-to-back faces of touching blocks would otherwise fight for the same pixels.
  const material = gameLit(new THREE.MeshBasicMaterial({
    map: texture,
    vertexColors: true,
    alphaTest: 0.08,
    side: THREE.FrontSide,
  }));
  const display = new THREE.Mesh(geometryFromArrays(mesh, mesh), [material, gameLit(new THREE.MeshBasicMaterial({
    map: texture,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.08,
    side: THREE.FrontSide,
  }))]);
  display.castShadow = true;
  const group = new THREE.Group();
  group.name = "schematic";
  group.add(display);
  return { group, display, mesh, grid: mesh.grid, volume, original };
}

/** Rebuild display geometry for the current slice mask, keeping the original world offset. */
export function applySliceMask(loaded: LoadedSchematic, assets: McAssets, hidden?: VoxelHidden): void {
  const { volume, mesh: origin, display } = loaded;
  const built = buildSchematicMesh(
    volume.width,
    volume.height,
    volume.length,
    volume.blocks,
    volume.palette,
    assets,
    hidden,
    volume.stands,
  );
  display.geometry.dispose();
  display.geometry = geometryFromArrays(built, origin);
  loaded.grid = built.grid;
  lightGround(loaded);
}

/** Light the ground around a build from its lamps, and shade it under the build. */
export function lightGround(loaded: LoadedSchematic): void {
  const { center } = loaded.mesh;
  setGroundLight(groundLight(loaded.grid), loaded.volume.width / 2 - center[0], loaded.volume.length / 2 - center[2]);
}

export function schematicFocus(mesh: MeshArrays): { center: THREE.Vector3; extent: number } {
  const height = mesh.max[1] - mesh.min[1];
  return {
    center: new THREE.Vector3(0, height / 2, 0),
    extent: mesh.extent,
  };
}
