import { inScope, type Asset, type Scope, type Snapshot } from "./plan.ts";
import type { prepareGitTree } from "./git.ts";

const manifestPath = ".metadata/release-inventory.json";
const scopePath = (scope: Scope) => `src/dev/${scope.recordUsage}/${scope.group}/`;

export function releaseSourcePath(scope: Scope, path: string): boolean {
  const prefix = scopePath(scope);
  return path === manifestPath || path.startsWith(prefix) || prefix.startsWith(`${path}/`) || manifestPath.startsWith(`${path}/`);
}
const invalid = () => new Error("Source scope is unproven. Supply a complete release inventory at .metadata/release-inventory.json in the pinned branch.");
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const segment = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/.test(value);

/** This explicit source contract makes an empty scoped inventory distinguishable from a wrong source path. */
export function sourceSnapshot(tree: Awaited<ReturnType<typeof prepareGitTree>>, scope: Scope, allowObserved = false): Snapshot {
  if (![scope.recordUsage, scope.module, scope.group].every(segment)) throw invalid();
  if (!allowObserved || Object.hasOwn(tree.content, manifestPath)) {
  let manifest: unknown;
  try { manifest = JSON.parse(tree.content[manifestPath] ?? ""); } catch { throw invalid(); }
  if (!object(manifest) || manifest.contract !== "workbench-release-source/v1" || manifest.complete !== true
    || !object(manifest.scope) || !segment(manifest.scope.recordUsage) || !segment(manifest.scope.module) || !segment(manifest.scope.group)
    || !inScope({ recordUsage: manifest.scope.recordUsage, module: manifest.scope.module, group: manifest.scope.group }, scope)) throw invalid();
  }
  const prefix = `src/dev/${scope.recordUsage}/${scope.group}/`;
  const grouped = new Map<string, { kind: string; name: string; files: Map<string, string> }>();
  for (const [path, content] of Object.entries(tree.content)) {
    if (!path.startsWith(prefix)) continue;
    const [kind, name, ...parts] = path.slice(prefix.length).split("/");
    if (!segment(kind) || !segment(name) || !parts.length) throw invalid();
    const key = `${kind}/${name}`;
    let asset = grouped.get(key);
    if (!asset) { asset = { kind, name, files: new Map() }; grouped.set(key, asset); }
    asset.files.set(parts.join("/"), content);
  }
  const assets: Asset[] = Array.from(grouped.values(), ({ kind, name, files }) => ({ ...scope, kind, name, files: Object.fromEntries(files) }));
  return { commit: tree.commit, digest: tree.digest, scope: { ...scope }, assets };
}
