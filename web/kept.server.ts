import fs from "node:fs";
import path from "node:path";
import { applyChange, isChange, isKept, type Kept } from "./src/book/kept";

/** Favorites and collections, in a file beside the stamps. Made with the first change. */
export class KeptFile {
  constructor(private readonly file: string) {}

  /** What is kept. A file that cannot be read is an error, so that it is never written over. */
  read(): Kept {
    if (!fs.existsSync(this.file)) return { favorites: [], collections: [] };
    const kept: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"));
    if (!isKept(kept)) throw new Error(`${path.basename(this.file)} is not a list of collections`);
    return { favorites: kept.favorites, collections: kept.collections };
  }

  /** Apply a browser's changes; the file as it was stays beside it as .bak. */
  change(body: unknown): { kept: Kept; changed: boolean } {
    const changes = (body as { changes?: unknown })?.changes;
    if (!Array.isArray(changes) || !changes.every(isChange)) throw new Error("Not a change to favorites or collections");
    const before = this.read();
    const kept = changes.reduce(applyChange, before);
    const changed = JSON.stringify(kept) !== JSON.stringify(before);
    if (changed) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(kept, null, 2) + "\n");
      fs.renameSync(`${this.file}.tmp`, this.file);
    }
    return { kept, changed };
  }
}
