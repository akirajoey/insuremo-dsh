import { fingerprint, inScope, type Asset, type Plan, type Scope, type Target } from "./plan-inventory.ts";
import { ExecutorStore } from "./executor-store.ts";

type Stage = "delete" | "push" | "compile";
type Kind = "model" | "function" | "api";
type InventoryAsset = Readonly<{ key: string; id: string; version: string; digest: string }>;
type WorkItem = InventoryAsset & Readonly<{ files?: Asset["files"]; unchanged?: boolean }>;
type Request = Readonly<{
  operationId: string; inputDigest: string; stage: Stage; target: Target;
  planDigest: string; snapshot: Plan["source"]; items: readonly WorkItem[];
}>;
type Artifact = Readonly<{ ref: string; digest: string }>;
type Failure = Readonly<{ key: string; status: "failed"; code: "conflict" | "dependency" | "operation-failed" }>;
type Receipt = Failure | { key: string; status: "not-applied" }
  | { key: string; status: "deleted"; id: string; version: string }
  | (InventoryAsset & { status: "pushed" | "unchanged" })
  | (InventoryAsset & { status: "compiled"; sourceCode: Artifact; classData: Artifact });
type Intent = { request: Request; results: Receipt[] };
export type Authorization = Readonly<{ approvalId: string; binding: string }>;
export type ExecutorRun = {
  id: string; targetKey: string; plan: Plan; authorization: Authorization; batchSize: number;
  status: "queued" | "running" | "paused" | "compiled";
  stage: "preflight" | Stage; reason?: string; journal: Intent[];
};

/** Trusted fixture ports. The observation is a complete, scoped inventory and capability attestation. */
export interface FixtureExecutorAdapters {
  observe(input: Readonly<{ target: Target; scope: Scope; planDigest: string; snapshot: Plan["source"] }>): Promise<unknown>;
  delete(request: Request): Promise<unknown>;
  push(request: Request): Promise<unknown>;
  compile(request: Request): Promise<unknown>;
  reconcile(input: Readonly<{ request: Request; pending: readonly string[] }>): Promise<unknown>;
}

const kinds: readonly Kind[] = ["model", "function", "api"];
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length < 512 && value.trim() === value && !/[\x00-\x1f]/.test(value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const order = <T extends { key: string }>(items: readonly T[]): T[] => [...items].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
function immutable<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

/** The authorization attests the entire fixture plan, including every action and the frozen target. */
export const executionBinding = (plan: Plan): string => fingerprint({ contract: "fixture-executor/v1", plan });
const runId = (plan: Plan): string => fingerprint([plan.workspace, plan.id]);
const targetKey = (target: Target): string => fingerprint([target.gateway.trim().toLowerCase().replace(/\/+$/, ""), target.tenant]);

function assetDigest(asset: Asset): string {
  const entries = Object.entries(asset.files);
  if (!entries.length || entries.some(([path, text]) => !path || /[\\:\x00-\x1f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..") || typeof text !== "string")) throw new Error("Invalid asset files");
  if (asset.kind === "model") {
    const swagger = entries.filter(([path]) => path.endsWith(".json"));
    if (swagger.length !== 1) throw new Error("Model requires one Swagger document");
    const document: unknown = JSON.parse(swagger[0]![1]);
    if (!record(document) || !("swagger" in document || "openapi" in document)) throw new Error("Invalid Swagger document");
    return fingerprint(document);
  }
  if (!entries.some(([path]) => path.endsWith(".groovy"))) throw new Error("Missing Groovy source");
  return fingerprint(Object.fromEntries(entries.map(([path, text]) => [path, text.replace(/\r\n?/g, "\n")])));
}

function inventoryEntry(row: Plan["rows"][number]): InventoryAsset {
  const asset = row.environment!;
  return { key: row.key, id: asset.id, version: asset.version, digest: assetDigest(asset) };
}

function validatePlan(plan: Plan): void {
  if (plan.observed) throw new Error("Observed comparison is not an execution plan");
  if (!identifier(plan.id) || !identifier(plan.workspace) || !Number.isSafeInteger(plan.revision) || plan.revision < 0
    || !digestPattern.test(plan.digest) || !digestPattern.test(plan.source.digest) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(plan.source.commit)
    || ![plan.scope.recordUsage, plan.scope.module, plan.scope.group, plan.target.environment, plan.target.gateway, plan.target.tenant].every(identifier)
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(plan.target.profile) || !Number.isSafeInteger(plan.target.revision) || plan.target.revision < 0) {
    throw new Error("Invalid execution plan");
  }
  const keys = new Set<string>();
  const targetIds = new Set<string>();
  const totals = { added: 0, changed: 0, deleted: 0, unchanged: 0, blocked: 0 };
  for (const row of plan.rows) {
    if (row.category === "added" || row.category === "blocked") throw new Error("Execution plan contains unsupported actions");
    if (!["deleted", "changed", "unchanged"].includes(row.category) || row.reason || !kinds.includes(row.identity.kind as Kind)
      || !inScope(row.identity, plan.scope) || !identifier(row.identity.name) || !row.environment
      || !identifier(row.environment.id) || !identifier(row.environment.version)) throw new Error("Invalid execution row");
    const { recordUsage, module, group, kind, name } = row.identity;
    const key = (item: Pick<Asset, "recordUsage" | "module" | "group" | "kind" | "name">) =>
      JSON.stringify([JSON.stringify([item.recordUsage, item.module, item.group]), item.kind, item.name]);
    const deleteRow = row.category === "deleted";
    const targetId = JSON.stringify([kind, row.environment.id]);
    if (row.key !== key({ recordUsage, module, group, kind, name }) || keys.has(row.key) || targetIds.has(targetId) || row.key !== key(row.environment)
      || (deleteRow ? row.source !== undefined : !row.source || row.key !== key(row.source))) throw new Error("Invalid execution identity");
    const baseline = assetDigest(row.environment);
    if (row.source && (assetDigest(row.source) === baseline) !== (row.category === "unchanged")) throw new Error("Invalid execution content classification");
    keys.add(row.key);
    targetIds.add(targetId);
    totals[row.category]++;
  }
  if (fingerprint(totals) !== fingerprint(plan.totals)) throw new Error("Execution totals mismatch");
}

function successes(run: ExecutorRun, stage: Stage): Map<string, Receipt> {
  const complete = new Map<string, Receipt>();
  for (const intent of run.journal) {
    if (intent.request.stage !== stage) continue;
    for (const receipt of intent.results) {
      if (receipt.status !== "failed" && receipt.status !== "not-applied") complete.set(receipt.key, receipt);
    }
  }
  return complete;
}

function expectedInventory(run: ExecutorRun): InventoryAsset[] {
  const deleted = successes(run, "delete");
  const pushed = successes(run, "push");
  return order(run.plan.rows.filter(row => !deleted.has(row.key)).map(row => {
    const receipt = pushed.get(row.key);
    return receipt?.status === "pushed" || receipt?.status === "unchanged"
      ? { key: receipt.key, id: receipt.id, version: receipt.version, digest: receipt.digest }
      : inventoryEntry(row);
  }));
}

function nextOperation(run: ExecutorRun): { stage: Stage; items: WorkItem[] } | undefined {
  const removed = successes(run, "delete");
  const rows = order(run.plan.rows);
  const deletion = rows.find(row => row.category === "deleted" && !removed.has(row.key));
  if (deletion) return { stage: "delete", items: [inventoryEntry(deletion)] };
  const pushed = successes(run, "push");
  const compiled = successes(run, "compile");
  for (const stage of ["push", "compile"] as const) {
    const done = stage === "push" ? pushed : compiled;
    for (const kind of kinds) {
      const selected = rows.filter(row => row.source && row.identity.kind === kind && !done.has(row.key)).slice(0, run.batchSize);
      if (!selected.length) continue;
      const items = selected.map(row => {
        const baseline = inventoryEntry(row);
        const source = row.source!;
        const files = source.kind === "model" ? Object.fromEntries(Object.entries(source.files).filter(([name]) => name.endsWith(".json"))) : source.files;
        const receipt = pushed.get(row.key);
        const version = receipt?.status === "pushed" || receipt?.status === "unchanged" ? receipt.version : baseline.version;
        return { key: row.key, id: baseline.id, version, digest: assetDigest(source), files, unchanged: row.category === "unchanged" };
      });
      return { stage, items };
    }
  }
}

function pending(intent: Intent): string[] {
  const covered = new Set(intent.results.map(result => result.key));
  return intent.request.items.map(item => item.key).filter(key => !covered.has(key));
}

function artifact(value: unknown): Artifact | undefined {
  if (!record(value) || typeof value.ref !== "string" || !/^fixture:[A-Za-z0-9._/-]{1,240}$/.test(value.ref)
    || typeof value.digest !== "string" || !digestPattern.test(value.digest)) return undefined;
  return { ref: value.ref, digest: value.digest };
}

function parseReceipt(value: Record<string, unknown>, item: WorkItem, stage: Stage, recovery: boolean): Receipt | undefined {
  const { key } = item;
  if (value.status === "not-applied" && recovery) return { key, status: "not-applied" };
  if (value.status === "failed" && (value.code === "conflict" || value.code === "dependency" || value.code === "operation-failed")) return { key, status: "failed", code: value.code };
  if (value.id !== item.id) return undefined;
  if (stage === "delete" && value.status === "deleted" && value.version === item.version) return { key, status: "deleted", id: item.id, version: item.version };
  if (value.digest !== item.digest || !identifier(value.version)) return undefined;
  if (stage === "push" && (value.status === "pushed" || (value.status === "unchanged" && item.unchanged && value.version === item.version))) {
    return { key, status: value.status, id: item.id, version: value.version, digest: item.digest };
  }
  if (stage === "compile" && value.status === "compiled" && value.version === item.version) {
    const sourceCode = artifact(value.sourceCode);
    const classData = artifact(value.classData);
    if (sourceCode && classData) return { key, status: "compiled", id: item.id, version: item.version, digest: item.digest, sourceCode, classData };
  }
  return undefined;
}

function parseResponse(value: unknown, request: Request, keys: readonly string[], recovery = false): Receipt[] {
  if (!record(value) || value.operationId !== request.operationId || value.inputDigest !== request.inputDigest
    || !record(value.target) || fingerprint(value.target) !== fingerprint(request.target) || !Array.isArray(value.results)) return [];
  const allowed = new Set(keys);
  const seen = new Set<string>();
  const results: Receipt[] = [];
  const items = new Map(request.items.map(item => [item.key, item]));
  for (const raw of value.results) {
    if (!record(raw) || typeof raw.key !== "string" || !allowed.has(raw.key) || seen.has(raw.key)) return [];
    seen.add(raw.key);
    const receipt = parseReceipt(raw, items.get(raw.key)!, request.stage, recovery);
    if (receipt) results.push(receipt);
  }
  return results;
}

/** Fixture-only host seam. confirm is called by a trusted approval producer. */
export class FixtureReleaseExecutor {
  readonly #store: ExecutorStore<ExecutorRun>;
  readonly #adapter: FixtureExecutorAdapters;
  readonly #batchSize: number;

  constructor(store: ExecutorStore<ExecutorRun>, adapter: FixtureExecutorAdapters, batchSize = 100) {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error("Invalid executor batch size");
    this.#store = store;
    this.#adapter = adapter;
    this.#batchSize = batchSize;
  }

  confirm(input: Plan, approval: Authorization): ExecutorRun {
    const plan = structuredClone(input);
    if (!identifier(approval?.approvalId) || approval.binding !== executionBinding(plan)) throw new Error("Execution authorization mismatch");
    validatePlan(plan);
    const run = this.#store.insert({ id: runId(plan), targetKey: targetKey(plan.target), plan,
      authorization: { approvalId: approval.approvalId, binding: approval.binding }, batchSize: this.#batchSize,
      status: "queued", stage: "preflight", journal: [] });
    if (run.authorization.binding !== approval.binding) throw new Error("Conflicting authorization for existing run");
    return run;
  }

  status(id: string): ExecutorRun | undefined { return this.#store.get(id); }
  execute(id: string): Promise<ExecutorRun> { return this.#drive(id, false); }
  resume(id: string): Promise<ExecutorRun> { return this.#drive(id, true); }

  #load(id: string): ExecutorRun {
    const run = this.#store.get(id);
    if (!run || !identifier(run.authorization?.approvalId) || run.authorization.binding !== executionBinding(run.plan) || run.id !== runId(run.plan)
      || run.targetKey !== targetKey(run.plan.target)) throw new Error("Persisted execution authorization unavailable or mismatched");
    validatePlan(run.plan);
    return run;
  }

  #pause(run: ExecutorRun, reason: string): ExecutorRun {
    run.status = "paused";
    run.reason = reason;
    this.#store.save(run);
    return run;
  }

  async #observe(run: ExecutorRun, requireInventory: boolean): Promise<string | undefined> {
    try {
      const { target, scope, digest: planDigest, source: snapshot } = run.plan;
      const reply = await this.#adapter.observe(immutable(structuredClone({ target, scope, planDigest, snapshot })));
      if (!record(reply) || !record(reply.target) || fingerprint(reply.target) !== fingerprint(target)
        || !record(reply.scope) || fingerprint(reply.scope) !== fingerprint(scope) || reply.planDigest !== planDigest
        || !record(reply.snapshot) || fingerprint(reply.snapshot) !== fingerprint(snapshot)) return "target-or-plan-mismatch";
      if (!requireInventory) return;
      if (reply.complete !== true || reply.ready !== true || !Array.isArray(reply.assets)) return "preflight-incomplete";
      const inventory = reply.assets.map(entry => {
        if (!record(entry) || typeof entry.key !== "string" || !identifier(entry.id) || !identifier(entry.version) || typeof entry.digest !== "string") throw new Error("Invalid inventory");
        return { key: entry.key, id: entry.id, version: entry.version, digest: entry.digest };
      });
      if (fingerprint(order(inventory)) !== fingerprint(expectedInventory(run))) return "stale-inventory";
    } catch { return "preflight-unavailable"; }
  }

  async #write(intent: Intent): Promise<Receipt[]> {
    try {
      const request = immutable(structuredClone(intent.request));
      return parseResponse(await this.#adapter[request.stage](request), request, request.items.map(item => item.key));
    } catch { return []; }
  }

  async #recover(run: ExecutorRun, intent: Intent): Promise<string | undefined> {
    const keys = pending(intent);
    if (!keys.length) return;
    const validation = await this.#observe(run, false);
    if (validation) return validation;
    try {
      const payload = immutable(structuredClone({ request: intent.request, pending: keys }));
      intent.results.push(...parseResponse(await this.#adapter.reconcile(payload), intent.request, keys, true));
    } catch { /* No proof. Leave the intent unresolved. */ }
    this.#store.save(run);
    if (pending(intent).length) return "unknown-effect";
  }

  async #drive(id: string, resume: boolean): Promise<ExecutorRun> {
    const initial = this.#load(id);
    return this.#store.withTarget(initial.targetKey, async () => {
      const run = this.#load(id);
      if (run.status === "compiled") return run;
      const outstanding = run.journal.find(intent => pending(intent).length);
      if (!resume && outstanding) return this.#pause(run, "unknown-effect");
      if (run.status === "paused" && (!resume || run.reason === "stale-inventory")) return run;
      if (this.#store.forTarget(run.targetKey).some(other => other.id !== id && other.journal.some(intent => pending(intent).length))) {
        return this.#pause(run, "target-has-unresolved-run");
      }
      if (outstanding) {
        const reason = await this.#recover(run, outstanding);
        if (reason) return this.#pause(run, reason);
      }
      const failure = run.journal.flatMap(intent => intent.results).find(result => result.status === "failed");
      if (failure?.status === "failed") return this.#pause(run, failure.code);
      for (;;) {
        const operation = nextOperation(run);
        const gate = await this.#observe(run, true);
        if (gate) {
          if (run.journal.length && operation) run.stage = operation.stage;
          return this.#pause(run, gate);
        }
        if (!operation) {
          run.status = "compiled";
          run.stage = "compile";
          delete run.reason;
          this.#store.save(run);
          return run;
        }
        run.stage = operation.stage;
        const bound = { operationId: `${run.id}/${run.journal.length + 1}`, stage: operation.stage, items: operation.items,
          target: run.plan.target, planDigest: run.plan.digest, snapshot: run.plan.source };
        const intent = { request: { ...bound, inputDigest: fingerprint(bound) }, results: [] as Receipt[] };
        run.status = "running";
        delete run.reason;
        run.journal.push(intent);
        this.#store.save(run);
        intent.results = await this.#write(intent);
        this.#store.save(run);
        if (pending(intent).length) return this.#pause(run, "unknown-effect");
        const failed = intent.results.find(result => result.status === "failed");
        if (failed?.status === "failed") return this.#pause(run, failed.code);
      }
    });
  }
}
