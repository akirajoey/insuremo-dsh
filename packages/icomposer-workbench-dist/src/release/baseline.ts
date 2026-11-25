import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { inScope, type Baseline, type EnvironmentAsset, type Scope, type Target } from "./plan.ts";

export type FixtureReload = (input: { args: readonly string[]; cwd: string }) => Promise<{ exitCode: number; stdout: string }>;
const incomplete = () => new Error("Environment inventory is incomplete or its scope is unproven");
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function parseAsset(value: unknown): EnvironmentAsset {
  if (!record(value)) throw incomplete();
  const { recordUsage, module, group, kind, name, id, version, files } = value;
  if (!text(recordUsage) || !text(module) || !text(group) || !text(kind) || !text(name) || !text(id) || !text(version) || !record(files)) throw incomplete();
  const entries: [string, string][] = [];
  for (const [path, contents] of Object.entries(files)) {
    if (!path || path.split("/").some(part => !part || part === "." || part === "..") || /[\\:\x00-\x1f]/.test(path) || typeof contents !== "string") throw incomplete();
    entries.push([path, contents]);
  }
  return { recordUsage, module, group, kind, name, id, version, files: Object.fromEntries(entries) };
}

/** Test adapter for a normalized inventory. No verified live IMO output decoder is available. */
export async function loadFixtureBaseline(root: string, target: Target, scope: Scope, reload: FixtureReload): Promise<Baseline> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(target.profile) || ![target.environment, target.gateway, target.tenant].every(text)) throw new Error("Select a valid Active Profile");
  if (![scope.recordUsage, scope.module, scope.group].every(text)) throw incomplete();
  const cwd = await mkdtemp(join(root, "environment-"));
  try {
    let output;
    try { output = await reload({ args: ["icomposer", "reload", "all", "--profile", target.profile, "--json"], cwd }); }
    catch { throw incomplete(); }
    if (output.exitCode !== 0 || Buffer.byteLength(output.stdout) > 16 * 1024 * 1024) throw incomplete();
    let inventory: unknown;
    try { inventory = JSON.parse(output.stdout); } catch { throw incomplete(); }
    if (!record(inventory) || inventory.contract !== "workbench-release-fixture/v1" || inventory.complete !== true
      || inventory.nextCursor !== null || inventory.failed !== 0 || inventory.skipped !== 0
      || !record(inventory.scope) || !text(inventory.scope.recordUsage) || !text(inventory.scope.module) || !text(inventory.scope.group)
      || !inScope({ recordUsage: inventory.scope.recordUsage, module: inventory.scope.module, group: inventory.scope.group }, scope)
      || !record(inventory.target) || inventory.target.environment !== target.environment
      || inventory.target.gateway !== target.gateway || inventory.target.tenant !== target.tenant
      || !Array.isArray(inventory.assets) || inventory.total !== inventory.assets.length) throw incomplete();
    const assets = inventory.assets.map(parseAsset);
    if (assets.some(asset => !inScope(asset, scope))) throw incomplete();
    return { scope: { ...scope }, assets };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export async function loadLiveBaseline(): Promise<never> {
  throw new Error("Environment preview is unavailable until the scoped IMO inventory contract is verified");
}
