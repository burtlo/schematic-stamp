"""Where a library stamp came from and on what terms, for the viewer's Share mode.

Every source in import/sources.json gets a kind:
  bought      paid for: licensed to you for your own use
  ours        drawn in this repository (CC0), or our own drawing credited to its designer
  private     someone's own save shared privately
  unlicensed  free to download, but no licence stated (all rights stay with the maker)

A stamp may name its source with "sourceId" in stamp.json; otherwise it is matched by category
and by the stamp's source URL and author. When nothing says where it came from, that is what the viewer says too.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SOURCES_JSON = REPO / "import" / "sources.json"

OURS = "ours"
UNKNOWN = "unknown"
"""Not in the list of sources, which the viewer shows as "Source not recorded"."""
PACK_CUT = re.compile(r"-x\d+-z\d+(?:--.*)?$")
"""How stamps cut out of the harbour pack are named: by where they stood in it."""
OUR_AUTHORS = frozenset({"", "Buildprint"})
OURS_ENTRY = {"name": "Drawn in this repository", "licence": "CC0", "kind": "ours"}

URL_SOURCES = [
    ("abfielder", "abfielder-brewer"),
    ("cubiq", "cubiq"),
    ("planetminecraft", "planetminecraft-dropper-elevator"),
    ("youtube", "klausmond-elevators"),
]


def licence_kind(source: dict) -> str:
    licence = str(source.get("licence") or "").strip().lower()
    if source.get("paid"):
        return "bought"
    if licence.startswith("private"):
        return "private"
    if licence.startswith("our own") or licence.startswith("cc0"):
        return "ours"
    return "unlicensed"


def load_sources(path: Path = SOURCES_JSON) -> dict[str, dict]:
    """Source id -> {name, licence, kind}; always includes "ours"."""
    entries = {OURS: dict(OURS_ENTRY)}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return entries
    for source in data.get("sources", []):
        entries[source["id"]] = {
            "name": source.get("name") or source["id"],
            "licence": str(source.get("licence") or "").strip(),
            "kind": licence_kind(source),
        }
    return entries


def source_id(category: str, stamp_id: str, info: dict, sources: dict[str, dict], categories: dict[str, str]) -> str:
    """The id of the source a stamp came from; `categories` maps a category to its pack's source."""
    named = info.get("sourceId")
    if isinstance(named, str) and named in sources:
        return named
    if category in categories:
        return categories[category]
    if category != "redstone":
        return "girl-powers" if "girl-powers" in sources and PACK_CUT.search(stamp_id) else UNKNOWN
    url = str(info.get("source") or "")
    author = str(info.get("author") or "")
    for needle, sid in URL_SOURCES:
        if needle in url and sid in sources:
            return sid
    if "Audrey" in author and "whisper-cabinet" in sources:
        return "whisper-cabinet"
    return OURS if author in OUR_AUTHORS and not stamp_id.startswith("local-") else UNKNOWN


def category_sources(path: Path = SOURCES_JSON) -> dict[str, str]:
    """Categories that come whole from one pack (house packs), mapped to its source id."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {
        source["category"]: source["id"]
        for source in data.get("sources", [])
        if source.get("category") and source.get("category") != "redstone"
    }


def stamp_sources(library: Path, records: list[dict], path: Path = SOURCES_JSON) -> tuple[dict[str, dict], dict[str, str]]:
    """(sources used, stamp id -> source id) for the given catalog records."""
    sources = load_sources(path)
    by_category = category_sources(path)
    ids: dict[str, str] = {}
    for record in records:
        category = record["category"]
        info: dict = {}
        if category not in by_category:
            try:
                info = json.loads((library / category / record["id"] / "stamp.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                info = {}
        ids[record["id"]] = source_id(category, record["id"], info, sources, by_category)
    used = {sid: sources[sid] for sid in sorted(set(ids.values()) - {UNKNOWN})}
    return used, ids
