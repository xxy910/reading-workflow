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

export interface ScopedSettings {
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

export interface Region {
  id: string;
  name: string;
  defaultName?: true;
  prefixEnabled: boolean;
  prefix: string;
  workflowFolder: string;
  states: State[];
  includeFolders: string[];
  retiredTags: string[];
  workflowInitialized: boolean;
}

export interface Settings extends ScopedSettings {
  regions: Region[];
  activeRegionId?: string;
}

export type RegionStatus =
  | { kind: "state"; regionId: string; state: State }
  | { kind: "scoped"; regionId: string }
  | { kind: "unmarked" }
  | { kind: "blocked"; reason: "overlappingOwnership"; regionIds: string[] };

export type RegionConflict = {
  kind: "sameStateFolder" | "ancestorStateFolder" | "sameWorkflowRoot" |
    "ancestorWorkflowRoot" | "rootStateOverlap" | "crossRegionStateOverlap" |
    "duplicateStateId" | "duplicateStateTag";
  regionIds: string[];
  paths: [string, string];
};

export type FolderMovePlan =
  | { result: "ok"; settings: Settings }
  | { result: "conflict"; reason: "invalidMove" | "destinationInsideSource" | "moveWouldOverlap" };

export type RegionUpdateResult =
  | { result: "ok"; settings: Settings }
  | { result: "unknownRegion" }
  | { result: "invalidRegion"; conflicts: RegionConflict[] };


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

export function defaultRegionName(language: "zh" | "en"): string {
  return language === "zh" ? "阅读" : "Reading";
}

export function defaultSettings(language: "zh" | "en" = "zh"): Settings {
  const scoped: ScopedSettings = {
    language: "auto",
    prefixEnabled: true,
    prefix: defaultPrefix,
    states: defaultNames[language].map((label, index) => ({
      id: ["todo", "doing", "done"][index], tag: makeTag(label, true, defaultPrefix), label,
      color: colors[index], folder: "", defaultExpanded: true, tagCustom: false, labelCustom: false,
    })),
    includeFolders: [],
    retiredTags: [],
    workflowFolder: "",
    workflowInitialized: false,
    legacyDefaultsMigrated: true,
    autoMove: false,
    showDelete: false,
    showStatusBar: true,
  };
  const activeRegionId = makeRegionId(scoped.workflowFolder);
  const region = makeRegion(scoped, activeRegionId, defaultRegionName(language));
  return { ...scoped, regions: [{ ...region, defaultName: true }], activeRegionId };
}

export function makeRegionId(workflowFolder: string): string {
  const normalized = workflowFolder.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index++) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `region_${hash.toString(36).padStart(7, "0")}`;
}

export function regionById(settings: Settings, regionId: string): Region | undefined {
  return settings.regions.find((region) => region.id === regionId);
}

export function regionSnapshot(settings: Settings, regionId: string): ScopedSettings | null {
  const region = regionById(settings, regionId);
  if (!region) return null;
  return {
    language: settings.language,
    prefixEnabled: region.prefixEnabled,
    prefix: region.prefix,
    states: region.states.map((state) => ({ ...state })),
    includeFolders: [...region.includeFolders],
    retiredTags: [...region.retiredTags],
    workflowFolder: region.workflowFolder,
    workflowInitialized: region.workflowInitialized,
    legacyDefaultsMigrated: settings.legacyDefaultsMigrated,
    autoMove: settings.autoMove,
    showDelete: settings.showDelete,
    showStatusBar: settings.showStatusBar,
  };
}

function makeRegion(scoped: ScopedSettings, id: string, name: string): Region {
  return {
    id,
    name,
    prefixEnabled: scoped.prefixEnabled,
    prefix: scoped.prefix,
    workflowFolder: scoped.workflowFolder,
    states: scoped.states.map((state) => ({ ...state })),
    includeFolders: [...scoped.includeFolders],
    retiredTags: [...scoped.retiredTags],
    workflowInitialized: scoped.workflowInitialized,
  };
}

export function replaceRegion(settings: Settings, regionId: string, scoped: ScopedSettings): RegionUpdateResult {
  const index = settings.regions.findIndex((region) => region.id === regionId);
  if (index < 0) return { result: "unknownRegion" };
  const previous = settings.regions[index];
  const next = { ...previous, ...makeRegion(scoped, previous.id, previous.name) };
  const candidates = settings.regions.map((region) => region.id === regionId ? next : region);
  const conflicts = [...validateScopedSettings(scoped), ...validateRegions({ ...settings, regions: candidates })];
  if (conflicts.length) return { result: "invalidRegion", conflicts };
  const activeRegionId = settings.activeRegionId === regionId ? regionId : settings.activeRegionId;
  const activeScoped = activeRegionId === regionId ? scoped : regionSnapshot(
    { ...settings, regions: candidates }, activeRegionId ?? "",
  );
  const merged: Settings = {
    ...(activeScoped ?? scoped), regions: candidates, activeRegionId,
  };
  return { result: "ok", settings: merged };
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
  preserveBindings = false,
): Promise<Settings> {
  const defaults = defaultSettings(language);
  const usedRoot = settings.regions.some((region) => region.id !== settings.activeRegionId &&
    region.workflowFolder.toLowerCase() === workflowRoot.toLowerCase());
  const root = settings.workflowFolder || (usedRoot ? `${workflowRoot}_${settings.activeRegionId}` : workflowRoot);
  const states: State[] = [];
  await ensureFolder(root, operations);
  for (const state of preserveBindings ? settings.states : defaults.states) {
    const folder = preserveBindings && state.folder
      ? state.folder : workflowFolderPath(root, state, states.length + 1);
    await ensureFolder(folder, operations);
    states.push({ ...state, folder });
  }
  const includeFolders = inScope(`${root}/note.md`, settings) ? settings.includeFolders
    : [...settings.includeFolders, root];
  const prefixSettings = preserveBindings ? settings : defaults;
  return { ...settings, states, workflowFolder: root, prefix: prefixSettings.prefix, prefixEnabled: prefixSettings.prefixEnabled,
    includeFolders, workflowInitialized: true };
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
  const segments = tag.split("/");
  if (!segments.every((segment) =>
    /^[\p{L}\p{M}\p{N}\p{P}_.-]+$/u.test(segment) && /[\p{L}\p{M}]/u.test(segment))) {
    return null;
  }
  return tag;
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

export function inScope(path: string, settings: ScopedSettings): boolean {
  if (!path.toLowerCase().endsWith(".md")) return false;
  const folders = settings.includeFolders;
  return folders.length === 0 || folders.some((folder) => path.startsWith(`${folder}/`));
}

function overlaps(first: string, second: string): boolean {
  return first === second || first.startsWith(`${second}/`) || second.startsWith(`${first}/`);
}

function isSegmentBoundaryChild(path: string, root: string): boolean {
  return path.startsWith(`${root}/`);
}

function pathsIntersect(first: string, second: string): boolean {
  return first === second || isSegmentBoundaryChild(first, second) || isSegmentBoundaryChild(second, first);
}

function collectRegionConflicts(regions: Region[]): RegionConflict[] {
  const conflicts: RegionConflict[] = [];
  const seen = new Set<string>();
  const add = (kind: RegionConflict["kind"], regionIds: string[], path: [string, string]) => {
    const key = [
      kind,
      ...[...regionIds].sort(),
      path.join("|"),
    ].join("|");
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push({ kind, regionIds: [...regionIds].sort(), paths: path });
  };
  for (const region of regions) {
    const ids = new Set<string>();
    const tags = new Set<string>();
    for (const state of region.states) {
      const id = state.id.trim();
      const tag = tagKey(state.tag);
      if (ids.has(id)) add("duplicateStateId", [region.id], [id, id]);
      if (tags.has(tag)) add("duplicateStateTag", [region.id], [tag, tag]);
      ids.add(id);
      tags.add(tag);
    }
    const folders = region.states.map((state) => state.folder)
      .filter(Boolean).map((folder) => folder.toLowerCase());
    const seen = new Map<string, number>();
    for (const folder of folders) seen.set(folder, (seen.get(folder) ?? 0) + 1);
    for (const [folder, count] of seen) {
      if (count > 1) add("sameStateFolder", [region.id], [folder, folder]);
    }
    const uniqueFolders = [...new Set(folders)].sort();
    for (let first = 0; first < uniqueFolders.length; first++) {
      for (let second = first + 1; second < uniqueFolders.length; second++) {
        if (!overlaps(uniqueFolders[first], uniqueFolders[second])) continue;
        add("ancestorStateFolder", [region.id], [uniqueFolders[first], uniqueFolders[second]]);
      }
    }
  }
  for (let first = 0; first < regions.length; first++) {
    for (let second = first + 1; second < regions.length; second++) {
      const left = regions[first];
      const right = regions[second];
      const leftRoot = left.workflowFolder.toLowerCase();
      const rightRoot = right.workflowFolder.toLowerCase();
      if (leftRoot && rightRoot) {
        if (leftRoot === rightRoot) add("sameWorkflowRoot", [left.id, right.id], [leftRoot, rightRoot]);
        else if (pathsIntersect(leftRoot, rightRoot)) add("ancestorWorkflowRoot", [left.id, right.id], [leftRoot, rightRoot]);
      }
      for (const leftFolder of left.states.map(({ folder }) => folder.toLowerCase()).filter(Boolean)) {
        for (const rightFolder of right.states.map(({ folder }) => folder.toLowerCase()).filter(Boolean)) {
          if (pathsIntersect(leftFolder, rightFolder)) add("crossRegionStateOverlap", [left.id, right.id], [leftFolder, rightFolder]);
        }
      }
    }
  }
  return conflicts;
}

export function validateRegions(settings: Pick<Settings, "regions">): RegionConflict[] {
  const conflicts: RegionConflict[] = [];
  conflicts.push(...collectRegionConflicts(settings.regions));
  const unique = new Map(conflicts.map((conflict) => {
    const key = JSON.stringify(conflict);
    return [key, conflict];
  }));
  return [...unique.values()];
}

export function validateScopedSettings(scoped: ScopedSettings): RegionConflict[] {
  return validateRegions({ regions: [makeRegion(scoped, "validated", "validated")] });
}

export function regionsForPath(settings: Settings, path: string): { regionId: string; state?: State }[] {
  if (!path.toLowerCase().endsWith(".md")) return [];
  const matches: { regionId: string; state?: State }[] = [];
  for (const region of settings.regions) {
    const scoped = regionSnapshot(settings, region.id);
    if (!scoped || !inScope(path, scoped)) continue;
    const status = folderStatus(path, scoped, () => true);
    const state = status.kind === "state" ? status.state : undefined;
    if (state || scoped.includeFolders.length) matches.push({ regionId: region.id, state });
  }
  return matches;
}

export function regionForNote(settings: Settings, path: string): string | undefined {
  const lowered = path.toLowerCase();
  if (!lowered.endsWith(".md")) return undefined;
  let bestLength = 0;
  let bestId: string | undefined;
  for (const region of settings.regions) {
    const matches = (folder: string) => Boolean(folder) && isSegmentBoundaryChild(lowered, folder.toLowerCase());
    const scanFolders = region.includeFolders.filter(matches);
    if (region.includeFolders.length && !scanFolders.length) continue;
    for (const folder of [...scanFolders, ...region.states.map((state) => state.folder).filter(matches)]) {
      if (folder.length > bestLength) {
        bestLength = folder.length;
        bestId = region.id;
      } else if (folder.length === bestLength && region.id !== bestId) {
        bestId = undefined;
      }
    }
  }
  return bestId;
}

export function authoritativeRegionForPath(settings: Settings, path: string): RegionStatus {
  const matches = regionsForPath(settings, path);
  const bound = matches.filter(({ state }) => state);
  if (bound.length > 1) return { kind: "blocked", reason: "overlappingOwnership", regionIds: bound.map(({ regionId }) => regionId) };
  if (bound.length === 1) {
    const overlapping = matches.filter(({ regionId }) => regionId !== bound[0].regionId);
    return overlapping.length
      ? { kind: "blocked", reason: "overlappingOwnership", regionIds: [bound[0].regionId, ...overlapping.map(({ regionId }) => regionId)] }
      : { kind: "state", regionId: bound[0].regionId, state: bound[0].state! };
  }
  const lowered = path.toLowerCase();
  const roots = settings.regions.filter((region) => {
    const root = region.workflowFolder.toLowerCase();
    return Boolean(root) && (lowered === root || lowered.startsWith(`${root}/`));
  });
  if (roots.length > 1) return { kind: "blocked", reason: "overlappingOwnership", regionIds: roots.map(({ id }) => id) };
  if (roots.length === 1) return { kind: "state", regionId: roots[0].id, state: roots[0].states[0] };
  const soft = matches.filter(({ state }) => !state);
  if (soft.length === 1) return { kind: "scoped", regionId: soft[0].regionId };
  if (soft.length > 1 && roots.length === 0) {
    return { kind: "blocked", reason: "overlappingOwnership", regionIds: soft.map(({ regionId }) => regionId) };
  }
  return { kind: "unmarked" };
}

export function scopedFolderStatus(path: string, settings: Settings, regionId: string, folderExists: (path: string) => boolean): RegionStatus {
  const scoped = regionSnapshot(settings, regionId);
  if (!scoped) return { kind: "unmarked" };
  const authoritative = authoritativeRegionForPath(settings, path);
  if (authoritative.kind === "blocked") return authoritative;
  if (authoritative.kind === "state" && authoritative.regionId !== regionId) return { kind: "unmarked" };
  if (authoritative.kind === "scoped" && authoritative.regionId !== regionId) return { kind: "unmarked" };
  const status = folderStatus(path, scoped, folderExists);
  return status.kind === "state" ? { kind: "state", regionId, state: status.state } : { kind: "unmarked" };
}

export function followAllRegionFolderMove(settings: Settings, from: string, to: string): FolderMovePlan {
  const source = cleanFolder(from);
  const destination = cleanFolder(to);
  if (!source || !destination || source === destination || isSegmentBoundaryChild(destination, source)) {
    return { result: "conflict", reason: destination && source && destination !== source ? "destinationInsideSource" : "invalidMove" };
  }
  const follow = (path: string) => path === source || path.startsWith(`${source}/`)
    ? `${destination}${path.slice(source.length)}` : path;
  let incomplete = false;
  const mapped = settings.regions.map((region) => {
    const states = region.states.map((state) => {
      const folder = follow(state.folder);
      return folder === state.folder ? state : { ...state, folder };
    });
    const includeFolders = region.includeFolders.map(follow);
    const workflowFolder = follow(region.workflowFolder);
    if (workflowFolder !== region.workflowFolder && states.every((state, index) => state === region.states[index])) {
      incomplete = true;
    }
    return workflowFolder === region.workflowFolder && states.every((state, index) => state === region.states[index]) &&
      includeFolders.every((folder, index) => folder === region.includeFolders[index])
      ? region : { ...region, states, includeFolders: [...new Set(includeFolders)], workflowFolder };
  });
  if (mapped.every((region, index) => region === settings.regions[index])) return { result: "ok", settings };
  const conflicts = validateRegions({ ...settings, regions: mapped });
  return conflicts.length || incomplete
    ? { result: "conflict", reason: "moveWouldOverlap" }
    : { result: "ok", settings: { ...settings, regions: mapped, states: mapped.find(({ id }) => id === settings.activeRegionId)?.states ?? settings.states } };
}

export function duplicateFolder(states: State[], folder: string, exceptId: string): boolean {
  return Boolean(folder) && states.some((state) =>
    state.id !== exceptId && state.folder.toLowerCase() === folder.toLowerCase());
}

export function folderStatus(path: string, settings: ScopedSettings, folderExists: (path: string) => boolean): Status {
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

export function archiveTarget(path: string, target: State, settings: ScopedSettings, folderExists: (path: string) => boolean) {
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

function loadScopedSettings(value: Record<string, unknown>): ScopedSettings {
  const scoped: ScopedSettings = {
    language: "auto",
    prefixEnabled: true,
    prefix: defaultPrefix,
    states: [],
    includeFolders: [],
    retiredTags: [],
    workflowFolder: workflowRoot,
    workflowInitialized: false,
    legacyDefaultsMigrated: true,
    autoMove: false,
    showDelete: false,
    showStatusBar: true,
  };
  if (value.language === "auto" || value.language === "zh" || value.language === "en") scoped.language = value.language;
  if (typeof value.prefixEnabled === "boolean") scoped.prefixEnabled = value.prefixEnabled;
  scoped.workflowInitialized = value.workflowInitialized === true;
  if (typeof value.workflowFolder === "string") scoped.workflowFolder = cleanFolder(value.workflowFolder) ?? workflowRoot;
  scoped.retiredTags = [...new Set(strings(value.retiredTags).filter((tag) => cleanTag(tag)).map(tagKey))];
  if (typeof value.prefix === "string") {
    const prefix = cleanPrefix(value.prefix);
    if (prefix !== null) scoped.prefix = prefix;
  }
  for (const key of ["showDelete", "showStatusBar"] as const) {
    if (typeof value[key] === "boolean") scoped[key] = value[key];
  }
  scoped.autoMove = typeof value.autoMove === "boolean" ? value.autoMove : value.autoArchive === true;
  scoped.includeFolders = [...new Set(strings(value.includeFolders).map(cleanFolder)
    .filter((path): path is string => Boolean(path)))];
  return scoped;
}

function loadStatesInto(
  scoped: ScopedSettings, statesValue: unknown,
  legacyFolders?: { archiveFolder?: unknown; inboxFolder?: unknown; tagMappings?: unknown },
): ScopedSettings {
  const settings = scoped;
  if (Array.isArray(statesValue)) {
    const ids = new Set<string>();
    const tags = new Set<string>();
    const loaded: State[] = [];
    for (const raw of statesValue) {
      if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim() || ids.has(raw.id)) continue;
      const tag = typeof raw.tag === "string" ? cleanTag(raw.tag) : null;
      if (!tag || tags.has(tagKey(tag))) continue;
      ids.add(raw.id);
      tags.add(tagKey(tag));
      const label = typeof raw.label === "string" ? raw.label.trim() : "";
      const legacyDefault = legacyFolders !== undefined && isLegacyDefaultState(raw.id, tag, label);
      const legacyFolder = raw.id === "done" ? legacyFolders?.archiveFolder
        : raw.id === "todo" ? legacyFolders?.inboxFolder : undefined;
      const folder = typeof raw.folder === "string" ? raw.folder
        : typeof legacyFolder === "string" ? legacyFolder : undefined;
      loaded.push({
        id: raw.id,
        tag,
        label,
        tagCustom: !legacyDefault && (typeof raw.tagCustom === "boolean" ? raw.tagCustom : !isDefaultTag(raw.id, tag)),
        labelCustom: !legacyDefault && (typeof raw.labelCustom === "boolean" ? raw.labelCustom : typeof raw.label === "string" && !isDefaultLabel(raw.id, label)),
        color: colors.find((color) => color === raw.color) ?? colors[loaded.length % colors.length],
        folder: folder === undefined ? "" : cleanFolder(folder) ?? "",
        defaultExpanded: raw.defaultExpanded !== false,
      });
    }
    if (loaded.length) settings.states = loaded;
  } else if (legacyFolders !== undefined) {
    if (Object.values(legacyFolders).every((entry) => entry === undefined)) return settings;
    const mappings = isRecord(legacyFolders?.tagMappings) ? legacyFolders.tagMappings : {};
    const tags = new Set<string>();
    for (const state of settings.states) {
      const entry = mappings[state.id];
      const oldTag = isRecord(entry) && typeof entry.main === "string" ? cleanTag(entry.main) : null;
      const reserved = settings.states.some((other) => other.id !== state.id && tagKey(other.tag) === tagKey(oldTag ?? ""));
      if (oldTag && !tags.has(tagKey(oldTag)) && !reserved) state.tag = oldTag;
      tags.add(tagKey(state.tag));
      state.tagCustom = !isDefaultTag(state.id, state.tag);
      state.labelCustom = false;
      const legacyFolderKey = state.id === "done" ? "archiveFolder" : "inboxFolder";
      const folder = legacyFolders?.[legacyFolderKey];
      if (folder !== undefined) state.folder = typeof folder === "string" ? cleanFolder(folder) ?? "" : "";
    }
  }
  return settings;
}

function stableRegionId(candidate: unknown, workflowFolder: string, used: Set<string>): string {
  const explicit = typeof candidate === "string" && /^[\p{L}\p{M}\p{N}_-]+$/u.test(candidate)
    ? candidate : makeRegionId(workflowFolder);
  let id = explicit;
  let suffix = 2;
  while (used.has(id)) id = `${explicit}_${suffix++}`;
  used.add(id);
  return id;
}

function loadRegion(value: unknown, used: Set<string>, legacy: ScopedSettings, language: "zh" | "en"): Region | null {
  if (!isRecord(value)) return null;
  const scoped = loadScopedSettings(value);
  const folder = typeof value.workflowFolder === "string" ? cleanFolder(value.workflowFolder) : null;
  if (folder === null) return null;
  scoped.workflowFolder = folder;
  loadStatesInto(scoped, value.states);
  const followsBooksPrefix = (state: State): boolean => {
    const index = ["todo", "doing", "done"].indexOf(state.id);
    const label = `${defaultNames.zh[index]}（书籍）`;
    return index >= 0 && state.label === label && state.tag === makeTag(label, true, "Books");
  };
  const booksPreset = scoped.states.some(followsBooksPrefix);
  const prefix = typeof value.prefix === "string" ? cleanPrefix(value.prefix) : null;
  const migratePrefix = prefix === null && typeof value.prefixEnabled !== "boolean";
  scoped.prefix = prefix ?? (booksPreset ? "Books" : legacy.prefix);
  scoped.prefixEnabled = typeof value.prefixEnabled === "boolean" ? value.prefixEnabled
    : booksPreset || legacy.prefixEnabled;
  if (!scoped.states.length) scoped.states = defaultSettings(language).states;
  if (booksPreset && migratePrefix) {
    scoped.states = scoped.states.map((state) => followsBooksPrefix(state)
      ? { ...state, tagCustom: false, labelCustom: true } : state);
  }
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const id = stableRegionId(value.id, folder, used);
  if (value.defaultName === true || !name) {
    return { ...makeRegion(scoped, id, defaultRegionName(language)), defaultName: true };
  }
  return makeRegion(scoped, id, name);
}

export function loadSettings(value: unknown, locale: "zh" | "en" = "zh"): Settings {
  const source = isRecord(value) ? value : {};
  const scoped = loadScopedSettings(source);
  const language = interfaceLanguage(scoped.language, locale);
  if (Array.isArray(source.regions) && source.regions.length) {
    const used = new Set<string>();
    const regions = source.regions.map((entry) => loadRegion(entry, used, scoped, language)).filter((region): region is Region => Boolean(region));
    if (regions.length) {
      const active = typeof source.activeRegionId === "string" && regions.some(({ id }) => id === source.activeRegionId)
        ? source.activeRegionId : regions[0].id;
      const activeRegion = regions.find(({ id }) => id === active)!;
      const activeScoped = { ...scoped, prefix: activeRegion.prefix, prefixEnabled: activeRegion.prefixEnabled,
        states: activeRegion.states, includeFolders: activeRegion.includeFolders,
        retiredTags: activeRegion.retiredTags, workflowFolder: activeRegion.workflowFolder, workflowInitialized: activeRegion.workflowInitialized };
      return { ...activeScoped, regions, activeRegionId: active };
    }
  }
  if (!Object.keys(source).length) return defaultSettings(language);
  scoped.states = defaultSettings(language).states.map((state) => ({
    ...state, folder: "", tag: makeTag(state.label, scoped.prefixEnabled, scoped.prefix),
  }));
  loadStatesInto(scoped, source.states, source.legacyDefaultsMigrated === true ? undefined
    : { archiveFolder: source.archiveFolder, inboxFolder: source.inboxFolder, tagMappings: source.tagMappings });
  const activeRegionId = makeRegionId(scoped.workflowFolder);
  const region = makeRegion(scoped, activeRegionId, defaultRegionName(language));
  return { ...scoped, regions: [{ ...region, defaultName: true }], activeRegionId };
}
