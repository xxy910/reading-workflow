import { DropdownComponent, FuzzySuggestModal, Modal, Notice, PluginSettingTab, setIcon, setTooltip, Setting, TextComponent, TFolder, ToggleComponent } from "obsidian";
import type { App } from "obsidian";
import {
  cleanFolder, cleanPrefix, cleanTag, colors, defaultPrefix, defaultSettings, duplicateFolder, localizeDefaultStates,
  makeTag, stateLabel, syncDefaultTags, tagKey, validateRegions, validateTagMappings,
} from "./core";
import type { Language, Region, Settings, State } from "./core";
import type ReadingStatus from "./main";
import { en } from "./en";

type Update = (settings: Settings) => Settings | Promise<Settings>;

class FolderPicker extends FuzzySuggestModal<TFolder> {
  constructor(app: App, placeholder: string, private readonly chosen: (path: string) => void) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems(): TFolder[] {
    return this.app.vault.getAllFolders().filter((folder) => !folder.isRoot())
      .sort((first, second) => first.path.localeCompare(second.path));
  }

  getItemText(folder: TFolder): string { return folder.path; }
  onChooseItem(folder: TFolder): void { this.chosen(folder.path); }
}

class InvalidField extends Error {}

class RegionDeleteModal extends Modal {
  constructor(app: App, private readonly text: typeof en, private readonly name: string, private readonly confirm: () => Promise<void>) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.text.deleteRegion);
    this.contentEl.createEl("p", { text: `${this.text.deleteRegionConfirm} ${this.name}` });
    const actions = this.contentEl.createDiv({ cls: "modal-button-container rsp-actions" });
    actions.createEl("button", { text: this.text.cancel }).addEventListener("click", () => this.close());
    actions.createEl("button", { cls: "mod-warning", text: this.text.deleteRegion }).addEventListener("click", () => {
      this.close();
      void this.confirm();
    });
  }
}

export class ReadingSettingsTab extends PluginSettingTab {
  private fieldNumber = 0;
  private readonly newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  private picker?: FolderPicker;
  private cancelDrag?: () => void;

  constructor(app: App, private readonly plugin: ReadingStatus) {
    super(app, plugin);
    plugin.register(() => this.hide());
  }

  private get text() { return this.plugin.text; }

  display(): void {
    this.cancelDrag?.();
    this.containerEl.empty();
    this.containerEl.addClass("rsp-settings");
    new Setting(this.containerEl).setName(this.text.title).setHeading().setClass("rsp-settings-title");
    this.regionSettings();
    this.scope();
    this.stateSettings();
    this.interface();
  }

  hide(): void {
    this.cancelDrag?.();
    this.picker?.close();
    this.picker = undefined;
  }

  refresh(): void {
    if (this.containerEl?.isConnected && this.containerEl.classList.contains("rsp-settings")) this.display();
  }

  private section(title: string): HTMLElement {
    const section = this.containerEl.createEl("section", { cls: "rsp-setting-section" });
    new Setting(section).setName(title).setHeading().setClass("rsp-section-title");
    return section;
  }

  private regionSettings(): void {
    const text = this.text;
    const section = this.section(text.regions);
    const bar = section.createDiv({ cls: "rsp-region-bar" });
    this.plugin.renderRegionTabs(bar);
    const add = bar.createEl("button", {
      cls: "rsp-add-region", text: "+", attr: { type: "button", "aria-label": text.newRegion, title: text.newRegion },
    });
    const feedback = this.feedback(section);
    add.addEventListener("click", () => void this.save(feedback, (current) => {
      const region = this.newRegion(current);
      const regions = [...current.regions, region];
      if (validateRegions({ regions }).length) throw new InvalidField(text.regionConflict);
      return { ...current, regions, activeRegionId: region.id };
    }).then((saved) => { if (saved) this.display(); }));

    const { regions, activeRegionId } = this.plugin.settings;
    const region = regions.find(({ id }) => id === activeRegionId);
    if (!region) return;
    if (regions.length > 1) {
      section.createEl("p", { cls: "rsp-section-description", text: text.regionHelp });
    }
    const edit = section.createEl("details", { cls: "rsp-region-edit" });
    edit.createEl("summary", { text: text.editRegion });
    const controls = edit.createDiv({ cls: "rsp-region-controls" });
    const currentName = this.plugin.regionName(region);
    const name = new TextComponent(controls).setValue(currentName);
    name.inputEl.setAttribute("aria-label", text.regionName);
    const rename = controls.createEl("button", { text: text.renameRegion, attr: { type: "button" } });
    const saveName = async () => {
      const value = name.inputEl.value.trim();
      if (!value || value === currentName) {
        name.setValue(currentName);
        return;
      }
      const saved = await this.save(feedback, (current) => ({
        ...current, regions: current.regions.map((entry) => entry.id === region.id
          ? { ...entry, name: value, defaultName: undefined } : entry),
      }));
      if (saved) this.display();
    };
    rename.addEventListener("click", () => void saveName());
    name.inputEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) void saveName();
    });
    if (regions.length <= 1) return;
    const remove = controls.createEl("button", { text: text.deleteRegion, attr: { type: "button" } });
    remove.addEventListener("click", () => {
      new RegionDeleteModal(this.plugin.app, text, currentName, async () => {
        const saved = await this.save(feedback, (current) => {
          if (current.regions.length <= 1) throw new InvalidField(text.keepRegion);
          const remaining = current.regions.filter(({ id }) => id !== region.id);
          if (validateRegions({ regions: remaining }).length) throw new InvalidField(text.regionConflict);
          return { ...current, regions: remaining,
            activeRegionId: current.activeRegionId === region.id ? remaining[0].id : current.activeRegionId };
        });
        if (saved) this.display();
      }).open();
    });
  }

  private newRegion(current: Settings): Region {
    const number = current.regions.length + 1;
    const states = defaultSettings(this.plugin.uiLanguage()).states.map((state) => ({
      ...state, folder: "", tag: makeTag(stateLabel(state), current.prefixEnabled, current.prefix),
    }));
    return {
      id: this.newId(), name: `${this.text.newRegion} ${number}`, workflowFolder: "",
      prefix: current.prefix, prefixEnabled: current.prefixEnabled,
      states, includeFolders: [], retiredTags: [], workflowInitialized: false,
    };
  }

  private field(parent: HTMLElement, name: string) {
    const field = parent.createDiv({ cls: "rsp-field" });
    const row = new Setting(field).setName(name);
    return { row, feedback: this.feedback(field) };
  }

  private feedback(parent: HTMLElement): HTMLElement {
    return parent.createDiv({
      cls: "rsp-field-error",
      attr: { id: `rsp-field-${++this.fieldNumber}`, role: "status" },
    });
  }

  private async save(feedback: HTMLElement, update: Update, input?: HTMLElement): Promise<boolean> {
    feedback.setText("");
    input?.removeAttribute("aria-invalid");
    try {
      await this.plugin.updateSettings(update);
      return true;
    } catch (error) {
      feedback.setText(error instanceof InvalidField ? error.message : this.text.saveError);
      input?.setAttribute("aria-invalid", "true");
      return false;
    }
  }

  private chooseFolder(chosen: (path: string) => void): void {
    this.picker?.close();
    this.picker = new FolderPicker(this.app, this.text.folderSearch, chosen);
    this.picker.open();
  }

  private scope(): void {
    const text = this.text;
    const section = this.section(text.scope);
    section.createEl("p", { cls: "rsp-section-description rsp-scope-hint", text: text.scopeAllHint });
    const card = section.createDiv({ cls: "rsp-scope-card" });
    const actions = card.createDiv({ cls: "rsp-scope-actions" });
    const values = actions.createDiv({ cls: "rsp-setting-values" });
    const choose = actions.createEl("button", { text: text.chooseFolder, attr: { type: "button" } });
    const feedback = this.feedback(card);
    const render = () => {
      values.empty();
      const folders = this.plugin.settings.includeFolders;
      if (!folders.length) values.createSpan({ cls: "rsp-scope-empty", text: text.scopeEmpty });
      for (const value of folders) {
        const item = values.createDiv({ cls: "rsp-setting-value" });
        item.createSpan({ text: value });
        if (!(this.app.vault.getAbstractFileByPath(value) instanceof TFolder)) {
          item.createSpan({ cls: "rsp-missing", text: text.missingFolderBadge });
        }
        const remove = item.createEl("button", {
          cls: "rsp-remove",
          attr: { type: "button", "aria-label": `${text.remove}: ${value}` },
          text: "×",
        });
        remove.addEventListener("click", () => {
          void this.save(feedback, (current) => ({
            ...current, includeFolders: current.includeFolders.filter((entry) => entry !== value),
          }))
            .then((saved) => { if (saved) render(); });
        });
      }
    };
    const add = async (value: string) => {
      const saved = await this.save(feedback, (current) => {
        const normalized = cleanFolder(value);
        if (!normalized) throw new InvalidField(text.badPath);
        if (current.includeFolders.includes(normalized)) throw new InvalidField(text.duplicateItem);
        return { ...current, includeFolders: [...current.includeFolders, normalized] };
      });
      if (saved) render();
    };
    choose.addEventListener("click", () => this.chooseFolder((path) => void add(path)));
    render();
  }

  private stateSettings(): void {
    const text = this.text;
    const section = this.section(text.mappings);
    section.createEl("p", { cls: "rsp-section-description rsp-state-guide", text: text.folderWorkflow });
    this.prefixSettings(section);
    section.createEl("p", { cls: "rsp-section-description rsp-state-guide", text: text.stateOrderHelp });
    const cards = section.createDiv({ cls: "rsp-state-list" });
    const orderFeedback = this.feedback(section);
    const render = () => {
      this.cancelDrag?.();
      cards.empty();
      const states = this.plugin.settings.states;
      if (cards.parentElement !== section) return;
      states.forEach((state) => this.stateRow(cards, state, states.length, orderFeedback, render));
    };
    render();
    const add = section.createEl("button", {
      cls: "rsp-add-state", text: `+ ${text.newState}`, attr: { type: "button" },
    });
    const addState = async () => {
      const id = this.newId();
      if (await this.save(orderFeedback, async (current) => {
        let number = 1;
        const label = text.newStateLabel;
        let name = label;
        while (current.states.some((state) => tagKey(state.tag) === tagKey(makeTag(name, current.prefixEnabled, current.prefix)))) {
          name = `${label} ${++number}`;
        }
        const color = colors.find((choice) => !current.states.some((state) => state.color === choice)) ?? colors[0];
        const state: State = {
          id, tag: makeTag(name, current.prefixEnabled, current.prefix), label: name,
          labelCustom: true, tagCustom: false, color, folder: "", defaultExpanded: true,
        };
        try {
          return { ...current, states: [...current.states, await this.plugin.addStateFolder(state, current)] };
        } catch {
          throw new InvalidField(text.workflowSetupError);
        }
      })) {
        render();
        cards.lastElementChild?.querySelector("input")?.focus();
      }
    };
    add.addEventListener("click", () => void addState());
  }

  private prefixSettings(parent: HTMLElement): void {
    const text = this.text;
    const regionId = this.plugin.settings.activeRegionId;
    const { row, feedback } = this.field(parent, text.prefix);
    const preview = row.descEl.createDiv({ cls: "rsp-prefix-preview" });
    row.addToggle((toggle) => {
      toggle.toggleEl.setAttribute("aria-label", text.prefixEnabled);
      toggle.setValue(this.plugin.settings.prefixEnabled).onChange(async (value) => {
        const saved = await this.save(feedback, (current) => {
          if (current.activeRegionId !== regionId) return current;
          const states = syncDefaultTags(current, value);
          const error = validateTagMappings(states);
          if (error) throw new InvalidField(text[error]);
          return { ...current, prefixEnabled: value, states };
        });
        if (saved) this.refreshTags();
        else {
          toggle.setValue(this.plugin.settings.prefixEnabled);
        }
      });
    });
    const prefixValue = row.controlEl.createDiv({ cls: "rsp-prefix-value" });
    prefixValue.createSpan({ text: text.prefixValue, attr: { "aria-hidden": "true" } });
    const input = new TextComponent(prefixValue);
    input.setValue(this.plugin.settings.prefix);
    input.setPlaceholder(defaultPrefix);
    input.inputEl.setAttribute("aria-label", text.prefixValue);
    let requested = this.plugin.settings.prefix;
    const commit = () => {
      if (input.inputEl.value === requested && !input.inputEl.hasAttribute("aria-invalid")) return;
      const value = input.inputEl.value;
      requested = value;
      void this.save(feedback, (current) => {
        if (current.activeRegionId !== regionId) return current;
        const prefix = cleanPrefix(value);
        if (prefix === null) throw new InvalidField(text.badPrefix);
        const states = syncDefaultTags(current, undefined, prefix);
        const error = validateTagMappings(states);
        if (error) throw new InvalidField(text[error]);
        return { ...current, prefix, states };
      }, input.inputEl).then((saved) => {
        if (!saved || requested !== value) return;
        input.setValue(requested = this.plugin.settings.prefix);
        this.refreshTags();
      });
    };
    input.inputEl.addEventListener("blur", commit);
    input.inputEl.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      commit();
    });
    this.updatePrefixPreview(preview);
  }

  private updatePrefixPreview(preview = this.containerEl.querySelector<HTMLElement>(".rsp-prefix-preview")): void {
    const sample = this.plugin.settings.states.find((state) => !state.tagCustom && state.label);
    preview?.setText(sample ? `${this.text.prefixPreview}: ${sample.tag}` : "");
  }

  private refreshTags(): void {
    for (const card of Array.from(this.containerEl.querySelectorAll<HTMLElement>(".rsp-state-settings"))) {
      const state = this.plugin.settings.states.find(({ id }) => id === card.dataset.stateId);
      const input = card.querySelector<HTMLInputElement>('[data-field="tag"]');
      if (state && input && input !== input.ownerDocument.activeElement && !input.hasAttribute("aria-invalid")) input.value = state.tag;
    }
    this.updatePrefixPreview();
  }

  private destination(parent: HTMLElement, state: State, feedback: HTMLElement): void {
    const text = this.text;
    const row = parent.createDiv({ cls: "rsp-state-destination" });
    const pathDisplay = row.createDiv({ cls: "rsp-destination-path", attr: { role: "group", "aria-label": text.destination } });
    const render = () => {
      pathDisplay.empty();
      const value = this.plugin.settings.states.find(({ id }) => id === state.id)?.folder;
      pathDisplay.toggleClass("rsp-no-folder", !value);
      pathDisplay.createSpan({ cls: "rsp-folder-path", text: value || text.noFolder });
      if (value && !(this.app.vault.getAbstractFileByPath(value) instanceof TFolder)) {
        pathDisplay.createSpan({ cls: "rsp-missing", text: text.missingFolderBadge });
      }
      if (value && duplicateFolder(this.plugin.settings.states, value, state.id)) {
        pathDisplay.createSpan({ cls: "rsp-missing", text: text.duplicateFolderBadge });
      }
      if (!value) return;
      const clear = pathDisplay.createEl("button", {
        cls: "rsp-remove", text: "×", attr: { type: "button", "aria-label": `${text.remove}: ${text.destination}` },
      });
      clear.addEventListener("click", () => void savePath(""));
    };
    const savePath = async (value: string) => {
      if (await this.save(feedback, this.editState(state.id, (settings) => {
        const path = cleanFolder(value);
        if (path === null || (path && !(this.app.vault.getAbstractFileByPath(path) instanceof TFolder))) {
          throw new InvalidField(text.badPath);
        }
        if (duplicateFolder(settings.states, path, state.id)) throw new InvalidField(text.duplicateFolder);
        return { folder: path };
      }))) {
        render();
        if (row.isConnected) this.display();
      }
    };
    row.createEl("button", { text: text.chooseFolder, attr: { type: "button" } })
      .addEventListener("click", () => this.chooseFolder((path) => void savePath(path)));
    render();
  }

  private stateRow(parent: HTMLElement, state: State, count: number, orderFeedback: HTMLElement, render: () => void): void {
    const text = this.text;
    const card = parent.createDiv({ cls: `rsp-state-settings rsp-color-${state.color}`, attr: { "data-state-id": state.id } });
    const main = card.createDiv({ cls: "rsp-state-main" });
    const tagFeedback = this.feedback(card);
    const labelFeedback = this.feedback(card);
    const feedback = this.feedback(card);
    const handle = main.createEl("button", {
      cls: "rsp-state-handle rsp-state-icon",
      attr: { type: "button", "aria-keyshortcuts": "ArrowUp ArrowDown" },
    });
    setIcon(handle, "grip-vertical");
    handle.disabled = count === 1;
    const labelHandle = (current: State) => {
      const label = `${text.reorderState}: ${stateLabel(current)}`;
      handle.setAttribute("aria-label", label);
      handle.title = label;
    };
    labelHandle(state);
    this.bindSort(parent, card, handle, state.id, orderFeedback);

    const savedValue = (key: "tag" | "label") => {
      const saved = this.plugin.settings.states.find(({ id }) => id === state.id);
      if (saved) labelHandle(saved);
      return saved?.[key];
    };
    const fields = main.createDiv({ cls: "rsp-state-inputs" });
    this.textField(fields, tagFeedback, text.stateTag, state.tag, (value) => this.editState(state.id, (settings) => {
      const tag = cleanTag(value);
      if (!tag) throw new InvalidField(text.badTag);
      if (settings.states.some((other) => other.id !== state.id && tagKey(other.tag) === tagKey(tag))) {
        throw new InvalidField(text.duplicateTag);
      }
      return { tag, tagCustom: true };
    }), () => savedValue("tag"), undefined, "tag");
    this.textField(fields, labelFeedback, text.stateLabel, state.label, (value) => this.editState(state.id, (settings, current) => {
      const label = value.trim();
      const tag = current.tagCustom || !label ? current.tag
        : makeTag(label, settings.prefixEnabled, settings.prefix);
      if (!cleanTag(tag)) throw new InvalidField(text.badTag);
      if (settings.states.some((other) => other.id !== state.id && tagKey(other.tag) === tagKey(tag))) {
        throw new InvalidField(text.duplicateTag);
      }
      return { label, labelCustom: true, tag };
    }), () => savedValue("label"), text.labelPlaceholder, "label", true);
    const controls = main.createDiv({ cls: "rsp-state-controls" });
    const palette = controls.createDiv({ cls: "rsp-state-palette" });
    palette.createSpan({ cls: "rsp-color-swatch", attr: { "aria-hidden": "true" } });
    const dropdown = new DropdownComponent(palette);
    dropdown.selectEl.setAttribute("aria-label", text.color);
    for (const color of colors) dropdown.addOption(color, text[color]);
    dropdown.setValue(state.color).onChange(async (value) => {
      const color = colors.find((choice) => choice === value);
      if (color && await this.save(feedback, this.editState(state.id, () => ({ color })))) {
        card.removeClasses(colors.map((choice) => `rsp-color-${choice}`));
        card.addClass(`rsp-color-${color}`);
      } else {
        dropdown.setValue(this.plugin.settings.states.find(({ id }) => id === state.id)?.color ?? state.color);
      }
    });
    const expanded = controls.createDiv({ cls: "rsp-state-expanded" });
    expanded.createSpan({ text: text.expandedShort, attr: { "aria-hidden": "true" } });
    const toggle = new ToggleComponent(expanded);
    toggle.toggleEl.setAttribute("aria-label", text.expanded);
    toggle.setValue(state.defaultExpanded).onChange(async (value) => {
      if (!await this.save(feedback, this.editState(state.id, () => ({ defaultExpanded: value })))) {
        toggle.setValue(this.plugin.settings.states.find(({ id }) => id === state.id)?.defaultExpanded ?? state.defaultExpanded);
      }
    });

    const remove = controls.createEl("button", {
      cls: "rsp-state-icon rsp-state-delete",
      attr: { type: "button", "aria-label": text.deleteState, title: count === 1 ? text.keepState : text.deleteState },
    });
    setIcon(remove, "trash-2");
    remove.disabled = count === 1;
    const deleteState = async () => {
      if (await this.save(feedback, (current) => current.states.length === 1 ? current
        : { ...current, states: current.states.filter(({ id }) => id !== state.id) })) {
        render();
      }
    };
    remove.addEventListener("click", () => void deleteState());
    this.destination(card, state, feedback);
    main.after(tagFeedback, labelFeedback);
    card.append(feedback);
  }

  private bindSort(list: HTMLElement, row: HTMLElement, handle: HTMLButtonElement, id: string, feedback: HTMLElement): void {
    const stateRows = () => Array.from(list.querySelectorAll<HTMLElement>(":scope > .rsp-state-settings"));
    const move = async (anchor: HTMLElement, after: boolean) => {
      if (!await this.save(feedback, (current) => {
        const state = current.states.find((entry) => entry.id === id);
        const remaining = current.states.filter((entry) => entry.id !== id);
        const index = remaining.findIndex((entry) => entry.id === anchor.dataset.stateId);
        if (!state || index < 0) return current;
        remaining.splice(index + Number(after), 0, state);
        if (remaining.every((entry, position) => entry === current.states[position])) return current;
        return { ...current, states: remaining };
      })) return;
      if (row.parentElement !== list || anchor.parentElement !== list) return;
      const rows = new Map(stateRows().map((child) => [child.dataset.stateId, child]));
      let next = list.firstElementChild;
      const restoreFocus = handle.ownerDocument.activeElement === handle;
      for (const state of this.plugin.settings.states) {
        const child = rows.get(state.id);
        if (!child) continue;
        if (child !== next) list.insertBefore(child, next);
        next = child.nextElementSibling;
      }
      if (restoreFocus && handle.isConnected) handle.focus({ preventScroll: true });
    };
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const after = event.key === "ArrowDown";
      const anchor = after ? row.nextElementSibling : row.previousElementSibling;
      if (anchor?.instanceOf(HTMLElement)) void move(anchor, after);
    });

    let drag: { pointer: number; start: number; anchor?: HTMLElement; after: boolean } | undefined;
    const clear = () => {
      if (!drag) return;
      const { pointer, anchor } = drag;
      drag = undefined;
      this.cancelDrag = undefined;
      anchor?.removeClasses(["rsp-drop-before", "rsp-drop-after"]);
      row.removeClass("rsp-dragging");
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    };
    handle.addEventListener("pointerdown", (event) => {
      if (handle.disabled || !event.isPrimary || event.button !== 0 || drag) return;
      handle.focus({ preventScroll: true });
      event.preventDefault();
      this.cancelDrag?.();
      handle.setPointerCapture(event.pointerId);
      drag = { pointer: event.pointerId, start: event.clientY, after: false };
      this.cancelDrag = clear;
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointer || (!drag.anchor && Math.abs(event.clientY - drag.start) < 4)) return;
      const others = stateRows().filter((child) => child !== row);
      const before = others.find((child) => {
        const bounds = child.getBoundingClientRect();
        return event.clientY < bounds.top + bounds.height / 2;
      });
      drag.anchor?.removeClasses(["rsp-drop-before", "rsp-drop-after"]);
      drag.anchor = before ?? others.at(-1);
      drag.after = !before;
      drag.anchor?.addClass(drag.after ? "rsp-drop-after" : "rsp-drop-before");
      row.addClass("rsp-dragging");
    });
    handle.addEventListener("pointerup", (event) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      const { anchor, after } = drag;
      clear();
      if (anchor) void move(anchor, after);
    });
    const cancel = (event: PointerEvent) => { if (event.pointerId === drag?.pointer) clear(); };
    handle.addEventListener("pointercancel", cancel);
    handle.addEventListener("lostpointercapture", cancel);
  }

  private editState(id: string, patch: (settings: Settings, state: State) => Partial<State>): Update {
    return (current) => {
      const state = current.states.find((entry) => entry.id === id);
      if (!state) return current;
      const changes = patch(current, state);
      return { ...current, states: current.states.map((state) => state.id === id ? { ...state, ...changes } : state) };
    };
  }

  private textField(parent: HTMLElement, feedback: HTMLElement, name: string, value: string,
    update: (value: string) => Update, saved: () => string | undefined, placeholder?: string, field?: string,
    help = false): void {
    const label = parent.createDiv({ cls: "rsp-state-input" });
    const heading = label.createSpan({ cls: "rsp-state-input-heading" });
    heading.createSpan({ text: name });
    if (help) {
      const anchor = heading.createSpan({ cls: "rsp-help-anchor" });
      const button = anchor.createEl("button", {
        cls: "rsp-help", text: "?", attr: { type: "button", "aria-label": this.text.labelHelp },
      });
      setTooltip(button, this.text.labelHelp, { placement: "right" });
      button.addEventListener("click", () => new Notice(this.text.labelHelp));
    }
    const control = new TextComponent(label);
    const input = control.inputEl;
    input.setAttribute("aria-label", name);
    input.setAttribute("aria-describedby", feedback.id);
    if (field) input.dataset.field = field;
    control.setValue(value);
    if (placeholder) control.setPlaceholder(placeholder);
    let requested = value;
    let pending = false;
    const commit = () => {
      if ((input.value === requested && pending) ||
        (input.value === saved() && !input.hasAttribute("aria-invalid"))) return;
      const submitted = input.value;
      requested = submitted;
      pending = true;
      void this.save(feedback, update(submitted), input).then((success) => {
        if (submitted !== requested) return;
        pending = false;
        if (!success) return;
        const normalized = saved();
        if (normalized !== undefined && input.value === submitted) input.value = requested = normalized;
        this.refreshTags();
      });
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      commit();
    });
  }

  private interface(): void {
    const text = this.text;
    const section = this.section(text.display);
    section.addClass("rsp-display-settings");
    const card = section.createDiv({ cls: "rsp-interface-card" });
    const language = this.field(card, text.language);
    language.row.addDropdown((dropdown) => {
      dropdown.selectEl.setAttribute("aria-label", text.language);
      dropdown.addOption("auto", text.auto).addOption("zh", text.zh).addOption("en", text.en)
        .setValue(this.plugin.settings.language).onChange(async (value) => {
          const next = value as Language;
          const saved = await this.save(language.feedback, (current) => {
            const localized = { ...current, language: next };
            const states = localizeDefaultStates(localized, this.plugin.uiLanguage(next));
            const error = validateTagMappings(states);
            if (error) throw new InvalidField(text[error]);
            return { ...localized, states };
          });
          if (saved) {
            if (section.isConnected) this.display();
          } else {
            dropdown.setValue(this.plugin.settings.language);
          }
        });
    });
    for (const key of ["showDelete", "showStatusBar"] as const) {
      const { row, feedback } = this.field(card, text[key]);
      row.addToggle((toggle) => {
        toggle.toggleEl.setAttribute("aria-label", text[key]);
        toggle.setValue(this.plugin.settings[key]).onChange(async (value) => {
          if (!await this.save(feedback, (current) => ({ ...current, [key]: value }))) {
            toggle.setValue(this.plugin.settings[key]);
          }
        });
      });
    }
    this.plugin.renderWorkflowSetup(card);
  }
}
