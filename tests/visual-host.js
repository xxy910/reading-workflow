const addElement = function (tag, options = {}) {
  const element = document.createElement(tag);
  if (options.cls) element.className = options.cls;
  if (options.text !== undefined) element.textContent = options.text;
  for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value);
  this.append(element);
  return element;
};
Object.assign(HTMLElement.prototype, {
  createEl: addElement,
  createDiv(options) { return addElement.call(this, "div", options); },
  createSpan(options) { return addElement.call(this, "span", options); },
  empty() { this.replaceChildren(); },
  addClass(name) { this.classList.add(name); },
  removeClass(name) { this.classList.remove(name); },
  removeClasses(names) { this.classList.remove(...names); },
  toggleClass(name, enabled) { this.classList.toggle(name, enabled); },
  instanceOf(type) { return this instanceof type; },
  setText(value) { this.textContent = value; },
});

class TFolder {
  constructor(path) { this.path = path; }
  isRoot() { return this.path === "/"; }
}

class TFile {
  constructor(basename, state, folder) {
    Object.assign(this, { basename, name: `${basename}.md`, extension: "md", path: `${folder}/${basename}.md`, stat: { mtime: 1 } });
    const tags = { todo: ["待读"], doing: ["在读"], done: ["归档"], research: ["reading/精读"], conflict: ["待读", "归档"] };
    this.cache = { frontmatter: { tags: tags[state] ?? [] } };
  }
}

class ItemView {
  constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = leaf.contentEl; }
}

class Modal {
  constructor(app) { this.app = app; }
  setTitle(text) { this.titleEl.setText(text); }
  open() {
    this.backdrop = document.body.createDiv({ cls: "host-overlay" });
    const dialog = this.backdrop.createDiv({ cls: "host-dialog", attr: { role: "dialog" } });
    this.titleEl = dialog.createEl("h2");
    this.contentEl = dialog.createDiv();
    this.backdrop.addEventListener("keydown", (event) => { if (event.key === "Escape") this.close(); });
    this.onOpen?.();
  }
  close() { this.backdrop?.remove(); this.onClose?.(); }
}

class FuzzySuggestModal extends Modal {
  setPlaceholder(placeholder) { this.placeholder = placeholder; }
  onOpen() {
    const input = this.contentEl.createEl("input", { attr: { placeholder: this.placeholder } });
    const list = this.contentEl.createDiv({ cls: "host-options" });
    const render = () => {
      list.empty();
      for (const match of this.getItems().filter((item) => this.getItemText(item).toLowerCase().includes(input.value.toLowerCase()))) {
        list.createEl("button", { text: this.getItemText(match) }).addEventListener("click", () => {
          this.close();
          this.onChooseItem(match);
        });
      }
    };
    input.addEventListener("input", render);
    input.focus();
    render();
  }
}

class TextComponent {
  constructor(parent) { this.inputEl = parent.createEl("input", { attr: { type: "text" } }); }
  setValue(value) { this.inputEl.value = value; return this; }
  setPlaceholder(value) { this.inputEl.placeholder = value; return this; }
}

class ToggleComponent {
  constructor(parent) {
    this.toggleEl = parent.createDiv({ cls: "checkbox-container", attr: { role: "switch", tabindex: "0" } });
  }
  setValue(value) {
    this.toggleEl.setAttribute("aria-checked", String(value));
    this.toggleEl.classList.toggle("is-enabled", value);
    return this;
  }
  onChange(callback) {
    this.toggleEl.addEventListener("click", () => {
      const value = this.toggleEl.getAttribute("aria-checked") !== "true";
      this.setValue(value);
      void callback(value);
    });
    return this;
  }
}

class DropdownComponent {
  constructor(parent) { this.selectEl = parent.createEl("select"); }
  setValue(value) { this.selectEl.value = value; return this; }
  addOption(value, text) { this.selectEl.createEl("option", { text, attr: { value } }); return this; }
  onChange(callback) { this.selectEl.addEventListener("change", () => callback(this.selectEl.value)); return this; }
}

class Setting {
  constructor(parent) {
    const row = this.settingEl = parent.createDiv({ cls: "setting-item" });
    const info = row.createDiv({ cls: "setting-item-info" });
    this.name = info.createDiv({ cls: "setting-item-name" });
    this.description = info.createDiv({ cls: "setting-item-description" });
    this.descEl = this.description;
    this.control = row.createDiv({ cls: "setting-item-control" });
    this.controlEl = this.control;
  }
  setName(name) { this.name.setText(name); return this; }
  setHeading() { this.name.setAttribute("role", "heading"); return this; }
  setClass(name) { this.settingEl.addClass(name); return this; }
  setDesc(desc) { this.description.setText(desc); return this; }
  addText(build) {
    build(new TextComponent(this.control));
    return this;
  }
  addButton(build) {
    const element = this.control.createEl("button", { attr: { type: "button" } });
    build({
      setButtonText(text) { element.setText(text); return this; },
      setDisabled(disabled) { element.disabled = disabled; return this; },
      onClick(callback) { element.addEventListener("click", callback); return this; },
    });
    return this;
  }
  addToggle(build) {
    build(new ToggleComponent(this.control));
    return this;
  }
  addDropdown(build) {
    build(new DropdownComponent(this.control));
    return this;
  }
}

class Plugin {
  async loadData() { return this.stored; }
  async saveData(settings) {
    this.stored = structuredClone(settings);
    if (this.persist) sessionStorage.setItem("reading-status-settings", JSON.stringify(settings));
  }
  register() {}
  registerView(type, factory) { this.viewFactory = factory; }
  addSettingTab(tab) { this.tab = tab; }
  addCommand(command) {
    const id = command.id;
    command.id = `${this.manifest.id}:${id}`;
    command.name = `${this.manifest.name}: ${command.name}`;
    (this.commands ??= new Map()).set(id, command);
    return command;
  }
  addRibbonIcon() {}
  addStatusBarItem() { return document.querySelector(".host-status").createDiv(); }
  registerEvent() {}
  registerDomEvent(element, event, listener) { element.addEventListener(event, listener); }
}

const icons = {
  "book-open": "M2 4c4-1 7 0 10 2 3-2 6-3 10-2v15c-4-1-7 0-10 2-3-2-6-3-10-2z M12 6v15",
  "chevron-right": "m9 18 6-6-6-6",
  "refresh-cw": "M20 7v5h-5 M4 17v-5h5 M20 12a8 8 0 0 0-14-5 M4 12a8 8 0 0 0 14 5",
  bookmark: "M6 4h12v17l-6-4-6 4z",
  "check-circle-2": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M8 12l3 3 5-6",
  "trash-2": "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
};
const api = {
  ItemView, TFolder, TFile, Modal, FuzzySuggestModal, Setting, Plugin, TextComponent, ToggleComponent, DropdownComponent,
  PluginSettingTab: class { constructor(app) { this.app = app; this.containerEl = document.querySelector("#settings"); } },
  Notice: class { constructor(text) { window.lastNotice = text; } },
  Platform: { isDesktopApp: !matchMedia("(pointer: coarse)").matches },
  moment: { locale: () => new URLSearchParams(location.search).get("locale") ?? "zh-cn" },
  setIcon(element, name) {
    if (name === "grip-vertical") {
      element.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${[5, 12, 19]
        .map((row) => `<circle cx="8" cy="${row}" r="1.5"/><circle cx="16" cy="${row}" r="1.5"/>`).join("")}</svg>`;
      return;
    }
    const path = icons[name];
    if (path) element.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;
  },
  setTooltip(element, text, options) {
    element.setAttribute("title", text);
    element.setAttribute("data-tooltip-placement", options?.placement ?? "");
  },
};

window.require = (id) => {
  if (id !== "obsidian") throw new Error(`Unexpected module: ${id}`);
  return api;
};

const titles = [
  ["01 组织如何使用知识：从研究笔记、跨团队协作到长期归档的完整观察与复盘", "todo"],
  ["02 现金流量表分析笔记", "todo"],
  ["03 好的系统如何保留人的判断", "todo"],
  ["04 城市步行的十个观察", "todo"],
  ["05 复杂合同的关键条款", "todo"],
  ["06 写作中的证据与引文", "todo"],
  ["07 从索引到研究手册", "todo"],
  ["08 对话式界面的可用性", "todo"],
  ["09 从成本拆解看产品决策", "doing"],
  ["10 大模型应用的部署边界", "doing"],
  ["11 展开阅读：图书的生命周期", "doing"],
  ["12 世界的秩序与不确定性", "done"],
  ["13 多状态标签示例", "conflict"],
  ["14 需要标记的资料", "unmarked"],
  ["15 精读：从访谈到可核查的结论", "research"],
];
const library = "阅读笔记/待整理";
const reading = "阅读笔记/在读";
const archive = "阅读笔记/归档";
const research = "阅读笔记/精读";
const outside = "阅读笔记/外部资料";
const makeFiles = () => titles.map(([title, state]) => new TFile(title, state,
  state === "done" ? archive : state === "research" ? research : state === "unmarked" ? outside
    : state === "doing" ? reading : library));

function makeApp(pane, mode) {
  const all = makeFiles();
  if (["overview", "settings-demo", "settings-mobile-demo"].includes(mode)) {
    for (const file of all) {
      file.cache.frontmatter.tags = file.cache.frontmatter.tags.map((tag) => tag === "待读" ? "reading-to-read" : tag);
    }
  }
  const files = mode === "phone" ? all.filter((_, index) => index < 3 || index >= 11) : all;
  const savedFolders = mode === "workflow-setup" ? JSON.parse(sessionStorage.getItem("readflow-test-folders") ?? "[]") : [];
  const folders = ["阅读笔记", library, reading, archive, research, outside, "私密/读书摘录", ...savedFolders]
    .map((path) => new TFolder(path));
  let current = files[0];
  const leaf = { contentEl: pane };
  const workspace = {
    on() {},
    onLayoutReady(callback) { callback(); },
    getActiveFile: () => current,
    getLeavesOfType: () => [leaf],
    getLeaf: () => ({ openFile: async (file) => { current = file; await leaf.view.render(); } }),
    openLinkText: (path) => { current = files.find((file) => file.path === path); return leaf.view.render(); },
  };
  const getAbstractFileByPath = (path) => [...folders, ...files].find((entry) => entry.path === path) ?? null;
  const app = {
    workspace,
    metadataCache: { on() {}, getFileCache: (file) => file.cache },
    vault: {
      on() {},
      getMarkdownFiles: () => files,
      getAllFolders: () => [...folders],
      getAbstractFileByPath,
      adapter: { exists: async (path) => Boolean(getAbstractFileByPath(path)) },
      async createFolder(path) {
        if (mode === "settings-failure" || getAbstractFileByPath(path)) throw new Error("Cannot create folder");
        const folder = new TFolder(path);
        folders.push(folder);
        if (mode === "workflow-setup") {
          savedFolders.push(path);
          sessionStorage.setItem("readflow-test-folders", JSON.stringify(savedFolders));
        }
        return folder;
      },
      async rename(file, path) { file.path = path; },
    },
    fileManager: { async processFrontMatter(file, callback) { callback(file.cache.frontmatter); } },
  };
  leaf.app = app;
  return { app, leaf };
}

window.mountReadingStatus = async (New) => {
  const mode = new URLSearchParams(location.search).get("view") ?? "settings";
  document.body.classList.add(mode === "dark" || mode === "settings-dark" ? "theme-dark" : "theme-light");
  if (mode.startsWith("settings")) document.body.classList.add("host-settings-mode");
  if (mode === "overview" || mode === "workflow-setup") document.body.classList.add("host-overview");
  const { app, leaf } = makeApp(document.querySelector("#new"), mode);
  const local = mode === "readonly";
  if (local) {
    app.plugins = {
      enabledPlugins: new Set(["reading-workflow", "reading-workflow-multi"]),
      getPlugin: () => ({ manifest: { id: "reading-workflow" } }),
    };
  }
  const plugin = Object.assign(new New(), { app, manifest: {
    id: local ? "reading-workflow-multi" : "reading-workflow",
    name: local ? "Reading Workflow Multi" : "Reading Workflow",
  } });
  if ((!mode.startsWith("settings") && mode !== "workflow-setup") || mode === "settings-regions") {
    plugin.stored = structuredClone(plugin.settings);
    const [first] = plugin.stored.regions;
    first.name = "存档";
    first.defaultName = undefined;
    plugin.stored.regions.push({
      ...first, id: "books-fixture", name: "读书笔记", prefix: "Books", workflowFolder: "BooksFlow",
      states: first.states.map((state) => ({
        ...state, label: `${state.label}（书籍）`, tag: `Books_${state.label}（书籍）`, labelCustom: true,
      })),
    });
  }
  if (mode === "settings-edit" || mode === "workflow-setup") {
    plugin.persist = true;
    const saved = sessionStorage.getItem("reading-status-settings");
    if (saved) plugin.stored = JSON.parse(saved);
  }
  await plugin.onload();
  if (!mode.startsWith("settings") && mode !== "workflow-setup") {
    plugin.settings.states.forEach((state, index) => {
      state.folder = [library, reading, archive][index] ?? "";
    });
    plugin.settings.regions = plugin.settings.regions.map((region) =>
      region.id === plugin.settings.activeRegionId
        ? { ...region, states: plugin.settings.states.map((state) => ({ ...state })) }
        : region);
    plugin.refresh();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  for (const file of app.vault.getMarkdownFiles()) {
    const tags = file.cache.frontmatter.tags;
    const replacements = new Map(["待读", "在读", "归档"].map((tag, index) => [tag, plugin.settings.states.find(
      (state) => state.id === ["todo", "doing", "done"][index])?.tag ?? tag]));
    file.cache.frontmatter.tags = tags.map((tag) => replacements.get(tag) ?? tag);
  }
  leaf.view = plugin.viewFactory(leaf);
  await leaf.view.onOpen();
  plugin.tab.display();
  window.readingStatus = plugin;
  document.body.dataset.ready = "true";
};
