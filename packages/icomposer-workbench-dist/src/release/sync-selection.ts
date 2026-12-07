/** Pure planning for the saved Release draft scopes; not registered with Host. */
import { resolveCatalogScope, type Catalog } from "./catalog.ts";
import type { Scope } from "./plan.ts";

export type SyncSelectionIssue = Readonly<{ path?: string; reason: string }>;
export type SyncSelectionResult = Readonly<{
  selected: readonly string[]; excludedPlatform: readonly string[];
  excludedByFilter: readonly string[]; issues: readonly SyncSelectionIssue[];
}>;
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const eligible = new Set(["BusinessCore", "BusinessRegion", "Tenant"]);

/** Empty saved scopes mean all attributable non-Platform paths. */
export function selectSyncPaths(paths: readonly string[], catalog: Catalog, scopes: readonly Scope[] = []): SyncSelectionResult {
  const selected: string[] = [], excludedPlatform: string[] = [], excludedByFilter: string[] = [];
  const issues: SyncSelectionIssue[] = [];
  const applicable = scopes.filter(scope => eligible.has(scope.recordUsage));
  if (scopes.some(scope => scope.recordUsage !== "Platform" && !eligible.has(scope.recordUsage))) issues.push({ reason: "A saved scope has an unsupported record usage" });
  if (scopes.length && !applicable.length) issues.push({ reason: "The saved filter has no eligible non-Platform scopes" });
  for (const scope of applicable) {
    const resolution = resolveCatalogScope(catalog, scope);
    if (!resolution.ok) issues.push({ reason: `The saved scope ${scope.recordUsage}/${scope.module}/${scope.group} cannot be resolved (${resolution.reason})` });
  }
  for (const path of paths) {
    const parts = path.split('/');
    // Committed creation metadata is read separately; it is never an asset path,
    // and its `.metadata` directory would otherwise read as unsafe.
    if (parts.includes('.metadata')) continue;
    if (parts.length < 7 || parts[0] !== 'src' || parts[1] !== 'dev' || parts.some(p => !segment.test(p))) {
      issues.push({ path, reason: 'The managed source path is unsafe or incomplete' }); continue;
    }
    const level = parts[2]!, group = parts[3]!;
    if (level === 'Platform') { excludedPlatform.push(path); continue; }
    if (!eligible.has(level)) { issues.push({ path, reason: 'The source record usage is unsupported' }); continue; }
    const candidates = applicable.filter(scope => scope.recordUsage === level && scope.group === group);
    if (scopes.length && !candidates.length) { excludedByFilter.push(path); continue; }
    const matches = catalog.groups.filter(g => g.group === group);
    if (matches.length !== 1 || matches[0]!.ambiguous || !catalog.modules.some(m => m.code === matches[0]!.module && !m.ambiguous)) {
      issues.push({ path, reason: 'The source group cannot be uniquely mapped to a module in the target catalog' }); continue;
    }
    if (scopes.length && !candidates.some(scope => scope.module === matches[0]!.module)) { excludedByFilter.push(path); continue; }
    selected.push(path);
  }
  return { selected: selected.sort(), excludedPlatform: excludedPlatform.sort(), excludedByFilter: excludedByFilter.sort(), issues };
}
