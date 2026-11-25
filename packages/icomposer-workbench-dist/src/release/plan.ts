import { createHash, randomUUID } from "node:crypto";

export type Scope = Readonly<{ recordUsage: string; module: string; group: string }>;
export type Target = Readonly<{ profile: string; revision: number; environment: string; gateway: string; tenant: string }>;
export type Asset = Scope & Readonly<{ kind: string; name: string; files: Readonly<Record<string, string>> }>;
export type EnvironmentAsset = Asset & Readonly<{ id: string; version: string }>;
export type Snapshot = Readonly<{ commit: string; digest: string; scope: Scope; assets: readonly Asset[] }>;
export type Baseline = Readonly<{ scope: Scope; assets: readonly EnvironmentAsset[]; observed?: true }>;
/** One repository `src/dev/<Level>/<Group>/` bucket; `module` is resolved in the target environment. */
export type ScopeBucket = Readonly<{ scope: Scope; assets: readonly Asset[] }>;
export type AutoSource = Readonly<{ commit: string; digest: string; buckets: readonly ScopeBucket[] }>;
export type AutoScopeStatus = Readonly<{ scope: Scope; module: string; state: "observed"; assets: readonly EnvironmentAsset[] }>
  | Readonly<{ scope: Scope; module?: string; state: "blocked"; reason: "unknown-group" | "ambiguous-group" | "scope-load-failed" }>;
export type AutoBaseline = Readonly<{ observed: true; scopes: readonly AutoScopeStatus[] }>;
export type AutoScopeSummary = Readonly<{ recordUsage: string; group: string; module: string; state: "observed" | "blocked"; reason?: string; assets: number }>;
const categories = ["added", "changed", "deleted", "unchanged", "blocked"] as const;
export type Category = typeof categories[number];
export type Row = Readonly<{
  key: string; identity: Omit<Asset, "files">; category: Category;
  source?: Asset; environment?: EnvironmentAsset; reason?: string;
}>;

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const scopeKey = (scope: Scope): string => JSON.stringify([scope.recordUsage, scope.module, scope.group]);
export const inScope = (asset: Scope, scope: Scope): boolean => scopeKey(asset) === scopeKey(scope);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, item]) => [key, canonical(item)]));
}
export const fingerprint = (value: unknown): string => `sha256:${createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex")}`;
const identity = ({ recordUsage, module, group, kind, name }: Asset): Omit<Asset, "files"> => ({ recordUsage, module, group, kind, name });
const keyOf = (asset: Asset): string => JSON.stringify([scopeKey(asset), asset.kind, asset.name]);

function content(asset: Asset): Record<string, string> {
  const entries = Object.entries(asset.files);
  if (asset.kind === "model") {
    const swagger = entries.filter(([path]) => path.endsWith(".json"));
    if (swagger.length !== 1) throw new Error("Model requires one Swagger document");
    const value: unknown = JSON.parse(swagger[0]![1]);
    if (!value || typeof value !== "object" || !("swagger" in value || "openapi" in value)) throw new Error("Invalid Swagger document");
    return { swagger: JSON.stringify(canonical(value)) };
  }
  if (!entries.some(([path]) => path.endsWith(".groovy"))) throw new Error("Groovy source is required");
  return Object.fromEntries(entries.map(([path, text]) => [path, text.replace(/\r\n?/g, "\n")]));
}

function index<T extends Asset>(assets: readonly T[], scope: Scope): Map<string, T[]> {
  const indexed = new Map<string, T[]>();
  for (const asset of assets) {
    if (!inScope(asset, scope)) continue;
    const key = keyOf(asset);
    const matches = indexed.get(key) ?? [];
    matches.push(asset);
    indexed.set(key, matches);
  }
  return indexed;
}

function classify(key: string, sources: readonly Asset[], environments: readonly EnvironmentAsset[]): Row {
  const source = sources[0];
  const environment = environments[0];
  const asset = (source ?? environment)!;
  const row = { key, identity: identity(asset), source, environment };
  if (sources.length > 1 || environments.length > 1) return { key, identity: row.identity, category: "blocked", reason: "duplicate-identity" };
  if (!["api", "function", "model"].includes(asset.kind)) return { ...row, category: "blocked", reason: "unsupported-asset" };
  if (!asset.name.trim() || (environment && (!environment.id.trim() || !environment.version.trim()))) {
    return { ...row, category: "blocked", reason: "missing-identity-or-target-metadata" };
  }
  try {
    const sourceContent = source && content(source);
    const environmentContent = environment && content(environment);
    if (!sourceContent) return { ...row, category: "deleted" };
    if (!environmentContent) return { ...row, category: "added", reason: "create-contract-unavailable" };
    return { ...row, category: fingerprint(sourceContent) === fingerprint(environmentContent) ? "unchanged" : "changed" };
  } catch {
    return { ...row, category: "blocked", reason: "missing-or-invalid-source-content" };
  }
}

export function makePlan(input: { workspace: string; revision: number; target: Target; scope: Scope; snapshot: Snapshot; baseline: Baseline }) {
  const { workspace, revision, target, scope, snapshot, baseline } = structuredClone(input);
  if (![scope.recordUsage, scope.module, scope.group].every(field => field.trim()) || !inScope(snapshot.scope, scope) || !inScope(baseline.scope, scope)) {
    throw new Error("Source and environment must attest the same explicit scope");
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(snapshot.commit) || !/^sha256:[a-f0-9]{64}$/.test(snapshot.digest)) throw new Error("Invalid snapshot reference");
  const source = index(snapshot.assets, scope);
  const environment = index(baseline.assets, scope);
  const outsideNames = (assets: readonly Asset[]) => new Set(assets.filter(asset => !inScope(asset, scope)).map(asset => JSON.stringify([asset.kind, asset.name])));
  const outsideSource = outsideNames(snapshot.assets);
  const outsideEnvironment = outsideNames(baseline.assets);
  const rows = [...new Set([...source.keys(), ...environment.keys()])].sort(compare).map(key => {
    const left = source.get(key) ?? [];
    const right = environment.get(key) ?? [];
    if (baseline.observed) {
      const item = (left[0] ?? right[0])!;
      const row = { key, identity: identity(item) };
      if (left.length === 1 && right.length === 1 && ["api", "function", "model"].includes(item.kind)) {
        const comparable = (asset: Asset) => content(asset.kind === "model" ? asset : { ...asset, files: Object.fromEntries(Object.entries(asset.files).filter(([name]) => name.endsWith(".groovy"))) });
        try {
          const before = comparable(right[0]!);
          const after = comparable(left[0]!);
          if (fingerprint(Object.keys(before).sort()) === fingerprint(Object.keys(after).sort())) {
            return { ...row, source: left[0], environment: right[0], category: fingerprint(before) === fingerprint(after) ? "unchanged" as const : "changed" as const };
          }
        } catch { /* Invalid content cannot form a comparable pair. */ }
      }
      return { ...row, category: "blocked" as const, reason: "unconfirmed-pair" };
    }
    const row = classify(key, left, right);
    const name = JSON.stringify([row.identity.kind, row.identity.name]);
    if ((row.category === "deleted" && outsideSource.has(name)) || (row.category === "added" && outsideEnvironment.has(name))) {
      return { ...row, category: "blocked" as const, reason: "possible-cross-scope-move" };
    }
    return row;
  });
  const totals = { added: 0, changed: 0, deleted: 0, unchanged: 0, blocked: 0 };
  for (const row of rows) totals[row.category]++;
  const summary = { workspace, revision, target, scope, ...(baseline.observed ? { observed: true as const } : {}), source: { commit: snapshot.commit, digest: snapshot.digest }, totals };
  // Include the complete input inventories, including conflicting records that summaries omit.
  const stable = (assets: readonly Asset[]) => assets.map(fingerprint).sort(compare);
  const digest = fingerprint({ ...summary, rows, sourceInventory: stable(snapshot.assets), environmentInventory: stable(baseline.assets) });
  return { ...summary, id: randomUUID(), digest, rows, canExecute: false as const };
}
export type Plan = ReturnType<typeof makePlan>;

/**
 * Automatic scope: every `src/dev/<Level>/<Group>/` bucket in the pinned branch is
 * resolved and compared on its own. A bucket the environment cannot resolve
 * becomes one blocked row; it never contributes assets, so a failure can never
 * be reported as a deletion and never blocks the other buckets.
 */
export function makeAutoPlan(input: { workspace: string; revision: number; target: Target; source: AutoSource; baseline: AutoBaseline }) {
  const { workspace, revision, target, source, baseline } = structuredClone(input);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(source.commit) || !/^sha256:[a-f0-9]{64}$/.test(source.digest)) throw new Error("Invalid snapshot reference");
  if (![target.environment, target.gateway, target.tenant].every(value => typeof value === "string" && value.trim())) throw new Error("Invalid release target");
  if (!source.buckets.length) throw new Error("No api, function, or model assets were found under src/dev in the pinned branch");
  const rows: Row[] = [];
  const totals = { added: 0, changed: 0, deleted: 0, unchanged: 0, blocked: 0 };
  const scopes: AutoScopeSummary[] = [];
  for (const bucket of source.buckets) {
    const status = baseline.scopes.find(entry => scopeKey(entry.scope) === scopeKey(bucket.scope));
    if (!status) throw new Error("Environment scopes did not cover the source scopes");
    const { recordUsage, group } = bucket.scope;
    if (status.state === "blocked") {
      const module = status.module ?? "";
      rows.push({ key: JSON.stringify([scopeKey(bucket.scope), "scope", module]), category: "blocked", reason: status.reason,
        identity: { recordUsage, module, group, kind: "scope", name: group } });
      totals.blocked++;
      scopes.push({ recordUsage, group, module, state: "blocked", reason: status.reason, assets: bucket.assets.length });
      continue;
    }
    const scope = { recordUsage, module: status.module, group };
    const plan = makePlan({ workspace, revision, target, scope,
      snapshot: { commit: source.commit, digest: source.digest, scope, assets: bucket.assets.map(asset => ({ ...asset, module: status.module })) },
      baseline: { scope, assets: status.assets.map(asset => ({ ...asset, module: status.module })), observed: true } });
    rows.push(...plan.rows);
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += plan.totals[key];
    scopes.push({ recordUsage, group, module: status.module, state: "observed", assets: status.assets.length });
  }
  const summary = { workspace, revision, target, observed: true as const, source: { commit: source.commit, digest: source.digest }, scopes, totals };
  const digest = fingerprint({ ...summary, rows, sourceInventory: source.buckets.map(bucket => ({ scope: bucket.scope, assets: bucket.assets.map(fingerprint).sort(compare) })) });
  return { ...summary, id: randomUUID(), digest, rows, canExecute: false as const };
}
export type AutoPlan = ReturnType<typeof makeAutoPlan>;
export type AnyPlan = Plan | AutoPlan;

export function pagePlan(plan: { rows: Plan["rows"]; totals: Plan["totals"] }, query: { category?: Category; kind?: string; module?: string; group?: string; name?: string; offset?: number; limit?: number } = {}) {
  const { category, kind, module, group, name, offset = 0, limit = 25 } = query;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid page");
  const filtered = plan.rows.filter(row => (!category || row.category === category) && (!kind || row.identity.kind === kind)
    && (!module || row.identity.module === module) && (!group || row.identity.group === group)
    && (!name || row.identity.name.toLowerCase().includes(name.toLowerCase())));
  const items = filtered.slice(offset, offset + limit).map(({ key, identity, category, reason }) => ({ key, identity, category, reason }));
  return structuredClone({ items, totals: plan.totals, matched: filtered.length, next: offset + limit < filtered.length ? offset + limit : null });
}

export function assetDetail(plan: { rows: Plan["rows"] }, key: string) {
  const row = plan.rows.find(item => item.key === key);
  if (!row) throw new Error("Asset not in plan");
  const size = [row.source, row.environment].reduce((sum, asset) => sum + Object.values(asset?.files ?? {}).reduce((n, text) => n + Buffer.byteLength(text), 0), 0);
  const summary = { key, identity: row.identity, category: row.category, reason: row.reason };
  if (size > 128 * 1024) return structuredClone({ ...summary, status: "too-large" as const });
  return structuredClone({ ...summary, status: "available" as const, before: row.environment?.files, after: row.source?.files });
}

export function decidePlan(plan: AnyPlan, request: { workspace: string; revision: number; target: Target; id: string; digest: string; decision: "confirm" | "reject" }) {
  // An automatic (observed) comparison is never an execution plan.
  if ("scopes" in plan) return request.decision === "reject" ? { status: "rejected" as const } : { status: "execution-unavailable" as const };
  if (request.workspace !== plan.workspace || request.revision !== plan.revision || request.id !== plan.id || request.digest !== plan.digest
    || fingerprint(request.target) !== fingerprint(plan.target)) return { status: "stale-plan" as const };
  if (request.decision === "reject") return { status: "rejected" as const };
  return { status: "execution-unavailable" as const };
}
