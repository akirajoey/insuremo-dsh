import { repositoryAddress } from "./git.ts";
import { pathsForScope } from "./snapshot.ts";
import type { Catalog, ScopeResolution } from "./catalog.ts";
import type { TargetIssue } from "./target.ts";
import { decidePathPlan, fingerprint, makePathAutoPlan, makePathScopesPlan, pagePathPlan, type AnyPlan, type AutoBaseline, type AutoSource, type Baseline, type Plan, type Scope, type ScopesPlanEntry, type ScopesPlanSkip, type Source, type SourceProvenance, type Target } from "./plan.ts";

/** The selected scopes: an empty list means the automatic whole-branch comparison. */
export type Draft = Readonly<{
  revision: number; repository: string; branch: string; subdirectory: string;
  /** Distinct, complete `Record usage / Module / Group` tuples. */
  scopes: readonly Scope[];
  /**
   * A legacy draft whose single `scope` was only partially filled. It is surfaced
   * as is so the pane can ask for a repair; it never becomes a comparison scope.
   */
  legacyScope?: Scope;
  /** The pre-picker persisted field; read for migration, never written. */
  scope?: Scope;
}>;
type Fields = Omit<Draft, "revision">;
type Workspace = Readonly<{ id: string; canonicalPath: string; detectedIcomposer?: boolean }>;
type Ports = {
  workspace(id: string): Promise<Workspace | null>;
  target(id: string): Promise<Target | null>;
  /** Why no target exists; the pane shows this instead of a generic prompt. */
  targetIssue?(id: string): Promise<TargetIssue>;
  drafts: {
    get(key: string): Promise<Draft | undefined>;
    put(key: string, draft: Draft): Promise<void>;
  };
  /** One fresh fetch of the selected remote branch per request; paths only. */
  sourceAll(workspace: Workspace, draft: Draft, signal?: AbortSignal): Promise<{ provenance: SourceProvenance; paths: readonly string[] }>;
  /** Read-only environment catalog (modules and groups) of the current target. */
  catalog(workspace: Workspace, target: Target, signal?: AbortSignal): Promise<Catalog>;
  /** Resolve one selected tuple to its environment ids, or say why it cannot. */
  resolveScope(catalog: Catalog, scope: Scope): ScopeResolution;
  /**
   * Scoped environment download for an already-resolved scope, paths only.
   * `sourcePaths` are this scope's Git paths from the same fetch, so the loader
   * can recheck the Function paths the bulk read omitted.
   */
  baseline(workspace: Workspace, target: Target, scope: Scope, resolution: { ok: true; moduleId: string; groupId: string },
    sourcePaths?: readonly string[], signal?: AbortSignal): Promise<Baseline>;
  /** Automatic scope: every `src/dev/<Level>/<Group>/` bucket of the same fetch. */
  auto?: {
    source(workspace: Workspace, draft: Draft, signal?: AbortSignal): Promise<AutoSource>;
    baseline(workspace: Workspace, target: Target, source: AutoSource, signal?: AbortSignal): Promise<AutoBaseline>;
  };
};
const NO_SCOPE: Scope = { recordUsage: "", module: "", group: "" };
const empty: Draft = { revision: 0, repository: "", branch: "", subdirectory: "", scopes: [] };
const scopeKey = (scope: Scope): string => JSON.stringify([scope.recordUsage, scope.module, scope.group]);
/**
 * Errors that make the whole request unusable, rather than one scope: a cancelled
 * request, a changed draft/identity, or an Active Profile the environment rejects.
 */
export function fatalPreviewError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /stale|Release draft changed|workspace is unavailable|rejected the Active Profile|Select a valid Active Profile target|cancelled|aborted/i.test(error.message);
}
const complete = (scope: Scope): boolean => [scope.recordUsage, scope.module, scope.group].every(part => part.trim().length > 0);

/**
 * Normalize a stored draft: an explicit tuple list wins; a legacy single scope
 * converts when complete, stays automatic when empty, and is surfaced for repair
 * when only partially filled. Nothing is dropped silently and nothing is guessed.
 */
export function normalizeDraft(stored: Draft): Draft {
  const scopes = Array.isArray(stored.scopes) ? dedupeScopes(stored.scopes.filter(complete)) : [];
  if (scopes.length > 0) return { ...stored, scopes };
  const legacy = stored.legacyScope ?? stored.scope;
  if (legacy === undefined) return { ...stored, scopes: [] };
  if (complete(legacy)) return { ...stored, scopes: [ { ...legacy } ], legacyScope: undefined, scope: undefined };
  const anyValue = [legacy.recordUsage, legacy.module, legacy.group].some(part => part.trim().length > 0);
  return { ...stored, scopes: [], scope: undefined, ...(anyValue ? { legacyScope: { ...legacy } } : { legacyScope: undefined }) };
}

/** Distinct tuples, first occurrence wins, order preserved. */
export function dedupeScopes(scopes: readonly Scope[]): Scope[] {
  const seen = new Set<string>();
  const result: Scope[] = [];
  for (const scope of scopes) {
    const key = scopeKey(scope);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ recordUsage: scope.recordUsage, module: scope.module, group: scope.group });
  }
  return result;
}
const keyOf = (workspace: Workspace) => fingerprint([workspace.id, workspace.canonicalPath]);
const targetKey = (target: Target | null) => fingerprint(target);

function draftFields(fields: Fields): Fields {
  const repository = fields.repository ? repositoryAddress(fields.repository) : "";
  if (repository === null) throw new Error("Repository must be a supported URL without credentials");
  const { branch, subdirectory, scopes, legacyScope } = fields;
  for (const value of [branch, subdirectory]) {
    if (typeof value !== "string" || value.length > 255 || /[\x00-\x1f]/.test(value)) throw new Error("Invalid release draft field");
  }
  const requested = Array.isArray(scopes) ? scopes : [];
  if (requested.length > 24) throw new Error("Select at most 24 Release scopes");
  const checked: Scope[] = [];
  for (const scope of requested) {
    if (scope === null || typeof scope !== "object") throw new Error("Invalid release draft field");
    const { recordUsage, module, group } = scope;
    for (const value of [recordUsage, module, group]) {
      if (typeof value !== "string" || value.length > 255 || /[\x00-\x1f]/.test(value)) throw new Error("Invalid release draft field");
    }
    // The persisted list only carries complete tuples; a partial one is a repair state, not a scope.
    if (![recordUsage, module, group].every(part => part.trim().length > 0)) continue;
    checked.push({ recordUsage, module, group });
  }
  const repaired = legacyScope === undefined ? undefined : {
    recordUsage: typeof legacyScope.recordUsage === "string" && legacyScope.recordUsage.length <= 255 ? legacyScope.recordUsage : "",
    module: typeof legacyScope.module === "string" && legacyScope.module.length <= 255 ? legacyScope.module : "",
    group: typeof legacyScope.group === "string" && legacyScope.group.length <= 255 ? legacyScope.group : "",
  };
  return {
    repository, branch, subdirectory,
    scopes: dedupeScopes(checked),
    ...(repaired !== undefined && !complete(repaired) ? { legacyScope: repaired } : {}),
  };
}

/**
 * Read-only Release preview: compares the set of project-relative iComposer
 * code paths the latest fetch of the selected branch holds against the set the
 * scoped environment download holds. Contents are never read on either side.
 */
export class ReleasePreviewService {
  readonly #plans = new Map<string, AnyPlan>();
  /** Claims live only as long as their original in-memory plan can be reached. */
  readonly #deletionClaims = new WeakMap<AnyPlan, { state: "running" | "done"; token: symbol }>();
  /**
   * Both sides of the current comparison, kept with the plan so an asset's
   * completeness can be proven: the diff rows alone cannot show a file that is
   * unchanged on both sides.
   */
  readonly #sides = new Map<string, { git: readonly string[]; env: readonly string[]; envComplete: boolean; owners: readonly { path: string; module: string }[] }>();
  readonly #pending = new Map<string, symbol>();
  readonly #writes = new Map<string, Promise<unknown>>();
  readonly #ports: Ports;

  constructor(ports: Ports) { this.#ports = ports; }

  async #eligible(id: string) {
    const workspace = id ? await this.#ports.workspace(id) : null;
    return workspace?.id === id && workspace.detectedIcomposer === true && workspace.canonicalPath ? workspace : null;
  }

  async #selection(id: string): Promise<Target | null> {
    const target = await this.#ports.target(id);
    if (!target || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(target.profile) || !Number.isSafeInteger(target.revision) || target.revision < 0
      || ![target.environment, target.gateway, target.tenant].every(value => value.trim())) return null;
    return structuredClone(target);
  }

  /** A missing target always carries a specific, actionable reason. */
  async #issue(id: string): Promise<TargetIssue> {
    try {
      return await this.#ports.targetIssue?.(id) ?? { code: "profile-required", message: "Select a Profile in the Profile Picker." };
    } catch {
      return { code: "profile-unavailable", message: "The Active Profile could not be read. Retry; if it persists, reopen Settings → InsureMO." };
    }
  }

  async context(id: string) {
    const workspace = await this.#eligible(id);
    if (!workspace) return { eligible: false as const };
    const key = keyOf(workspace);
    const draft = normalizeDraft(await this.#ports.drafts.get(key) ?? empty);
    const target = await this.#selection(id);
    const targetIssue = target === null ? await this.#issue(id) : null;
    const plan = this.#plans.get(key);
    const current = plan && plan.revision === draft.revision && targetKey(target) === targetKey(plan.target);
    if (plan && !current) { this.#plans.delete(key); this.#sides.delete(key); }
    return { eligible: true as const, draft: structuredClone(draft), target, targetIssue, preview: current ? this.#summary(plan) : null };
  }

  async saveDraft(id: string, revision: number, fields: Fields) {
    const workspace = await this.#eligible(id);
    if (!workspace) throw new Error("Release workspace is unavailable");
    const key = keyOf(workspace);
    const clean = draftFields(fields);
    const next = (this.#writes.get(key) ?? Promise.resolve()).then(async () => {
      const current = await this.#eligible(id);
      if (!current || keyOf(current) !== key) throw new Error("Release workspace is unavailable");
      const previous = normalizeDraft(await this.#ports.drafts.get(key) ?? empty);
      if (revision !== previous.revision || revision >= Number.MAX_SAFE_INTEGER) throw new Error("Release draft changed");
      const draft = { ...clean, revision: revision + 1 } as Draft;
      await this.#ports.drafts.put(key, structuredClone(draft));
      this.#pending.delete(key);
      this.#plans.delete(key);
      return draft;
    });
    const settled = next.catch(() => undefined);
    this.#writes.set(key, settled);
    try { return await next; }
    finally { if (this.#writes.get(key) === settled) this.#writes.delete(key); }
  }

  async prepare(id: string, revision: number, signal?: AbortSignal, expectedTarget?: Target) {
    signal?.throwIfAborted();
    const workspace = await this.#eligible(id);
    if (!workspace) throw new Error("Release workspace is unavailable");
    const key = keyOf(workspace);
    const request = Symbol();
    this.#pending.set(key, request);
    this.#plans.delete(key);
    this.#sides.delete(key);
    try {
      const stored = await this.#ports.drafts.get(key);
      if (!stored || stored.revision !== revision) throw new Error("Release draft changed");
      const draft = normalizeDraft(stored);
      const target = await this.#selection(id);
      if (!target) throw new Error((await this.#issue(id)).message);
      if (expectedTarget && targetKey(expectedTarget) !== targetKey(target)) throw new Error("Release preview is stale");
      if (!draft.repository || !draft.branch) throw new Error("Specify repository, branch, and release scope");
      // A partially filled legacy tuple must be repaired, never silently compared.
      if (draft.legacyScope !== undefined) throw new Error("Repair the legacy Release scope: select complete scopes or clear them");
      const automatic = draft.scopes.length === 0;
      const assertCurrent = async () => {
        const currentWorkspace = await this.#eligible(id);
        const currentDraft = await this.#ports.drafts.get(key);
        const currentTarget = await this.#selection(id);
        signal?.throwIfAborted();
        if (this.#pending.get(key) !== request || !currentWorkspace || keyOf(currentWorkspace) !== key
          || currentDraft?.revision !== revision || targetKey(currentTarget) !== targetKey(target)) throw new Error("Release preview is stale");
      };
      if (automatic) {
        const auto = this.#ports.auto;
        if (!auto) throw new Error("Specify repository, branch, and release scope");
        const source = await auto.source(workspace, draft, signal);
        await assertCurrent();
        const baseline = await auto.baseline(workspace, target, source, signal);
        await assertCurrent();
        const plan = makePathAutoPlan({ workspace: id, revision, target, source, baseline });
        this.#plans.set(key, plan);
        this.#sides.set(key, {
          git: source.buckets.flatMap(bucket => bucket.paths),
          env: baseline.scopes.flatMap(entry => entry.state === "observed" ? entry.paths : []),
          owners: baseline.scopes.flatMap(entry => entry.state === "observed" ? entry.paths.map(path => ({ path, module: entry.module })) : []),
          envComplete: baseline.scopes.every(entry => entry.state !== "observed" || entry.complete !== false),
        });
        return this.#summary(plan);
      }
      // One fetch, one catalog read, then one environment load per selected scope.
      const fetched = await this.#ports.sourceAll(workspace, draft, signal);
      await assertCurrent();
      const catalog = await this.#ports.catalog(workspace, target, signal);
      await assertCurrent();
      const directoryOf = (scope: Scope) => JSON.stringify([scope.recordUsage, scope.group]);
      const counts = new Map<string, number>();
      for (const scope of draft.scopes) counts.set(directoryOf(scope), (counts.get(directoryOf(scope)) ?? 0) + 1);
      const skipped: ScopesPlanSkip[] = [];
      const entries: ScopesPlanEntry[] = [];
      const unloaded: string[] = [];
      for (const scope of draft.scopes) {
        if ((counts.get(directoryOf(scope)) ?? 0) > 1) {
          // Two selected modules can only be told apart on the environment side;
          // their Git directory is the same, so neither can be attributed.
          skipped.push({ scope, reason: "ambiguous-ownership: another selected scope maps to the same Git directory" });
          continue;
        }
        const resolution = this.#ports.resolveScope(catalog, scope);
        if (!resolution.ok) {
          skipped.push({ scope, reason: `${resolution.reason}: the selected scope is not in the current environment catalog` });
          continue;
        }
        // Source-layout failures are deterministic and abort the request; only the
        // environment read below is isolated per scope.
        const source = pathsForScope(fetched.paths, scope);
        let baseline: Baseline;
        try {
          baseline = await this.#ports.baseline(workspace, target, scope, resolution, source, signal);
        } catch (error) {
          // Cancellation, staleness and a rejected target-wide Profile abort the
          // request; one scope's recoverable load failure only blocks that scope,
          // exactly like the automatic whole-branch mode.
          if (signal?.aborted || fatalPreviewError(error)) throw error;
          const reason = error instanceof Error && error.message.trim() ? error.message.trim() : "the scoped environment read failed";
          skipped.push({ scope, reason: `scope-load-failed: ${reason}` });
          unloaded.push(`${scope.recordUsage} / ${scope.module} / ${scope.group}: ${reason}`);
          continue;
        }
        await assertCurrent();
        entries.push({ scope, source, baseline });
      }
      if (!entries.length) {
        throw new Error(unloaded.length
          ? `No selected Release scope could be loaded: ${unloaded.join("; ")}`
          : "No selected Release scope could be attributed in this environment");
      }
      const plan = makePathScopesPlan({ workspace: id, revision, target, provenance: fetched.provenance,
        entries, skipped });
      this.#plans.set(key, plan);
      this.#sides.set(key, {
        git: fetched.paths,
        env: entries.flatMap(entry => entry.baseline.paths),
        owners: entries.flatMap(entry => entry.baseline.paths.map(path => ({ path, module: entry.scope.module }))),
        envComplete: entries.every(entry => entry.baseline.complete !== false),
      });
      return this.#summary(plan);
    } finally { if (this.#pending.get(key) === request) this.#pending.delete(key); }
  }

  async #current(id: string, planId: string) {
    const workspace = await this.#eligible(id);
    if (!workspace) throw new Error("Release workspace is unavailable");
    const key = keyOf(workspace);
    const context = await this.context(id);
    const plan = this.#plans.get(key);
    if (!context.eligible || context.preview?.id !== planId || plan?.id !== planId) throw new Error("Release preview is stale");
    return { plan, key };
  }

  #summary({ rows: _rows, ...summary }: AnyPlan) { return structuredClone(summary); }

  /**
   * The live plan for a deletion confirmation: only the current plan of the
   * current draft/target is returned, so a stale id or digest can never delete.
   */
  async planFor(id: string, planId: string, digest: string) {
    const { plan, key } = await this.#current(id, planId);
    if (plan.digest !== digest) throw new Error("Release preview is stale");
    const sides = this.#sides.get(key);
    return structuredClone({ target: plan.target, digest: plan.digest, rows: plan.rows, revision: plan.revision,
      ...(sides ? { sides } : {}) });
  }

  /** Claim the original current plan synchronously after the final identity check. */
  async claimDeletion(id: string, planId: string, digest: string) {
    const { plan, key } = await this.#current(id, planId);
    if (this.#plans.get(key) !== plan || plan.id !== planId || plan.digest !== digest) throw new Error("Release preview is stale");
    const existing = this.#deletionClaims.get(plan);
    if (existing) return { status: existing.state } as const;
    const token = Symbol();
    this.#deletionClaims.set(plan, { state: "running", token });
    return { status: "claimed" as const,
      release: () => { if (this.#deletionClaims.get(plan)?.token === token) this.#deletionClaims.delete(plan); },
      finish: () => { if (this.#deletionClaims.get(plan)?.token === token) this.#deletionClaims.set(plan, { state: "done", token }); },
    };
  }

  /** Cheap freshness probe used immediately before each destructive request. */
  async stillCurrent(id: string, planId: string, digest: string): Promise<boolean> {
    try {
      const { plan } = await this.#current(id, planId);
      return plan.digest === digest;
    } catch { return false; }
  }

  async page(id: string, planId: string, query: { category?: "added" | "deleted" | "unconfirmed"; offset?: number; limit?: number; prefix?: string }) {
    return pagePathPlan((await this.#current(id, planId)).plan, query);
  }

  async decide(id: string, request: { revision: number; target: Target; id: string; digest: string; decision: "confirm" | "reject" }) {
    const { plan, key } = await this.#current(id, request.id);
    const decision = decidePathPlan(plan, { ...request, workspace: id });
    if (decision.status === "rejected") { this.#plans.delete(key); this.#sides.delete(key); }
    return decision;
  }
}
