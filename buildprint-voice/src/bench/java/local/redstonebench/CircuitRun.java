package local.redstonebench;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.gameevent.GameEvent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Container;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.BasePressurePlateBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.ButtonBlock;
import net.minecraft.world.level.block.ChestBlock;
import net.minecraft.world.level.block.DaylightDetectorBlock;
import net.minecraft.world.level.block.LeverBlock;
import net.minecraft.world.level.block.ObserverBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.ChestType;

/** One circuit's tests, compiled to steps and advanced one game tick at a time. */
public final class CircuitRun {
	static final int SETTLE_TICKS = 60;
	static final int TRUTH_ROW_TICKS = 30;

	private interface Step {
		/** Returns true once the step is finished. */
		boolean tick();

		String describe();
	}

	private final String id;
	private final ServerLevel level;
	private final BlockPos origin;
	private final int[] size;
	private final Map<String, BlockPos> ports = new LinkedHashMap<>();
	private final Map<String, String> kinds = new LinkedHashMap<>();
	private final Deque<Step> steps = new ArrayDeque<>();
	private final List<Map<String, Object>> failures = new ArrayList<>();
	private final Map<String, List<String>> timeline = new LinkedHashMap<>();
	private final Map<String, Integer> last = new LinkedHashMap<>();
	private final Map<String, Integer> marks = new LinkedHashMap<>();
	private final Map<String, ArmorStand> standing = new LinkedHashMap<>();
	private int tick;
	private int stepIndex;
	private int stepCount;
	private int testCount;
	private String testName = "";
	static final int MAX_SNAPSHOTS = 200;
	private final Map<String, BlockPos> watches = new LinkedHashMap<>();
	private final Map<String, List<String>> watched = new LinkedHashMap<>();
	private final Map<String, Integer> watchLast = new LinkedHashMap<>();
	private final Map<String, String> watchStates = new LinkedHashMap<>();
	private final List<JsonObject> breakpoints = new ArrayList<>();
	private final Map<Integer, Boolean> breakHeld = new LinkedHashMap<>();
	private final Map<Integer, Integer> breakValues = new LinkedHashMap<>();
	private final Map<Integer, Integer> breakHits = new LinkedHashMap<>();
	private final List<Map<String, Object>> snapshots = new ArrayList<>();
	private boolean trace;
	private final Map<String, String> traced = new LinkedHashMap<>();
	private final Map<String, List<String>> traces = new LinkedHashMap<>();
	private final List<Map<String, Object>> stepLog = new ArrayList<>();

	/** @param size the box (x, y, z) from {@code origin} that failure snapshots cover */
	public CircuitRun(String id, ServerLevel level, BlockPos origin, int[] size, JsonObject circuit) {
		this.id = id;
		this.level = level;
		this.origin = origin;
		this.size = size;
		for (JsonElement e : circuit.getAsJsonArray("ports")) {
			JsonObject port = e.getAsJsonObject();
			String name = port.get("name").getAsString();
			ports.put(name, origin.offset(port.get("x").getAsInt(), port.get("y").getAsInt(), port.get("z").getAsInt()));
			kinds.put(name, port.get("kind").getAsString());
		}
		readDebug(circuit);
		for (JsonElement test : circuit.getAsJsonArray("tests")) compile(test.getAsJsonObject());
		stepCount = steps.size();
	}

	public String id() {
		return id;
	}

	public boolean passed() {
		return failures.isEmpty();
	}

	public void settle() {
		steps.addFirst(wait(SETTLE_TICKS, "let the circuit settle"));
		stepCount = steps.size();
	}

	/** Advances one game tick; returns true while steps remain. */
	public boolean tick() {
		if (steps.isEmpty()) return false;
		tick++;
		watch();
		while (!steps.isEmpty()) {
			if (!steps.peekFirst().tick()) return true;
			Step done = steps.removeFirst();
			stepLog.add(Map.of("tick", tick, "test", testName, "step", done.describe()));
			stepIndex++;
		}
		for (ArmorStand stand : standing.values()) stand.discard();
		standing.clear();
		return false;
	}

	private void watch() {
		for (Map.Entry<String, BlockPos> port : ports.entrySet()) {
			if (!"output".equals(kinds.get(port.getKey()))) continue;
			int value = read(port.getKey());
			Integer before = last.put(port.getKey(), value);
			if (before == null || before != value) timeline.computeIfAbsent(port.getKey(), k -> new ArrayList<>()).add(tick + ":" + value);
		}
		for (Map.Entry<String, BlockPos> cell : watches.entrySet()) {
			int value = readAt(cell.getValue());
			String state = blockText(level.getBlockState(cell.getValue()));
			String key = cell.getKey();
			Integer before = watchLast.put(key, value);
			String stateBefore = watchStates.put(key, state);
			if (before == null || before != value || !state.equals(stateBefore))
				watched.computeIfAbsent(key, k -> new ArrayList<>()).add(tick + ":" + value + " " + state);
		}
		if (trace) traceBlocks();
		checkBreakpoints();
	}

	/** Records every block in the circuit's box that changed since the last tick, as "tick:state" per "x,y,z". */
	private void traceBlocks() {
		for (int y = 0; y < size[1]; y++)
			for (int z = 0; z < size[2]; z++)
				for (int x = 0; x < size[0]; x++) {
					BlockState state = level.getBlockState(origin.offset(x, y, z));
					String key = x + "," + y + "," + z;
					String text = state.isAir() ? "air" : blockText(state);
					String before = traced.put(key, text);
					if (before == null ? !state.isAir() : !before.equals(text))
						traces.computeIfAbsent(key, k -> new ArrayList<>()).add(tick + ":" + text);
				}
	}

	/**
	 * Checks every breakpoint: at a tick, when a condition starts to hold, or each time a port changes. A breakpoint can
	 * be limited to one test ("test"), fire only on some hits ("hits": 2 is the second hit only, [2, 4] the second to
	 * the fourth), and be a logpoint ("log": true) that records the values without a block snapshot.
	 */
	private void checkBreakpoints() {
		for (int i = 0; i < breakpoints.size(); i++) {
			JsonObject bp = breakpoints.get(i);
			if (bp.has("test") && !bp.get("test").getAsString().equals(testName)) continue;
			String label = bp.has("name") ? bp.get("name").getAsString() : "breakpoint " + (i + 1);
			String reason = null;
			if (bp.has("at") && bp.get("at").getAsInt() == tick) reason = "tick " + tick;
			if (bp.has("when")) {
				JsonObject when = bp.getAsJsonObject("when");
				boolean holds = when.keySet().stream().allMatch(k -> holds(valueOf(k), when.get(k)));
				Boolean was = breakHeld.put(i, holds);
				if (holds && !Boolean.TRUE.equals(was)) reason = when.toString();
			}
			if (bp.has("changes")) {
				String name = bp.get("changes").getAsString();
				int value = valueOf(name);
				Integer was = breakValues.put(i, value);
				if (was != null && was != value) reason = name + " " + was + "→" + value;
			}
			if (reason == null) continue;
			int hit = breakHits.merge(i, 1, Integer::sum);
			if (!inHits(hit, bp.get("hits"))) continue;
			snap(i, label, label + ": " + reason + (hit > 1 ? " (hit " + hit + ")" : ""),
				bp.has("log") && bp.get("log").getAsBoolean());
		}
	}

	/** A condition on a value: a number is equality; a string can be "3", "!=0", ">0", ">=8", "<15" or "<=4". */
	static boolean holds(int value, JsonElement condition) {
		if (condition.isJsonPrimitive() && condition.getAsJsonPrimitive().isNumber()) return value == condition.getAsInt();
		String c = condition.getAsString().replace(" ", "");
		String op = c.startsWith(">=") || c.startsWith("<=") || c.startsWith("!=") ? c.substring(0, 2)
			: c.startsWith(">") || c.startsWith("<") || c.startsWith("=") ? c.substring(0, 1) : "=";
		int n = Integer.parseInt(c.substring(c.startsWith(op) ? op.length() : 0));
		return switch (op) {
			case ">=" -> value >= n;
			case "<=" -> value <= n;
			case "!=" -> value != n;
			case ">" -> value > n;
			case "<" -> value < n;
			default -> value == n;
		};
	}

	private static boolean inHits(int hit, JsonElement hits) {
		if (hits == null) return true;
		if (hits.isJsonPrimitive()) return hit == hits.getAsInt();
		JsonArray range = hits.getAsJsonArray();
		return hit >= range.get(0).getAsInt() && hit <= range.get(1).getAsInt();
	}

	/** A port's or a watched cell's value. */
	private int valueOf(String name) {
		BlockPos cell = watches.get(name);
		return cell != null ? readAt(cell) : read(name);
	}

	/** Records a breakpoint hit with every port's and watched cell's value; a logpoint leaves out the block snapshot. */
	private void snap(int index, String name, String reason, boolean log) {
		if (snapshots.size() >= MAX_SNAPSHOTS) return;
		Map<String, Object> s = new LinkedHashMap<>();
		s.put("tick", tick);
		s.put("test", testName);
		s.put("breakpoint", index);
		s.put("name", name);
		s.put("reason", reason);
		s.put("kind", log ? "log" : "break");
		Map<String, Integer> values = new LinkedHashMap<>();
		for (String port : ports.keySet()) values.put(port, read(port));
		for (String cell : watches.keySet()) values.put(cell, valueOf(cell));
		s.put("values", values);
		if (!log) s.put("blocks", snapshot());
		snapshots.add(s);
	}

	private static String blockText(BlockState state) {
		return state.toString().replace("Block{minecraft:", "").replace("}", "");
	}

	private void readDebug(JsonObject circuit) {
		if (!circuit.has("debug")) return;
		JsonObject debug = circuit.getAsJsonObject("debug");
		trace = debug.has("trace") && debug.get("trace").getAsBoolean();
		if (debug.has("watch")) for (JsonElement e : debug.getAsJsonArray("watch")) {
			if (e.isJsonPrimitive()) {
				String name = e.getAsString();
				watches.put(name, port(name));
			} else {
				JsonObject cell = e.getAsJsonObject();
				String name = cell.has("name") ? cell.get("name").getAsString() : cell.get("x") + "," + cell.get("y") + "," + cell.get("z");
				watches.put(name, origin.offset(cell.get("x").getAsInt(), cell.get("y").getAsInt(), cell.get("z").getAsInt()));
			}
		}
		if (debug.has("breakpoints")) for (JsonElement e : debug.getAsJsonArray("breakpoints")) breakpoints.add(e.getAsJsonObject());
	}

	private void compile(JsonObject test) {
		testCount++;
		String name = test.has("name") ? test.get("name").getAsString() : "test " + testCount;
		steps.add(once("start " + name, () -> testName = name));
		if (test.has("truth")) {
			JsonObject truth = test.getAsJsonObject("truth");
			List<String> in = strings(truth.getAsJsonArray("in"));
			List<String> out = strings(truth.getAsJsonArray("out"));
			int ticks = truth.has("ticks") ? truth.get("ticks").getAsInt() : TRUTH_ROW_TICKS;
			for (JsonElement row : truth.getAsJsonArray("rows")) {
				String[] sides = row.getAsString().split(":");
				Map<String, Integer> set = new LinkedHashMap<>();
				Map<String, Integer> expect = new LinkedHashMap<>();
				for (int i = 0; i < in.size(); i++) set.put(in.get(i), Character.digit(sides[0].charAt(i), 16));
				for (int i = 0; i < out.size(); i++) expect.put(out.get(i), Character.digit(sides[1].charAt(i), 16));
				steps.add(set(set));
				steps.add(wait(ticks, "wait " + ticks + " ticks"));
				steps.add(expect(expect, "row " + row.getAsString()));
			}
		}
		if (test.has("steps")) for (JsonElement e : test.getAsJsonArray("steps")) compileStep(e.getAsJsonObject());
	}

	private void compileStep(JsonObject step) {
		if (step.has("note") && step.size() == 1) steps.add(once("note: " + step.get("note").getAsString(), () -> {}));
		else if (step.has("set")) steps.add(set(values(step.getAsJsonObject("set"))));
		else if (step.has("run")) steps.add(wait(step.get("run").getAsInt(), "run " + step.get("run").getAsInt() + " ticks"));
		else if (step.has("expect")) steps.add(expect(values(step.getAsJsonObject("expect")), "expect " + step.get("expect")));
		else if (step.has("press")) steps.add(once("press " + step.get("press").getAsString(), () -> press(step.get("press").getAsString())));
		else if (step.has("bump")) steps.add(once("bump " + step.get("bump").getAsString(), () -> bump(step.get("bump").getAsString())));
		else if (step.has("mark")) steps.add(once("mark " + step.get("mark").getAsString(), () -> marks.put(step.get("mark").getAsString(), read(step.get("mark").getAsString()))));
		else if (step.has("changed")) steps.add(changed(values(step.getAsJsonObject("changed"))));
		else if (step.has("count")) steps.add(count(step.getAsJsonObject("count")));
		else if (step.has("window")) steps.add(window(step.getAsJsonObject("window")));
		else if (step.has("seen")) steps.add(seen(values(step.getAsJsonObject("seen")), step.has("ticks") ? step.get("ticks").getAsInt() : 60));
		else if (step.has("give")) steps.add(once("give " + step.get("give") + " to " + step.get("at").getAsString(),
				() -> give(step.get("at").getAsString(), step.get("give").getAsString(), step.has("amount") ? step.get("amount").getAsInt() : 1,
						step.has("stacks") && step.get("stacks").getAsBoolean())));
		else if (step.has("clear")) steps.add(once("clear " + step.get("clear"), () -> strings(step.getAsJsonArray("clear")).forEach(this::clear)));
		else if (step.has("drops")) steps.add(once("drops near " + step.get("drops").getAsString(), () -> drops(step.get("drops").getAsString())));
		else if (step.has("items")) steps.add(items(step.getAsJsonObject("items"), step.has("ticks") ? step.get("ticks").getAsInt() : 0));
		else if (step.has("vibrate")) steps.add(once("vibrate " + step.get("vibrate").getAsString() + " at " + step.get("at").getAsString(),
				() -> vibrate(step.get("vibrate").getAsString(), step.get("at").getAsString())));
		else steps.add(once("unknown step " + step, () -> fail("unknown step " + step, null, null)));
	}

	private Step once(String text, Runnable action) {
		return new Step() {
			public boolean tick() {
				action.run();
				return true;
			}

			public String describe() {
				return text;
			}
		};
	}

	private Step wait(int ticks, String text) {
		return new Step() {
			int left = ticks;

			public boolean tick() {
				return --left <= 0;
			}

			public String describe() {
				return text;
			}
		};
	}

	private Step set(Map<String, Integer> values) {
		return once("set " + values, () -> values.forEach(this::set));
	}

	private Step expect(Map<String, Integer> values, String text) {
		return once(text, () -> values.forEach((port, want) -> {
			int got = read(port);
			if (got != want) fail(text + ": " + port + " should be " + want + " but is " + got, want, got);
		}));
	}

	/**
	 * The container at a position. A double chest is one container, unless both of its halves are ports: then each
	 * port means its own half.
	 */
	private Container containerAt(BlockPos pos) {
		BlockState state = level.getBlockState(pos);
		if (state.getBlock() instanceof ChestBlock chest && !(ports.containsValue(pos) && otherHalfIsPort(state, pos)))
			return ChestBlock.getContainer(chest, state, level, pos, true);
		return level.getBlockEntity(pos) instanceof Container container ? container : null;
	}

	private boolean otherHalfIsPort(BlockState chest, BlockPos pos) {
		return chest.getValue(BlockStateProperties.CHEST_TYPE) != ChestType.SINGLE && ports.containsValue(pos.relative(ChestBlock.getConnectedDirection(chest)));
	}

	/** Empties the container at a port. */
	private void clear(String name) {
		Container container = containerAt(port(name));
		if (container == null) {
			fail("clear: " + name + " is not a container", "container", level.getBlockState(port(name)).toString());
			return;
		}
		container.clearContent();
		container.setChanged();
		level.updateNeighbourForOutputSignal(port(name), level.getBlockState(port(name)).getBlock());
	}

	/** Puts {@code amount} items into empty slots: one per slot, or full stacks when {@code stacks} is set. */
	private void give(String name, String item, int amount, boolean stacks) {
		Container container = containerAt(port(name));
		if (container == null) {
			fail("give: " + name + " is not a container", "container", level.getBlockState(port(name)).toString());
			return;
		}
		var kind = BuiltInRegistries.ITEM.getValue(Identifier.parse(item));
		for (int slot = 0; slot < container.getContainerSize() && amount > 0; slot++) {
			if (!container.getItem(slot).isEmpty()) continue;
			int n = stacks ? Math.min(amount, kind.getDefaultMaxStackSize()) : 1;
			container.setItem(slot, new ItemStack(kind, n));
			amount -= n;
		}
		container.setChanged();
		if (amount > 0) fail("give: " + name + " had no room for " + amount + " more " + item, 0, amount);
	}

	/** Reports every loose item within 4 blocks of a port, with its position relative to the circuit. */
	private void drops(String name) {
		BlockPos at = port(name);
		var box = new net.minecraft.world.phys.AABB(at).inflate(4);
		StringBuilder found = new StringBuilder();
		for (var item : level.getEntitiesOfClass(net.minecraft.world.entity.item.ItemEntity.class, box)) {
			found.append(item.getItem().getCount()).append(' ').append(BuiltInRegistries.ITEM.getKey(item.getItem().getItem()).getPath())
					.append(String.format(" at %.2f,%.2f,%.2f; ", item.getX() - at.getX(), item.getY() - at.getY(), item.getZ() - at.getZ()));
		}
		for (BlockPos pos : BlockPos.betweenClosed(at.offset(-6, -6, -6), at.offset(6, 6, 6))) {
			if (!(level.getBlockEntity(pos) instanceof Container c) || c.isEmpty()) continue;
			found.append("[").append(pos.getX() - at.getX()).append(',').append(pos.getY() - at.getY()).append(',').append(pos.getZ() - at.getZ()).append(": ");
			for (int i = 0; i < c.getContainerSize(); i++) {
				ItemStack it = c.getItem(i);
				if (!it.isEmpty()) found.append(i).append('=').append(it.getCount()).append(BuiltInRegistries.ITEM.getKey(it.getItem()).getPath()).append(' ');
			}
			found.append("] ");
		}
		fail("drops near " + name + ": " + (found.isEmpty() ? "none" : found), "", found.toString());
	}

	/**
	 * Counts items for a key like {@code C1}, {@code C1:carrot} (only carrots) or {@code T1+T2+T3:stick} (summed over ports);
	 * {@code *} counts every container in the circuit (each chest half once).
	 * A double chest counts both halves, unless each half is a port of its own. Returns -1 when a port holds no container.
	 */
	private int items(String key) {
		String[] parts = key.split(":", 2);
		String only = parts.length > 1 ? (parts[1].contains(":") ? parts[1] : "minecraft:" + parts[1]) : null;
		int total = 0;
		List<Container> containers = new ArrayList<>();
		if (parts[0].equals("*")) {
			for (BlockPos pos : BlockPos.betweenClosed(origin, origin.offset(size[0] - 1, size[1] - 1, size[2] - 1)))
				if (level.getBlockEntity(pos) instanceof Container container) containers.add(container);
		} else {
			for (String name : parts[0].split("\\+")) {
				Container container = containerAt(port(name));
				if (container == null) return -1;
				containers.add(container);
			}
		}
		for (Container container : containers) {
			for (int slot = 0; slot < container.getContainerSize(); slot++) {
				ItemStack stack = container.getItem(slot);
				if (only == null || BuiltInRegistries.ITEM.getKey(stack.getItem()).toString().equals(only)) total += stack.getCount();
			}
		}
		return total;
	}

	/** Waits up to {@code ticks} for every listed container's item count to be in its [min, max], then checks them. */
	private Step items(JsonObject spec, int ticks) {
		Map<String, int[]> want = new LinkedHashMap<>();
		for (String key : spec.keySet()) {
			JsonArray range = spec.getAsJsonArray(key);
			want.put(key, new int[] {range.get(0).getAsInt(), range.get(1).getAsInt()});
		}
		return new Step() {
			int left = ticks;

			public boolean tick() {
				boolean ok = want.entrySet().stream().allMatch(e -> {
					int n = items(e.getKey());
					return n >= e.getValue()[0] && n <= e.getValue()[1];
				});
				if (ok) return true;
				if (left-- > 0) return false;
				want.forEach((port, range) -> {
					int n = items(port);
					if (n < range[0] || n > range[1]) fail("items: " + port + " holds " + n + ", want " + range[0] + ".." + range[1], range[0], n);
				});
				return true;
			}

			public String describe() {
				return "items " + spec + " within " + ticks + " ticks";
			}
		};
	}

	private Step changed(Map<String, Integer> values) {
		return once("changed " + values, () -> values.forEach((port, want) -> {
			int now = read(port);
			int was = marks.getOrDefault(port, now);
			int got = now != was ? 1 : 0;
			marks.put(port, now);
			if (got != want) fail("changed: " + port + (want == 1 ? " should have flipped but stayed " : " should have stayed but flipped to ") + now, want, got);
		}));
	}

	private Step count(JsonObject spec) {
		String out = spec.get("out").getAsString();
		int ticks = spec.get("ticks").getAsInt();
		JsonArray on = spec.has("on") ? spec.getAsJsonArray("on") : null;
		JsonArray toggles = spec.has("toggles") ? spec.getAsJsonArray("toggles") : null;
		return new Step() {
			int left = ticks;
			int onTicks;
			int flips;
			Integer previous;

			public boolean tick() {
				int value = read(out) > 0 ? 1 : 0;
				if (value == 1) onTicks++;
				if (previous != null && previous != value) flips++;
				previous = value;
				if (--left > 0) return false;
				if (on != null && (onTicks < on.get(0).getAsInt() || onTicks > on.get(1).getAsInt()))
					fail(describe() + ": " + out + " was on for " + onTicks + " ticks", on.toString(), onTicks);
				if (toggles != null && (flips < toggles.get(0).getAsInt() || flips > toggles.get(1).getAsInt()))
					fail(describe() + ": " + out + " switched " + flips + " times", toggles.toString(), flips);
				return true;
			}

			public String describe() {
				return "count " + out + " over " + ticks + " ticks" + (on != null ? ", on " + on : "") + (toggles != null ? ", switches " + toggles : "");
			}
		};
	}

	/** Counts how often each of several outputs switches during one window: {"ticks": 80, "toggles": {"H1": [2, 2], "H2": [0, 0]}}. */
	private Step window(JsonObject spec) {
		int ticks = spec.get("ticks").getAsInt();
		JsonObject toggles = spec.getAsJsonObject("toggles");
		return new Step() {
			int left = ticks;
			final Map<String, Integer> flips = new LinkedHashMap<>();
			final Map<String, Integer> previous = new LinkedHashMap<>();

			public boolean tick() {
				for (String out : toggles.keySet()) {
					int value = read(out) > 0 ? 1 : 0;
					Integer was = previous.put(out, value);
					if (was != null && was != value) flips.merge(out, 1, Integer::sum);
				}
				if (--left > 0) return false;
				for (String out : toggles.keySet()) {
					JsonArray range = toggles.getAsJsonArray(out);
					int got = flips.getOrDefault(out, 0);
					if (got < range.get(0).getAsInt() || got > range.get(1).getAsInt())
						fail(describe() + ": " + out + " switched " + got + " times", range.toString(), got);
				}
				return true;
			}

			public String describe() {
				return "window " + ticks + " ticks " + toggles;
			}
		};
	}

	/** Watches several outputs for a while: 1 means it must come on at least once, 0 that it must never come on. */
	private Step seen(Map<String, Integer> want, int ticks) {
		return new Step() {
			int left = ticks;
			final Map<String, Integer> onTicks = new LinkedHashMap<>();

			public boolean tick() {
				for (String out : want.keySet()) if (read(out) > 0) onTicks.merge(out, 1, Integer::sum);
				if (--left > 0) return false;
				want.forEach((out, w) -> {
					int got = onTicks.getOrDefault(out, 0) > 0 ? 1 : 0;
					if (got != w) fail(describe() + ": " + out + (w == 1 ? " never came on" : " came on for " + onTicks.get(out) + " ticks"), w, got);
				});
				return true;
			}

			public String describe() {
				return "seen " + want + " over " + ticks + " ticks";
			}
		};
	}

	private void fail(String message, Object expected, Object actual) {
		Map<String, Object> f = new LinkedHashMap<>();
		f.put("tick", tick);
		f.put("test", testName);
		f.put("step", stepIndex);
		f.put("message", message);
		if (expected != null) f.put("expected", expected);
		if (actual != null) f.put("actual", actual);
		f.put("blocks", snapshot());
		failures.add(f);
	}

	/** Every block with state in the circuit's box at this moment, as "x,y,z block[props]" relative to the stamp. */
	private List<String> snapshot() {
		List<String> out = new ArrayList<>();
		for (int y = 0; y < size[1]; y++)
			for (int z = 0; z < size[2]; z++)
				for (int x = 0; x < size[0]; x++) {
					BlockState state = level.getBlockState(origin.offset(x, y, z));
					if (state.isAir() || state.getProperties().isEmpty() && !state.is(Blocks.MOVING_PISTON)) continue;
					out.add(x + "," + y + "," + z + " " + state.toString().replace("Block{minecraft:", "").replace("}", ""));
				}
		return out;
	}

	private BlockPos port(String name) {
		BlockPos pos = ports.get(name);
		if (pos == null) throw new IllegalArgumentException(id + " has no port " + name);
		return pos;
	}

	/** Puts an input port into the given value, using the part the way a player would. */
	private void set(String name, int value) {
		BlockPos pos = port(name);
		BlockState state = level.getBlockState(pos);
		Block block = state.getBlock();
		BlockEntity entity = level.getBlockEntity(pos);
		if (block instanceof LeverBlock lever) {
			if (state.getValue(BlockStateProperties.POWERED) != (value > 0)) lever.pull(state, level, pos, null);
		} else if (block instanceof ButtonBlock button) {
			if (value > 0 && !state.getValue(BlockStateProperties.POWERED)) button.press(state, level, pos, null);
		} else if (block instanceof BasePressurePlateBlock) {
			stand(name, pos, value > 0);
		} else if (block instanceof DaylightDetectorBlock) {
			boolean inverted = state.getValue(BlockStateProperties.INVERTED);
			boolean day = (value > 0) != inverted;
			command("weather clear");
			level.setRainLevel(0.0F);
			level.setThunderLevel(0.0F);
			command("time set " + (day ? "noon" : "midnight"));
		} else if (entity instanceof Container container) {
			fill(container, value);
			entity.setChanged();
			level.updateNeighbourForOutputSignal(pos, block);
		} else {
			fail("cannot set " + name + " (" + state + ")", value, null);
		}
	}

	private void press(String name) {
		BlockPos pos = port(name);
		BlockState state = level.getBlockState(pos);
		if (state.getBlock() instanceof ButtonBlock button) button.press(state, level, pos, null);
		else if (state.getBlock() instanceof LeverBlock lever) lever.pull(state, level, pos, null);
		else if (state.getBlock() instanceof BasePressurePlateBlock) stand(name, pos, true);
		else fail("cannot press " + name + " (" + state + ")", null, null);
	}

	/**
	 * Makes the part notice a change, as if something next to it moved or grew. A plant port means the plant grows into that
	 * spot: a block already there is taken away silently first, so only the growth is seen.
	 */
	private void bump(String name) {
		BlockPos pos = port(name);
		BlockState state = level.getBlockState(pos);
		if (state.getBlock() instanceof ObserverBlock) {
			level.scheduleTick(pos, state.getBlock(), 2);
		} else if (state.is(Blocks.SUGAR_CANE) || state.is(Blocks.BAMBOO) || state.is(Blocks.CACTUS) || state.isAir()) {
			Block plant = state.isAir() ? level.getBlockState(pos.below()).getBlock() : state.getBlock();
			if (!state.isAir()) level.setBlock(pos, Blocks.AIR.defaultBlockState(), Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE);
			level.setBlock(pos, plant.defaultBlockState(), Block.UPDATE_ALL);
		} else {
			for (Direction side : Direction.values()) level.neighborChanged(level.getBlockState(pos.relative(side)), pos.relative(side), state.getBlock(), null, false);
		}
	}

	/**
	 * Makes a vibration at a port the way the game would for that action, without needing the block: footsteps (step),
	 * a chest opening or closing, a button or piston (block_activate / block_deactivate), a block changing or placed.
	 */
	private void vibrate(String event, String name) {
		Holder<GameEvent> holder = switch (event) {
			case "step" -> GameEvent.STEP;
			case "container_open" -> GameEvent.CONTAINER_OPEN;
			case "container_close" -> GameEvent.CONTAINER_CLOSE;
			case "block_activate" -> GameEvent.BLOCK_ACTIVATE;
			case "block_deactivate" -> GameEvent.BLOCK_DEACTIVATE;
			case "block_change" -> GameEvent.BLOCK_CHANGE;
			case "block_place" -> GameEvent.BLOCK_PLACE;
			default -> null;
		};
		if (holder == null) fail("unknown vibration " + event, null, null);
		else level.gameEvent((Entity) null, holder, port(name));
	}

	private void stand(String name, BlockPos pos, boolean on) {
		ArmorStand current = standing.remove(name);
		if (current != null) current.discard();
		if (!on) return;
		ArmorStand stand = new ArmorStand(level, pos.getX() + 0.5, pos.getY(), pos.getZ() + 0.5);
		level.addFreshEntity(stand);
		standing.put(name, stand);
	}

	/** Fills a container so a comparator reading it gives exactly {@code signal}. */
	static void fill(Container container, int signal) {
		container.clearContent();
		if (signal <= 0) return;
		int slots = container.getContainerSize();
		int items = Math.max(1, (int) Math.ceil((signal - 1) / 14.0 * slots * 64));
		for (int slot = 0; slot < slots && items > 0; slot++) {
			int count = Math.min(64, items);
			container.setItem(slot, new ItemStack(Items.COBBLESTONE, count));
			items -= count;
		}
	}

	private void command(String text) {
		MinecraftServer server = level.getServer();
		server.getCommands().performPrefixedCommand(server.createCommandSourceStack().withSuppressedOutput(), text);
	}

	/** Reads a port as a number: 1/0 for lamps, pistons, hoppers and switches, dust and others by signal. */
	public int read(String name) {
		return readAt(port(name));
	}

	private int readAt(BlockPos pos) {
		BlockState state = level.getBlockState(pos);
		if (state.hasProperty(BlockStateProperties.LIT) && state.is(Blocks.REDSTONE_LAMP)) return state.getValue(BlockStateProperties.LIT) ? 1 : 0;
		if (state.hasProperty(BlockStateProperties.EXTENDED)) return state.getValue(BlockStateProperties.EXTENDED) ? 1 : 0;
		if (state.is(Blocks.MOVING_PISTON)) return 1;
		if (state.hasProperty(BlockStateProperties.POWER)) return state.getValue(BlockStateProperties.POWER) > 0 ? 1 : 0;
		if (state.hasProperty(BlockStateProperties.ENABLED)) return state.getValue(BlockStateProperties.ENABLED) ? 1 : 0;
		if (state.hasProperty(BlockStateProperties.POWERED)) return state.getValue(BlockStateProperties.POWERED) ? 1 : 0;
		if (state.hasProperty(BlockStateProperties.LIT)) return state.getValue(BlockStateProperties.LIT) ? 1 : 0;
		return level.getBestNeighborSignal(pos) > 0 ? 1 : 0;
	}

	public Map<String, Object> report() {
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("id", id);
		out.put("passed", passed());
		out.put("origin", List.of(origin.getX(), origin.getY(), origin.getZ()));
		out.put("ticks", tick);
		out.put("steps", stepCount);
		out.put("size", List.of(size[0], size[1], size[2]));
		out.put("failures", failures);
		out.put("outputs", timeline);
		if (!watched.isEmpty()) out.put("watch", watched);
		if (!snapshots.isEmpty()) out.put("snapshots", snapshots);
		if (trace) out.put("trace", traces);
		out.put("log", stepLog);
		return out;
	}

	public List<String> summary() {
		List<String> lines = new ArrayList<>();
		lines.add((passed() ? "PASS " : "FAIL ") + id);
		for (Map<String, Object> f : failures) lines.add("    tick " + f.get("tick") + " (" + f.get("test") + "): " + f.get("message"));
		return lines;
	}

	private static List<String> strings(JsonArray array) {
		List<String> out = new ArrayList<>();
		for (JsonElement e : array) out.add(e.getAsString());
		return out;
	}

	private static Map<String, Integer> values(JsonObject object) {
		Map<String, Integer> out = new LinkedHashMap<>();
		for (String key : object.keySet()) {
			JsonElement v = object.get(key);
			out.put(key, v.getAsJsonPrimitive().isNumber() ? v.getAsInt() : Integer.parseInt(v.getAsString(), 16));
		}
		return out;
	}
}
