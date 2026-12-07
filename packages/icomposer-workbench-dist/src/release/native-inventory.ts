import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { attestedPaths, type AutoBaseline, type AutoScopeStatus, type Baseline, type Scope, type ScopeBucket, type Target } from "./plan.ts";
import { parseCatalog, type Catalog, type ScopeResolution } from "./catalog.ts";
import { mergeVerifiedPaths, omittedFunctionNames, verifiedFunctionPath, type RecheckSummary } from "./reconcile.ts";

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

/** One scoped download: its paths, and whether the read was complete enough to prove absence. */
export type ScopedPaths = Readonly<{
  paths: string[];
  complete: boolean;
  issue?: string;
  /** Exact-name recheck facts, when one ran for this scope. */
  recheck?: RecheckSummary;
  overBudget?: number;
}>;

/** An Active Profile that IMO refuses is a global failure, never one scope's failure. */
class ProfileRejected extends Error {}

/**
 * The Release target is the workspace's Active Profile, whatever it is. Nothing
 * here names an environment: the only requirement is that the trusted Host
 * resolved a complete target, and that the IMO process really resolves the same
 * profile tuple (see verifySelectedProfile).
 */
export function assertNativeTarget(target: Target): void {
  if ((target.credentialScope !== "workspace" && target.credentialScope !== "global") || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(target.profile)
    || !target.environment.trim() || !target.tenant.trim() || !target.gateway.trim()) {
    throw new Error("Select a valid Active Profile target in the Profile Picker.");
  }
}

export type ProfileVerification =
  | Readonly<{ ok: true; scope?: string }>
  | Readonly<{ ok: false; reason: "not-visible" | "target-mismatch" | "metadata-unreadable"; message: string }>;

/** Compare URL authority case-insensitively while preserving path and query case. */
function sameGateway(left: string, right: string): boolean {
  try {
    const a = new URL(left.trim()); const b = new URL(right.trim());
    if (a.username || a.password || b.username || b.password) return false;
    const path = (u: URL) => u.pathname.replace(/\/+$/u, "") || "/";
    return a.protocol === b.protocol && a.host === b.host && path(a) === path(b)
      && a.search === b.search && a.hash === b.hash;
  } catch { return false; }
}

/** The scratch process must resolve the same credential record, not merely its name. */
export function classifyProfileMetadata(target: Target, output: string): ProfileVerification {
  const fields: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_]+)\s*=\s*(.*?)\s*$/u.exec(line);
    if (match) fields[match[1]!.toLowerCase()] = match[2]!;
  }
  if (!fields.profile) return { ok: false, reason: "not-visible", message: "The selected Profile is not available to the isolated inventory process. Select an accessible Profile and retry." };
  if (!fields.scope || !["workspace", "global"].includes(fields.scope) || !fields.env && !fields.env_id || !fields.tenant || !fields.gateway)
    return { ok: false, reason: "metadata-unreadable", message: "The selected Profile identity or credential scope could not be verified. Reselect it and retry." };
  if (fields.profile !== target.profile || fields.scope !== target.credentialScope || (fields.env_id || fields.env) !== target.environment || fields.tenant !== target.tenant || !sameGateway(fields.gateway, target.gateway))
    return { ok: false, reason: "target-mismatch", message: "The isolated inventory process resolved a different Profile identity or credential scope. Workspace-scoped credentials cannot be used from the disposable directory; select an accessible Profile and retry." };
  return { ok: true, scope: fields.scope };
}

/** One read-only metadata check per request; no inventory command runs first. */
export async function verifySelectedProfile(root: string, target: Target, run: NativeInventoryCommand, signal?: AbortSignal): Promise<ProfileVerification> {
  const scratch = await mkdtemp(join(root, "workbench-profile-"));
  try {
    const result = await run(scratch, ["auth", "profile", "get", "--profile", target.profile], signal);
    signal?.throwIfAborted();
    if (result.authRejected) throw new ProfileRejected("IMO rejected the Active Profile. Restore access and retry the preview.");
    if (!result.ok) {
      return { ok: false, reason: "not-visible",
        message: `The selected Profile ${target.profile} is not available to the IMO inventory process. Workspace-scoped Profiles are resolved from the working directory, so reselect a global Profile with the same environment and tenant.` };
    }
    return classifyProfileMetadata(target, result.stdout);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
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

/**
 * Enumerate the scoped download as project-relative code paths. File bodies are
 * never opened: the comparison is path membership, so a `.groovy` or `.json`
 * name is all this side contributes. Any entry the contract cannot represent
 * makes the scope incomplete instead of shrinking it silently.
 */
async function readScopePaths(root: string, scope: Scope, signal?: AbortSignal): Promise<ScopedPaths> {
  const paths: string[] = [];
  let entryCount = 0;
  let fileCount = 0;
  let issue: string | undefined;
  async function walk(current: string, prefix: string, depth: number) {
    if (depth > 16) { issue ??= "the scoped download nests too deeply"; return; }
    for (const entry of await readdir(current, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (++entryCount > 10000 || !segment.test(entry.name) || entry.isSymbolicLink()) {
        issue ??= "the scoped download contains an entry this comparison cannot represent";
        if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      }
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path, `${prefix}${entry.name}/`, depth + 1);
      else if (entry.isFile()) {
        if (!/\.(groovy|json)$/.test(entry.name)) { issue ??= "the scoped download contains a file type outside api, function and model sources"; continue; }
        if (++fileCount > 5000) { issue ??= "the scoped download exceeds the file limit"; continue; }
        const stat = await lstat(path);
        if (!stat.isFile()) { issue ??= "the scoped download contains an entry this comparison cannot represent"; continue; }
        paths.push(`${prefix}${entry.name}`);
      } else issue ??= "the scoped download contains an entry this comparison cannot represent";
    }
  }
  for (const kind of kinds) {
    const directory_ = await directory(root, ["src", "dev", scope.recordUsage, scope.group, kind]);
    if (!directory_) continue;
    for (const entry of await readdir(directory_, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (!entry.isDirectory() || entry.isSymbolicLink() || !segment.test(entry.name)) {
        issue ??= "the scoped download contains an asset entry this comparison cannot represent";
        continue;
      }
      if (paths.length >= 20000) { issue ??= "the scoped download exceeds the path limit"; break; }
      const prefix = `${scope.recordUsage}/${scope.group}/${kind}/${entry.name}/`;
      await walk(join(directory_, entry.name), prefix, 0);
    }
  }
  const attested = attestedPaths(paths.map(path => `src/dev/${path}`), false);
  if (attested.issue) issue ??= attested.issue;
  return { paths: attested.paths, complete: issue === undefined, ...(issue ? { issue } : {}) };
}

/** Run one read-only IMO command in an isolated directory and parse its stdout. */
async function runJson(scratch: string, args: readonly string[], target: Target, run: NativeInventoryCommand, signal?: AbortSignal): Promise<unknown> {
  const result = await run(scratch, [...args, "--profile", target.profile], signal);
  signal?.throwIfAborted();
  if (result.authRejected) throw new ProfileRejected("IMO rejected the Active Profile. Restore access and retry the preview.");
  if (!result.ok || Buffer.byteLength(result.stdout) > sizeLimit) throw incomplete();
  try { return JSON.parse(result.stdout); } catch { throw incomplete(); }
}

/**
 * Classify the scoped reload receipt. A receipt that names another module,
 * group or level means the CLI answered for a different scope, so its paths
 * cannot be attributed and the load is refused. A receipt that only reports
 * unresolved resources, conflicts or merge markers is a *partial* load: its
 * paths are real, so they are enumerated and marked incomplete, which keeps the
 * comparison from claiming that an absent path was deleted.
 */
function receiptIssue(summary: unknown, moduleId: string, groupId: string, level: string): string | undefined {
  if (!record(summary) || !Array.isArray(summary.module_ids) || summary.module_ids.length !== 1 || String(summary.module_ids[0]) !== moduleId
    || String(summary.group_id) !== groupId || summary.level !== level) throw incomplete();
  const issues: string[] = [];
  if (typeof summary.module_unresolved === "number" && summary.module_unresolved > 0) {
    issues.push(`${summary.module_unresolved} downloaded resources could not be attributed to a module`);
  }
  if (Array.isArray(summary.conflict_files) && summary.conflict_files.length > 0) issues.push("the download wrote conflicting files");
  if (Array.isArray(summary.marker_files) && summary.marker_files.length > 0) issues.push("the download wrote merge markers");
  const covered = Array.isArray(summary.resource_types) ? summary.resource_types : [];
  const missing = kinds.filter(kind => !covered.includes(kind));
  if (missing.length > 0) issues.push(`the download did not cover ${missing.join(", ")}`);
  return issues.length > 0 ? issues.join("; ") : undefined;
}

/** Load one resolved scope into its own scratch project; nothing touches the user's checkout. */
async function reloadScope(root: string, target: Target, scope: Scope, moduleId: string, groupId: string, run: NativeInventoryCommand, signal?: AbortSignal): Promise<ScopedPaths> {
  const level = scopeLevel(scope);
  if (!level) throw incomplete();
  const scratch = await mkdtemp(join(root, "workbench-scope-"));
  try {
    await runJson(scratch, ["icomposer", "init", "--group-id", groupId, "--skip-code", "--skip-sdk", "--skip-utils", "--json"], target, run, signal);
    const summary = await runJson(scratch, ["icomposer", "reload", "all", "--module-id", moduleId, "--group-id", groupId, "--level", level,
      "--type", kinds.join(","), "--fail-on-conflict", "--json"], target, run, signal);
    const receipt = receiptIssue(summary, moduleId, groupId, level);
    const read = await readScopePaths(scratch, scope, signal);
    const issues = [receipt, read.issue].filter(issue => issue !== undefined);
    return { paths: read.paths, complete: issues.length === 0, ...(issues.length ? { issue: issues.join("; ") } : {}) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Bounded exact-name recheck for Function paths the bulk read omitted.
 *
 * One scratch project is initialized for the scope, then each name is read with
 * `reload by-name --type function`. A path is accepted only when the receipt
 * reports this kind, this record usage and this group id *and* the expected
 * canonical file exists as a regular file in the scratch. A name that resolves
 * elsewhere, fails, or writes nothing is simply not verified — never counted as
 * present and never treated as proof of absence. Cancellation and a rejected
 * Profile propagate; the caller decides what that means.
 */
async function recheckFunctionPaths(root: string, target: Target, scope: Scope, groupId: string,
  names: readonly string[], run: NativeInventoryCommand, signal?: AbortSignal): Promise<{ paths: string[]; summary: RecheckSummary; unavailable?: string }> {
  const summary = { checked: 0, verified: 0, failed: 0, overBudget: 0 };
  if (names.length === 0) return { paths: [], summary };
  const [first, ...rest] = names as [string, ...string[]];
  const scratch = await mkdtemp(join(root, "workbench-recheck-"));
  try {
    try {
      await runJson(scratch, ["icomposer", "init", "--group-id", groupId, "--skip-code", "--skip-sdk", "--skip-utils", "--json"], target, run, signal);
    } catch (error) {
      // A request-wide rejection or a cancelled request still interrupts. Any
      // other init failure only makes this optional recheck unavailable: the bulk
      // scope already loaded stays exactly as it was, and no lookup is claimed.
      if (error instanceof ProfileRejected || signal?.aborted) throw error;
      return { paths: [], summary, unavailable: error instanceof Error && error.message.trim() ? error.message.trim() : "the exact-name recheck could not start" };
    }
    const paths: string[] = [];
    for (const name of [first, ...rest]) {
      signal?.throwIfAborted();
      summary.checked += 1;
      let receipt: unknown;
      try {
        receipt = await runJson(scratch, ["icomposer", "reload", "by-name", "--type", "function", "--name", name, "--json"], target, run, signal);
      } catch (error) {
        if (error instanceof ProfileRejected || signal?.aborted) throw error;
        summary.failed += 1;
        continue;
      }
      const canonical = record(receipt) ? verifiedFunctionPath(scope, name, groupId, receipt) : null;
      if (canonical === null) { summary.failed += 1; continue; }
      // The receipt must be backed by the canonical file in this scratch: a
      // regular file, never a symlink and never a leftover from another asset.
      const absolute = join(scratch, ...canonical.split("/"));
      try {
        const stat = await lstat(absolute);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) { summary.failed += 1; continue; }
      } catch { summary.failed += 1; continue; }
      paths.push(canonical);
      summary.verified += 1;
    }
    return { paths, summary };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Run the bounded recheck for one scope and merge positive results into its observed set. */
async function reconcileScope(root: string, target: Target, scope: Scope, groupId: string,
  load: ScopedPaths, gitPaths: readonly string[] | undefined, run: NativeInventoryCommand, signal?: AbortSignal): Promise<ScopedPaths> {
  if (gitPaths === undefined || gitPaths.length === 0) return load;
  const plan = omittedFunctionNames(scope, gitPaths, load.paths);
  if (plan.names.length === 0) return { ...load, overBudget: plan.overBudget.length };
  const result = await recheckFunctionPaths(root, target, scope, groupId, plan.names, run, signal);
  const overBudget = result.summary.overBudget + plan.overBudget.length;
  if (result.unavailable !== undefined) {
    // The bulk read already succeeded: keep its paths, its completeness and its
    // diagnostic, and only say that the optional recheck did not run.
    return {
      ...load,
      issue: [load.issue, `exact-name recheck unavailable: ${result.unavailable}`].filter(part => part !== undefined).join("; "),
      recheck: { checked: 0, verified: 0, failed: 0, overBudget },
      overBudget,
    };
  }
  return {
    ...load,
    paths: mergeVerifiedPaths(load.paths, result.paths),
    recheck: { ...result.summary, overBudget },
    overBudget,
  };
}

/** One read-only catalog read of the verified target: no reload, no cache. */
export async function loadNativeCatalog(root: string, target: Target, run: NativeInventoryCommand, signal?: AbortSignal): Promise<Catalog> {
  assertNativeTarget(target);
  signal?.throwIfAborted();
  const scratch = await mkdtemp(join(root, "workbench-catalog-"));
  try {
    const modules = await runJson(scratch, ["icomposer", "module", "list", "--format", "json"], target, run, signal);
    const groups = await runJson(scratch, ["icomposer", "init", "--list-groups", "--json"], target, run, signal);
    return parseCatalog(modules, groups, target, new Date().toISOString());
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Load one already-resolved scope's environment paths; the catalog read is reused. */
export async function loadNativeScopeBaseline(root: string, target: Target, scope: Scope, resolution: Extract<ScopeResolution, { ok: true }>,
  run: NativeInventoryCommand, signal?: AbortSignal, gitPaths?: readonly string[]): Promise<Baseline> {
  assertNativeTarget(target);
  if (!scopeLevel(scope) || !segment.test(scope.module) || !segment.test(scope.group)) throw new Error("Choose a supported record usage and explicit module and group codes.");
  signal?.throwIfAborted();
  const load = await reloadScope(root, target, scope, resolution.moduleId, resolution.groupId, run, signal);
  const reconciled = await reconcileScope(root, target, scope, resolution.groupId, load, gitPaths, run, signal);
  return {
    scope: { ...scope }, paths: reconciled.paths, complete: reconciled.complete,
    ...(reconciled.issue ? { issue: reconciled.issue } : {}),
    ...(reconciled.recheck ? { recheck: reconciled.recheck } : {}),
    observed: true,
  };
}

/** One explicit scope, path membership only; `complete` never claims more than the read proved. */
export async function loadNativeObservedBaseline(root: string, target: Target, scope: Scope, run: NativeInventoryCommand,
  signal?: AbortSignal, gitPaths?: readonly string[]): Promise<Baseline> {
  assertNativeTarget(target);
  if (!scopeLevel(scope) || !segment.test(scope.module) || !segment.test(scope.group)) throw new Error("Choose a supported record usage and explicit module and group codes.");
  signal?.throwIfAborted();
  const scratch = await mkdtemp(join(root, "workbench-observed-"));
  try {
    const modules = await runJson(scratch, ["icomposer", "module", "list", "--format", "json"], target, run, signal);
    const groups = await runJson(scratch, ["icomposer", "init", "--list-groups", "--json"], target, run, signal);
    const { moduleId, groupId } = resolveNativeScope(modules, groups, scope);
    const load = await reloadScope(root, target, scope, moduleId, groupId, run, signal);
    const reconciled = await reconcileScope(root, target, scope, groupId, load, gitPaths, run, signal);
    return {
      scope: { ...scope }, paths: reconciled.paths, complete: reconciled.complete,
      ...(reconciled.issue ? { issue: reconciled.issue } : {}),
      ...(reconciled.recheck ? { recheck: reconciled.recheck } : {}),
      observed: true,
    };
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
  assertNativeTarget(target);
  if (!buckets.length) throw new Error("No api, function, or model paths were found under src/dev in the fetched branch");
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
        const load = await reloadScope(root, target, bucket.scope, String(moduleRows[0].module_id), String(groupRows[0].GroupId), run, signal);
        const scoped = await reconcileScope(root, target, bucket.scope, String(groupRows[0].GroupId), load, bucket.paths, run, signal);
        scopes.push({ scope: { ...bucket.scope }, module: moduleId, state: "observed", paths: scoped.paths,
          complete: scoped.complete, ...(scoped.issue ? { issue: scoped.issue } : {}) });
      } catch (error) {
        if (error instanceof ProfileRejected || signal?.aborted) throw error;
        // A scope whose download could not be read fully contributes no deletions.
        scopes.push(blocked("scope-load-failed", moduleId));
      }
    }
    return { observed: true, scopes };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
