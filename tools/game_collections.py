"""Give the games your favorites and collections, so the BuildPrint Voice mod opens them: "show me benches".

    python tools/game_collections.py

Reads library/collections.json, which the stamp book keeps, and writes config/buildprintvoice-collections.json in each of
stamp.config.json's "voiceProfiles". A stamp in Favorites or a collection that a game lacks is put there too. Tags go
along as they are in the catalog; the mod skips stamps the game does not have.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from game_copy import game_file, older_files, put_in_games
from house_names import nickname_pool
from shopping_list import replace_json
from stamp_config import REPO, voice_profiles

LISTED = Path("config/buildprintvoice-collections.json")


def tag_lists(stamps: list[dict], older: dict[str, str]) -> list[dict]:
    """Each tag with its stamps. The old two-word names of house families are tags too, and are left out, as are tags
    too short to be said on purpose."""
    lists: dict[str, list[str]] = defaultdict(list)
    for stamp in stamps:
        for tag in stamp.get("tags") or []:
            if len(tag) > 2:
                lists[tag.lower()].append(file_of(stamp, older))
    for name in nickname_pool(offset=0):
        lists.pop(name, None)
    return [{"name": tag, "files": files} for tag, files in sorted(lists.items())]


def file_of(stamp: dict, older: dict[str, str]) -> str:
    return game_file(stamp["category"], stamp["id"], older)


def send_collections(repo: Path, profiles: list[Path]) -> dict:
    """Write the lists in these game folders: {"lists": how many, "added": stamps a game lacked, "problems": [...]}."""
    kept = json.loads((repo / "library/collections.json").read_text(encoding="utf-8"))
    stamps = json.loads((repo / "web/public/catalog.json").read_text(encoding="utf-8"))["stamps"]
    by_id = {stamp["id"]: stamp for stamp in stamps}

    def known(ids: list[str]) -> list[dict]:
        return [by_id[stamp] for stamp in ids if stamp in by_id]

    added, problems = 0, []
    wanted = {stamp["id"]: stamp for ids in (kept["favorites"], *(item["ids"] for item in kept["collections"])) for stamp in known(ids)}
    for stamp in wanted.values():
        folder = repo / "library" / stamp["category"] / stamp["id"]
        picture = repo / "build/library" / stamp["category"] / stamp["id"] / "preview_0.png"
        try:
            added += put_in_games(folder, picture, stamp["name"], profiles)["added"]
        except (OSError, ValueError) as error:
            problems.append(f"{stamp['name']}: {error}")
    older = older_files(repo / "library")
    lists = {
        "favorites": [file_of(stamp, older) for stamp in known(kept["favorites"])],
        "collections": [{"name": item["name"], "files": [file_of(stamp, older) for stamp in known(item["ids"])]} for item in kept["collections"]],
        "tags": tag_lists(stamps, older),
    }
    for profile in profiles:
        if (profile / "schematics").is_dir():
            (profile / LISTED).parent.mkdir(exist_ok=True)
            replace_json(profile / LISTED, lists)
    return {"lists": len(lists["collections"]), "added": added, "problems": problems}


if __name__ == "__main__":
    # A second working copy of the repo has a library of its own, which must not replace the games' lists.
    if (REPO / ".git").is_dir() and (REPO / "library/collections.json").is_file():
        print(json.dumps(send_collections(REPO, voice_profiles())))
    else:
        print(json.dumps({"skipped": True}))
