"""
One entry point for the whole pipeline: `npm run stamp -- <command>` (or `python tools/stamp.py <command>`).

    doctor              check Python packages, Node, the Minecraft jar, the configured paths and whether a build is due
    sources             list import/sources.json and which sources are on disk and imported
    fetch [id ...|--all] download sources that offer their files; say where to get the rest (no ids: just list)
    import [id ...]     turn sources into library stamps (skips ones already imported; --force redoes them)
    generate [name ...] make our own circuits, brewer variants, gradient rows and trees from code (in order; skips steps whose input is missing)
    build               previews -> thumbnails -> catalog and guides -> web assets (only what changed)
    photos              photograph stamps in the real game, to use as their pictures (tools/photos.py --help)
    check [--browser]   redstone lint and every test; --browser adds the Playwright tests

Each step runs the existing tool script, so every tool still works on its own; see docs/pipeline.md.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

import stamp_config

REPO = stamp_config.REPO
TOOLS = REPO / "tools"
IMPORT = REPO / "import"
LIBRARY = REPO / "library"
BUILT = REPO / "build" / "library"
WEB_PUBLIC = REPO / "web" / "public"
MANIFEST = IMPORT / "sources.json"


def circuit_tests():
    """The circuit test tools, loaded only when a command needs them."""
    import circuit_tests as module

    return module


def run(script: str, *args: object, cwd: Path = REPO) -> bool:
    """Run a tool script with this interpreter; True when it succeeds."""
    command = [sys.executable, str(TOOLS / script), *[str(a) for a in args]]
    print(f"\n$ {' '.join(command[1:])}", flush=True)
    env = {**os.environ, "PYTHONPATH": str(TOOLS)}
    return subprocess.run(command, cwd=cwd, env=env).returncode == 0


def load_sources() -> list[dict]:
    return json.loads(MANIFEST.read_text(encoding="utf-8"))["sources"]


def source_folder(source: dict) -> Path:
    """Where a source's files are: a path in stamp.config.json sources.<id>, else import/<folder>."""
    override = (stamp_config.load().get("sources") or {}).get(source["id"])
    return Path(override) if override else IMPORT / source["folder"]


def imported(source: dict) -> bool:
    """Whether the stamps a source makes are already in the library."""
    if source.get("items"):
        return all((LIBRARY / source["category"] / item["id"] / "schematic.schem").is_file() for item in source["items"])
    marker = source.get("marker") or source.get("category")
    if not marker:
        return False
    if "/" in marker:
        return (LIBRARY / marker / "schematic.schem").is_file()
    return any((LIBRARY / marker).glob("*/schematic.schem"))


def build_due() -> list[str]:
    """What `stamp build` still has to do, e.g. after a pull brought new stamps or changed how blocks are drawn."""
    def modified(path: Path) -> float:
        return path.stat().st_mtime if path.is_file() else 0.0

    schems = list(LIBRARY.glob("*/*/schematic.schem"))
    if not schems:
        return []
    due = []
    unbuilt = 0
    for schem in schems:
        folder = BUILT / schem.parent.relative_to(LIBRARY)
        fresh = modified(folder / "preview_3.png") >= modified(schem)
        unbuilt += not (fresh and (folder / "thumb.webp").is_file() and (folder / "materials.json").is_file())
    if unbuilt:
        due.append(f"{unbuilt} of {len(schems)} stamps have no up-to-date preview or shopping list")
    newest = max(modified(path) for schem in schems for path in (schem, schem.with_name("stamp.json")))
    if modified(WEB_PUBLIC / "catalog.json") < max(newest, modified(TOOLS / "shopping_list.py")):
        due.append("the viewer's catalog is older than the library or the code that writes it")
    if modified(REPO / "guides" / "catalog.js") < newest:
        due.append("the printable guides are older than the library")
    exporters = [TOOLS / "mc_block_models.py", TOOLS / "export_web_assets.py", TOOLS / "swap_blocks.py", TOOLS / "recipes.py"]
    if modified(WEB_PUBLIC / "mc-assets" / "states.json") < max(modified(path) for path in exporters):
        due.append("the viewer's block models are older than the code that draws them")
    return due


def cmd_doctor(_: argparse.Namespace) -> int:
    problems = 0

    def report(ok: bool, what: str, fix: str = "") -> None:
        nonlocal problems
        problems += 0 if ok else 1
        print(f"  {'ok ' if ok else 'NO '} {what}" + ("" if ok or not fix else f"\n       {fix}"))

    print("Python")
    report(sys.version_info >= (3, 11), f"Python {sys.version.split()[0]}", "Use Python 3.11 or newer (3.13 is tested)")
    for module, package in [("nbtlib", "nbtlib"), ("numpy", "numpy"), ("PIL", "pillow"), ("glm", "PyGLM"), ("moderngl", "moderngl")]:
        report(importlib.util.find_spec(module) is not None, f"{package}", f"pip install -r tools/requirements.txt")
    print("Programs")
    report(shutil.which("node") is not None, "Node.js", "Install Node 20+ (for the web viewer)")
    print("Paths (stamp.config.json or environment)")
    jar = stamp_config.minecraft_jar()
    report(jar.is_file(), f"Minecraft client jar: {jar}", "Set minecraftJar in stamp.config.json (copy stamp.config.example.json)")
    profile = stamp_config.game_profile()
    report(profile is None or profile.is_dir(), f"Game profile: {profile or 'not set (optional)'}",
           "Optional: set gameProfile to install the mod and read in-game icons")
    print("Library")
    stamps = sum(1 for _ in LIBRARY.glob("*/*/schematic.schem"))
    report(stamps > 0, f"{stamps} stamps in library/", "Add sources to import/ and run: npm run stamp -- import")
    if stamps:
        due = build_due()
        report(not due, "; ".join(due) or "Build is up to date", "Run: npm run stamp -- build")
    return 1 if problems else 0


def cmd_sources(_: argparse.Namespace) -> int:
    rows = [("id", "format", "paid", "on disk", "imported")]
    for source in load_sources():
        rows.append((source["id"], source["format"], "yes" if source.get("paid") else "",
                     "yes" if source_folder(source).exists() else "-", "yes" if imported(source) else "-"))
    widths = [max(len(row[i]) for row in rows) for i in range(len(rows[0]))]
    for row in rows:
        print("  ".join(cell.ljust(width) for cell, width in zip(row, widths)))
    print(f"\nFiles go in import/<folder>/ as listed in {MANIFEST.relative_to(REPO)}; see import/README.md.")
    return 0


CUBIQ_EXPORT = "https://launcher.cubiq.studio/v1/circuits/{id}/export?format={fmt}"


def fetch_source(source: dict, force: bool, dry_run: bool = False) -> bool:
    """Download a source that offers its files, or print where to get them; True unless a download fails."""
    folder = source_folder(source)
    fetch = source.get("fetch") or {}
    credit = f" by {source['author']}" if source.get("author") else ""
    if source.get("included"):
        print(f"{source['id']}: included in the repository")
        return True
    if folder.exists() and any(folder.iterdir()) and not force:
        print(f"{source['id']}: already in {folder}")
        return True
    if dry_run and fetch.get("kind") in ("cubiq", "script"):
        print(f"{source['id']}: can be downloaded{credit}: npm run stamp -- fetch {source['id']}")
        return True
    if fetch.get("kind") == "cubiq":
        folder.mkdir(parents=True, exist_ok=True)
        print(f"{source['id']}: downloading {len(fetch['ids'])} circuits{credit} into {folder}")
        for circuit in fetch["ids"]:
            for fmt in ("nbt", "json"):
                url = CUBIQ_EXPORT.format(id=circuit, fmt=fmt)
                try:
                    with urllib.request.urlopen(url, timeout=30) as response:
                        (folder / f"{circuit}.{fmt}").write_bytes(response.read())
                except OSError as exc:
                    print(f"  failed {url}: {exc}")
                    return False
        return True
    if fetch.get("kind") == "script":
        script = REPO / fetch["script"]
        print(f"{source['id']}: running {fetch['script']}")
        return subprocess.run([sys.executable, str(script)], cwd=script.parent).returncode == 0
    print(f"{source['id']}: {source['name']}{credit}" + (f" ({source['url']})" if source.get("url") else ""))
    print(f"  {fetch.get('steps') or 'Get the files from the source and put them in import/' + source['folder'] + '/.'}")
    return True


def cmd_fetch(args: argparse.Namespace) -> int:
    sources = load_sources()
    unknown = set(args.ids) - {s["id"] for s in sources}
    if unknown:
        print(f"Unknown source(s): {', '.join(sorted(unknown))}. Run: npm run stamp -- sources")
        return 2
    chosen = [s for s in sources if args.all or not args.ids or s["id"] in args.ids]
    dry_run = not args.ids and not args.all
    return 0 if all([fetch_source(source, args.force, dry_run) for source in chosen]) else 1


def import_source(source: dict, force: bool) -> bool:
    if source.get("import") is False:
        return True
    folder = source_folder(source)
    if not folder.exists():
        print(f"skip {source['id']}: {folder} is not there (npm run stamp -- fetch {source['id']})")
        return True
    category = source.get("category", "")
    fmt = source["format"]
    if source.get("items"):
        ok = True
        tool = {"litematic": "litematic_to_schem.py", "legacy-schematic": "legacy_schematic_to_schem.py",
                "structure-nbt": "structure_to_schem.py"}[fmt]
        for item in source["items"]:
            if not force and (LIBRARY / category / item["id"] / "schematic.schem").is_file():
                print(f"skip {item['id']}: already in the library (--force to redo)")
                continue
            args = [folder / item["file"], "--category", category, "--id", item["id"], "--name", item["name"]]
            if item.get("source") or source.get("url"):
                args += ["--source", item.get("source") or source["url"]]
            if fmt != "litematic" and (item.get("author") or source.get("author")):
                args += ["--author", item.get("author") or source["author"]]
            ok = run(tool, *args) and ok
        return ok
    if not force and imported(source):
        print(f"skip {source['id']}: already imported (--force to redo)")
        return True
    if fmt == "schem-folders":
        return run("extract_library.py", "--source", folder, "--all")
    if fmt == "world":
        ok = run("world_to_schem.py", folder, "--category", category)
        if ok and "house-names" in source.get("then", []):
            ok = run("house_names.py", "--categories", category)
        return ok
    if fmt == "cubiq":
        return run("import_cubiq.py", folder)
    if fmt == "layout":
        return all(run("layout_to_stamp.py", layout) for layout in sorted(folder.glob("*.txt")))
    print(f"skip {source['id']}: no importer for format {fmt!r}")
    return False


def cmd_import(args: argparse.Namespace) -> int:
    sources = load_sources()
    unknown = set(args.ids) - {s["id"] for s in sources}
    if unknown:
        print(f"Unknown source(s): {', '.join(sorted(unknown))}. Run: npm run stamp -- sources")
        return 2
    chosen = [s for s in sources if (not args.ids or s["id"] in args.ids) and s.get("import") is not False]
    ok = all([import_source(source, args.force) for source in chosen])
    return 0 if ok else 1


# Our own stamps, made from code, in the order they depend on each other: (name, script, args, needs).
GENERATORS: list[tuple[str, str, list[str], str | None]] = [
    ("circuits", "build_circuits.py", [], None),
    ("sculk-range", "sculk_range.py", [], None),
    ("cubiq-fixes", "fix_hidden_stairs.py", [], "redstone/redstone-hidden-stairs"),
    ("cubiq-fixes", "fix_sugarcane.py", [], "redstone/redstone-sugarcane-observer"),
    ("ports", "circuit_ports.py", [], None),
    ("silver-call", "silver_call.py", [], "redstone/redstone-brewing-tower-button"),
    ("silver-call", "silver_call_row.py", ["3"], "redstone/redstone-silver-call"),
    ("silver-call", "silver_call_row.py", ["3", "--compact"], "redstone/redstone-silver-call"),
    ("silver-call", "silver_call_row.py", ["3", "--shared-lift"], "redstone/redstone-silver-call"),
    ("silver-call", "silver_call_bank.py", ["3"], "redstone/redstone-brewing-tower-button"),
    ("silver-call", "silver_row_tubes.py", [], "redstone/redstone-brewing-row-3"),
    ("silver-call", "sculk_bays.py", [], None),
    ("brewer-notes", "brewer_setup.py", [], "redstone/redstone-brewing-tower"),
    ("gradients", "gradient_rows.py", [], None),
    ("trees", "trees.py", [], None),
    ("wild-trees", "wild_trees.py", [], None),
]


def cmd_generate(args: argparse.Namespace) -> int:
    names = {name for name, *_ in GENERATORS}
    if args.list:
        for name, script, extra, needs in GENERATORS:
            print(f"{name:13} {script} {' '.join(extra)}" + (f"   (needs {needs})" if needs else ""))
        return 0
    unknown = set(args.names) - names
    if unknown:
        print(f"Unknown generator(s): {', '.join(sorted(unknown))}. Known: {', '.join(sorted(names))}")
        return 2
    ok = True
    for name, script, extra, needs in GENERATORS:
        if args.names and name not in args.names:
            continue
        if needs and not (LIBRARY / needs / "schematic.schem").is_file():
            print(f"skip {script}: needs library/{needs}, which is not imported")
            continue
        ok = run(script, *extra) and ok
    return 0 if ok else 1


def cmd_build(args: argparse.Namespace) -> int:
    steps = [
        ("previews", "render_ingame_preview.py", ["--library", *([] if args.force else ["--only-stale"])]),
        ("thumbnails", "make_thumbs.py", ["--force"] if args.force else []),
        ("catalog", "shopping_list.py", ["--all"]),
        ("web-assets", "export_web_assets.py", []),
    ]
    for name, script, extra in steps:
        if args.only and name not in args.only:
            continue
        if args.category and name in ("previews", "thumbnails"):
            extra = [*extra, "--category", args.category]
        if not run(script, *extra):
            print(f"\nbuild stopped at {name}")
            return 1
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    examples = sorted(str(p.parent) for p in (REPO / "examples" / "redstone").glob("*/schematic.schem"))
    ok = run("redstone_lint.py", "--category", "redstone", *examples)
    print("\n$ unittest discover tools", flush=True)
    ok = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", str(TOOLS), "-p", "test_*.py"],
                        cwd=TOOLS).returncode == 0 and ok
    npm = shutil.which("npm")
    if npm:
        print("\n$ npm test --prefix web", flush=True)
        ok = subprocess.run([npm, "test", "--prefix", str(REPO / "web")], cwd=REPO).returncode == 0 and ok
        if args.browser:
            print("\n$ npm run e2e --prefix web", flush=True)
            ok = subprocess.run([npm, "run", "e2e", "--prefix", str(REPO / "web")], cwd=REPO).returncode == 0 and ok
    if args.bench:
        tests = circuit_tests()
        if (tests.LIBRARY / "redstone").is_dir() and tests.find([tests.LIBRARY / "redstone"]):
            ok = tests.cmd_test([]) == 0 and ok
        else:
            print("\nNo circuits with tests in library/redstone; running the examples.", flush=True)
            ok = tests.cmd_test([str(tests.EXAMPLES)]) == 0 and ok
    return 0 if ok else 1


def main() -> int:
    parser = argparse.ArgumentParser(prog="stamp", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor", help="check the setup").set_defaults(func=cmd_doctor)
    sub.add_parser("sources", help="list sources and what is imported").set_defaults(func=cmd_sources)
    p = sub.add_parser("fetch", help="download sources, or show where to get them")
    p.add_argument("ids", nargs="*", help="source ids to download (none: list what is missing and how to get it)")
    p.add_argument("--all", action="store_true", help="download every source that offers its files")
    p.add_argument("--force", action="store_true", help="download again even when the folder has files")
    p.set_defaults(func=cmd_fetch)
    p = sub.add_parser("import", help="import sources into library/")
    p.add_argument("ids", nargs="*", help="source ids (default: every source on disk)")
    p.add_argument("--force", action="store_true", help="import again over existing stamps")
    p.set_defaults(func=cmd_import)
    p = sub.add_parser("generate", help="make our own stamps from code")
    p.add_argument("names", nargs="*", help="generator names (default: all)")
    p.add_argument("--list", action="store_true", help="list the generators and what each needs")
    p.set_defaults(func=cmd_generate)
    p = sub.add_parser("build", help="previews, thumbnails, catalog and web assets")
    p.add_argument("--only", nargs="*", choices=["previews", "thumbnails", "catalog", "web-assets"])
    p.add_argument("--category", help="previews and thumbnails for one category only")
    p.add_argument("--force", action="store_true", help="redo every preview and thumbnail")
    p.set_defaults(func=cmd_build)
    p = sub.add_parser("test", help="run circuit test files in a headless Minecraft server")
    p.add_argument("paths", nargs="*", help="schematics, .circuit.json files, stamp folders or folders (default: library/redstone)")
    p.add_argument("--wires", action="store_true", help="also run the wire scenarios")
    p.add_argument("--trace", action="store_true", help="record every block change, tick by tick, for the debug view")
    p.add_argument("--watch", action="append", default=[], metavar="CELL",
                   help="also watch a port or a block: Q, 3,1,2 or torch=3,1,2 (repeatable)")
    p.add_argument("--break", dest="breaks", action="append", default=[], metavar="WHEN",
                   help="also break: 120 (tick), Q=1 or Q>=8 (condition, & for several), ~Q (every change); #2 for the 2nd hit")
    p.add_argument("--log", dest="logs", action="append", default=[], metavar="WHEN",
                   help="like --break, but only print the values (no block snapshot)")
    p.set_defaults(func=lambda a: circuit_tests().cmd_test(a.paths, a.wires, a.trace, a.watch, a.breaks, a.logs))
    p = sub.add_parser("circuit", help="write circuit test files")
    circuit = p.add_subparsers(dest="action", required=True)
    q = circuit.add_parser("new", help="a starter test file beside a schematic, ports found from its blocks")
    q.add_argument("schematic")
    q.add_argument("--force", action="store_true", help="replace an existing test file")
    q.add_argument("--no-record", action="store_true", help="do not run the bench to record it at rest")
    q.set_defaults(func=lambda a: circuit_tests().cmd_new(a.schematic, a.force, not a.no_record))
    q = circuit.add_parser("split", help="write schematic.circuit.json for each library stamp from its stamp.json")
    q.add_argument("--category", default="redstone")
    q.add_argument("--library", type=Path, help="another library folder (default: library/)")
    q.add_argument("--force", action="store_true", help="replace existing test files")
    q.add_argument("--no-record", action="store_true", help="do not run the bench to record each starter at rest")
    q.set_defaults(func=lambda a: circuit_tests().cmd_split(a.category, a.force, a.library, not a.no_record))
    p = sub.add_parser("examples", help="copy the example circuits into library/redstone (never replaces a stamp)")
    p.add_argument("ids", nargs="*", help="example ids (default: all)")
    p.add_argument("--list", action="store_true", help="list the examples")
    p.add_argument("--library", type=Path, help="another library folder (default: library/)")
    p.set_defaults(func=lambda a: circuit_tests().cmd_examples(a.ids, a.list, a.library))
    p = sub.add_parser("check", help="redstone lint and all tests")
    p.add_argument("--bench", action="store_true", help="also run every circuit test in the headless server")
    p.add_argument("--browser", action="store_true", help="also run the Playwright browser tests (needs a built library)")
    p.set_defaults(func=cmd_check)
    sub.add_parser("photos", help="photograph stamps in the real game (tools/photos.py --help)", add_help=False)
    args, rest = parser.parse_known_args()
    if args.command == "photos":
        return 0 if run("photos.py", *rest) else 1
    if rest:
        parser.error(f"unrecognized arguments: {' '.join(rest)}")
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
