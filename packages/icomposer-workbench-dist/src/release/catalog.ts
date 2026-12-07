/**
 * Release scope options: the read-only environment directory of the current
 * target, projected for the picker. Modules and groups are identified by the
 * codes the environment reports; the numeric ids are kept only to drive the
 * scoped reload. Nothing here is cached or defaulted — the loader reads the
 * verified target on demand, and a stale read is rejected by identity checks.
 */
import type { Scope, Target } from "./plan.ts";

/**
 * One environment identity. `ambiguous` means the read contradicted itself:
 * the same code appeared with different numeric ids, so neither reading can be
 * trusted. Such an entry stays visible (a saved selection may name it) but is
 * never offered as a valid choice and never resolves.
 */
export type CatalogModule = Readonly<{ code: string; name: string; moduleId: string; ambiguous?: true }>;
export type CatalogGroup = Readonly<{ module: string; group: string; name: string; groupId: string; ambiguous?: true }>;
export type CatalogConflict = Readonly<{ kind: "module" | "group"; module: string; group?: string; moduleIds?: readonly string[]; groupIds?: readonly string[] }>;
export type Catalog = Readonly<{
  modules: readonly CatalogModule[];
  groups: readonly CatalogGroup[];
  conflicts: readonly CatalogConflict[];
  environment: string;
  tenant: string;
  observedAt: string;
}>;

export type ScopeResolution =
  | Readonly<{ ok: true; moduleId: string; groupId: string }>
  | Readonly<{ ok: false; reason: "unknown-module" | "unknown-group" | "ambiguous-module" | "ambiguous-group" }>;

const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const numericId = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0) || (typeof value === "string" && /^[1-9]\d{0,19}$/.test(value));
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Project the sanitized `module list` and `init --list-groups` documents into
 * picker options. Rows without codes or ids are skipped rather than guessed; a
 * group identity is the module/group pair, so same-named groups in two modules
 * stay two distinct options.
 */
export function parseCatalog(modules: unknown, groups: unknown, target: Target, observedAt: string): Catalog {
  if (!record(modules) || !Array.isArray(modules.modules) || !record(groups) || !Array.isArray(groups.groups)) {
    throw new Error("The environment catalog could not be read");
  }
  // Identity is the code plus its numeric id. The same code with different ids
  // is a contradiction, not a duplicate: the entry is kept but marked ambiguous,
  // so the outcome never depends on document order.
  const moduleRows = new Map<string, Map<string, { name: string }>>();
  for (const row of modules.modules.filter(record)) {
    if (!text(row.code) || !segment.test(row.code) || !numericId(row.module_id)) continue;
    const ids = moduleRows.get(row.code) ?? new Map<string, { name: string }>();
    const id = String(row.module_id);
    if (!ids.has(id)) ids.set(id, { name: text(row.name) ? row.name : row.code });
    moduleRows.set(row.code, ids);
  }
  const conflicts: CatalogConflict[] = [];
  const byCode = new Map<string, CatalogModule>();
  for (const [code, ids] of moduleRows) {
    const entries = [...ids.entries()].sort(([left], [right]) => left.localeCompare(right));
    const ambiguous = entries.length > 1;
    if (ambiguous) conflicts.push({ kind: "module", module: code, moduleIds: entries.map(([id]) => id) });
    byCode.set(code, { code, name: entries[0]![1].name, moduleId: entries[0]![0], ...(ambiguous ? { ambiguous: true as const } : {}) });
  }
  const groupRows = new Map<string, Map<string, { name: string }>>();
  for (const row of groups.groups.filter(record)) {
    if (!text(row.Code) || !segment.test(row.Code) || !text(row.ModuleCode) || !segment.test(row.ModuleCode)) continue;
    if (!numericId(row.GroupId) || !byCode.has(row.ModuleCode)) continue;
    const key = `${row.ModuleCode}/${row.Code}`;
    const ids = groupRows.get(key) ?? new Map<string, { name: string }>();
    const id = String(row.GroupId);
    if (!ids.has(id)) ids.set(id, { name: text(row.Name) ? row.Name : row.Code });
    groupRows.set(key, ids);
  }
  const byGroup = new Map<string, CatalogGroup>();
  for (const [key, ids] of groupRows) {
    const [module, group] = key.split("/") as [string, string];
    const entries = [...ids.entries()].sort(([left], [right]) => left.localeCompare(right));
    const ambiguous = entries.length > 1;
    if (ambiguous) conflicts.push({ kind: "group", module, group, groupIds: entries.map(([id]) => id) });
    byGroup.set(key, { module, group, name: entries[0]![1].name, groupId: entries[0]![0], ...(ambiguous ? { ambiguous: true as const } : {}) });
  }
  return {
    modules: [...byCode.values()].sort((left, right) => left.code.localeCompare(right.code)),
    groups: [...byGroup.values()].sort((left, right) => left.module.localeCompare(right.module) || left.group.localeCompare(right.group)),
    conflicts: conflicts.sort((left, right) => left.kind.localeCompare(right.kind) || left.module.localeCompare(right.module) || (left.group ?? "").localeCompare(right.group ?? "")),
    environment: target.environment,
    tenant: target.tenant,
    observedAt,
  };
}

/** Resolve one selected tuple against the catalog; nothing is guessed. */
export function resolveCatalogScope(catalog: Catalog, scope: Scope): ScopeResolution {
  const module = catalog.modules.find(entry => entry.code === scope.module);
  if (module === undefined) return { ok: false, reason: "unknown-module" };
  if (module.ambiguous === true) return { ok: false, reason: "ambiguous-module" };
  const matches = catalog.groups.filter(group => group.module === scope.module && group.group === scope.group);
  if (matches.length === 0) return { ok: false, reason: "unknown-group" };
  if (matches.length > 1 || matches.some(group => group.ambiguous === true)) return { ok: false, reason: "ambiguous-group" };
  return { ok: true, moduleId: module.moduleId, groupId: matches[0]!.groupId };
}

/** Groups a level/module/search filter offers, for the checklist. */
export function filteredGroups(catalog: Catalog, filter: { module?: string; search?: string }): readonly CatalogGroup[] {
  const needle = (filter.search ?? "").trim().toLowerCase();
  return catalog.groups.filter(group => (filter.module === undefined || group.module === filter.module)
    && (needle.length === 0 || group.group.toLowerCase().includes(needle) || group.name.toLowerCase().includes(needle) || group.module.toLowerCase().includes(needle)));
}
