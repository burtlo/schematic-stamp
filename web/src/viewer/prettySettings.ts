/** How strong each effect of the pretty view is. 1 is as it was made to look; kept in the browser. */
export type PrettyAmount = "rays" | "clouds" | "haze" | "glow" | "ember" | "shine" | "relief" | "mirror" | "contact" | "blur";
export type PrettySwitch = "drift" | "sway" | "daySky";
export type PrettySettings = Record<PrettyAmount, number> & Record<PrettySwitch, boolean>;

export const MOST = 2;

export const PRETTY_AMOUNTS: { id: PrettyAmount; name: string; about: string }[] = [
  { id: "rays", name: "Sun rays", about: "Beams of sunlight through windows, leaves and gaps" },
  { id: "clouds", name: "Clouds", about: "In the sky, and mirrored in water and glass" },
  { id: "haze", name: "Haze", about: "How much the far side fades into the sky" },
  { id: "glow", name: "Lamp glow", about: "The soft light around lamps and glints" },
  { id: "ember", name: "Ore and flower glow", about: "Ores, redstone blocks and petals that shine by themselves" },
  { id: "shine", name: "Shine", about: "Sunlight on metal, ice and polished stone" },
  { id: "relief", name: "Relief", about: "How deep the textures look carved" },
  { id: "mirror", name: "Reflections", about: "How much sky water and glass show" },
  { id: "contact", name: "Contact shading", about: "Soft shade in corners and under edges" },
  { id: "blur", name: "Far blur", about: "Blurs what is far from the middle, like a photo of a small model; water and glass blur with what is behind them" },
];

export const PRETTY_SWITCHES: { id: PrettySwitch; name: string; about: string }[] = [
  { id: "drift", name: "Clouds move", about: "Draws all the time, which uses more power" },
  { id: "sway", name: "Leaves and plants sway", about: "Draws all the time, which uses more power" },
  { id: "daySky", name: "Day sky in dark mode", about: "A bright sky and green ground around the build in dark mode too" },
];

export const PRETTY_DEFAULTS: PrettySettings = { rays: 1, clouds: 1, haze: 1, glow: 1, ember: 1, shine: 1, relief: 1, mirror: 1, contact: 1, blur: 0, drift: false, sway: false, daySky: false };

const KEY = "schematic-stamp-pretty-settings";

/** Settings from what was stored; anything missing or odd is as it was made to look. */
export function readPretty(stored: string | null): PrettySettings {
  const settings = { ...PRETTY_DEFAULTS };
  let found: Record<string, unknown>;
  try {
    found = Object(JSON.parse(stored ?? "{}"));
  } catch {
    return settings;
  }
  for (const { id } of PRETTY_AMOUNTS) {
    const value = found[id];
    if (typeof value === "number" && Number.isFinite(value)) settings[id] = Math.min(MOST, Math.max(0, value));
  }
  for (const { id } of PRETTY_SWITCHES) if (typeof found[id] === "boolean") settings[id] = found[id];
  return settings;
}

/** Only what was changed, so that what was left alone follows when the look gets better. */
export function changedPretty(settings: PrettySettings): Partial<PrettySettings> {
  return Object.fromEntries(Object.entries(settings).filter(([id, value]) => value !== PRETTY_DEFAULTS[id as keyof PrettySettings]));
}

export function loadPretty(): PrettySettings {
  try {
    return readPretty(localStorage.getItem(KEY));
  } catch {
    return { ...PRETTY_DEFAULTS };
  }
}

export function savePretty(settings: PrettySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(changedPretty(settings)));
  } catch {
    /* keeps the settings for this visit */
  }
}
