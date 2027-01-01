"""Leave one palette of each house in the game folders, so BuildPrint opens faster.

    python tools/slim_games.py            say what would move (changes nothing)
    python tools/slim_games.py --apply    move the other palettes out of schematics/ into schematics-set-aside/
    python tools/slim_games.py --undo     move them all back

BuildPrint looks at every file in schematics/ each time it opens, and at every file of the open folder about twice a
second. Nothing is deleted, and a file stays when the library has no identical copy, or when a placement, a favorite, a
nickname or the history in that game mentions it. "Put in BuildPrint" in the viewer's Design tab brings single palettes
back, under the same spoken names.
"""
from __future__ import annotations

import argparse
import filecmp
import json
from pathlib import Path

from shopping_list import DEFAULT_LIBRARY, WEB_CATALOG
from stamp_config import voice_profiles

ASIDE = "schematics-set-aside"


def mentioned(profile: Path) -> str:
    """Everything the game remembers about builds, as one lower case text to look file names up in."""
    config = profile / "config"
    files = [*(config / "buildprint").glob("placements/*.json*"), config / "buildprint/library.json", config / "buildprintvoice-personal.json"]
    return "\n".join(f.read_text(encoding="utf-8", errors="replace").lower() for f in files if f.is_file())


def extras(profile: Path, library: Path, stamps: list[dict]) -> list[Path]:
    """Files in a game's schematics folder that are another palette of a build that stays, relative to that folder."""
    root = profile / "schematics"
    memory = mentioned(profile)
    found = []
    kept: dict[tuple, str] = {}
    for stamp in stamps:
        if not stamp.get("shape"):
            continue
        # One palette of each version of a build: an empty house is no spare of a furnished one.
        shape = kept.setdefault((stamp["category"], stamp["shape"], stamp.get("version")), stamp["id"])
        if shape == stamp["id"]:
            continue
        file = Path(stamp["category"]) / f"{stamp['id']}.schem"
        if (root / stamp["category"] / f"{shape}.schem").is_file() and (root / file).is_file() \
                and file.name.lower() not in memory \
                and filecmp.cmp(root / file, library / stamp["category"] / stamp["id"] / "schematic.schem", shallow=False):
            found.append(file)
    return found


def move(files: list[Path], source: Path, target: Path) -> int:
    """Move files between two folders of one game; one that is already at the target stays where it is."""
    moved = 0
    for file in files:
        if (target / file).exists():
            continue
        (target / file).parent.mkdir(parents=True, exist_ok=True)
        (source / file).rename(target / file)
        moved += 1
    return moved


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="move the files")
    parser.add_argument("--undo", action="store_true", help="move every file back")
    parser.add_argument("--profile", type=Path, action="append", help='a game folder (default: "voiceProfiles" in stamp.config.json)')
    args = parser.parse_args()
    stamps = json.loads(WEB_CATALOG.read_text(encoding="utf-8"))["stamps"]
    for profile in args.profile or voice_profiles():
        root, aside = profile / "schematics", profile / ASIDE
        if args.undo:
            files = [f.relative_to(aside) for f in aside.rglob("*.schem")]
            print(f"{profile.name}: moved {move(files, aside, root)} of {len(files)} back")
            continue
        files = extras(profile, DEFAULT_LIBRARY, stamps)
        total = sum(1 for f in root.rglob("*") if f.is_file())
        if args.apply:
            print(f"{profile.name}: moved {move(files, root, aside)} files to {ASIDE}, {total - len(files)} stay")
        else:
            print(f"{profile.name}: {len(files)} of {total} files would move to {ASIDE}, {total - len(files)} would stay")


if __name__ == "__main__":
    main()
