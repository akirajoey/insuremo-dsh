/** Pure filtered source overlay planning. Not wired to any filesystem or Host. */
import { createHash } from "node:crypto";
import type { Catalog } from "./catalog.ts";
import type { Scope } from "./plan.ts";
import { selectSyncPaths } from "./sync-selection.ts";
import { buildSyncManifest } from "./sync-manifest.ts";

export type SyncOverlay = Readonly<{
  git: readonly string[]; removeLocal: readonly string[]; preserveLocal: readonly string[];
  excludedPlatform: readonly string[]; batches: readonly (readonly string[])[];
  issues: readonly { path?: string; reason: string }[]; reviewKey: string;
}>;

/**
 * Same saved scopes apply to Git and local paths. A local-only file is removable
 * only if the target catalog attributes it to an eligible selected scope.
 * Ambiguity and unsupported eligible source block every batch. This path-level
 * plan alone does not attest file contents, paths against symlinks, or freshness.
 */
export function planSyncOverlay(input: {
  git: readonly string[]; local: readonly string[]; scopes: readonly Scope[];
  catalog: Catalog; revision: number; targetKey: string; commit: string;
}): SyncOverlay {
  const git = selectSyncPaths(input.git, input.catalog, input.scopes);
  const local = selectSyncPaths(input.local, input.catalog, input.scopes);
  const manifest = buildSyncManifest(git.selected);
  // Do not plan removal of an unsupported eligible local-only kind just because
  // its directory's group can be attributed. Such entries need a contract too.
  const localIssues = local.selected.length ? buildSyncManifest(local.selected).issues : [];
  const issues = [...git.issues, ...local.issues, ...manifest.issues, ...localIssues];
  const gitSet = new Set(git.selected);
  const removeLocal = local.selected.filter(path => !gitSet.has(path));
  const preserveLocal = [...local.excludedPlatform, ...local.excludedByFilter].sort();
  const reviewKey = createHash('sha256').update(JSON.stringify({revision:input.revision,targetKey:input.targetKey,
    commit:input.commit,scopes:input.scopes,git:[...input.git].sort(),local:[...input.local].sort()})).digest('hex');
  return { git: git.selected, removeLocal, preserveLocal,
    excludedPlatform: [...new Set([...git.excludedPlatform, ...local.excludedPlatform])].sort(),
    batches: issues.length ? [] : manifest.batches, issues, reviewKey };
}
