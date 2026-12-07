/**
 * Release environment reconciliation, path-only.
 *
 * The bulk scoped reload can omit assets the environment actually holds: for one
 * real scope the aggregate Function read reported `fetched 140 / filtered_out
 * 140 / written 0` while an exact-name read returned every one of them. The
 * comparison must not turn such a blind spot into a false "Git-only" addition,
 * and it must never invent a match either. So: the bulk read stays the
 * authoritative enumeration, and a bounded exact-name recheck is allowed to add
 * a path only when it is positively verified for this scope — right kind, right
 * record usage, right group id and the expected canonical file on disk.
 */
import type { Scope } from "./plan.ts";

/** Numeric record usage the CLI reports for each Git level. */
export const RECORD_USAGE_IDS: Readonly<Record<string, number>> = Object.freeze({ Platform: 2, BusinessCore: 3, BusinessRegion: 4, Tenant: 5 });
/** Cap on exact-name lookups for one scope; more than this is reported, not guessed. */
export const MAX_RECHECK_NAMES = 24;

export type RecheckPlan = Readonly<{
  /** Asset names whose Function paths the bulk read did not enumerate, sorted. */
  names: readonly string[];
  /** Omitted paths beyond the budget; they stay unverified rather than assumed. */
  overBudget: readonly string[];
}>;

export type RecheckSummary = Readonly<{
  checked: number;
  verified: number;
  failed: number;
  overBudget: number;
}>;

export type BulkFunctionReceipt = Readonly<{
  kind?: unknown;
  record_usage?: unknown;
  group_id?: unknown;
}>;

const scopePrefix = (scope: Scope): string => `src/dev/${scope.recordUsage}/${scope.group}/function/`;

/** Asset name of a canonical `…/function/<Name>/<file>` path, or undefined. */
function assetName(path: string, scope: Scope): string | undefined {
  const prefix = scopePrefix(scope);
  if (!path.startsWith(prefix)) return undefined;
  const [name] = path.slice(prefix.length).split("/");
  return name !== undefined && name.length > 0 ? name : undefined;
}

/** The one canonical project-relative file an exact-name Function read must produce. */
export function verifiedFunctionPath(scope: Scope, name: string, groupId: string, receipt: BulkFunctionReceipt): string | null {
  const expected = RECORD_USAGE_IDS[scope.recordUsage];
  if (expected === undefined) return null;
  if (receipt.kind !== "function") return null;
  if (receipt.record_usage !== expected && String(receipt.record_usage) !== String(expected)) return null;
  if (String(receipt.group_id) !== groupId) return null;
  return `src/dev/${scope.recordUsage}/${scope.group}/function/${name}/${name}.groovy`;
}

/**
 * Function asset names that Git has in this scope and the bulk environment read
 * did not enumerate. Only Function paths are candidates: other kinds have no
 * reproduction, and rechecking a path the bulk read already matched is wasted.
 */
export function omittedFunctionNames(scope: Scope, gitPaths: readonly string[], environmentPaths: readonly string[]): RecheckPlan {
  const present = new Set(environmentPaths);
  const names = new Set<string>();
  for (const path of gitPaths) {
    if (present.has(path)) continue;
    const name = assetName(path, scope);
    if (name !== undefined) names.add(name);
  }
  const sorted = [...names].sort((left, right) => left.localeCompare(right));
  return { names: sorted.slice(0, MAX_RECHECK_NAMES), overBudget: sorted.slice(MAX_RECHECK_NAMES) };
}

/** Merge positively verified paths into the observed set, preserving order and uniqueness. */
export function mergeVerifiedPaths(environmentPaths: readonly string[], verified: readonly string[]): string[] {
  const merged = new Set(environmentPaths);
  for (const path of verified) merged.add(path);
  return [...merged].sort((left, right) => left.localeCompare(right));
}
