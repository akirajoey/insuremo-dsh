import { lstat, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AutoBaseline, AutoScopeStatus, Baseline, EnvironmentAsset, Scope, ScopeBucket, Target } from "./plan.ts";

const levels: Readonly<Record<string, string>> = Object.freeze({ Platform: "platform", BusinessCore: "business-core", BusinessRegion: "business-region", Tenant: "tenant" });
const kinds = ["api", "function", "model"] as const;
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const sizeLimit = 16 * 1024 * 1024;
const incomplete = () => new Error("IMO did not return a verifiable scoped inventory.");
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const numericId = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0) || (typeof value === "string" && /^[1-9]\d{0,19}$/.test(value));

export type NativeInventoryCommand = (cwd: string, args: readonly string[], signal?: AbortSignal) => Promise<{
  ok: boolean; stdout: string; authRejected?: boolean;
}>;

/** An Active Profile that IMO refuses is a global failure, never one scope's failure. */
class ProfileRejected extends Error {}

export function verifiedNativeTarget(target: Target): boolean {
  return target.profile === "ptdev:gbsbaselineptdev" && target.environment === "imo_kic_insuremo_ptdev" && target.tenant === "gbsbaselineptdev";
}

function scopeLevel(scope: Scope): string | undefined {
  return Object.hasOwn(levels, scope.recordUsage) ? levels[scope.recordUsage] : undefined;
}

export function resolveNativeScope(modules: unknown, groups: unknown, scope: Scope) {
  if (!record(modules) || !Array.isArray(modules.modules) || !record(groups) || !Array.isArray(groups.groups)) throw incomplete();
  const moduleRows = modules.modules.filter(row => record(row) && row.code === scope.module);
  const groupRows = groups.groups.filter(row => record(row) && row.ModuleCode === scope.module && row.Code === scope.group);
  if (moduleRows.length !== 1 || groupRows.length !== 1 || !numericId(moduleRows[0].module_id) || !numericId(groupRows[0].GroupId)) {
    throw new Error("The requested IMO module and group must resolve to exactly one visible scope.");
  }
  return { moduleId: String(moduleRows[0].module_id), groupId: String(groupRows[0].GroupId) };
}

async function directory(root: string, parts: readonly string[]): Promise<string | null> {
  for (const part of parts) {
    root = join(root, part);
    try {
      const entry = await lstat(root);
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw incomplete();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  return root;
}

async function readAssets(root: string, scope: Scope, signal?: AbortSignal): Promise<EnvironmentAsset[]> {
  const assets: EnvironmentAsset[] = [];
  let bytes = 0;
  let fileCount = 0;
  let entryCount = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  async function files(current: string, prefix: string, result: Map<string, string>, depth: number) {
    if (depth > 16) throw incomplete();
    for (const entry of await readdir(current, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (++entryCount > 10000 || !segment.test(entry.name) || entry.isSymbolicLink()) throw incomplete();
      const path = join(current, entry.name);
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) await files(path, `${relative}/`, result, depth + 1);
      else if (entry.isFile() && /\.(groovy|json)$/.test(entry.name)) {
        const stat = await lstat(path);
        if (!stat.isFile() || ++fileCount > 5000 || bytes + stat.size > sizeLimit) throw incomplete();
        const raw = await readFile(path);
        bytes += raw.length;
        if (bytes > sizeLimit) throw incomplete();
        result.set(relative, decoder.decode(raw));
      } else if (!entry.isFile()) throw incomplete();
    }
  }
  for (const kind of kinds) {
    const path = await directory(root, ["src", "dev", scope.recordUsage, scope.group, kind]);
    if (!path) continue;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !segment.test(entry.name) || assets.length >= 2000) throw incomplete();
      const contents = new Map<string, string>();
      await files(join(path, entry.name), "", contents, 0);
      assets.push({ ...scope, kind, name: entry.name, files: Object.fromEntries(contents), id: "", version: "" });
    }
  }
  return assets;
}

/** Run one read-only IMO command in an isolated directory and parse its stdout. */
async function runJson(scratch: string, args: readonly string[], target: Target, run: NativeInventoryCommand, signal?: AbortSignal): Promise<unknown> {
  const result = await run(scratch, [...args, "--profile", target.profile], signal);
  signal?.throwIfAborted();
  if (result.authRejected) throw new ProfileRejected("IMO rejected the Active Profile. Restore access and retry the preview.");
  if (!result.ok || Buffer.byteLength(result.stdout) > sizeLimit) throw incomplete();
  try { return JSON.parse(result.stdout); } catch { throw incomplete(); }
}

function verifiedReceipt(summary: unknown, moduleId: string, groupId: string, level: string): void {
  if (!record(summary) || !Array.isArray(summary.module_ids) || summary.module_ids.length !== 1 || String(summary.module_ids[0]) !== moduleId
    || String(summary.group_id) !== groupId || summary.level !== level || summary.module_unresolved !== 0
    || !Array.isArray(summary.resource_types) || summary.resource_types.length !== kinds.length || !kinds.every(kind => (summary.resource_types as unknown[]).includes(kind))
    || !Array.isArray(summary.conflict_files) || summary.conflict_files.length !== 0
    || !Array.isArray(summary.marker_files) || summary.marker_files.length !== 0) throw incomplete();
}

/** Load one resolved scope into its own scratch project; nothing touches the user's checkout. */
async function reloadScope(root: string, target: Target, scope: Scope, moduleId: string, groupId: string, run: NativeInventoryCommand, signal?: AbortSignal): Promise<EnvironmentAsset[]> {
  const level = scopeLevel(scope);
  if (!level) throw incomplete();
  const scratch = await mkdtemp(join(root, "workbench-scope-"));
  try {
    await runJson(scratch, ["icomposer", "init", "--group-id", groupId, "--skip-code", "--skip-sdk", "--skip-utils", "--json"], target, run, signal);
    const summary = await runJson(scratch, ["icomposer", "reload", "all", "--module-id", moduleId, "--group-id", groupId, "--level", level,
      "--type", kinds.join(","), "--fail-on-conflict", "--json"], target, run, signal);
    verifiedReceipt(summary, moduleId, groupId, level);
    return await readAssets(scratch, scope, signal);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function loadNativeObservedBaseline(root: string, target: Target, scope: Scope, run: NativeInventoryCommand, signal?: AbortSignal): Promise<Baseline> {
  if (!verifiedNativeTarget(target)) throw new Error("Native preview requires the verified PTDEV Profile and tenant.");
  if (!scopeLevel(scope) || !segment.test(scope.module) || !segment.test(scope.group)) throw new Error("Choose a supported record usage and explicit module and group codes.");
  signal?.throwIfAborted();
  const scratch = await mkdtemp(join(root, "workbench-observed-"));
  try {
    const modules = await runJson(scratch, ["icomposer", "module", "list", "--format", "json"], target, run, signal);
    const groups = await runJson(scratch, ["icomposer", "init", "--list-groups", "--json"], target, run, signal);
    const { moduleId, groupId } = resolveNativeScope(modules, groups, scope);
    return { scope: { ...scope }, assets: await reloadScope(root, target, scope, moduleId, groupId, run, signal), observed: true };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Resolve every repository scope against the environment group list, then load
 * each resolved scope in its own scratch project. A scope whose group is unknown
 * or ambiguous, or whose reload fails, is reported as that one scope only.
 */
export async function loadNativeScopes(root: string, target: Target, buckets: readonly ScopeBucket[], run: NativeInventoryCommand, signal?: AbortSignal): Promise<AutoBaseline> {
  if (!verifiedNativeTarget(target)) throw new Error("Native preview requires the verified PTDEV Profile and tenant.");
  if (!buckets.length) throw new Error("No api, function, or model assets were found under src/dev in the pinned branch");
  signal?.throwIfAborted();
  const scratch = await mkdtemp(join(root, "workbench-scopes-"));
  try {
    const modulesDoc = await runJson(scratch, ["icomposer", "module", "list", "--format", "json"], target, run, signal);
    const groupsDoc = await runJson(scratch, ["icomposer", "init", "--list-groups", "--json"], target, run, signal);
    if (!record(modulesDoc) || !Array.isArray(modulesDoc.modules) || !record(groupsDoc) || !Array.isArray(groupsDoc.groups)) throw incomplete();
    const modules = modulesDoc.modules.filter(record);
    const groups = groupsDoc.groups.filter(record);
    const scopes: AutoScopeStatus[] = [];
    for (const bucket of buckets) {
      signal?.throwIfAborted();
      const { group } = bucket.scope;
      const blocked = (reason: "unknown-group" | "ambiguous-group" | "scope-load-failed", module?: string): AutoScopeStatus =>
        ({ scope: { ...bucket.scope }, state: "blocked", reason, ...(module ? { module } : {}) });
      // A group code must name exactly one module; otherwise the user must choose.
      const codes = [...new Set(groups.filter(row => row.Code === group && typeof row.ModuleCode === "string").map(row => String(row.ModuleCode)))];
      if (codes.length !== 1) { scopes.push(blocked(codes.length > 1 ? "ambiguous-group" : "unknown-group", codes.length > 1 ? codes.join(", ") : undefined)); continue; }
      const moduleId = String(codes[0]);
      const moduleRows = modules.filter(row => row.code === moduleId);
      const groupRows = groups.filter(row => row.Code === group && row.ModuleCode === moduleId && numericId(row.GroupId));
      if (moduleRows.length !== 1 || !numericId(moduleRows[0].module_id) || groupRows.length !== 1) {
        scopes.push(blocked(groupRows.length > 1 ? "ambiguous-group" : "unknown-group", moduleId)); continue;
      }
      try {
        const assets = await reloadScope(root, target, bucket.scope, String(moduleRows[0].module_id), String(groupRows[0].GroupId), run, signal);
        scopes.push({ scope: { ...bucket.scope }, module: moduleId, state: "observed", assets });
      } catch (error) {
        if (error instanceof ProfileRejected || signal?.aborted) throw error;
        scopes.push(blocked("scope-load-failed", moduleId));
      }
    }
    return { observed: true, scopes };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
