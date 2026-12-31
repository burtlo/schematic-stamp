package local.redstonebench;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import net.fabricmc.fabric.api.gametest.v1.GameTest;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.Mob;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.decoration.ItemFrame;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.block.AbstractCauldronBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.ChiseledBookShelfBlock;
import net.minecraft.world.level.block.LeverBlock;
import net.minecraft.world.level.block.TrapDoorBlock;
import net.minecraft.world.level.block.PointedDripstoneBlock;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.LeavesBlock;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.Half;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.CollisionContext;

/**
 * Plays builds made in steps through as a player would: only the blocks that differ in a step are broken or placed, and
 * the game does the rest. Once at rest the world must match the step's schematic.
 */
public final class StepBenchTests {
	private static final int SPACING = 48;
	private static final int COLUMNS = 6;
	private static final int REST_TICKS = 40;
	/** Long enough for a cushion or a frame with nothing under it to fall off. */
	private static final int LAST_REST_TICKS = 120;
	/** Longer than a fish lives without water: 15 seconds of air, and then a few of harm. */
	private static final int FISH_TICKS = Math.max(440, 20 * Integer.getInteger("redstonebench.animalSeconds", 0));
	/** A drop takes two and a half seconds to land, and a tick for each block it falls. */
	private static final int DRIP_TICKS = 80;
	private static final int MOST_FAILURES = 8;

	private record Step(String title, boolean auto, Schem schem, BlockState[] states) {}

	public static boolean requested() {
		return !System.getProperty("redstonebench.steps", "").isEmpty();
	}

	private static final class Run {
		final String id;
		final ServerLevel level;
		final BlockPos origin;
		final Player player;
		final List<Step> steps = new ArrayList<>();
		final List<String> failures = new ArrayList<>();
		int at, wait = REST_TICKS, checked;

		Run(JsonObject entry, ServerLevel level, BlockPos origin, Player player) throws Exception {
			this.id = entry.get("id").getAsString();
			this.level = level;
			this.origin = origin;
			this.player = player;
			for (JsonElement element : entry.getAsJsonArray("steps")) {
				JsonObject step = element.getAsJsonObject();
				Schem schem = Schem.read(Path.of(step.get("schem").getAsString()));
				steps.add(new Step(step.get("title").getAsString(), step.get("auto").getAsBoolean(), schem, schem.states(level)));
			}
			Schem first = steps.get(0).schem();
			first.forceChunks(level, origin);
			first.floor(level, origin);
			first.place(level, origin);
			for (StandSpot stand : first.stands) put(stand);
		}

		BlockPos pos(int cell) {
			Schem size = steps.get(0).schem();
			int layer = size.width * size.length;
			return origin.offset(cell % layer % size.width, cell / layer, cell % layer / size.width);
		}

		void fail(int cell, String text) {
			fail("block " + pos(cell).subtract(origin).toShortString() + ": " + text);
		}

		void fail(String text) {
			if (failures.size() < MOST_FAILURES) failures.add("step " + (at + 1) + " (" + steps.get(at).title() + "), " + text);
		}

		/** Breaks and places what differs from the step before, bottom to top: blocks first, then armour stands. */
		void act() {
			BlockState[] before = steps.get(at - 1).states(), now = steps.get(at).states();
			List<StandSpot> toPlace = new ArrayList<>(steps.get(at).schem().stands);
			takeOrDressStands(toPlace);
			for (int i = 0; i < now.length; i++)
				if (now[i] != before[i] && !before[i].isAir() && !clicked(before[i], now[i]) && !booked(before[i], now[i])) level.destroyBlock(pos(i), false);
			for (int i = 0; i < now.length; i++) {
				if (now[i] == before[i] || now[i].isAir()) continue;
				if (level.getBlockState(pos(i)) == now[i]) continue; // The other half of a door that was just clicked.
				if (booked(before[i], now[i])) {
					for (int slot = Books.SLOTS - 1; slot >= 0; slot--)
						if (Books.in(before[i], slot) != Books.in(now[i], slot) && !Books.click(level, pos(i), slot)) fail(i, "nothing happens to the book in slot " + slot);
					continue;
				}
				if (clicked(before[i], now[i])) {
					level.getBlockState(pos(i)).useWithoutItem(level, player, new BlockHitResult(Vec3.atCenterOf(pos(i)), Direction.UP, pos(i), false));
					continue;
				}
				if (now[i].getBlock() instanceof TrapDoorBlock) checkTrapdoor(i, before[i], now);
				if (!now[i].canSurvive(level, pos(i))) fail(i, now[i] + " has nothing to hold on to");
				if (now[i].getBlock() != before[i].getBlock() && !level.isUnobstructed(now[i], pos(i), CollisionContext.empty())) fail(i, now[i] + " cannot be placed, an armour stand is in the way");
				level.setBlock(pos(i), now[i], Block.UPDATE_ALL);
			}
			for (StandSpot stand : toPlace) {
				if (stand.attached()) {
					put(stand);
					continue;
				}
				if (!stand.inMiddle()) fail(stand + ": one can only be put down in the middle of a block, at its bottom");
				if (!stand.fits(level, origin)) fail(stand + ": something is in the way");
				stand.spawn(level, origin);
			}
		}

		/** Lets a drop fall into each cauldron that fills in this step, which would take minutes. True if there is one. */
		boolean drip() {
			boolean any = false;
			BlockState[] before = steps.get(at - 1).states(), now = steps.get(at).states();
			for (int i = 0; i < now.length; i++) {
				if (now[i] == before[i] || !(before[i].getBlock() instanceof AbstractCauldronBlock) || !(now[i].getBlock() instanceof AbstractCauldronBlock)) continue;
				any = true;
				if (!dripInto(level, pos(i))) fail(i, "no drop ever falls into the cauldron");
			}
			return any;
		}

		/** Whether only books differ, which go in and out one by one, the bottom row first and from right to left. */
		static boolean booked(BlockState before, BlockState now) {
			return before.getBlock() == now.getBlock() && now.getBlock() instanceof ChiseledBookShelfBlock
					&& before.getValue(BlockStateProperties.HORIZONTAL_FACING) == now.getValue(BlockStateProperties.HORIZONTAL_FACING);
		}

		/** Whether a click changes one into the other: a trapdoor or door opened or closed, a lever flipped. */
		static boolean clicked(BlockState before, BlockState now) {
			if (before.getBlock() != now.getBlock()) return false;
			if (now.getBlock() instanceof LeverBlock) return before.cycle(BlockStateProperties.POWERED) == now;
			return now.hasProperty(BlockStateProperties.OPEN) && before.cycle(BlockStateProperties.OPEN) == now;
		}

		/** A trapdoor goes down closed, against a block at its hinge, below it or above it, and keeps its hinge for good. */
		void checkTrapdoor(int cell, BlockState before, BlockState[] now) {
			BlockState state = now[cell];
			if (before.getBlock() == state.getBlock()) {
				if (before.cycle(BlockStateProperties.WATERLOGGED) == state) return;
				fail(cell, "a trapdoor cannot be turned once it is down; break it and place it again");
			}
			if (state.getValue(BlockStateProperties.OPEN) && !state.getValue(BlockStateProperties.POWERED)) fail(cell, "a trapdoor goes down closed; open it in a step of its own");
			Direction hinge = state.getValue(BlockStateProperties.HORIZONTAL_FACING).getOpposite();
			Direction upright = state.getValue(BlockStateProperties.HALF) == Half.TOP ? Direction.UP : Direction.DOWN;
			if (isAir(now, cell, hinge) && isAir(now, cell, upright)) fail(cell, state + " has no block to be placed against this way round");
		}

		/** Whether a step leaves the neighbour of a cell empty; what is outside the build is, but for the ground. */
		boolean isAir(BlockState[] states, int cell, Direction side) {
			Schem size = steps.get(0).schem();
			BlockPos at = pos(cell).subtract(origin).relative(side);
			if (at.getY() < 0) return false;
			if (at.getX() < 0 || at.getZ() < 0 || at.getX() >= size.width || at.getY() >= size.height || at.getZ() >= size.length) return true;
			return states[(at.getY() * size.length + at.getZ()) * size.width + at.getX()].isAir();
		}

		void put(StandSpot stand) {
			if (!stand.attached()) {
				stand.spawn(level, origin);
				return;
			}
			String wrong = stand.use(level, origin, player);
			if (wrong != null) fail(stand + ": " + wrong);
		}

		/** Leaves in `wanted` the stands still to put down. One on the same spot changes clothes; any other left over is broken. */
		void takeOrDressStands(List<StandSpot> wanted) {
			for (Entity living : StandSpot.living(level, origin, steps.get(at).schem())) {
				StandSpot found = StandSpot.of(living, origin);
				StandSpot match = wanted.stream().filter(each -> each.sameSpot(found) && each.rotation() == found.rotation() && (!each.attached() || each.turnedLike(found))).findFirst().orElse(null);
				wanted.remove(match);
				if (match == null) living.discard();
				else if (living instanceof ArmorStand stand) match.dress(stand);
				else if (living instanceof ItemFrame frame) match.dress(frame);
				else {
					String wrong = match.tie(level, origin, living);
					if (wrong != null) fail(match + ": " + wrong);
				}
			}
		}

		void compareStands() {
			List<StandSpot> found = new ArrayList<>();
			for (Entity living : StandSpot.living(level, origin, steps.get(at).schem())) found.add(StandSpot.of(living, origin));
			for (StandSpot drawn : steps.get(at).schem().stands) {
				StandSpot match = found.stream().filter(drawn::same).findFirst().orElse(null);
				if (match == null) fail("drawn with " + drawn + ", but the game has " + (found.isEmpty() ? "none" : found));
				else found.remove(match);
			}
			if (failures.isEmpty() && !found.isEmpty()) fail("the game also has " + found);
		}

		/** The state without what nobody can see: how far leaves are from a log. */
		static BlockState seen(BlockState state) {
			return state.hasProperty(BlockStateProperties.DISTANCE) && state.getBlock() instanceof LeavesBlock ? state.setValue(BlockStateProperties.DISTANCE, 7) : state;
		}

		void compare() {
			checked++;
			BlockState[] expected = steps.get(at).states();
			for (int i = 0; i < expected.length; i++) {
				BlockState found = level.getBlockState(pos(i));
				if (seen(found) != seen(expected[i])) fail(i, "drawn as " + expected[i] + ", but the game has " + found);
			}
			compareStands();
		}

		/** False once finished. A step the game answers at once is compared when that answer, the "watch" step, is in. */
		boolean tick() {
			if (at >= steps.size() || !failures.isEmpty()) return false;
			// Animals only move about by themselves with a player near.
			for (Entity living : StandSpot.living(level, origin, steps.get(at).schem())) if (living instanceof Mob mob) mob.setNoActionTime(0);
			if (wait-- > 0) {
				// An animal that wanders off and comes back has still wandered off.
				if (at == steps.size() - 1 && wait > 0 && wait < FISH_TICKS - REST_TICKS && wait % 20 == 0 && steps.get(at).schem().stands.stream().anyMatch(StandSpot::moves)) {
					compareStands();
					if (!failures.isEmpty()) fail("seen " + (FISH_TICKS - wait) / 20 + " seconds after the last step");
				}
				return failures.isEmpty();
			}
			boolean answered = at + 1 < steps.size() && steps.get(at + 1).auto();
			if (!answered) compare();
			if (!failures.isEmpty() || ++at >= steps.size()) return false;
			boolean drips = steps.get(at).auto() && drip();
			if (!steps.get(at).auto()) act();
			List<StandSpot> stands = steps.get(at).schem().stands;
			boolean last = at == steps.size() - 1;
			wait = !last || stands.isEmpty() ? REST_TICKS : stands.stream().anyMatch(StandSpot::moves) ? FISH_TICKS : LAST_REST_TICKS;
			if (drips) wait = Math.max(wait, DRIP_TICKS);
			return failures.isEmpty();
		}
	}

	@GameTest(maxTicks = 24000)
	public void steps(GameTestHelper helper) {
		if (!requested()) {
			helper.succeed();
			return;
		}
		List<Run> runs = new ArrayList<>();
		BlockPos base = helper.absolutePos(BlockPos.ZERO).offset(SPACING, 4, SPACING);
		Player player = helper.makeMockPlayer(GameType.CREATIVE);
		try {
			String manifest = Files.readString(Path.of(System.getProperty("redstonebench.steps")), StandardCharsets.UTF_8);
			for (JsonElement entry : JsonParser.parseString(manifest).getAsJsonArray()) {
				int index = runs.size();
				runs.add(new Run(entry.getAsJsonObject(), helper.getLevel(), base.offset((index % COLUMNS) * SPACING, 0, (index / COLUMNS) * SPACING), player));
			}
		} catch (Exception e) {
			throw new IllegalStateException("Could not read the steps", e);
		}
		boolean[] finished = {false};
		helper.onEachTick(() -> {
			if (finished[0]) return;
			boolean busy = false;
			for (Run run : runs) busy |= run.tick();
			if (busy) return;
			finished[0] = true;
			writeReport(runs);
			if (runs.stream().allMatch(run -> run.failures.isEmpty())) helper.succeed();
			else helper.fail("Some builds do not go as their steps say; see the report");
		});
	}

	private static void writeReport(List<Run> runs) {
		List<Map<String, Object>> builds = new ArrayList<>();
		for (Run run : runs) builds.add(Map.of("id", run.id, "steps", run.steps.size(), "checked", run.checked, "failures", run.failures));
		try {
			Path file = Path.of(System.getProperty("redstonebench.report", "steps-report.json"));
			Files.createDirectories(file.toAbsolutePath().getParent());
			Files.writeString(file, new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create().toJson(Map.of("builds", builds)), StandardCharsets.UTF_8);
		} catch (Exception e) {
			throw new IllegalStateException("Could not write the step report", e);
		}
	}

	/** Gives the dripstone over a cauldron random ticks until a drop is on its way down. False if none ever is. */
	private static boolean dripInto(ServerLevel level, BlockPos cauldron) {
		BlockPos root = PointedDripstoneBlock.findStalactiteTipAboveCauldron(level, cauldron);
		if (root == null) return false;
		while (level.getBlockState(root.above()).is(Blocks.POINTED_DRIPSTONE)) root = root.above();
		for (int i = 0; i < 2000; i++) {
			if (level.getBlockTicks().hasScheduledTick(cauldron, level.getBlockState(cauldron).getBlock())) return true;
			level.getBlockState(root).randomTick(level, root, level.getRandom());
		}
		return false;
	}
}
