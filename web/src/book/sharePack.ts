import { zip, type Zippable } from "fflate";
import { readSteps } from "../viewer/buildSteps";

/** How a stamp's source lets you use it; written to catalog.json by tools/stamp_origin.py. */
export type LicenceKind = "bought" | "ours" | "private" | "unlicensed";

export type SourceInfo = { name: string; licence: string; kind: LicenceKind };

/** short names the licence; tiny fits under a picture tile; long is the tooltip. */
export const LICENCE_LABELS: Record<LicenceKind | "unknown", { short: string; tiny: string; long: string }> = {
  bought: { short: "Personal use", tiny: "Personal", long: "A paid pack: licensed for the buyer's own use" },
  ours: { short: "Free, credit", tiny: "Free", long: "Drawn in this repository: free for anyone, with credit" },
  private: { short: "Private", tiny: "Private", long: "Someone's own save, shared privately" },
  unlicensed: { short: "All rights reserved", tiny: "Reserved", long: "Free to download, but no licence stated: the maker keeps all rights" },
  unknown: { short: "Unknown", tiny: "Unknown", long: "Source not recorded" },
};

export function licenceOf(src: string | undefined, sources: Record<string, SourceInfo> | undefined): {
  kind: LicenceKind | "unknown";
  short: string;
  tiny: string;
  title: string;
} {
  const source = src ? sources?.[src] : undefined;
  const kind = source?.kind ?? "unknown";
  const text = LICENCE_LABELS[kind];
  // A named open licence (CC0, CC BY, MIT…) is shown as itself.
  const named = source?.licence && /^(CC0|CC[ -]BY|MIT|GPL|Apache|Unlicense)/i.test(source.licence) ? source.licence : "";
  const title = source ? `${text.long}. ${source.name}${source.licence ? ` (${source.licence})` : ""}` : text.long;
  return { kind, short: named || text.short, tiny: named || text.tiny, title };
}

/** Counts by licence kind, for the Share bar. */
export function licenceMix(srcs: (string | undefined)[], sources: Record<string, SourceInfo> | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const src of srcs) {
    const { short } = licenceOf(src, sources);
    counts.set(short, (counts.get(short) ?? 0) + 1);
  }
  return counts;
}

export type PackStamp = { id: string; category: string; name: string; schem: string; src?: string };

function credits(stamps: PackStamp[], sources: Record<string, SourceInfo> | undefined, infos: Map<string, any>): string {
  const lines = [
    "Stamp pack from Schematic Stamp",
    `${stamps.length} stamps, ${new Date().toISOString().slice(0, 10)}`,
    "",
    "Each stamp: its folder, who made it, where it came from and on what terms.",
    "",
  ];
  for (const stamp of stamps) {
    const info = infos.get(stamp.id) ?? {};
    const licence = licenceOf(stamp.src, sources);
    lines.push(`${stamp.category}/${stamp.id}  ${stamp.name}`);
    if (info.author) lines.push(`  by ${info.author}`);
    if (info.source) lines.push(`  from ${info.source}`);
    lines.push(`  ${licence.short}: ${licence.title}`, "");
  }
  return lines.join("\n");
}

/** Zip each stamp's schematic.schem and stamp.json with a credits file; onProgress gets (done, total). */
export async function buildPack(
  stamps: PackStamp[],
  sources: Record<string, SourceInfo> | undefined,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<Blob> {
  const files: Zippable = {};
  const infos = new Map<string, any>();
  let done = 0;
  const queue = [...stamps];
  const worker = async () => {
    for (let stamp = queue.shift(); stamp; stamp = queue.shift()) {
      const dir = `stamps/${stamp.category}/${stamp.id}`;
      const [schem, json] = await Promise.all([
        fetch(stamp.schem).then((res) => (res.ok ? res.arrayBuffer() : null)),
        fetch(stamp.schem.replace(/schematic\.schem$/, "stamp.json")).then((res) => (res.ok ? res.text() : null)),
      ]);
      if (schem) files[`${dir}/schematic.schem`] = [new Uint8Array(schem), { level: 0 }];
      if (json) {
        files[`${dir}/stamp.json`] = new TextEncoder().encode(json);
        try {
          const info = JSON.parse(json);
          infos.set(stamp.id, info);
          // The last step is schematic.schem itself, already in the pack.
          const steps = readSteps(info.steps).filter((step) => step.schem !== "schematic.schem");
          await Promise.all(steps.map(async (step) => {
            const res = await fetch(stamp.schem.replace(/schematic\.schem$/, step.schem));
            if (res.ok) files[`${dir}/${step.schem}`] = [new Uint8Array(await res.arrayBuffer()), { level: 0 }];
          }));
        } catch {
          /* credits without author */
        }
      }
      onProgress(++done, stamps.length);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  files["CREDITS.txt"] = new TextEncoder().encode(credits(stamps, sources, infos));
  const data = await new Promise<Uint8Array>((resolve, reject) =>
    zip(files, { level: 6 }, (error, out) => (error ? reject(error) : resolve(out))),
  );
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: "application/zip" });
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
