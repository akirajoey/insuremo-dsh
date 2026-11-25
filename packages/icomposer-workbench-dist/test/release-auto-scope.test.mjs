import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { enumerateSourceScopes, sourceAuto } from "../src/release/auto-scope.ts";
import { loadNativeScopes } from "../src/release/native-inventory.ts";
import { fingerprint, makeAutoPlan } from "../src/release/plan.ts";
import { ReleasePreviewService } from "../src/release/service.ts";
import { FixtureReleaseExecutor, executionBinding } from "../src/release/executor.ts";
import { ExecutorStore } from "../src/release/executor-store.ts";

const target = { profile: "ptdev:gbsbaselineptdev", tenant: "gbsbaselineptdev", environment: "imo_kic_insuremo_ptdev", gateway: "gw", revision: 1 };
const commit = "a".repeat(40);
const groupsDoc = { groups: [
  { Code: "AI_Agent_Mgt", ModuleCode: "PUB", GroupId: 900001 },
  { Code: "AI_Agent_Internal", ModuleCode: "PUB", GroupId: 900002 },
  { Code: "Test_Group", ModuleCode: "PUB", GroupId: 900003 },
  { Code: "Ambiguous", ModuleCode: "PUB", GroupId: 900004 },
  { Code: "Ambiguous", ModuleCode: "CORE", GroupId: 900005 },
  { Code: "Broken_Group", ModuleCode: "PUB", GroupId: 900006 },
] };
const modulesDoc = { modules: [{ code: "PUB", module_id: 20 }, { code: "CORE", module_id: 30 }] };
const content = {
  "src/dev/Platform/AI_Agent_Mgt/api/Alpha/main.groovy": "pinned",
  "src/dev/Platform/AI_Agent_Internal/function/Internal/main.groovy": "internal",
  "src/dev/Tenant/Test_Group/function/Fn/main.groovy": "same",
  "src/dev/Platform/Ambiguous/api/Ambig/main.groovy": "ambig",
  "src/dev/Platform/Unknown_Group/api/Unknown/main.groovy": "unknown",
  "src/dev/Platform/Broken_Group/api/Broken/main.groovy": "broken",
  "src/dev/Platform/AI_Agent_Mgt/batch/Nightly/Nightly.groovy": "out of scope",
};
// Environment content per group; an absent entry means the group is empty.
const observed = {
  AI_Agent_Mgt: { "api/Alpha/main.groovy": "environment" },
  AI_Agent_Internal: {},
  Test_Group: { "function/Fn/main.groovy": "same" },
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
    const group = groupsDoc.groups.find(row => row.GroupId === groupId).Code;
    assert.ok(args.includes("--module-id") && args.includes("--level"), "reload carries module and level");
    const level = args[args.indexOf("--level") + 1];
    if (group === "Broken_Group") return { ok: false, stdout: "" };
    for (const [file, text] of Object.entries(observed[group])) {
      const full = join(cwd, "src/dev", group === "Test_Group" ? "Tenant" : "Platform", group, file);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, text);
    }
    return { ok: true, stdout: JSON.stringify({ module_ids: [20], group_id: groupId, level,
      resource_types: ["api", "function", "model"], module_unresolved: 0, conflict_files: [], marker_files: [] }) };
  }
  return { run, calls };
}

async function planFor(t) {
  const root = await mkdtemp(join(tmpdir(), "release-auto-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { run, calls } = await makeRun();
  const buckets = enumerateSourceScopes(content);
  const baseline = await loadNativeScopes(root, target, buckets, run);
  const source = { commit, digest: fingerprint(content), buckets };
  return { plan: makeAutoPlan({ workspace: "w", revision: 1, target, source, baseline }), baseline, buckets, calls, root, source };
}

test("automatic scope enumerates every level and group, keeps batch out, and compares each resolved scope", async t => {
  const { plan, calls } = await planFor(t);
  assert.deepEqual(plan.scopes.map(entry => `${entry.recordUsage}/${entry.group}:${entry.state}`), [
    "Platform/AI_Agent_Internal:observed", "Platform/AI_Agent_Mgt:observed", "Platform/Ambiguous:blocked",
    "Platform/Broken_Group:blocked", "Platform/Unknown_Group:blocked", "Tenant/Test_Group:observed",
  ]);
  assert.ok(calls.some(line => line.includes("--level business-core") || line.includes("--level platform")));
  assert.ok(calls.some(line => line.includes("--level tenant")), "the Tenant scope reloads with its own level");
  assert.deepEqual(plan.totals, { added: 0, changed: 1, deleted: 0, unchanged: 1, blocked: 4 });
  const blocked = plan.rows.filter(row => row.category === "blocked");
  assert.deepEqual([...new Set(blocked.map(row => row.reason))].sort(),
    ["ambiguous-group", "scope-load-failed", "unconfirmed-pair", "unknown-group"]);
  assert.equal(plan.rows.some(row => row.category === "deleted"), false, "a failed scope is never a deletion");
  assert.equal(plan.canExecute, false);
  assert.equal(plan.rows.some(row => row.identity.kind === "batch"), false, "batch assets stay out of scope");
});

test("a failed scope keeps its own blocked row while its neighbours still compare", async t => {
  const { plan } = await planFor(t);
  const failed = plan.rows.find(row => row.reason === "scope-load-failed");
  assert.equal(failed.identity.group, "Broken_Group");
  assert.equal(plan.rows.some(row => row.identity.name === "Alpha"), true, "healthy groups still produce rows");
  assert.equal(plan.rows.some(row => row.identity.kind === "scope" && row.reason === "unknown-group"), true);
  const ambiguous = plan.rows.find(row => row.reason === "ambiguous-group");
  assert.equal(ambiguous.identity.group, "Ambiguous");
});

test("empty overrides use automatic scope while filled overrides narrow to one scope", async t => {
  const { plan, buckets, source, baseline } = await planFor(t);
  assert.ok(plan.scopes.length > 1);
  const calls = { auto: 0, single: 0 };
  let stored;
  const emptyScope = { recordUsage: "", module: "", group: "" };
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "D:/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async () => stored, put: async (_key, draft) => { stored = draft; } },
    source: async (_workspace, draft) => { calls.single += 1;
      return { commit, digest: fingerprint(content), scope: draft.scope, assets: [] }; },
    baseline: async (_workspace, _target, scope) => { calls.single += 1; return { scope, assets: [], observed: true }; },
    auto: {
      source: async () => { calls.auto += 1; return source; },
      baseline: async () => { calls.auto += 1; return baseline; },
    },
  });
  const fields = { repository: "https://git.example/project.git", branch: "p2", subdirectory: "" };
  await service.saveDraft("w", 0, { ...fields, scope: emptyScope });
  const automatic = await service.prepare("w", 1);
  assert.ok("scopes" in automatic, "automatic scope returns resolved scopes");
  assert.deepEqual([calls.auto, calls.single], [2, 0]);
  await service.saveDraft("w", 1, { ...fields, scope: { recordUsage: "Platform", module: "PUB", group: "AI_Agent_Mgt" } });
  const narrowed = await service.prepare("w", 2);
  assert.equal("scopes" in narrowed, false, "a filled override keeps the single-scope preview");
  assert.deepEqual([calls.auto, calls.single], [2, 2]);
  assert.equal(buckets.length, 6);
});

test("an automatic plan can never authorize execution", async t => {
  const root = await mkdtemp(join(tmpdir(), "release-auto-exec-"));
  const store = new ExecutorStore(root);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const buckets = enumerateSourceScopes(content);
  // A resolved baseline needs no filesystem here: every scope reports observed with no assets.
  const baseline = { observed: true, scopes: buckets.map(bucket => ({ scope: bucket.scope, module: "PUB", state: "observed", assets: [] })) };
  const plan = makeAutoPlan({ workspace: "w", revision: 1, target, source: { commit, digest: fingerprint(content), buckets }, baseline });
  const executor = new FixtureReleaseExecutor(store, {
    observe: async () => { throw new Error("must not observe"); },
    delete: async () => { throw new Error("must not delete"); },
    push: async () => { throw new Error("must not push"); },
    compile: async () => { throw new Error("must not compile"); },
    reconcile: async () => { throw new Error("must not reconcile"); },
  });
  assert.throws(() => executor.confirm(plan, { approvalId: "approval", binding: executionBinding(plan) }),
    /Observed comparison is not an execution plan|Invalid execution plan/);
});

test("automatic scope fails closed when the branch has no assets and when a profile is rejected", async t => {
  const root = await mkdtemp(join(tmpdir(), "release-auto-empty-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { run } = await makeRun();
  await assert.rejects(loadNativeScopes(root, target, [], run), /No api, function, or model assets/);
  const buckets = enumerateSourceScopes(content);
  await assert.rejects(loadNativeScopes(root, { ...target, tenant: "other" }, buckets, run), /verified PTDEV/);
  const rejecting = async () => ({ ok: false, stdout: "", authRejected: true });
  await assert.rejects(loadNativeScopes(root, target, buckets, rejecting), /rejected the Active Profile/);
  assert.deepEqual(await readdir(root), [], "every scratch directory is removed");
});

test("source enumeration keeps repository casing and ignores non-asset layout", () => {
  const buckets = enumerateSourceScopes({
    ...content,
    "src/dev/BusinessRegion/Core/function/F/main.groovy": "x",
    "src/dev/Platform/AI_Agent_Mgt/hook/H/H.groovy": "hook stays out",
    "src/dev/Platform/AI_Agent_Mgt/README.md": "not an asset",
  });
  assert.deepEqual(buckets.map(bucket => `${bucket.scope.recordUsage}/${bucket.scope.group}`),
    ["BusinessRegion/Core", "Platform/AI_Agent_Internal", "Platform/AI_Agent_Mgt", "Platform/Ambiguous",
      "Platform/Broken_Group", "Platform/Unknown_Group", "Tenant/Test_Group"]);
  assert.equal(buckets.find(bucket => bucket.scope.group === "AI_Agent_Mgt").assets.length, 1);
  assert.equal(sourceAuto({ commit, digest: "sha256:" + "b".repeat(64), content }).commit, commit);
});
