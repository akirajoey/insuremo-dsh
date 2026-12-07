import { attestedPaths, type Scope, type Source } from "./plan.ts";
import { parseCodePath, SCOPED_KINDS } from "./paths.ts";
import type { fetchGitTree } from "./git.ts";

const scopePath = (scope: Scope) => `src/dev/${scope.recordUsage}/${scope.group}/`;

/** The Git directory one selected scope owns: level and group, never the module. */
export function scopeDirectory(scope: Scope): string {
  return `src/dev/${scope.recordUsage}/${scope.group}`;
}

/**
 * The Git side of every selected scope, from one fetch. The module is only the
 * environment-side owner, so two selected scopes that differ only by module own
 * the same directory; the caller detects that and refuses to double count.
 */
export function pathsForScope(paths: readonly string[], scope: Scope): string[] {
  // Only this scope's own kinds are in scope; a layout this contract cannot read
  // (an unsupported file type under a scoped kind) fails the preview instead of
  // contributing a partial file list.
  const selected = paths.filter(path => releaseSourcePath(scope, path));
  const { paths: attested, issue } = attestedPaths(selected, true);
  if (issue) throw invalid(issue);
  return attested;
}

/**
 * The one scope a fetch needs: `src/dev/<RecordUsage>/<Group>/` for the kinds
 * the Release scope owns. Filtering the Git listing here keeps the read to the
 * compared scopes instead of pulling the whole repository tree around.
 */
export function releaseSourcePath(scope: Scope, path: string): boolean {
  const prefix = scopePath(scope);
  if (!path.startsWith(prefix)) return false;
  const [kind] = path.slice(prefix.length).split("/");
  return kind !== undefined && (SCOPED_KINDS as readonly string[]).includes(kind);
}

/** Project directories that hold comparable `src/dev/<Level>/<Group>/` code. */
export function projectDirectories(paths: readonly string[]): string[] {
  const found = new Set<string>();
  for (const path of paths) {
    const at = path.indexOf("src/dev/");
    if (at < 0 || (at > 0 && path[at - 1] !== "/")) continue;
    const relative = path.slice(at);
    if ("reason" in parseCodePath(relative)) continue;
    found.add(at === 0 ? "" : path.slice(0, at - 1));
    if (found.size > 64) break;
  }
  return [...found].sort((left, right) => (left === "" ? -1 : right === "" ? 1 : left.localeCompare(right)));
}

const invalid = (issue: string) => new Error(`Source scope is unproven. ${issue}. Check the src/dev asset layout in the fetched branch.`);

/**
 * Build one side of the comparison from a fresh fetch. Only paths are used; a
 * layout this contract cannot read completely fails the preview instead of
 * contributing a partial file list.
 */
export function sourceForScope(tree: Awaited<ReturnType<typeof fetchGitTree>>, scope: Scope): Source {
  if (![scope.recordUsage, scope.module, scope.group].every(value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u.test(value))) {
    throw new Error("Choose a supported record usage and explicit module and group codes");
  }
  const { paths, issue } = attestedPaths(tree.paths.filter(path => releaseSourcePath(scope, path)), true);
  if (issue) throw invalid(issue);
  return {
    scope: { ...scope },
    provenance: {
      repository: tree.repository, branch: tree.branch, commit: tree.commit,
      subdirectory: tree.subdirectory, fetchedAt: tree.fetchedAt,
    },
    paths,
  };
}
