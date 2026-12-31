package local.buildprintvoice;

import net.minecraft.core.BlockPos;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

final class BlueprintCatalog {
    private static final Pattern EXTENSION = Pattern.compile("\\.(?:litematic|schem|schematic|nbt|bp)$");
    private static final Pattern GENERATED_NAME = Pattern.compile("[^-]+-(.+)-x[0-9]+-z[0-9]+");
    private static final String SHEETS = "full_sheet_schematics";
    private static final Pattern NON_WORD = Pattern.compile("[^a-z0-9]+");
    record Entry(String file, String category, String nickname, BlockPos anchor, Path thumbnail, RedstoneComponent component) {
        String originalNickname() {
            var match = GENERATED_NAME.matcher(stem());
            return match.matches() ? match.group(1).replace('-', ' ') : stem();
        }
        String stem() { return EXTENSION.matcher(file.substring(file.lastIndexOf('/') + 1)).replaceFirst(""); }
        boolean sheet() { return category.equals(SHEETS); }
    }
    private record Metadata(String nickname, BlockPos anchor) {}
    record Lookup(String label, List<Entry> entries, boolean browse) {}
    private final List<Entry> entries;
    /** Spoken keys -> entries, built once: the house packs make linear scans too slow (~80 ms per lookup). */
    private final Map<String, List<Entry>> byName = new HashMap<>();
    private final Map<String, List<Entry>> byFamily = new HashMap<>();
    private final Map<String, List<Entry>> byCategory = new HashMap<>();
    /** Names without their spaces: speech hears "water wheel" where the stamp is called "waterwheel". */
    private final Map<String, List<Entry>> byJoined = new HashMap<>();

    private BlueprintCatalog(List<Entry> entries) {
        this.entries = entries;
        for (Entry e : entries) {
            if (e.sheet()) continue;
            for (String key : new java.util.LinkedHashSet<>(List.of(normalize(e.category()), categoryName(e.category()),
                    "all " + normalize(e.category())))) {
                byCategory.computeIfAbsent(key, k -> new ArrayList<>()).add(e);
            }
            var keys = new java.util.LinkedHashSet<String>();
            keys.add(normalize(e.stem()));
            for (String nick : List.of(e.nickname(), e.originalNickname())) keys.addAll(nicknameKeys(e, nick));
            var joined = new java.util.LinkedHashSet<String>();
            for (String key : keys) {
                byName.computeIfAbsent(key, k -> new ArrayList<>()).add(e);
                joined.add(joined(key));
            }
            for (String key : joined) byJoined.computeIfAbsent(key, k -> new ArrayList<>()).add(e);
            String family = SpokenNumbers.family(normalize(e.nickname()));
            if (!family.equals(normalize(e.nickname()))) {
                for (String key : nicknameKeys(e, family)) byFamily.computeIfAbsent(key, k -> new ArrayList<>()).add(e);
            }
        }
    }

    private static List<String> nicknameKeys(Entry entry, String nickname) {
        String name = normalize(nickname);
        return List.of(name, categoryName(entry.category()) + " " + name, normalize(entry.category()) + " " + name);
    }

    static BlueprintCatalog read(Path gameDirectory, Path configDirectory) throws IOException {
        Path library = gameDirectory.resolve("schematics");
        var metadata = readMetadata(configDirectory.resolve("buildprintvoice-catalog.tsv"));
        List<Entry> entries = new ArrayList<>();
        try (var files = Files.walk(library)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                String filename = file.getFileName().toString();
                var suffix = EXTENSION.matcher(filename.toLowerCase(Locale.ROOT));
                if (!suffix.find()) continue;
                Path relative = library.relativize(file);
                String category = relative.getNameCount() > 1 ? relative.getName(0).toString() : "uncategorized";
                if (category.equals(VoiceClient.WIRE_FOLDER)) continue;
                String path = relative.toString().replace('\\', '/');
                String stem = filename.substring(0, suffix.start());
                var named = GENERATED_NAME.matcher(stem);
                var data = metadata.get(path);
                String nickname = data == null ? (named.matches() ? named.group(1).replace('-', ' ') : stem) : data.nickname();
                Path thumbnail = category.equals(SHEETS)
                        ? configDirectory.resolve("buildprintvoice-sheet-previews").resolve(stem + ".png")
                        : gameDirectory.resolve("schematic-stamp").resolve(category).resolve(stem).resolve("preview_0.png");
                var component = category.equals("redstone")
                        ? RedstoneComponent.read(file.resolveSibling(stem + ".component.json")) : null;
                if (component != null) thumbnail = file.resolveSibling(stem + ".png");
                entries.add(new Entry(path, category, nickname, data == null ? null : data.anchor(), thumbnail, component));
            }
        }
        entries.sort(Comparator.comparing(Entry::category).thenComparing(Entry::nickname).thenComparing(Entry::file));
        return new BlueprintCatalog(List.copyOf(entries));
    }

    private static Map<String, Metadata> readMetadata(Path path) throws IOException {
        Map<String, Metadata> data = new HashMap<>();
        if (!Files.isRegularFile(path)) return data;
        for (String line : Files.readAllLines(path)) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] row = line.split("\\t", -1);
            if (row.length != 6) throw new IOException("Malformed blueprint catalog row");
            try {
                data.put(row[0], new Metadata(row[2],
                        new BlockPos(Integer.parseInt(row[3]), Integer.parseInt(row[4]), Integer.parseInt(row[5]))));
            } catch (NumberFormatException e) {
                throw new IOException("Malformed blueprint anchor for " + row[0], e);
            }
        }
        return data;
    }

    Entry byFile(String file) {
        if (file == null) return null;
        return entries.stream().filter(e -> e.file().equals(file)).findFirst().orElse(null);
    }

    Lookup find(String requested) {
        String name = normalize(requested);
        if (name.startsWith("a ")) name = name.substring(2);
        if (name.startsWith("the ")) name = name.substring(4);
        final String query = SpokenNumbers.digits(normalizeScope(name));
        if (query.equals("blueprints") || query.equals("all blueprints") || query.equals("schematics")) {
            return new Lookup("Blueprints", entries.stream().filter(e -> !e.sheet()).toList(), true);
        }
        if (query.equals("full sheets") || query.equals("full sheet schematics")) {
            return new Lookup("Full Sheets", entries.stream().filter(Entry::sheet).toList(), true);
        }
        if (query.startsWith("full ") && query.endsWith(" sheet")) {
            String sheet = query.substring(5, query.length() - 6);
            return new Lookup(query, entries.stream().filter(Entry::sheet)
                    .filter(e -> sheet.equals(normalize(e.stem())) || sheet.equals(categoryName(e.stem()))
                            || sheet.equals(normalize(e.nickname()))).toList(), false);
        }
        if (query.equals("redstone components") || query.startsWith("redstone ")) {
            String filter = query.substring("redstone ".length());
            String group = switch (filter) {
                case "latches" -> "memory";
                case "adders" -> "arithmetic";
                case "timers", "pulse generators" -> "timing";
                default -> filter;
            };
            var components = entries.stream().filter(e -> e.component() != null).toList();
            if (filter.equals("components")) return new Lookup("Redstone Components", components, true);
            var family = components.stream().filter(e -> normalize(e.component().family()).equals(group)).toList();
            if (!family.isEmpty()) return new Lookup("Redstone " + title(filter), family, true);
            var descriptive = components.stream().filter(e -> normalize(e.component().title()).equals(filter)).toList();
            if (!descriptive.isEmpty()) return new Lookup("Redstone " + title(filter), descriptive, descriptive.size() > 1);
        }
        var categoryEntries = byCategory.getOrDefault(query, List.of());
        if (!categoryEntries.isEmpty()) return new Lookup(title(categoryEntries.getFirst().category()), categoryEntries, true);

        var matches = byName.getOrDefault(query, List.of());
        if (matches.isEmpty() && query.matches("(?:boats? )?copper plane")) {
            return find("boat copper planet");
        }
        if (matches.isEmpty()) {
            // House families: "calm mountain" (no variant number) opens a book of every variant.
            var family = byFamily.getOrDefault(query, List.of());
            if (!family.isEmpty()) return new Lookup(title(SpokenNumbers.family(family.getFirst().nickname())), List.copyOf(family), true);
            // Last, so a name that matches as it was spoken always comes first.
            matches = byJoined.getOrDefault(joined(query), List.of());
        }
        return new Lookup(query, List.copyOf(matches), matches.size() > 1);
    }

    int verifyVoiceCatalog(Map<String, String> transcripts) {
        int checked = 0;
        var counts = new HashMap<String, Integer>();
        for (Entry entry : entries) {
            if (entry.anchor() == null) continue;
            String request = entry.sheet() ? "full " + entry.nickname() + " sheet"
                    : categoryName(entry.category()) + " " + entry.nickname();
            var intent = VoiceCommand.parse("Preview the " + request + " here.");
            var found = find(intent.name());
            if (intent.action() != VoiceCommand.Action.SHOW || found.browse()
                    || found.entries().size() != 1 || !found.entries().getFirst().file().equals(entry.file())) {
                throw new IllegalStateException("Voice nickname does not uniquely resolve: " + request + " (" + entry.file() + ")");
            }
            String transcript = transcripts.get(entry.file());
            if (transcript == null) throw new IllegalStateException("Missing transcript for " + entry.file());
            var spoken = VoiceCommand.parse(transcript);
            var recognized = find(spoken.name());
            if (spoken.action() != VoiceCommand.Action.SHOW || recognized.browse()
                    || recognized.entries().size() != 1 || !recognized.entries().getFirst().file().equals(entry.file())) {
                throw new IllegalStateException("Transcript does not uniquely resolve: " + transcript + " (" + entry.file() + ")");
            }
            counts.merge(entry.category(), 1, Integer::sum);
            checked++;
        }
        for (var category : counts.entrySet()) {
            var book = find(category.getKey().equals(SHEETS) ? "full sheets" : category.getKey());
            if (!book.browse() || book.entries().size() != category.getValue()) {
                throw new IllegalStateException("Wrong number of entries in category book: " + category.getKey());
            }
        }
        return checked;
    }

    private static String normalizeScope(String query) {
        return query.replaceFirst("^red stone(?= |$)", "redstone")
                .replaceFirst("^((?:full )?)(?:peer|pierre) ", "$1pier ")
                .replaceFirst("^((?:full )?)chess ", "$1chest ")
                .replaceFirst("^((?:full )?)cran ", "$1crane ")
                .replaceFirst("^((?:full )?)fish drawing ", "$1fish drying ");
    }

    static String categoryName(String category) {
        return switch (normalize(category)) {
            case "boats" -> "boat";
            case "barrels" -> "barrel";
            case "boxes" -> "box";
            case "chests" -> "chest";
            case "cranes" -> "crane";
            case "details" -> "detail";
            case "loads" -> "load";
            case "piers" -> "pier";
            case "others" -> "miscellaneous";
            case "japanese houses" -> "japanese house";
            case "modern houses" -> "modern house";
            case "medieval houses" -> "medieval house";
            case "fantasy houses" -> "fantasy house";
            default -> normalize(category);
        };
    }

    static String normalize(String value) {
        String stem = EXTENSION.matcher(value.toLowerCase(Locale.ROOT)).replaceFirst("");
        return NON_WORD.matcher(stem).replaceAll(" ").strip();
    }

    static String joined(String name) { return name.replace(" ", ""); }

    static String title(String value) {
        return java.util.Arrays.stream(value.replace('_', ' ').split(" +"))
                .filter(word -> !word.isEmpty())
                .map(word -> Character.toUpperCase(word.charAt(0)) + word.substring(1))
                .collect(java.util.stream.Collectors.joining(" "));
    }
}
