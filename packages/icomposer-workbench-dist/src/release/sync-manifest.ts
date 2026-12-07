/**
 * Pure, fail-closed planning for a future whole-workspace Sync. This module does
 * not write files or call IMO. Every tracked src/dev path is accounted for; an
 * unsupported entry blocks the entire manifest instead of disappearing.
 *
 * The current Workbench push adapter accepts .groovy inputs only. Until the
 * JSON/model sidecar and runtime-create contracts are demonstrated, model,
 * hook, batch and other source entries must not be treated as pushable here.
 */
import { isValidFiles, MAX_FILES } from "../../../icomposer-write/src/cli.ts";

export type SyncManifestEntry = Readonly<{ path: string; kind: "function" | "api"; owner: string }>;
export type SyncManifestIssue = Readonly<{ path: string; reason: string }>;
export type SyncManifest = Readonly<{
  entries: readonly SyncManifestEntry[];
  batches: readonly (readonly string[])[];
  issues: readonly SyncManifestIssue[];
  excludedPlatform: readonly string[];
}>;

const levels = new Set(["Platform", "BusinessCore", "BusinessRegion", "Tenant"]);
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;

/** No selected comparison scope is an input: inspect every managed path. */
export function buildSyncManifest(paths: readonly string[]): SyncManifest {
  const entries: SyncManifestEntry[] = [];
  const issues: SyncManifestIssue[] = [];
  const excludedPlatform: string[] = [];
  const seen = new Set<string>();
  const owners = new Map<string, string>();
  for (const path of paths) {
    if (seen.has(path)) { issues.push({ path, reason: "duplicate source path" }); continue; }
    seen.add(path);
    const parts = path.split("/");
    if (parts.length < 7 || parts[0] !== "src" || parts[1] !== "dev" || parts.some(part => !segment.test(part))) {
      issues.push({ path, reason: "unsupported or unsafe managed source path" }); continue;
    }
    const [, , level, group, kind, name] = parts;
    if (level === "Platform") { excludedPlatform.push(path); continue; }
    if (!levels.has(level!)) { issues.push({ path, reason: "unsupported record usage" }); continue; }
    if (kind !== "api" && kind !== "function") {
      issues.push({ path, reason: `whole-workspace push support for ${kind} requires verification` }); continue;
    }
    if (!path.endsWith(".groovy")) { issues.push({ path, reason: "non-Groovy asset file requires verified native push support" }); continue; }
    if (!isValidFiles([path])) { issues.push({ path, reason: "path cannot be passed to the current Workbench push adapter" }); continue; }
    const owner = JSON.stringify([level, group, kind, name]);
    if (owners.has(owner)) { issues.push({ path, reason: "multiple Groovy files for one asset require a verified push contract" }); continue; }
    owners.set(owner, path);
    entries.push({ path, kind, owner });
  }
  if (!entries.length && !issues.length) issues.push({ path: "src/dev", reason: "the pinned snapshot has no eligible non-Platform source files" });
  entries.sort((a, b) => (a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === "function" ? -1 : 1));
  // No executable batches are returned when even one source item is unsupported.
  const batches: string[][] = [];
  if (issues.length === 0) for (let start = 0; start < entries.length; start += MAX_FILES) {
    batches.push(entries.slice(start, start + MAX_FILES).map(entry => entry.path));
  }
  return { entries, batches, issues, excludedPlatform };
}
