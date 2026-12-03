**English** | [简体中文](README.zh-CN.md)

# Reading Workflow

An Obsidian plugin that manages your reading notes with states like "To Read / Reading / Archived": one click sets the state, and tags and file locations update automatically. Built for people whose web clippings and reading notes pile up faster than they read.

## The problem you know too well

You clipped dozens of articles into one folder. Some are finished, some are half-read, some were never opened. To find "what's left", you dig through from memory — until you stop bothering, and the folder keeps growing.

I was stuck on this for a long time too. Read-or-not shouldn't live in your head; it should be a state you can see.

## How it solves it

Each state has a tag and an optional destination folder. Click a state button in the sidebar panel and the plugin updates the note's YAML tag; if the state has a folder, the file moves there too.

I kept "change tags" and "move files" separate on purpose: if you only want lightweight marking, folders stay untouched; if you prefer folder-based organization, tags follow position automatically. Both paths lead to the same state, and switching states removes the previous state's tag while leaving your own tags alone.

## Features

- **Reading states** — defaults to "To Read / Reading / Archived"; one click sets the state of the current note. When to use: any article or excerpt you want to track.
- **Custom states** — as many states as you want, each with its own label, tag, color (8 options), and order; reorder by drag or arrow keys; the last state can't be deleted. When to use: three stages aren't enough and you want "Deep Read" or "Dropped".
- **Sidebar panel** — lists all managed notes grouped by state, with a current-file area, per-item state buttons, and refresh. When to use: you want one glance at what's still unread.
- **Tag sync** — setting a state writes the YAML tag; switching removes the old state's tag and keeps unrelated tags. When to use: filter reading progress by tag in Dataview or search.
- **Automatic file moves** — once a state has a destination folder, switching to it moves the file there; a name collision never overwrites. When to use: clippings organized into To Read / Reading / Archived folders.
- **One-click workflow setup** — creates a "ReadFlow_阅读工作流" root with "01_待读 / 02_在读 / 03_归档" subfolders bound to the default states, behind a confirmation dialog. When to use: you don't want to build folders by hand.
- **Scope folders** — restrict the plugin to chosen folders; the whole vault is managed by default. When to use: keep the plugin away from your diary or other directories.
- **Status bar counts** — on desktop, per-state note counts in the status bar; click to open the panel. When to use: a constant glance at how many notes sit in each state.
- **Command palette** — open the reading workspace, set the current note's state, or switch reading regions from the keyboard.
- **Interface language** — follows Obsidian's language for Chinese or English, or set it manually. When to use: Obsidian's UI language differs from the language you want.
- **Reading regions** — separate articles, books, or other reading lists with independent scan scopes, tag prefixes, and status folder bindings.

## What it does not do

- Does not touch note content: only YAML tags and file locations change.
- No network: zero requests, nothing uploaded.
- No automatic classification: you assign states; the plugin never guesses topics.
- No reading plans or charts: it manages states, not schedules.

## Installation

**Community plugins**: in Obsidian, go to Settings → Community plugins → Browse, search for `Reading Workflow`, install and enable.

**Manual install**:
1. Download `main.js`, `manifest.json`, and `styles.css` from [Releases](https://github.com/xxy910/reading-workflow/releases).
2. Put them into `.obsidian/plugins/reading-workflow/` in your vault.
3. Restart Obsidian and enable the plugin under Community plugins.

## Reading regions

- First launch starts with one region named **Reading** and empty folder bindings. Choose existing folders in settings or click **Initialize** to create them.
- Switch sheets in settings to edit their configuration. Open a note to show its matching region in the panel, or browse another region using the panel tabs or `Switch reading region`. Panel navigation keeps the settings tab selected and leaves note paths and YAML unchanged.
- Each region owns its scan scope, state labels and tags, destination folders, and retired tags. When a region folder is renamed or moved in the vault, bindings follow it if the new paths are valid. Conflicting bindings pause synchronization for affected notes.
- Use **+** in settings to add a region with empty paths. Use **Manage selected region** to rename or delete it. Each region saves its own prefix and switch. Default tags follow the region's prefix, while manually entered tags stay as entered. Deleting a region removes its settings and keeps its notes.
- Upgrading from a single-region version moves the existing scan scope, folder bindings, tags, labels, colors, order, and tag prefix settings into **Reading**. Migration itself leaves your notes in place and preserves their YAML.

## Local multi-region package

`npm run build:local` writes `dist/local/reading-workflow-multi/{manifest.json,main.js,styles.css}` for local evaluation. It is not a Release asset and is not installed by the build. Use a separate `.obsidian/plugins/reading-workflow-multi/` directory; the package has its own ID, commands (`reading-workflow-multi:...`), panel view, and `data.json`. It never reads, migrates, or overwrites the official plugin's configuration.

The two plugins can scan the same notes, including an old configuration that scans the whole vault. While the original `reading-workflow` is enabled, or if its state cannot be verified, the local package is read-only: it allows browsing, region switching, and changing its own settings, but disables tag syncing, file moves, deletion, and folder creation. Note writes resume only after the original plugin is confirmed disabled. The original plugin is not controlled or modified by the local package.

To exit the trial, disable or remove `reading-workflow-multi`; no notes in the official workflow need to be reverted. To make the local package the writer instead, disable `reading-workflow` first, verify its automatic actions are stopped, then enable the local package. The build does not touch an installed vault or any notes.

## First three steps

1. After enabling, click "Initialize workflow" in settings and confirm; the folder structure is created for you.
2. Open any note and mark it "To Read" from the sidebar panel or the command palette.
3. When done, click "Archived" and watch it move into the archive folder with its tag updated.

## Settings

- **Scope folders** — default empty, meaning the whole vault. Pick folders via fuzzy search; folders deleted or renamed get a "missing" badge. If you only manage a clippings folder, add it here.
- **Tag prefix toggle** — default on. Turn off for state tags without a prefix.
- **Tag prefix** — default `ReadFlow`. Changing it updates every state whose tag you haven't customized.
- **State list** — defaults to three states (To Read amber / Reading blue / Archived green). Each has label, tag, color, default-expanded, and destination folder; drag or arrow keys reorder; the last one can't be deleted.
- **State tags** — auto-generated from the label unless customized, e.g. `ReadFlow_待读`. Once customized, they stay fixed.
- **Destination folders** — default empty (no file moves). Once set, switching to that state moves the file.
- **Language** — default `auto`, follows Obsidian. Change to 中文 or English; default state names switch along.
- **Show delete button** — default off. When on, the panel gets a delete entry that requires Obsidian's delete-to-trash setting and a confirmation dialog.
- **Status bar counts** — default on, desktop only.

## FAQ

- **Does it change my notes?** Two things: the state tag in YAML, and the file location when a destination folder is configured. Note content is never touched. If you want zero changes, don't enable it.
- **Does it use the network?** Never. There are no network requests at all.
- **What happens on a new device?** Settings live in the vault config and sync with Obsidian Sync or similar; note states live in tags and folder positions, which follow the notes themselves. Both devices see the same states.
- **What if a file with the same name exists at the destination?** The plugin never overwrites: it reports the conflict and leaves the file where it is.
- **Can I use tags without moving files?** Yes. Leave every destination folder empty and only tags change.
- **Does it work on mobile?** Yes. The panel and state switching both work; status bar counts are desktop-only.

## Compatibility & privacy

- Requires Obsidian 1.6.6 or later.
- Works on desktop and mobile.
- No network requests, no data collection.

## Development

```bash
npm ci
npm run check
npm run build:local
```

`check` runs lint, typecheck, tests, and the official build in order. `build:local` is a separate command and does not change official output or Release assets. Tests run standalone via `npm test` (`node build.mjs test`) and cover core logic like state resolution, region isolation, tag sync, and folder moves. After UI changes, walk through the panel and settings pages in an isolated test vault as visual acceptance.

## License

[MIT](LICENSE)
