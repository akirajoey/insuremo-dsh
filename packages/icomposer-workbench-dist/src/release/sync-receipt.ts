/**
 * Per-file IMO batch receipt mapping. Live evidence for the real-push row shape:
 * output/release-sync/live-ptdev-uw-3 (11 API assets) and live-ptdev-fn-2 (16
 * Function assets). Both kinds report the same row: action "push", conflict
 * false, dry_run false, remote_saved true, compiled true. No model, hook or
 * batch row has ever been observed, so those kinds are never inferred.
 */
import { createHash } from 'node:crypto';
export type ReceiptStatus = "success" | "failed" | "unknown";
export type ReceiptItem = Readonly<{ path: string; status: ReceiptStatus; action?: string; conflict: boolean; dryRun: boolean; identityDigest?: string }>;
export type Receipt = Readonly<{ items: readonly ReceiptItem[]; contract: "verified-dry-run"; dryRun: boolean; conflicts: readonly string[]; unmapped: boolean }>;
const FAILED_ACTIONS = new Set(["conflict-needs-strategy", "failed", "error", "rejected"]);
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function normalise(file: string, root: string): string | undefined {
  if (!root.startsWith("/") || !file || file.includes("\u0000")) return undefined;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  if (!file.startsWith(prefix)) return undefined;
  const relative = file.slice(prefix.length);
  return !relative || relative.split("/").some(part => !part || part === "." || part === "..") ? undefined : relative;
}
/** Map exact rows only; the real `push` result is verified for api and function assets. */
export function classifyReceipt(text: string, requested: readonly string[], options: { root: string; dryRun: boolean }): Receipt {
  const blank = (): Receipt => ({ items: requested.map(path => ({ path, status: "unknown", conflict: false, dryRun: false })),
    contract: "verified-dry-run", dryRun: options.dryRun, conflicts: [], unmapped: true });
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return blank(); }
  const root = record(parsed) && record(parsed.result) ? parsed.result : parsed;
  if (!record(root) || root.dry_run !== options.dryRun || !Array.isArray(root.successes) || !Array.isArray(root.failures)) return blank();
  const wanted = new Set(requested), byPath = new Map<string, ReceiptItem>(), conflicts: string[] = [];
  let unmapped = false;
  const rows = [...root.successes.map(row => ({ row, failure: false })), ...root.failures.map(row => ({ row, failure: true }))];
  if (!rows.length && requested.length) return blank();
  for (const { row, failure } of rows) {
    if (!record(row) || typeof row.file !== 'string' || typeof row.action !== 'string') { unmapped = true; continue; }
    const path = normalise(row.file, options.root);
    if (!path || !wanted.has(path)) { unmapped = true; continue; }
    const conflict = row.conflict === true, dryRun = row.dry_run === true, action = row.action;
    if (byPath.has(path)) { unmapped = true; byPath.set(path, { path, status: 'unknown', action, conflict, dryRun }); continue; }
    const expectedKind = path.split('/')[4];
    let status: ReceiptStatus = 'unknown';
    if (conflict || FAILED_ACTIONS.has(action) || failure) status = 'failed';
    else if (row.conflict === false && row.dry_run === options.dryRun && row.kind === expectedKind) {
      if (options.dryRun && action === 'dry-run-push' && row.name === path.split('/')[5]
        && (typeof row.remote_id === 'string' && row.remote_id.length > 0) && (typeof row.remote_version === 'string' && row.remote_version.length > 0)) status = 'success';
      // Only kinds with captured live push evidence may reach success, even if a
      // server echoed api-style flags for an unobserved kind.
      else if (!options.dryRun && (expectedKind === 'api' || expectedKind === 'function')
        && action === 'push' && row.remote_saved === true && row.compiled === true) status = 'success';
    }
    if (conflict) conflicts.push(path);
    const identityDigest = options.dryRun && status === 'success'
      ? createHash('sha256').update(JSON.stringify([row.remote_id, row.remote_version])).digest('hex') : undefined;
    byPath.set(path, { path, status, action, conflict, dryRun, ...(identityDigest ? {identityDigest} : {}) });
  }
  return { items: requested.map(path => byPath.get(path) ?? { path, status: 'unknown', conflict: false, dryRun: false }),
    contract: 'verified-dry-run', dryRun: options.dryRun, conflicts, unmapped };
}
