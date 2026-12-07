import { Service, type Context } from "@deepseek-ai/cordis";
import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";
import type { ImoActiveProfile } from "../../../insuremo-service/src/active-profile.ts";
import { parseWorkspaceId } from "../../../insuremo-service/src/auth/workspace.ts";
import { OVERVIEW_PATH } from "../../../insuremo-service/src/overview/paths.ts";
import { actionRoute } from "../../../insuremo-service/src/overview/write-routes.ts";
import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess";
import { tmpdir } from "node:os";
import { classifyGitFailure, discoverRepositories, fetchGitTree, listBranches, type Git } from "./git.ts";
import { projectDirectories, releaseSourcePath, sourceForScope } from "./snapshot.ts";
import { previewAction, previewRequest, target as targetSchema } from "./preview-action.ts";
import { planSyncOverlay } from "./sync-overlay.ts";
import { missingCreationFields, scanCreationMetadata, type MetadataScan } from "./sync-metadata.ts";
import { resolveOriginSession, shouldRecordTerminal, syncStatusRecord, type SyncStatusRecord } from "./sync-origin.ts";
import { scanSyncLocal } from "./sync-preview.ts";
import type { WorkspaceBindingServiceFace } from "../../../workspace-binding/src/index.ts";
import { classifyProfileMetadata, loadNativeCatalog, loadNativeScopeBaseline, loadNativeScopes, loadNativeObservedBaseline, verifySelectedProfile, type ProfileVerification } from "./native-inventory.ts";
import { resolveCatalogScope } from "./catalog.ts";
import { sourcePathAuto } from "./auto-scope.ts";
import { runCaptureDetailed } from "../../../insuremo-service/src/run.ts";
import { rm, mkdtemp, mkdir, readFile, writeFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { fetchPinnedSyncSnapshot, readCommittedMetadata, stagePinnedSyncSnapshot, type BinaryGit } from "./sync-local.ts";
import { applyScopedTransition, reviewScopedTransition, verifyInstalledScopedTransition, type ScopedReview, type ScopedRoot } from "./sync-scoped-local.ts";
import { SyncRun, type RunStatus } from "./sync-execute.ts";
import { classifyReceipt } from "./sync-receipt.ts";
import { ReleasePreviewService } from "./service.ts";
import { activeProfileIssue, targetFromProfile, type TargetIssue } from "./target.ts";
import type { ImoAuth } from "../../../insuremo-service/src/auth/types.ts";
import { fingerprint, type Target } from "./plan.ts";
import { deletionHeaders, deletionUnits, describeShape, executableUnits, leaseIdentityIssue, parseBranches, parseRepositories, runDeletion, selectedRows, untrustedPick } from "./deletion.ts";

const field = z.string().max(255);
const scopeTuple = z.object({ recordUsage: field, module: field, group: field }).strict();
const fields = z.object({
  repository: z.string().max(2048), branch: field, subdirectory: field,
  /** Distinct complete scopes; an empty list is the automatic comparison. */
  scopes: z.array(scopeTuple).max(24),
  /** A legacy partially-filled single scope kept for repair; never compared. */
  legacyScope: scopeTuple.optional(),
}).strict();
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** The pane's selection model: all deletion rows minus exclusions, or explicit keys. */
const selection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all"), exceptions: z.array(z.string().max(4096)).max(2000).optional() }).strict(),
  z.object({ kind: z.literal("keys"), keys: z.array(z.string().max(4096)).max(2000) }).strict(),
]);
/**
 * The persisted record also accepts the pre-picker shape (`scope`), so a draft
 * written by an earlier build still loads and is migrated instead of failing
 * validation. New writes always carry `scopes`.
 */
const storedFields = z.object({
  repository: z.string().max(2048), branch: field, subdirectory: field,
  scopes: z.array(scopeTuple).max(24).optional(),
  legacyScope: scopeTuple.optional(),
  scope: scopeTuple.optional(),
}).strict();
const draft = storedFields.extend({ revision });
const request = z.discriminatedUnion("operation", [
  ...previewRequest,
  z.object({ operation: z.literal("context"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("sync-prepare"), workspaceId: z.string(), revision, target: targetSchema }).strict(),
  z.object({ operation: z.literal("sync-execute"), workspaceId: z.string(), planId: z.string().max(128), digest: field, reviewKey: field,
    revision, target: targetSchema, originSessionId: z.string().max(128).optional() }).strict(),
  z.object({ operation: z.literal("sync-status"), workspaceId: z.string(), planId: z.string().max(128) }).strict(),
  z.object({ operation: z.literal("sync-check-staged"), workspaceId: z.string(), planId: z.string().max(128), digest: field, revision, target: targetSchema }).strict(),
  z.object({ operation: z.literal("save"), workspaceId: z.string(), revision, fields }).strict(),
  z.object({ operation: z.literal("repositories"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("branches"), workspaceId: z.string(), repository: z.string().max(2048) }).strict(),
  /** Read-only scope options: the environment catalog and the branch directories. */
  z.object({ operation: z.literal("catalog"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("directories"), workspaceId: z.string(), repository: z.string().max(2048), branch: field }).strict(),
  z.object({ operation: z.literal("delete-context"), workspaceId: z.string(), planId: z.string().max(128), digest: field, selection }).strict(),
  z.object({ operation: z.literal("delete-repositories"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("delete-branches"), workspaceId: z.string(), repository: z.string().max(2048) }).strict(),
  z.object({ operation: z.literal("delete-execute"), workspaceId: z.string(), planId: z.string().max(128), digest: field, selection,
    repository: z.string().max(2048), branch: field, commitMessage: z.string().max(255) }).strict(),
]);
const domainDefinition = defineDomain({
  name: "workbench_release_drafts", version: 1,
  tables: { drafts: domainTable<string, z.infer<typeof draft>>(draft) },
});

/**
 * One bounded non-interactive Git invocation surface. The listing cap is well
 * above a full iComposer tree listing, and a capped/lossy read is refused
 * rather than silently truncated: a short path list must never look like a
 * deletion. `timeoutMs` is per port so a fresh network fetch is not held to the
 * same deadline as a local query.
 */
export function noninteractiveGit(runtime: SubprocessRuntime, signal: AbortSignal, limits: { timeoutMs?: number; stdoutBytes?: number } = {}): Git {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(limits.timeoutMs ?? 10000)]);
  const stdoutBytes = limits.stdoutBytes ?? 64 * 1024;
  return async (cwd, args) => {
    const unavailable = { code: 1, stdout: "", diagnostic: "unavailable" } as const;
    // Keep the OS paths and agent socket used by native helpers. Do not forward arbitrary host secrets or Git overrides.
    const osEnvironment = /^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|HOMEDRIVE|HOMEPATH|TMPDIR|TMP|TEMP|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK)$/i;
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => osEnvironment.test(key))),
      LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "Never",
      GIT_ALLOW_PROTOCOL: "https:ssh", SSH_ASKPASS_REQUIRE: "never",
      GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes",
      // Network probes use user/system credential configuration, never workspace Git config.
      ...(args[0] === "ls-remote" ? { GIT_DIR: process.platform === "win32" ? "NUL" : "/dev/null" } : {}),
    };
    let executable: string;
    try { executable = await runtime.resolveExecutable("git", env, deadline); }
    catch { return deadline.aborted ? unavailable : { code: 1, stdout: "", diagnostic: "missing" }; }
    if (/\.(cmd|bat)$/i.test(executable)) return unavailable;
    const run = async (gitArgs: readonly string[]) => {
      const process = runtime.spawn({ argv: [executable, ...gitArgs], cwd, env, signal: deadline, graceMs: 1000,
        stdio: { stdin: "ignore", stdout: { maxBytes: stdoutBytes }, stderr: { maxBytes: 16 * 1024 } } });
      const result = await process.done;
      deadline.throwIfAborted();
      return { ...result, stdout: process.collected.stdout?.readFrom(0), stderr: process.collected.stderr?.readFrom(0) };
    };
    try {
      if (args[0] === "ls-remote" || args[0] === "fetch") {
        const address = args[args.indexOf("--") + 1];
        if (!address) return unavailable;
        const expanded = await run(["ls-remote", "--get-url", "--", address]);
        if (expanded.exitCode !== 0 || expanded.stdout?.lossy || expanded.stdout?.text.trim() !== address) return unavailable;
      }
      const result = await run(args);
      if (result.signal || result.stdout?.lossy) return unavailable;
      if (result.exitCode === 0) return { code: 0, stdout: result.stdout?.text ?? "" };
      const diagnostic = result.stderr?.lossy ? undefined : classifyGitFailure(result.stderr?.text ?? "", args[0]);
      return { code: result.exitCode ?? 1, stdout: "", ...(diagnostic ? { diagnostic } : {}) };
    } catch { return unavailable; }
  };
}

export class ReleaseDraftHost extends Service {
  // Origin verification consumes two ordinary Host services. They are optional so
  // the Release surface still activates where they are absent; a missing binding
  // then simply records no chat status instead of failing the action.
  static inject = ["workspaceBinding", "imoActiveProfile", "imoAuth", "storageDomain", "webServer", "subprocess",
    "workspaceRegistry", "sessions"] as const;
  constructor(ctx: Context) { super(ctx, "workbenchReleaseDrafts"); }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx;
    const binding = ctx.get<WorkspaceBindingServiceFace>("workspaceBinding")!;
    const profiles = ctx.get<ImoActiveProfile>("imoActiveProfile")!;
    const auth = ctx.get<ImoAuth>("imoAuth")!;
    // Origin verification reads two ordinary Host services; resolve them through
    // the declared injections so a missing capability can never throw mid-execute.
    const registry = ctx.get<{ get(id: string): { sessionIds: readonly string[] } | undefined }>("workspaceRegistry");
    const sessions = ctx.get<{ get(id: string): { append(type: string, data: unknown): void } | undefined }>("sessions");
    const domain = await ctx.storageDomain.open(domainDefinition);
    ctx.effect(() => async () => { await domain.close(); }, "release draft storage");
    const drafts = domain.table("drafts");
    /** One read-only IMO invocation in an isolated directory; only a fixed auth category escapes. */
    const nativeRun = (signal?: AbortSignal) => async (cwd: string, args: readonly string[], cancel?: AbortSignal) => {
      const result = await runCaptureDetailed(ctx.subprocess, { command: "imo", cwd, args, timeoutMs: 90000, signal: cancel ?? signal });
      if (!result.ok) return { ok: false, stdout: "", authRejected: result.error.httpStatus !== undefined || /expired or invalid|invalid or expired/i.test(result.detail?.stderr ?? "") };
      return { ok: !result.value.stdout.truncated, stdout: result.value.stdout.text };
    };
    /**
     * Cheap request-level proof that the IMO process resolves the selected tuple.
     * One metadata read per request (never per scope or per Function), read-only,
     * in the same isolated directory shape the inventory commands use.
     */
    const profileIssue = (verification: Extract<ProfileVerification, { ok: false }>) => ({
      ok: false as const,
      error: { code: verification.reason === "not-visible" ? "profile-not-visible" : verification.reason === "target-mismatch" ? "profile-target-mismatch" : "profile-unavailable",
        message: verification.message },
    });
    const checkProfile = async (target: Target, signal?: AbortSignal) => {
      try {
        return await verifySelectedProfile(tmpdir(), target, nativeRun(signal), signal);
      } catch (error) {
        // A rejected token or a cancelled request keeps its own classification.
        if (error instanceof Error && /rejected the Active Profile/i.test(error.message)) {
          return { ok: false as const, error: { code: "profile-rejected", message: "IMO rejected the Active Profile. Restore access and retry the preview." } };
        }
        throw error;
      }
    };
    /**
     * Resolve the Release target from trusted Active Profile metadata. IMO 0.2.39
     * reports the environment as `env` and emits no `env_id`, and the sanitized
     * catalog is cached, so a freshly created profile can read as "missing": fall
     * back to one uncached list before declaring the selection unavailable.
     */
    const resolveTarget = async (id: string): Promise<{ target: Target | null; issue: TargetIssue | null }> => {
      const active = await profiles.get(undefined, id);
      if (!active.ok) return { target: null, issue: { code: "profile-unavailable", message: "The Active Profile could not be read. Retry; if it persists, reopen Settings → InsureMO." } };
      const view = active.value;
      if (view.status === "active" && view.profile) {
        const resolved = targetFromProfile(view.profile, view.revision);
        return resolved.ok ? { target: resolved.target, issue: null } : { target: null, issue: resolved.issue };
      }
      if (view.status === "none") return { target: null, issue: activeProfileIssue("none") };
      if (view.status === "unavailable") return { target: null, issue: activeProfileIssue("unavailable") };
      const fresh = await auth.listProfiles(undefined, id).catch(() => null);
      const row = fresh?.ok ? fresh.value.profiles.find(candidate => candidate.profileName === view.storedProfileName && (view.storedCredentialScope === undefined || candidate.scope === view.storedCredentialScope)) : undefined;
      if (row) {
        const resolved = targetFromProfile(row, view.revision);
        return resolved.ok ? { target: resolved.target, issue: null } : { target: null, issue: resolved.issue };
      }
      return { target: null, issue: activeProfileIssue("missing") };
    };
    // A depth-1 fetch plus one tree listing, bounded: 5 minutes and 16 MiB of
    // listing. Exceeding either fails the preview instead of truncating paths.
    const fetchGit = (signal?: AbortSignal): Git => noninteractiveGit(ctx.subprocess, signal ?? new AbortController().signal,
      { timeoutMs: 300000, stdoutBytes: 16 * 1024 * 1024 });
    const preview = new ReleasePreviewService({      workspace: async id => {
        const result = await binding.get(id);
        return result.ok && result.value.status === "ok" ? {
          id: result.value.workspaceId, canonicalPath: result.value.canonicalPath, detectedIcomposer: result.value.detectedIcomposer,
        } : null;
      },
      target: async id => (await resolveTarget(id)).target,
      targetIssue: async id => (await resolveTarget(id)).issue ?? { code: "profile-required", message: "Select a Profile in the Profile Picker." },
      drafts: { get: async key => drafts.get(key), put: async (key, value) => { await drafts.put(key, value); } },
      // Every Generate diff fetches the selected remote branch afresh, once for all
      // selected scopes; the commit reported is this fetch's, never a cached ref.
      sourceAll: async (_workspace, saved, signal) => {
        const tree = await fetchGitTree(fetchGit(signal), tmpdir(), saved, path => path.startsWith("src/dev/"));
        return { provenance: { repository: tree.repository, branch: tree.branch, commit: tree.commit,
          subdirectory: tree.subdirectory, fetchedAt: tree.fetchedAt }, paths: tree.paths };
      },
      catalog: async (_workspace, target, signal) => loadNativeCatalog(tmpdir(), target, nativeRun(signal), signal),
      resolveScope: (catalog, scope) => resolveCatalogScope(catalog, scope),
      baseline: async (_workspace, target, scope, resolution, sourcePaths, signal) => loadNativeScopeBaseline(
        tmpdir(), target, scope, resolution, nativeRun(signal), signal, sourcePaths),
      auto: {
        source: async (_workspace, saved, signal) => sourcePathAuto(
          await fetchGitTree(fetchGit(signal), tmpdir(), saved, path => path.startsWith("src/dev/"))),
        baseline: async (_workspace, target, source, signal) => loadNativeScopes(tmpdir(), target, source.buckets, nativeRun(signal), signal),
      },
    });
    /**
     * Byte-oriented Git for staged materialization. The subprocess reader is
     * text-oriented, so a lossy read is refused rather than silently re-encoded:
     * non-UTF-8 blob content is not proven preserved through this adapter.
     */
    const binaryGit = (signal?: AbortSignal): BinaryGit => async (cwd, args) => {
      const deadline = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(120000)]);
      const osEnvironment = /^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|HOMEDRIVE|HOMEPATH|TMPDIR|TMP|TEMP|XDG_CONFIG_HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK)$/i;
      const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => osEnvironment.test(key))),
        LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "Never",
        GIT_ALLOW_PROTOCOL: "https:ssh", SSH_ASKPASS_REQUIRE: "never",
        GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes" };
      let executable: string;
      try { executable = await ctx.subprocess.resolveExecutable("git", env, deadline); } catch { return { code: 1, stdout: new Uint8Array() }; }
      if (/\.(cmd|bat)$/i.test(executable)) return { code: 1, stdout: new Uint8Array() };
      const run = (gitArgs: readonly string[]) => {
        const handle = ctx.subprocess.spawn({ argv: [executable, ...gitArgs], cwd, env, signal: deadline, graceMs: 1000,
          stdio: { stdin: "ignore", stdout: { maxBytes: 32 * 1024 * 1024 }, stderr: { maxBytes: 16 * 1024 } } });
        return { handle, done: handle.done };
      };
      try {
        if (args[0] === "fetch") {
          const address = args[args.indexOf("--") + 1];
          const check = run(["ls-remote", "--get-url", "--", address ?? ""]);
          const checked = await check.done;
          const read = check.handle.collected.stdout?.readFrom(0);
          if (checked.exitCode !== 0 || !read || read.lossy || read.text.trim() !== address) return { code: 1, stdout: new Uint8Array() };
        }
        const { handle, done } = run(args);
        const outcome = await done;
        const read = handle.collected.stdout?.readFrom(0);
        if (!read || read.lossy) return { code: 1, stdout: new Uint8Array() };
        return { code: outcome.exitCode ?? 1, stdout: new Uint8Array(Buffer.from(read.text, "utf8")) };
      } catch { return { code: 1, stdout: new Uint8Array() }; }
    };

    /**
     * Reviewed Sync plans retained by the Host between confirmation and
     * execution. Nothing is written to the user's tree until execute; a new
     * prepare for the same workspace, a draft save, expiry or dispose drops the
     * staged copy. This is process-lifetime state, not a durable queue.
     */
    type HeldSync = { id: string; digest: string; reviewKey: string; canonicalPath: string; revision: number;
      target: Target; commit: string; stage: string; review: ScopedReview; batches: readonly (readonly string[])[];
      roots: number; rootScopes: readonly ScopedRoot[]; catalog: Awaited<ReturnType<typeof loadNativeCatalog>>;
      origin: Readonly<{ sessionId: string }> | Readonly<{ reason: string }>;
      stagedRun: { cleanup(): Promise<void>; cwdFor(batch: readonly string[]): Promise<string>; recheck(): Promise<{ok: boolean; conflicts: string[]; message?: string}> };
      expiresAt: number; run?: SyncRun; started: boolean };
    const held = new Map<string, HeldSync>();
    const changing = new Set<string>();
    const activeRun = (id: string) => [...held.entries()].some(([key, entry]) => key.startsWith(`${id}|`)
      && entry.started && (!entry.run || !['finished', 'blocked'].includes(entry.run.status().phase)));
    const heldKey = (workspaceId: string, planId: string) => `${workspaceId}|${planId}`;
    const dropHeld = async (workspaceId: string) => {
      for (const [key, entry] of held) if (key.startsWith(`${workspaceId}|`)) {
        held.delete(key); await entry.stagedRun.cleanup().catch(() => undefined);
        await rm(entry.stage, { recursive: true, force: true }).catch(() => undefined);
      }
    };
    /** Record one status fact on the originating Session; never another Session. */
    const recordedTerminals = new Set<string>();
    const recordSessionStatus = (sessionId: string, record: SyncStatusRecord): boolean => {
      try {
        const session = sessions?.get(sessionId);
        if (session === undefined) return false;
        if (record.phase !== "started" && !shouldRecordTerminal(recordedTerminals, record.runId)) return false;
        session.append("plugin:workbench/sync-status", syncStatusRecord(record));
        if (record.phase !== "started") recordedTerminals.add(record.runId);
        return true;
      } catch { return false; }
    };
    type BatchOutcome = Readonly<{ items: readonly { path: string; status: "success" | "failed" | "unknown"; identityDigest?: string }[];
      conflicts: readonly string[]; unmapped: boolean }>;
    const pushBatch = async (profile: string, cwd: string, batch: readonly string[], dryRun: boolean, signal?: AbortSignal): Promise<BatchOutcome> => {
      const deadline = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(300000)]);
      const empty: BatchOutcome = { items: [], conflicts: [], unmapped: true };
      let executable: string;
      try { executable = await ctx.subprocess.resolveExecutable("imo", undefined, deadline); } catch { return empty; }
      const argv = [executable, "icomposer", "push", "batch", ...batch, "--json", "--profile", profile, ...(dryRun ? ["--dry-run"] : [])];
      const handle = ctx.subprocess.spawn({ argv, cwd, signal: deadline, graceMs: 1000,
        stdio: { stdin: "ignore", stdout: { maxBytes: 8 * 1024 * 1024 }, stderr: { maxBytes: 64 * 1024 } } });
      const outcome = await handle.done.catch(() => null);
      const read = handle.collected.stdout?.readFrom(0);
      if (!outcome || !read || read.lossy) return empty;
      // Exit status and an empty `failures` array are not success indicators; the
      // mapper reads every per-file row and reports unknown when it cannot.
      const receipt = classifyReceipt(read.text, batch, { root: cwd, dryRun });
      return { items: receipt.items, conflicts: receipt.conflicts, unmapped: receipt.unmapped || (dryRun && (outcome.exitCode !== 0 || outcome.signal !== null)) };
    };

    /** Read-only staged preflight for each uniquely attributed group. */
    const checkStaged = async (input: { stage: string; roots: readonly ScopedRoot[]; batches: readonly (readonly string[])[];
      target: Target; catalog: Awaited<ReturnType<typeof loadNativeCatalog>>; workspace: string; review: ScopedReview }, signal?: AbortSignal) => {
      const scratch = await mkdtemp(join(tmpdir(), 'workbench-sync-preflight-'));
      const projects = new Map<string, string>();
      const conflicts: string[] = [];
      const updates: string[] = [];
      const unconfirmed: {path: string; reason: string}[] = [];
      const hashes = new Map<string, string>();
      const identities = new Map<string, string>();
      let retained = false;
      const keyOf = (level: string, group: string) => JSON.stringify([level, group]);
      const runner = nativeRun(undefined);
      const verify = async (cwd: string) => {
        const result = await runner(cwd, ['auth', 'profile', 'get', '--profile', input.target.profile]);
        if (!result.ok || !classifyProfileMetadata(input.target, result.stdout).ok) throw new Error('The staged or workspace Profile identity could not be verified');
      };
      try {
        await verify(input.workspace);
        for (const [index, root] of input.roots.entries()) {
          const groups = input.catalog.groups.filter(group => group.group === root.group);
          if (groups.length !== 1 || groups[0]!.ambiguous) throw new Error('Source group ownership is ambiguous');
          const group = groups[0]!;
          const resolution = resolveCatalogScope(input.catalog, { recordUsage: root.recordUsage, module: group.module, group: root.group });
          if (!resolution.ok) throw new Error('Source group ownership could not be verified');
          const cwd = await realpath(await mkdtemp(join(scratch, `scope-${index}-`)));
          await verify(cwd);
          const initialized = await runner(cwd, ['icomposer', 'init', '--group-id', resolution.groupId, '--skip-code', '--skip-sdk', '--skip-utils', '--json', '--profile', input.target.profile], signal);
          if (!initialized.ok) throw new Error('The isolated scope could not be initialized');
          await verify(cwd);
          projects.set(keyOf(root.recordUsage, root.group), cwd);
        }
        for (const path of input.batches.flat()) {
          const parts = path.split('/'); const cwd = projects.get(keyOf(parts[2]!, parts[3]!));
          if (!cwd || parts[0] !== 'src' || parts[1] !== 'dev' || parts.some(part => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u.test(part))) throw new Error('Invalid reviewed source path');
          const bytes = await readFile(join(input.stage, ...parts.slice(2)));
          const destination = join(cwd, ...parts);
          await mkdir(dirname(destination), { recursive: true });
          if (await realpath(dirname(destination)) !== dirname(destination)) throw new Error('Unsafe isolated source directory');
          await writeFile(destination, bytes, { flag: 'wx' });
          if (!bytes.equals(await readFile(destination))) throw new Error('Staged source bytes differ');
          hashes.set(path, createHash('sha256').update(bytes).digest('hex'));
        }
        const again = await reviewScopedTransition(input.workspace, input.stage, input.roots);
        if (JSON.stringify(again.roots) !== JSON.stringify(input.review.roots)) throw new Error('Reviewed source changed before preflight');
        for (const batch of input.batches) {
          // Split contiguous scope partitions without changing dependency order.
          let start = 0;
          while (start < batch.length) {
            const parts = batch[start]!.split('/'); const key = keyOf(parts[2]!, parts[3]!); let end = start + 1;
            while (end < batch.length) { const p = batch[end]!.split('/'); if (keyOf(p[2]!, p[3]!) !== key) break; end++; }
            const cwd = projects.get(key); if (!cwd) throw new Error('Staged scope is unavailable');
            await verify(cwd);
            const result = await pushBatch(input.target.profile, cwd, batch.slice(start, end), true, signal);
            conflicts.push(...result.conflicts);
            const requested = batch.slice(start, end);
            for (const path of requested) {
              const item = result.items.find(row => row.path === path);
              if (!result.unmapped && item?.status === 'success' && item.identityDigest) { updates.push(path); identities.set(path, item.identityDigest); }
              else unconfirmed.push({ path, reason: result.conflicts.includes(path) ? 'Conflict requires a strategy' : 'Existing target identity could not be verified; absence and creation are not proven' });
            }
            start = end;
          }
        }
        await verify(input.workspace);
        const last = await reviewScopedTransition(input.workspace, input.stage, input.roots);
        if (JSON.stringify(last.roots) !== JSON.stringify(input.review.roots)) throw new Error('Reviewed source changed during preflight');
        if (unconfirmed.length) return { ok: false as const, conflicts, updates, unconfirmed,
          message: 'Some assets could not be verified. Creation requires proven absence and reviewed source metadata.' };
        retained = true;
        const cwdFor = async (batch: readonly string[]) => {
            if (!batch.length) throw new Error('Empty staged batch');
            const parts = batch[0]!.split('/'); const key = keyOf(parts[2]!, parts[3]!); const cwd = projects.get(key);
            if (!cwd) throw new Error('Staged scope is unavailable');
            await verify(cwd);
            for (const path of batch) {
              const p = path.split('/');
              const stagedPath = join(cwd, ...p);
              if (keyOf(p[2]!, p[3]!) !== key || await realpath(stagedPath) !== stagedPath || hashes.get(path) !== createHash('sha256').update(await readFile(stagedPath)).digest('hex'))
                throw new Error('Staged batch bytes changed after preflight');
            }
            return cwd;
          };
        return { ok: true as const, updates, cleanup: () => rm(scratch, { recursive: true, force: true }), cwdFor,
          recheck: async () => {
            try {
              const freshConflicts: string[] = [];
              for (const batch of input.batches) {
                const cwd = await cwdFor(batch);
                const result = await pushBatch(input.target.profile, cwd, batch, true);
                freshConflicts.push(...result.conflicts);
                if (result.unmapped || result.items.length !== batch.length || result.items.some(item => item.status !== 'success' || !item.identityDigest || identities.get(item.path) !== item.identityDigest))
                  return { ok: false, conflicts: freshConflicts, message: 'The reviewed target changed or an asset could not be verified; prepare again.' };
              }
              return { ok: true, conflicts: freshConflicts };
            } catch { return { ok: false, conflicts: [], message: 'Staged source or selected Profile changed; prepare again.' }; }
          } };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Staged preflight failed';
        const accounted = new Set([...updates, ...unconfirmed.map(item => item.path)]);
        for (const path of input.batches.flat()) if (!accounted.has(path)) unconfirmed.push({path, reason: message});
        return { ok: false as const, conflicts, updates, unconfirmed, message };
      }
      finally { if (!retained) await rm(scratch, { recursive: true, force: true }); }
    };

    const route = actionRoute(`${OVERVIEW_PATH}/actions/release-draft`, async (body, signal) => {
      const parsed = request.safeParse(body);
      const id = parsed.success ? parseWorkspaceId(parsed.data.workspaceId) : undefined;
      if (!parsed.success || id === undefined) return { ok: false, error: { code: "invalid-release-draft", message: "Invalid release draft request" } };
      if (parsed.data.operation === "context") {
        const context = await preview.context(id);
        const latest = [...held.entries()].filter(([key, entry]) => key.startsWith(`${id}|`) && entry.run).at(-1)?.[1];
        const latestRun = latest?.run?.status() ?? null;
        // The origin travels with the run so a fresh client adopts the conversation
        // that actually started it, never whichever chat happens to be mounted.
        return { ok: true, result: { ...context, previewAvailable: context.eligible,
          ...(latestRun ? { syncStatus: latestRun, ...(latest?.origin ? { syncOrigin: latest.origin } : {}) } : {}) } };
      }
      if (parsed.data.operation === "sync-prepare") {
        if (changing.has(id) || activeRun(id)) return { ok: false, error: { code: 'sync-busy', message: 'A Sync or draft change is already running.' } };
        changing.add(id);
        let stage: string | undefined;
        let preparedRun: Extract<Awaited<ReturnType<typeof checkStaged>>, { ok: true }> | undefined;
        try {
          const context = await preview.context(id);
          if (!context.eligible || !context.target) return { ok: false, error: { code: "profile-required", message: "Select a valid Active Profile and workspace." } };
          if (context.draft.revision !== parsed.data.revision || fingerprint(context.target) !== fingerprint(parsed.data.target))
            return { ok: false, error: { code: "stale-preview", message: "Release draft or Active Profile changed. Refresh and retry." } };
          if (!context.draft.repository || !context.draft.branch || context.draft.legacyScope)
            return { ok: false, error: { code: "sync-draft-incomplete", message: "Save a repository, branch and valid scope selection before preparing Sync." } };
          const workspace = await binding.get(id, signal);
          if (!workspace.ok || workspace.value.status !== "ok" || !workspace.value.detectedIcomposer)
            return { ok: false, error: { code: "release-workspace-unavailable", message: "Release workspace is unavailable." } };
          const verified = await checkProfile(context.target, signal);
          if (verified.ok === false) return "reason" in verified ? profileIssue(verified) : verified;
          const catalog = await loadNativeCatalog(tmpdir(), context.target, nativeRun(signal), signal);
          const snapshot = await fetchPinnedSyncSnapshot(binaryGit(signal), tmpdir(), context.draft);
          let stagedPaths: readonly string[] = [];
          let committedMetadata: ReadonlyMap<string, string> = new Map();
          try {
            committedMetadata = await readCommittedMetadata(binaryGit(signal), snapshot);
            const staged = await stagePinnedSyncSnapshot(binaryGit(signal), snapshot, workspace.value.canonicalPath);
            stage = staged.stage; stagedPaths = staged.paths;
          } finally { await rm(snapshot.gitDir, { recursive: true, force: true }).catch(() => undefined); }
          if (stage === undefined) return { ok: false, error: { code: "sync-preview-unavailable", message: "Sync could not stage the pinned source." } };
          const local = await scanSyncLocal(workspace.value.canonicalPath, context.draft.scopes);

          const overlay = planSyncOverlay({ git: stagedPaths, local, scopes: context.draft.scopes, catalog,
            revision: context.draft.revision, targetKey: fingerprint(context.target), commit: snapshot.commit });
          // Only eligible selected assets need creation metadata; Platform and
          // out-of-filter paths are irrelevant here.
          const metadataScan: MetadataScan = scanCreationMetadata(overlay.git, metadataPath => committedMetadata.get(metadataPath));
          const roots: ScopedRoot[] = [...new Set(overlay.git.map(path => {
            const [recordUsage, group] = path.split("/").slice(2, 4) as [ScopedRoot["recordUsage"], string];
            return JSON.stringify([recordUsage, group]);
          }))].map(key => { const [recordUsage, group] = JSON.parse(key) as [ScopedRoot["recordUsage"], string]; return { recordUsage, group }; });
          if (!roots.length) {
            await rm(stage, { recursive: true, force: true }).catch(() => undefined); stage = undefined;
            await dropHeld(id);
            return { ok: true, result: { commit: snapshot.commit, repository: snapshot.repository, branch: snapshot.branch,
              profile: context.target.profile, tenant: context.target.tenant, scopes: context.draft.scopes,
              selectedFiles: 0, replaceLocal: 0, removeLocal: 0, batches: 0, roots: 0, issues: overlay.issues,
              remote: { create: [], update: [], unconfirmed: overlay.issues.flatMap(issue => issue.path ? [{path: issue.path, reason: issue.reason}] : []) },
              executable: false, blockedReason: "No eligible non-Platform source in the selected scope; nothing to sync." } };
          }
          const current = await preview.context(id);
          const currentWorkspace = await binding.get(id, undefined);
          if (!current.eligible || !current.target || !currentWorkspace.ok || currentWorkspace.value.canonicalPath !== workspace.value.canonicalPath
            || fingerprint(current.draft) !== fingerprint(context.draft) || fingerprint(current.target) !== fingerprint(context.target))
            return { ok: false, error: { code: "stale-preview", message: "Release draft, workspace or Active Profile changed. Refresh and retry." } };
          await dropHeld(id);
          const planId = crypto.randomUUID();
          const digest = `sha256:${createHash("sha256").update(JSON.stringify([overlay.reviewKey, snapshot.commit, overlay.batches, roots, context.draft.revision, fingerprint(context.target)])).digest("hex")}`;
          const unverified = overlay.git.filter(path => !['api', 'function'].includes(path.split('/')[4]!))
            .map(path => ({ path, reason: 'Sync push is verified only for existing API and Function assets.' }));
          if (overlay.issues.length || unverified.length || !overlay.batches.length) {
            await rm(stage, { recursive: true, force: true }); stage = undefined;
            return { ok: true, result: { commit: snapshot.commit, repository: snapshot.repository, branch: snapshot.branch,
              profile: context.target.profile, tenant: context.target.tenant, scopes: context.draft.scopes,
              selectedFiles: overlay.git.length, replaceLocal: 0, removeLocal: overlay.removeLocal.length,
              batches: 0, roots: roots.length, issues: [...overlay.issues, ...unverified],
              remote: { create: [], update: [], unconfirmed: [...new Set([...overlay.git, ...overlay.issues.flatMap(issue => issue.path ? [issue.path] : [])])]
                .map(path => ({ path, reason: [...overlay.issues, ...unverified].find(issue => issue.path === path)?.reason ?? 'Target identity was not checked because the plan has blockers' })) },
              executable: false, blockedReason: "Resolve the listed blockers before Sync can run." } };
          }
          const partitions: string[][] = [];
          for (const batch of overlay.batches) for (const path of batch) {
            const previous = partitions.at(-1);
            const scope = path.split('/').slice(2, 4).join('/');
            if (!previous || previous.length >= 200 || previous[0]!.split('/').slice(2, 4).join('/') !== scope) partitions.push([path]);
            else previous.push(path);
          }
          const review = await reviewScopedTransition(workspace.value.canonicalPath, stage, roots);
          const remote = await checkStaged({ stage, roots, batches: partitions, target: context.target,
            catalog, workspace: workspace.value.canonicalPath, review }, signal);
          if (!remote.ok) {
            await rm(stage, { recursive: true, force: true }); stage = undefined;
            return { ok: true, result: { commit: snapshot.commit, repository: snapshot.repository, branch: snapshot.branch,
              profile: context.target.profile, tenant: context.target.tenant, scopes: context.draft.scopes,
              selectedFiles: overlay.git.length, replaceLocal: 0, removeLocal: 0, batches: partitions.length, roots: roots.length,
              issues: remote.unconfirmed, remote: { create: [], update: remote.updates, unconfirmed: remote.unconfirmed },
              executable: false, blockedReason: remote.message } };
          }
          preparedRun = remote;
          const afterRemote = await preview.context(id); const afterBinding = await binding.get(id, signal);
          if (!afterRemote.eligible || !afterRemote.target || fingerprint(afterRemote.draft) !== fingerprint(context.draft)
            || fingerprint(afterRemote.target) !== fingerprint(context.target) || !afterBinding.ok
            || afterBinding.value.canonicalPath !== workspace.value.canonicalPath)
            return { ok: false, error: { code: 'stale-preview', message: 'Release draft, workspace or Active Profile changed during preflight.' } };
          const key = heldKey(id, planId);
          held.set(key, { id: planId, digest, reviewKey: overlay.reviewKey, canonicalPath: workspace.value.canonicalPath,
            revision: context.draft.revision, target: structuredClone(context.target), commit: snapshot.commit, stage,
            review, batches: partitions, roots: roots.length, rootScopes: roots, catalog, stagedRun: preparedRun, expiresAt: Date.now() + 15 * 60_000, started: false });
          preparedRun = undefined;
          const expiry = setTimeout(() => {
            const expired = held.get(key);
            if (expired && !expired.started) { held.delete(key); void expired.stagedRun.cleanup().catch(() => undefined); void rm(expired.stage, { recursive: true, force: true }).catch(() => undefined); }
          }, 15 * 60_000);
          expiry.unref();
          const pushTotal = partitions.reduce((sum, batch) => sum + batch.length, 0);
          const changedRoots = review.roots.filter(item => item.oldHash !== item.stageHash);
          const changedKeys = new Set(changedRoots.map(item => `${item.root.recordUsage}/${item.root.group}`));
          return { ok: true, result: { planId, digest, reviewKey: overlay.reviewKey, commit: snapshot.commit,
            repository: snapshot.repository, branch: snapshot.branch, profile: context.target.profile, tenant: context.target.tenant,
            scopes: context.draft.scopes, selectedFiles: overlay.git.length, pushFiles: pushTotal,
            replaceLocal: overlay.git.filter(path => local.includes(path) && changedKeys.has(path.split('/').slice(2, 4).join('/'))).length,
            removeLocal: overlay.removeLocal.length, changedRoots: changedRoots.length, unchangedRoots: roots.length - changedRoots.length,
            batches: partitions.length, roots: roots.length, issues: overlay.issues,
            remote: { create: [], update: remote.updates, unconfirmed: [] },
            creation: { metadata: metadataScan.issues.length ? 'invalid' : metadataScan.coverage.some(item => item.metadataPath !== null) ? 'present' : 'absent',
              tracked: metadataScan.coverage.filter(item => item.metadataPath !== null).length,
              missing: missingCreationFields(metadataScan),
              proved: [...new Set(metadataScan.coverage.flatMap(item => (Object.keys(item.fields) as (keyof typeof item.fields)[]).filter(field => item.fields[field])))],
              issues: metadataScan.issues,
              blocked: 'Creation needs authoritative absence plus every required field from committed metadata.' },
            executable: true } };
        } catch (error) {
          if (stage !== undefined) await rm(stage, { recursive: true, force: true }).catch(() => undefined);
          // Local validation failures carry an exact path/reason; do not hide them.
          const reason = error instanceof Error ? error.message : "";
          const actionable = /^(Unsafe|Local metadata|Scoped source|Invalid|Selected source|Committed)/u.test(reason);
          return { ok: false, error: { code: actionable ? "sync-source-unsafe" : "sync-preview-unavailable",
            message: actionable ? reason : "Sync could not read or stage the pinned source. Check access and retry." } };
        } finally { if (preparedRun) { await preparedRun.cleanup().catch(() => undefined); if (stage) await rm(stage, { recursive: true, force: true }).catch(() => undefined); } changing.delete(id); }
      }
      if (parsed.data.operation === "sync-check-staged") {
        const entry = held.get(heldKey(id, parsed.data.planId));
        const context = await preview.context(id);
        if (!entry || entry.started || entry.digest !== parsed.data.digest || entry.expiresAt < Date.now()
          || !context.eligible || !context.target || context.draft.revision !== entry.revision
          || parsed.data.revision !== entry.revision || fingerprint(context.target) !== fingerprint(entry.target)
          || fingerprint(parsed.data.target) !== fingerprint(entry.target))
          return { ok: false, error: { code: "stale-preview", message: "The reviewed Sync plan or Active Profile changed." } };
        const bindingNow = await binding.get(id, signal);
        if (!bindingNow.ok || bindingNow.value.canonicalPath !== entry.canonicalPath) return { ok: false, error: { code: 'stale-preview', message: 'The workspace changed.' } };
        const checked = await checkStaged({ stage: entry.stage, roots: entry.rootScopes, batches: entry.batches,
          target: entry.target, catalog: entry.catalog, workspace: entry.canonicalPath, review: entry.review }, signal);
        if (checked.ok) await checked.cleanup();
        const current = await preview.context(id);
        if (!current.eligible || !current.target || current.draft.revision !== entry.revision || fingerprint(current.target) !== fingerprint(entry.target))
          return { ok: false, error: { code: 'stale-preview', message: 'Release draft or Active Profile changed during preflight.' } };
        return checked.ok ? { ok: true, result: { clean: true, executable: false } }
          : { ok: false, error: { code: 'sync-staged-preflight-failed', message: checked.message } };
      }
      if (parsed.data.operation === "sync-execute") {
        const context = await preview.context(id);
        if (!context.eligible || !context.target) return { ok: false, error: { code: "profile-required", message: "Select a valid Active Profile and workspace." } };
        if (context.draft.revision !== parsed.data.revision || fingerprint(context.target) !== fingerprint(parsed.data.target))
          return { ok: false, error: { code: "stale-preview", message: "Release draft or Active Profile changed. Refresh and retry." } };
        const entry = held.get(heldKey(id, parsed.data.planId));
        if (!entry || entry.digest !== parsed.data.digest || entry.reviewKey !== parsed.data.reviewKey || entry.expiresAt < Date.now())
          return { ok: false, error: { code: "stale-preview", message: "The reviewed Sync plan expired or changed. Prepare Sync again." } };
        if (entry.started) return { ok: false, error: { code: "sync-already-running", message: "This Sync plan is already running or finished. Prepare a new plan." } };
        if (changing.has(id) || activeRun(id)) return { ok: false, error: { code: 'sync-busy', message: 'A Sync or draft change is already running.' } };
        const workspaceSessions = registry?.get(id)?.sessionIds ?? [];
        const originResolution = resolveOriginSession({ sessionId: parsed.data.originSessionId,
          workspaceSessionIds: [...workspaceSessions],
          hasSession: sessionId => sessions?.get(sessionId) !== undefined });
        entry.origin = originResolution.ok ? { sessionId: originResolution.sessionId } : { reason: originResolution.reason };
        entry.started = true;
        const workspace = await binding.get(id, undefined);
        if (!workspace.ok || workspace.value.canonicalPath !== entry.canonicalPath) {
          entry.started = false;
          return { ok: false, error: { code: "release-workspace-unavailable", message: "Release workspace is unavailable." } };
        }
        const profile = entry.target.profile;
        const stagedRun = entry.stagedRun;
        const changedRoots = entry.review.roots.filter(item => item.oldHash !== item.stageHash).length;
        const run = new SyncRun({ planId: entry.id, batches: entry.batches, replaceTotal: changedRoots, now: () => Date.now(), ports: {
          current: async () => {
            try {
              const now = await preview.context(id);
              const bound = await binding.get(id, undefined);
              const metadata = await nativeRun(undefined)(entry.canonicalPath, ['auth', 'profile', 'get', '--profile', profile]);
              return held.get(heldKey(id, entry.id)) === entry && now.eligible && now.target !== null
                && fingerprint(now.target) === fingerprint(entry.target) && now.draft.revision === entry.revision
                && bound.ok && bound.value.canonicalPath === entry.canonicalPath && metadata.ok
                && classifyProfileMetadata(entry.target, metadata.stdout).ok;
            } catch { return false; }
          },
          preflight: async () => stagedRun.recheck(),
          replace: async progress => {
            if (!stagedRun) throw new Error('Staged preflight is unavailable');
            for (const batch of entry.batches) await stagedRun.cwdFor(batch);
            const applied = await applyScopedTransition(entry.review);
            await verifyInstalledScopedTransition(entry.review);
            progress(applied.changed);
            await rm(entry.stage, { recursive: true, force: true }).catch(() => undefined);
          },
          push: async batch => {
            await verifyInstalledScopedTransition(entry.review);
            if (!stagedRun) throw new Error('Staged preflight is unavailable');
            const cwd = await stagedRun.cwdFor(batch);
            const outcome = await pushBatch(profile, cwd, batch, false);
            return outcome.unmapped ? { items: [] } : outcome;
          },
        } });
        entry.run = run;
        const originId = originResolution.ok ? originResolution.sessionId : undefined;
        const base = { runId: entry.id, planId: entry.id, workspaceId: id };
        if (originId !== undefined) recordSessionStatus(originId, { ...base, phase: "started",
          batches: entry.batches.length, processed: 0, pushTotal: entry.batches.reduce((n, batch) => n + batch.length, 0),
          succeeded: 0, failed: 0, unknown: 0, skipped: 0 });
        void run.run().catch(() => undefined).finally(async () => {
          const final = run.status();
          if (originId !== undefined) recordSessionStatus(originId, { ...base,
            phase: final.phase === "finished" ? "finished" : "blocked",
            batches: final.batches, processed: final.processed, pushTotal: final.pushTotal,
            succeeded: final.succeeded, failed: final.failed, unknown: final.unknown, skipped: final.skipped,
            ...(final.message === undefined ? {} : { message: final.message }) });
          if (stagedRun) await stagedRun.cleanup().catch(() => undefined);
        });
        return { ok: true, result: run.status() };
      }
      if (parsed.data.operation === "sync-status") {
        const entry = held.get(heldKey(id, parsed.data.planId));
        const status: RunStatus | null = entry?.run?.status() ?? null;
        return { ok: true, result: { status, ...(entry ? { origin: entry.origin } : {}) } };
      }
      if (parsed.data.operation === "repositories" || parsed.data.operation === "branches") {
        const result = await binding.get(id, signal);
        if (!result.ok || result.value.status !== "ok" || result.value.detectedIcomposer !== true) {
          return { ok: false, error: { code: "release-workspace-unavailable", message: "Release workspace is unavailable" } };
        }
        const cwd = result.value.canonicalPath;
        const git = noninteractiveGit(ctx.subprocess, signal);

        try {
          return { ok: true, result: parsed.data.operation === "repositories"
            ? await discoverRepositories(git, cwd) : await listBranches(git, cwd, parsed.data.repository) };
        } catch {
          return { ok: false, error: { code: "release-git-unavailable", message: "Git lookup failed. Check the repository, network and Git credentials." } };
        }
      }
      if (parsed.data.operation === "catalog") {
        const target = (await resolveTarget(id)).target;
        if (!target) return { ok: false, error: { code: "profile-required", message: (await resolveTarget(id)).issue?.message ?? "Select a Profile in the Profile Picker." } };
        try {
          const verification = await checkProfile(target, signal);
          if (verification.ok === false) return "reason" in verification ? profileIssue(verification) : verification;
          const current = (await resolveTarget(id)).target;
          if (fingerprint(current) !== fingerprint(target)) return { ok: false, error: { code: "stale-preview", message: "Release preview is stale" } };
          const catalog = await loadNativeCatalog(tmpdir(), target, nativeRun(signal), signal);
          if (fingerprint((await resolveTarget(id)).target) !== fingerprint(target)) return { ok: false, error: { code: "stale-preview", message: "Release preview is stale" } };
          // The picker needs codes and labels; numeric ids stay on the host.
          return { ok: true, result: {
            // The picker needs codes, labels and the ambiguity flag; numeric ids stay here.
            modules: catalog.modules.map(module => ({ code: module.code, name: module.name, ...(module.ambiguous ? { ambiguous: true } : {}) })),
            groups: catalog.groups.map(group => ({ module: group.module, group: group.group, name: group.name, ...(group.ambiguous ? { ambiguous: true } : {}) })),
            conflicts: catalog.conflicts,
            environment: catalog.environment, tenant: catalog.tenant, observedAt: catalog.observedAt,
          } };
        } catch (error) {
          const auth = error instanceof Error && /rejected the Active Profile/i.test(error.message);
          return { ok: false, error: { code: auth ? "profile-rejected" : "catalog-unavailable",
            message: auth ? "IMO rejected the Active Profile. Restore access and retry." : "The environment catalog could not be read. Retry." } };
        }
      }
      if (parsed.data.operation === "directories") {
        const result = await binding.get(id, signal);
        if (!result.ok || result.value.status !== "ok" || result.value.detectedIcomposer !== true) {
          return { ok: false, error: { code: "release-workspace-unavailable", message: "Release workspace is unavailable" } };
        }
        const saved = { repository: parsed.data.repository, branch: parsed.data.branch, subdirectory: "" };
        try {
          // Repository directories come from one bounded fetch of the selected branch.
          const tree = await fetchGitTree(fetchGit(signal), tmpdir(), saved, path => path.startsWith("src/dev/"));
          return { ok: true, result: { directories: projectDirectories(tree.paths), commit: tree.commit, fetchedAt: tree.fetchedAt } };
        } catch {
          return { ok: false, error: { code: "release-git-unavailable", message: "Git lookup failed. Check the repository, network and Git credentials." } };
        }
      }
      /**
       * Deletion shares one trusted path: the Active Profile target, a verified
       * profile identity, the profile's own HTTPS tenant origin as the API base,
       * and the profile lease as the only credential source. The lease is compared
       * with the frozen target before a single request leaves the process.
       */
      const deleteFailure = (code: string, message: string) => ({ ok: false as const, error: { code, message } });
      const deletionTarget = async (id: string) => {
        const target = (await resolveTarget(id)).target;
        if (!target) return deleteFailure("profile-required", (await resolveTarget(id)).issue?.message ?? "Select a Profile in the Profile Picker.");
        const verification = await checkProfile(target, signal);
        if (verification.ok === false) return profileIssue(verification);
        if (target.tenantDomain === undefined) return deleteFailure("profile-target-mismatch",
          "The selected Profile has no usable HTTPS tenant domain, so asset deletion cannot be addressed in this environment. Reselect the Profile and retry.");
        return { ok: true as const, target };
      };
      /** One bounded call with the leased bearer token; never echoes the body. */
      const deletionCall = (token: string) => async (request: { method: "GET" | "POST"; url: string; headers: Readonly<Record<string, string>> }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60000);
        try {
          const response = await fetch(request.url, { method: request.method, headers: { ...request.headers, Authorization: `Bearer ${token}` },
            signal: controller.signal, redirect: "error" });
          const text = await response.text().catch(() => "");
          return { status: response.status, text };
        } catch {
          return { status: 0, text: "" };
        } finally { clearTimeout(timer); }
      };
      const withCredential = async <T>(id: string, target: Target,
        run: (transport: ReturnType<typeof deletionCall>, base: string, headers: Record<string, string>) => Promise<T>) => {
        let prepared;
        try {
          prepared = await auth.prepare({ profile: target.profile, env: target.environment, workspaceId: id }, signal);
        } catch {
          return deleteFailure("profile-credential-unavailable", "The Active Profile credential could not be prepared. Restore access in the Profile Picker and retry.");
        }
        if (!prepared.ok) return deleteFailure("profile-credential-unavailable",
          "The Active Profile credential could not be prepared. Restore access in the Profile Picker and retry.");
        const view = prepared.value.view;
        // Nothing is sent when the prepared credential is not the frozen target.
        const mismatch = leaseIdentityIssue(target, view);
        if (mismatch !== null) return deleteFailure("profile-target-mismatch", mismatch);
        const account = view.accountName ?? undefined;
        // Success is wrapped so callers cannot mistake the callback's own value for
        // an outcome envelope (that mismatch produced an opaque 500 before).
        const value = await prepared.value.use(async secret => run(deletionCall(secret.accessToken),
          target.tenantDomain!.replace(/\/+$/u, ""), deletionHeaders(target, { identity: account, name: account })));
        return { ok: true as const, value };
      };
      const deletionPlan = async (id: string, planId: string, digest: string) => {
        try {
          return { ok: true as const, plan: await preview.planFor(id, planId, digest) };
        } catch {
          return deleteFailure("stale-preview", "Release preview is stale");
        }
      };
      /**
       * The confirmed example calls `/api/platform/...`, while the DataIO reference
       * documents `/platform/...`. One read-only read tries the confirmed prefix and
       * then the documented one on 404; a mutating call never gets a fallback.
       */
      const dataioGet = async (transport: ReturnType<typeof deletionCall>, base: string,
        headers: Record<string, string>, path: string) => {
        const tried: number[] = [];
        let response = { status: 0, text: "" };
        for (const prefix of ["/api", ""]) {
          response = await transport({ method: "GET", url: `${base}${prefix}${path}`, headers });
          tried.push(response.status);
          if (response.status !== 404) break;
        }
        return { ...response, tried };
      };
      /** A read failure keeps its sanitized status trace so the cause is actionable. */
      class DeletionReadError extends Error {
        constructor(readonly what: "repositories" | "branches", readonly detail: string) { super(what); }
      }
      /**
       * A sanitized reason for a failed read. The values are fixed strings or a
       * described shape; no body, header, token or URL content is included.
       */
      const readFailureDetail = (error: unknown): string => {
        if (error instanceof DeletionReadError) return error.detail;
        if (error instanceof Error) return `${error.name}: ${error.message}`;
        return `unexpected ${typeof error}`;
      };
      const trustedRepositories = async (transport: ReturnType<typeof deletionCall>, base: string, headers: Record<string, string>) => {
        const response = await dataioGet(transport, base, headers, "/platform/dataio-gateway/git/v1/showGitRepos");
        if (response.status < 200 || response.status >= 300) {
          throw new DeletionReadError("repositories", `HTTP ${response.tried.join(" then ")}`);
        }
        try { return parseRepositories(response.text); }
        catch { throw new DeletionReadError("repositories", `HTTP ${response.status}; ${describeShape(response.text)}`); }
      };
      const trustedBranches = async (transport: ReturnType<typeof deletionCall>, base: string, headers: Record<string, string>,
        repository: string, repositories: readonly { url: string }[]) => {
        if (!repositories.some(option => option.url === repository)) throw new Error("untrusted-repository");
        const response = await dataioGet(transport, base, headers,
          `/platform/dataio-gateway/git/v1/showGitBranch?repository=${encodeURIComponent(repository)}`);
        if (response.status < 200 || response.status >= 300) {
          throw new DeletionReadError("branches", `HTTP ${response.tried.join(" then ")}`);
        }
        try { return parseBranches(response.text); }
        catch { throw new DeletionReadError("branches", `HTTP ${response.status}; ${describeShape(response.text)}`); }
      };
      const repositoriesOutcome = async (id: string) => {
        const resolved = await deletionTarget(id);
        if (resolved.ok === false) return resolved;
        try {
          const outcome = await withCredential(id, resolved.target, async (transport, base, headers) =>
            ({ repositories: await trustedRepositories(transport, base, headers) }));
          if (outcome.ok === false) return outcome;
          return { ok: true as const, repositories: outcome.value.repositories };
        } catch (error) {
          const detail = readFailureDetail(error);
          return { ok: false as const, error: { code: "delete-repositories-unavailable",
            message: "The repository list could not be read from this environment. Check the Profile access and retry.",
            ...(detail !== undefined ? { detail } : {}) } };
        }
      };
      if (parsed.data.operation === "delete-context") {
        const resolved = await deletionTarget(id);
        if (resolved.ok === false) return resolved;
        const plan = await deletionPlan(id, parsed.data.planId, parsed.data.digest);
        if (plan.ok === false) return plan;
        let selected;
        try { selected = selectedRows(plan.plan.rows, parsed.data.selection); }
        catch { return deleteFailure("selection-invalid", "The selection contains an unknown or non-deletion row. Regenerate the diff and select again."); }
        const { units, rejected } = deletionUnits(selected, plan.plan.sides);
        const executable = executableUnits(units);
        if (units.length === 0) return deleteFailure("selection-empty", "Select at least one deletion that maps to an iComposer asset.");
        const projected = units.map(unit => ({ owner: unit.owner, name: unit.name, icmpGroup: unit.icmpGroup, path: unit.path,
          files: unit.files, ...(unit.blocked ? { blocked: unit.blocked } : {}) }));
        const reps = await repositoriesOutcome(id);
        if (reps.ok === false) return { ok: true, result: { environment: plan.plan.target.environment, tenant: plan.plan.target.tenant,
          units: projected, rejected, assets: executable.length, selected: units.length,
          files: executable.reduce((sum, unit) => sum + unit.files.length, 0), repositories: [], repositoryIssue: reps.error.message } };
        return { ok: true, result: { environment: plan.plan.target.environment, tenant: plan.plan.target.tenant,
          units: projected, rejected, assets: executable.length, selected: units.length,
          files: executable.reduce((sum, unit) => sum + unit.files.length, 0), repositories: reps.repositories } };
      }
      if (parsed.data.operation === "delete-repositories") {
        const reps = await repositoriesOutcome(id);
        if (reps.ok === false) return reps;
        return { ok: true, result: { repositories: reps.repositories } };
      }
      if (parsed.data.operation === "delete-branches") {
        const resolved = await deletionTarget(id);
        if (resolved.ok === false) return resolved;
        try {
          const outcome = await withCredential(id, resolved.target, async (transport, base, headers) => {
            const repositories = await trustedRepositories(transport, base, headers);
            return { branches: await trustedBranches(transport, base, headers, parsed.data.repository, repositories) };
          });
          if (outcome.ok === false) return outcome;
          return { ok: true, result: { branches: outcome.value.branches } };
        } catch (error) {
          if (error instanceof Error && error.message === "untrusted-repository") {
            return deleteFailure("delete-destination-untrusted", "Choose a repository from the list this environment provides.");
          }
          const detail = readFailureDetail(error);
          return { ok: false as const, error: { code: "delete-branches-unavailable",
            message: "The branch list could not be read for this repository. Check access and retry.",
            ...(detail !== undefined ? { detail } : {}) } };
        }
      }
      if (parsed.data.operation === "delete-execute") return (async () => {
        const resolved = await deletionTarget(id);
        if (resolved.ok === false) return resolved;
        const target = resolved.target;
        const plan = await deletionPlan(id, parsed.data.planId, parsed.data.digest);
        if (plan.ok === false) return plan;
        let selected;
        try { selected = selectedRows(plan.plan.rows, parsed.data.selection); }
        catch { return deleteFailure("selection-invalid", "The selection contains an unknown or non-deletion row. Regenerate the diff and select again."); }
        const { units, rejected } = deletionUnits(selected, plan.plan.sides);
        const executable = executableUnits(units);
        if (units.length === 0) return deleteFailure("selection-empty", "Select at least one deletion that maps to an iComposer asset.");
        // A row this contract cannot address must be cleared by the user, never
        // quietly dropped from a run the user believes covers the selection.
        if (rejected.length > 0) return deleteFailure("selection-unmapped",
          `${rejected.length} selected row(s) cannot be mapped to an iComposer asset. Clear them from the selection and retry.`);
        const blocked = units.filter(unit => unit.blocked !== undefined);
        if (blocked.length > 0) return deleteFailure("selection-ineligible",
          `${blocked.length} selected asset(s) cannot be deleted safely: ${blocked[0]!.blocked!.reason}. Clear them from the selection and retry.`);
        if (executable.length > 200) return deleteFailure("selection-too-large",
          `Select at most 200 assets for one deletion (${executable.length} selected).`);
        if (!parsed.data.commitMessage.trim()) return deleteFailure("delete-request-invalid", "Enter a commit message.");
        let claim;
        try { claim = await preview.claimDeletion(id, parsed.data.planId, parsed.data.digest); }
        catch { return deleteFailure("stale-preview", "Release preview is stale"); }
        if (claim.status === "running") return deleteFailure("delete-already-running",
          "A deletion for this preview is already running. Wait for it to finish before retrying.");
        if (claim.status === "done") return deleteFailure("delete-already-completed",
          "This preview already ran a deletion. Regenerate the diff before deleting again.");
        let destructive = false;
        try {
          const outcome = await withCredential(id, target, async (transport, base, headers) => {
            // Both lists are read from the trusted environment now, so the posted
            // destination is one the server itself offers, not a caller's URL.
            const repositories = await trustedRepositories(transport, base, headers);
            const branches = await trustedBranches(transport, base, headers, parsed.data.repository, repositories);
            const untrusted = untrustedPick(parsed.data.repository, parsed.data.branch, repositories, branches);
            if (untrusted !== null) return { refusal: untrusted };
            const run = await runDeletion(transport, base, executable, { repository: parsed.data.repository,
              branch: parsed.data.branch, commitMessage: parsed.data.commitMessage, headers }, {
              signal,
              beforeEach: async () => {
                const current = (await resolveTarget(id)).target;
                if (!current || fingerprint(current) !== fingerprint(target)) throw new Error("Release target changed");
                if (!(await preview.stillCurrent(id, parsed.data.planId, parsed.data.digest))) throw new Error("Release preview is stale");
                destructive = true;
              },
            });
            return { run };
          });
          if (outcome.ok === false) { if (destructive) claim.finish(); else claim.release(); return outcome; }
          if ("refusal" in outcome.value) { claim.release();
            return deleteFailure("delete-destination-untrusted", outcome.value.refusal); }
          claim.finish();
          const run = outcome.value.run;
          return { ok: true, result: { results: run.results, deleted: run.deleted, failed: run.failed,
            unconfirmed: run.unconfirmed, skipped: run.skipped, requested: executable.length,
            stopped: run.stopped, ...(run.stoppedReason ? { stoppedReason: run.stoppedReason } : {}), complete: run.complete } };
        } catch (error) {
          if (destructive) claim.finish(); else claim.release();
          if (error instanceof Error && error.message === "untrusted-repository") {
            return deleteFailure("delete-destination-untrusted", "Choose a repository from the list this environment provides.");
          }
          return deleteFailure("delete-request-failed",
            "The deletion could not be completed. Regenerate the diff and review what remains before retrying.");
        }
      })();
      if (parsed.data.operation === "prepare") {
        const target = (await resolveTarget(id)).target;
        if (!target) return { ok: false, error: { code: "profile-required", message: (await resolveTarget(id)).issue?.message ?? "Select a Profile in the Profile Picker." } };
        if (fingerprint(parsed.data.target) !== fingerprint(target)) return { ok: false, error: { code: "stale-preview", message: "Release preview is stale" } };
        const verification = await checkProfile(target, signal);
        if (verification.ok === false) return "reason" in verification ? profileIssue(verification) : verification;
        return previewAction(preview, { ...parsed.data, target }, signal);
      }
      if (parsed.data.operation === "page") {
        return previewAction(preview, parsed.data, signal);
      }
      if (changing.has(id) || activeRun(id)) return { ok: false, error: { code: 'sync-busy', message: 'A Sync or draft change is already running.' } };
      changing.add(id);
      try {
        const saved = await preview.saveDraft(id, parsed.data.revision, parsed.data.fields);
        await dropHeld(id);
        return { ok: true, result: saved };
      } catch {
        return { ok: false, error: { code: "release-draft-rejected", message: "Draft was not saved. Check the workspace, repository and draft revision." } };
      } finally { changing.delete(id); }
    });
    ctx.effect(() => {
      const dispose = ctx.webServer.register({ kind: "exact", path: route.path, handler: route.handle });
      return async () => {
        dispose();
        for (const entry of held.values()) if (!entry.started) {
          await entry.stagedRun.cleanup().catch(() => undefined);
          await rm(entry.stage, { recursive: true, force: true }).catch(() => undefined);
        }
      };
    }, "release draft route");
  }
}
