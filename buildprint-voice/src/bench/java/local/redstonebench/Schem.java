package local.redstonebench;

import com.mojang.brigadier.exceptions.CommandSyntaxException;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/** A Sponge v2 schematic read straight from disk, placed so its stored block states are kept. */
public final class Schem {
	public final int width, height, length;
	private final String[] palette;
	private final int[] blocks;
	private final List<CompoundTag> blockEntities;
	public final List<StandSpot> stands;

	private Schem(int width, int height, int length, String[] palette, int[] blocks, List<CompoundTag> blockEntities, List<StandSpot> stands) {
		this.width = width;
		this.height = height;
		this.length = length;
		this.palette = palette;
		this.blocks = blocks;
		this.blockEntities = blockEntities;
		this.stands = stands;
	}

	public static Schem read(Path file) throws IOException {
		CompoundTag root = NbtIo.readCompressed(file, NbtAccounter.unlimitedHeap());
		if (root.contains("Schematic")) root = root.getCompoundOrEmpty("Schematic");
		CompoundTag container = root.contains("Blocks") ? root.getCompoundOrEmpty("Blocks") : root;
		int width = root.getShortOr("Width", (short) 0) & 0xFFFF;
		int height = root.getShortOr("Height", (short) 0) & 0xFFFF;
		int length = root.getShortOr("Length", (short) 0) & 0xFFFF;
		CompoundTag paletteTag = container.getCompoundOrEmpty("Palette");
		String[] palette = new String[paletteTag.keySet().size()];
		for (String key : paletteTag.keySet()) palette[paletteTag.getIntOr(key, 0)] = key;
		byte[] data = container.getByteArray(container.contains("Data") ? "Data" : "BlockData").orElse(new byte[0]);
		int[] blocks = new int[width * height * length];
		int at = 0;
		for (int i = 0; i < blocks.length; i++) {
			int value = 0, shift = 0, b;
			do {
				b = data[at++];
				value |= (b & 0x7F) << shift;
				shift += 7;
			} while ((b & 0x80) != 0);
			blocks[i] = value;
		}
		List<CompoundTag> entities = new ArrayList<>();
		ListTag list = container.getListOrEmpty("BlockEntities");
		for (int i = 0; i < list.size(); i++) entities.add(list.getCompoundOrEmpty(i));
		return new Schem(width, height, length, palette, blocks, entities, StandSpot.read(container.contains("Entities") ? container.getListOrEmpty("Entities") : root.getListOrEmpty("Entities")));
	}

	public String stateAt(int x, int y, int z) {
		return palette[blocks[(y * length + z) * width + x]];
	}

	/** Every block as the game reads it, in the order x, then z, then y. */
	public BlockState[] states(ServerLevel level) throws CommandSyntaxException {
		HolderLookup<Block> lookup = level.registryAccess().lookupOrThrow(Registries.BLOCK);
		BlockState[] read = new BlockState[palette.length];
		for (int i = 0; i < palette.length; i++) if (palette[i] != null) read[i] = BlockStateParser.parseForBlock(lookup, palette[i], true).blockState();
		BlockState[] out = new BlockState[blocks.length];
		for (int i = 0; i < blocks.length; i++) out[i] = read[blocks[i]];
		return out;
	}

	public void forceChunks(ServerLevel level, BlockPos origin) {
		for (int cx = (origin.getX() - 16) >> 4; cx <= (origin.getX() + width + 16) >> 4; cx++)
			for (int cz = (origin.getZ() - 16) >> 4; cz <= (origin.getZ() + length + 16) >> 4; cz++)
				level.setChunkForced(cx, cz, true);
	}

	/** Lays stone one block below the footprint so nothing falls and parts sit on ground, as in a real world. */
	public void floor(ServerLevel level, BlockPos origin) {
		for (int x = -1; x <= width; x++)
			for (int z = -1; z <= length; z++)
				level.setBlock(origin.offset(x, -1, z), Blocks.STONE.defaultBlockState(), Block.UPDATE_CLIENTS);
	}

	/** Places every block without shape updates, loads block entities, then lets each block react to its neighbours. */
	public void place(ServerLevel level, BlockPos origin) throws CommandSyntaxException {
		HolderLookup<Block> lookup = level.registryAccess().lookupOrThrow(Registries.BLOCK);
		Map<String, BlockState> states = new HashMap<>();
		for (String name : palette) if (name != null) states.put(name, BlockStateParser.parseForBlock(lookup, name, true).blockState());
		List<BlockPos> placed = new ArrayList<>();
		for (int y = 0; y < height; y++)
			for (int z = 0; z < length; z++)
				for (int x = 0; x < width; x++) {
					BlockState state = states.get(stateAt(x, y, z));
					BlockPos pos = origin.offset(x, y, z);
					level.setBlock(pos, state, Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE);
					if (!state.isAir()) placed.add(pos);
				}
		for (CompoundTag entity : blockEntities) {
			int[] p = entity.getIntArray("Pos").orElse(new int[3]);
			BlockPos pos = origin.offset(p[0], p[1], p[2]);
			CompoundTag data = entity.contains("Data") ? entity.getCompoundOrEmpty("Data").copy() : entity.copy();
			data.remove("Pos");
			data.remove("Id");
			data.putString("id", entity.getStringOr("Id", data.getStringOr("id", "")));
			data.putInt("x", pos.getX());
			data.putInt("y", pos.getY());
			data.putInt("z", pos.getZ());
			BlockEntity loaded = BlockEntity.loadStatic(pos, level.getBlockState(pos), data, level.registryAccess());
			if (loaded != null) level.setBlockEntity(loaded);
		}
		for (BlockPos pos : placed) {
			BlockState state = level.getBlockState(pos);
			level.neighborChanged(state, pos, state.getBlock(), null, false);
		}
	}
}
