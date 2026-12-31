/** Where a stamp's drawn pictures look from, so that the 3D view can open at the same angle. As in tools/picture_angle.py. */
const TURN = 32;
const DOWN = 22;
const DOWN_FLAT = 38;

/** As the camera has it, in radians: `theta` around the build from its south side to the east, `phi` down from straight above. */
export type Look = { theta: number; phi: number };
export const USUAL_LOOK: Look = { theta: 0.7, phi: 1.05 };

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** `front` counts quarter turns from the south side, `size` is like 27×21×33, and `picture` is which of the four it is. */
export function pictureLook(front: number | undefined, size: string | undefined, picture = 0): Look {
  const [width, height, length] = (size ?? "").split(/\D+/).map(Number);
  if (front === undefined || !width || !height || !length) return USUAL_LOOK;
  const flat = Math.min(1, Math.max(0, (0.5 - height / Math.max(width, length)) / 0.4));
  const around = front * 90 + (front === 0 || front === 3 ? TURN : -TURN) + picture * 90;
  return { theta: rad(((around + 180) % 360) - 180), phi: rad(90 - DOWN - (DOWN_FLAT - DOWN) * flat) };
}
