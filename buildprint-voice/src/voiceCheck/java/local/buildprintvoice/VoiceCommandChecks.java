package local.buildprintvoice;

import java.nio.file.Files;
import java.nio.file.Path;

import static local.buildprintvoice.VoiceCommand.Action.*;

final class VoiceCommandChecks {
    /** One word or two, a stamp is found by what was heard; a name that matches exactly goes first. */
    private static void checkCatalogNames() throws Exception {
        Path game = Files.createTempDirectory("voice-names");
        try {
            for (String file : new String[]{"details/waterwheel.schem", "details/fire place.schem", "details/fireplace.schem", "others/lighthouse.schem", "redstone/sun rise.schem"}) {
                Path path = game.resolve("schematics").resolve(file);
                Files.createDirectories(path.getParent());
                Files.createFile(path);
            }
            var catalog = BlueprintCatalog.read(game, game);
            String[][] heard = {
                    {"water wheel", "details/waterwheel.schem"}, {"the water wheel", "details/waterwheel.schem"},
                    {"waterwheel", "details/waterwheel.schem"}, {"detail water wheel", "details/waterwheel.schem"},
                    {"light house", "others/lighthouse.schem"}, {"sunrise", "redstone/sun rise.schem"},
                    {"fire place", "details/fire place.schem"}, {"fireplace", "details/fireplace.schem"},
            };
            for (String[] pair : heard) {
                var found = catalog.find(pair[0]);
                if (found.browse() || found.entries().size() != 1 || !found.entries().getFirst().file().equals(pair[1])) {
                    throw new AssertionError("\"" + pair[0] + "\" should find " + pair[1] + ", found " + found.entries().size());
                }
            }
            if (!catalog.find("wind mill").entries().isEmpty()) throw new AssertionError("Found a stamp that is not there");
        } finally {
            try (var files = Files.walk(game)) {
                for (Path path : files.sorted(java.util.Comparator.reverseOrder()).toList()) Files.delete(path);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        checkCatalogNames();
        check("Put a blueprint of Woodland Cabin here where I’m looking!", SHOW, "woodland cabin", 0);
        check("Preview assetsjn-odd-iris-x538-z342.schem here.", SHOW, "assetsjn-odd-iris-x538-z342.schem", 0);
        check("Move.", MOVE, "", 0);
        check("Move it up three.", MOVE, "", 3);
        check("Move it up one.", MOVE, "", 1);
        check("Move it down one.", MOVE, "", -1);
        check("Move it down three blocks.", MOVE, "", -3);
        check("Move down by 3 blocks.", MOVE, "", -3);
        check("Move it up twenty-one blocks.", MOVE, "", 21);
        check("Move it up.", MOVE, "", 1);
        check("Move it down zero.", UNKNOWN, "", 0);
        check("Move it up three on water.", UNKNOWN, "", 0);
        check("Move it here.", MOVE, "", 0);
        check("Show boat ten.", BOAT_SLOT, "boats", 10);
        check("Showboat 10 here.", BOAT_SLOT, "boats", 10);
        check("Show boat copper plane.", SHOW, "boat copper plane", 0);
        check("Move the blueprint to where I am looking, please.", MOVE, "", 0);
        check("Turn it left 90 degrees.", ROTATE, "", 270);
        check("Rotate it 270 degrees counterclockwise around Y.", ROTATE, "", 90);
        check("Turn one hundred and eighty degrees clockwise.", ROTATE, "", 180);
        check("Rotate the blueprint ninety degrees left around the Y axis.", ROTATE, "", 270);
        check("Rotate it 90 degrees around X.", UNSUPPORTED_AXIS, "", 0);
        check("Rotate it 90 degrees around Z.", UNSUPPORTED_AXIS, "", 0);
        check("Rotate it 45 degrees.", UNKNOWN, "", 0);
        check("Rotate it left 90 degrees right.", UNKNOWN, "", 0);
        check("Make it real.", PASTE, "", 0);
        check("Remove the blueprint.", REMOVE, "", 0);
        check("Show me boats.", SHOW, "boats", 0);
        check("Preview the bow tiny brook here.", SHOW, "boat tiny brook", 0);
        check("Showboat brave orca here.", SHOW, "boat brave orca", 0);
        check("Preview the redstone violet brewer here.", SHOW, "redstone violet brewer", 0);
        check("Preview the redstone violet brewer 2 here.", SHOW, "redstone violet brewer 2", 0);
        check("Preview the redstone violet brewer 3 here.", SHOW, "redstone violet brewer 3", 0);
        check("Preview redstone potion brewer here.", SHOW, "redstone potion brewer", 0);
        check("Show me redstone brewing.", SHOW, "redstone brewing", 0);
        check("Preview the redstone yellow lift here.", SHOW, "redstone yellow lift", 0);
        check("Preview redstone dropper elevator here.", SHOW, "redstone dropper elevator", 0);
        check("Show me redstone item transport.", SHOW, "redstone item transport", 0);
        check("Preview the redstone blue lift here.", SHOW, "redstone blue lift", 0);
        check("Preview redstone gray lift here.", SHOW, "redstone gray lift", 0);
        check("Preview the redstone silver lift here.", SHOW, "redstone silver lift", 0);
        check("Preview the redstone silver brewer here.", SHOW, "redstone silver brewer", 0);
        check("Preview the redstone silver brewer 2 here.", SHOW, "redstone silver brewer 2", 0);
        check("Preview the redstone silver row 3 here.", SHOW, "redstone silver row 3", 0);
        check("Preview the redstone silver button here.", SHOW, "redstone silver button", 0);
        check("Preview the redstone silver alarm here.", SHOW, "redstone silver alarm", 0);
        check("Preview the redstone sculk sideways here.", SHOW, "redstone sculk sideways", 0);
        check("Preview the redstone sculk vertical here.", SHOW, "redstone sculk vertical", 0);
        check("Preview the redstone xor gate here.", SHOW, "redstone xor gate", 0);
        check("Preview the redstone rs latch here.", SHOW, "redstone rs latch", 0);
        check("Preview the redstone dust spiral here.", SHOW, "redstone dust spiral", 0);
        check("Preview the redstone copper flip flop here.", SHOW, "redstone copper flip flop", 0);
        check("Preview the redstone piston door here.", SHOW, "redstone piston door", 0);
        check("Run the switch to here.", WIRE, "input", 0);
        check("Run power to here.", WIRE, "input", 0);
        check("Run the output to here.", WIRE, "output", 0);
        check("Connect A to this switch.", WIRE, "a", 0);
        check("Connect port bee here.", WIRE, "b", 0);
        check("Run input cue to here.", WIRE, "q", 0);
        check("Connect P one to that port.", WIRE, "p1", 0);
        check("Run a wire from S to here.", WIRE, "s", 0);
        check("Connect this port.", WIRE_START, "", 0);
        check("Start a wire.", WIRE_START, "", 0);
        check("To here.", WIRE_END, "", 0);
        check("Connect it to this switch.", WIRE_END, "", 0);
        check("Connect it to that port.", WIRE_END, "", 0);
        check("Finish the wire here.", WIRE_END, "", 0);
        check("Remove the wires.", WIRE_CLEAR, "", 0);
        check("Clear all the wires.", WIRE_CLEAR, "", 0);
        check("What are the ports?", PORT_INFO, "", 0);
        check("How does this circuit work?", PORT_INFO, "", 0);
        check("How do I set it up?", PORT_INFO, "", 0);
        check("Show the setup steps.", PORT_INFO, "", 0);
        check("What does it need?", PORT_INFO, "", 0);
        check("Run the cheese to here.", UNKNOWN, "", 0);
        check("Move it here.", MOVE, "", 0);
        check("Show ports.", SHOW_PORTS, "", 0);
        WireRouterChecks.run();
        check("Show me redstone silver row four.", SHOW, "redstone silver row four", 0);
        check("Next.", NEXT, "", 0);
        check("Choose option 2.", CHOOSE, "", 2);
        check("Next page.", NEXT, "", 0);
        check("Choose option six.", CHOOSE, "", 6);
        check("Choose brave orca.", CHOOSE_NAME, "brave orca", 0);
        check("Close the book.", CLOSE, "", 0);
        check("What can I say?", HELP, "", 0);
        check("Um, can you go to the next page please?", NEXT, "", 0);
        check("Turn the page.", NEXT, "", 0);
        check("Go back.", PREVIOUS, "", 0);
        check("Choose option eight.", CHOOSE, "", 8);
        check("Choose option to.", CHOOSE, "", 2);
        check("Number seven.", CHOOSE, "", 7);
        check("Never mind.", CLOSE, "", 0);
        check("Okay, move it here now.", MOVE, "", 0);
        check("Show me the help.", HELP, "", 0);
        check("What are the commands?", HELP, "", 0);
        check("Tell me about the cabin.", UNKNOWN, "", 0);
        check("Paste it and remove the blueprint.", UNKNOWN, "", 0);
        check("Please do not paste it.", UNKNOWN, "", 0);
        check("", UNKNOWN, "", 0);
        if (args.length > 0) {
            var root = Path.of(args[0]);
            check(Files.readString(root.resolve("show.txt")), SHOW, "woodland cabin", 0);
            check(Files.readString(root.resolve("move.txt")), MOVE, "", 0);
            check(Files.readString(root.resolve("rotate.txt")), ROTATE, "", 270);
            check(Files.readString(root.resolve("paste.txt")), PASTE, "", 0);
            check(Files.readString(root.resolve("remove.txt")), REMOVE, "", 0);
            check(Files.readString(root.resolve("unknown.txt")), UNKNOWN, "", 0);
        }
        checkWater("Show boat copper planet on water", SHOW, "boat copper planet", 0);
        checkWater("Show boat ten on the water.", BOAT_SLOT, "boats", 10);
        checkWater("Move it here on water.", MOVE, "", 0);
        checkPauses();
        System.out.println("Voice parser and pause checks passed");
    }

    private static void checkWater(String phrase, VoiceCommand.Action action, String name, int slot) {
        var expected = new VoiceCommand.Intent(action, name, slot, true);
        if (!expected.equals(VoiceCommand.parse(phrase))) throw new AssertionError(phrase);
    }

    private static void checkPauses() {
        var chunks = new java.util.ArrayList<byte[]>();
        var phrases = new SpeechPhrases(chunks::add);
        byte[] silence = new byte[SpeechPhrases.FRAME_BYTES];
        byte[] speech = new byte[SpeechPhrases.FRAME_BYTES];
        for (int i = 1; i < speech.length; i += 2) speech[i] = 4;
        for (int i = 0; i < 4; i++) phrases.accept(speech);
        for (int i = 0; i < 22; i++) phrases.accept(silence);
        if (!chunks.isEmpty()) throw new AssertionError("Command dispatched before the pause");
        phrases.accept(silence);
        if (chunks.size() != 1) throw new AssertionError("Command did not dispatch during the hold");
        for (int i = 0; i < 50; i++) phrases.accept(silence);
        if (chunks.size() != 1) throw new AssertionError("Silence dispatched an extra command");
        for (int i = 0; i < 4; i++) phrases.accept(speech);
        phrases.finish();
        if (chunks.size() != 2) throw new AssertionError("Release did not flush the final command");
    }

    private static void check(String phrase, VoiceCommand.Action action, String name, int clockwiseDegrees) {
        var expected = new VoiceCommand.Intent(action, name, clockwiseDegrees);
        var actual = VoiceCommand.parse(phrase);
        if (!expected.equals(actual)) {
            throw new AssertionError(phrase + " produced " + actual + ", expected " + expected);
        }
    }
}
