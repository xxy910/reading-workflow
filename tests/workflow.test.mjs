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

async function waitFor(check) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await check()) return;
    await pause(20);
  }
  assert.fail("Expected workflow condition did not settle");
}

async function host(context, initial, language) {
  const root = await mkdtemp(join(tmpdir(), "readflow-workflow-"));
  const vaultEvents = new EventEmitter();
  const metadataEvents = new EventEmitter();
  const files = new Map();
  const folders = new Map();
  const failures = new Map();
  const attempts = new Map();
  const notices = [];
  let revision = 0;
  let writes = 0;
  let plugin;
  let current;
  let layout;
  let stored = structuredClone(initial);
  class TFile {
    constructor(path) {
      this.path = path;
      this.extension = "md";
      this.stat = { mtime: ++revision };
    }
  }
  class TFolder { constructor(path) { this.path = path; } }
  class Plugin {
    constructor() { this.disposers = []; this.manifest = { id: "readflow-workflow" }; }
    async loadData() { return structuredClone(stored); }
    async saveData(settings) { stored = structuredClone(settings); }
    register(dispose) { this.disposers.push(dispose); }
    registerEvent(dispose) { if (dispose) this.register(dispose); }
    registerView() {}
    addSettingTab() {}
    addCommand(command) { return command; }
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
      on() {}, onLayoutReady(callback) { layout = callback; },
      getActiveFile: () => current, getLeavesOfType: () => [],
    },
    vault: {
      on: observe(vaultEvents), getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: lookup, adapter: { exists: async (path) => existsSync(join(root, path)) },
      createFolder, rename: move,
    },
    metadataCache: { on: observe(metadataEvents), getFileCache: () => ({}) },
    fileManager: {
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
  const stop = () => {
    plugin?.onunload();
    for (const dispose of plugin?.disposers ?? []) dispose();
  };
  context.after(async () => { stop(); await rm(root, { recursive: true, force: true }); });
  return {
    createFolder, createNote, move, moveFolder, update, read, stop, notices, failures, attempts, writes: () => writes,
    async start() {
      plugin = new module.exports.default();
      plugin.app = app;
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

test("legacy English defaults migrate on Chinese startup without replacing custom values or bindings", async (context) => {
  const testVault = await host(context, { states: [
    { ...binding("todo", "Old", "reading/to-read"), label: "", tagCustom: true, labelCustom: true },
    { ...binding("doing", "", "my_current"), label: "细读", tagCustom: true, labelCustom: true },
  ] }, "zh-CN");
  const plugin = await testVault.start();
  assert.equal(plugin.settings.states[0].label, "待读");
  assert.equal(plugin.settings.states[0].tag, "ReadFlow_待读");
  assert.equal(plugin.settings.states[0].folder, "Old");
  assert.equal(plugin.settings.states[1].tag, "my_current");
  assert.equal(plugin.settings.states[1].label, "细读");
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
