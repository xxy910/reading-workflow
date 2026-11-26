import { FuzzySuggestModal, ItemView, Modal, Notice, Platform, Plugin, Setting, TFile, TFolder, moment, setIcon } from "obsidian";
import * as obsidian from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import { addWorkflowFolder, archiveTarget, folderStatus, followFolderMove, inScope, initializeWorkflow, interfaceLanguage, isTrashEnabled, loadSettings, localizeDefaultStates, moveArchive, planTagUpdate, rememberReplacedTags, stateLabel, validateTagMappings } from "./core";
import type { Language, Settings, State, Status } from "./core";
import { en } from "./en";
import { zh } from "./zh";
import { ReadingSettingsTab } from "./settings";

function groupKey(status: Status): string {
  return status.kind === "state" ? `state:${status.state.id}` : status.kind;
}

export default class ReadingStatus extends Plugin {
  settings = loadSettings(null);
  private panelType = "";
  private statusBar?: HTMLElement;
  private frame?: number;
  private stopped = false;
  private readonly busy = new WeakSet<TFile>();
  private readonly destinations = new Set<string>();
  private readonly indexing = new WeakSet<TFile>();
  private readonly modals = new Set<Modal>();
  private commandNames?: { open: { name: string }; mark: { name: string } };
  private statePicker?: StatePicker;
  private settingsTab?: ReadingSettingsTab;
  private pendingSettings = Promise.resolve();
  private readonly syncQueue = new Map<TFile, { attempt: number; due: number }>();
  private readonly syncErrors = new WeakMap<TFile, string>();
  private syncTimer?: number;
  private syncing = false;
  private ready = false;
  uiLanguage(language: Language = this.settings.language): "zh" | "en" {
    const locale = "getLanguage" in obsidian && typeof obsidian.getLanguage === "function"
      ? (obsidian.getLanguage as () => unknown)()
      : undefined;
    return interfaceLanguage(language, typeof locale === "string" ? locale : moment.locale());
  }

  get text() {
    return this.uiLanguage() === "zh" ? zh : en;
  }

  label(status: Status): string {
    return status.kind === "state" ? stateLabel(status.state) : "";
  }

  async onload() {
    this.stopped = false;
    const stored: unknown = await this.loadData();
    this.settings = loadSettings(stored);
    const localized = localizeDefaultStates(this.settings, this.uiLanguage());
    if (!validateTagMappings(localized)) {
      const next = { ...this.settings, states: localized };
      const migrated = stored == null ? next : rememberReplacedTags(this.settings, next);
      if (JSON.stringify(migrated.states) !== JSON.stringify(this.settings.states) ||
          JSON.stringify(migrated.retiredTags) !== JSON.stringify(this.settings.retiredTags)) {
        try {
          await this.saveData(migrated);
        } catch {
          new Notice(this.text.saveError);
        }
      }
      this.settings = migrated;
    }
    this.panelType = `${this.manifest.id}-panel`;
    this.registerView(this.panelType, (leaf) => new ReadingPanel(leaf, this, this.panelType));
    this.settingsTab = new ReadingSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    const commandNames = {
      open: this.addCommand({
        id: "open-panel",
        name: this.text.open,
        callback: () => this.openPanel(),
      }),
      mark: this.addCommand({ id: "choose-state", name: this.text.chooseState, callback: () => this.chooseState() }),
    };
    this.commandNames = commandNames;
    this.updateCommandNames();
    this.addRibbonIcon("book-open", this.text.open, () => this.openPanel());
    this.registerEvent(this.app.workspace.on("file-open", () => this.refresh()));
    this.registerEvent(this.app.vault.on("create", (file) => this.onVaultChange(file)));
    this.registerEvent(this.app.vault.on("delete", () => this.refresh()));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFolder) void this.onFolderMove(oldPath, file.path);
      else this.onVaultChange(file);
    }));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof TFile) {
        this.indexing.add(file);
        this.enqueueSync(file, 120);
      }
    }));
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      this.indexing.delete(file);
      this.enqueueSync(file);
      this.refresh();
    }));
    this.updateStatusBar();
    this.app.workspace.onLayoutReady(() => {
      if (this.stopped) return;
      this.ready = true;
      this.reconcile();
    });
  }

  onunload() {
    this.stopped = true;
    this.ready = false;
    if (this.syncTimer !== undefined) window.clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
    this.syncQueue.clear();
    this.statePicker?.close();
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    for (const modal of this.modals) modal.close();
    this.statusBar?.remove();
    for (const leaf of this.app.workspace.getLeavesOfType(this.panelType)) {
      if (leaf.view instanceof ReadingPanel) leaf.view.clear();
    }
  }

  private chooseState(): void {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension.toLowerCase() !== "md") { new Notice(this.text.noCurrent); return; }
    if (!this.isManaged(file)) { new Notice(this.text.outside); return; }
    this.statePicker?.close();
    this.statePicker = new StatePicker(this, file);
    this.statePicker.open();
  }

  private updateCommandNames(): void {
    if (!this.commandNames) return;
    const text = this.text;
    this.commandNames.open.name = `${text.title}: ${text.open}`;
    this.commandNames.mark.name = `${text.title}: ${text.chooseState}`;
  }

  updateSettings(update: (current: Settings) => Settings | Promise<Settings>): Promise<void> {
    const write = this.pendingSettings.then(async () => {
      if (this.stopped) return;
      const previous = this.settings;
      const updated = await update(previous);
      if (updated === previous) return;
      const next = rememberReplacedTags(previous, updated);
      await this.saveData(next);
      this.settings = next;
      if (this.stopped) return;
      this.updateCommandNames();
      this.updateStatusBar();
      this.refresh();
      if (JSON.stringify(previous.includeFolders) !== JSON.stringify(next.includeFolders) ||
          JSON.stringify(this.syncMapping(previous)) !== JSON.stringify(this.syncMapping(next))) this.reconcile();
    });
    this.pendingSettings = write.catch(() => {});
    return write;
  }

  private syncMapping(settings: Settings): string[] {
    return settings.states.map(({ id, tag, folder }) => JSON.stringify([id, tag, folder])).sort();
  }

  private folderOperations() {
    return {
      exists: (path: string) => this.app.vault.adapter.exists(path),
      isFolder: this.folderExists,
      createFolder: (path: string) => this.app.vault.createFolder(path),
    };
  }

  async initializeFolders(): Promise<void> {
    await this.updateSettings((current) => initializeWorkflow(current, this.folderOperations(), this.uiLanguage()));
    if (!this.stopped) this.settingsTab?.refresh();
  }

  async addStateFolder(state: State, settings: Settings): Promise<State> {
    return addWorkflowFolder(state, settings, this.folderOperations());
  }

  needsWorkflowSetup(): boolean {
    return !this.settings.workflowInitialized || !this.settings.states.some((state) =>
      state.folder && archiveTarget("note.md", state, this.settings, this.folderExists).result === "move");
  }

  renderWorkflowSetup(parent: HTMLElement): void {
    const { text } = this;
    const field = parent.createDiv({ cls: "rsp-field" });
    const row = new Setting(field).setName(text.initializeWorkflow).setClass("rsp-workflow-compact");
    const feedback = field.createDiv({ cls: "rsp-field-error", attr: { role: "status" } });
    row.addButton((button) => {
      button.setButtonText(text.initializeShort).onClick(() => {
        const modal = new WorkflowSetupModal(this, async () => {
          button.setDisabled(true);
          feedback.setText("");
          try {
            await this.initializeFolders();
            if (!this.stopped) new Notice(this.text.workflowInitialized);
          } catch {
            feedback.setText(this.text.workflowSetupError);
          } finally {
            button.setDisabled(false);
          }
        }, () => this.modals.delete(modal));
        this.modals.add(modal);
        modal.open();
      });
    });
  }

  private metadata(file: TFile) {
    return this.app.metadataCache.getFileCache(file);
  }

  isManaged(file: TFile): boolean {
    return inScope(file.path, this.settings);
  }

  private readonly folderExists = (path: string): boolean => this.app.vault.getAbstractFileByPath(path) instanceof TFolder;

  info(file: TFile): Status {
    return folderStatus(file.path, this.settings, this.folderExists);
  }

  groups(): Map<string, TFile[]> {
    const groups = new Map<string, TFile[]>();
    for (const state of this.settings.states) groups.set(groupKey({ kind: "state", state }), []);
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isManaged(file)) groups.get(groupKey(this.info(file)))?.push(file);
    }
    return groups;
  }

  private onVaultChange(file: TAbstractFile): void {
    if (file instanceof TFile) this.enqueueSync(file);
    else this.reconcile();
    this.refresh();
  }

  private async onFolderMove(from: string, to: string): Promise<void> {
    let changed = false;
    try {
      await this.updateSettings((current) => {
        const next = followFolderMove(current, from, to);
        changed = next !== current;
        return next;
      });
      if (changed && !this.stopped) this.settingsTab?.refresh();
    } catch {
      if (!this.stopped) new Notice(this.text.saveError);
    }
    this.reconcile();
    this.refresh();
  }

  private reconcile(): void {
    if (!this.ready) return;
    for (const file of this.app.vault.getMarkdownFiles()) this.queueSync(file, 0);
    this.scheduleSync();
  }

  private queueSync(file: TFile, delay: number): void {
    if (this.info(file).kind !== "state" || this.syncQueue.has(file)) return;
    this.syncQueue.set(file, { attempt: 0, due: Date.now() + delay });
  }

  private enqueueSync(file: TFile, delay = 0): void {
    if (!this.ready) return;
    this.queueSync(file, delay);
    this.scheduleSync();
  }

  private scheduleSync(): void {
    if (!this.ready || this.syncing || this.syncTimer !== undefined || !this.syncQueue.size) return;
    let due = Infinity;
    for (const job of this.syncQueue.values()) due = Math.min(due, job.due);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = undefined;
      void this.drainSync();
    }, Math.max(0, due - Date.now()));
  }

  private async drainSync(): Promise<void> {
    this.syncing = true;
    try {
      const batch = [...this.syncQueue].filter(([, job]) => job.due <= Date.now()).slice(0, 100);
      for (const [file, job] of batch) {
        if (!this.ready) break;
        if (this.busy.has(file)) {
          job.due = Date.now() + 120;
          continue;
        }
        this.syncQueue.delete(file);
        if (this.info(file).kind !== "state" || this.app.vault.getAbstractFileByPath(file.path) !== file) continue;
        this.busy.add(file);
        try {
          const result = await this.syncTags(file);
          if (result === "invalid") {
            this.reportSyncError(file, this.text.invalid);
          } else {
            this.syncErrors.delete(file);
          }
        } catch {
          if (!this.ready) continue;
          if (job.attempt < 3) this.syncQueue.set(file, { attempt: job.attempt + 1, due: Date.now() + 250 * 2 ** job.attempt });
          else this.reportSyncError(file, this.text.updateError);
        } finally {
          this.busy.delete(file);
        }
      }
    } finally {
      this.syncing = false;
      this.scheduleSync();
    }
  }

  private reportSyncError(file: TFile, message: string): void {
    const detail = `${message}: ${file.path}`;
    if (this.syncErrors.get(file) === detail || this.stopped) return;
    this.syncErrors.set(file, detail);
    new Notice(detail);
  }

  private async syncTags(file: TFile): Promise<"write" | "same" | "invalid"> {
    const skipped = new Error();
    const path = file.path;
    const modified = file.stat.mtime;
    let result: "write" | "same" | "invalid" | undefined;
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        if (this.stopped) { result = "same"; throw skipped; }
        if (file.path !== path || file.stat.mtime !== modified || this.app.vault.getAbstractFileByPath(path) !== file) {
          throw new Error(this.text.changedNote);
        }
        const status = this.info(file);
        if (status.kind !== "state") { result = "same"; throw skipped; }
        const plan = planTagUpdate(frontmatter.tags, status.state, this.settings.states, this.settings.retiredTags);
        result = plan.result;
        if (plan.result !== "write") throw skipped;
        frontmatter.tags = plan.tags;
      });
      return "write";
    } catch (error) {
      if (error === skipped && result) return result;
      throw error;
    }
  }

  refresh(): void {
    if (this.stopped || this.frame !== undefined) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = undefined;
      const groups = this.groups();
      this.updateStatusBar(groups);
      for (const leaf of this.app.workspace.getLeavesOfType(this.panelType)) {
        if (leaf.view instanceof ReadingPanel) leaf.view.render(groups);
      }
    });
  }

  private updateStatusBar(groups?: Map<string, TFile[]>): void {
    if (!Platform.isDesktopApp || !this.settings.showStatusBar) {
      if (this.statusBar) this.statusBar.hidden = true;
      return;
    }
    if (!this.statusBar) {
      this.statusBar = this.addStatusBarItem();
      if (!this.statusBar) return;
      const button = this.statusBar.createEl("button", { cls: "rsp-status-button" });
      this.registerDomEvent(button, "click", () => this.openPanel());
    }
    const button = this.statusBar.querySelector("button");
    this.statusBar.hidden = false;
    if (!button) return;
    const counts = groups ?? this.groups();
    const total = [...counts.values()].reduce((sum, files) => sum + files.length, 0);
    button.setText(`${this.text.managedNotes}: ${total}`);
    const details = [
      ...this.settings.states.map((state) => `${stateLabel(state)}: ${counts.get(groupKey({ kind: "state", state }))?.length ?? 0}`),
    ];
    button.setAttribute("title", details.join("\n"));
    button.setAttribute("aria-label", `${this.text.open}. ${details.join(", ")}`);
  }

  private async openPanel(): Promise<void> {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(this.panelType)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (!rightLeaf) return;
      leaf = rightLeaf;
      await leaf.setViewState({ type: this.panelType });
    }
    workspace.revealLeaf(leaf);
  }

  private async relocate(file: TFile, move: Extract<ReturnType<typeof archiveTarget>, { result: "move" }>, settings: Settings) {
    const { vault } = this.app;
    const key = move.destination.toLowerCase();
    if (this.destinations.has(key)) return "moveBusy";
    const source = file.path;
    this.destinations.add(key);
    try {
      return await moveArchive(move, {
        exists: (path) => vault.adapter.exists(path),
        isFolder: this.folderExists,
        rename: async (path) => {
          if (this.stopped || this.settings !== settings || file.path !== source ||
              vault.getAbstractFileByPath(source) !== file || !this.folderExists(move.folder)) return false;
          await vault.rename(file, path);
          return file.path === path;
        },
      });
    } finally {
      this.destinations.delete(key);
    }
  }

  async setStatus(file: TFile, targetId: string): Promise<void> {
    const text = this.text;
    const target = this.settings.states.find((state) => state.id === targetId);
    if (!target) { new Notice(text.stateUnavailable); return; }
    if (!this.isManaged(file)) { new Notice(text.outside); return; }
    if (this.busy.has(file)) { new Notice(text.busy); return; }
    const settings = this.settings;
    const move = archiveTarget(file.path, target, settings, this.folderExists);
    if (move.result !== "move") { new Notice(text[move.result]); return; }
    this.busy.add(file);
    try {
      const result = await this.relocate(file, move, settings);
      if (result !== "moved") { new Notice(text[result]); return; }
      this.enqueueSync(file);
      new Notice(`${text.moved}: ${move.folder}`);
    } finally {
      this.busy.delete(file);
      this.refresh();
    }
  }

  confirmDelete(file: TFile): void {
    if (!this.settings.showDelete || !this.isManaged(file)) return;
    const path = file.path;
    const modal = new DeleteModal(this, file, () => this.trash(file, path), () => this.modals.delete(modal));
    this.modals.add(modal);
    modal.open();
  }

  private async trash(file: TFile, path: string): Promise<void> {
    if (this.busy.has(file)) { new Notice(this.text.busy); return; }
    if (!this.metadata(file) || this.indexing.has(file)) { new Notice(this.text.indexing); return; }
    this.busy.add(file);
    try {
      const { vault } = this.app;
      const configPath = `${vault.configDir}/app.json`;
      const config: unknown = await vault.adapter.exists(configPath)
        ? JSON.parse(await vault.adapter.read(configPath)) : {};
      if (!isTrashEnabled(config)) { new Notice(this.text.trashDisabled); return; }
      if (this.stopped || vault.getAbstractFileByPath(path) !== file || file.path !== path ||
          !this.settings.showDelete || !this.isManaged(file) || this.indexing.has(file)) {
        new Notice(this.text.changedNote);
        return;
      }
      const result: unknown = await this.app.fileManager.trashFile(file);
      new Notice(result === false || await vault.adapter.exists(path)
        ? this.text.deleteError : this.text.deleted);
    } catch {
      new Notice(this.text.deleteError);
    } finally {
      this.busy.delete(file);
      this.refresh();
    }
  }
}

class StatePicker extends FuzzySuggestModal<State> {
  constructor(private readonly plugin: ReadingStatus, private readonly file: TFile) {
    super(plugin.app);
    this.setPlaceholder(plugin.text.chooseState);
  }

  getItems(): State[] { return this.plugin.settings.states; }
  getItemText(state: State): string {
    const label = stateLabel(state);
    return label === state.tag ? state.tag : `${label} (${state.tag})`;
  }
  onChooseItem(state: State): void { void this.plugin.setStatus(this.file, state.id); }
}

class WorkflowSetupModal extends Modal {
  constructor(
    private readonly plugin: ReadingStatus,
    private readonly confirm: () => Promise<void>,
    private readonly closed: () => void,
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const text = this.plugin.text;
    this.setTitle(text.workflowConfirmTitle);
    this.contentEl.createEl("p", { text: text.workflowConfirmDetails });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container rsp-actions" });
    const cancel = buttons.createEl("button", { text: text.cancel });
    cancel.addEventListener("click", () => this.close());
    buttons.createEl("button", { cls: "mod-warning", text: text.workflowConfirmAction }).addEventListener("click", () => {
      this.close();
      void this.confirm();
    });
    cancel.focus();
  }

  onClose(): void {
    this.contentEl.empty();
    this.closed();
  }
}

class DeleteModal extends Modal {
  constructor(
    private readonly plugin: ReadingStatus,
    private readonly file: TFile,
    private readonly confirm: () => Promise<void>,
    private readonly closed: () => void,
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const text = this.plugin.text;
    this.setTitle(text.deleteConfirm);
    this.contentEl.createEl("p", { cls: "rsp-file-name", text: this.file.name });
    this.contentEl.createEl("p", { cls: "rsp-file-name", text: this.file.path });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container rsp-actions" });
    buttons.createEl("button", { text: text.cancel }).addEventListener("click", () => this.close());
    buttons.createEl("button", { cls: "mod-warning", text: text.delete }).addEventListener("click", () => {
      this.close();
      void this.confirm();
    });
  }

  onClose(): void {
    this.contentEl.empty();
    this.closed();
  }
}

class ReadingPanel extends ItemView {
  private readonly expanded = new Map<string, { value: boolean; defaultValue: boolean }>();

  constructor(leaf: WorkspaceLeaf, private readonly plugin: ReadingStatus, private readonly type: string) {
    super(leaf);
  }

  getViewType(): string { return this.type; }
  getDisplayText(): string { return this.plugin.text.title; }
  getIcon(): string { return "book-open"; }

  async onOpen(): Promise<void> { this.render(); }
  async onClose(): Promise<void> { this.clear(); }

  clear(): void { this.contentEl.empty(); }

  private actions(container: HTMLElement, file: TFile, status: Status, current = false): void {
    const choices = this.plugin.settings.states.filter((state) => status.kind !== "state" || state.id !== status.state.id);
    const hasDelete = current && this.plugin.settings.showDelete;
    if (!choices.length && !hasDelete) return;
    const bar = current ? container.createDiv({ cls: "rsp-current-actions" }) : container;
    const actions = bar.createDiv({ cls: current ? "rsp-current-status-actions" : "rsp-row-actions" });
    for (const state of choices) {
      const button = actions.createEl("button", {
        cls: `${current ? "rsp-btn" : "rsp-mark"} rsp-color-${state.color}`,
        text: stateLabel(state),
        attr: { type: "button", title: state.tag },
      });
      button.addEventListener("click", () => void this.plugin.setStatus(file, state.id));
    }
    if (hasDelete) {
      this.actionButton(bar, {
        label: this.plugin.text.delete,
        icon: "trash-2",
        cls: "rsp-btn rsp-btn-delete",
        onClick: () => this.plugin.confirmDelete(file),
      });
    }
  }

  private actionButton(
    parent: HTMLElement,
    options: { label: string; icon: string; cls: string; onClick: () => void },
  ): HTMLButtonElement {
    const button = parent.createEl("button", {
      cls: options.cls,
      attr: { type: "button", "aria-label": options.label, title: options.label },
    });
    const iconEl = button.createSpan({ cls: "rsp-btn-icon" });
    setIcon(iconEl, options.icon);
    button.createSpan({ cls: "rsp-btn-label", text: options.label });
    button.addEventListener("click", options.onClick);
    return button;
  }

  private current(parent: HTMLElement): void {
    const { text } = this.plugin;
    const current = parent.createDiv({ cls: "rsp-current" });
    const top = current.createDiv({ cls: "rsp-current-top" });
    top.createSpan({ cls: "rsp-current-label", text: text.current });
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension.toLowerCase() !== "md") {
      current.addClass("is-empty");
      current.createDiv({ cls: "rsp-current-empty", text: text.noCurrent });
      return;
    }
    if (!this.plugin.isManaged(file)) {
      current.addClass("is-empty");
      current.createDiv({ cls: "rsp-current-title", text: file.basename, attr: { title: file.path } });
      current.createDiv({ cls: "rsp-current-empty", text: text.outside });
      return;
    }
    const status = this.plugin.info(file);
    if (status.kind === "state") {
      const pill = top.createSpan({ cls: `rsp-status-pill rsp-color-${status.state.color}` });
      pill.createSpan({ cls: "rsp-status-dot" });
      pill.createSpan({ text: this.plugin.label(status) });
    }
    current.createDiv({ cls: "rsp-current-title", text: file.basename, attr: { title: file.path } });
    this.actions(current, file, status, true);
  }

  render(groups = this.plugin.groups()): void {
    const { text } = this.plugin;
    const scrollTop = this.contentEl.scrollTop;
    const activePath = this.app.workspace.getActiveFile()?.path ?? "";
    this.clear();
    const root = this.contentEl.createDiv({ cls: "rsp-panel" });
    const header = root.createDiv({ cls: "rsp-header" });
    const brand = header.createDiv({ cls: "rsp-header-brand" });
    const brandIcon = brand.createSpan({ cls: "rsp-header-icon" });
    setIcon(brandIcon, "book-open");
    brand.createSpan({ cls: "rsp-header-title", text: text.title });
    this.actionButton(header, {
      label: text.refresh,
      icon: "refresh-cw",
      cls: "rsp-btn rsp-btn-refresh",
      onClick: () => this.render(),
    });
    this.current(root);
    const statuses: Status[] = this.plugin.settings.states.map((state): Status => ({ kind: "state", state }));
    const keys = new Set(statuses.map(groupKey));
    for (const key of this.expanded.keys()) if (!keys.has(key)) this.expanded.delete(key);
    for (const status of statuses) {
      const key = groupKey(status);
      const files = groups.get(key) ?? [];
      const state = status.kind === "state" ? status.state : undefined;
      const cls = state ? `rsp-color-${state.color}` : `rsp-group-${status.kind}`;
      const group = root.createEl("details", { cls: `rsp-group ${cls}`, attr: { "data-group": key } });
      const summary = group.createEl("summary", { cls: "rsp-group-summary" });
      const chevron = summary.createSpan({ cls: "rsp-chevron" });
      setIcon(chevron, "chevron-right");
      summary.createSpan({ cls: "rsp-status-dot" });
      summary.createSpan({
        cls: "rsp-group-title", text: this.plugin.label(status), attr: state ? { title: state.tag } : undefined,
      });
      summary.createSpan({
        cls: files.length > 0 ? "rsp-count has-items" : "rsp-count",
        text: String(files.length),
      });
      const defaultValue = state?.defaultExpanded ?? false;
      const previous = this.expanded.get(key);
      group.open = previous?.defaultValue === defaultValue ? previous.value : defaultValue;
      const renderRows = () => {
        if (!group.open || group.childElementCount > 1) return;
        const rows = group.createDiv({ cls: "rsp-rows" });
        if (!files.length) rows.createDiv({ cls: "rsp-empty", text: text.empty });
        const sorted = [...files].sort((first, second) =>
          first.basename.localeCompare(second.basename) || first.path.localeCompare(second.path));
        for (const file of sorted) this.renderRow(rows, file, status, activePath);
      };
      renderRows();
      group.addEventListener("toggle", () => {
        if (group.isConnected) this.expanded.set(key, { value: group.open, defaultValue });
        renderRows();
      });
    }
    this.contentEl.scrollTop = scrollTop;
  }

  private renderRow(rows: HTMLElement, file: TFile, status: Status, activePath: string): void {
    const row = rows.createDiv({ cls: file.path === activePath ? "rsp-row is-active" : "rsp-row" });
    const open = row.createEl("button", {
      text: file.basename,
      cls: "rsp-file-name",
      attr: { type: "button", title: file.path, ...(file.path === activePath ? { "aria-current": "true" } : {}) },
    });
    open.addEventListener("click", () => void this.app.workspace.getLeaf(false).openFile(file));
    this.actions(row, file, status);
  }
}
