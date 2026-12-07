/**
 * Project-relative iComposer code paths: the only thing the Release preview
 * compares. Nothing here reads file bodies — a path either exists on a side or
 * it does not, and identical paths are omitted regardless of their contents.
 *
 * Path shape: `src/dev/<RecordUsage>/<Group>/<Kind>/<Asset>/<file…>`.
 * Kinds are the ones the Release scope owns (api, function, model); batch and
 * hook assets stay out of scope. File types are the ones a scoped IMO download
 * writes (.groovy source and .json model documents), so both sides are
 * enumerated with the same rule.
 */

export const SOURCE_LEVELS = ["Platform", "BusinessCore", "BusinessRegion", "Tenant"] as const;
export const SCOPED_KINDS = ["api", "function", "model"] as const;
/** A listing beyond this size is refused, never truncated silently. */
export const MAX_SCOPED_PATHS = 20000;

const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
/** The last segment names the file: a scoped source or model document. Directories may nest. */
const file = /^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:groovy|json)$/u;

export type CodePath = Readonly<{
  /** Normalized project-relative path, exactly as compared and displayed. */
  path: string;
  recordUsage: string;
  group: string;
  kind: string;
  asset: string;
  file: string;
}>;

export type PathIssue = Readonly<{ reason: "unsupported-path" | "unsupported-kind" | "unsupported-file" | "unknown-level" | "too-many-paths" }>;

/** Parse one project-relative path, or explain why it is not a Release code path. */
export function parseCodePath(path: string): CodePath | PathIssue {
  if (typeof path !== "string" || path.length > 4096 || path.includes("\\") || /[\x00-\x1f]/.test(path)) return { reason: "unsupported-path" };
  const parts = path.split("/");
  if (parts.length < 7 || parts[0] !== "src" || parts[1] !== "dev") return { reason: "unsupported-path" };
  const [recordUsage, group, kind, asset, ...rest] = parts.slice(2);
  if (!rest.length || rest.some(part => !segment.test(part)) || !segment.test(asset!) || !segment.test(group!)) return { reason: "unsupported-path" };
  if (!(SOURCE_LEVELS as readonly string[]).includes(recordUsage!)) return { reason: "unknown-level" };
  if (!(SCOPED_KINDS as readonly string[]).includes(kind!)) return { reason: "unsupported-kind" };
  // `<file…>` may nest: every segment is already validated, and only the last
  // one has to be a scoped source or model document.
  const name = rest.join("/");
  if (!file.test(rest.at(-1)!)) return { reason: "unsupported-file" };
  return { path, recordUsage: recordUsage!, group: group!, kind: kind!, asset: asset!, file: name };
}

/**
 * Keep only Release code paths, sorted and de-duplicated. `strict` turns the
 * first unusable path into an error, which is what a Git tree must do: a
 * repository layout that cannot be read completely is not a comparable side.
 */
export function codePaths(paths: readonly string[], strict: boolean): { paths: string[]; issue?: PathIssue } {
  if (paths.length > MAX_SCOPED_PATHS) return { paths: [], issue: { reason: "too-many-paths" } };
  const kept = new Set<string>();
  for (const path of paths) {
    const parsed = parseCodePath(path);
    if ("reason" in parsed) {
      if (strict) return { paths: [], issue: parsed };
      continue;
    }
    kept.add(parsed.path);
    if (kept.size > MAX_SCOPED_PATHS) return { paths: [], issue: { reason: "too-many-paths" } };
  }
  return { paths: [...kept].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)) };
}

/** The scope a code path belongs to, for attribution and diagnostics. */
export function scopeOfPath(path: string): { recordUsage: string; group: string } | undefined {
  const parsed = parseCodePath(path);
  return "reason" in parsed ? undefined : { recordUsage: parsed.recordUsage, group: parsed.group };
}

/** Human-readable reason for a scope the preview could not read fully. */
export function pathIssueText(issue: PathIssue | undefined): string {
  switch (issue?.reason) {
    case "too-many-paths": return `the scoped listing exceeds ${MAX_SCOPED_PATHS} paths`;
    case "unknown-level": return "a path uses an unsupported record-usage level";
    case "unsupported-kind": return "a path uses an unsupported asset kind";
    case "unsupported-file": return "a path uses an unsupported file type";
    case "unsupported-path": return "a path is not a supported src/dev code path";
    default: return "the scoped listing could not be read";
  }
}
