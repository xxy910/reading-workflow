export const colors = ["amber", "blue", "green", "violet", "rose", "teal", "orange", "slate"] as const;
export const defaultPrefix = "ReadFlow";
export const workflowRoot = "ReadFlow_阅读工作流";
export type Color = (typeof colors)[number];
export type Language = "auto" | "zh" | "en";
export interface State {
  id: string;
  tag: string;
  label: string;
  color: Color;
  folder: string;
  defaultExpanded: boolean;
  tagCustom?: boolean;
  labelCustom?: boolean;
}

export type Status = { kind: "state"; state: State } | { kind: "unmarked" };

export interface Settings {
  language: Language;
  prefixEnabled: boolean;
  prefix: string;
  states: State[];
  includeFolders: string[];
  retiredTags: string[];
  workflowFolder: string;
  workflowInitialized: boolean;
  legacyDefaultsMigrated: boolean;
  autoMove: boolean;
  showDelete: boolean;
  showStatusBar: boolean;
}

const defaultNames = {
  zh: ["待读", "在读", "归档"],
  en: ["To Read", "Reading", "Archived"],
} as const;

export function defaultStateLabel(id: string, language: "zh" | "en"): string | undefined {
  const index = ["todo", "doing", "done"].indexOf(id);
  return index < 0 ? undefined : defaultNames[language][index];
}

export function makeTag(name: string, prefixEnabled: boolean, prefix: string): string {
  const normalized = name.trim().replace(/^#/, "").trim().replace(/\s+/g, "_").toLowerCase();
  if (!normalized) return "";
  return prefixEnabled && prefix ? `${prefix}_${normalized}` : normalized;
}

function isDefaultTag(id: string, tag: string): boolean {
  const key = tagKey(tag);
  const candidates: string[] = [];
  for (const language of ["zh", "en"] as const) {
    const name = defaultStateLabel(id, language);
    if (!name) continue;
    candidates.push(name, makeTag(name, true, defaultPrefix));
    if (language === "en" && id === "done") candidates.push("Finished", "readflow_finished");
  }
  return candidates.some((candidate) => candidate && tagKey(candidate) === key);
}

function isDefaultLabel(id: string, label: string): boolean {
  const key = label.trim().toLowerCase();
  return (["zh", "en"] as const).some((language) => {
    const name = defaultStateLabel(id, language);
    return name !== undefined && name.toLowerCase() === key ||
      language === "en" && id === "done" && key === "finished";
  });
}

function isLegacyDefaultState(id: string, tag: string, label: string): boolean {
  const index = ["todo", "doing", "done"].indexOf(id);
  return index >= 0 && !label && tagKey(tag) === ["reading/to-read", "reading/reading", "reading/finished"][index];
}

export function cleanPrefix(value: string): string | null {
  const prefix = value.trim();
  if (!/^[\p{L}\p{M}\p{N}_-]+$/u.test(prefix) || /^\p{N}+$/u.test(prefix)) return null;
  return prefix;
}

export function validateTagMappings(states: State[]): "badTag" | "duplicateTag" | null {
  const seen = new Set<string>();
  for (const state of states) {
    const tag = cleanTag(state.tag);
    if (!tag) return "badTag";
    const key = tagKey(tag);
    if (seen.has(key)) return "duplicateTag";
    seen.add(key);
  }
  return null;
}

export function syncDefaultTags(
  settings: Settings,
  prefixEnabled = settings.prefixEnabled,
  prefix = settings.prefix,
): State[] {
  return settings.states.map((state) => {
    if (state.tagCustom || !state.label) return state;
    return { ...state, tag: makeTag(state.label, prefixEnabled, prefix) };
  });
}

export function localizeDefaultStates(settings: Settings, language: "zh" | "en"): State[] {
  return settings.states.map((state) => {
    const defaultLabel = defaultStateLabel(state.id, language);
    if (!defaultLabel) return state;
    const label = state.labelCustom ? state.label : defaultLabel;
    const tag = state.tagCustom || !label.trim()
      ? state.tag
      : makeTag(label, settings.prefixEnabled, settings.prefix);
    return { ...state, label, tag };
  });
}

export function defaultSettings(language: "zh" | "en" = "zh"): Settings {
  const names = defaultNames[language];
  return {
    language: "auto",
    prefixEnabled: true,
    prefix: defaultPrefix,
    states: [
      { id: "todo", tag: makeTag(names[0], true, defaultPrefix), label: names[0], color: "amber", folder: "", defaultExpanded: true, tagCustom: false, labelCustom: false },
      { id: "doing", tag: makeTag(names[1], true, defaultPrefix), label: names[1], color: "blue", folder: "", defaultExpanded: true, tagCustom: false, labelCustom: false },
      { id: "done", tag: makeTag(names[2], true, defaultPrefix), label: names[2], color: "green", folder: "", defaultExpanded: true, tagCustom: false, labelCustom: false },
    ],
    includeFolders: [],
    retiredTags: [],
    workflowFolder: workflowRoot,
    workflowInitialized: false,
    legacyDefaultsMigrated: true,
    autoMove: false,
    showDelete: false,
    showStatusBar: true,
  };
}

type FolderOperations = {
  exists: (path: string) => Promise<boolean>;
  isFolder: (path: string) => boolean;
  createFolder: (path: string) => Promise<unknown>;
};

async function ensureFolder(path: string, operations: FolderOperations): Promise<void> {
  if (!await operations.exists(path)) await operations.createFolder(path);
  if (!operations.isFolder(path)) throw new Error(`Not a folder: ${path}`);
}

export async function initializeWorkflow(
  settings: Settings, operations: FolderOperations, language: "zh" | "en" = "zh",
): Promise<Settings> {
  const defaults = defaultSettings(language);
  const states: State[] = [];
  await ensureFolder(settings.workflowFolder, operations);
  for (const state of defaults.states) {
    const folder = workflowFolderPath(settings.workflowFolder, state, states.length + 1);
    await ensureFolder(folder, operations);
    states.push({ ...state, folder });
  }
  const includeFolders = inScope(`${settings.workflowFolder}/note.md`, settings) ? settings.includeFolders
    : [...settings.includeFolders, settings.workflowFolder];
  return { ...settings, states, prefix: defaults.prefix, prefixEnabled: defaults.prefixEnabled, includeFolders, workflowInitialized: true };
}

export async function addWorkflowFolder(state: State, settings: Settings, operations: FolderOperations): Promise<State> {
  if (!settings.workflowInitialized) return state;
  await ensureFolder(settings.workflowFolder, operations);
  const reserved = new Set(settings.states.map(({ folder }) => folder.toLowerCase()));
  const base = workflowFolderPath(settings.workflowFolder, state, settings.states.length + 1);
  let folder = base;
  let suffix = 1;
  while (reserved.has(folder.toLowerCase()) || await operations.exists(folder)) {
    folder = `${base} (${++suffix})`;
  }
  await ensureFolder(folder, operations);
  return { ...state, folder };
}

function workflowFolderPath(root: string, state: State, order: number): string {
  const name = stateLabel(state).replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim().replace(/[. ]+$/, "") || "State";
  const prefix = String(order).padStart(2, "0");
  return `${root}/${prefix}_${name}`;
}

export function tagKey(value: string): string {
  return tagText(value).toLowerCase();
}

function tagText(value: string): string {
  return value.trim().replace(/^#/, "").trim();
}

export function stateLabel(state: State): string {
  return state.label.trim() || state.tag;
}

export function interfaceLanguage(language: Language, obsidianLocale: string): "zh" | "en" {
  if (language !== "auto") return language;
  return /^zh(?:-cn|-hans(?:-[a-z]{2})?)?$/i.test(obsidianLocale) ? "zh" : "en";
}

export function cleanTag(value: string): string | null {
  const tag = tagText(value);
  if (!/^[\p{L}\p{M}\p{N}_.-]+(?:\/[\p{L}\p{M}\p{N}_.-]+)*$/u.test(tag)) return null;
  return /\p{L}|\p{M}|[_./-]/u.test(tag) ? tag : null;
}

export function cleanFolder(value: string): string | null {
  const path = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!path) return value.trim() === "" ? "" : null;
  const parts = path.split("/");
  return parts.every((part) => part && part.trim() === part && part !== "." &&
    part !== ".." && !/[<>:"|?*\p{Cc}]/u.test(part)) ? path : null;
}

export function parseTags(value: unknown): string[] | null {
  if (value === undefined || value === null || value === "") return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every((tag: unknown) => typeof tag === "string")) {
    return value.slice();
  }
  return null;
}

export function rememberReplacedTags(previous: Settings, next: Settings): Settings {
  const activeTags = new Set(next.states.map(({ tag }) => tagKey(tag)));
  const retiredTags = new Set(previous.retiredTags);
  for (const { tag } of previous.states) {
    const key = tagKey(tag);
    if (!activeTags.has(key)) retiredTags.add(key);
  }
  return { ...next, retiredTags: [...retiredTags].filter((tag) => !activeTags.has(tag)) };
}

export function followFolderMove(settings: Settings, from: string, to: string): Settings {
  const source = cleanFolder(from);
  const destination = cleanFolder(to);
  if (!source || !destination || source === destination) return settings;
  const follow = (path: string) => path === source || path.startsWith(`${source}/`)
    ? `${destination}${path.slice(source.length)}` : path;
  const states = settings.states.map((state) => {
    const folder = follow(state.folder);
    return folder === state.folder ? state : { ...state, folder };
  });
  const includeFolders = settings.includeFolders.map(follow);
  const workflowFolder = follow(settings.workflowFolder);
  if (workflowFolder === settings.workflowFolder && states.every((state, index) => state === settings.states[index]) &&
      includeFolders.every((folder, index) => folder === settings.includeFolders[index])) return settings;
  return { ...settings, states, includeFolders: [...new Set(includeFolders)], workflowFolder };
}

export function planTagUpdate(value: unknown, target: State, states: State[], retiredTags: string[] = []) {
  const tags = parseTags(value);
  if (!tags) return { result: "invalid" } as const;
  const keys = new Set([...states.map((state) => tagKey(state.tag)), ...retiredTags]);
  const currentTags = tags.filter((tag) => keys.has(tagKey(tag)));
  if (currentTags.length === 1 && currentTags[0] === target.tag) return { result: "same" } as const;
  return { result: "write", tags: [...tags.filter((tag) => !keys.has(tagKey(tag))), target.tag] } as const;
}

export function inScope(path: string, settings: Settings): boolean {
  if (!path.toLowerCase().endsWith(".md")) return false;
  const folders = settings.includeFolders;
  return folders.length === 0 || folders.some((folder) => path.startsWith(`${folder}/`));
}

export function duplicateFolder(states: State[], folder: string, exceptId: string): boolean {
  return Boolean(folder) && states.some((state) =>
    state.id !== exceptId && state.folder.toLowerCase() === folder.toLowerCase());
}

export function folderStatus(path: string, settings: Settings, folderExists: (path: string) => boolean): Status {
  if (!inScope(path, settings)) return { kind: "unmarked" };
  let match: State | undefined;
  for (const state of settings.states) {
    const { folder } = state;
    if (!folder || !path.startsWith(`${folder}/`) || !folderExists(folder)) continue;
    if (!match || folder.length > match.folder.length) match = state;
  }
  if (!match || duplicateFolder(settings.states, match.folder, match.id)) return { kind: "unmarked" };
  return { kind: "state", state: match };
}

export function archiveTarget(path: string, target: State, settings: Settings, folderExists: (path: string) => boolean) {
  if (!target.folder || !folderExists(target.folder) || duplicateFolder(settings.states, target.folder, target.id)) {
    return { result: "invalidDestination" } as const;
  }
  const current = folderStatus(path, settings, folderExists);
  if (current.kind === "state" && current.state.id === target.id) return { result: "alreadyThere" } as const;
  const destination = `${target.folder}/${path.slice(path.lastIndexOf("/") + 1)}`;
  if (!inScope(destination, settings)) return { result: "outsideDestination" } as const;
  return { result: "move", folder: target.folder, destination } as const;
}

export async function moveArchive(
  move: Extract<ReturnType<typeof archiveTarget>, { result: "move" }>,
  operations: {
    exists: (path: string) => Promise<boolean>;
    isFolder: (path: string) => boolean;
    rename: (path: string) => Promise<boolean>;
  },
): Promise<"moved" | "collision" | "moveError"> {
  try {
    if (!operations.isFolder(move.folder)) return "moveError";
    if (await operations.exists(move.destination)) return "collision";
    return await operations.rename(move.destination) ? "moved" : "moveError";
  } catch {
    return (await operations.exists(move.destination).catch(() => false)) ? "collision" : "moveError";
  }
}

export function isTrashEnabled(config: unknown): boolean {
  if (!isRecord(config)) return false;
  return config.trashOption === undefined || config.trashOption === "system" || config.trashOption === "local";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry: unknown): entry is string => typeof entry === "string");
}

export function loadSettings(value: unknown): Settings {
  const settings = defaultSettings();
  if (!isRecord(value)) return settings;
  if (value.language === "auto" || value.language === "zh" || value.language === "en") settings.language = value.language;
  if (typeof value.prefixEnabled === "boolean") settings.prefixEnabled = value.prefixEnabled;
  settings.workflowInitialized = value.workflowInitialized === true;
  if (typeof value.workflowFolder === "string") settings.workflowFolder = cleanFolder(value.workflowFolder) || workflowRoot;
  settings.retiredTags = [...new Set(strings(value.retiredTags).filter((tag) => cleanTag(tag)).map(tagKey))];
  if (typeof value.prefix === "string") {
    const prefix = cleanPrefix(value.prefix);
    if (prefix !== null && prefix !== defaultPrefix.toLowerCase()) settings.prefix = prefix;
  }
  for (const key of ["showDelete", "showStatusBar"] as const) {
    if (typeof value[key] === "boolean") settings[key] = value[key];
  }
  settings.autoMove = typeof value.autoMove === "boolean" ? value.autoMove : value.autoArchive === true;
  settings.includeFolders = [...new Set(strings(value.includeFolders).map(cleanFolder)
    .filter((path): path is string => Boolean(path)))];
  if (Array.isArray(value.states)) {
    const ids = new Set<string>();
    const tags = new Set<string>();
    const loaded: State[] = [];
    for (const raw of value.states as unknown[]) {
      if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim() || ids.has(raw.id)) continue;
      const tag = typeof raw.tag === "string" ? cleanTag(raw.tag) : null;
      if (!tag || tags.has(tagKey(tag))) continue;
      ids.add(raw.id);
      tags.add(tagKey(tag));
      const label = typeof raw.label === "string" ? raw.label.trim() : "";
      const legacyDefault = value.legacyDefaultsMigrated !== true && isLegacyDefaultState(raw.id, tag, label);
      loaded.push({
        id: raw.id,
        tag,
        label,
        tagCustom: !legacyDefault && (typeof raw.tagCustom === "boolean" ? raw.tagCustom : !isDefaultTag(raw.id, tag)),
        labelCustom: !legacyDefault && (typeof raw.labelCustom === "boolean" ? raw.labelCustom : typeof raw.label === "string" && !isDefaultLabel(raw.id, label)),
        color: colors.find((color) => color === raw.color) ?? colors[loaded.length % colors.length],
        folder: typeof raw.folder === "string" ? cleanFolder(raw.folder) ?? "" : "",
        defaultExpanded: raw.defaultExpanded !== false,
      });
    }
    if (loaded.length) settings.states = loaded;
  } else {
    const mappings = isRecord(value.tagMappings) ? value.tagMappings : {};
    const tags = new Set<string>();
    for (const state of settings.states) {
      const entry = mappings[state.id];
      const oldTag = isRecord(entry) && typeof entry.main === "string" ? cleanTag(entry.main) : null;
      const reserved = settings.states.some((other) => other.id !== state.id && tagKey(other.tag) === tagKey(oldTag ?? ""));
      if (oldTag && !tags.has(tagKey(oldTag)) && !reserved) state.tag = oldTag;
      tags.add(tagKey(state.tag));
      state.tagCustom = !isDefaultTag(state.id, state.tag);
      state.labelCustom = false;
      const folder = state.id === "done" ? value.archiveFolder : value.inboxFolder;
      state.folder = typeof folder === "string" ? cleanFolder(folder) ?? "" : "";
    }
  }
  return settings;
}
