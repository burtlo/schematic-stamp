# Builds made in steps

Some builds only work in the right order: put a piston down, power it, let it push a block, take it away again. Such a
stamp has a schematic for every step. The last step is `schematic.schem`, the finished build.

Use steps only where the order matters: something moves, gets in the way later, or is put down and taken away again. A build
that can go up in any order needs none: leave `step:` out of its layout and put the tips in the description.

## In a stamp

```
library/details/steps-piston-push/
  schematic.schem      the finished build, and the last step
  steps/01.schem ...   how it stands after each earlier step, all the same size
  stamp.json           "steps", in order
```

| Key in a step | Meaning |
|---|---|
| `title` | What to do, or what happens. |
| `schem` | `steps/<name>.schem`, or `schematic.schem` for the last. |
| `note` | Optional: where to stand, what can go wrong. |
| `auto` | `true` when the game does this step by itself, like a piston extending. |

The viewer compares each step with the one before to say what to place, break or set another way. An `auto` step says
to watch instead. Blocks that are used and taken away again are added to the List.

## Writing one

A layout file (`examples/steps/`) lists only the layers a step changes; the rest carry over. A listed layer replaces the
whole of that layer.

```
step: Put a redstone block behind the piston
note: The piston fires as soon as the redstone block touches it.
layer 0:
  WW.WW
  ..C..
  ..P..
  ..R..

watch: The piston pushes the block into the gap
layer 0:
  WWCWW
  ..h..
  ..E..
  ..R..
```

Rows run west to east, and north to south down the page. `step:` is something you do, `watch:` something the game does.
Then:

```
npm run stamp -- steps examples/steps/piston-push.txt                  # play it through in the game
node scripts/python.mjs tools/layout_to_stamp.py examples/steps/piston-push.txt
npm run stamp -- build --category details
```

An armour stand is not a block, and can end up inside one, so it has a line of its own under the step's title:

```
step: Put an armour stand on the floor block and dress it
stand bust: 0 1 1 facing=south head=iron_helmet chest=iron_chestplate

watch: The block slides over the stand's lower half
stand bust: 0.5 1 1.4375
```

The name is yours to choose. Whole numbers are a cell, and it stands in the middle of it; decimals are an exact spot, for
one that was pushed. It stays from step to step, and a later line says only what changes: `head=none` takes the helmet
off, `gone` takes the stand away. `facing` also takes corners such as `south-east`. When you don't know where a push
leaves it, guess: the check below prints where the game has it.

Other things that are not blocks work the same way:

```
cushion seat: 1 0.5 1 color=red
frame plate: 2 1 0 facing=up item=cooked_beef
fish nemo: 1 2 1 facing=east base=orange color=white pattern=kob
boat ferry: 2.5 1.5233 2.5 facing=east wood=spruce rope=5,4,2
bee buzz: 1.5 4.1 1.5 facing=east rope=6,4,1
cart ore: 2 1 0 facing=east kind=hopper
sheep dolly: 1 2 1 facing=south color=white sheared=false
```

`rope` is the fence that a lead is tied to, or `none`. A banner's patterns go into its block state, first to last:
`minecraft:white_wall_banner[facing=south,patterns=stripe_left:black+border:white]`.

You can also save the schematics in game, one after each step at the same size and position, put them in `steps/`, and
write the rows in `stamp.json` by hand.

## Checking one

`npm run stamp -- steps [paths]` places step 1 in a headless server, then only breaks and places what differs in each
step, and waits. The world must then match the step. It fails when the game does something else (a sticky piston takes
its block back) or when a block has nothing to hold on to (a banner in thin air). Armour stands are put down as a player could, in the
middle of a free spot, and must end up within 1/32 of a block of where they are drawn; a block cannot be placed where one stands. A step that only opens or closes a
trapdoor or flips a lever is done by clicking it. Books that differ in a chiseled bookshelf go in or out one by one, the
bottom row first and from right to left. A trapdoor goes down closed, needs a block at its hinge, under it or over
it, and cannot be turned afterwards. A step answered by a `watch:` step is compared after the answer. A `watch:` step that fills a cauldron
makes the dripstone above it drip at once instead of after minutes. Animals in the finished build are watched for 22 seconds,
or longer with `--wait 600`, awake as with a player near, and must stay where they are drawn. It does not check that a player can reach the spot.

## Not yet

- Other animals and entities are not drawn, so tricks that need those need a note.
- Armour stands are drawn as placed by hand: full size, no arms, usual pose. Banners, piglin and dragon heads worn by one, dye and trims are not drawn as in the game.
- Hiding kinds of block and hovering leave armour stands alone; they go with the layer they stand in.
- **Save as** keeps only the finished build, without the steps.
- The in-game mod shows only the finished build.
