import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addWorkflowFolder, archiveTarget, cleanFolder, cleanPrefix, cleanTag, defaultSettings, duplicateFolder, folderStatus, initializeWorkflow, inScope, interfaceLanguage,
  followAllRegionFolderMove, followFolderMove, isTrashEnabled, loadSettings, localizeDefaultStates, makeTag, moveArchive,
  makeRegionId, parseTags, planTagUpdate, regionById, regionSnapshot, regionsForPath, rememberReplacedTags, replaceRegion,
  authoritativeRegionForPath, scopedFolderStatus, stateLabel, syncDefaultTags, validateRegions,
  validateTagMappings, workflowRoot,
} from "../src/core";

function multiRegionSettings() {
  const settings = defaultSettings();
  const archiveRoot = "Library/Articles";
  const booksRoot = "Library/Books";
  const makeFixtureRegion = (root: string, name: string, prefix: string, suffix: string) => {
    const states = settings.states.map((state, index) => {
      const label = `${state.label}${suffix}`;
      return { ...state, label, labelCustom: Boolean(suffix), tag: makeTag(label, true, prefix),
        folder: `${root}/0${index + 1}_${label}` };
    });
    return { ...settings.regions[0], defaultName: undefined, id: makeRegionId(root), name, prefix, workflowFolder: root, states };
  };
  const archive = makeFixtureRegion(archiveRoot, "存档", "ReadFlow", "");
  const books = makeFixtureRegion(booksRoot, "读书笔记", "Books", "（书籍）");
  return { ...settings, states: archive.states, workflowFolder: archiveRoot,
    regions: [archive, books].map(({ defaultName: _defaultName, ...region }) => region), activeRegionId: archive.id };
}

test("fresh installs manage the vault and leave archiving and deletion off", () => {
  const settings = defaultSettings();
  assert.equal(inScope("Nested/Note.md", settings), true);
  assert.equal(inScope("Nested/Note.pdf", settings), false);
  assert.equal(settings.language, "auto");
  assert.equal(settings.autoMove, false);
  assert.deepEqual(settings.states.map(({ tag }) => tag), ["ReadFlow_待读", "ReadFlow_在读", "ReadFlow_归档"]);
  assert.deepEqual(settings.states.map(({ label }) => label), ["待读", "在读", "归档"]);
  assert.equal(settings.prefixEnabled, true);
  assert.equal(settings.prefix, "ReadFlow");
  assert.equal(settings.showDelete, false);
  assert.equal(settings.showStatusBar, true);
  assert.deepEqual(settings.states.map(({ defaultExpanded }) => defaultExpanded), [true, true, true]);
});

test("legacy book preset tags follow their own prefix while manual tags stay fixed", () => {
  const current = multiRegionSettings();
  const [archive, books] = current.regions;
  const oldBooks = {
    ...books, prefix: undefined, prefixEnabled: undefined,
    states: books.states.map((state, index) => ({
      ...state, tagCustom: true, ...(index === 2 ? { tag: "manual/books" } : {}),
    })),
  };
  const loaded = loadSettings({ ...current, prefix: "Articles", prefixEnabled: false,
    regions: [{ ...archive, prefix: undefined, prefixEnabled: undefined }, oldBooks], activeRegionId: books.id });
  assert.equal(loaded.prefix, "Books");
  assert.equal(loaded.prefixEnabled, true);
  assert.equal(loaded.states[0].tagCustom, false);
  const edited = { ...loaded, prefixEnabled: false, prefix: "ReadFlowTEST",
    states: syncDefaultTags(loaded, false, "ReadFlowTEST") };
  assert.equal(edited.states[0].tag, "待读（书籍）");
  assert.equal(syncDefaultTags(edited, true)[0].tag, "ReadFlowTEST_待读（书籍）");
  assert.equal(syncDefaultTags(edited, true)[2].tag, "manual/books");
  const saved = replaceRegion(edited, books.id, edited);
  assert.equal(saved.result, "ok");
  if (saved.result !== "ok") return;
  const reloaded = loadSettings(saved.settings);
  assert.equal(regionSnapshot(reloaded, archive.id)?.prefix, "Articles");
  assert.equal(regionSnapshot(reloaded, archive.id)?.prefixEnabled, false);
  assert.equal(regionSnapshot(reloaded, books.id)?.prefix, "ReadFlowTEST");
  assert.equal(regionSnapshot(reloaded, books.id)?.prefixEnabled, false);
});

test("selected folders include descendants and exclude all other paths", () => {
  const settings = { ...defaultSettings(), includeFolders: ["Reading", "Notes/Reference"] };
  assert.equal(inScope("Reading/2026/Note.md", settings), true);
  assert.equal(inScope("Notes/Reference/Book.MD", settings), true);
  assert.equal(inScope("Reading/2026/Note.pdf", settings), false);
  assert.equal(inScope("Readings/Note.md", settings), false);
  assert.equal(inScope("Elsewhere.md", settings), false);
});

test("old tag and exclusion filters are ignored while selected folders are retained", () => {
  const settings = loadSettings({ includeFolders: ["Reading", "Reading/"], includeTags: ["books"], excludeFolders: ["Reading/Private"] });
  assert.deepEqual(settings.includeFolders, ["Reading"]);
  assert.equal(inScope("Reading/Private/Note.md", settings), true);
  assert.equal(inScope("Note.md", settings), false);
  assert.equal(inScope("Private/Note.md", loadSettings({ includeTags: ["books"], excludeFolders: ["Private"] })), true);
});

test("auto follows Simplified Chinese locales and falls back to English for other locales", () => {
  for (const locale of ["zh", "zh-CN", "zh-Hans", "zh-Hans-CN"]) assert.equal(interfaceLanguage("auto", locale), "zh", locale);
  for (const locale of ["en", "en-GB", "fr", "ja", "zh-TW", "zh-HK", "zh-Hant", "zh-Hant-CN", ""]) {
    assert.equal(interfaceLanguage("auto", locale), "en", locale);
  }
  assert.equal(interfaceLanguage("zh", "ja"), "zh");
  assert.equal(interfaceLanguage("en", "zh-CN"), "en");
});

test("recognizes configured status tags case-insensitively during YAML cleanup", () => {
  const { states } = defaultSettings();
  states[0].tag = "reading/待读";
  assert.deepEqual(planTagUpdate(["#READING/待读", "readflow_归档", "待读", "0-待处理"], states[0], states),
    { result: "write", tags: ["待读", "0-待处理", "reading/待读"] });
});

test("display names are independent of tag matching and writes", () => {
  const { states } = loadSettings({ states: [{ id: "todo", tag: "reading-to-read", label: " To read " }] });
  const [state] = states;
  assert.equal(stateLabel(state), "To read");
  assert.equal(stateLabel({ ...state, label: "  " }), "reading-to-read");
  assert.deepEqual(planTagUpdate(["To read"], state, states), { result: "write", tags: ["To read", "reading-to-read"] });
  assert.deepEqual(planTagUpdate([], state, states), { result: "write", tags: ["reading-to-read"] });
});

test("default labels and tags localize without overwriting custom values", () => {
  const english = defaultSettings("en");
  assert.deepEqual(english.states.map(({ tag }) => tag), ["ReadFlow_to_read", "ReadFlow_reading", "ReadFlow_archived"]);
  assert.deepEqual(english.states.map(({ label }) => label), ["To Read", "Reading", "Archived"]);
  const localized = localizeDefaultStates(defaultSettings("zh"), "en");
  assert.deepEqual(localized.map(({ tag }) => tag), ["ReadFlow_to_read", "ReadFlow_reading", "ReadFlow_archived"]);
  const custom = defaultSettings("zh");
  custom.states[0].label = "稍后读";
  custom.states[0].labelCustom = true;
  custom.states[1].tag = "my-reading";
  custom.states[1].tagCustom = true;
  const kept = localizeDefaultStates(custom, "en");
  assert.equal(kept[0].label, "稍后读");
  assert.equal(kept[0].tag, "ReadFlow_稍后读");
  assert.equal(kept[1].tag, "my-reading");
  const priorEnglishDefaults = loadSettings({ states: [
    { id: "todo", tag: "readflow_to_read", label: "To Read" },
    { id: "doing", tag: "readflow_reading", label: "Reading" },
    { id: "done", tag: "readflow_finished", label: "Finished" },
  ] });
  assert.deepEqual(localizeDefaultStates(priorEnglishDefaults, "en").map(({ label, tag }) => [label, tag]), [
    ["To Read", "ReadFlow_to_read"], ["Reading", "ReadFlow_reading"], ["Archived", "ReadFlow_archived"],
  ]);
});

test("tag prefixes join with underscores, can be disabled, and sync only default tags", () => {
  assert.equal(makeTag("To Read", true, "readflow"), "readflow_to_read");
  assert.equal(makeTag("待读", true, "readflow"), "readflow_待读");
  assert.equal(makeTag("To Read", false, "readflow"), "to_read");
  assert.equal(makeTag(" # 待读 ", true, "books"), "books_待读");
  assert.equal(makeTag("   ", true, "readflow"), "");
  const settings = defaultSettings("zh");
  settings.states[1].tag = "custom-tag";
  settings.states[1].tagCustom = true;
  const changed = syncDefaultTags(settings, true, "books");
  assert.deepEqual(changed.map(({ tag }) => tag), ["books_待读", "custom-tag", "books_归档"]);
  const bare = syncDefaultTags({ ...settings, prefixEnabled: false });
  assert.deepEqual(bare.map(({ tag }) => tag), ["待读", "custom-tag", "归档"]);
});

test("changing a prefix or tag retires the old status tag so notes keep only the replacement", () => {
  const settings = defaultSettings("zh");
  const next = {
    ...settings,
    prefix: "Books",
    states: syncDefaultTags(settings, true, "Books"),
  };
  const remembered = rememberReplacedTags(settings, next);
  assert.deepEqual(remembered.retiredTags.sort(), ["readflow_归档", "readflow_待读", "readflow_在读"].sort());
  assert.deepEqual(planTagUpdate(["topic", "ReadFlow_待读", "ReadFlow_在读", "unrelated"], remembered.states[0], remembered.states, remembered.retiredTags),
    { result: "write", tags: ["topic", "unrelated", "Books_待读"] });

  const renamed = rememberReplacedTags(remembered, {
    ...remembered,
    states: remembered.states.map((state, index) => index === 0 ? { ...state, tag: "my/todo", tagCustom: true } : state),
  });
  assert.ok(renamed.retiredTags.includes("books_待读"));
  assert.deepEqual(planTagUpdate(["topic", "Books_待读"], renamed.states[0], renamed.states, renamed.retiredTags),
    { result: "write", tags: ["topic", "my/todo"] });
});

test("removing or replacing a state retires every old tag that is no longer active", () => {
  const settings = defaultSettings("zh");
  const removed = rememberReplacedTags(settings, {
    ...settings,
    states: settings.states.filter(({ id }) => id !== "doing"),
  });
  assert.ok(removed.retiredTags.includes("readflow_在读"));
  assert.deepEqual(removed.states.map(({ id }) => id), ["todo", "done"]);
  const reset = rememberReplacedTags(settings, {
    ...settings,
    states: [{ ...settings.states[0], id: "custom", tag: "custom/待读" }],
  });
  assert.ok(reset.retiredTags.includes("readflow_待读"));
  assert.ok(reset.retiredTags.includes("readflow_在读"));
  assert.ok(reset.retiredTags.includes("readflow_归档"));
});

test("moving the workflow root or a child folder keeps every descendant binding in sync", () => {
  const settings = defaultSettings("zh");
  settings.workflowFolder = workflowRoot;
  settings.includeFolders = [workflowRoot, "Elsewhere"];
  settings.states[0].folder = `${workflowRoot}/01_待读`;
  settings.states[1].folder = `${workflowRoot}/02_在读`;
  settings.states[2].folder = `${workflowRoot}/03_归档`;
  const movedRoot = followFolderMove(settings, workflowRoot, "Archive/ReadFlow_阅读工作流");
  assert.equal(movedRoot.workflowFolder, "Archive/ReadFlow_阅读工作流");
  assert.deepEqual(movedRoot.includeFolders, ["Archive/ReadFlow_阅读工作流", "Elsewhere"]);
  assert.deepEqual(movedRoot.states.map(({ folder }) => folder), [
    "Archive/ReadFlow_阅读工作流/01_待读",
    "Archive/ReadFlow_阅读工作流/02_在读",
    "Archive/ReadFlow_阅读工作流/03_归档",
  ]);
  const movedChild = followFolderMove(movedRoot, "Archive/ReadFlow_阅读工作流/02_在读", "Archive/ReadFlow_阅读工作流/02_精读");
  assert.equal(movedChild.workflowFolder, "Archive/ReadFlow_阅读工作流");
  assert.equal(movedChild.states[1].folder, "Archive/ReadFlow_阅读工作流/02_精读");
  assert.equal(followFolderMove(settings, "Unrelated", "Other"), settings);
});

test("renaming a default label keeps its tag in sync until the tag is edited manually", () => {
  const settings = defaultSettings("zh");
  settings.states[0] = { ...settings.states[0], label: "稍后读" };
  assert.deepEqual(syncDefaultTags(settings).map(({ tag }) => tag),
    ["ReadFlow_稍后读", "ReadFlow_在读", "ReadFlow_归档"]);
  settings.states[0] = { ...settings.states[0], tag: "mine/稍后", tagCustom: true };
  assert.equal(syncDefaultTags(settings, true, "books")[0].tag, "mine/稍后");
  settings.regions[0].states[0] = settings.states[0];
  const migrated = loadSettings({ ...settings, prefix: "readflow" });
  assert.equal(migrated.prefix, "ReadFlow");
  assert.equal(localizeDefaultStates(migrated, "zh")[0].tag, "mine/稍后");
});

test("tag mappings reject duplicates and prefix validation rejects invalid prefixes", () => {
  const { states } = defaultSettings();
  assert.equal(validateTagMappings(states), null);
  assert.equal(validateTagMappings([states[0], { ...states[1], tag: states[0].tag }]), "duplicateTag");
  assert.equal(validateTagMappings([{ ...states[0], tag: "111" }]), "badTag");
  assert.equal(validateTagMappings([{ ...states[0], tag: "a b" }]), "badTag");
  for (const prefix of ["", "read flow", "#readflow", "123", "１２３", "a/b"]) assert.equal(cleanPrefix(prefix), null, prefix);
  for (const prefix of ["readflow", "阅读_2026", "read-flow"]) assert.equal(cleanPrefix(prefix), prefix);
});

test("initialization replaces bindings, reuses folders, adds missing children and preserves the scan scope", async () => {
  const operations = (existing: string[], failAt?: string) => {
    const folders = new Set(existing);
    return {
      folders,
      exists: async (path: string) => folders.has(path),
      isFolder: (path: string) => folders.has(path),
      createFolder: async (path: string) => {
        if (path === failAt) throw new Error("permission denied");
        folders.add(path);
      },
    };
  };
  const settings = defaultSettings();
  const activeRoot = workflowRoot;
  const expected = ["01_待读", "02_在读", "03_归档"].map((name) => `${activeRoot}/${name}`);
  const folders = operations([activeRoot, expected[0]]);
  settings.states[0].folder = "Custom";
  settings.includeFolders = ["Custom"];
  assert.equal((await addWorkflowFolder(settings.states[0], settings, folders)).folder, "Custom");
  const created = await initializeWorkflow(settings, folders);
  assert.deepEqual(created.states.map(({ folder }) => folder), expected);
  assert.deepEqual(created.includeFolders, ["Custom", activeRoot]);
  assert.deepEqual([...folders.folders], [activeRoot, ...expected]);
  assert.equal(settings.states[0].folder, "Custom");
  assert.deepEqual(await initializeWorkflow(created, {
    ...folders, createFolder: async () => assert.fail("A preexisting folder must be reused"),
  }), created);
  const extra = { ...settings.states[0], id: "custom", tag: "mine" };
  assert.equal((await addWorkflowFolder(extra, created, folders)).folder, `${activeRoot}/04_待读`);
  await assert.rejects(initializeWorkflow(settings, operations([], expected[1])), /permission denied/);
  assert.equal(settings.workflowInitialized, false);
  const english = await initializeWorkflow(defaultSettings("en"), operations([]), "en");
  const englishRoot = workflowRoot;
  assert.deepEqual(english.states.map(({ folder }) => folder), ["01_To Read", "02_Reading", "03_Archived"].map((name) => `${englishRoot}/${name}`));
  assert.deepEqual(english.includeFolders, []);
  const customized = { ...created, prefix: "Books", prefixEnabled: false, states: [extra, ...created.states].reverse() };
  const reset = await initializeWorkflow(customized, folders);
  assert.deepEqual(reset, created);
  assert.equal(folders.folders.has(`${activeRoot}/04_待读`), true);
});

test("beta.5 defaults localize while unflagged custom tags and explicit empty labels survive", () => {
  const legacy = loadSettings({ states: [
    { id: "todo", tag: "待读", label: "待读" },
    { id: "doing", tag: "my-reading", label: "" },
  ] });
  const english = localizeDefaultStates(legacy, "en");
  assert.deepEqual(english.map(({ tag, label }) => [tag, label]), [["ReadFlow_to_read", "To Read"], ["my-reading", ""]]);
  const settings = defaultSettings("en");
  settings.states[0] = { ...settings.states[0], label: "Read Later", tag: "ReadFlow_read_later", labelCustom: true };
  settings.regions[0].states[0] = settings.states[0];
  assert.equal(syncDefaultTags(loadSettings(settings), false)[0].tag, "read_later");
});

test("switching a conflicted note to the fourth state removes current state tags only", () => {
  const { states } = defaultSettings();
  const target = { ...states[0], id: "custom", tag: "reading/精读" };
  states.push(target);
  const value = ["Other", "readflow_在读", "#Topic/Book", "readflow_归档", "0-处理中", "Other"];
  assert.deepEqual(planTagUpdate(value, target, states), {
    result: "write",
    tags: ["Other", "#Topic/Book", "0-处理中", "Other", "reading/精读"],
  });
  assert.deepEqual(value, ["Other", "readflow_在读", "#Topic/Book", "readflow_归档", "0-处理中", "Other"]);
});

test("YAML writes distinguish no-op, normalization, a scalar and malformed tags", () => {
  const { states } = defaultSettings();
  assert.deepEqual(planTagUpdate("ReadFlow_归档", states[2], states), { result: "same" });
  assert.deepEqual(planTagUpdate("readflow_归档", states[2], states), { result: "write", tags: ["ReadFlow_归档"] });
  assert.deepEqual(planTagUpdate(["#readflow_归档", "readflow_归档"], states[2], states),
    { result: "write", tags: ["ReadFlow_归档"] });
  assert.deepEqual(planTagUpdate(["待读", 3], states[2], states), { result: "invalid" });
  assert.deepEqual(planTagUpdate("unrelated", states[0], states),
    { result: "write", tags: ["unrelated", "ReadFlow_待读"] });
  assert.deepEqual(parseTags(null), []);
  assert.equal(parseTags({ topic: true }), null);
});

test("normalize names and reject invalid tags", () => {
  assert.equal(cleanTag(" # reading/待读 "), "reading/待读");
  for (const invalid of ["", "111", "reading//done", "#a b", "#$a"]) assert.equal(cleanTag(invalid), null);
});

test("state destination folders do not affect scanning scope", () => {
  const settings = defaultSettings();
  settings.states[1].folder = "Reading/Research";
  assert.equal(inScope("Elsewhere.md", settings), true);
  settings.includeFolders = ["Inbox"];
  settings.autoMove = true;
  assert.equal(inScope("Inbox/Note.md", settings), true);
  assert.equal(inScope("Reading/Research/Note.md", settings), false);
});

test("normalize vault-relative paths and reject absolute or traversing paths", () => {
  assert.equal(cleanFolder(" Reading\\待整理/ "), "Reading/待整理");
  assert.equal(cleanFolder(""), "");
  for (const invalid of ["/", "/Reading", "C:/Reading", "a/../b", "./a", "a//b"]) {
    assert.equal(cleanFolder(invalid), null);
  }
  assert.equal(cleanFolder("a/\u0000b"), null);
});

test("an existing archive destination is preserved without calling rename", async () => {
  const move = { result: "move", folder: "Archive", destination: "Archive/Note.md" } as const;
  assert.equal(await moveArchive(move, {
    exists: async () => true,
    isFolder: () => true,
    rename: async () => assert.fail("An existing destination must never be overwritten"),
  }), "collision");
});

test("archive transfer requires an existing directory and reports a racing collision", async () => {
  const move = { result: "move", folder: "Reading/Archive", destination: "Reading/Archive/Note.md" } as const;
  const folders = new Set<string>(["Reading/Archive"]);
  let collision = false;
  const operations = {
    exists: async (path: string) => folders.has(path) || (collision && path === move.destination),
    isFolder: (path: string) => folders.has(path),
    rename: async (path: string) => {
      assert.equal(path, move.destination);
      if (collision) throw new Error("Destination exists");
      return true;
    },
  };
  assert.equal(await moveArchive(move, operations), "moved");
  assert.equal(await moveArchive(move, { ...operations, isFolder: () => false }), "moveError");
  const racingOperations = { ...operations, rename: async (path: string) => {
    collision = true;
    return await operations.rename(path);
  } };
  assert.equal(await moveArchive(move, racingOperations), "collision");
});

test("permanent deletion and unrecognized trash modes block the panel action", () => {
  for (const value of [{}, { trashOption: "local" }, { trashOption: "system" }]) {
    assert.equal(isTrashEnabled(value), true);
  }
  for (const value of [null, { trashOption: "none" }, { trashOption: "unknown" }]) {
    assert.equal(isTrashEnabled(value), false);
  }
});

test("panel moves require a unique existing destination within scan scope", () => {
  const settings = defaultSettings();
  const [state] = settings.states;
  const research = { ...state, id: "research", tag: "精读", folder: "Research" };
  settings.states.push(research);
  const exists = (path: string) => path === "Research";
  assert.deepEqual(archiveTarget("Folder/Note.md", research, settings, () => false), { result: "invalidDestination" });
  assert.deepEqual(archiveTarget("Folder/Note.md", state, settings, exists), { result: "invalidDestination" });
  assert.deepEqual(archiveTarget("Research/Child/Note.md", research, settings, exists), { result: "alreadyThere" });
  assert.deepEqual(archiveTarget("Inbox/Note.md", research, settings, exists), {
    result: "move", folder: "Research", destination: "Research/Note.md",
  });
  settings.includeFolders = ["Inbox"];
  assert.deepEqual(archiveTarget("Inbox/Note.md", research, settings, exists), { result: "outsideDestination" });
});

test("folder authority takes the deepest valid binding, pauses duplicates and respects scope", () => {
  const settings = defaultSettings();
  const [parent, child, other] = settings.states;
  parent.folder = "Scope";
  child.folder = "Scope/Nested";
  other.folder = "Elsewhere";
  const exists = (path: string) => path !== "Elsewhere";
  assert.deepEqual(folderStatus("Scope/Nested/Deep/Note.md", settings, exists), { kind: "state", state: child });
  assert.deepEqual(folderStatus("Scope/Nestedness/Note.md", settings, exists), { kind: "state", state: parent });
  assert.equal(folderStatus("Elsewhere/Note.md", settings, exists).kind, "unmarked");
  other.folder = "Scope/Nested";
  assert.equal(duplicateFolder(settings.states, "scope/nested", other.id), true);
  assert.deepEqual(folderStatus("Scope/Nested/Note.md", settings, exists), { kind: "unmarked" });
  settings.includeFolders = ["Scope/Nested"];
  assert.equal(folderStatus("Scope/Note.md", settings, exists).kind, "unmarked");
  assert.equal(folderStatus("Scope/Nested/Cover.png", settings, exists).kind, "unmarked");
});

test("migrate older main tags and folders without carrying legacy labels or aliases into the state model", () => {
  const settings = loadSettings({
    language: "zh",
    labels: { doing: "  Working  " },
    includeFolders: ["测试-待整理", 22],
    autoArchive: true,
    inboxFolder: "测试-待整理",
    archiveFolder: "测试-已归档",
    tagMappings: { todo: { main: "reading/to-read", aliases: ["0-待处理"] } },
  });
  assert.equal(settings.language, "zh");
  assert.deepEqual(settings.includeFolders, ["测试-待整理"]);
  assert.equal(settings.showStatusBar, true);
  assert.equal(settings.autoMove, true);
  assert.deepEqual(settings.states.map(({ tag }) => tag), ["reading/to-read", "ReadFlow_在读", "ReadFlow_归档"]);
  assert.deepEqual(settings.states.map(({ tagCustom }) => tagCustom), [true, false, false]);
  assert.deepEqual(settings.states.map(({ folder }) => folder), ["测试-待整理", "测试-待整理", "测试-已归档"]);
  assert.deepEqual(planTagUpdate(["0-待处理"], settings.states[0], settings.states),
    { result: "write", tags: ["0-待处理", "reading/to-read"] });
  assert.deepEqual(loadSettings(settings), settings);
});

test("custom state IDs and order survive load; corrupt states do not create duplicates or an empty list", () => {
  const { states } = defaultSettings();
  const custom = { id: "custom", tag: " # reading/精读 ", color: "violet", folder: "Notes", defaultExpanded: true };
  const settings = loadSettings({ states: [custom, ...states, null, { ...custom, id: "duplicate" }, { ...custom, tag: "other" }] });
  assert.deepEqual(settings.states.map(({ id }) => id), ["custom", "todo", "doing", "done"]);
  assert.deepEqual(settings.states[0], { ...custom, tag: "reading/精读", label: "", tagCustom: true, labelCustom: false });
  assert.deepEqual(loadSettings({ states: [{ id: "bad", tag: "" }] }).states, loadSettings(null).states);
  assert.equal(loadSettings({ states: [custom] }).states.length, 1);
  assert.equal(loadSettings({ states: [{ ...states[2], tag: "归档" }] }).states[0].tag, "归档");
});

test("fresh settings start with one localized reading region and no configured paths", () => {
  for (const [locale, name] of [["zh", "阅读"], ["en", "Reading"]] as const) {
    const settings = loadSettings(null, locale);
    assert.equal(settings.regions.length, 1);
    assert.equal(settings.regions[0].name, name);
    assert.equal(settings.activeRegionId, settings.regions[0].id);
    assert.equal(settings.workflowFolder, "");
    assert.deepEqual(defaultSettings(locale), settings);
    assert.deepEqual(loadSettings({}, locale), settings);
    assert.deepEqual(settings.includeFolders, []);
    assert.ok(settings.states.every(({ folder }) => folder === ""));
    assert.deepEqual(loadSettings(settings, locale), settings);
  }
});

test("previous multi-region presets retain their saved bindings", () => {
  const settings = multiRegionSettings();
  const [archive, books] = settings.regions;
  assert.deepEqual(settings.states.map(({ folder }) => folder), [
    "Library/Articles/01_待读", "Library/Articles/02_在读", "Library/Articles/03_归档",
  ]);
  assert.deepEqual(books.states.map(({ folder }) => folder), [
    "Library/Books/01_待读（书籍）", "Library/Books/02_在读（书籍）", "Library/Books/03_归档（书籍）",
  ]);
  assert.deepEqual(books.states.map(({ tag }) => tag), [
    "Books_待读（书籍）", "Books_在读（书籍）", "Books_归档（书籍）",
  ]);
  assert.deepEqual(loadSettings(settings), settings);
  assert.deepEqual(validateRegions(settings), []);
  assert.notEqual(archive.id, books.id);
});

test("legacy single-region settings preserve every binding and prefix in the localized first region", () => {
  const stored = {
    language: "auto",
    legacyDefaultsMigrated: true,
    prefixEnabled: false,
    prefix: "readflow",
    workflowFolder: "Custom/Library",
    includeFolders: ["Custom/Outside", "Custom/Library"],
    retiredTags: ["#Old/Old", "#Old_Old"],
    inboxFolder: "Custom/From/Inbox",
    archiveFolder: "Custom/To/Archive",
    states: [
      { id: "todo", tag: "custom/to-read", label: "Read later", folder: "Custom/From/Inbox", defaultExpanded: false, color: "slate", tagCustom: false, labelCustom: false },
      { id: "doing", tag: "custom/reading", label: "Reading now", folder: "Custom/Doing", defaultExpanded: true, color: "violet", tagCustom: true, labelCustom: true },
      { id: "done", tag: "custom/finished", label: "Filed", folder: "Custom/To/Archive", defaultExpanded: true, color: "amber", tagCustom: true, labelCustom: true },
    ],
  };
  const settings = loadSettings(stored);
  const region = regionById(settings, settings.activeRegionId!);
  assert.equal(region?.workflowFolder, "Custom/Library");
  assert.equal(settings.regions.length, 1);
  assert.equal(region?.name, "阅读");
  assert.equal(loadSettings(stored, "en").regions[0].name, "Reading");
  assert.equal(region?.prefix, "readflow");
  assert.equal(region?.prefixEnabled, false);
  assert.deepEqual(region?.states, stored.states);
  assert.deepEqual(settings.states.map(({ folder, defaultExpanded }) => [folder, defaultExpanded]), [
    ["Custom/From/Inbox", false], ["Custom/Doing", true], ["Custom/To/Archive", true],
  ]);
  assert.deepEqual(region?.retiredTags, ["old/old", "old_old"]);
  assert.deepEqual(settings.includeFolders, ["Custom/Outside", "Custom/Library"]);
  assert.equal(regionById(settings, "region_missing"), undefined);
  const repeat = loadSettings(settings);
  assert.equal(repeat.regions.length, settings.regions.length);
  assert.deepEqual(regionSnapshot(repeat, settings.activeRegionId!), regionSnapshot(settings, settings.activeRegionId!));
  const scoped = regionSnapshot(settings, settings.activeRegionId!)!;
  assert.deepEqual(scoped.states, stored.states);
});

test("legacy default root keeps the default binding and does not resurrect it into a deleted region", () => {
  const root = multiRegionSettings().regions[0];
  const stored = {
    workflowFolder: root.workflowFolder,
    inboxFolder: "Custom/From/Inbox",
    archiveFolder: "Custom/To/Archive",
    states: [{ id: "todo", tag: "reading/to-read" }, { id: "doing", tag: "reading/reading" }, { id: "done", tag: "reading/finished" }],
  };
  const settings = loadSettings(stored);
  assert.equal(regionById(settings, root.id)?.workflowFolder, root.workflowFolder);
  assert.deepEqual(settings.states.map(({ folder }) => folder), ["Custom/From/Inbox", "", "Custom/To/Archive"]);
  const books = multiRegionSettings().regions[1];
  const persisted = { ...settings, regions: [books], activeRegionId: books.id };
  const loaded = loadSettings(persisted);
  assert.equal(regionById(loaded, root.id), undefined);
  assert.equal(loaded.regions.some(({ name }) => name === "读书笔记"), true);
});

test("path ownership prefers hard root or state bindings over a broad scope and blocks true collisions", () => {
  const settings = multiRegionSettings();
  const books = settings.regions[1];
  books.includeFolders = [];
  const archive = settings.regions[0];
  archive.includeFolders = [];
  const note = "Custom/Note.md";
  assert.equal(authoritativeRegionForPath(settings, note).kind, "unmarked");
  books.includeFolders = ["Custom"];
  assert.deepEqual(authoritativeRegionForPath(settings, note), {
    kind: "scoped", regionId: books.id,
  });
  archive.states[0].folder = "Custom";
  assert.deepEqual(regionsForPath(settings, note).map(({ regionId }) => regionId), [archive.id, books.id]);
  assert.deepEqual(authoritativeRegionForPath(settings, note), {
    kind: "blocked", reason: "overlappingOwnership", regionIds: [archive.id, books.id],
  });
  assert.deepEqual(scopedFolderStatus(note, settings, books.id, () => true), {
    kind: "blocked", reason: "overlappingOwnership", regionIds: [archive.id, books.id],
  });
  archive.states[0].folder = archive.workflowFolder + "/01_待读";
  assert.equal(validateRegions(settings).length, 0);
});

test("scoped snapshots and replacement preserve settings while validating atomic region writes", () => {
  const settings = multiRegionSettings();
  const scoped = regionSnapshot(settings, settings.activeRegionId!)!;
  assert.deepEqual(scoped.states.map(({ folder }) => folder), settings.states.map(({ folder }) => folder));
  const invalid = { ...scoped, states: scoped.states.map(({ folder }) => ({ ...scoped.states[0], folder })) };
  assert.deepEqual(replaceRegion(settings, settings.activeRegionId!, invalid).result, "invalidRegion");
  const nextScoped = { ...scoped, states: scoped.states.map((state) => ({ ...state, folder: state.folder + "/Nested" })) };
  const replaced = replaceRegion(settings, settings.activeRegionId!, nextScoped);
  if (replaced.result !== "ok") assert.fail("A valid replacement should succeed");
  assert.deepEqual(replaced.settings.regions[0].states.map(({ folder }) => folder), nextScoped.states.map(({ folder }) => folder));
  assert.deepEqual(replaced.settings.states.map(({ folder }) => folder), nextScoped.states.map(({ folder }) => folder));
  assert.equal(replaced.result === "ok" && replaced.settings.regions, replaced.result === "ok" && replaced.settings.regions);
  assert.equal(replaceRegion(settings, "region_missing", scoped).result, "unknownRegion");
});

test("retired tags stay private and scoped tag cleanup never transfers labels across regions", () => {
  const settings = multiRegionSettings();
  const archive = settings.regions[0];
  const books = settings.regions[1];
  const archiveScoped = regionSnapshot(settings, archive.id)!;
  const booksScoped = regionSnapshot(settings, books.id)!;
  const archiveAsSettings = { ...settings, states: archive.states, includeFolders: archive.includeFolders, retiredTags: archive.retiredTags,
    workflowFolder: archive.workflowFolder, workflowInitialized: archive.workflowInitialized };
  const renamedArchive = rememberReplacedTags(archiveAsSettings, {
    ...archiveAsSettings,
    prefix: "Books",
    states: syncDefaultTags(archiveAsSettings, true, "Books"),
  });
  assert.ok(renamedArchive.retiredTags.includes("readflow_待读"));
  assert.equal(booksScoped.retiredTags.includes("readflow_待读"), false);
  const booksAsSettings = { ...settings, states: books.states, includeFolders: books.includeFolders, retiredTags: books.retiredTags,
    workflowFolder: books.workflowFolder, workflowInitialized: books.workflowInitialized };
  const removedBooks = rememberReplacedTags(booksAsSettings, { ...booksAsSettings, states: booksAsSettings.states.slice(1) });
  assert.ok(removedBooks.retiredTags.includes("books_待读（书籍）"));
  assert.equal(renamedArchive.retiredTags.includes("books_待读（书籍）"), false);
  const persisted = replaceRegion(settings, books.id, removedBooks);
  if (persisted.result !== "ok") assert.fail("A scoped retired-tag write should succeed");
  assert.deepEqual(persisted.settings.regions[0].retiredTags, []);
  assert.ok(persisted.settings.regions[1].retiredTags.includes("books_待读（书籍）"));
});

test("folder moves follow every region at once and reject the whole move on overlap", () => {
  const settings = multiRegionSettings();
  const moved = followAllRegionFolderMove(settings, "Library/Articles", "Archive");
  if (moved.result !== "ok") assert.fail("A non-overlapping root move should succeed");
  assert.equal(moved.settings.regions[0].workflowFolder, "Archive");
  assert.equal(moved.settings.regions[1].workflowFolder, settings.regions[1].workflowFolder);
  assert.deepEqual(moved.settings.states.map(({ folder }) => folder), moved.settings.regions[0].states.map(({ folder }) => folder));
  const partial = { ...settings, regions: [settings.regions[0], { ...settings.regions[1], workflowFolder: "Archive/Owned", states: settings.regions[1].states }] };
  assert.equal(followAllRegionFolderMove(partial, "Archive", "Moved").result, "conflict");
  assert.equal(followAllRegionFolderMove(settings, "Library/Articles", "Library/Articles/Child").result, "conflict");
  assert.deepEqual(followAllRegionFolderMove(settings, "", "Other"), { result: "conflict", reason: "invalidMove" });
});
