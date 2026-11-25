import { Service, type Context } from "@deepseek-ai/cordis";
import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";
import type { ImoActiveProfile } from "../../../insuremo-service/src/active-profile.ts";
import { parseWorkspaceId } from "../../../insuremo-service/src/auth/workspace.ts";
import { OVERVIEW_PATH } from "../../../insuremo-service/src/overview/paths.ts";
import { actionRoute } from "../../../insuremo-service/src/overview/write-routes.ts";
import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess";
import { tmpdir } from "node:os";
import { classifyGitFailure, discoverRepositories, listBranches, prepareGitTree, type Git } from "./git.ts";
import { releaseSourcePath, sourceSnapshot } from "./snapshot.ts";
import { previewAction, previewRequest } from "./preview-action.ts";
import type { WorkspaceBindingServiceFace } from "../../../workspace-binding/src/index.ts";
import { loadNativeObservedBaseline, loadNativeScopes } from "./native-inventory.ts";
import { sourceAuto } from "./auto-scope.ts";
import { runCaptureDetailed } from "../../../insuremo-service/src/run.ts";
import { ReleasePreviewService } from "./service.ts";
import { activeProfileIssue, targetFromProfile, type TargetIssue } from "./target.ts";
import type { ImoAuth } from "../../../insuremo-service/src/auth/types.ts";
import type { Target } from "./plan.ts";

const field = z.string().max(255);
const fields = z.object({
  repository: z.string().max(2048), branch: field, subdirectory: field,
  scope: z.object({ recordUsage: field, module: field, group: field }).strict(),
}).strict();
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const draft = fields.extend({ revision });
const request = z.discriminatedUnion("operation", [
  ...previewRequest,
  z.object({ operation: z.literal("context"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("save"), workspaceId: z.string(), revision, fields }).strict(),
  z.object({ operation: z.literal("repositories"), workspaceId: z.string() }).strict(),
  z.object({ operation: z.literal("branches"), workspaceId: z.string(), repository: z.string().max(2048) }).strict(),
]);
const domainDefinition = defineDomain({
  name: "workbench_release_drafts", version: 1,
  tables: { drafts: domainTable<string, z.infer<typeof draft>>(draft) },
});

export function noninteractiveGit(runtime: SubprocessRuntime, signal: AbortSignal): Git {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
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
        stdio: { stdin: "ignore", stdout: { maxBytes: 64 * 1024 }, stderr: { maxBytes: 16 * 1024 } } });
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
  static inject = ["workspaceBinding", "imoActiveProfile", "imoAuth", "storageDomain", "webServer", "subprocess"] as const;
  constructor(ctx: Context) { super(ctx, "workbenchReleaseDrafts"); }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx;
    const binding = ctx.get<WorkspaceBindingServiceFace>("workspaceBinding")!;
    const profiles = ctx.get<ImoActiveProfile>("imoActiveProfile")!;
    const auth = ctx.get<ImoAuth>("imoAuth")!;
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
      const row = fresh?.ok ? fresh.value.profiles.find(candidate => candidate.profileName === view.storedProfileName) : undefined;
      if (row) {
        const resolved = targetFromProfile(row, view.revision);
        return resolved.ok ? { target: resolved.target, issue: null } : { target: null, issue: resolved.issue };
      }
      return { target: null, issue: activeProfileIssue("missing") };
    };
    const preview = new ReleasePreviewService({      workspace: async id => {
        const result = await binding.get(id);
        return result.ok && result.value.status === "ok" ? {
          id: result.value.workspaceId, canonicalPath: result.value.canonicalPath, detectedIcomposer: result.value.detectedIcomposer,
        } : null;
      },
      target: async id => (await resolveTarget(id)).target,
      targetIssue: async id => (await resolveTarget(id)).issue ?? { code: "profile-required", message: "Select a Profile in the Profile Picker." },
      drafts: { get: async key => drafts.get(key), put: async (key, value) => { await drafts.put(key, value); } },
      source: async (_workspace, saved, signal) => sourceSnapshot(
        await prepareGitTree(noninteractiveGit(ctx.subprocess, signal ?? new AbortController().signal), tmpdir(), saved,
          path => releaseSourcePath(saved.scope, path)), saved.scope, true),
      baseline: async (_workspace, target, scope, signal) => loadNativeObservedBaseline(tmpdir(), target, scope, nativeRun(signal), signal),
      auto: {
        source: async (_workspace, saved, signal) => sourceAuto(
          await prepareGitTree(noninteractiveGit(ctx.subprocess, signal ?? new AbortController().signal), tmpdir(), saved,
            path => path.startsWith("src/dev/"))),
        baseline: async (_workspace, target, source, signal) => loadNativeScopes(tmpdir(), target, source.buckets, nativeRun(signal), signal),
      },
    });
    const route = actionRoute(`${OVERVIEW_PATH}/actions/release-draft`, async (body, signal) => {
      const parsed = request.safeParse(body);
      const id = parsed.success ? parseWorkspaceId(parsed.data.workspaceId) : undefined;
      if (!parsed.success || id === undefined) return { ok: false, error: { code: "invalid-release-draft", message: "Invalid release draft request" } };
      if (parsed.data.operation === "context") {
        const context = await preview.context(id);
        return { ok: true, result: { ...context, previewAvailable: context.eligible } };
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
      if (parsed.data.operation === "prepare" || parsed.data.operation === "page" || parsed.data.operation === "detail") {
        return previewAction(preview, parsed.data, signal);
      }
      try {
        return { ok: true, result: await preview.saveDraft(id, parsed.data.revision, parsed.data.fields) };
      } catch {
        return { ok: false, error: { code: "release-draft-rejected", message: "Draft was not saved. Check the workspace, repository and draft revision." } };
      }
    });
    ctx.effect(() => ctx.webServer.register({ kind: "exact", path: route.path, handler: route.handle }), "release draft route");
  }
}
