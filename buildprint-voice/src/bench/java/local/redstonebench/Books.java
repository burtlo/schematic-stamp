package local.redstonebench;

import net.fabricmc.fabric.api.entity.FakePlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.ChiseledBookShelfBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;

/** Books put into and taken out of a chiseled bookshelf by clicking its slots, 0 to 2 on top and 3 to 5 below. */
final class Books {
	static final int SLOTS = 6;

	private Books() {}

	static boolean in(BlockState shelf, int slot) {
		return shelf.getValue(ChiseledBookShelfBlock.SLOT_OCCUPIED_PROPERTIES.get(slot));
	}

	/** Clicks a slot with a book in hand, or with an empty hand when there is one in it. False if nothing changed. */
	static boolean click(ServerLevel level, BlockPos pos, int slot) {
		BlockState shelf = level.getBlockState(pos);
		if (!(shelf.getBlock() instanceof ChiseledBookShelfBlock)) return false;
		Player player = FakePlayer.get(level);
		Direction front = shelf.getValue(BlockStateProperties.HORIZONTAL_FACING);
		Vec3 right = front.getCounterClockWise().getUnitVec3().scale((slot % 3 - 1) / 3.0);
		Vec3 at = Vec3.atCenterOf(pos).add(front.getUnitVec3().scale(0.5)).add(right).add(0, slot < 3 ? 0.25 : -0.25, 0);
		BlockHitResult hit = new BlockHitResult(at, front, pos, false);
		boolean had = in(shelf, slot);
		if (had) shelf.useWithoutItem(level, player, hit);
		else shelf.useItemOn(new ItemStack(Items.BOOK), level, player, InteractionHand.MAIN_HAND, hit);
		return in(level.getBlockState(pos), slot) != had;
	}
}
