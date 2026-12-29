"""
Machine-specific paths, read from stamp.config.json at the repo root (git-ignored) or environment variables.

    {
      "minecraftJar": "C:/.../versions/26.2/26.2.jar",    # or STAMP_MC_JAR
      "gameProfile": "C:/.../profiles/Survival with Audrey",      # or STAMP_GAME_PROFILE
      "voiceProfiles": ["C:/.../profiles/Survival with Audrey"],  # or STAMP_VOICE_PROFILES, split by ;  optional
      "resourcePack": "Redstone Tweaks 2.5.6.zip"                 # or STAMP_RESOURCE_PACK; optional
    }

Copy stamp.config.example.json to stamp.config.json and fill in your own paths. Without a configured jar the
newest client jar found in the usual Modrinth and vanilla launcher folders is used.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONFIG_PATH = REPO / "stamp.config.json"


def load() -> dict:
    """The config file's values, or {} when there is no file."""
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _setting(env: str, key: str) -> Path | None:
    value = os.environ.get(env) or load().get(key)
    return Path(os.path.expandvars(os.path.expanduser(str(value)))) if value else None


def resource_pack() -> Path | None:
    """The resource pack every rendered output uses, or None for vanilla.

    Set by STAMP_RESOURCE_PACK or "resourcePack": a path to a ZIP, or just its file name to use the pack from the
    game profile's resourcepacks/ folder. Unset or empty means vanilla.
    """
    value = os.environ.get("STAMP_RESOURCE_PACK") or load().get("resourcePack")
    if not value:
        return None
    pack = Path(os.path.expandvars(os.path.expanduser(str(value))))
    folder = profile_dir("resourcepacks")
    if not pack.is_absolute() and len(pack.parts) == 1 and folder:
        return folder / pack
    return pack


def pack_signature() -> str:
    """Identifies the current pack, so renders made with another pack (or none) count as stale."""
    pack = resource_pack()
    if not pack or not pack.is_file():
        return "vanilla"
    stat = pack.stat()
    return f"{pack.name}|{stat.st_size}|{int(stat.st_mtime)}"


def _launcher_jars() -> list[Path]:
    homes: list[Path] = []
    appdata = os.environ.get("APPDATA")
    if appdata:
        homes += [Path(appdata) / "ModrinthApp" / "meta" / "versions", Path(appdata) / ".minecraft" / "versions"]
    homes += [
        Path.home() / ".minecraft" / "versions",
        Path.home() / "Library" / "Application Support" / "minecraft" / "versions",
    ]
    jars = [jar for home in homes if home.is_dir() for jar in home.glob("*/*.jar")]
    return sorted(jars, key=lambda jar: jar.stat().st_mtime, reverse=True)


def minecraft_jar() -> Path:
    """The Minecraft client jar whose models, textures and names the tools read."""
    configured = _setting("STAMP_MC_JAR", "minecraftJar")
    if configured:
        return configured
    found = _launcher_jars()
    return found[0] if found else REPO / "minecraft-client.jar"


def game_profile() -> Path | None:
    """The game folder (a launcher profile) that holds mods/, schematics/ and schematic-stamp/, if configured."""
    return _setting("STAMP_GAME_PROFILE", "gameProfile")


def voice_profiles() -> list[Path]:
    """The game folders that get a copy of every stamp made with "Save as", for BuildPrint Voice to list."""
    if "STAMP_VOICE_PROFILES" in os.environ:
        values = os.environ["STAMP_VOICE_PROFILES"].split(";")
    else:
        values = load().get("voiceProfiles") or []
        values = values if isinstance(values, list) else [values]
    return [Path(os.path.expandvars(os.path.expanduser(str(value).strip()))) for value in values if str(value).strip()]


def photo_profile() -> Path | None:
    """The game folder whose shaders and resource packs photos of stamps are taken with (tools/photos.py)."""
    return _setting("STAMP_PHOTO_PROFILE", "photoProfile")


def profile_dir(name: str) -> Path | None:
    """A folder inside the configured game profile, or None."""
    profile = game_profile()
    return profile / name if profile else None
