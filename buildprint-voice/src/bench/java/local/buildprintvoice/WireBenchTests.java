package local.buildprintvoice;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import local.redstonebench.CircuitRun;
import local.redstonebench.Schem;
import net.fabricmc.fabric.api.gametest.v1.GameTest;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Plans wires between real circuits with the voice mod's {@link WireRouter}, builds them the way a player would, and
 * checks that the signal really gets from one circuit to the other.
 */
public final class WireBenchTests {
	private static final List<String> PART_WORDS = List.of("redstone", "repeater", "comparator", "lever", "button",
			"pressure_plate", "piston", "observer", "lamp", "dropper", "dispenser", "hopper", "torch", "daylight",
			"note_block", "bulb", "door", "rail", "sculk", "target", "lectern");
	private static final List<String> NOT_HOLDING = List.of("wire", "repeater", "comparator", "torch", "lever",
			"button", "plate", "slab", "stairs", "glass", "hopper", "rail", "carpet", "door", "sign", "frame", "leaves",
			"fence", "wall", "pane", "bars", "chest", "lectern", "sensor", "piston", "observer", "water", "lava");

	/**
	 * @param source   circuit whose output (or, with {@code lever}, a new lever at {@code leverAt}) starts the wire
	 * @param target   circuit whose input the wire drives, placed at {@code targetAt} from the source
	 * @param tests    tests over ports named S.x (source), T.x (target) and W (the new lever)
	 */
	private record Scenario(String name, String source, String out, String target, String in, int[] targetAt,
							int[] leverAt, String tests) {
	}

	private static final List<Scenario> SCENARIOS = List.of(
			new Scenario("or gate Q to not gate A", "redstone-or-gate", "Q", "redstone-not-gate", "A", new int[]{12, 2, 7}, null,
					"[{\"steps\":[{\"set\":{\"S.A\":0,\"S.B\":0}},{\"run\":30},{\"expect\":{\"T.Q\":1}},{\"set\":{\"S.A\":1}},{\"run\":30},{\"expect\":{\"T.Q\":0}},"
							+ "{\"set\":{\"S.A\":0,\"S.B\":1}},{\"run\":30},{\"expect\":{\"T.Q\":0}},{\"set\":{\"S.B\":0}},{\"run\":30},{\"expect\":{\"T.Q\":1}}]}]"),
			new Scenario("switch to torch tower A", null, null, "redstone-torch-tower", "A", new int[]{0, 0, 0}, new int[]{-12, 0, -4},
					"[{\"steps\":[{\"set\":{\"W\":1}},{\"run\":40},{\"expect\":{\"T.Q\":1}},{\"set\":{\"W\":0}},{\"run\":40},{\"expect\":{\"T.Q\":0}}]}]"),
			new Scenario("far switch to and gate A", null, null, "redstone-and-gate", "A", new int[]{0, 0, 0}, new int[]{-28, 0, 6},
					"[{\"steps\":[{\"set\":{\"T.B\":1,\"W\":0}},{\"run\":40},{\"expect\":{\"T.Q\":0}},{\"set\":{\"W\":1}},{\"run\":40},{\"expect\":{\"T.Q\":1}},"
							+ "{\"set\":{\"W\":0}},{\"run\":40},{\"expect\":{\"T.Q\":0}}]}]"),
			new Scenario("not gate Q to sticky piston A", "redstone-not-gate", "Q", "redstone-sticky-piston", "A", new int[]{-9, -1, 14}, null,
					"[{\"steps\":[{\"set\":{\"S.A\":0}},{\"run\":40},{\"expect\":{\"T.P\":1}},{\"set\":{\"S.A\":1}},{\"run\":40},{\"expect\":{\"T.P\":0}}]}]"));

	private record Placed(Schem schem, BlockPos origin, JsonObject stamp) {
		JsonObject port(String name) {
			for (var e : stamp.getAsJsonObject("circuit").getAsJsonArray("ports"))
				if (e.getAsJsonObject().get("name").getAsString().equals(name)) return e.getAsJsonObject();
			throw new IllegalArgumentException("no port " + name);
		}

		BlockPos cell(String name) {
			JsonObject p = port(name);
			return origin.offset(p.get("x").getAsInt(), p.get("y").getAsInt(), p.get("z").getAsInt());
		}
	}

	@GameTest(maxTicks = 4000)
	public void wires(GameTestHelper helper) throws Exception {
		if (local.redstonebench.RedstoneBenchTests.manifestRun() && System.getProperty("redstonebench.wires", "").isEmpty()) {
			helper.succeed();
			return;
		}
		ServerLevel level = helper.getLevel();
		Path library = Path.of(System.getProperty("redstonebench.library", "../library/redstone"));
		Path report = Path.of(System.getProperty("redstonebench.report", "report.json")).resolveSibling("wires.json");
		BlockPos base = helper.absolutePos(BlockPos.ZERO).offset(0, 6, -160);
		List<CircuitRun> runs = new ArrayList<>();
		List<Map<String, Object>> results = new ArrayList<>();
		List<Scenario> scenarios = new ArrayList<>(SCENARIOS);
		scenarios.addAll(everySwitch(library));
		for (int i = 0; i < scenarios.size(); i++) {
			Scenario sc = scenarios.get(i);
			BlockPos home = base.offset((i % 8) * 80, 0, -(i / 8) * 70);
			Map<String, Object> result = new LinkedHashMap<>();
			result.put("name", sc.name());
			results.add(result);
			Placed target = place(level, library, sc.target(), home.offset(sc.targetAt()[0], sc.targetAt()[1], sc.targetAt()[2]));
			Placed source = sc.source() == null ? null : place(level, library, sc.source(), home);
			JsonObject in = target.port(sc.in());
			BlockPos from;
			boolean lever = false, skip = false;
			int strength = 15;
			if (source != null) {
				JsonObject out = source.port(sc.out());
				from = source.cell(sc.out());
				skip = "extend".equals(join(out));
				strength = 13;
			} else {
				from = home.offset(sc.leverAt()[0], sc.leverAt()[1], sc.leverAt()[2]);
				lever = true;
			}
			BlockPos to = inputCell(level, in, target.cell(sc.in()), from);
			List<Placed> circuits = source == null ? List.of(target) : List.of(source, target);
			WireRouter.Grid grid = grid(level, circuits, from, to);
			String drives = in.has("drives") && !in.get("drives").isJsonNull() ? in.get("drives").getAsString() : null;
			WireRouter.End end = "replace".equals(join(in))
					? WireRouter.end(cell(to), drives, cell(from), grid) : new WireRouter.End(cell(to), null);
			result.put("end", end.via() == null ? "dust in the switch's spot" : "repeater toward " + (drives == null ? "?" : drives));
			WireRouter.Route route;
			try {
				route = WireRouter.plan(cell(from), end.to(), end.via(), lever, skip, strength, grid);
			} catch (WireRouter.NoRoute e) {
				result.put("passed", false);
				result.put("error", "no route: " + e.getMessage());
				continue;
			}
			result.put("dust", route.dust());
			result.put("repeaters", route.repeaters());
			result.put("supports", route.supports());
			result.put("arriving", route.arriving());
			result.put("pieces", route.pieces().stream().map(p -> p.cell().x() - home.getX() + "," + (p.cell().y() - home.getY()) + "," + (p.cell().z() - home.getZ()) + " " + p.state()).toList());
			BlockPos leverPos = build(level, route);
			JsonObject circuit = new JsonObject();
			JsonArray ports = new JsonArray();
			BlockPos corner = home.offset(-40, -4, -20);
			for (Placed placed : circuits)
				for (var e : placed.stamp().getAsJsonObject("circuit").getAsJsonArray("ports")) {
					JsonObject p = e.getAsJsonObject();
					String prefix = placed == source ? "S." : "T.";
					BlockPos at = placed.cell(p.get("name").getAsString());
					if (at.equals(from) || at.equals(to)) continue;
					ports.add(port(prefix + p.get("name").getAsString(), p.get("kind").getAsString(), at.subtract(corner)));
				}
			if (leverPos != null && in.get("block").getAsString().contains("button")) {
				BlockState placedLever = level.getBlockState(leverPos);
				level.setBlock(leverPos, net.minecraft.world.level.block.Blocks.STONE_BUTTON.defaultBlockState()
						.setValue(net.minecraft.world.level.block.ButtonBlock.FACE, placedLever.getValue(net.minecraft.world.level.block.LeverBlock.FACE))
						.setValue(net.minecraft.world.level.block.ButtonBlock.FACING, placedLever.getValue(net.minecraft.world.level.block.LeverBlock.FACING)), Block.UPDATE_ALL);
			}
			if (leverPos != null) ports.add(port("W", "input", leverPos.subtract(corner)));
			circuit.add("ports", ports);
			circuit.add("tests", JsonParser.parseString(sc.tests()));
			CircuitRun run = new CircuitRun(sc.name(), level, corner, new int[]{80, 16, 50}, circuit);
			run.settle();
			runs.add(run);
			result.put("run", run);
		}
		boolean[] finished = {false};
		helper.onEachTick(() -> {
			if (finished[0]) return;
			boolean busy = false;
			for (CircuitRun run : runs) busy |= run.tick();
			if (busy) return;
			finished[0] = true;
			List<String> failed = new ArrayList<>();
			for (Map<String, Object> result : results) {
				Object run = result.remove("run");
				if (run instanceof CircuitRun r) {
					Map<String, Object> rep = r.report();
					rep.remove("id");
					result.put("passed", r.passed());
					result.putAll(rep);
				}
				if (!Boolean.TRUE.equals(result.get("passed"))) failed.add((String) result.get("name"));
				System.out.println("[redstone-bench] wire " + (Boolean.TRUE.equals(result.get("passed")) ? "PASS " : "FAIL ") + result.get("name")
						+ (result.containsKey("error") ? ": " + result.get("error") : "") + " (" + result.get("dust") + " dust, " + result.get("repeaters") + " repeaters)");
			}
			Gson gson = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();
			try {
				Files.writeString(report, gson.toJson(results), StandardCharsets.UTF_8);
			} catch (Exception e) {
				System.out.println("[redstone-bench] could not write " + report + ": " + e);
			}
			if (failed.isEmpty()) helper.succeed();
			else helper.fail(failed.size() + " wires failed: " + String.join(", ", failed));
		});
	}

	/**
	 * One scenario per switch input in the library: a wire from a new switch twelve blocks away takes the switch's
	 * place, and the circuit's own tests run again with the new switch standing in for it.
	 */
	/** How a wire joins a port; ports of wireless stamps have none. */
	private static String join(JsonObject port) {
		return port.has("join") && !port.get("join").isJsonNull() ? port.get("join").getAsString() : "none";
	}

	private static List<Scenario> everySwitch(Path library) throws Exception {
		List<Scenario> out = new ArrayList<>();
		try (var dirs = Files.list(library)) {
			for (Path dir : dirs.sorted().toList()) {
				Path stamp = dir.resolve("stamp.json");
				if (!Files.isRegularFile(stamp)) continue;
				JsonObject circuit = JsonParser.parseString(Files.readString(stamp, StandardCharsets.UTF_8)).getAsJsonObject().getAsJsonObject("circuit");
				if (circuit == null || !circuit.has("tests")) continue;
				for (var e : circuit.getAsJsonArray("ports")) {
					JsonObject p = e.getAsJsonObject();
					String block = p.get("block").getAsString();
					if (!"input".equals(p.get("kind").getAsString()) || !"replace".equals(join(p))) continue;
					if (!block.equals("lever") && !block.contains("button") && !block.contains("pressure_plate")) continue;
					String name = p.get("name").getAsString();
					var tests = circuit.getAsJsonArray("tests").deepCopy();
					for (var t : tests) rename(t, name);
					out.add(new Scenario(dir.getFileName() + " " + name + " by wire", null, null, dir.getFileName().toString(), name,
							new int[]{0, 0, 0}, new int[]{-12, p.get("y").getAsInt(), p.get("z").getAsInt() - 5}, tests.toString()));
				}
			}
		}
		return out;
	}

	/** Renames {@code port} to W and every other port name to T.x throughout a test. */
	private static void rename(com.google.gson.JsonElement test, String port) {
		java.util.function.UnaryOperator<String> to = n -> n.equals(port) ? "W" : "T." + n;
		JsonObject t = test.getAsJsonObject();
		if (t.has("truth")) {
			JsonObject truth = t.getAsJsonObject("truth");
			for (String key : List.of("in", "out")) {
				JsonArray renamed = new JsonArray();
				for (var n : truth.getAsJsonArray(key)) renamed.add(to.apply(n.getAsString()));
				truth.add(key, renamed);
			}
		}
		if (t.has("steps")) for (var e : t.getAsJsonArray("steps")) {
			JsonObject step = e.getAsJsonObject();
			for (String key : List.of("set", "expect", "changed")) {
				if (!step.has(key)) continue;
				JsonObject renamed = new JsonObject();
				for (var entry : step.getAsJsonObject(key).entrySet()) renamed.add(to.apply(entry.getKey()), entry.getValue());
				step.add(key, renamed);
			}
			for (String key : List.of("press", "bump", "mark")) if (step.has(key)) step.addProperty(key, to.apply(step.get(key).getAsString()));
			if (step.has("count")) step.getAsJsonObject("count").addProperty("out", to.apply(step.getAsJsonObject("count").get("out").getAsString()));
		}
	}

	private static JsonObject port(String name, String kind, BlockPos rel) {
		JsonObject p = new JsonObject();
		p.addProperty("name", name);
		p.addProperty("kind", kind);
		p.addProperty("x", rel.getX());
		p.addProperty("y", rel.getY());
		p.addProperty("z", rel.getZ());
		return p;
	}

	private static Placed place(ServerLevel level, Path library, String id, BlockPos origin) throws Exception {
		Path dir = library.resolve(id);
		Schem schem = Schem.read(dir.resolve("schematic.schem"));
		schem.forceChunks(level, origin);
		schem.floor(level, origin);
		schem.place(level, origin);
		JsonObject stamp = JsonParser.parseString(Files.readString(dir.resolve("stamp.json"), StandardCharsets.UTF_8)).getAsJsonObject();
		return new Placed(schem, origin, stamp);
	}

	/** Same rule as the voice mod: a piston is driven from a free side, anything else at its own spot. */
	private static BlockPos inputCell(ServerLevel level, JsonObject port, BlockPos cell, BlockPos toward) {
		if (!"beside".equals(join(port))) return cell;
		String facing = port.get("facing").isJsonNull() ? null : port.get("facing").getAsString();
		BlockPos best = null;
		double bestDistance = Double.MAX_VALUE;
		for (Direction side : Direction.Plane.HORIZONTAL) {
			BlockPos next = cell.relative(side);
			if (side.getSerializedName().equals(facing) || !level.getBlockState(next).isAir()) continue;
			double d = next.distSqr(toward);
			if (d < bestDistance) {
				bestDistance = d;
				best = next;
			}
		}
		return best;
	}

	/** The voice mod's grid, built from the placed circuits instead of BuildPrint ghosts. */
	private static WireRouter.Grid grid(ServerLevel level, List<Placed> circuits, BlockPos from, BlockPos to) {
		Set<BlockPos> taken = new HashSet<>(), holding = new HashSet<>(), parts = new HashSet<>(), dust = new HashSet<>();
		for (Placed placed : circuits) {
			Schem s = placed.schem();
			for (int y = 0; y < s.height; y++)
				for (int z = 0; z < s.length; z++)
					for (int x = 0; x < s.width; x++) {
						String id = s.stateAt(x, y, z);
						if (id.startsWith("minecraft:air")) continue;
						BlockPos world = placed.origin().offset(x, y, z);
						taken.add(world);
						if (NOT_HOLDING.stream().noneMatch(id::contains)) holding.add(world);
						if (PART_WORDS.stream().anyMatch(id::contains)) parts.add(world);
						if (id.contains("redstone_wire")) dust.add(world);
					}
		}
		return new WireRouter.Grid() {
			@Override
			public boolean open(WireRouter.Cell cell) {
				BlockPos pos = new BlockPos(cell.x(), cell.y(), cell.z());
				if (level.isOutsideBuildHeight(pos) || taken.contains(pos)) return false;
				BlockState state = level.getBlockState(pos);
				if (!state.isAir() && !(state.canBeReplaced() && state.getFluidState().isEmpty())) return false;
				if (WireRouter.touchesDust(cell, c -> {
					BlockPos p = new BlockPos(c.x(), c.y(), c.z());
					return dust.contains(p) && !p.equals(from) && !p.equals(to);
				})) return false;
				if (near(pos, from) || near(pos, to)) return true;
				for (Direction side : Direction.values()) if (parts.contains(pos.relative(side))) return false;
				return true;
			}

			@Override
			public boolean holds(WireRouter.Cell cell) {
				BlockPos pos = new BlockPos(cell.x(), cell.y(), cell.z());
				return holding.contains(pos) || level.getBlockState(pos).isFaceSturdy(level, pos, Direction.UP);
			}

			@Override
			public boolean room(WireRouter.Cell cell) {
				BlockPos pos = new BlockPos(cell.x(), cell.y(), cell.z());
				if (level.isOutsideBuildHeight(pos) || taken.contains(pos)) return false;
				BlockState state = level.getBlockState(pos);
				return state.isAir() || state.canBeReplaced() && state.getFluidState().isEmpty();
			}
		};
	}

	private static boolean near(BlockPos a, BlockPos b) {
		return Math.abs(a.getX() - b.getX()) <= 1 && Math.abs(a.getY() - b.getY()) <= 1 && Math.abs(a.getZ() - b.getZ()) <= 1;
	}

	private static WireRouter.Cell cell(BlockPos pos) {
		return new WireRouter.Cell(pos.getX(), pos.getY(), pos.getZ());
	}

	/**
	 * Places supports first, then the redstone, each shaped by its neighbours as a player's placement would be, with
	 * normal block updates; returns the new lever, if any.
	 */
	private static BlockPos build(ServerLevel level, WireRouter.Route route) throws Exception {
		var lookup = level.registryAccess().lookupOrThrow(Registries.BLOCK);
		BlockPos lever = null;
		List<WireRouter.Piece> order = new ArrayList<>(route.pieces());
		order.sort((a, b) -> Boolean.compare(isPart(a.state()), isPart(b.state())));
		for (WireRouter.Piece piece : order) {
			BlockPos pos = new BlockPos(piece.cell().x(), piece.cell().y(), piece.cell().z());
			BlockState state = BlockStateParser.parseForBlock(lookup, piece.state(), false).blockState();
			level.setBlock(pos, Block.updateFromNeighbourShapes(state, level, pos), Block.UPDATE_ALL);
			if (piece.state().contains("lever")) lever = pos;
		}
		return lever;
	}

	private static boolean isPart(String state) {
		return state.contains("redstone_wire") || state.contains("repeater") || state.contains("lever");
	}
}
