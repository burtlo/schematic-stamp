package stampphotos;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.screens.worldselection.CreateWorldScreen;
import net.minecraft.client.gui.screens.worldselection.WorldCreationUiState;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.phys.Vec3;
import org.lwjgl.sdl.SDLHints;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Predicate;

/**
 * Builds stamps one at a time in a throwaway world and photographs each. tools/photos.py writes what to do in
 * run/stamp-photos and collects the pictures from run/screenshots, each followed by an empty .done file.
 */
public final class StampPhotos implements ClientModInitializer {
	private static final Logger LOG = LoggerFactory.getLogger("StampPhotos");
	private static final Path JOBS = Path.of("stamp-photos");
	private static final int FLAGS = 2 | 16;
	/** Half of the 50 degree view from top to bottom, less a margin; the pictures are cut square. */
	private static final double REACH = Math.tan(Math.toRadians(25)) * 0.86;
	private static final int GIVE_UP = 2400;
	/** How far around a build the ground is eased. */
	private static final int EASE = 24;

	/** Which way to look from, in degrees round and up, and the time of day. */
	private record Shot(double around, double up, int time) {}
	/** A place ending in "-air" means over that ground, not on it. */
	private record Job(String file, String place, List<Shot> shots) {
		String ground() {
			return place.replaceFirst("-.*", "");
		}
	}
	/** The ground a place offers: its middle, and the first free layer over it. */
	private record Site(int x, int y, int z) {}
	private record Before(BlockPos pos, BlockState state) {}

	private final List<Job> jobs = new ArrayList<>();
	private final Map<String, Site> sites = new HashMap<>();
	private final List<Before> before = new ArrayList<>();
	private Vec3 low, high;
	private CompletableFuture<Void> work;
	private String lastPlace = "";
	private int stage, ticks, wait, job, shot;

	@Override
	public void onInitializeClient() {
		SDLHints.SDL_SetHint("SDL_WINDOW_ACTIVATE_WHEN_SHOWN", "0");
		ClientTickEvents.END_CLIENT_TICK.register(this::tick);
	}

	private void tick(Minecraft client) {
		if (stage < 0) return;
		try {
			if (++ticks > GIVE_UP) throw new IllegalStateException("nothing happened for two minutes");
			if (wait-- > 0) return;
			step(client);
		} catch (Exception e) {
			LOG.error("PHOTOS FAILED at stage " + stage, e);
			finish(client);
		}
	}

	private void next(int to, int pause) {
		stage = to;
		wait = pause;
		ticks = 0;
	}

	private void finish(Minecraft client) {
		stage = -1;
		client.stop();
	}

	private void step(Minecraft client) throws Exception {
		switch (stage) {
			case 0 -> {
				if (ticks < 80 || client.gui.overlay() != null) return;
				CreateWorldScreen.openFresh(client, () -> client.gui.setScreen(new TitleScreen()));
				next(1, 0);
			}
			case 1 -> {
				if (!(client.gui.screen() instanceof CreateWorldScreen screen)) return;
				screen.getUiState().setName("Stamp photos");
				screen.getUiState().setSeed("2026");
				screen.getUiState().setGameMode(WorldCreationUiState.SelectedGameMode.CREATIVE);
				var create = CreateWorldScreen.class.getDeclaredMethod("onCreate");
				create.setAccessible(true);
				create.invoke(screen);
				next(2, 0);
			}
			case 2 -> {
				if (client.level == null || client.player == null || client.getSingleplayerServer() == null) return;
				readJobs();
				var hidden = net.minecraft.client.gui.Hud.class.getDeclaredField("isHidden");
				hidden.setAccessible(true);
				hidden.setBoolean(client.gui.hud, true);
				command(client.getSingleplayerServer(), "gamemode spectator @a", "weather clear 1000000", "gamerule minecraft:advance_time false",
						"gamerule minecraft:advance_weather false", "gamerule minecraft:spawn_mobs false", "gamerule minecraft:random_tick_speed 0", "kill @e[type=!player]");
				next(3, 0);
			}
			case 3 -> {
				if (job == jobs.size() || Files.exists(JOBS.resolve("stop"))) {
					LOG.info("PHOTOS DONE: {}", job);
					finish(client);
					return;
				}
				client.gui.setScreen(null);
				var server = client.getSingleplayerServer();
				work = CompletableFuture.runAsync(() -> build(server, jobs.get(job)), server);
				next(4, 0);
			}
			case 4 -> {
				if (!work.isDone()) return;
				work.get();
				shot = 0;
				aim(client);
				String place = jobs.get(job).ground();
				boolean moved = !place.equals(lastPlace);
				lastPlace = place;
				next(5, moved ? 500 : 70);
			}
			case 5 -> {
				String name = jobs.get(job).file + "-" + shot;
				Screenshot.grab(client.gameDirectory, name + ".png", client.gameRenderer.mainRenderTarget(), 1, message -> {
					try {
						Files.writeString(Path.of("screenshots", name + ".done"), "");
					} catch (Exception e) {
						LOG.error("Could not mark " + name, e);
					}
				});
				next(6, 4);
			}
			case 6 -> {
				var shots = jobs.get(job).shots;
				if (++shot == shots.size()) {
					job++;
					next(3, 0);
					return;
				}
				boolean sameTime = shots.get(shot).time == shots.get(shot - 1).time;
				aim(client);
				next(5, sameTime ? 40 : 70);
			}
			default -> { }
		}
	}

	/** One line per stamp: file, place, then around:up:time for each picture. */
	private void readJobs() throws Exception {
		for (var line : Files.readAllLines(JOBS.resolve("jobs.tsv"))) {
			var f = line.split("\t");
			var shots = new ArrayList<Shot>();
			for (int i = 2; i < f.length; i++) {
				var s = f[i].split(":");
				shots.add(new Shot(Double.parseDouble(s[0]), Double.parseDouble(s[1]), Integer.parseInt(s[2])));
			}
			jobs.add(new Job(f[0], f[1], shots));
		}
	}

	/** Far enough back that every corner of the build fits, and never inside a hill. */
	private void aim(Minecraft client) {
		var s = jobs.get(job).shots.get(shot);
		double a = Math.toRadians(s.around), u = Math.toRadians(s.up);
		var out = new Vec3(Math.cos(u) * Math.sin(a), Math.sin(u), Math.cos(u) * Math.cos(a));
		var right = new Vec3(Math.cos(a), 0, -Math.sin(a));
		var over = out.cross(right);
		var middle = low.add(high).scale(0.5);
		double far = 6;
		for (int i = 0; i < 8; i++) {
			var corner = new Vec3((i & 1) == 0 ? low.x : high.x, (i & 2) == 0 ? low.y : high.y, (i & 4) == 0 ? low.z : high.z).subtract(middle);
			far = Math.max(far, corner.dot(out) + Math.max(Math.abs(corner.dot(right)), Math.abs(corner.dot(over))) / REACH);
		}
		var eye = middle.add(out.scale(far));
		int floor = client.level.getHeight(Heightmap.Types.MOTION_BLOCKING, (int) Math.floor(eye.x), (int) Math.floor(eye.z));
		if (eye.y < floor + 1.5) eye = new Vec3(eye.x, floor + 1.5, eye.z);
		var d = middle.subtract(eye);
		double yaw = Math.toDegrees(Math.atan2(-d.x, d.z));
		double pitch = -Math.toDegrees(Math.atan2(d.y, Math.hypot(d.x, d.z)));
		client.gui.setScreen(null);
		command(client.getSingleplayerServer(), "time set " + s.time, String.format(Locale.ROOT,
				"tp @a %.2f %.2f %.2f %.2f %.2f", eye.x, eye.y - 1.62, eye.z, yaw, pitch));
	}

	private static void command(MinecraftServer server, String... lines) {
		server.execute(() -> run(server, lines));
	}

	private static void run(MinecraftServer server, String... lines) {
		for (var line : lines) server.getCommands().performPrefixedCommand(server.createCommandSourceStack().withSuppressedOutput(), line);
	}

	/** Takes the last stamp away and puts this one in its place. */
	private void build(MinecraftServer server, Job job) {
		var level = server.overworld();
		run(server, "kill @e[type=!player]");
		for (int i = before.size() - 1; i >= 0; i--) level.setBlock(before.get(i).pos, before.get(i).state, FLAGS);
		before.clear();
		var states = new ArrayList<BlockState>();
		var cells = new ArrayList<int[]>();
		var extras = new ArrayList<String[]>();
		try {
			for (var line : Files.readAllLines(JOBS.resolve(job.file + ".tsv"))) {
				var f = line.split("\t");
				switch (f[0]) {
					case "state" -> states.add(BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK, f[1], false).blockState());
					case "block" -> cells.add(new int[]{Integer.parseInt(f[1]), Integer.parseInt(f[2]), Integer.parseInt(f[3]), Integer.parseInt(f[4])});
					default -> extras.add(f);
				}
			}
		} catch (Exception e) {
			throw new IllegalStateException("Could not read " + job.file, e);
		}
		int[] min = {9999, 9999, 9999}, max = {-9999, -9999, -9999};
		for (var cell : cells) for (int i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], cell[i]);
			max[i] = Math.max(max[i], cell[i]);
		}
		var site = sites.computeIfAbsent(job.ground(), name -> find(level, name));
		int x = site.x - (min[0] + max[0]) / 2, z = site.z - (min[2] + max[2]) / 2;
		int y = site.y - min[1] + (job.place.endsWith("-air") ? 5 : job.place.equals("water") ? -1 : 0);
		if (!job.place.endsWith("-air") && !job.place.startsWith("water")) {
			boolean badlands = job.ground().equals("badlands");
			level(level, x + min[0], x + max[0], z + min[2], z + max[2], site.y, badlands ? Blocks.RED_SAND : Blocks.GRASS_BLOCK, badlands ? Blocks.TERRACOTTA : Blocks.DIRT);
		}
		for (var cell : cells) put(level, new BlockPos(x + cell[0], y + cell[1], z + cell[2]), states.get(cell[3]));
		for (var f : extras) {
			if (f[0].equals("data")) run(server, "data merge block " + (x + Integer.parseInt(f[1])) + " " + (y + Integer.parseInt(f[2])) + " " + (z + Integer.parseInt(f[3])) + " " + f[4]);
			else run(server, String.format(Locale.ROOT, "summon %s %.3f %.3f %.3f %s", f[4], x + Double.parseDouble(f[1]), y + Double.parseDouble(f[2]), z + Double.parseDouble(f[3]), f[5]));
		}
		low = new Vec3(x + min[0], y + min[1], z + min[2]);
		high = new Vec3(x + max[0] + 1, y + max[1] + 1, z + max[2] + 1);
		LOG.info("Built {} at {}", job.file, low);
	}

	private void put(ServerLevel level, BlockPos pos, BlockState state) {
		before.add(new Before(pos, level.getBlockState(pos)));
		level.setBlock(pos, state, FLAGS);
	}

	/** Makes the ground even under a build and eases it into the land around, so it seems to have been built there. */
	private void level(ServerLevel level, int x0, int x1, int z0, int z1, int y, Block top, Block below) {
		for (int x = x0 - EASE; x <= x1 + EASE; x++) for (int z = z0 - EASE; z <= z1 + EASE; z++) {
			int away = Math.max(Math.max(x0 - x, x - x1), Math.max(z0 - z, z - z1));
			int slope = Math.max(0, away - 3) / 3;
			int highest = height(level, x, z), ground = ground(level, x, z);
			int wanted = Math.max(y - slope, Math.min(y + slope, ground));
			if (wanted == ground && away > 3) continue;
			for (int h = highest; h >= wanted; h--) put(level, new BlockPos(x, h, z), Blocks.AIR.defaultBlockState());
			for (int h = Math.min(ground, wanted) - 1; h < wanted - 1; h++) put(level, new BlockPos(x, h, z), below.defaultBlockState());
			put(level, new BlockPos(x, wanted - 1, z), top.defaultBlockState());
		}
	}

	/** The first layer over the soil, under any tree or plant. */
	private static int ground(ServerLevel level, int x, int z) {
		var pos = new BlockPos.MutableBlockPos(x, height(level, x, z) - 1, z);
		while (pos.getY() > level.getMinY()) {
			var state = level.getBlockState(pos);
			if (state.is(Blocks.GRASS_BLOCK) || state.is(Blocks.DIRT) || state.is(Blocks.STONE) || state.is(Blocks.WATER) || state.is(Blocks.SAND) || state.is(Blocks.GRAVEL)
					|| state.is(Blocks.RED_SAND) || BuiltInRegistries.BLOCK.getKey(state.getBlock()).getPath().endsWith("terracotta")) break;
			pos.move(0, -1, 0);
		}
		return pos.getY() + 1;
	}

	private static int height(ServerLevel level, int x, int z) {
		level.getChunk(x >> 4, z >> 4);
		return level.getHeight(Heightmap.Types.WORLD_SURFACE, x, z);
	}

	/** The spot in the nearest fitting biome where the ground is most even, with a view for the badlands. */
	private static Site find(ServerLevel level, String place) {
		Predicate<Holder<Biome>> fits = switch (place) {
			case "badlands" -> b -> b.is(Biomes.ERODED_BADLANDS) || b.is(Biomes.BADLANDS);
			case "water" -> b -> b.is(Biomes.OCEAN) || b.is(Biomes.LUKEWARM_OCEAN) || b.is(Biomes.WARM_OCEAN);
			default -> b -> b.is(Biomes.PLAINS) || b.is(Biomes.SUNFLOWER_PLAINS);
		};
		var found = level.findClosestBiome3d(fits, BlockPos.ZERO.above(80), 6400, 32, 64);
		if (found == null) throw new IllegalStateException("No " + place + " near the start of this world");
		var at = found.getFirst();
		double best = 1e9;
		Site site = null;
		for (int x = at.getX() - 224; x <= at.getX() + 224; x += 16) for (int z = at.getZ() - 224; z <= at.getZ() + 224; z += 16) {
			double sum = 0, square = 0;
			int n = 0, high = -99, other = 0;
			for (int i = -24; i <= 24; i += 6) for (int j = -24; j <= 24; j += 6) {
				int h = height(level, x + i, z + j);
				sum += h;
				square += h * h;
				n++;
				high = Math.max(high, h);
				if (!fits.test(level.getBiome(new BlockPos(x + i, h, z + j)))) other++;
			}
			double mean = sum / n, score = Math.sqrt(Math.max(0, square / n - mean * mean)) + 20.0 * other / n;
			if (score >= best) continue;
			best = score;
			site = new Site(x, place.equals("badlands") ? high : (int) Math.round(mean), z);
		}
		LOG.info("Place {}: {} roughness {}", place, site, best);
		return site;
	}
}
