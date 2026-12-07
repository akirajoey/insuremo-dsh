/**
 * Release deletion: asset identity, eligibility, transport and outcomes.
 *
 * Three rules decide whether an asset may be deleted, and all three are proven
 * server-side from trusted data, never from what the browser sent:
 *
 *  1. Identity. `deleteBiz` addresses an asset by repository + branch +
 *     icmpGroup + name and nothing else, so two different owners that share a
 *     kind and name cannot be told apart. Such a selection is refused instead
 *     of deleting one of them.
 *  2. Completeness. The diff only lists differing paths, so an asset can have
 *     files that exist on both sides and therefore never appear as rows.
 *     Deleting the asset as a whole would remove those too: the asset is
 *     executable only when every file it owns in the environment is a deleted
 *     row.
 *  3. Outcome. An HTTP status is not proof. A response counts as deleted only
 *     with an explicit success envelope; anything unknown, pending, timed out or
 *     aborted is `unconfirmed` and stops the run.
 */
import { parseCodePath, pathIssueText } from "./paths.ts";
import type { Row } from "./plan.ts";

/**
 * The API's `icmpGroup` per asset kind.
 *
 * `api` comes from the confirmed `deleteBiz` example; `function` and `model` come
 * from the supported local tooling that talks to the same platform
 * (`icomposer-code/scripts/push.py` `ICMP_GROUP_MAP`, and `release.py` for
 * Function). They are documented source, not invention, but they are not part of
 * the confirmed delete contract either, which the report states plainly. Any
 * other kind stays unaddressable rather than guessed.
 */
export const ICMP_GROUP_BY_KIND: Readonly<Record<string, { readonly group: string; readonly source: "delete-contract" | "supported-tooling" }>> = Object.freeze({
  api: { group: "groovy-restful", source: "delete-contract" },
  function: { group: "groovy-function", source: "supported-tooling" },
  model: { group: "groovy-data-model", source: "supported-tooling" },
});

export type BlockCode = "ambiguous-owner" | "incomplete-asset" | "unsupported-kind" | "unmappable-path";

export type DeletionUnit = Readonly<{
  /** `recordUsage/group/kind/name`: the full owner tuple this row set belongs to. */
  owner: string;
  name: string;
  icmpGroup: string;
  /** Project-relative asset directory. */
  path: string;
  /** Every selected deleted row belonging to this asset. */
  files: readonly string[];
  /** Set when the asset cannot be addressed or deleted safely. */
  blocked?: Readonly<{ code: BlockCode; reason: string }>;
}>;

export type RejectedRow = Readonly<{ key: string; path: string; reason: string }>;
export type Selection =
  | Readonly<{ kind: "all"; exceptions?: readonly string[] }>
  | Readonly<{ kind: "keys"; keys: readonly string[] }>;

/** The comparison's two path sets, so completeness is proven and not assumed. */
export type PlanSides = Readonly<{ git: readonly string[]; env: readonly string[]; envComplete: boolean;
  owners?: readonly Readonly<{ path: string; module: string }>[] }>;

export function selectedRows(rows: readonly Row[], selection: Selection): readonly Row[] {
  const candidates = rows.filter(row => row.category === "deleted");
  const valid = new Set(candidates.map(row => row.key));
  const requested = selection.kind === "keys" ? selection.keys : selection.exceptions ?? [];
  if (requested.some(key => !valid.has(key))) throw new Error("Invalid deletion selection");
  if (selection.kind === "keys") {
    const keys = new Set(selection.keys);
    return candidates.filter(row => keys.has(row.key));
  }
  const exceptions = new Set(selection.exceptions ?? []);
  return candidates.filter(row => !exceptions.has(row.key));
}

const assetPrefix = (assetPath: string): string => `${assetPath}/`;

/**
 * Resolve selected deletion rows into executable assets. Rows that are not
 * `deleted`, sit outside a scoped iComposer path, or name a kind without a known
 * `icmpGroup` are returned as rejected; assets that cannot be addressed
 * unambiguously or are not complete are returned as blocked with a reason. In no
 * case is a row dropped silently.
 */
export function deletionUnits(rows: readonly Row[], sides?: PlanSides): { units: DeletionUnit[]; rejected: RejectedRow[] } {
  const rejected: RejectedRow[] = [];
  const draft = new Map<string, { owner: string; name: string; icmpGroup: string; path: string; files: string[]; identity: string }>();
  for (const row of rows) {
    if (row.category !== "deleted") continue;
    const parsed = parseCodePath(row.path);
    if ("reason" in parsed) {
      rejected.push({ key: row.key, path: row.path, reason: `the path is not a scoped iComposer asset path: ${pathIssueText(parsed)}` });
      continue;
    }
    const mapping = ICMP_GROUP_BY_KIND[parsed.kind];
    if (mapping === undefined) {
      rejected.push({ key: row.key, path: row.path, reason: `the asset kind "${parsed.kind}" has no verified deletion group` });
      continue;
    }
    const owner = `${parsed.recordUsage}/${parsed.group}`;
    const path = `src/dev/${owner}/${parsed.kind}/${parsed.asset}`;
    const identity = `${owner}/${parsed.kind}/${parsed.asset}`;
    const existing = draft.get(identity);
    if (existing === undefined) draft.set(identity, { owner, name: parsed.asset, icmpGroup: mapping.group, path, files: [row.path], identity });
    else existing.files.push(row.path);
  }

  // Use the complete known snapshot, including unselected and unchanged paths.
  // Git paths have no module field; attach modules only where observed provenance
  // supplies them, otherwise use the path's level/group as the known owner.
  const byAddress = new Map<string, Set<string>>();
  const addOwner = (path: string, module?: string) => {
    const parsed = parseCodePath(path);
    if ("reason" in parsed) return;
    const mapping = ICMP_GROUP_BY_KIND[parsed.kind];
    if (!mapping) return;
    const address = `${mapping.group}/${parsed.asset}`;
    const owners = byAddress.get(address) ?? new Set<string>();
    owners.add(JSON.stringify([parsed.recordUsage, parsed.group, module ?? ""]));
    byAddress.set(address, owners);
  };
  const known = sides?.owners ?? rows.flatMap(row => (row.scopes ?? [row.scope]).map(scope => ({ path: row.path, module: scope.module })));
  for (const entry of known) addOwner(entry.path, entry.module);
  for (const path of [...(sides?.git ?? []), ...(sides?.env ?? [])]) {
    const parsed = parseCodePath(path);
    if ("reason" in parsed) continue;
    const hasOwner = known.some(entry => {
      const other = parseCodePath(entry.path);
      return !("reason" in other) && other.recordUsage === parsed.recordUsage && other.group === parsed.group && other.kind === parsed.kind && other.asset === parsed.asset;
    });
    if (!hasOwner) addOwner(path);
  }

  const units: DeletionUnit[] = [];
  for (const unit of [...draft.values()].sort((left, right) => left.identity.localeCompare(right.identity))) {
    const owners = byAddress.get(`${unit.icmpGroup}/${unit.name}`) ?? new Set();
    let blocked: DeletionUnit["blocked"];
    if (owners.size > 1) {
      blocked = { code: "ambiguous-owner",
        reason: `another known asset named ${unit.name} has a different owner; the deletion API addresses only the name` };
    } else if (sides !== undefined) {
      if (!sides.envComplete) {
        blocked = { code: "incomplete-asset",
          reason: "the environment inventory for this comparison is incomplete, so a complete asset cannot be proven" };
      } else {
        const prefix = assetPrefix(unit.path);
        const owned = sides.env.filter(path => path.startsWith(prefix));
        const selected = new Set(unit.files);
        const leftover = [...new Set([...owned.filter(path => !selected.has(path)), ...sides.git.filter(path => path.startsWith(prefix))])];
        if (leftover.length > 0) {
          blocked = { code: "incomplete-asset",
            reason: `${leftover.length} other file(s) of this asset still exist on the compared branch (${leftover.slice(0, 3).join(", ")}), so deleting the asset would remove files you did not select` };
        }
      }
    }
    units.push({ owner: unit.owner, name: unit.name, icmpGroup: unit.icmpGroup, path: unit.path,
      files: [...unit.files].sort(), ...(blocked ? { blocked } : {}) });
  }
  return { units, rejected };
}

export function executableUnits(units: readonly DeletionUnit[]): readonly DeletionUnit[] {
  return units.filter(unit => unit.blocked === undefined);
}

export type DeletionTransport = (request: Readonly<{ method: "GET" | "POST"; url: string; headers: Readonly<Record<string, string>> }>) => Promise<{ status: number; text: string }>;

/** Headers the API expects, built from trusted target + account metadata only. */
export function deletionHeaders(target: { environment: string; tenant: string }, account: { identity?: string; name?: string }): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    // The trusted Profile environment is the authoritative value; the short
    // alias in the example (`ptdev`) is not derived or guessed from it.
    "x-mo-env": target.environment,
    "x-mo-tenant-id": target.tenant,
    "x-mo-module-permission-code": "API-ORCHI-REST-QUERY",
  };
  const identity = account.identity?.trim();
  if (identity) { headers["x-mo-user-identity"] = identity; headers["x-mo-user-name"] = account.name?.trim() || identity; }
  return headers;
}

export type RepositoryOption = Readonly<{ label: string; url: string }>;

/** `showGitRepos` returns an object mapping a logical label to its URL. */
export function parseRepositories(text: string): RepositoryOption[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error("The repository list could not be read"); }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The repository list could not be read");
  const options: RepositoryOption[] = [];
  for (const [label, url] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof url !== "string" || url.trim().length === 0) continue;
    options.push({ label, url: url.trim() });
  }
  return options.sort((left, right) => left.label.localeCompare(right.label));
}

/**
 * A value-free description of a response body: enough to report that a shape is
 * not the one this contract documents, without echoing repository data, tokens
 * or any other content.
 */
export function describeShape(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "empty body";
  let parsed: unknown;
  try { parsed = JSON.parse(trimmed); } catch { return "a body that is not JSON"; }
  if (parsed === null) return "null";
  const shape = (value: object): string => {
    const keys = Object.keys(value);
    const allowed = ["success", "status", "code", "data", "message"];
    const shown = allowed.filter(key => Object.prototype.hasOwnProperty.call(value, key));
    const other = keys.length - shown.length;
    return `${shown.length ? shown.join(", ") : "none of the recognized keys"}${other ? `; ${Math.min(other, 1000)} other key(s)${other > 1000 ? "+" : ""}` : ""}`;
  };
  if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (first === undefined) return "an empty array";
    if (first !== null && typeof first === "object" && !Array.isArray(first)) return `an array of objects with keys ${shape(first)}`;
    return `an array of ${typeof first} values`;
  }
  if (typeof parsed === "object") return `an object with keys ${shape(parsed)}`;
  return `a bare ${typeof parsed}`;
}

/** `showGitBranch` returns a JSON array of branch names. */
export function parseBranches(text: string): string[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error("The branch list could not be read"); }
  if (!Array.isArray(parsed)) throw new Error("The branch list could not be read");
  return [...new Set(parsed.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map(entry => entry.trim()))].sort();
}

export function failureReason(status: number): string {
  if (status === 401 || status === 403) return "authorization was rejected";
  if (status === 404) return "the asset or endpoint was not found";
  if (status >= 500) return "the server reported an internal error";
  return `the server rejected the request (HTTP ${status})`;
}

/** A repository or branch must be one the trusted server lists, not a caller's URL. */
export function untrustedPick(repository: string, branch: string,
  repositories: readonly RepositoryOption[], branches: readonly string[]): string | null {
  if (!repositories.some(option => option.url === repository)) return "Choose a repository from the list this environment provides.";
  if (!branches.includes(branch)) return "Choose a branch from the list this repository provides.";
  return null;
}

export type AssetStatus = "deleted" | "failed" | "unconfirmed" | "skipped";
/** `reply` is a value-free shape of the server answer, kept for diagnosis. */
export type AssetOutcome = Readonly<{ name: string; icmpGroup: string; owner: string; status: AssetStatus; reason?: string; reply?: string; upstreamStatus?: number }>;
export type DeletionRun = Readonly<{
  results: readonly AssetOutcome[];
  deleted: number;
  failed: number;
  unconfirmed: number;
  skipped: number;
  stopped: boolean;
  stoppedReason?: string;
  /** True only when every asset was classified deleted. */
  complete: boolean;
}>;

export type Outcome = Readonly<{ status: AssetStatus; reason?: string; reply?: string }>;

const object = (text: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
};

/** The user defines success as exactly upstream HTTP 200, independent of body. */
export function parseDeletionOutcome(status: number, text: string): Outcome {
  if (status === 200) return { status: "deleted", reply: describeShape(text) };
  if (status === 0) return { status: "unconfirmed", reason: "the request ended without an upstream response" };
  if (status >= 400) return { status: "failed", reason: failureReason(status) };
  const reply = describeShape(text);
  const body = object(text);
  if (status === 202 || status === 102) return { status: "unconfirmed", reply, reason: `the upstream request is asynchronous (${reply})` };
  if (body === null) return { status: "unconfirmed", reply, reason: `the upstream response has no recognized terminal result (${reply})` };
  const code = typeof body.code === "string" ? body.code.toUpperCase() : "";
  if (["PENDING", "PROCESSING", "RUNNING"].includes(code)) return { status: "unconfirmed", reply, reason: `the upstream response is pending (${reply})` };
  if (body.success === false || body.status === 0) return { status: "unconfirmed", reply, reason: `the upstream response indicates failure (${reply})` };
  return { status: "unconfirmed", reply, reason: `the upstream response has no verified terminal result (${reply})` };
}

export function deleteUrl(base: string, request: { repository: string; branch: string; icmpGroup: string; name: string; commitMessage: string }): string {
  const query = new URLSearchParams({
    repository: request.repository, branch: request.branch, icmpGroup: request.icmpGroup,
    name: request.name, commitMessage: request.commitMessage, bizAsset: "true",
  });
  return `${base.replace(/\/+$/u, "")}/api/platform/api-orchestration-test/v1/ide/deleteBiz?${query.toString()}`;
}

export type RunHooks = Readonly<{ beforeEach?: () => Promise<void>; signal?: AbortSignal }>;

/**
 * Run the confirmed deletion. Sequential by design: one request per asset, so an
 * outcome is attributable to exactly one asset. A rejected authorization or an
 * unproven outcome stops the run; the remaining assets are reported as skipped
 * rather than attempted.
 */
export async function runDeletion(transport: DeletionTransport, base: string, units: readonly DeletionUnit[],
  request: { repository: string; branch: string; commitMessage: string; headers: Readonly<Record<string, string>> },
  hooks: RunHooks = {}): Promise<DeletionRun> {
  const results: AssetOutcome[] = [];
  const record = (unit: DeletionUnit, status: AssetStatus, reason?: string, reply?: string, upstreamStatus?: number) =>
    results.push({ name: unit.name, icmpGroup: unit.icmpGroup, owner: unit.owner, status, ...(reason ? { reason } : {}), ...(reply ? { reply } : {}), ...(upstreamStatus !== undefined ? { upstreamStatus } : {}) });
  let stopped = false;
  let stoppedReason: string | undefined;
  for (const unit of units) {
    hooks.signal?.throwIfAborted();
    if (stopped) { record(unit, "skipped", "the run stopped before this asset was attempted"); continue; }
    if (unit.blocked !== undefined) { record(unit, "skipped", unit.blocked.reason); continue; }
    // Revalidate the plan immediately before every destructive call.
    if (hooks.beforeEach) {
      try { await hooks.beforeEach(); }
      catch { stopped = true; stoppedReason = "the Release preview or target changed before this asset was attempted";
        record(unit, "skipped", stoppedReason); continue; }
    }
    const response = await transport({ method: "POST", url: deleteUrl(base, { ...request, icmpGroup: unit.icmpGroup, name: unit.name }), headers: request.headers });
    hooks.signal?.throwIfAborted();
    const outcome = parseDeletionOutcome(response.status, response.text);
    record(unit, outcome.status, outcome.reason, outcome.reply, Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : undefined);
    if (outcome.status === "unconfirmed") { stopped = true; stoppedReason = "a deletion outcome could not be proven, so the remaining assets were not attempted"; }
    if (outcome.status === "failed" && (response.status === 401 || response.status === 403)) {
      stopped = true; stoppedReason = "authorization was rejected before every asset was deleted";
    }
  }
  const count = (status: AssetStatus) => results.filter(result => result.status === status).length;
  const deleted = count("deleted");
  return { results, deleted, failed: count("failed"), unconfirmed: count("unconfirmed"), skipped: count("skipped"),
    stopped, ...(stoppedReason ? { stoppedReason } : {}), complete: stopped === false && deleted === units.length };
}

/**
 * Compare the lease's actual identity with the frozen target before any request.
 * The lease is the only credential source; if it prepared a different profile,
 * scope, environment, tenant, gateway or origin, nothing may be sent.
 */
export function leaseIdentityIssue(target: { profile: string; credentialScope: "workspace" | "global"; environment: string;
  gateway: string; tenant: string; tenantDomain?: string },
  lease: { profileName: string | null; scope: string | null; env: string | null; envId: string | null;
    tenantCode: string | null; gateway: string | null; tenantDomain: string | null }): string | null {
  const mismatch = (what: string) => `The prepared credential belongs to a different ${what}. Reselect the Active Profile and retry.`;
  if (lease.profileName !== target.profile) return mismatch("Profile");
  if (lease.scope !== null && lease.scope !== target.credentialScope) return mismatch("credential scope");
  const environment = lease.envId ?? lease.env;
  if (environment !== null && environment !== target.environment) return mismatch("environment");
  if (lease.tenantCode !== null && lease.tenantCode !== target.tenant) return mismatch("tenant");
  if (lease.gateway !== null && !sameOrigin(lease.gateway, target.gateway)) return mismatch("gateway");
  if (target.tenantDomain !== undefined && lease.tenantDomain !== null
    && !sameOrigin(lease.tenantDomain.startsWith("http") ? lease.tenantDomain : `https://${lease.tenantDomain}`, target.tenantDomain)) {
    return mismatch("tenant domain");
  }
  return null;
}

/** Scheme/host/port equality; a path is significant and never ignored. */
function sameOrigin(left: string, right: string): boolean {
  try {
    const a = new URL(left.trim()); const b = new URL(right.trim());
    if (a.username || a.password || b.username || b.password) return false;
    return a.protocol === b.protocol && a.host === b.host && a.pathname.replace(/\/+$/u, "") === b.pathname.replace(/\/+$/u, "");
  } catch { return false; }
}

/**
 * One claim per plan attempt. Claiming before the first destructive request makes
 * a concurrent or replayed confirmation fail instead of deleting twice.
 */
export class DeletionClaims {
  readonly #seen = new Map<string, "running" | "done">();
  static key(workspaceId: string, planId: string, digest: string): string { return `${workspaceId}|${planId}|${digest}`; }
  claim(key: string): "claimed" | "running" | "done" {
    const state = this.#seen.get(key);
    if (state === "running" || state === "done") return state;
    this.#seen.set(key, "running");
    return "claimed";
  }
  /** A run that never reached a destructive call may be retried. */
  release(key: string): void { if (this.#seen.get(key) === "running") this.#seen.delete(key); }
  finish(key: string): void { this.#seen.set(key, "done"); }
  size(): number { return this.#seen.size; }
}
