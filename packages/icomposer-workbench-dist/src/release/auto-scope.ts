import { attestedPaths, type AutoSource, type ScopeBucket } from "./plan.ts";
import type { fetchGitTree } from "./git.ts";
import { parseCodePath } from "./paths.ts";

/**
 * Enumerate every `src/dev/<Level>/<Group>/` bucket the fetched branch holds for
 * the kinds the Release scope owns. Paths only: buckets carry path lists, so a
 * group's environment download is compared path for path. A layout this
 * contract cannot read completely fails the preview; it never narrows silently.
 */
export function enumerateSourcePathScopes(paths: readonly string[]): ScopeBucket[] {
  const buckets = new Map<string, { scope: { recordUsage: string; module: string; group: string }; paths: string[] }>();
  for (const path of paths) {
    if (!path.startsWith("src/dev/")) continue;
    const parsed = parseCodePath(path);
    // Kinds outside the Release scope (batch, hook, anything else) are not part
    // of the comparison; an unreadable src/dev layout is, and it fails closed.
    if ("reason" in parsed) {
      if (parsed.reason === "unsupported-kind") continue;
      if (parsed.reason === "unknown-level") continue;
      throw new Error("Source scope is unproven. Check the src/dev asset layout in the fetched branch.");
    }
    const bucketKey = `${parsed.recordUsage}/${parsed.group}`;
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = { scope: { recordUsage: parsed.recordUsage, module: "", group: parsed.group }, paths: [] };
      buckets.set(bucketKey, bucket);
    }
    bucket.paths.push(parsed.path);
  }
  return [...buckets.values()]
    .sort((left, right) => left.scope.recordUsage.localeCompare(right.scope.recordUsage) || left.scope.group.localeCompare(right.scope.group))
    .map(({ scope, paths: bucketPaths }) => ({ scope, paths: attestedPaths(bucketPaths, true).paths }));
}

/** Build the automatic source view of one fresh fetch. */
export function sourcePathAuto(tree: Awaited<ReturnType<typeof fetchGitTree>>): AutoSource {
  return {
    provenance: {
      repository: tree.repository, branch: tree.branch, commit: tree.commit,
      subdirectory: tree.subdirectory, fetchedAt: tree.fetchedAt,
    },
    buckets: enumerateSourcePathScopes(tree.paths),
  };
}
