import { repositoryAddress } from "./git.ts";
import type { TargetIssue } from "./target.ts";
import { assetDetail, decidePlan, fingerprint, makeAutoPlan, makePlan, pagePlan, type AnyPlan, type AutoBaseline, type AutoSource, type Baseline, type Plan, type Scope, type Snapshot, type Target } from "./plan.ts";

export type Draft = Readonly<{ revision: number; repository: string; branch: string; subdirectory: string; scope: Scope }>;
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
  source(workspace: Workspace, draft: Draft, signal?: AbortSignal): Promise<Snapshot>;
  baseline(workspace: Workspace, target: Target, scope: Scope, signal?: AbortSignal): Promise<Baseline>;
  /** Automatic scope: every `src/dev/<Level>/<Group>/` bucket the pinned branch holds. */
  auto?: {
    source(workspace: Workspace, draft: Draft, signal?: AbortSignal): Promise<AutoSource>;
    baseline(workspace: Workspace, target: Target, source: AutoSource, signal?: AbortSignal): Promise<AutoBaseline>;
  };
};
const empty: Draft = { revision: 0, repository: "", branch: "", subdirectory: "", scope: { recordUsage: "", module: "", group: "" } };
const keyOf = (workspace: Workspace) => fingerprint([workspace.id, workspace.canonicalPath]);
const targetKey = (target: Target | null) => fingerprint(target);

function draftFields(fields: Fields): Fields {
  const repository = fields.repository ? repositoryAddress(fields.repository) : "";
  if (repository === null) throw new Error("Repository must be a supported URL without credentials");
  const { branch, subdirectory, scope } = fields;
  for (const value of [branch, subdirectory, scope.recordUsage, scope.module, scope.group]) {
    if (typeof value !== "string" || value.length > 255 || /[\x00-\x1f]/.test(value)) throw new Error("Invalid release draft field");
  }
  return { repository, branch, subdirectory, scope: { recordUsage: scope.recordUsage, module: scope.module, group: scope.group } };
}

export class ReleasePreviewService {
  readonly #plans = new Map<string, AnyPlan>();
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
    const draft = await this.#ports.drafts.get(key) ?? empty;
    const target = await this.#selection(id);
    const targetIssue = target === null ? await this.#issue(id) : null;
    const plan = this.#plans.get(key);
    const current = plan && plan.revision === draft.revision && targetKey(target) === targetKey(plan.target);
    if (plan && !current) this.#plans.delete(key);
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
      const previous = await this.#ports.drafts.get(key) ?? empty;
      if (revision !== previous.revision || revision >= Number.MAX_SAFE_INTEGER) throw new Error("Release draft changed");
      const draft = { ...clean, revision: revision + 1 };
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
    try {
      const draft = await this.#ports.drafts.get(key);
      if (!draft || draft.revision !== revision) throw new Error("Release draft changed");
      const target = await this.#selection(id);
      if (!target) throw new Error((await this.#issue(id)).message);
      if (expectedTarget && targetKey(expectedTarget) !== targetKey(target)) throw new Error("Release preview is stale");
      if (!draft.repository || !draft.branch) throw new Error("Specify repository, branch, and release scope");
      const requested = [draft.scope.recordUsage.trim(), draft.scope.module.trim(), draft.scope.group.trim()];
      // Empty overrides mean automatic scope; partially filled overrides are ambiguous.
      const automatic = requested.every(value => !value);
      if (!automatic && !requested.every(Boolean)) throw new Error("Specify repository, branch, and release scope");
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
        const plan = makeAutoPlan({ workspace: id, revision, target, source, baseline });
        this.#plans.set(key, plan);
        return this.#summary(plan);
      }
      const snapshot = await this.#ports.source(workspace, draft, signal);
      await assertCurrent();
      const baseline = await this.#ports.baseline(workspace, target, draft.scope, signal);
      await assertCurrent();
      const plan = makePlan({ workspace: id, revision, target, scope: draft.scope, snapshot, baseline });
      this.#plans.set(key, plan);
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

  async page(id: string, planId: string, query: Parameters<typeof pagePlan>[1]) {
    return pagePlan((await this.#current(id, planId)).plan, query);
  }

  async detail(id: string, planId: string, asset: string) {
    return assetDetail((await this.#current(id, planId)).plan, asset);
  }

  async decide(id: string, request: Omit<Parameters<typeof decidePlan>[1], "workspace">) {
    const { plan, key } = await this.#current(id, request.id);
    const decision = decidePlan(plan, { ...request, workspace: id });
    if (decision.status === "rejected") this.#plans.delete(key);
    return decision;
  }
}
