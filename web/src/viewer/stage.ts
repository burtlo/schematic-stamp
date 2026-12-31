/** How much room a build needs around it: ground to stand on, a shadow that covers it, and how far the camera sees. */

/** Radius of the ground under anything up to 40 blocks across. */
export const GROUND_RADIUS = 40;
/** Half the width of the shadow under the same. */
const SHADOW_REACH = 24;
/** Where the light comes from. */
export const LIGHT_FROM: [number, number, number] = [8, 16, 10];
/** Height of the light over a step along it. */
const LIGHT_RISE = LIGHT_FROM[1] / Math.hypot(...LIGHT_FROM);

export type Stage = {
  ground: number;
  /** Half the width of the square the light's shadow covers. */
  shadow: number;
  /** How deep that shadow goes, down to the ground beyond the build. */
  shadowDepth: number;
  shadowPixels: number;
  /** Nearest and farthest the camera sees. */
  near: number;
  far: number;
};

/** The room a build needs whose corners are `extent` blocks apart. */
export function stageFor(extent: number): Stage {
  const radius = Math.max(0, extent) / 2;
  const ground = Math.max(GROUND_RADIUS, radius * 2);
  const shadow = Math.max(SHADOW_REACH, radius + 1);
  return {
    ground,
    shadow,
    shadowDepth: 2 * shadow + (2 * shadow) / LIGHT_RISE,
    shadowPixels: shadow > 40 ? 4096 : 2048,
    // A little farther off for big builds, or their far walls flicker; never so far that zooming in cuts a block open.
    near: Math.min(0.5, Math.max(0.1, extent / 400)),
    // On a narrow screen the camera stands up to three times as far back (cameraToolbar.ts).
    far: Math.max(500, extent * 24),
  };
}

/** The angle to the ground nearest to `phi` that the camera may stand at: never over the top, never under the ground. */
export function tiltWithin(phi: number, lowest: number): number {
  return Math.min(lowest, Math.max(0.01, phi));
}

/** How much farther back the camera stands so a build fits the width of a view taller than it is wide. */
export function stepBack(aspect: number, verticalFov: number): number {
  if (!(aspect > 0) || aspect >= 1) return 1;
  const half = (verticalFov * Math.PI) / 360;
  return Math.min(3, Math.sin(half) / Math.sin(Math.atan(Math.tan(half) * aspect)));
}
