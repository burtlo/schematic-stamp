#!/usr/bin/env python3
"""
Static checks for redstone stamps: mistakes you can see in the layout without running the game.

The checks come from failures seen on the redstone bench (buildprint-voice ``runBench``), which remains the proof that a
circuit works; the linter is the quick first pass. Findings are errors (the circuit cannot work as built) or warnings
(it probably does not do what was meant).

Usage:
    python tools/redstone_lint.py library/redstone/redstone-xor-gate [more stamp dirs...]
    python tools/redstone_lint.py --category redstone        # every stamp in library/redstone
Exit code 1 when there are errors.
"""
from __future__ import annotations

import argparse
import heapq
import json
import sys
from dataclasses import dataclass
from pathlib import Path

from redstone_wire import OPPOSITE, is_conductor
from schem_io import EMPTY_BLOCKS, load_schem, parse_state

Pos = tuple[int, int, int]
SIDES = {"north": (0, 0, -1), "south": (0, 0, 1), "west": (-1, 0, 0), "east": (1, 0, 0)}
ALL_SIDES = {**SIDES, "up": (0, 1, 0), "down": (0, -1, 0)}
FLUIDS = ("minecraft:water", "minecraft:lava", "minecraft:bubble_column")
NEEDS_FLOOR = ("redstone_wire", "repeater", "comparator", "redstone_torch", "_pressure_plate", "rail")
FACED = ("lever", "_button")
NO_TOP = ("redstone_wire", "repeater", "comparator", "torch", "lever", "_button", "_pressure_plate", "rail", "_carpet",
		  "sugar_cane", "ladder", "_sign", "vine", "scaffolding", "piston_head", "moving_piston", "hopper", "_trapdoor")
PISTONS = ("minecraft:piston", "minecraft:sticky_piston")
PLANTS = ("sugar_cane", "bamboo", "cactus")
SOURCES = ("lever", "_button", "_pressure_plate", "redstone_block", "redstone_torch", "redstone_wall_torch",
		   "daylight_detector", "target", "trapped_chest", "sculk_sensor", "lectern", "tripwire_hook")


@dataclass(frozen=True)
class Finding:
	level: str
	code: str
	pos: Pos | None
	message: str

	def line(self) -> str:
		where = f" x{self.pos[0]} y{self.pos[1]} z{self.pos[2]}" if self.pos else ""
		return f"{self.level:7} {self.code:22}{where}  {self.message}"


def add(p: Pos, d: tuple[int, int, int]) -> Pos:
	return p[0] + d[0], p[1] + d[1], p[2] + d[2]


def short(state: str) -> str:
	return parse_state(state)[0].removeprefix("minecraft:")


class Circuit:
	"""Blocks by position (missing means air) with the size of the box they came from."""

	def __init__(self, cells: dict[Pos, str], size: tuple[int, int, int]):
		self.cells = {p: s for p, s in cells.items() if parse_state(s)[0] not in EMPTY_BLOCKS}
		self.size = size

	def at(self, p: Pos) -> str:
		return self.cells.get(p, "minecraft:air")

	def name(self, p: Pos) -> str:
		return short(self.at(p)) if p in self.cells else "air"

	def props(self, p: Pos) -> dict[str, str]:
		return parse_state(self.at(p))[1]

	def empty(self, p: Pos) -> bool:
		return p not in self.cells

	def inside(self, p: Pos) -> bool:
		return all(0 <= p[i] < self.size[i] for i in range(3))

	def is_(self, p: Pos, *parts: str) -> bool:
		n = self.name(p)
		return any(n == x or (x.startswith("_") and n.endswith(x)) or (x.endswith("_") and n.startswith(x)) for x in parts)


def holds_top(c: Circuit, p: Pos) -> bool:
	"""Whether the block at p gives a floor to dust, torches and the like. Below the box counts as ground."""
	if p[1] < 0:
		return True
	if c.empty(p) or c.at(p).startswith(FLUIDS):
		return False
	name = c.name(p)
	if name.endswith("_slab"):
		return c.props(p).get("type") in ("top", "double")
	return not any(x in name for x in NO_TOP)


def support_of(c: Circuit, p: Pos) -> Pos | None:
	"""The block a switch, torch or dust part hangs on or stands on, if it needs one."""
	name, props = c.name(p), c.props(p)
	if name == "redstone_wall_torch":
		return add(p, SIDES[OPPOSITE[props["facing"]]])
	if any(name.endswith(x) or name == x for x in FACED):
		face = props.get("face", "floor")
		if face == "wall":
			return add(p, SIDES[OPPOSITE[props["facing"]]])
		return add(p, ALL_SIDES["up" if face == "ceiling" else "down"])
	if any(x in name for x in NEEDS_FLOOR):
		return add(p, ALL_SIDES["down"])
	return None


def check_supports(c: Circuit) -> list[Finding]:
	out = []
	for p in sorted(c.cells):
		under = support_of(c, p)
		if under is None:
			continue
		if under[1] == p[1] - 1:
			if c.is_(under, *[x.split(":")[1] for x in PISTONS]):
				out.append(Finding("error", "on-piston", p, f"{c.name(p)} sits on a piston and pops off when it extends"))
			elif not holds_top(c, under):
				out.append(Finding("error", "unsupported", p, f"{c.name(p)} has nothing to stand on ({c.name(under)} below)"))
		elif c.empty(under) and c.inside(under):
			out.append(Finding("error", "unsupported", p, f"{c.name(p)} hangs on air"))
	return out


def check_diodes(c: Circuit) -> list[Finding]:
	"""Repeaters and comparators take input from the side their facing names and output the other way."""
	out = []
	for p in sorted(c.cells):
		if not c.is_(p, "repeater", "comparator"):
			continue
		facing = c.props(p).get("facing")
		if facing not in SIDES:
			continue
		back, front = add(p, SIDES[facing]), add(p, SIDES[OPPOSITE[facing]])
		if c.inside(back) and c.empty(back):
			out.append(Finding("warning", "diode-input-empty", p, f"{c.name(p)} reads from the {facing}, where there is nothing"))
		if c.inside(front) and c.empty(front):
			out.append(Finding("warning", "diode-output-empty", p, f"{c.name(p)} outputs {OPPOSITE[facing]} into nothing"))
	return out


def dust_links(c: Circuit, p: Pos) -> list[Pos]:
	"""Dust that this dust connects to: level, one up (if the block above it does not cut it) or one down (if the block
	beside it does not)."""
	out = []
	above_cuts = is_conductor(c.at(add(p, (0, 1, 0))))
	for d in SIDES.values():
		side = add(p, d)
		if c.is_(side, "redstone_wire"):
			out.append(side)
		up = add(side, (0, 1, 0))
		if not above_cuts and c.is_(up, "redstone_wire"):
			out.append(up)
		down = add(side, (0, -1, 0))
		if not is_conductor(c.at(side)) and c.is_(down, "redstone_wire"):
			out.append(down)
	return out


def strong_blocks(c: Circuit) -> set[Pos]:
	"""Conductor blocks a source could power hard enough to light dust next to them."""
	out = set()
	for p in c.cells:
		props = c.props(p)
		if c.is_(p, "repeater", "comparator", "observer"):
			facing = props.get("facing")
			if facing in SIDES:
				out.add(add(p, SIDES[OPPOSITE[facing]]))
		elif c.is_(p, "lever", "_button"):
			support = support_of(c, p)
			if support:
				out.add(support)
		elif c.is_(p, "_pressure_plate"):
			out.add(add(p, (0, -1, 0)))
		elif c.is_(p, "redstone_torch"):
			out.add(add(p, (0, 1, 0)))
	return {p for p in out if is_conductor(c.at(p))}


def dust_strength(c: Circuit) -> dict[Pos, int]:
	"""Best signal each dust could get, assuming every source in the stamp is on at full strength."""
	feeds: dict[Pos, int] = {}
	strong = strong_blocks(c)
	for p in c.cells:
		if not c.is_(p, "redstone_wire"):
			continue
		for name, d in ALL_SIDES.items():
			n = add(p, d)
			if c.is_(n, *SOURCES) and not c.is_(n, "redstone_wall_torch") or n in strong:
				feeds[p] = 15
			elif c.is_(n, "redstone_wall_torch") and support_of(c, n) != p:
				feeds[p] = 15
			elif c.is_(n, "repeater", "comparator", "observer") and name in SIDES:
				facing = c.props(n).get("facing")
				if facing and add(n, SIDES.get(OPPOSITE.get(facing, ""), (9, 9, 9))) == p:
					feeds[p] = 15
	best = dict(feeds)
	queue = [(-s, p) for p, s in feeds.items()]
	heapq.heapify(queue)
	while queue:
		s, p = heapq.heappop(queue)
		s = -s
		if s < best.get(p, 0) or s <= 0:
			continue
		for n in dust_links(c, p):
			if s - 1 > best.get(n, 0):
				best[n] = s - 1
				heapq.heappush(queue, (-(s - 1), n))
	return best


def check_signal(c: Circuit) -> list[Finding]:
	best = dust_strength(c)
	reached = set(best)
	todo = list(best)
	while todo:
		for n in dust_links(c, todo.pop()):
			if n not in reached:
				reached.add(n)
				todo.append(n)
	out = []
	for p in sorted(reached):
		if best.get(p, 0) == 0:
			out.append(Finding("warning", "signal-fades", p, "dust is more than 15 blocks from any source; add a repeater"))
	return out


def check_observers(c: Circuit) -> list[Finding]:
	"""An observer watching the spot a piston head moves into sees it come and go, and can loop forever."""
	out = []
	heads = {}
	for p in c.cells:
		if c.at(p).startswith(PISTONS):
			facing = c.props(p).get("facing")
			if facing in ALL_SIDES:
				heads[add(p, ALL_SIDES[facing])] = p
	for p in sorted(c.cells):
		if not c.is_(p, "observer"):
			continue
		watched = add(p, ALL_SIDES.get(c.props(p).get("facing", ""), (0, 0, 0)))
		if watched in heads:
			out.append(Finding("warning", "observer-sees-piston", p,
							   f"watches the spot the piston at x{heads[watched][0]} y{heads[watched][1]} z{heads[watched][2]} pushes into; it may retrigger itself"))
	return out


def check_ports(c: Circuit, circuit: dict) -> list[Finding]:
	out = []
	ports = circuit.get("ports") or []
	names = set()
	for port in ports:
		p = (port["x"], port["y"], port["z"])
		names.add(port["name"])
		have = c.name(p)
		want = port.get("block")
		if want and have != want and not (want in PLANTS and have == "air" and c.name(add(p, (0, -1, 0))) == want):
			out.append(Finding("error", "port-block", p, f"port {port['name']} says {want} but the block there is {have}"))
		if port.get("kind") not in ("input", "output"):
			out.append(Finding("error", "port-kind", p, f"port {port['name']} kind is {port.get('kind')!r}"))
	for i, test in enumerate(circuit.get("tests") or []):
		used: set[str] = set()
		if "truth" in test:
			t = test["truth"]
			used.update(t.get("in", []), t.get("out", []))
			for row in t.get("rows", []):
				ins, _, outs = row.partition(":")
				if len(ins) != len(t.get("in", [])) or len(outs) != len(t.get("out", [])):
					out.append(Finding("error", "test-row", None, f"test {i} row {row!r} does not match in {t.get('in')} out {t.get('out')}"))
		for step in test.get("steps", []):
			for key in ("set", "expect", "changed", "seen", "items"):
				used.update(step.get(key, {}))
			for key in ("press", "bump", "mark", "at"):
				if key in step:
					used.add(step[key])
			if "window" in step:
				used.update(step["window"].get("toggles", {}))
			if "count" in step:
				used.add(step["count"]["out"])
		for name in sorted(used - names):
			out.append(Finding("error", "test-port", None, f"test {i} uses port {name}, which the stamp does not have"))
	return out


def lint(cells: dict[Pos, str], size: tuple[int, int, int], circuit: dict | None = None) -> list[Finding]:
	c = Circuit(cells, size)
	found = check_supports(c) + check_diodes(c) + check_signal(c) + check_observers(c)
	if circuit:
		found += check_ports(c, circuit)
	return found


def lint_stamp(folder: Path) -> list[Finding]:
	w, h, l, arr, palette = load_schem(folder / "schematic.schem")
	cells = {(x, y, z): palette[arr[x + z * w + y * w * l]] for y in range(h) for z in range(l) for x in range(w)}
	stamp = folder / "stamp.json"
	tests = folder / "schematic.circuit.json"
	if tests.is_file():
		circuit = json.loads(tests.read_text(encoding="utf-8"))
	else:
		circuit = (json.loads(stamp.read_text(encoding="utf-8")).get("circuit") if stamp.is_file() else None) or None
	return lint(cells, (w, h, l), circuit)


def main() -> int:
	parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
	parser.add_argument("stamps", nargs="*", type=Path, help="stamp folders")
	parser.add_argument("--category", help="lint every stamp in library/<category>")
	parser.add_argument("--errors-only", action="store_true")
	args = parser.parse_args()
	folders = list(args.stamps)
	if args.category:
		library = Path(__file__).resolve().parent.parent / "library"
		folders += sorted(p.parent for p in (library / args.category).glob("*/schematic.schem"))
	if not folders and not args.category:
		parser.error("give stamp folders or --category")
	sys.stdout.reconfigure(encoding="utf-8")
	errors = 0
	for folder in folders:
		found = [f for f in lint_stamp(folder) if not args.errors_only or f.level == "error"]
		errors += sum(f.level == "error" for f in found)
		if found:
			print(folder.name)
			for f in found:
				print("  " + f.line())
	print(f"{len(folders)} stamps, {errors} errors")
	return 1 if errors else 0


if __name__ == "__main__":
	raise SystemExit(main())
