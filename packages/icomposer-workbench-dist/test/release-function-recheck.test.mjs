/**
 * release-function-inventory-fix: a bulk scoped reload can omit Function assets
 * the environment really holds (`fetched 140 / filtered_out 140 / written 0`) and
 * the comparison then reports them as Git-only. A bounded exact-name recheck may
 * merge a path back, but only on positive proof for this scope.
 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { loadNativeScopeBaseline, loadNativeScopes } from "../src/release/native-inventory.ts";
import { RECORD_USAGE_IDS, MAX_RECHECK_NAMES, mergeVerifiedPaths, omittedFunctionNames, verifiedFunctionPath } from "../src/release/reconcile.ts";
import { resolveCatalogScope } from "../src/release/catalog.ts";
import { ReleasePreviewService } from "../src/release/service.ts";

const target = { credentialScope: "global", profile: "ptdev:gbsbaselineptdev", tenant: "gbsbaselineptdev", environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", revision: 1 };
const scope = { recordUsage: "Tenant", module: "GBS_BASELINE_PA", group: "STD_NB_BUSINESS" };
const groupId = "1164341410";
const moduleId = "1186755689";
const dir = "src/dev/Tenant/STD_NB_BUSINESS";
const names = ["IdentifierHelperService", "NbConstants", "NbRuleCheckV1Service"];
const gitPaths = [
  ...names.map(name => `${dir}/function/${name}/${name}.groovy`),
  `${dir}/api/SomeAPI/SomeAPI.groovy`,
  `${dir}/model/SomeModel/SomeModel.json`,
];
const resolved = { ok: true, moduleId, groupId };
const receipt = { module_ids: [Number(moduleId)], group_id: Number(groupId), level: "tenant", module_unresolved: 4,
  resource_types: ["api", "function", "model"], conflict_files: [], marker_files: [] };

/** A fake run that behaves like the real CLI for init / bulk reload / by-name. */
function runner({ byName = (name) => ({ kind: "function", record_usage: 5, group_id: Number(groupId), status: "updated", name }), writeFile: write = true, bulkWritten = [] } = {}) {
  const calls = [];
  const run = async (cwd, args) => {
    calls.push(args);
    if (args.includes("module") && args.includes("list")) return { ok: true, stdout: JSON.stringify({ modules: [{ code: scope.module, module_id: Number(moduleId) }] }) };
    if (args.includes("--list-groups")) return { ok: true, stdout: JSON.stringify({ groups: [{ ModuleCode: scope.module, Code: scope.group, GroupId: Number(groupId) }] }) };
    if (args[1] === "init") return { ok: true, stdout: "{}" };
    if (args[1] === "reload" && args[2] === "by-name") {
      const name = args[args.indexOf("--name") + 1];
      const answer = byName(name);
      if (answer === undefined) return { ok: false, stdout: "" };
      if (write && answer.kind === "function" && answer.record_usage === 5) {
        const file = join(cwd, dir, "function", name, `${name}.groovy`);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, "// verified by exact name\n");
      }
      return { ok: true, stdout: JSON.stringify(answer) };
    }
    // bulk reload writes only what the environment "matched"
    for (const path of bulkWritten) {
      const file = join(cwd, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, "// bulk\n");
    }
    return { ok: true, stdout: JSON.stringify(receipt) };
  };
  return { run, calls };
}

const scratchRoot = async (t) => {
  const root = await mkdtemp(join(tmpdir(), "release-recheck-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
};

test("the recheck factorizes to the canonical Function path only for this scope", () => {
  assert.equal(RECORD_USAGE_IDS.Tenant, 5);
  assert.equal(verifiedFunctionPath(scope, "NbConstants", groupId, { kind: "function", record_usage: 5, group_id: Number(groupId) }),
    `${dir}/function/NbConstants/NbConstants.groovy`);
  assert.equal(verifiedFunctionPath(scope, "NbConstants", groupId, { kind: "api", record_usage: 5, group_id: Number(groupId) }), null, "another kind is not this path");
  assert.equal(verifiedFunctionPath(scope, "NbConstants", groupId, { kind: "function", record_usage: 2, group_id: Number(groupId) }), null, "another record usage is not this scope");
  assert.equal(verifiedFunctionPath(scope, "NbConstants", groupId, { kind: "function", record_usage: 5, group_id: 42 }), null, "another group is not this scope");
  assert.equal(verifiedFunctionPath({ ...scope, recordUsage: "Unknown" }, "NbConstants", groupId, { kind: "function", record_usage: 5, group_id: Number(groupId) }), null);
});

test("candidates are only the omitted Function assets, capped and sorted", () => {
  const present = [`${dir}/function/NbConstants/NbConstants.groovy`, `${dir}/api/SomeAPI/SomeAPI.groovy`];
  const plan = omittedFunctionNames(scope, gitPaths, present);
  assert.deepEqual(plan.names, ["IdentifierHelperService", "NbRuleCheckV1Service"], "matched and non-Function paths are not rechecked");
  assert.deepEqual(plan.overBudget, []);
  const many = Array.from({ length: MAX_RECHECK_NAMES + 3 }, (_, index) => `${dir}/function/Fn${String(index).padStart(3, "0")}/Fn${String(index).padStart(3, "0")}.groovy`);
  const bounded = omittedFunctionNames(scope, many, []);
  assert.equal(bounded.names.length, MAX_RECHECK_NAMES);
  assert.equal(bounded.overBudget.length, 3, "paths beyond the bound stay unverified, never assumed");
  assert.deepEqual(mergeVerifiedPaths(["b", "a"], ["a", "c"]), ["a", "b", "c"]);
});

test("an explicit scope merges by-name-verified Functions and keeps partial completeness", async t => {
  const root = await scratchRoot(t);
  const { run, calls } = runner({ bulkWritten: [`${dir}/api/SomeAPI/SomeAPI.groovy`] });
  const baseline = await loadNativeScopeBaseline(root, target, scope, resolved, run, undefined, gitPaths);
  assert.equal(baseline.paths.includes(`${dir}/function/NbConstants/NbConstants.groovy`), true);
  assert.equal(baseline.paths.includes(`${dir}/function/IdentifierHelperService/IdentifierHelperService.groovy`), true);
  assert.equal(baseline.paths.includes(`${dir}/function/NbRuleCheckV1Service/NbRuleCheckV1Service.groovy`), true);
  assert.equal(baseline.paths.includes(`${dir}/api/SomeAPI/SomeAPI.groovy`), true);
  assert.equal(baseline.paths.includes(`${dir}/model/SomeModel/SomeModel.json`), false, "a non-Function omission is not rechecked");
  assert.equal(baseline.complete, false, "the bulk read stays partial for other absent paths");
  assert.match(baseline.issue, /4 downloaded resources could not be attributed/);
  assert.deepEqual(baseline.recheck, { checked: 3, verified: 3, failed: 0, overBudget: 0 });
  assert.equal(calls.filter(args => args[2] === "by-name").length, 3);
});

test("another group, another level, a failed lookup or a missing file never becomes a match", async t => {
  for (const [label, byName] of [
    ["another group", () => ({ kind: "function", record_usage: 5, group_id: 999, status: "updated" })],
    ["another level", () => ({ kind: "function", record_usage: 2, group_id: Number(groupId), status: "updated" })],
    ["another kind", () => ({ kind: "api", record_usage: 5, group_id: Number(groupId), status: "updated" })],
    ["no receipt", () => undefined],
  ]) {
    const root = await scratchRoot(t);
    const { run } = runner({ byName });
    const baseline = await loadNativeScopeBaseline(root, target, scope, resolved, run, undefined, gitPaths);
    assert.equal(baseline.paths.some(path => path.includes("/function/")), false, `${label} must not be counted as present`);
    assert.equal(baseline.recheck.verified, 0);
    assert.equal(baseline.recheck.failed, names.length);
    assert.equal(baseline.complete, false);
  }
  // A receipt that claims the right scope but writes no canonical file is refused too.
  const root = await scratchRoot(t);
  const { run } = runner({ writeFile: false });
  const baseline = await loadNativeScopeBaseline(root, target, scope, resolved, run, undefined, gitPaths);
  assert.equal(baseline.paths.some(path => path.includes("/function/")), false);
  assert.equal(baseline.recheck.verified, 0);
});

test("a symlinked scratch file is not accepted as verified output", async t => {
  const root = await scratchRoot(t);
  const outside = join(root, "outside.groovy");
  await writeFile(outside, "// outside the scratch\n");
  const { run } = runner({
    byName: (name) => ({ kind: "function", record_usage: 5, group_id: Number(groupId), status: "updated", name }),
    writeFile: false,
  });
  const linked = async (cwd, args) => {
    if (args[2] === "by-name") {
      const name = args[args.indexOf("--name") + 1];
      const file = join(cwd, dir, "function", name, `${name}.groovy`);
      await mkdir(dirname(file), { recursive: true });
      await symlink(outside, file);
      return { ok: true, stdout: JSON.stringify({ kind: "function", record_usage: 5, group_id: Number(groupId), status: "updated" }) };
    }
    return run(cwd, args);
  };
  const baseline = await loadNativeScopeBaseline(root, target, scope, resolved, linked, undefined, gitPaths);
  assert.equal(baseline.paths.some(path => path.includes("/function/")), false, "a symlink is not a verified file");
  assert.equal(baseline.recheck.failed, names.length);
});

test("a rejected Profile during the recheck stays fatal", async t => {
  const root = await scratchRoot(t);
  const rejecting = async (cwd, args) => {
    if (args[2] === "by-name") return { ok: false, stdout: "", authRejected: true };
    const { run } = runner({ bulkWritten: [] });
    return run(cwd, args);
  };
  await assert.rejects(loadNativeScopeBaseline(root, target, scope, resolved, rejecting, undefined, gitPaths), /rejected the Active Profile/);
});

test("automatic mode rechecks the same way per bucket", async t => {
  const root = await scratchRoot(t);
  const { run } = runner({ bulkWritten: [] });
  const buckets = [{ scope, paths: gitPaths }];
  const baseline = await loadNativeScopes(root, target, buckets, run);
  const observed = baseline.scopes[0];
  assert.equal(observed.state, "observed");
  assert.equal(observed.paths.includes(`${dir}/function/NbConstants/NbConstants.groovy`), true, "the bucket's own Git paths drive the recheck");
  assert.equal(observed.paths.includes(`${dir}/function/IdentifierHelperService/IdentifierHelperService.groovy`), true);
  assert.equal(observed.complete, false);
});

test("the preview passes this scope's Git paths to the baseline port and reports the merge", async () => {
  const drafts = new Map();
  const seen = [];
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => ({ provenance: { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", commit: "a".repeat(40), fetchedAt: "2026-11-30T00:00:00.000Z" }, paths: gitPaths }),
    catalog: async () => ({ modules: [{ code: scope.module, name: scope.module, moduleId }], groups: [{ module: scope.module, group: scope.group, name: scope.group, groupId }], conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: "2026-11-30T00:00:00.000Z" }),
    resolveScope: (catalog, selected) => resolveCatalogScope(catalog, selected),
    baseline: async (_workspace, _target, selected, resolution, sourcePaths) => {
      seen.push({ group: selected.group, sourcePaths });
      return { scope: selected, paths: [...gitPaths.filter(path => !path.includes("/function/")), ...gitPaths.filter(path => path.includes("/function/"))],
        complete: false, issue: "4 downloaded resources could not be attributed to a module",
        recheck: { checked: 3, verified: 3, failed: 0, overBudget: 0 }, observed: true };
    },
  });
  const saved = await service.saveDraft("w", 0, { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", scopes: [scope] });
  const preview = await service.prepare("w", saved.revision);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].sourcePaths, [...gitPaths].sort((left, right) => left.localeCompare(right)),
    "the baseline port receives this scope's Git paths from the same fetch");
  assert.deepEqual(preview.totals, { added: 0, deleted: 0, unconfirmed: 0 }, "seven previously false Git-only paths are now matched");
  assert.match(preview.diagnostics[0].reason, /verified by exact name/);
});

test("a recheck init failure keeps the bulk scope, reports unavailable, and claims no lookups", async t => {
  const root = await scratchRoot(t);
  const base = runner({ bulkWritten: [`${dir}/api/SomeAPI/SomeAPI.groovy`] });
  let inits = 0;
  const failingInit = async (cwd, args) => {
    if (args[1] === "init") {
      inits += 1;
      // The bulk loader's own init must succeed; only the recheck scratch fails.
      if (inits >= 2) return { ok: false, stdout: "" };
    }
    return base.run(cwd, args);
  };
  const baseline = await loadNativeScopeBaseline(root, target, scope, resolved, failingInit, undefined, gitPaths);
  assert.equal(inits, 2, "the bulk init ran, then the recheck init failed");
  // The original load survives untouched: its paths, its partial completeness and
  // its bulk diagnostic are the ones reported.
  assert.deepEqual(baseline.paths, [`${dir}/api/SomeAPI/SomeAPI.groovy`], "no recheck path is invented or dropped");
  assert.equal(baseline.complete, false, "the bulk receipt still decides completeness");
  assert.match(baseline.issue, /4 downloaded resources could not be attributed to a module/);
  assert.match(baseline.issue, /exact-name recheck unavailable/, "the scoped reason says the recheck did not run");
  assert.deepEqual(baseline.recheck, { checked: 0, verified: 0, failed: 0, overBudget: 0 }, "an init failure claims no attempts");
  assert.equal(base.calls.filter(args => args[2] === "by-name").length, 0, "no lookup was attempted");
});

test("automatic mode degrades the same way when its recheck init fails", async t => {
  const root = await scratchRoot(t);
  const base = runner({ bulkWritten: [`${dir}/api/SomeAPI/SomeAPI.groovy`] });
  let inits = 0;
  const failingInit = async (cwd, args) => {
    // `init --list-groups` is the catalog read, not a scope scratch init.
    if (args[1] === "init" && !args.includes("--list-groups")) {
      inits += 1;
      // Same shape as the explicit case: the bucket's bulk init succeeds, the
      // recheck scratch init is the one that fails.
      if (inits >= 2) return { ok: false, stdout: "" };
    }
    return base.run(cwd, args);
  };
  const baseline = await loadNativeScopes(root, target, [{ scope, paths: gitPaths }], failingInit);
  const observed = baseline.scopes[0];
  assert.equal(observed.state, "observed", "a failed recheck does not block the bucket");
  assert.deepEqual(observed.paths, [`${dir}/api/SomeAPI/SomeAPI.groovy`]);
  assert.equal(observed.complete, false);
  assert.match(observed.issue, /exact-name recheck unavailable/);
});

test("a rejected Profile or a cancelled request during the recheck init still interrupts", async t => {
  const root = await scratchRoot(t);
  const base = runner({ bulkWritten: [] });
  let inits = 0;
  const rejectingInit = async (cwd, args) => {
    if (args[1] === "init") {
      inits += 1;
      if (inits >= 2) return { ok: false, stdout: "", authRejected: true };
    }
    return base.run(cwd, args);
  };
  await assert.rejects(loadNativeScopeBaseline(root, target, scope, resolved, rejectingInit, undefined, gitPaths), /rejected the Active Profile/);

  const aborting = async (cwd, args) => {
    if (args[1] === "init" && inits >= 1) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return base.run(cwd, args);
  };
  const controller = new AbortController();
  const abortedRun = async (cwd, args) => {
    const result = await aborting(cwd, args);
    if (args[1] === "init") controller.abort();
    return result;
  };
  await assert.rejects(loadNativeScopeBaseline(root, target, scope, resolved, abortedRun, controller.signal, gitPaths));
});
