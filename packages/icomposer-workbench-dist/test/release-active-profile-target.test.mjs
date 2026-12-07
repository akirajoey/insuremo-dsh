/**
 * release-active-profile-target: the Release comparison uses whichever valid
 * Profile the workspace selected, whatever its name/environment/tenant, and every
 * IMO read passes that `--profile` explicitly. The old hard product-specific gate
 * must be gone; a Profile the isolated IMO process cannot resolve, or one that
 * resolves to a different tuple, is reported instead of silently substituted.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { assertNativeTarget, classifyProfileMetadata, loadNativeScopeBaseline, loadNativeScopes, verifySelectedProfile } from "../src/release/native-inventory.ts";
import { environmentIdOf, targetFromProfile } from "../src/release/target.ts";
import { fatalPreviewError, ReleasePreviewService } from "../src/release/service.ts";
import { resolveCatalogScope } from "../src/release/catalog.ts";

/** Two real, read-only shapes: the previous PTDEV target and the user's p2dev target. */
const ptdev = { credentialScope: "global", profile: "ptdev:gbsbaselineptdev", revision: 3, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselineptdev" };
const p2dev = { credentialScope: "global", profile: "ptdev:gbsbaselinep2dev", revision: 22, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com/", tenant: "gbsbaselinep2dev" };
const scope = { recordUsage: "Tenant", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" };
const resolved = { ok: true, moduleId: "40", groupId: "1164341410" };
const dir = "src/dev/Tenant/STD_BASE_BUSINESS";
const gitPaths = [`${dir}/function/Fn/Fn.groovy`, `${dir}/api/Only/main.groovy`];
const receipt = { module_ids: [40], group_id: 1164341410, level: "tenant", module_unresolved: 4,
  resource_types: ["api", "function", "model"], conflict_files: [], marker_files: [] };

function runner(profileSeen, extra = {}) {
  const run = async (cwd, args) => {
    profileSeen.push(args.at(-1));
    assert.equal(args.at(-2), "--profile", "every IMO call carries an explicit profile flag");
    if (args.includes("module") && args.includes("list")) return { ok: true, stdout: JSON.stringify({ modules: [{ code: scope.module, module_id: 40 }] }) };
    if (args.includes("--list-groups")) return { ok: true, stdout: JSON.stringify({ groups: [{ ModuleCode: scope.module, Code: scope.group, GroupId: 1164341410 }] }) };
    if (args[1] === "init") return { ok: true, stdout: "{}" };
    if (args[1] === "reload" && args[2] === "by-name") {
      const name = args[args.indexOf("--name") + 1];
      const answer = extra.byName?.(name) ?? { kind: "function", record_usage: 5, group_id: 1164341410, status: "updated" };
      if (answer === undefined) return { ok: false, stdout: "" };
      if (answer.kind === "function") {
        const file = join(cwd, dir, "function", name, `${name}.groovy`);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, "// verified\n");
      }
      return { ok: true, stdout: JSON.stringify(answer) };
    }
    for (const path of extra.bulkWritten ?? []) {
      const file = join(cwd, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, "// bulk\n");
    }
    return { ok: true, stdout: JSON.stringify(receipt) };
  };
  return run;
}

const root = async (t) => {
  const path = await mkdtemp(join(tmpdir(), "release-target-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
};

test("any complete target is structurally valid; only a broken tuple is refused before IMO", () => {
  assertNativeTarget(ptdev);
  assertNativeTarget(p2dev);
  for (const broken of [{ ...p2dev, profile: "" }, { ...p2dev, environment: " " }, { ...p2dev, tenant: "" }, { ...p2dev, gateway: "" }]) {
    assert.throws(() => assertNativeTarget(broken), /Select a valid Active Profile target in the Profile Picker/);
  }
});

test("the selected profile's own metadata decides: match, alias scope, missing, shadowed tuple", () => {
  assert.deepEqual(classifyProfileMetadata(p2dev, `Current profile:\n  profile=${p2dev.profile}\n  env=${p2dev.environment}\n  tenant=${p2dev.tenant}\n  gateway=https://ptdev-gw.insuremo.com\n  scope=global\n`),
    { ok: true, scope: "global" }, "a trailing slash on the selected gateway is not a mismatch");
  assert.equal(classifyProfileMetadata(p2dev, "Current profile:\n  env=imo_kic_insuremo_ptdev\n  tenant=gbsbaselinep2dev\n  gateway=https://ptdev-gw.insuremo.com\n").reason, "not-visible");
  assert.equal(classifyProfileMetadata(p2dev, `Current profile:\n  profile=ptdev:gbsbaselineptdev\n  env=imo_kic_insuremo_ptdev\n  tenant=gbsbaselineptdev\n  gateway=https://ptdev-gw.insuremo.com\n  scope=global\n`).reason, "target-mismatch",
    "a same-named global profile with another tuple is never used silently");
  assert.equal(classifyProfileMetadata(p2dev, `Current profile:\n  profile=${p2dev.profile}\n  env=imo_kic_insuremo_ptdev\n  tenant=gbsbaselineptdev\n  gateway=https://ptdev-gw.insuremo.com\n  scope=global\n`).reason, "target-mismatch");
  assert.equal(classifyProfileMetadata(p2dev, `Current profile:\n  profile=${p2dev.profile}\n  env=imo_kic_insuremo_ptdev\n  gateway=https://ptdev-gw.insuremo.com\n  scope=global\n`).reason, "metadata-unreadable");
});

test("verifySelectedProfile reads exactly the selected profile and classifies failure without any inventory call", async t => {
  const dirRoot = await root(t);
  const seen = [];
  const okRun = async (cwd, args) => {
    seen.push(args);
    assert.notEqual(cwd, dirRoot);
    return { ok: true, stdout: `Current profile:\n  profile=${p2dev.profile}\n  env=${p2dev.environment}\n  tenant=${p2dev.tenant}\n  gateway=${p2dev.gateway}\n  scope=global\n` };
  };
  assert.equal((await verifySelectedProfile(dirRoot, p2dev, okRun)).ok, true);
  assert.deepEqual(seen[0], ["auth", "profile", "get", "--profile", p2dev.profile], "one metadata read, explicit profile, no inventory command");

  const missing = async () => ({ ok: false, stdout: "" });
  const verdict = await verifySelectedProfile(dirRoot, p2dev, missing);
  assert.equal(verdict.reason, "not-visible");
  assert.match(verdict.message, /not available/);

  const rejected = async () => ({ ok: false, stdout: "", authRejected: true });
  await assert.rejects(verifySelectedProfile(dirRoot, p2dev, rejected), /rejected the Active Profile/);
});

test("a p2dev target drives catalog, explicit baseline and the by-name recheck with its own --profile", async t => {
  const dirRoot = await root(t);
  const profiles = [];
  const baseline = await loadNativeScopeBaseline(dirRoot, p2dev, scope, resolved, runner(profiles, { bulkWritten: [`${dir}/api/Only/main.groovy`] }), undefined, gitPaths);
  assert.equal(baseline.scope.recordUsage, "Tenant");
  assert.equal(profiles.length > 0, true);
  assert.deepEqual([...new Set(profiles)], [p2dev.profile], "no PTDEV default and no cross-target call");
  assert.equal(baseline.paths.includes(`${dir}/function/Fn/Fn.groovy`), true, "the recheck ran against the selected profile");
});

test("automatic mode uses the same selected profile for every bucket read", async t => {
  const dirRoot = await root(t);
  const profiles = [];
  const baseline = await loadNativeScopes(dirRoot, p2dev, [{ scope, paths: gitPaths }], runner(profiles, { bulkWritten: [] }));
  assert.equal(baseline.scopes[0].state, "observed");
  assert.deepEqual([...new Set(profiles)], [p2dev.profile]);
});

test("the preview endpoint reaches the target's environment, not a hard-coded one", async () => {
  const drafts = new Map();
  const seen = [];
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => p2dev,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => ({ provenance: { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", commit: "a".repeat(40), fetchedAt: "2026-11-30T00:00:00.000Z" }, paths: gitPaths }),
    catalog: async (_workspace, target) => { seen.push(target); return {
      modules: [{ code: scope.module, name: scope.module, moduleId: "40" }],
      groups: [{ module: scope.module, group: scope.group, name: scope.group, groupId: "1164341410" }],
      conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: "2026-11-30T00:00:00.000Z" }; },
    resolveScope: (catalog, selected) => resolveCatalogScope(catalog, selected),
    baseline: async () => ({ scope, paths: [...gitPaths], complete: false, issue: "4 downloaded resources could not be attributed to a module", observed: true }),
  });
  const saved = await service.saveDraft("w", 0, { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", scopes: [scope] });
  const preview = await service.prepare("w", saved.revision);
  assert.deepEqual(preview.target, p2dev);
  assert.equal(seen[0].tenant, "gbsbaselinep2dev");
  assert.deepEqual(preview.totals, { added: 0, deleted: 0, unconfirmed: 0 });
});

test("a changed target inside one request is stale, never compared against the other tuple", async () => {
  const drafts = new Map();
  let current = p2dev;
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => current,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => ({ provenance: { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", commit: "a".repeat(40), fetchedAt: "2026-11-30T00:00:00.000Z" }, paths: gitPaths }),
    catalog: async (_workspace, target) => { current = ptdev; return {
      modules: [{ code: scope.module, name: scope.module, moduleId: "40" }],
      groups: [{ module: scope.module, group: scope.group, name: scope.group, groupId: "1164341410" }],
      conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: "2026-11-30T00:00:00.000Z" }; },
    resolveScope: () => resolved,
    baseline: async () => ({ scope, paths: [], complete: true, observed: true }),
  });
  const saved = await service.saveDraft("w", 0, { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", scopes: [scope] });
  await assert.rejects(service.prepare("w", saved.revision), /stale/);
  assert.equal(fatalPreviewError(new Error("Release preview is stale")), true);
});

test("a missing or rejected profile keeps its own classification and never becomes an empty comparison", async t => {
  const dirRoot = await root(t);
  const missing = async () => ({ ok: false, stdout: "" });
  const verdict = await verifySelectedProfile(dirRoot, p2dev, missing);
  assert.equal(verdict.ok, false);
  // The structural target is still complete; only the read is unavailable.
  assertNativeTarget(p2dev);
  // A rejected token is fatal for the whole request.
  await assert.rejects(verifySelectedProfile(dirRoot, p2dev, async () => ({ ok: false, stdout: "", authRejected: true })), /rejected the Active Profile/);
});

test("target resolution keeps reporting what the profile actually says", () => {
  assert.equal(environmentIdOf({ envId: "imo_env_win", env: "imo_env_lose" }), "imo_env_win");
  const resolvedTarget = targetFromProfile({ profileName: "ptdev:gbsbaselinep2dev", env: "imo_kic_insuremo_ptdev", tenantCode: "gbsbaselinep2dev", gateway: "https://ptdev-gw.insuremo.com", scope: "global" }, 22);
  assert.equal(resolvedTarget.ok, true);
  assert.deepEqual(resolvedTarget.target, { credentialScope: "global", profile: "ptdev:gbsbaselinep2dev", revision: 22, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselinep2dev" });
});
