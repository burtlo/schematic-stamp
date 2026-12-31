package local.redstonebench;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import net.fabricmc.fabric.api.gametest.v1.GameTest;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerLevel;

/**
 * Runs the tests stored in each redstone stamp's {@code circuit.tests} against the real game.
 * Every circuit is placed at its own spot and all of them tick side by side.
 */
public final class RedstoneBenchTests {
	private static final int SPACING = 48;
	private static final int COLUMNS = 6;

	/** One circuit to run: a Sponge schematic and its circuit description (ports and tests). */
	record Entry(String id, Path schem, JsonObject circuit) {}

	/** The circuit file beside a schematic: {@code name.schem} pairs with {@code name.circuit.json}. */
	static Path circuitFileFor(Path schem) {
		String name = schem.getFileName().toString();
		return schem.resolveSibling(name.substring(0, name.lastIndexOf('.')) + ".circuit.json");
	}

	/** A library stamp's circuit: its {@code schematic.circuit.json} when there is one, else {@code circuit} in stamp.json. */
	static JsonObject circuitFor(Path dir) throws IOException {
		Path file = circuitFileFor(dir.resolve("schematic.schem"));
		if (Files.isRegularFile(file)) return readJson(file);
		Path stamp = dir.resolve("stamp.json");
		if (!Files.isRegularFile(stamp)) return null;
		JsonObject json = readJson(stamp);
		return json.has("circuit") ? json.getAsJsonObject("circuit") : null;
	}

	static JsonObject readJson(Path file) throws IOException {
		return JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8)).getAsJsonObject();
	}

	/** True when this run was started for a manifest (stamp test), which leaves out the wire scenarios. */
	public static boolean manifestRun() {
		return !System.getProperty("redstonebench.manifest", "").isEmpty() || StepBenchTests.requested();
	}

	private static List<Entry> entries(Path library, String only) throws IOException {
		List<Entry> out = new ArrayList<>();
		String manifest = System.getProperty("redstonebench.manifest", "");
		if (!manifest.isEmpty()) {
			for (var e : JsonParser.parseString(Files.readString(Path.of(manifest), StandardCharsets.UTF_8)).getAsJsonArray()) {
				JsonObject item = e.getAsJsonObject();
				Path schem = Path.of(item.get("schem").getAsString());
				JsonObject circuit = item.has("circuit") ? item.getAsJsonObject("circuit") : readJson(circuitFileFor(schem));
				out.add(new Entry(item.get("id").getAsString(), schem, circuit));
			}
			return out;
		}
		try (Stream<Path> dirs = Files.list(library)) {
			for (Path dir : dirs.sorted().toList()) {
				Path schem = dir.resolve("schematic.schem");
				if (!Files.isRegularFile(schem)) continue;
				String id = dir.getFileName().toString();
				if (!only.isEmpty() && !List.of(only.split(",")).contains(id)) continue;
				out.add(new Entry(id, schem, circuitFor(dir)));
			}
		}
		return out;
	}

	@GameTest(maxTicks = 24000)
	public void library(GameTestHelper helper) {
		if (StepBenchTests.requested()) {
			helper.succeed();
			return;
		}
		ServerLevel level = helper.getLevel();
		Path library = Path.of(System.getProperty("redstonebench.library", "../library/redstone"));
		Path report = Path.of(System.getProperty("redstonebench.report", "report.json"));
		String only = System.getProperty("redstonebench.only", "");
		List<CircuitRun> runs = new ArrayList<>();
		List<Map<String, Object>> skipped = new ArrayList<>();
		BlockPos base = helper.absolutePos(BlockPos.ZERO).offset(SPACING, 4, SPACING);
		List<Entry> entries;
		try {
			entries = entries(library, only);
		} catch (Exception e) {
			helper.fail("Could not read the circuits: " + e);
			return;
		}
		for (Entry entry : entries) {
			JsonObject circuit = entry.circuit();
			if (circuit == null || !circuit.has("tests") || circuit.getAsJsonArray("tests").isEmpty()) {
				skipped.add(Map.of("id", entry.id(), "reason", "no tests"));
				continue;
			}
			int index = runs.size();
			BlockPos origin = base.offset((index % COLUMNS) * SPACING, 0, (index / COLUMNS) * SPACING);
			try {
				Schem placed = Schem.read(entry.schem());
				placed.forceChunks(level, origin);
				placed.floor(level, origin);
				placed.place(level, origin);
				runs.add(new CircuitRun(entry.id(), level, origin, new int[]{placed.width, placed.height, placed.length}, circuit));
			} catch (Exception e) {
				skipped.add(Map.of("id", entry.id(), "reason", "could not place: " + e));
			}
		}
		for (CircuitRun run : runs) run.settle();
		boolean[] finished = {false};
		helper.onEachTick(() -> {
			if (finished[0]) return;
			boolean busy = false;
			for (CircuitRun run : runs) busy |= run.tick();
			if (busy) return;
			finished[0] = true;
			List<String> failed = runs.stream().filter(r -> !r.passed()).map(CircuitRun::id).toList();
			writeReport(report, runs, skipped);
			System.out.println("[redstone-bench] " + (runs.size() - failed.size()) + "/" + runs.size() + " circuits passed" + (failed.isEmpty() ? "" : "; failed: " + String.join(", ", failed)));
			for (CircuitRun run : runs) for (String line : run.summary()) System.out.println("[redstone-bench] " + line);
			if (failed.isEmpty()) helper.succeed();
			else helper.fail(failed.size() + " circuits failed: " + String.join(", ", failed));
		});
	}

	private static void writeReport(Path file, List<CircuitRun> runs, List<Map<String, Object>> skipped) {
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("passed", runs.stream().filter(CircuitRun::passed).count());
		out.put("failed", runs.stream().filter(r -> !r.passed()).count());
		out.put("circuits", runs.stream().map(CircuitRun::report).toList());
		out.put("skipped", skipped);
		Gson gson = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();
		try {
			Files.createDirectories(file.toAbsolutePath().getParent());
			Files.writeString(file, gson.toJson(out), StandardCharsets.UTF_8);
		} catch (IOException e) {
			System.out.println("[redstone-bench] could not write report: " + e);
		}
	}
}
