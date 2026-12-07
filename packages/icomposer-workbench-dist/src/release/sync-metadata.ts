/**
 * Creation metadata tracked next to source, read from the pinned Git tree.
 *
 * The layout below was observed in tracked Git (an alternate repository/branch),
 * never in a local cache:
 *   src/dev/<Level>/<Group>/<Kind>/.metadata/<Kind>/<Asset>.metadata.json
 * containing `{ "api": { Name, Path, Status, RequestMethod, RequestType, ... } }`.
 *
 * Nothing here treats a cached sidecar as authority, copies source-environment
 * IDs into a target, or invents defaults. It only reports which creation fields
 * the committed metadata proves for the exact requested asset.
 */
export type CreationField = "status" | "requestMethod" | "requestType" | "responseType" | "funcScope";
export type MetadataCoverage = Readonly<{
  path: string; kind: "api" | "function"; metadataPath: string | null;
  fields: Readonly<Record<CreationField, boolean>>; missing: readonly CreationField[];
  /** Source-environment identity is evidence only; it is never a target ID. */
  sourceIdentity: Readonly<{ moduleId: boolean; groupId: boolean; recordUsage: boolean; environment: string | null }>;
}>;
export type MetadataScan = Readonly<{ coverage: readonly MetadataCoverage[]; issues: readonly Readonly<{ path: string; reason: string }>[] }>;

const REQUIRED: Readonly<Record<"api" | "function", readonly CreationField[]>> = {
  api: ["status", "requestMethod", "requestType", "responseType"],
  function: ["status", "funcScope"],
};
const FIELD_KEYS: Readonly<Record<CreationField, string>> = {
  status: "Status", requestMethod: "RequestMethod", requestType: "RequestType",
  responseType: "ResponseType", funcScope: "FuncScope",
};
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const present = (value: unknown): boolean => (typeof value === "number" && Number.isSafeInteger(value)) || (typeof value === "string" && value.trim().length > 0);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim().length > 0 ? value : null);

/** Deterministic metadata path for one requested source asset. */
export function metadataPathFor(path: string): { metadata: string; kind: "api" | "function" } | undefined {
  const parts = path.split("/");
  if (parts.length !== 7 || parts[0] !== "src" || parts[1] !== "dev") return undefined;
  const [, , , , kind, asset] = parts;
  if (kind !== "api" && kind !== "function") return undefined;
  return { metadata: `src/dev/${parts[2]}/${parts[3]}/${kind}/.metadata/${kind}/${asset}.metadata.json`, kind };
}

/**
 * Read the committed metadata for every requested path. A path with no metadata
 * file, an unreadable document, a mismatched Name, or more than one candidate is
 * reported and contributes no creation fields.
 */
export function scanCreationMetadata(paths: readonly string[], read: (metadataPath: string) => string | undefined): MetadataScan {
  const coverage: MetadataCoverage[] = [];
  const issues: { path: string; reason: string }[] = [];
  const seen = new Map<string, string>();
  for (const path of paths) {
    const target = metadataPathFor(path);
    if (target === undefined) { issues.push({ path, reason: "Source path does not identify an api or function asset" }); continue; }
    const nickname = `${path.split("/")[5]}.metadata.json`;
    const previous = seen.get(nickname);
    if (previous !== undefined) { issues.push({ path, reason: `More than one source asset maps to ${nickname}` }); continue; }
    seen.set(nickname, path);
    const empty = Object.fromEntries((Object.keys(FIELD_KEYS) as CreationField[]).map(field => [field, false])) as Record<CreationField, boolean>;
    const missingAll = REQUIRED[target.kind];
    const raw = read(target.metadata);
    if (raw === undefined) {
      coverage.push({ path, kind: target.kind, metadataPath: null, fields: empty, missing: missingAll,
        sourceIdentity: { moduleId: false, groupId: false, recordUsage: false, environment: null } });
      continue;
    }
    let document: unknown;
    try { document = JSON.parse(raw); } catch { issues.push({ path, reason: "Committed metadata is not valid JSON" }); continue; }
    const scoped = record(document) ? document[target.kind] : undefined;
    if (!record(scoped)) { issues.push({ path, reason: `Committed metadata has no ${target.kind} object` }); continue; }
    const name = text(scoped.Name);
    if (name === null || name !== path.split("/")[5]) { issues.push({ path, reason: "Committed metadata name does not match the source asset" }); continue; }
    const fields = { ...empty };
    for (const field of Object.keys(FIELD_KEYS) as CreationField[]) fields[field] = present(scoped[FIELD_KEYS[field]]);
    coverage.push({ path, kind: target.kind, metadataPath: target.metadata, fields,
      missing: REQUIRED[target.kind].filter(field => !fields[field]),
      sourceIdentity: { moduleId: present(scoped.ModuleId), groupId: present(scoped.GroupId),
        recordUsage: present(scoped.RecordUsage), environment: text(scoped._IComposerSourceEnvironment) } });
  }
  return { coverage, issues };
}

/** Fields every planned asset still needs before a create could be planned. */
export function missingCreationFields(scan: MetadataScan): readonly CreationField[] {
  const missing = new Set<CreationField>();
  for (const item of scan.coverage) for (const field of item.missing) missing.add(field);
  for (const item of scan.issues) { const kind = item.path.includes("/function/") ? "function" : "api"; for (const field of REQUIRED[kind]) missing.add(field); }
  return [...missing].sort();
}
