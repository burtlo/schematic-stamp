import java.io.PrintStream;
import net.minecraft.SharedConstants;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.shapes.VoxelShape;

/**
 * Prints, for every block state, what the game's light engine knows about it: the light it gives off, how much it
 * dims light, whether it darkens corners, which quarters of its faces stop light, and whether it is always drawn at full
 * brightness. Run by tools/block_light.py.
 */
public class BlockLight {
	private static final Direction[] FACES = {
		Direction.DOWN, Direction.UP, Direction.NORTH, Direction.SOUTH, Direction.WEST, Direction.EAST
	};

	public static void main(String[] args) {
		PrintStream out = System.out;
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
		StringBuilder lines = new StringBuilder();
		for (var state : Block.BLOCK_STATE_REGISTRY) {
			boolean shaped = state.canOcclude() && state.useShapeForLightOcclusion();
			int faces = 0;
			for (int face = 0; shaped && face < 6; face++) {
				faces |= quarters(state.getFaceOcclusionShape(FACES[face]), FACES[face].getAxis()) << (4 * face);
			}
			boolean dark = state.getShadeBrightness(EmptyBlockGetter.INSTANCE, BlockPos.ZERO) < 1;
			lines.append("state\t").append(BlockStateParser.serialize(state)).append('\t').append(state.getLightEmission())
				.append('\t').append(state.getLightDampening()).append('\t').append(dark ? 1 : 0)
				.append('\t').append(faces).append('\t').append(state.emissiveRendering() ? 1 : 0).append('\n');
		}
		for (Block block : BuiltInRegistries.BLOCK) {
			lines.append("usual\t").append(BlockStateParser.serialize(block.defaultBlockState())).append('\n');
		}
		out.print(lines);
		out.flush();
		System.exit(0);
	}

	/** Which quarters of a face are covered: bit 1 for the far half of the first other axis, bit 2 for the second's. */
	private static int quarters(VoxelShape shape, Direction.Axis axis) {
		int bits = 0;
		for (int quarter = 0; quarter < 4; quarter++) {
			double a = (quarter & 1) == 0 ? 0.25 : 0.75;
			double b = (quarter & 2) == 0 ? 0.25 : 0.75;
			for (AABB box : shape.toAabbs()) {
				boolean covered = switch (axis) {
					case X -> covers(box.minY, box.maxY, a) && covers(box.minZ, box.maxZ, b);
					case Y -> covers(box.minX, box.maxX, a) && covers(box.minZ, box.maxZ, b);
					case Z -> covers(box.minX, box.maxX, a) && covers(box.minY, box.maxY, b);
				};
				if (covered) {
					bits |= 1 << quarter;
					break;
				}
			}
		}
		return bits;
	}

	/** Whether a span holds the whole quarter around its middle. */
	private static boolean covers(double min, double max, double middle) {
		return min <= middle - 0.2499 && max >= middle + 0.2499;
	}
}
