# Importing your own schematics

There are two ways to run the viewer, and both can import:

- **Dev viewer** (`npm run dev --prefix web`): what you use while working on the repo. It serves the library straight from `library/` and `build/library/`.
- **Built viewer** (`npm run build --prefix web`, then `python tools/open_viewer.py`): a finished copy in `web/dist`, served at http://127.0.0.1:5187. Use it when you only want to browse. It reads stamps from `library/` and `build/library/` too, so they are not part of the build.

## Import

**Import** beside the search box opens a dropdown for the category you are in (on the category list it asks which one):

- **Drop files in this folder.** Each category has a folder in the inbox (`import/inbox/<category>/`, or the `watchFolder` you set in `stamp.config.json` or `STAMP_WATCH_FOLDER`). Copy the path, then save or copy schematics there. They are imported even while the dropdown is closed. Files outside a category folder go into Others.
- **Upload from your computer.** Choose files or drag them onto the dropdown.

Supported files: `.litematic` (Litematica), `.schem` (Sponge versions 1 to 3, as WorldEdit saves them), and `.zip` files of either. Up to 100 files and 128 MiB at a time. A file that cannot be read is named, and the others are still added.

From a terminal: `python tools/add_stamps.py --category redstone FILE ...`, or no arguments for a file picker (needs Tk).

## New categories

**New category** at the end of the category list makes an empty category and opens it, ready to import into. It is a folder in `library/`, so it lasts.

## What an import costs

An import builds previews and thumbnails for its category only (just the stale ones), then the catalog and web assets. With about 21,000 stamps that is roughly a minute, mostly the catalog. The built viewer gets the new catalog and block pictures.

The inbox watcher uses the `watchdog` package to sleep until the system reports a change; it reads the whole inbox once at start. Without `watchdog` it reads the inbox every 5 seconds, which is fine for a small inbox but not for a large folder. Open pages show **Open new stamp** when the catalog changes; nothing in the browser polls.

The tools run with the Python in `STAMP_PYTHON`, `"python"` in `stamp.config.json`, or `.venv`. Imported stamps live in `library/` and the inbox in `import/`; Git ignores both.

## Two books side by side

A clone of your own and one that is being worked on look alike, so give each folder a name and a port in its `stamp.config.json`:

```json
"viewer": { "name": "Private", "port": 5179, "color": "#e8b64c" }
```

The name shows along the top edge of the page and first in the browser tab, and the tab's icon has the color. `npm run dev` and the browser tests use the port. When it is taken, the viewer stops and says so; it never moves to another one. Git ignores the file, so every folder keeps its own. Restart the viewer after a change.

A Git worktree with no name of its own is called "Work copy" and its folder.

Before starting or testing a viewer, read the port in that folder's `stamp.config.json` and use no other folder's. Collections and other choices are kept by the browser for each port, so a book that changes its port starts without them.
