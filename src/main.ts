import { FuzzySuggestModal, ItemView, Modal, Notice, Platform, Plugin, Setting, TFile, TFolder, moment, setIcon } from "obsidian";
import * as obsidian from "obsidian";
import type { TAbstractFile, WorkspaceLeaf } from "obsidian";
import {
  addWorkflowFolder, archiveTarget, authoritativeRegionForPath, defaultRegionName, folderStatus, followAllRegionFolderMove, inScope, initializeWorkflow, interfaceLanguage,
  isTrashEnabled, loadSettings, moveArchive, planTagUpdate, rememberReplacedTags,
  regionForNote, regionSnapshot, scopedFolderStatus, stateLabel,
} from "./core";
import type { Language, Region, ScopedSettings, Settings, State, Status } from "./core";
import { en } from "./en";
import { zh } from "./zh";
import { ReadingSettingsTab } from "./settings";

function groupKey(status: Status): string {
  return status.kind === "state" ? `state:${status.state.id}` : status.kind;
}

function syncActiveRegion(settings: Settings): Settings {
  const activeRegionId = settings.activeRegionId;
  if (!activeRegionId) return settings;
  return {
    ...settings,
    regions: settings.regions.map((region) => region.id === activeRegionId ? {
      ...region,
      prefix: settings.prefix,
      prefixEnabled: settings.prefixEnabled,
      states: settings.states,
      includeFolders: settings.includeFolders,
      retiredTags: settings.retiredTags,
      workflowFolder: settings.workflowFolder,
      workflowInitialized: settings.workflowInitialized,
    } : region),
  };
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
  private commandNames?: { open: { name: string }; mark: { name: string }; region: { name: string } };
  private statePicker?: StatePicker;
  private regionPicker?: RegionPicker;
  private settingsTab?: ReadingSettingsTab;
  private pendingSettings = Promise.resolve();
  private readonly syncQueue = new Map<TFile, { attempt: number; due: number; regionId?: string }>();
  private readonly syncSnapshots = new WeakMap<TFile, ScopedSettings>();
  private readonly syncErrors = new WeakMap<TFile, string>();
  private syncTimer?: number;
  private syncGeneration = 0;
  private syncing = false;
  private ready = false;
  private viewedRegionId?: string;
  private lastActivePath?: string;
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

  regionName(region: Region): string {
    return region.defaultName ? defaultRegionName(this.uiLanguage()) : region.name;
  }

  async onload() {
    this.stopped = false;
    const stored: unknown = await this.loadData();
    this.settings = loadSettings(stored, this.uiLanguage("auto"));
    const needsMigration = Boolean(stored && typeof stored === "object" &&
      (!("regions" in stored) || !Array.isArray(stored.regions) || !stored.regions.length));
    if (needsMigration) {
      try {
        await this.saveData(this.settings);
      } catch {
        new Notice(this.text.saveError);
      }
    }
    this.panelType = `${this.manifest.id}-panel`;
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.followNote(this.app.workspace.getActiveFile())));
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
      region: this.addCommand({ id: "switch-region", name: this.text.switchRegion, callback: () => this.chooseRegion() }),
    };
    this.commandNames = commandNames;
    this.updateCommandNames();
    this.addRibbonIcon("book-open", this.text.open, () => this.openPanel());
    this.registerEvent(this.app.workspace.on("layout-change", () => this.refresh()));
    this.registerEvent(this.app.workspace.on("file-open", (file) => this.followNote(file)));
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
      this.lastActivePath = this.app.workspace.getActiveFile()?.path;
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
    this.regionPicker?.close();
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    for (const modal of this.modals) modal.close();
    this.statusBar?.remove();
    for (const leaf of this.app.workspace.getLeavesOfType(this.panelType)) {
      if (leaf.view instanceof ReadingPanel) leaf.view.clear();
    }
  }

  private chooseState(): void {
    if (this.readOnly) { new Notice(this.text.readOnlyNotice); return; }
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension.toLowerCase() !== "md") { new Notice(this.text.noCurrent); return; }
    if (!this.isManaged(file)) { new Notice(this.text.outside); return; }
    this.statePicker?.close();
    this.statePicker = new StatePicker(this, file);
    this.statePicker.open();
  }

  private chooseRegion(): void {
    this.regionPicker?.close();
    this.regionPicker = new RegionPicker(this);
    this.regionPicker.open();
  }

  private updateCommandNames(): void {
    if (!this.commandNames) return;
    const text = this.text;
    const title = this.isLocalPackage() ? this.manifest.name : text.title;
    this.commandNames.open.name = `${title}: ${text.open}`;
    this.commandNames.mark.name = `${title}: ${text.chooseState}`;
    this.commandNames.region.name = `${title}: ${text.switchRegion}`;
  }

  private isLocalPackage(): boolean {
    return this.manifest.id === "reading-workflow-multi";
  }

  get readOnly(): boolean {
    if (!this.isLocalPackage()) return false;
    const plugins = (this.app as unknown as { plugins?: { enabledPlugins?: unknown; getPlugin?: (id: string) => unknown } }).plugins;
    const registry = plugins?.enabledPlugins;
    try {
      if (plugins?.getPlugin?.("reading-workflow")) return true;
      if (registry && typeof (registry as { has?: unknown }).has === "function") {
        return (registry as { has: (id: string) => unknown }).has("reading-workflow") !== false;
      }
      if (Array.isArray(registry)) {
        return registry.some((entry: unknown) => typeof entry !== "string" || entry === "reading-workflow");
      }
    } catch {
      return true;
    }
    return true;
  }

  get panelRegionId(): string {
    return this.settings.regions.some(({ id }) => id === this.viewedRegionId)
      ? this.viewedRegionId! : this.settings.activeRegionId ?? "";
  }

  private scoped(): ScopedSettings {
    return regionSnapshot(this.settings, this.panelRegionId) ?? this.settings;
  }

  switchPanelRegion(regionId: string): void {
    if (this.stopped || this.panelRegionId === regionId || !this.settings.regions.some(({ id }) => id === regionId)) return;
    this.clearSyncQueue();
    this.viewedRegionId = regionId;
    this.refresh();
  }

  private followNote(file: TFile | null): void {
    if (this.lastActivePath !== file?.path) {
      this.lastActivePath = file?.path;
      const regionId = file && regionForNote(this.settings, file.path);
      if (regionId) this.switchPanelRegion(regionId);
    }
    this.refresh();
  }

  renderRegionTabs(parent: HTMLElement, panel = false): void {
    const tabs = parent.createDiv({ cls: "rsp-region-tabs", attr: { role: "group", "aria-label": this.text.regions } });
    for (const region of this.settings.regions) {
      const name = this.regionName(region);
      const tab = tabs.createEl("button", {
        cls: "rsp-region-tab", text: name, attr: {
          type: "button", "aria-pressed": String(region.id === (panel ? this.panelRegionId : this.settings.activeRegionId)),
          title: name,
        },
      });
      tab.addEventListener("click", () => panel ? this.switchPanelRegion(region.id) : this.switchRegion(region.id));
    }
  }

  switchRegion(regionId: string): boolean {
    if (this.stopped) return false;
    const scoped = regionSnapshot(this.settings, regionId);
    if (!scoped || this.settings.activeRegionId === regionId) return false;
    this.clearSyncQueue();
    this.viewedRegionId = undefined;
    const next = { ...this.settings, ...scoped, activeRegionId: regionId };
    this.settings = next;
    this.updateCommandNames();
    this.updateStatusBar();
    this.refresh();
    this.settingsTab?.refresh();
    const write = this.pendingSettings.then(async () => {
      if (!this.stopped) await this.saveData(this.settings);
    });
    this.pendingSettings = write.catch(() => {});
    void write.catch(() => { if (!this.stopped) new Notice(this.text.saveError); });
    return true;
  }

  private clearSyncQueue(): void {
    this.syncGeneration++;
    if (this.syncTimer !== undefined) window.clearTimeout(this.syncTimer);
    this.syncTimer = undefined;
    this.syncQueue.clear();
  }

  updateSettings(update: (current: Settings) => Settings | Promise<Settings>): Promise<void> {
    const write = this.pendingSettings.then(async () => {
      if (this.stopped) return;
      const previous = this.settings;
      const updated = await update(previous);
      if (updated === previous) return;
      const requestedActive = updated.activeRegionId ?? "";
      const activeId = regionSnapshot(updated, requestedActive) ? requestedActive : updated.regions[0]?.id ?? "";
      const activeChanged = activeId !== (previous.activeRegionId ?? "");
      let next: Settings;
      if (activeChanged) {
        const active = regionSnapshot(updated, activeId);
        next = active ? { ...updated, ...active, activeRegionId: activeId }
          : { ...updated, activeRegionId: activeId };
      } else {
        const withActiveRegion = {
          ...updated,
          regions: updated.regions.map((region) => region.id === activeId
            ? { ...region, prefix: updated.prefix, prefixEnabled: updated.prefixEnabled,
                states: updated.states, includeFolders: updated.includeFolders, retiredTags: updated.retiredTags,
                workflowFolder: updated.workflowFolder, workflowInitialized: updated.workflowInitialized }
            : region),
        };
        next = syncActiveRegion(rememberReplacedTags(previous, withActiveRegion));
      }
      await this.saveData(next);
      if (this.settings.activeRegionId !== previous.activeRegionId) {
        const activeRegionId = this.settings.activeRegionId;
        const active = regionSnapshot(next, activeRegionId ?? "");
        this.settings = active ? { ...next, ...active, activeRegionId } : next;
        return;
      }
      this.settings = next;
      if (this.stopped) return;
      this.updateCommandNames();
      this.updateStatusBar();
      this.refresh();
      const mappingChanged = JSON.stringify(previous.includeFolders) !== JSON.stringify(next.includeFolders) ||
        JSON.stringify(this.syncMapping(previous)) !== JSON.stringify(this.syncMapping(next));
      if (mappingChanged) {
        this.clearSyncQueue();
        this.reconcile();
      }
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
      createFolder: (path: string) => {
        if (this.readOnly) throw new Error(this.text.readOnlyNotice);
        return this.app.vault.createFolder(path);
      },
    };
  }

  async initializeFolders(): Promise<void> {
    if (this.readOnly) { new Notice(this.text.readOnlyNotice); return; }
    await this.updateSettings((current) => initializeWorkflow(current, this.folderOperations(), this.uiLanguage(),
      !current.workflowInitialized && current.states.some((state) => Boolean(state.folder))));
    if (!this.stopped) this.settingsTab?.refresh();
  }

  async addStateFolder(state: State, settings: Settings): Promise<State> {
    if (this.readOnly) throw new Error(this.text.readOnlyNotice);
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
    return inScope(file.path, this.scoped());
  }

  private readonly folderExists = (path: string): boolean => this.app.vault.getAbstractFileByPath(path) instanceof TFolder;

  info(file: TFile, display = false): Status {
    const status = scopedFolderStatus(file.path, this.settings, this.panelRegionId, this.folderExists);
    if (display && status.kind === "blocked" && regionForNote(this.settings, file.path) === this.panelRegionId) {
      return folderStatus(file.path, this.scoped(), this.folderExists);
    }
    return status.kind === "state" ? { kind: "state", state: status.state } : { kind: "unmarked" };
  }

  canAssign(file: TFile): boolean {
    const authoritative = authoritativeRegionForPath(this.settings, file.path);
    return authoritative.kind === "unmarked" ||
      (authoritative.kind === "state" || authoritative.kind === "scoped") &&
        authoritative.regionId === this.panelRegionId;
  }

  groups(): Map<string, TFile[]> {
    const groups = new Map<string, TFile[]>();
    for (const state of this.scoped().states) groups.set(groupKey({ kind: "state", state }), []);
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isManaged(file)) groups.get(groupKey(this.info(file, true)))?.push(file);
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
        const plan = followAllRegionFolderMove(current, from, to);
        if (plan.result !== "ok") throw new Error(plan.result);
        changed = JSON.stringify(plan.settings.regions) !== JSON.stringify(current.regions) ||
          JSON.stringify(plan.settings.states) !== JSON.stringify(current.states) ||
          JSON.stringify(plan.settings.includeFolders) !== JSON.stringify(current.includeFolders) ||
          plan.settings.workflowFolder !== current.workflowFolder;
        const active = regionSnapshot(plan.settings, plan.settings.activeRegionId ?? "");
        return active ? { ...plan.settings, ...active } : plan.settings;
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
    if (this.readOnly || this.info(file).kind !== "state" || this.syncQueue.has(file)) return;
    const snapshot = this.scoped();
    this.syncQueue.set(file, { attempt: 0, due: Date.now() + delay, regionId: this.panelRegionId });
    this.syncSnapshots.set(file, snapshot);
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
        if (!this.ready || this.readOnly) {
          this.clearSyncQueue();
          break;
        }
        if (this.syncQueue.get(file) !== job) continue;
        if (this.busy.has(file)) {
          job.due = Date.now() + 120;
          continue;
        }
        this.syncQueue.delete(file);
        if (job.regionId !== this.panelRegionId || this.info(file).kind !== "state" ||
            this.app.vault.getAbstractFileByPath(file.path) !== file) continue;
        this.busy.add(file);
        try {
          const result = await this.syncTags(file);
          if (result === "invalid") {
            this.reportSyncError(file, this.text.invalid);
          } else {
            this.syncErrors.delete(file);
          }
        } catch {
          if (!this.ready || this.readOnly || job.regionId !== this.panelRegionId ||
              this.syncQueue.has(file)) continue;
          if (job.attempt < 3) {
            this.syncQueue.set(file, { attempt: job.attempt + 1, due: Date.now() + 250 * 2 ** job.attempt,
              regionId: job.regionId });
          }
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
    const regionId = this.panelRegionId;
    const generation = this.syncGeneration;
    const snapshot = this.syncSnapshots.get(file) ?? regionSnapshot(this.settings, regionId);
    let result: "write" | "same" | "invalid" | undefined;
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        if (this.stopped || this.readOnly || this.syncGeneration !== generation ||
            this.panelRegionId !== regionId || !snapshot) {
          result = "same"; throw skipped;
        }
        if (file.path !== path || file.stat.mtime !== modified || this.app.vault.getAbstractFileByPath(path) !== file) {
          throw new Error(this.text.changedNote);
        }
        const authoritative = authoritativeRegionForPath(this.settings, path);
        if (authoritative.kind !== "state" || authoritative.regionId !== regionId) { result = "same"; throw skipped; }
        const status = scopedFolderStatus(path, this.settings, regionId, this.folderExists);
        if (status.kind !== "state") { result = "same"; throw skipped; }
        const plan = planTagUpdate(frontmatter.tags, status.state, snapshot.states, snapshot.retiredTags);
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
      ...this.scoped().states.map((state) => `${stateLabel(state)}: ${counts.get(groupKey({ kind: "state", state }))?.length ?? 0}`),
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

  private async relocate(file: TFile, move: Extract<ReturnType<typeof archiveTarget>, { result: "move" }>,
    regionId: string) {
    const { vault } = this.app;
    const key = move.destination.toLowerCase();
    if (this.destinations.has(key)) return "moveBusy";
    const source = file.path;
    const generation = this.syncGeneration;
    this.destinations.add(key);
    try {
      return await moveArchive(move, {
        exists: (path) => vault.adapter.exists(path),
        isFolder: this.folderExists,
        rename: async (path) => {
          const authoritative = authoritativeRegionForPath(this.settings, path);
          if (this.stopped || this.readOnly || this.panelRegionId !== regionId ||
              this.syncGeneration !== generation || file.path !== source ||
              vault.getAbstractFileByPath(source) !== file || !this.folderExists(move.folder) ||
              authoritative.kind !== "state" || authoritative.regionId !== regionId ||
              !this.canAssign(file)) return false;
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
    if (this.readOnly) { new Notice(text.readOnlyNotice); return; }
    const regionId = this.panelRegionId;
    const snapshot = regionSnapshot(this.settings, regionId);
    const target = snapshot?.states.find((state) => state.id === targetId);
    if (!target) { new Notice(text.stateUnavailable); return; }
    if (!this.isManaged(file)) { new Notice(text.outside); return; }
    if (this.busy.has(file)) { new Notice(text.busy); return; }
    const authoritative = authoritativeRegionForPath(this.settings, file.path);
    if (authoritative.kind === "state" && authoritative.regionId !== regionId ||
        authoritative.kind === "scoped" && authoritative.regionId !== regionId ||
        authoritative.kind === "blocked") {
      new Notice(text.outside);
      return;
    }
    const move = archiveTarget(file.path, target, snapshot!, this.folderExists);
    if (move.result !== "move") { new Notice(text[move.result]); return; }
    this.busy.add(file);
    try {
      const result = await this.relocate(file, move, regionId);
      if (result !== "moved") { new Notice(text[result]); return; }
      this.enqueueSync(file);
      new Notice(`${text.moved}: ${move.folder}`);
    } finally {
      this.busy.delete(file);
      this.refresh();
    }
  }

  confirmDelete(file: TFile): void {
    if (this.readOnly || !this.settings.showDelete || !this.isManaged(file)) return;
    const path = file.path;
    const regionId = this.panelRegionId;
    const modal = new DeleteModal(this, file, () => this.trash(file, path, regionId), () => this.modals.delete(modal));
    this.modals.add(modal);
    modal.open();
  }

  private async trash(file: TFile, path: string, regionId?: string): Promise<void> {
    if (this.readOnly) { new Notice(this.text.readOnlyNotice); return; }
    if (this.busy.has(file)) { new Notice(this.text.busy); return; }
    if (!this.metadata(file) || this.indexing.has(file)) { new Notice(this.text.indexing); return; }
    this.busy.add(file);
    try {
      const { vault } = this.app;
      const configPath = `${vault.configDir}/app.json`;
      const config: unknown = await vault.adapter.exists(configPath)
        ? JSON.parse(await vault.adapter.read(configPath)) : {};
      if (!isTrashEnabled(config)) { new Notice(this.text.trashDisabled); return; }
      const authoritative = authoritativeRegionForPath(this.settings, path);
      if (this.stopped || this.readOnly || vault.getAbstractFileByPath(path) !== file || file.path !== path ||
          !this.settings.showDelete || !this.isManaged(file) || this.indexing.has(file) ||
          authoritative.kind !== "state" || authoritative.regionId !== regionId ||
          this.panelRegionId !== regionId) {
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

  getItems(): State[] {
    return this.plugin.settings.regions.find((region) => region.id === this.plugin.panelRegionId)?.states ?? [];
  }
  getItemText(state: State): string {
    const label = stateLabel(state);
    return label === state.tag ? state.tag : `${label} (${state.tag})`;
  }
  onChooseItem(state: State): void { void this.plugin.setStatus(this.file, state.id); }
}

class RegionPicker extends FuzzySuggestModal<Region> {
  constructor(private readonly plugin: ReadingStatus) {
    super(plugin.app);
    this.setPlaceholder(plugin.text.switchRegion);
  }

  getItems(): Region[] { return this.plugin.settings.regions; }
  getItemText(region: Region): string {
    const name = this.plugin.regionName(region);
    return region.workflowFolder ? `${name} (${region.workflowFolder})` : name;
  }
  onChooseItem(region: Region): void { this.plugin.switchPanelRegion(region.id); }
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
    const states = this.plugin.settings.regions.find((region) => region.id === this.plugin.panelRegionId)?.states ?? [];
    const assignable = this.plugin.canAssign(file);
    const choices = this.plugin.readOnly || !assignable ? []
      : states.filter((state) => status.kind !== "state" || state.id !== status.state.id);
    const hasDelete = current && assignable && this.plugin.settings.showDelete && !this.plugin.readOnly;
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
    const status = this.plugin.info(file, true);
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
    if (this.plugin.settings.regions.length > 1) this.plugin.renderRegionTabs(root, true);
    if (this.plugin.readOnly) {
      root.createDiv({ cls: "rsp-readonly-notice", text: text.readOnlyNotice });
    }
    this.current(root);
    const states = this.plugin.settings.regions.find((region) => region.id === this.plugin.panelRegionId)?.states ?? [];
    const statuses: Status[] = states.map((state): Status => ({ kind: "state", state }));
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
