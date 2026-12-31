package local.redstonebench;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.resources.Identifier;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.tags.BlockTags;
import net.minecraft.util.Mth;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntitySpawnReason;
import net.minecraft.world.entity.EntityTypes;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.Leashable;
import net.minecraft.world.entity.ai.goal.EatBlockGoal;
import net.minecraft.world.entity.animal.bee.Bee;
import net.minecraft.world.entity.animal.fish.TropicalFish;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.decoration.Cushion;
import net.minecraft.world.entity.decoration.ItemFrame;
import net.minecraft.world.entity.decoration.LeashFenceKnotEntity;
import net.minecraft.world.entity.animal.sheep.Sheep;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.entity.vehicle.minecart.AbstractMinecart;
import net.minecraft.world.entity.vehicle.boat.Boat;
import net.minecraft.world.item.DyeColor;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.context.UseOnContext;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;

/**
 * An armour stand, cushion, item frame or fish in a schematic. For a stand: where the middle of its base is, the way it
 * faces in eighths of a turn, and what it wears. A cushion has its colour in `worn`, a frame its facing and item; neither turns.
 * A fish swims, so it only has to be alive and in the right spot, give or take half a block.
 */
public record StandSpot(String kind, double x, double y, double z, int rotation, Map<String, String> worn) {
	private static final EquipmentSlot[] SLOTS = {EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET};
	private static final String ROPE = "rope";
	private static final double SAME = 0.03;
	private static final String STAND = "minecraft:armor_stand", CUSHION = "minecraft:cushion", FRAME = "minecraft:item_frame", GLOW_FRAME = "minecraft:glow_item_frame", FISH = "minecraft:tropical_fish", BEE = "minecraft:bee", SHEEP = "minecraft:sheep";

	static List<StandSpot> read(ListTag entities) {
		List<StandSpot> out = new ArrayList<>();
		for (int i = 0; i < entities.size(); i++) {
			CompoundTag entity = entities.getCompoundOrEmpty(i);
			CompoundTag data = entity.contains("Data") ? entity.getCompoundOrEmpty("Data") : entity;
			String kind = entity.getStringOr("Id", data.getStringOr("id", ""));
			ListTag pos = entity.getListOrEmpty("Pos");
			Map<String, String> attached = new TreeMap<>();
			if (kind.equals(CUSHION)) attached.put("color", data.getStringOr("color", "white"));
			if (kind.equals(FRAME) || kind.equals(GLOW_FRAME)) {
				attached.put("facing", Direction.from3DDataValue(data.getByteOr("Facing", (byte) 2)).getSerializedName());
				String item = data.getCompoundOrEmpty("Item").getStringOr("id", "");
				if (!item.isEmpty()) attached.put("item", item);
			}
			int[] leash = data.getIntArray("leash").orElse(new int[0]);
			if (leash.length == 3) attached.put(ROPE, leash[0] + "," + leash[1] + "," + leash[2]);
			if (kind.equals(SHEEP)) {
				attached.put("color", DyeColor.byId(data.getByteOr("Color", (byte) 0)).getName());
				attached.put("sheared", String.valueOf(data.getByteOr("Sheared", (byte) 0) != 0));
			}
			if (!attached.isEmpty() || kind.equals(FISH) || brought(kind)) out.add(new StandSpot(kind, pos.getDoubleOr(0, 0), pos.getDoubleOr(1, 0), pos.getDoubleOr(2, 0), 0, attached));
			if (!kind.equals(STAND)) continue;
			ListTag turn = (entity.contains("Rotation") ? entity : data).getListOrEmpty("Rotation");
			CompoundTag equipment = data.getCompoundOrEmpty("equipment");
			Map<String, String> worn = new TreeMap<>();
			for (EquipmentSlot slot : SLOTS) {
				String id = equipment.getCompoundOrEmpty(slot.getName()).getStringOr("id", "");
				if (!id.isEmpty()) worn.put(slot.getName(), id);
			}
			out.add(new StandSpot(STAND, pos.getDoubleOr(0, 0), pos.getDoubleOr(1, 0), pos.getDoubleOr(2, 0), eighths(turn.getFloatOr(0, 0)), worn));
		}
		return out;
	}

	private static int eighths(float yaw) {
		return Math.floorMod(Mth.floor(yaw / 45 + 0.5F), 8);
	}

	static StandSpot of(Entity entity, BlockPos origin) {
		Map<String, String> worn = new TreeMap<>();
		if (!(entity instanceof ArmorStand stand)) {
			if (entity instanceof Cushion cushion) worn.put("color", cushion.getColor().getName());
			if (entity instanceof ItemFrame frame) {
				worn.put("facing", frame.getDirection().getSerializedName());
				if (!frame.getItem().isEmpty()) worn.put("item", BuiltInRegistries.ITEM.getKey(frame.getItem().getItem()).toString());
			}
			if (entity instanceof Sheep sheep) {
				worn.put("color", sheep.getColor().getName());
				worn.put("sheared", String.valueOf(sheep.isSheared()));
			}
			if (entity instanceof Leashable tied && tied.getLeashHolder() instanceof LeashFenceKnotEntity knot) {
				BlockPos post = knot.getPos().subtract(origin);
				worn.put(ROPE, post.getX() + "," + post.getY() + "," + post.getZ());
			}
			return new StandSpot(BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).toString(), entity.getX() - origin.getX(), entity.getY() - origin.getY(), entity.getZ() - origin.getZ(), 0, worn);
		}
		for (EquipmentSlot slot : SLOTS) {
			ItemStack item = stand.getItemBySlot(slot);
			if (!item.isEmpty()) worn.put(slot.getName(), BuiltInRegistries.ITEM.getKey(item.getItem()).toString());
		}
		return new StandSpot(STAND, stand.getX() - origin.getX(), stand.getY() - origin.getY(), stand.getZ() - origin.getZ(), eighths(stand.getYRot()), worn);
	}

	static List<Entity> living(ServerLevel level, BlockPos origin, Schem size) {
		return level.getEntities((Entity) null, new AABB(0, 0, 0, size.width, size.height, size.length).move(origin).inflate(2), entity -> entity instanceof ArmorStand || entity instanceof Cushion || entity instanceof ItemFrame || entity instanceof TropicalFish || entity instanceof Bee || entity instanceof Boat || entity instanceof AbstractMinecart || entity instanceof Sheep);
	}

	boolean sameSpot(StandSpot other) {
		if (moves() && kind.equals(other.kind)) return Math.abs(x - other.x) <= 0.5 && Math.abs(y - other.y) <= 0.5 && Math.abs(z - other.z) <= 0.5;
		return kind.equals(other.kind) && Math.abs(x - other.x) < SAME && Math.abs(y - other.y) < SAME && Math.abs(z - other.z) < SAME;
	}

	boolean same(StandSpot other) {
		return sameSpot(other) && rotation == other.rotation && worn.equals(other.worn);
	}

	/** Where the item can put one: in the middle of a cell, at its bottom. It may then drop onto something lower. */
	boolean inMiddle() {
		return Math.abs(y - Math.rint(y)) < SAME && Math.abs(Mth.frac(x) - 0.5) < SAME && Math.abs(Mth.frac(z) - 0.5) < SAME;
	}

	boolean fish() {
		return kind.equals(FISH);
	}

	/** An animal, which does not keep still. */
	boolean moves() {
		return fish() || kind.equals(BEE) || kind.equals(SHEEP);
	}

	/** A bee, a sheep, a boat or a minecart. */
	private static boolean brought(String kind) {
		return kind.equals(BEE) || kind.equals(SHEEP) || kind.endsWith("_boat") || kind.endsWith("minecart");
	}

	/** Puts it where it is drawn, for a circuit that runs with it; what hangs on a block does nothing there. */
	void settle(ServerLevel level, BlockPos origin) {
		if (kind.equals(STAND)) spawn(level, origin);
		else if (brought(kind)) bring(level, origin, new Vec3(x + origin.getX(), y + origin.getY(), z + origin.getZ()));
	}

	/** Puts one there without a check of how: a player leads an animal in, and lets a boat drop. */
	private String bring(ServerLevel level, BlockPos origin, Vec3 at) {
		Entity entity = BuiltInRegistries.ENTITY_TYPE.getValue(Identifier.parse(kind)).create(level, EntitySpawnReason.SPAWN_ITEM_USE);
		entity.snapTo(at.x, at.y, at.z, 0, 0);
		// The game puts a minecart on a rail whatever is around it.
		if (!(entity instanceof AbstractMinecart) && !level.noCollision(entity)) return "it does not fit there";
		if (entity instanceof AbstractMinecart && !level.getBlockState(BlockPos.containing(at)).is(BlockTags.RAILS)) return "there is no rail to put it on";
		if (entity instanceof Sheep sheep) {
			sheep.setColor(DyeColor.byName(worn.get("color"), DyeColor.WHITE));
			sheep.setSheared(Boolean.parseBoolean(worn.get("sheared")));
			sheep.setPersistenceRequired();
			// A circuit test says itself when a sheep eats.
			sheep.removeAllGoals(EatBlockGoal.class::isInstance);
		}
		level.addFreshEntity(entity);
		return tie(level, origin, entity);
	}

	/** Ties a lead to the fence, or takes it off. */
	String tie(ServerLevel level, BlockPos origin, Entity entity) {
		if (!(entity instanceof Leashable tied) || !(kind.equals(BEE) || kind.endsWith("_boat"))) return null;
		String rope = worn.get(ROPE);
		if (rope == null) {
			tied.removeLeash();
			return null;
		}
		String[] at = rope.split(",");
		BlockPos post = origin.offset(Integer.parseInt(at[0]), Integer.parseInt(at[1]), Integer.parseInt(at[2]));
		if (!level.getBlockState(post).is(BlockTags.FENCES)) return "a lead can only be tied to a fence, not to " + level.getBlockState(post);
		tied.setLeashedTo(LeashFenceKnotEntity.getOrCreateKnot(level, post), true);
		return null;
	}

	boolean turnedLike(StandSpot other) {
		return Objects.equals(worn.get("facing"), other.worn.get("facing")) && Objects.equals(worn.get("color"), other.worn.get("color"));
	}

	/** One that hangs on or lies on a block, and falls off when that is gone; the game looks every five seconds. */
	boolean attached() {
		return !kind.equals(STAND);
	}

	/** Puts a cushion or a frame down by using the item on the block it goes on. Says what went wrong, or null. */
	String use(ServerLevel level, BlockPos origin, Player player) {
		Vec3 at = new Vec3(x + origin.getX(), y + origin.getY(), z + origin.getZ());
		if (fish()) {
			if (!level.getFluidState(BlockPos.containing(at)).isSource()) return "there is no water to put it in";
			TropicalFish fish = new TropicalFish(EntityTypes.TROPICAL_FISH, level);
			fish.snapTo(at.x, at.y, at.z, 0, 0);
			fish.setFromBucket(true);
			level.addFreshEntity(fish);
			return null;
		}
		if (brought(kind)) return bring(level, origin, at);
		boolean cushion = kind.equals(CUSHION);
		Direction face = cushion ? Direction.UP : Direction.byName(worn.get("facing"));
		BlockPos on = cushion ? BlockPos.containing(at.x, at.y - 1.0E-4, at.z) : BlockPos.containing(at).relative(face.getOpposite());
		double top = at.y - on.getY();
		if (cushion && level.getBlockState(on).getShape(level, on).toAabbs().stream().noneMatch(box -> Math.abs(box.maxY - top) < 1.0E-3))
			return "there is no top to click at that height, only " + level.getBlockState(on);
		Item item = BuiltInRegistries.ITEM.getValue(Identifier.parse(cushion ? "minecraft:" + worn.get("color") + "_cushion" : kind));
		player.setItemInHand(InteractionHand.MAIN_HAND, new ItemStack(item));
		List<Entity> before = level.getEntities((Entity) null, new AABB(at, at).inflate(1));
		player.getItemInHand(InteractionHand.MAIN_HAND).useOn(new UseOnContext(player, InteractionHand.MAIN_HAND, new BlockHitResult(cushion ? at : Vec3.atCenterOf(on).relative(face, 0.5), face, on, false)));
		player.setItemInHand(InteractionHand.MAIN_HAND, ItemStack.EMPTY);
		List<Entity> after = level.getEntities((Entity) null, new AABB(at, at).inflate(1), entity -> !before.contains(entity));
		Entity made = after.stream().filter(entity -> of(entity, origin).kind.equals(kind)).findFirst().orElse(null);
		if (made == null) return "the game does not let you put it there";
		if (made instanceof ItemFrame frame) dress(frame);
		return null;
	}

	void dress(ItemFrame frame) {
		String id = worn.get("item");
		frame.setItem(id == null ? ItemStack.EMPTY : new ItemStack(BuiltInRegistries.ITEM.getValue(Identifier.parse(id))));
	}

	/** Whether the item could put one here, as the game decides it: no block and no entity in the way. */
	boolean fits(ServerLevel level, BlockPos origin) {
		AABB box = EntityTypes.ARMOR_STAND.getDimensions().makeBoundingBox(x + origin.getX(), y + origin.getY(), z + origin.getZ());
		return level.noCollision(null, box) && level.getEntities(null, box).isEmpty();
	}

	void spawn(ServerLevel level, BlockPos origin) {
		ArmorStand stand = new ArmorStand(level, x + origin.getX(), y + origin.getY(), z + origin.getZ());
		stand.snapTo(x + origin.getX(), y + origin.getY(), z + origin.getZ(), rotation * 45, 0);
		dress(stand);
		level.addFreshEntity(stand);
	}

	void dress(ArmorStand stand) {
		for (EquipmentSlot slot : SLOTS) {
			String id = worn.get(slot.getName());
			stand.setItemSlot(slot, id == null ? ItemStack.EMPTY : new ItemStack(BuiltInRegistries.ITEM.getValue(Identifier.parse(id))));
		}
	}

	@Override
	public String toString() {
		if (attached()) return String.format(Locale.ROOT, "%s at %.4f %.4f %.4f %s", kind, x, y, z, worn);
		return String.format(Locale.ROOT, "an armour stand at %.4f %.4f %.4f, turned %d eighths, wearing %s", x, y, z, rotation, worn.isEmpty() ? "nothing" : worn.values());
	}
}
