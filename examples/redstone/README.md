# Example circuits with tests

Worked examples of circuit test files (see [docs/circuit-tests.md](../../docs/circuit-tests.md)). Each folder is a
library stamp: `schematic.schem`, its tests in `schematic.circuit.json`, and `stamp.json`. They are not part of your
library until you copy them in. Copying never replaces a stamp you already have; if yours has no test file yet, the
example's is added beside it:

```
npm run stamp -- examples --list     # what is here
npm run stamp -- examples            # copy them into library/redstone
npm run stamp -- test examples/redstone   # or run them where they are
```

Every example passes on the redstone bench in Minecraft 26.3.

| Example | Shows |
| --- | --- |
| `redstone-nand-gate`, `redstone-nor-gate` | The simplest test: a `truth` table over two levers and a lamp. |
| `redstone-comparator-subtract` | Analog strength: a truth table where the answer depends on 15 − 11 = 4 being too weak. |
| `redstone-sticky-piston`, `redstone-slime-platform` | A piston as an output (1 while extended). |
| `redstone-dust-staircase` | A signal carried five blocks up. |
| `redstone-sculk-call-bays` | Timing and noise: `press`, `seen`, `count` toggles and `vibrate`, four named tests, plus `debug` watches (including a cell that is not a port) and breakpoints. |
| `redstone-silver-call` | The Silver Brewer, a large machine (a potion brewer, a silent lift and a sculk call): `count` on/toggles over hundreds of ticks, noise rejection, watches and three kinds of breakpoints. |

The schematics here are ours (Buildprint), released CC0 like the rest of the repository, except the Silver Brewer.
It is our rebuild of Rexxstone's Fully Automatic Potion Brewer (a free download on
[abfielder.com](https://abfielder.com/Products/ProductDetails.php?id=2475), set up in
[this video](https://www.youtube.com/watch?v=tafjYzMePg0)) joined to Klausmond's silent dropper lift
([video](https://www.youtube.com/watch?v=92T7TlKTTwA)). Credit them when you share it; its `stamp.json` says so.
