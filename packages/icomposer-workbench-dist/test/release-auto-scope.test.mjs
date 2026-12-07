/**
 * MBR-20261125 dev-2: automatic scope over path sets. Each `src/dev/<Level>/<Group>/`
 * bucket of the fetched branch is compared on its own; a scope the environment
 * cannot resolve, or whose download is incomplete, contributes only its
 * additions plus one diagnostic and never a deletion.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { enumerateSourcePathScopes, sourcePathAuto } from "../src/release/auto-scope.ts";
import { loadNativeScopes } from "../src/release/native-inventory.ts";
import { fingerprint, makePathAutoPlan } from "../src/release/plan.ts";
import { ReleasePreviewService } from "../src/release/service.ts";
import { FixtureReleaseExecutor, executionBinding } from "../src/release/executor.ts";
import { ExecutorStore } from "../src/release/executor-store.ts";

const target = { credentialScope: "global", profile: "ptdev:gbsbaselineptdev", tenant: "gbsbaselineptdev", environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", revision: 1 };
const commit = "a".repeat(40);
const provenance = { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", commit, fetchedAt: "2026-11-26T00:00:00.000Z" };
const groupsDoc = { groups: [
  { Code: "AI_Agent_Mgt", ModuleCode: "PUB", GroupId: 900001 },
  { Code: "AI_Agent_Internal", ModuleCode: "PUB", GroupId: 900002 },
  { Code: "STD_BASE_BUSINESS", ModuleCode: "GBS_BASELINE", GroupId: 900003 },
  { Code: "Ambiguous", ModuleCode: "PUB", GroupId: 900004 },
  { Code: "Ambiguous", ModuleCode: "CORE", GroupId: 900005 },
  { Code: "Broken_Group", ModuleCode: "PUB", GroupId: 900006 },
] };
const modulesDoc = { modules: [{ code: "PUB", module_id: 20 }, { code: "CORE", module_id: 30 }, { code: "GBS_BASELINE", module_id: 40 }] };
const paths = [
  "src/dev/Platform/AI_Agent_Mgt/api/Alpha/main.groovy",
  "src/dev/Platform/AI_Agent_Mgt/api/GitOnly/main.groovy",
  "src/dev/Platform/AI_Agent_Internal/function/Internal/Internal.groovy",
  "src/dev/Tenant/STD_BASE_BUSINESS/function/Fn/Fn.groovy",
  "src/dev/Platform/Ambiguous/api/Ambig/main.groovy",
  "src/dev/Platform/Unknown_Group/api/Unknown/main.groovy",
  "src/dev/Platform/Broken_Group/api/Broken/main.groovy",
  "src/dev/Platform/AI_Agent_Mgt/batch/Nightly/Nightly.groovy",
];
// Environment paths per group; an absent entry means the group downloaded nothing.
const observed = {
  AI_Agent_Mgt: ["api/Alpha/main.groovy"],
  AI_Agent_Internal: [],
  STD_BASE_BUSINESS: ["function/Fn/Fn.groovy", "function/EnvOnly/EnvOnly.groovy"],
};

async function makeRun() {
  const calls = [];
  async function run(cwd, args) {
    calls.push(args.join(" "));
    assert.equal(args.at(-2), "--profile");
    assert.equal(args.at(-1), target.profile);
    if (args.includes("module") && args.includes("list")) return { ok: true, stdout: JSON.stringify(modulesDoc) };
    if (args.includes("--list-groups")) return { ok: true, stdout: JSON.stringify(groupsDoc) };
    if (args[1] === "init") return { ok: true, stdout: "{}" };
    const groupId = Number(args[args.indexOf("--group-id") + 1]);
    const groupRow = groupsDoc.groups.find(row => row.GroupId === groupId);
    const group = groupRow.Code;
    const level = args[args.indexOf("--level") + 1];
    if (group === "Broken_Group") return { ok: false, stdout: "" };
    for (const file of observed[group] ?? []) {
      const full = join(cwd, "src/dev", group === "STD_BASE_BUSINESS" ? "Tenant" : "Platform", group, file);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, "environment body");
    }
    const moduleId = modulesDoc.modules.find(row => row.code === groupRow.ModuleCode).module_id;
    return { ok: true, stdout: JSON.stringify({ module_ids: [moduleId], group_id: groupId, level,
      resource_types: ["api", "function", "model"], module_unresolved: 0, conflict_files: [], marker_files: [] }) };
  }
  return { run, calls };
}

async function planFor(t) {
  const root = await mkdtemp(join(tmpdir(), "release-auto-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { run, calls } = await makeRun();
  const buckets = enumerateSourcePathScopes(paths);
  const baseline = await loadNativeScopes(root, target, buckets, run);
  const source = { provenance, buckets };
  return { plan: makePathAutoPlan({ workspace: "w", revision: 1, target, source, baseline }), baseline, buckets, calls, root, source };
}

test("automatic scope enumerates every level and group, keeps batch out, and compares each resolved scope", async t => {
  const { plan, calls } = await planFor(t);
  assert.deepEqual(plan.scopes.map(entry => `${entry.recordUsage}/${entry.group}:${entry.state}`), [
    "Platform/AI_Agent_Internal:observed", "Platform/AI_Agent_Mgt:observed", "Platform/Ambiguous:blocked",
    "Platform/Broken_Group:blocked", "Platform/Unknown_Group:blocked", "Tenant/STD_BASE_BUSINESS:observed",
  ]);
  assert.ok(calls.some(line => line.includes("--level tenant")), "the Tenant scope reloads with its own level");
  assert.ok(calls.some(line => line.includes("--level platform")), "the Platform scope reloads with its own level");
  // Git-only paths in resolved scopes are additions; the environment-only path is
  // in a resolved scope, so it is a deletion. Blocked scopes add nothing.
  assert.deepEqual(plan.totals, { added: 2, deleted: 1, unconfirmed: 0 });
  assert.deepEqual(plan.rows.filter(row => row.category === "added").map(row => row.path), [
    "src/dev/Platform/AI_Agent_Internal/function/Internal/Internal.groovy",
    "src/dev/Platform/AI_Agent_Mgt/api/GitOnly/main.groovy",
  ]);
  // The Tenant function path exists on both sides, so it is omitted whatever the bodies are.
  assert.equal(plan.rows.some(row => row.path.endsWith("function/Fn/Fn.groovy")), false);
  assert.deepEqual(plan.rows.filter(row => row.category === "deleted").map(row => row.path),
    ["src/dev/Tenant/STD_BASE_BUSINESS/function/EnvOnly/EnvOnly.groovy"]);
  assert.deepEqual(plan.diagnostics.map(entry => `${entry.scope.group}:${entry.reason}`).sort(), [
    "Ambiguous:environment-ambiguous-group",
    "Broken_Group:environment-scope-load-failed",
    "Unknown_Group:environment-unknown-group",
  ]);
  assert.equal(plan.rows.some(row => row.path.includes("/batch/")), false, "batch paths stay out of scope");
  assert.equal(plan.canExecute, false);
  assert.equal(plan.source.commit, commit);
});

test("a failed scope never contributes deletions and its reason stays visible", async t => {
  const { plan } = await planFor(t);
  const broken = plan.diagnostics.find(entry => entry.scope.group === "Broken_Group");
  assert.equal(broken.reason, "environment-scope-load-failed");
  assert.equal(plan.rows.some(row => row.path.includes("Broken")), false);
  const blocked = plan.scopes.filter(entry => entry.state === "blocked");
  assert.deepEqual(blocked.map(entry => entry.group).sort(), ["Ambiguous", "Broken_Group", "Unknown_Group"]);
  assert.equal(blocked.every(entry => entry.environment === 0), true);
});

test("empty overrides use automatic scope while filled overrides narrow to one scope", async t => {
  const { buckets, source, baseline, plan } = await planFor(t);
  assert.ok(plan.scopes.length > 1);
  const calls = { auto: 0, explicit: 0 };
  let stored;
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async () => stored, put: async (_key, draft) => { stored = draft; } },
    sourceAll: async () => { calls.explicit += 1; return { provenance, paths: buckets.flatMap(bucket => bucket.paths) }; },
    catalog: async () => { calls.explicit += 1; return { modules: [{ code: "GBS_BASELINE", name: "GBS_BASELINE" }],
      groups: [{ module: "GBS_BASELINE", group: "STD_BASE_BUSINESS", name: "STD_BASE_BUSINESS" }],
      environment: target.environment, tenant: target.tenant, observedAt: provenance.fetchedAt }; },
    resolveScope: () => ({ ok: true, moduleId: "40", groupId: "900003" }),
    baseline: async (_workspace, _target, scope) => { calls.explicit += 1; return { scope, paths: [], complete: true, observed: true }; },
    auto: {
      source: async () => { calls.auto += 1; return source; },
      baseline: async () => { calls.auto += 1; return baseline; },
    },
  });
  const fields = { repository: source.provenance.repository, branch: "main", subdirectory: "" };
  await service.saveDraft("w", 0, { ...fields, scopes: [] });
  const automatic = await service.prepare("w", 1);
  assert.ok("scopes" in automatic && automatic.scopes.length > 1, "automatic scope returns every resolved bucket");
  assert.deepEqual([calls.auto, calls.explicit], [2, 0]);
  await service.saveDraft("w", 1, { ...fields, scopes: [{ recordUsage: "Tenant", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" }] });
  const narrowed = await service.prepare("w", 2);
  assert.equal(narrowed.scopes.length, 1, "one selected tuple compares exactly one scope");
  assert.equal(narrowed.scopes[0].module, "GBS_BASELINE");
  assert.deepEqual([calls.auto, calls.explicit], [2, 3], "one fetch, one catalog read, one scoped load");
  assert.equal(buckets.length, 6);
});

test("an automatic path plan can never authorize execution", async t => {
  const root = await mkdtemp(join(tmpdir(), "release-auto-exec-"));
  const store = new ExecutorStore(root);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const buckets = enumerateSourcePathScopes(paths);
  const baseline = { observed: true, scopes: buckets.map(bucket => ({ scope: bucket.scope, module: "PUB", state: "observed", paths: [], complete: true })) };
  const plan = makePathAutoPlan({ workspace: "w", revision: 1, target, source: { provenance, buckets }, baseline });
  const executor = new FixtureReleaseExecutor(store, {
    observe: async () => { throw new Error("must not observe"); },
    delete: async () => { throw new Error("must not delete"); },
    push: async () => { throw new Error("must not push"); },
    compile: async () => { throw new Error("must not compile"); },
    reconcile: async () => { throw new Error("must not reconcile"); },
  });
  assert.throws(() => executor.confirm(plan, { approvalId: "approval", binding: executionBinding(plan) }),
    /Invalid execution plan|plan|digest/i);
});

test("automatic scope fails closed when the branch has no paths and when a profile is rejected", async t => {
  const root = await mkdtemp(join(tmpdir(), "release-auto-empty-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { run } = await makeRun();
  await assert.rejects(loadNativeScopes(root, target, [], run), /No api, function, or model paths/);
  const buckets = enumerateSourcePathScopes(paths);
  await assert.rejects(loadNativeScopes(root, { ...target, tenant: "  " }, buckets, run), /Select a valid Active Profile target/);
  const rejecting = async () => ({ ok: false, stdout: "", authRejected: true });
  await assert.rejects(loadNativeScopes(root, target, buckets, rejecting), /rejected the Active Profile/);
  assert.deepEqual(await readdir(root), [], "every scratch directory is removed");
});

test("source enumeration keeps repository casing and keeps out-of-scope kinds out", () => {
  const buckets = enumerateSourcePathScopes([
    ...paths,
    "src/dev/BusinessRegion/Core/function/F/main.groovy",
    "src/dev/Platform/AI_Agent_Mgt/hook/H/H.groovy",
  ]);
  assert.deepEqual(buckets.map(bucket => `${bucket.scope.recordUsage}/${bucket.scope.group}`),
    ["BusinessRegion/Core", "Platform/AI_Agent_Internal", "Platform/AI_Agent_Mgt", "Platform/Ambiguous",
      "Platform/Broken_Group", "Platform/Unknown_Group", "Tenant/STD_BASE_BUSINESS"]);
  assert.equal(buckets.find(bucket => bucket.scope.group === "AI_Agent_Mgt").paths.length, 2);
  assert.equal(sourcePathAuto({ repository: provenance.repository, branch: "main", commit, subdirectory: "", fetchedAt: provenance.fetchedAt, paths }).provenance.commit, commit);
  assert.equal(fingerprint(buckets).startsWith("sha256:"), true);
});
