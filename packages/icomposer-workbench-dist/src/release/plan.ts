import { createHash, randomUUID } from "node:crypto";
import { codePaths, pathIssueText, type PathIssue } from "./paths.ts";

export type Scope = Readonly<{ recordUsage: string; module: string; group: string }>;
export type Target = Readonly<{ profile: string; revision: number; environment: string; gateway: string; tenant: string; credentialScope: "workspace" | "global"; tenantDomain?: string }>;

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const scopeKey = (scope: Scope): string => JSON.stringify([scope.recordUsage, scope.module, scope.group]);
export const inScope = (asset: Scope, scope: Scope): boolean => scopeKey(asset) === scopeKey(scope);

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, item]) => [key, canonical(item)]));
}
export const fingerprint = (value: unknown): string => `sha256:${createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex")}`;

/** Where the compared Git paths came from: the provenance shown with every result. */
export type SourceProvenance = Readonly<{
  repository: string;
  branch: string;
  /** Commit this fetch resolved; never a cached ref or a worktree HEAD. */
  commit: string;
  /** Local source subdirectory inside the repository, "" at the root. */
  subdirectory: string;
  /** When the fetch ran, UTC. */
  fetchedAt: string;
}>;

/** One side of the comparison: a complete set of project-relative code paths. */
export type Source = Readonly<{ scope: Scope; provenance: SourceProvenance; paths: readonly string[] }>;
export type Baseline = Readonly<{
  scope: Scope;
  paths: readonly string[];
  /** False when the scoped download could not be read fully; then absence is unproven. */
  complete: boolean;
  issue?: string;
  /** Exact-name recheck facts behind the merged paths, when one ran. */
  recheck?: Readonly<{ checked: number; verified: number; failed: number; overBudget: number }>;
  observed: true;
}>;
/** One repository `src/dev/<Level>/<Group>/` bucket; `module` is resolved in the target environment. */
export type ScopeBucket = Readonly<{ scope: Scope; paths: readonly string[] }>;
export type AutoSource = Readonly<{ provenance: SourceProvenance; buckets: readonly ScopeBucket[] }>;
export type AutoScopeStatus = Readonly<{
  scope: Scope; module: string; state: "observed"; paths: readonly string[];
  /** False when the scoped download was partial; then its absence proves nothing. */
  complete: boolean; issue?: string;
}>
  | Readonly<{ scope: Scope; module?: string; state: "blocked"; reason: "unknown-group" | "ambiguous-group" | "scope-load-failed" | "inventory-incomplete" }>;
export type AutoBaseline = Readonly<{ observed: true; scopes: readonly AutoScopeStatus[] }>;

export const categories = ["added", "deleted", "unconfirmed"] as const;
export type Category = typeof categories[number];
export type Row = Readonly<{
  key: string;
  /** Project-relative path, the row's whole identity. */
  path: string;
  scope: Scope;
  /** Every selected scope this path belongs to; the first one is `scope`. */
  scopes?: readonly Scope[];
  /**
   * `added`: the complete Git tree has the path and the complete environment
   * download does not. `deleted`: the complete Git tree does not have the path
   * the environment download enumerated. `unconfirmed`: the Git tree has the
   * path, but the environment read was partial, so its absence is unproven.
   */
  category: Category;
}>;
export type Totals = Readonly<{ added: number; deleted: number; unconfirmed: number }>;
/** A scope that contributed no rows to the list, with a reason the pane can show. */
export type Diagnostic = Readonly<{ scope: Scope; module?: string; reason: string }>;
export type ScopeSummary = Readonly<{
  recordUsage: string; group: string; module: string;
  state: "observed" | "blocked";
  reason?: string;
  /** Scoped paths read from each side. */
  source: number; environment: number;
}>;

const rowKey = (scope: Scope, path: string): string => JSON.stringify([scope.recordUsage, scope.module, scope.group, path]);

/**
 * Compare two path sets for one explicitly attested scope.
 *
 * - A path the environment download enumerated and the Git tree does not have is
 *   `deleted`: the Git side is complete here, so the absence is proven.
 * - A path the Git tree has and the download did not enumerate is `added` only
 *   when the download was read completely. With a partial read it is
 *   `unconfirmed`: the path may well exist in the environment.
 * - A path on both sides is omitted whatever the contents are.
 *
 * A receipt whose provenance is ambiguous never reaches this function: the
 * loader refuses that scope outright, so neither direction can use its files.
 */
export function comparePaths(input: {
  scope: Scope; provenance: SourceProvenance; source: readonly string[]; baseline: Baseline;
}): { rows: Row[]; totals: Totals; diagnostic?: Diagnostic } {
  const { scope, provenance, source, baseline } = input;
  if (![scope.recordUsage, scope.module, scope.group].every(field => field.trim())) throw new Error("Source and environment must attest the same explicit scope");
  if (!inScope(baseline.scope, scope)) throw new Error("Source and environment must attest the same explicit scope");
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(provenance.commit)) throw new Error("Invalid pinned Git commit");
  const environment = new Set(baseline.paths);
  const branch = new Set(source);
  const rows: Row[] = [];
  for (const path of branch) {
    if (environment.has(path)) continue;
    rows.push({ key: rowKey(scope, path), path, scope: { ...scope }, category: baseline.complete ? "added" : "unconfirmed" });
  }
  for (const path of environment) {
    if (!branch.has(path)) rows.push({ key: rowKey(scope, path), path, scope: { ...scope }, category: "deleted" });
  }
  rows.sort((left, right) => compare(left.path, right.path) || compare(left.category, right.category));
  const count = (category: Category) => rows.filter(row => row.category === category).length;
  const totals = { added: count("added"), deleted: count("deleted"), unconfirmed: count("unconfirmed") };
  const recheck = baseline.recheck;
  // An unavailable recheck reports zero attempts; it must not claim it verified
  // anything, and the scoped reason already says it did not run.
  const recheckNote = recheck === undefined || recheck.checked === 0 ? ""
    : `; ${recheck.verified} omitted Function path(s) were verified by exact name`
      + (recheck.failed > 0 ? `, ${recheck.failed} could not be verified` : "")
      + (recheck.overBudget > 0 ? `, ${recheck.overBudget} exceeded the recheck bound` : "");
  const diagnostic = baseline.complete ? undefined : {
    scope: { ...scope },
    reason: `environment-incomplete: ${baseline.issue ?? "the scoped download was not read completely"}; `
      + (totals.unconfirmed > 0
        ? `${totals.unconfirmed} Git-only path(s) are unconfirmed additions, not proven ones`
        : "no Git-only path was left unconfirmed")
      + recheckNote,
  };
  return { rows, totals, ...(diagnostic ? { diagnostic } : {}) };
}

export function makePathPlan(input: {
  workspace: string; revision: number; target: Target; scope: Scope;
  provenance: SourceProvenance; source: readonly string[]; baseline: Baseline;
}) {
  const { workspace, revision, target, scope, provenance, source, baseline } = structuredClone(input);
  const { rows, totals, diagnostic } = comparePaths({ scope, provenance, source, baseline });
  const summary = {
    workspace, revision, target, scope, observed: true as const,
    source: { repository: provenance.repository, branch: provenance.branch, commit: provenance.commit,
      subdirectory: provenance.subdirectory, fetchedAt: provenance.fetchedAt },
    totals,
  };
  const diagnostics = diagnostic ? [diagnostic] : [];
  const digest = fingerprint({ ...summary, rows, diagnostics, sourcePaths: source, environmentComplete: baseline.complete });
  return { ...summary, id: randomUUID(), digest, diagnostics, rows, canExecute: false as const };
}
export type Plan = ReturnType<typeof makePathPlan>;

/**
 * Automatic scope: every `src/dev/<Level>/<Group>/` bucket in the fetched
 * branch is compared on its own. A bucket the environment cannot resolve, or
 * whose scoped download is incomplete, contributes only its additions and one
 * diagnostic; it never invents deletions and never blocks the other buckets.
 */
export function makePathAutoPlan(input: {
  workspace: string; revision: number; target: Target; source: AutoSource; baseline: AutoBaseline;
}) {
  const { workspace, revision, target, source, baseline } = structuredClone(input);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(source.provenance.commit)) throw new Error("Invalid pinned Git commit");
  if (![target.environment, target.gateway, target.tenant].every(value => typeof value === "string" && value.trim())) throw new Error("Invalid release target");
  if (!source.buckets.length) throw new Error("No api, function, or model paths were found under src/dev in the fetched branch");
  const rows: Row[] = [];
  const totals = { added: 0, deleted: 0, unconfirmed: 0 };
  const diagnostics: Diagnostic[] = [];
  const scopes: ScopeSummary[] = [];
  for (const bucket of source.buckets) {
    const status = baseline.scopes.find(entry => entry.scope.recordUsage === bucket.scope.recordUsage && entry.scope.group === bucket.scope.group);
    if (!status) throw new Error("Environment scopes did not cover the source scopes");
    const { recordUsage, group } = bucket.scope;
    if (status.state === "blocked") {
      const module = status.module ?? "";
      const reason = `environment-${status.reason}`;
      diagnostics.push({ scope: { recordUsage, module, group }, reason });
      scopes.push({ recordUsage, group, module, state: "blocked", reason, source: bucket.paths.length, environment: 0 });
      continue;
    }
    const scope = { recordUsage, module: status.module, group };
    const plan = makePathPlan({ workspace, revision, target, scope,
      provenance: source.provenance, source: bucket.paths,
      baseline: { scope, paths: status.paths, complete: status.complete, ...(status.issue ? { issue: status.issue } : {}), observed: true } });
    rows.push(...plan.rows);
    totals.added += plan.totals.added;
    totals.deleted += plan.totals.deleted;
    totals.unconfirmed += plan.totals.unconfirmed;
    diagnostics.push(...plan.diagnostics);
    scopes.push({ recordUsage, group, module: status.module, state: "observed", source: bucket.paths.length, environment: status.paths.length });
  }
  rows.sort((left, right) => compare(left.path, right.path) || compare(left.category, right.category));
  const summary = {
    workspace, revision, target, observed: true as const,
    source: { repository: source.provenance.repository, branch: source.provenance.branch, commit: source.provenance.commit,
      subdirectory: source.provenance.subdirectory, fetchedAt: source.provenance.fetchedAt },
    scopes, totals,
  };
  const digest = fingerprint({ ...summary, rows, diagnostics, sourceBuckets: source.buckets });
  return { ...summary, id: randomUUID(), digest, diagnostics, rows, canExecute: false as const };
}
export type ScopesPlanEntry = Readonly<{ scope: Scope; source: readonly string[]; baseline: Baseline }>;
export type ScopesPlanSkip = Readonly<{ scope: Scope; reason: string }>;

/**
 * Explicitly selected scopes: one fresh fetch feeds every selected scope, each
 * scope keeps its own environment read and status, and the rows are merged by
 * project-relative path so a path selected through two scopes is reported once
 * while still naming every scope that owns it.
 */
export function makePathScopesPlan(input: {
  workspace: string; revision: number; target: Target; provenance: SourceProvenance;
  entries: readonly ScopesPlanEntry[]; skipped?: readonly ScopesPlanSkip[];
}) {
  const { workspace, revision, target, provenance, entries } = structuredClone(input);
  const skipped = structuredClone(input.skipped ?? []);
  if (!entries.length) throw new Error("Select at least one Release scope, or clear them to compare automatically");
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(provenance.commit)) throw new Error("Invalid pinned Git commit");
  const merged = new Map<string, { scope: Scope; scopes: Scope[]; category: Category }>();
  const scopes: ScopeSummary[] = [];
  const diagnostics: Diagnostic[] = [];
  const totals = { added: 0, deleted: 0, unconfirmed: 0 };
  const order = (scope: Scope) => [scope.recordUsage, scope.module, scope.group];
  const sorted = [...entries].sort((left, right) => {
    const a = order(left.scope); const b = order(right.scope);
    for (let i = 0; i < a.length; i++) { if (a[i]! !== b[i]!) return a[i]! < b[i]! ? -1 : 1; }
    return 0;
  });
  for (const entry of sorted) {
    const plan = makePathPlan({ workspace, revision, target, scope: entry.scope, provenance, source: entry.source, baseline: entry.baseline });
    for (const row of plan.rows) {
      const previous = merged.get(row.path);
      if (previous === undefined) merged.set(row.path, { scope: row.scope, scopes: [row.scope], category: row.category });
      else if (!previous.scopes.some(scope => scopeKey(scope) === scopeKey(row.scope))) previous.scopes.push(row.scope);
    }
    // A partial read still contributes its rows; it is reported as one observed
    // scope carrying the reason, never as a second blocked row for the same scope.
    for (const diagnostic of plan.diagnostics) diagnostics.push({ ...diagnostic });
    scopes.push({ recordUsage: entry.scope.recordUsage, group: entry.scope.group, module: entry.scope.module,
      state: "observed", ...(plan.diagnostics.length > 0 ? { reason: plan.diagnostics[0]!.reason } : {}),
      source: entry.source.length, environment: entry.baseline.paths.length });
  }
  for (const skip of skipped) {
    diagnostics.push({ scope: { ...skip.scope }, reason: skip.reason });
    scopes.push({ recordUsage: skip.scope.recordUsage, group: skip.scope.group, module: skip.scope.module,
      state: "blocked", reason: skip.reason, source: 0, environment: 0 });
  }
  const rows: Row[] = [...merged.entries()]
    .map(([path, value]) => ({ key: rowKey(value.scope, path), path, scope: value.scope, scopes: value.scopes, category: value.category }))
    .sort((left, right) => compare(left.path, right.path) || compare(left.category, right.category));
  for (const row of rows) {
    if (row.category === "added") totals.added += 1;
    else if (row.category === "deleted") totals.deleted += 1;
    else totals.unconfirmed += 1;
    if (row.scopes && row.scopes.length > 1) {
      // One path claimed by two selected scopes is reported once; the surfaces
      // below name both owners so nothing is silently merged.
      diagnostics.push({ scope: { ...row.scope }, reason: `path-shared-by: ${row.scopes.map(scope => order(scope).join(" / ")).join(", ")}` });
    }
  }
  const summary = {
    workspace, revision, target, observed: true as const,
    source: { repository: provenance.repository, branch: provenance.branch, commit: provenance.commit,
      subdirectory: provenance.subdirectory, fetchedAt: provenance.fetchedAt },
    scopes, totals,
  };
  const digest = fingerprint({ ...summary, rows, diagnostics, sourceScopes: entries.map(entry => ({ scope: entry.scope, paths: entry.source })), skipped });
  return { ...summary, id: randomUUID(), digest, diagnostics, rows, canExecute: false as const };
}
export type ScopesPlan = ReturnType<typeof makePathScopesPlan>;

export type AutoPlan = ReturnType<typeof makePathAutoPlan>;
export type AnyPlan = Plan | AutoPlan | ScopesPlan;

export function pagePathPlan(plan: { rows: readonly Row[]; totals: Totals; diagnostics: readonly Diagnostic[] },
  query: { category?: Category; offset?: number; limit?: number; prefix?: string } = {}) {
  const { category, offset = 0, limit = 50, prefix } = query;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error("Invalid page");
  if (category !== undefined && !(categories as readonly string[]).includes(category)) throw new Error("Invalid page");
  if (prefix !== undefined && (prefix.length > 2048 || /[\x00-\x1f]/.test(prefix))) throw new Error("Invalid page");
  const filtered = plan.rows.filter(row => (!category || row.category === category) && (!prefix || row.path.startsWith(prefix)));
  const items = filtered.slice(offset, offset + limit).map(row => ({
    key: row.key, path: row.path, category: row.category, recordUsage: row.scope.recordUsage, group: row.scope.group,
  }));
  return structuredClone({ items, totals: plan.totals, diagnostics: plan.diagnostics, matched: filtered.length, next: offset + limit < filtered.length ? offset + limit : null });
}

/** The preview is read-only: a confirmed path plan has nothing to execute here. */
export function decidePathPlan(plan: AnyPlan, request: { workspace: string; revision: number; target: Target; id: string; digest: string; decision: "confirm" | "reject" }) {
  if (request.workspace !== plan.workspace || request.revision !== plan.revision || request.id !== plan.id || request.digest !== plan.digest
    || fingerprint(request.target) !== fingerprint(plan.target)) return { status: "stale-plan" as const };
  return request.decision === "reject" ? { status: "rejected" as const } : { status: "execution-unavailable" as const };
}

/** Validate a scoped listing before it becomes a comparison side. */
export function attestedPaths(paths: readonly string[], strict: boolean): { paths: string[]; issue?: string } {
  const result = codePaths(paths, strict);
  return result.issue ? { paths: result.paths, issue: pathIssueText(result.issue as PathIssue) } : { paths: result.paths };
}
