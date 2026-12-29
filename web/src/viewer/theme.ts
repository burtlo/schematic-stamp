/**
 * Bright / dark theme: sets <html data-theme> for the CSS tokens in styles.css and recolours the 3D scene.
 * Same names and storage shape as the character editor's theme.
 */
import * as THREE from "three";
import { prettyUniforms } from "./prettyLight";
import { isNight, onNightChange } from "./daylight";

export type Theme = "bright" | "dark";

const STORAGE_KEY = "stamp-book:theme";

const SCENE: Record<Theme, { background: number; night: number; ground: number }> = {
  bright: { background: 0xcfe6ff, night: 0x0d1430, ground: 0x9fcf86 },
  dark: { background: 0x050710, night: 0x050710, ground: 0x1b1f3b },
};

function stored(): Theme {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "bright" || value === "dark") return value;
  } catch {
    /* storage unavailable */
  }
  return "dark";
}

let current: Theme = stored();
let sceneTarget: { scene: THREE.Scene; ground: THREE.Mesh } | null = null;
const listeners = new Set<(theme: Theme) => void>();

document.documentElement.dataset.theme = current;

export function getTheme(): Theme {
  return current;
}

export function onThemeChange(fn: (theme: Theme) => void): void {
  listeners.add(fn);
}

function paintScene(): void {
  if (!sceneTarget) return;
  const colors = SCENE[current];
  const backdrop = new THREE.Color(isNight() ? colors.night : colors.background);
  sceneTarget.scene.background = backdrop;
  prettyUniforms.backdropColor.value.copy(backdrop);
  const material = sceneTarget.ground.material as THREE.MeshStandardMaterial;
  material.color.setHex(colors.ground);
}

onNightChange(paintScene);

export function setTheme(theme: Theme): void {
  current = theme;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* keeps the theme for this visit */
  }
  paintScene();
  listeners.forEach((fn) => fn(theme));
}

export function toggleTheme(): void {
  setTheme(current === "bright" ? "dark" : "bright");
}

/** Call once the scene exists so its sky and ground follow the theme. */
export function bindSceneTheme(scene: THREE.Scene, ground: THREE.Mesh): void {
  sceneTarget = { scene, ground };
  paintScene();
}
