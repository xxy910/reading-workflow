import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs",
  external: ["obsidian"], write: false,
});
const body = "正文保留\n\n#inline-tag\n";
const binding = (id, folder, tag) => ({ id, folder, tag, label: id });
const note = (properties, markdown = body) => `---\n${JSON.stringify(properties)}\n---\n${markdown}`;
const defaultSettingsCopy = (root) => [
  binding("todo", "", "ReadFlow_待读"),
  binding("doing", "", "ReadFlow_在读"),
  binding("done", "", "ReadFlow_归档"),
].map((state, index) => ({ ...state, label: ["待读", "在读", "归档"][index] }));
const withRegion = (input, language) => {
  if (!input) {
    if (language !== "zh") return input;
    const workflowFolder = "ReadFlow_阅读工作流";
    const states = defaultSettingsCopy(workflowFolder).map((state) => ({ ...state, folder: "" }));
    return {
      workflowFolder, states,
      regions: [{ id: "region_test", name: "Test region", workflowFolder,
        states: states.map((state) => ({ ...state })), includeFolders: [], retiredTags: [], workflowInitialized: false }],
      activeRegionId: "region_test",
    };
  }
  if (language === "zh-CN" && Array.isArray(input.states)) return input;
  if (Array.isArray(input.regions)) return input;
  const workflowFolder = input.workflowFolder ?? "ReadFlow_region";
  const region = {
    id: "region_test", name: "Test region", workflowFolder,
    states: input.states ?? [], includeFolders: input.includeFolders ?? [],
    retiredTags: input.retiredTags ?? [], workflowInitialized: input.workflowInitialized ?? false,
  };
  return { ...input, workflowFolder, regions: [region], activeRegionId: region.id };
};

async function waitFor(check) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await check()) return;
    await pause(20);
  }
  assert.fail("Expected workflow condition did not settle");
}

async function host(context, initialInput, language, options = {}) {
  const initial = withRegion(initialInput, language);
  const root = await mkdtemp(join(tmpdir(), "readflow-workflow-"));
  const vaultEvents = new EventEmitter();
  const metadataEvents = new EventEmitter();
  const workspaceEvents = new EventEmitter();
  const files = new Map();
  const folders = new Map();
  const failures = new Map();
  const attempts = new Map();
  const notices = [];
  let revision = 0;
  let writes = 0;
  let renames = 0;
  let trashCalls = 0;
  let createdFolders = 0;
  let plugin;
  let current;
  let layout;
  const mainId = options.pluginId ?? "reading-workflow";
  const stored = new Map([[mainId, structuredClone(initial)]]);
  const instances = [];
  const viewIds = new Set();
  const commandIds = new Set();
  class TFile {
    constructor(path) {
      this.path = path;
      this.extension = "md";
      this.stat = { mtime: ++revision };
    }
  }
  class TFolder { constructor(path) { this.path = path; } }
  class Plugin {
    constructor() { this.disposers = []; }
    async loadData() { return structuredClone(stored.get(this.manifest.id)); }
    async saveData(settings) { stored.set(this.manifest.id, structuredClone(settings)); }
    register(dispose) { this.disposers.push(dispose); }
    registerEvent(dispose) { if (dispose) this.register(dispose); }
    registerView(id) {
      assert.equal(viewIds.has(id), false);
      viewIds.add(id);
    }
    addSettingTab() {}
    addCommand(command) {
      const id = `${this.manifest.id}:${command.id}`;
      assert.equal(commandIds.has(id), false);
      commandIds.add(id);
      return { ...command, id };
    }
    addRibbonIcon() {}
  }
  const api = {
    Plugin, TFile, TFolder, Platform: { isDesktopApp: false },
    PluginSettingTab: class { hide() {} }, ItemView: class {}, FuzzySuggestModal: class {}, Modal: class {},
    Notice: class { constructor(message) { notices.push(message); } },
    moment: { locale: () => "en" },
  };
  if (language) api.getLanguage = () => language;
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, {
    module, require: () => api,
    window: { setTimeout, clearTimeout, requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout },
  });
  const observe = (emitter) => (name, callback) => {
    emitter.on(name, callback);
    return () => emitter.off(name, callback);
  };
  const createFolder = async (path) => {
    createdFolders++;
    await mkdir(join(root, path), { recursive: true });
    const folder = new TFolder(path);
    folders.set(path, folder);
    vaultEvents.emit("create", folder);
    return folder;
  };
  const createNote = async (path, properties, markdown) => {
    await writeFile(join(root, path), note(properties, markdown));
    const file = new TFile(path);
    current ??= file;
    files.set(path, file);
    vaultEvents.emit("create", file);
    return file;
  };
  const move = async (file, path) => {
    renames++;
    if (existsSync(join(root, path))) throw new Error("Destination exists");
    const previous = file.path;
    await rename(join(root, previous), join(root, path));
    files.delete(previous);
    file.path = path;
    files.set(path, file);
    vaultEvents.emit("rename", file, previous);
  };
  const moveFolder = async (path, destination) => {
    const folder = folders.get(path);
    if (!folder || existsSync(join(root, destination))) throw new Error("Folder cannot be moved");
    const previous = folder.path;
    await rename(join(root, previous), join(root, destination));
    const nextFolders = new Map();
    for (const [key, value] of folders) {
      const nextPath = key === previous || key.startsWith(`${previous}/`)
        ? `${destination}${key.slice(previous.length)}` : key;
      value.path = nextPath;
      nextFolders.set(nextPath, value);
    }
    folders.clear();
    for (const [key, value] of nextFolders) folders.set(key, value);
    const nextFiles = new Map();
    for (const [key, value] of files) {
      const nextPath = key === previous || key.startsWith(`${previous}/`)
        ? `${destination}${key.slice(previous.length)}` : key;
      value.path = nextPath;
      nextFiles.set(nextPath, value);
    }
    files.clear();
    for (const [key, value] of nextFiles) files.set(key, value);
    vaultEvents.emit("rename", folder, previous);
  };
  const lookup = (path) => files.get(path) ?? folders.get(path) ?? null;
  const read = async (file) => {
    const content = await readFile(join(root, file.path), "utf8");
    const [, yaml, markdown] = /^---\n([^\n]*)\n---\n([\s\S]*)$/.exec(content);
    return { properties: JSON.parse(yaml), markdown };
  };
  const update = async (file, properties, markdown = body) => {
    const modified = ++revision;
    const path = join(root, file.path);
    const temporary = `${path}.${modified}.tmp`;
    await writeFile(temporary, note(properties, markdown));
    await rename(temporary, path);
    file.stat.mtime = modified;
    vaultEvents.emit("modify", file);
    metadataEvents.emit("changed", file);
  };
  const app = {
    workspace: {
      on: observe(workspaceEvents), onLayoutReady(callback) { layout = callback; },
      getActiveFile: () => current, getLeavesOfType: () => [],
    },
    vault: {
      on: observe(vaultEvents), getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: lookup, adapter: { exists: async (path) => existsSync(join(root, path)) },
      createFolder, rename: move,
    },
    metadataCache: { on: observe(metadataEvents), getFileCache: () => ({}) },
    fileManager: {
      async trashFile() { trashCalls++; return true; },
      async processFrontMatter(file, callback) {
        attempts.set(file, (attempts.get(file) ?? 0) + 1);
        const remaining = failures.get(file) ?? 0;
        if (remaining > 0) {
          failures.set(file, remaining - 1);
          throw new Error("Simulated temporary write failure");
        }
        const { properties, markdown } = await read(file);
        callback(properties);
        await update(file, properties, markdown);
        writes++;
      },
    },
  };
  if (options.plugins) app.plugins = options.plugins;
  const stop = () => {
    for (const instance of instances.splice(0)) {
      instance.onunload();
      for (const dispose of instance.disposers) dispose();
    }
    viewIds.clear();
    commandIds.clear();
  };
  context.after(async () => { stop(); await rm(root, { recursive: true, force: true }); });
  return {
    createFolder, createNote, move, moveFolder, update, read, stop, notices, failures, attempts,
    writes: () => writes, renames: () => renames, trashCalls: () => trashCalls, createdFolders: () => createdFolders,
    data: (id = mainId) => stored.get(id), viewIds, commandIds,
    open(file) {
      current = file;
      workspaceEvents.emit("file-open", file);
      workspaceEvents.emit("active-leaf-change");
    },
    async start(id = mainId, initialSettings) {
      if (initialSettings !== undefined) stored.set(id, structuredClone(initialSettings));
      plugin = new module.exports.default();
      plugin.app = app;
      plugin.manifest = { id, name: id };
      instances.push(plugin);
      await plugin.onload();
      assert.ok(layout);
      layout();
      return plugin;
    },
  };
}

test("binding backfills existing notes, then new files, moves and external edits synchronize automatically", async (context) => {
  const testVault = await host(context, {
    includeFolders: ["Reading"], states: [binding("first", "Reading/Inbox", "todo"), binding("second", "", "done")],
  });
  for (const folder of ["Reading/Inbox", "Reading/Archive", "Reading/Archive/2026", "Other"]) {
    await testVault.createFolder(folder);
  }
  const existing = await testVault.createNote("Reading/Archive/2026/Old.md", {
    tags: ["topic", "#TODO", "done", "todo"], aliases: ["Keep alias"], rating: 5,
  });
  const untouched = await testVault.createNote("Other/Out.md", { tags: ["todo", "done"] });
  const unbound = await testVault.createNote("Reading/Unbound.md", { tags: ["done"] });
  const plugin = await testVault.start();
  await plugin.updateSettings((settings) => ({
    ...settings, states: [settings.states[0], { ...settings.states[1], folder: "Reading/Archive" }],
  }));
  await waitFor(async () => (await testVault.read(existing)).properties.tags.join() === "topic,done");
  assert.deepEqual(await testVault.read(existing), {
    properties: { tags: ["topic", "done"], aliases: ["Keep alias"], rating: 5 }, markdown: body,
  });
  const created = await testVault.createNote("Reading/Inbox/New.md", { owner: "reader" });
  await waitFor(async () => (await testVault.read(created)).properties.tags?.join() === "todo");
  await testVault.move(created, "Reading/Archive/2026/New.md");
  await waitFor(async () => (await testVault.read(created)).properties.tags.join() === "done");
  await testVault.update(created, { tags: ["todo", "reference"], owner: "external" }, `${body}同步内容`);
  await waitFor(async () => (await testVault.read(created)).properties.tags.join() === "reference,done");
  assert.deepEqual(await testVault.read(created), {
    properties: { tags: ["reference", "done"], owner: "external" }, markdown: `${body}同步内容`,
  });
  assert.equal(plugin.info(created).state.id, "second");
  assert.equal(plugin.info(unbound).kind, "unmarked");
  assert.deepEqual((await testVault.read(untouched)).properties.tags, ["todo", "done"]);
  assert.deepEqual((await testVault.read(unbound)).properties.tags, ["done"]);
  const writes = testVault.writes();
  await pause(300);
  assert.equal(testVault.writes(), writes, "Plugin writes must settle without repeatedly rewriting the note");

  testVault.stop();
  await testVault.update(created, { tags: ["todo", "reference"] });
  await testVault.start();
  await waitFor(async () => (await testVault.read(created)).properties.tags.join() === "reference,done");
});

test("workspace moves first, leaves collisions intact and retries a failed tag write", async (context) => {
  const testVault = await host(context, {
    states: [binding("first", "Inbox", "todo"), binding("second", "Archive", "done"), binding("third", "", "later")],
  });
  await testVault.createFolder("Inbox");
  await testVault.createFolder("Archive");
  const plugin = await testVault.start();
  const sample = await testVault.createNote("Inbox/Example.md", { tags: ["todo", "topic"] });
  const blocked = await testVault.createNote("Inbox/Collision.md", { tags: ["todo"] });
  await testVault.createNote("Archive/Collision.md", { tags: ["done"] });
  await waitFor(() => testVault.attempts.has(blocked) && !plugin.busy.has(blocked));
  await plugin.setStatus(blocked, "second");
  assert.equal(blocked.path, "Inbox/Collision.md");
  assert.deepEqual((await testVault.read(blocked)).properties.tags, ["todo"]);
  assert.ok(testVault.notices.some((text) => text.includes("already exists")));
  await plugin.setStatus(blocked, "third");
  assert.equal(blocked.path, "Inbox/Collision.md");

  await waitFor(() => testVault.attempts.has(sample) && !plugin.busy.has(sample));
  testVault.failures.set(sample, 1);
  await plugin.setStatus(sample, "second");
  assert.equal(sample.path, "Archive/Example.md");
  assert.equal(plugin.info(sample).state.id, "second");
  assert.deepEqual((await testVault.read(sample)).properties.tags, ["todo", "topic"]);
  await waitFor(async () => (await testVault.read(sample)).properties.tags.join() === "topic,done");
  const invalid = await testVault.createNote("Archive/Malformed.md", { tags: { topic: true } });
  await waitFor(() => testVault.notices.some((text) => text.includes("Archive/Malformed.md")));
  assert.deepEqual((await testVault.read(invalid)).properties.tags, { topic: true });

  const failing = await testVault.createNote("Archive/Failed.md", { tags: ["todo"] });
  testVault.failures.set(failing, 10);
  await waitFor(() => testVault.notices.some((text) => text.includes("Archive/Failed.md")));
  assert.equal(testVault.attempts.get(failing), 4);
  assert.deepEqual((await testVault.read(failing)).properties.tags, ["todo"]);
  testVault.failures.delete(failing);
  await testVault.update(failing, { tags: ["todo", "fixed"] });
  await waitFor(async () => (await testVault.read(failing)).properties.tags.join() === "fixed,done");
});

test("duplicate bindings stay out of the workspace and do not write notes", async (context) => {
  const duplicate = await host(context, {
    states: [binding("first", "Library", "todo"), binding("second", "Library", "done")],
  });
  await duplicate.createFolder("Library");
  const sample = await duplicate.createNote("Library/Shared.md", { tags: ["topic", "done"] });
  const existing = await duplicate.start();
  assert.equal(existing.info(sample).kind, "unmarked");
  assert.equal(existing.groups().has("unmarked"), false);
  assert.equal([...existing.groups().values()].flat().length, 0);
  assert.equal(existing.groups().has("conflict"), false);
  assert.equal(existing.needsWorkflowSetup(), true);
  await duplicate.update(sample, { tags: ["topic"] });
  await pause(150);
  assert.deepEqual((await duplicate.read(sample)).properties.tags, ["topic"]);
  assert.equal(duplicate.writes(), 0);
});

test("missing folders keep first-use setup visible even when settings claim initialization", async (context) => {
  const testVault = await host(context, {
    workflowInitialized: true,
    states: [binding("first", "Missing", "todo")],
  });
  const plugin = await testVault.start();
  assert.equal(plugin.needsWorkflowSetup(), true);
});

test("first use stays quiet until Settings initializes, then syncs YAML and persists added folders on restart", async (context) => {
  const testVault = await host(context, null, "zh");
  const root = "ReadFlow_阅读工作流";
  await testVault.createFolder(root);
  await testVault.createFolder(`${root}/01_待读`);
  const sample = await testVault.createNote(`${root}/01_待读/Example.md`, { tags: ["topic", "readflow_归档"] });
  const plugin = await testVault.start();
  assert.equal(plugin.needsWorkflowSetup(), true);
  assert.equal(testVault.notices.length, 0);
  assert.equal(plugin.settings.states[0].tag, "ReadFlow_待读");
  assert.equal(plugin.settings.states[0].folder, "");
  assert.equal(testVault.writes(), 0);
  await plugin.initializeFolders();
  assert.equal(plugin.needsWorkflowSetup(), false);
  await waitFor(async () => (await testVault.read(sample)).properties.tags.join() === "topic,ReadFlow_待读");
  await plugin.updateSettings(async (settings) => ({
    ...settings,
    states: [...settings.states, await plugin.addStateFolder(binding("later", "", "later"), settings)],
  }));
  testVault.stop();
  const reopened = await testVault.start();
  assert.equal(reopened.needsWorkflowSetup(), false);
  assert.equal(reopened.settings.states.at(-1).folder, `${root}/04_later`);
  assert.equal((await testVault.read(sample)).markdown, body);
});

test("legacy YAML tags and paths survive migration and restart in another interface language", async (context) => {
  const testVault = await host(context, { legacyDefaultsMigrated: true, prefix: "readflow", prefixEnabled: false, states: [
    { ...binding("todo", "Old", "reading/to-read"), label: "", tagCustom: true, labelCustom: true },
    { ...binding("doing", "", "my_current"), label: "细读", tagCustom: true, labelCustom: true },
  ] }, "zh-CN");
  const plugin = await testVault.start();
  assert.equal(plugin.settings.states[0].label, "");
  assert.equal(plugin.settings.states[0].tag, "reading/to-read");
  assert.equal(plugin.settings.states[0].folder, "Old");
  assert.equal(plugin.settings.states[1].tag, "my_current");
  assert.equal(plugin.settings.states[1].label, "细读");
  assert.equal(testVault.data().activeRegionId, plugin.settings.activeRegionId);
  assert.equal(testVault.data().regions.length, 1);
  assert.equal(testVault.data().regions[0].name, "阅读");
  assert.equal(testVault.data().regions[0].prefix, "readflow");
  assert.equal(testVault.data().regions[0].prefixEnabled, false);
  testVault.stop();
  const reloaded = await testVault.start();
  assert.equal(reloaded.settings.states[0].tag, "reading/to-read");
  assert.equal(testVault.writes(), 0);
  assert.deepEqual(testVault.notices, []);
});

test("changing the prefix replaces the old status tag and keeps unrelated tags and properties", async (context) => {
  const testVault = await host(context, {
    states: [binding("first", "Inbox", "ReadFlow_待读"), binding("second", "Archive", "ReadFlow_归档")],
  });
  await testVault.createFolder("Inbox");
  await testVault.createFolder("Archive");
  const sample = await testVault.createNote("Inbox/Example.md", {
    tags: ["topic", "ReadFlow_待读", "ReadFlow_归档"], owner: "reader", rating: 5,
  });
  const plugin = await testVault.start();
  await waitFor(async () => (await testVault.read(sample)).properties.tags.join() === "topic,ReadFlow_待读");
  await plugin.updateSettings((settings) => ({
    ...settings,
    prefix: "Books",
    states: settings.states.map((state) => ({ ...state, tag: state.tag.replace("ReadFlow", "Books") })),
  }));
  await waitFor(async () => (await testVault.read(sample)).properties.tags.join() === "topic,Books_待读");
  assert.deepEqual(await testVault.read(sample), {
    properties: { tags: ["topic", "Books_待读"], owner: "reader", rating: 5 },
    markdown: body,
  });
});

test("moving the workflow root moves every descendant binding and keeps folder authority", async (context) => {
  const root = "ReadFlow_阅读工作流";
  const testVault = await host(context, {
    workflowFolder: root,
    workflowInitialized: true,
    states: [
      binding("first", `${root}/01_待读`, "ReadFlow_待读"),
      binding("second", `${root}/02_在读`, "ReadFlow_在读"),
      binding("third", `${root}/03_归档`, "ReadFlow_归档"),
    ],
  });
  for (const folder of [root, `${root}/01_待读`, `${root}/02_在读`, `${root}/03_归档`]) {
    await testVault.createFolder(folder);
  }
  await testVault.createFolder("Archive");
  const sample = await testVault.createNote(`${root}/01_待读/Example.md`, { tags: ["topic", "ReadFlow_归档"] });
  const plugin = await testVault.start();
  await waitFor(async () => (await testVault.read(sample)).properties.tags.join() === "topic,ReadFlow_待读");
  const destination = `Archive/${root}`;
  await testVault.moveFolder(root, destination);
  await waitFor(() => plugin.settings.workflowFolder === destination);
  assert.equal(plugin.settings.workflowFolder, destination);
  assert.equal(plugin.settings.states.map(({ folder }) => folder).join("|"),
    [`${destination}/01_待读`, `${destination}/02_在读`, `${destination}/03_归档`].join("|"));
  assert.equal(plugin.info(sample).state.id, "first");
  assert.equal(sample.path, `${destination}/01_待读/Example.md`);
  assert.deepEqual((await testVault.read(sample)).properties.tags, ["topic", "ReadFlow_待读"]);
  const added = await plugin.addStateFolder(binding("later", "", "ReadFlow_搁置"), plugin.settings);
  assert.equal(added.folder, `${destination}/04_later`);
});

const multiRegionInitial = () => ({
  regions: [
    { id: "archive", name: "Archive", workflowFolder: "ArchiveFlow", states: [
      binding("todo", "ArchiveFlow/Inbox", "todo"), binding("done", "ArchiveFlow/Done", "done")],
      includeFolders: [], retiredTags: [], workflowInitialized: true },
    { id: "books", name: "Books", workflowFolder: "BooksFlow", states: [
      binding("todo", "BooksFlow/Inbox", "todo"), binding("done", "BooksFlow/Done", "done")],
      includeFolders: [], retiredTags: [], workflowInitialized: true },
  ],
  activeRegionId: "archive", states: [binding("todo", "ArchiveFlow/Inbox", "todo"), binding("done", "ArchiveFlow/Done", "done")],
  workflowFolder: "ArchiveFlow", workflowInitialized: true,
});

test("the active second region scans only its own folders", async (context) => {
  const vault = await host(context, multiRegionInitial());
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const archiveNote = await vault.createNote("ArchiveFlow/Inbox/A.md", { tags: ["todo"] });
  const bookNote = await vault.createNote("BooksFlow/Inbox/B.md", { tags: ["todo"] });
  const plugin = await vault.start();
  assert.equal(plugin.switchRegion("books"), true);
  await waitFor(async () => (await vault.read(bookNote)).properties.tags.join() === "todo");
  assert.deepEqual((await vault.read(archiveNote)).properties.tags, ["todo"]);
  assert.equal(plugin.info(archiveNote).kind, "unmarked");
  assert.equal(plugin.info(bookNote).state.id, "todo");
});

test("opening notes follows the most specific scope without changing the settings tab", async (context) => {
  const settings = multiRegionInitial();
  settings.regions[0].includeFolders = ["Shared"];
  settings.regions[1].includeFolders = ["Shared/Books"];
  settings.regions[1].states[0].folder = "Shared/Books/Inbox";
  const vault = await host(context, settings);
  await vault.createFolder("Shared/Books/Inbox");
  await vault.createFolder("Outside");
  const article = await vault.createNote("Shared/Article.md", {});
  const book = await vault.createNote("Shared/Books/Inbox/Book.md", { tags: ["todo"] });
  const outsider = await vault.createNote("Outside/Note.md", {});
  const plugin = await vault.start();
  vault.open(book);
  assert.equal(plugin.panelRegionId, "books");
  assert.equal(plugin.settings.activeRegionId, "archive");
  assert.equal(plugin.groups().get("state:todo")?.[0], book);
  plugin.switchPanelRegion("archive");
  vault.open(book);
  assert.equal(plugin.panelRegionId, "archive");
  vault.open(outsider);
  vault.open(null);
  assert.equal(plugin.panelRegionId, "archive");
  vault.open(book);
  assert.equal(plugin.panelRegionId, "books");
  vault.open(article);
  assert.equal(plugin.panelRegionId, "archive");
  assert.equal(vault.writes(), 0);
});

test("switching regions changes only the active snapshot and pending queue", async (context) => {
  const vault = await host(context, multiRegionInitial());
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const sample = await vault.createNote("ArchiveFlow/Inbox/Switch.md", { tags: ["todo"] });
  const plugin = await vault.start();
  await waitFor(() => vault.attempts.has(sample) && !plugin.busy.has(sample));
  const before = await vault.read(sample);
  assert.equal(plugin.switchRegion("books"), true);
  assert.equal(plugin.settings.activeRegionId, "books");
  assert.equal(plugin.settings.states[0].folder, "BooksFlow/Inbox");
  assert.equal(plugin.syncQueue.size, 0);
  await plugin.setStatus(sample, "done");
  assert.equal(vault.renames(), 0);
  assert.equal(sample.path, "ArchiveFlow/Inbox/Switch.md");
  await waitFor(() => vault.data().activeRegionId === "books");
  assert.equal(vault.data().activeRegionId, "books");
  assert.deepEqual(vault.data().regions.map((region) => region.retiredTags), [[], []]);
  await pause(200);
  assert.deepEqual(await vault.read(sample), before);
  assert.equal(sample.path, "ArchiveFlow/Inbox/Switch.md");
});

test("a known disabled original plugin lets the local package write normally", async (context) => {
  const enabledPlugins = new Set(["reading-workflow-multi"]);
  const vault = await host(context, multiRegionInitial(), undefined, {
    pluginId: "reading-workflow-multi",
    plugins: { enabledPlugins },
  });
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done"]) await vault.createFolder(folder);
  const sample = await vault.createNote("ArchiveFlow/Inbox/Writable.md", { tags: ["TODO"] });
  const plugin = await vault.start();
  assert.equal(plugin.readOnly, false);
  await waitFor(() => vault.attempts.has(sample));
  assert.ok(vault.writes() > 0);
});

test("deleting the active region switches the mirror without transferring retired tags", async (context) => {
  const vault = await host(context, multiRegionInitial());
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const plugin = await vault.start();
  await plugin.updateSettings((current) => ({
    ...current,
    regions: current.regions.filter((region) => region.id !== "archive"),
    activeRegionId: "books",
  }));
  assert.equal(plugin.settings.activeRegionId, "books");
  assert.equal(plugin.settings.states[0].folder, "BooksFlow/Inbox");
  assert.equal(plugin.settings.workflowFolder, "BooksFlow");
  assert.deepEqual([...plugin.settings.retiredTags], []);
  assert.deepEqual([...vault.data().regions[0].retiredTags], []);
});

test("a delayed sync from the previous region is discarded after switching", async (context) => {
  const vault = await host(context, multiRegionInitial());
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const sample = await vault.createNote("ArchiveFlow/Done/Delayed.md", { tags: ["done", "old"] });
  const plugin = await vault.start();
  await plugin.updateSettings((settings) => ({ ...settings, sleep: undefined }));
  plugin.syncQueue.set(sample, { attempt: 0, due: Date.now() + 80, regionId: "archive" });
  plugin.scheduleSync();
  assert.equal(plugin.switchRegion("books"), true);
  const before = await vault.read(sample);
  await pause(250);
  assert.deepEqual(await vault.read(sample), before);
});

test("local dual-open original plugin keeps local package read-only and does not write notes", async (context) => {
  const enabledPlugins = new Map([["reading-workflow", { manifest: { id: "reading-workflow" } }]]);
  const vault = await host(context, multiRegionInitial(), undefined, {
    pluginId: "reading-workflow-multi",
    plugins: { enabledPlugins, getPlugin: (id) => enabledPlugins.get(id) },
  });
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const sample = await vault.createNote("ArchiveFlow/Inbox/Locked.md", { tags: ["todo"] });
  const foldersCreatedDuringSetup = vault.createdFolders();
  const plugin = await vault.start();
  assert.equal(plugin.readOnly, true);
  await pause(250);
  assert.equal(vault.attempts.size, 0);
  assert.equal(vault.writes(), 0);
  const before = await vault.read(sample);
  await plugin.setStatus(sample, "done");
  plugin.confirmDelete(sample);
  assert.equal(plugin.switchRegion("books"), true);
  await pause(250);
  assert.deepEqual(await vault.read(sample), before);
  assert.equal(vault.writes(), 0);
  assert.equal(vault.renames(), 0);
  assert.equal(vault.trashCalls(), 0);
  assert.equal(vault.createdFolders(), foldersCreatedDuringSetup);
});

test("unknown host plugin state fails closed for the local package", async (context) => {
  const vault = await host(context, multiRegionInitial(), undefined, { pluginId: "reading-workflow-multi" });
  await vault.createFolder("ArchiveFlow/Inbox");
  const sample = await vault.createNote("ArchiveFlow/Inbox/Unknown.md", { tags: ["todo"] });
  const plugin = await vault.start();
  assert.equal(plugin.readOnly, true);
  await pause(150);
  assert.equal(vault.attempts.size, 0);
  const before = await vault.read(sample);
  await plugin.setStatus(sample, "done");
  assert.deepEqual(await vault.read(sample), before);
});

test("both plugins share notes but keep commands, views and active settings independent", async (context) => {
  const enabledPlugins = new Set(["reading-workflow", "reading-workflow-multi"]);
  const vault = await host(context, multiRegionInitial(), undefined, { plugins: { enabledPlugins } });
  for (const folder of ["ArchiveFlow/Inbox", "ArchiveFlow/Done", "BooksFlow/Inbox", "BooksFlow/Done"]) {
    await vault.createFolder(folder);
  }
  const sample = await vault.createNote("ArchiveFlow/Inbox/Shared.md", { tags: ["todo"] });
  const original = await vault.start();
  const local = await vault.start("reading-workflow-multi", multiRegionInitial());
  assert.equal(local.settings.activeRegionId, local.settings.regions[0].id);
  assert.equal(local.readOnly, true);
  assert.equal(original.readOnly, false);
  assert.deepEqual([...vault.viewIds], ["reading-workflow-panel", "reading-workflow-multi-panel"]);
  for (const id of ["reading-workflow", "reading-workflow-multi"]) {
    for (const command of ["open-panel", "choose-state", "switch-region"]) {
      assert.ok(vault.commandIds.has(`${id}:${command}`));
    }
  }
  const originalData = structuredClone(vault.data());
  assert.equal(local.switchRegion(local.settings.regions[1].id), true);
  await waitFor(() => vault.data("reading-workflow-multi")?.activeRegionId === local.settings.activeRegionId);
  assert.deepEqual(vault.data(), originalData);
  await original.setStatus(sample, "done");
  await waitFor(async () => (await vault.read(sample)).properties.tags.includes("done"));
  assert.equal(sample.path, "ArchiveFlow/Done/Shared.md");
});

test("enabling the original blocks queued local writes even before a workspace event", async (context) => {
  const enabledPlugins = new Set(["reading-workflow-multi"]);
  const vault = await host(context, multiRegionInitial(), undefined, {
    pluginId: "reading-workflow-multi", plugins: { enabledPlugins },
  });
  await vault.createFolder("ArchiveFlow/Inbox");
  const local = await vault.start();
  const sample = await vault.createNote("ArchiveFlow/Inbox/Dynamic.md", { tags: ["old"] });
  enabledPlugins.add("reading-workflow");
  assert.equal(local.readOnly, true);
  await pause(150);
  assert.equal(vault.attempts.has(sample), false);
  await local.initializeFolders();
  assert.equal(vault.createdFolders(), 1);
  enabledPlugins.delete("reading-workflow");
  await vault.update(sample, { tags: ["old"] });
  await waitFor(async () => (await vault.read(sample)).properties.tags.includes("todo"));
});

test("fresh installs leave paths blank across reload and create folders only on initialization", async (context) => {
  const vault = await host(context, undefined, undefined, {
    pluginId: "reading-workflow-multi", plugins: { enabledPlugins: new Set(["reading-workflow-multi"]) },
  });
  let plugin = await vault.start();
  assert.equal(plugin.settings.regions.length, 1);
  assert.equal(plugin.settings.workflowFolder, "");
  assert.equal(plugin.settings.includeFolders.length, 0);
  assert.ok(plugin.settings.states.every(({ folder }) => folder === ""));
  assert.equal(vault.createdFolders(), 0);
  await plugin.updateSettings((current) => ({ ...current, showStatusBar: false }));
  vault.stop();
  plugin = await vault.start();
  assert.equal(plugin.settings.regions.length, 1);
  assert.equal(plugin.settings.workflowFolder, "");
  assert.ok(plugin.settings.states.every(({ folder }) => folder === ""));
  await plugin.initializeFolders();
  assert.ok(plugin.settings.states.every(({ folder }) => folder.startsWith(`${plugin.settings.workflowFolder}/`)));
  assert.equal(plugin.settings.workflowInitialized, true);
  assert.equal(vault.createdFolders(), 4);
});
