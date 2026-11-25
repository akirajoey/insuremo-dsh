import type { AutoSource, ScopeBucket } from "./plan.ts";
import type { prepareGitTree } from "./git.ts";

/** Record usage levels the repository may use, in the repository's own casing. */
export const sourceLevels = ["Platform", "BusinessCore", "BusinessRegion", "Tenant"] as const;
const assetKinds = new Set(["api", "function", "model"]);
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;

/**
 * Enumerate every `src/dev/<Level>/<Group>/` bucket holding api, function or model
 * files. Batch and hook assets stay out of scope, as in the single-scope path, and
 * the module stays empty until the target environment resolves it.
 */
export function enumerateSourceScopes(content: Readonly<Record<string, string>>): ScopeBucket[] {
  const buckets = new Map<string, { scope: { recordUsage: string; module: string; group: string }; assets: Map<string, { kind: string; name: string; files: Map<string, string> }> }>();
  for (const [path, text] of Object.entries(content)) {
    if (!path.startsWith("src/dev/")) continue;
    const parts = path.split("/");
    // src/dev/<Level>/<Group>/<kind>/<Name>/<file…>
    if (parts.length < 7) continue;
    const [level, group, kind, name, ...rest] = parts.slice(2);
    if (!sourceLevels.includes(level as typeof sourceLevels[number]) || !assetKinds.has(kind)) continue;
    if (!segment.test(group) || !segment.test(name) || !rest.length || rest.some(part => !segment.test(part) && !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:groovy|json)$/.test(part))) {
      throw new Error("Source scope is unproven. Check the src/dev asset layout in the pinned branch.");
    }
    const bucketKey = `${level}/${group}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket) { bucket = { scope: { recordUsage: level, module: "", group }, assets: new Map() }; buckets.set(bucketKey, bucket); }
    const assetKey = `${kind}/${name}`;
    let asset = bucket.assets.get(assetKey);
    if (!asset) { asset = { kind, name, files: new Map() }; bucket.assets.set(assetKey, asset); }
    asset.files.set(rest.join("/"), text);
  }
  return [...buckets.values()]
    .sort((left, right) => left.scope.recordUsage.localeCompare(right.scope.recordUsage) || left.scope.group.localeCompare(right.scope.group))
    .map(({ scope, assets }) => ({
      scope,
      assets: [...assets.values()]
        .sort((left, right) => left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name))
        .map(({ kind, name, files }) => ({ ...scope, kind, name, files: Object.fromEntries(files) })),
    }));
}

/** Build the automatic source view of one pinned Git commit. */
export function sourceAuto(tree: Awaited<ReturnType<typeof prepareGitTree>>): AutoSource {
  return { commit: tree.commit, digest: tree.digest, buckets: enumerateSourceScopes(tree.content) };
}
