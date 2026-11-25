import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { classifyGitFailure, discoverRepositories, listBranches, prepareGitTree, repositoryAddress } from "../src/release/git.ts";
import { loadFixtureBaseline, loadLiveBaseline } from "../src/release/baseline.ts";
import { assetDetail, decidePlan, fingerprint, makePlan, pagePlan } from "../src/release/plan.ts";
import { ReleasePreviewService } from "../src/release/service.ts";

const scope = { recordUsage: "Business", module: "Core", group: "Eligible" };
const targetA = { profile: "fixture:a", revision: 1, environment: "test-a", gateway: "gateway-a", tenant: "tenant-a" };
const targetB = { profile: "fixture:b", revision: 2, environment: "test-b", gateway: "gateway-b", tenant: "tenant-b" };
const pin = "a".repeat(40);
const repository = "https://source.example/workbench.git";
const asset = (name, contents = "source\n", fields = {}) => ({ ...scope, kind: "function", name, files: { "main.groovy": contents }, ...fields });
const backed = (item, version = "v3") => ({ ...item, id: `remote-${item.name}`, version });
const snapshot = assets => ({ scope, commit: pin, digest: fingerprint(assets), assets });
const envelope = assets => ({ contract: "workbench-release-fixture/v1", scope, target: targetA, complete: true, nextCursor: null, failed: 0, skipped: 0, total: assets.length, assets });

async function scratch(t) {
  const path = await mkdtemp(join(tmpdir(), "workbench-release-tests-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function serviceFixture() {
  const drafts = new Map();
  const selections = new Map();
  let loads = 0;
  let load = () => ({ scope, assets: [backed(asset("fixture"))] });
  const ports = {
    workspace: async id => ["alpha", "beta", "ordinary"].includes(id) ? { id, canonicalPath: `workspaces/${id}`, detectedIcomposer: id !== "ordinary" } : null,
    target: async id => selections.get(id) ?? null,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    source: async () => snapshot([asset("fixture")]),
    baseline: async (_workspace, target) => { loads++; return load(target); },
  };
  const fields = { repository, branch: "main", subdirectory: "composer", scope };
  return { ports, selections, fields, service: new ReleasePreviewService(ports), loads: () => loads, respond: handler => { load = handler; } };
}

test("A1 host eligibility, restored draft, and workspace isolation", async () => {
  const { service, ports, fields } = serviceFixture();
  for (const id of ["", "missing", "ordinary"]) {
    assert.deepEqual(await service.context(id), { eligible: false });
    await assert.rejects(service.saveDraft(id, 0, fields), /workspace is unavailable/);
  }
  const saved = await service.saveDraft("alpha", 0, fields);
  assert.equal(saved.revision, 1);
  const restored = new ReleasePreviewService(ports);
  assert.deepEqual((await restored.context("alpha")).draft, saved);
  assert.equal((await restored.context("beta")).draft.revision, 0);
  await assert.rejects(restored.saveDraft("alpha", 1, { ...fields, repository: "https://user:fixture-secret@source.example/workbench.git" }), error => !error.message.includes("fixture-secret"));
  assert.deepEqual((await restored.context("alpha")).draft, saved);
});

test("A2 missing Profile preserves Git draft and in-flight results are stale after identity changes", async () => {
  const fixture = serviceFixture();
  const { service, selections, fields } = fixture;
  const { revision } = await service.saveDraft("alpha", 0, fields);
  await assert.rejects(service.prepare("alpha", revision), /Profile Picker/);
  selections.set("alpha", { ...targetA, tenant: "" });
  await assert.rejects(service.prepare("alpha", revision), /Profile Picker/);
  assert.equal(fixture.loads(), 0);
  assert.equal((await service.context("alpha")).draft.repository, repository);
  const entered = deferred();
  const inventory = deferred();
  fixture.respond(target => { entered.resolve(target); return inventory.promise; });
  selections.set("alpha", targetA);
  const old = service.prepare("alpha", revision);
  assert.deepEqual(await entered.promise, targetA);
  selections.set("alpha", targetB);
  inventory.resolve({ scope, assets: [] });
  await assert.rejects(old, /stale/);
  fixture.respond(() => ({ scope, assets: [backed(asset("fixture"))] }));
  const preview = await service.prepare("alpha", revision);
  assert.deepEqual(preview.target, targetB);
  assert.equal((await service.page("alpha", preview.id, {})).totals.unchanged, 1);
  await assert.rejects(service.page("beta", preview.id, {}), /stale/);
  const request = { id: preview.id, revision, target: targetB, digest: preview.digest, decision: "confirm" };
  assert.equal((await service.decide("alpha", request)).status, "execution-unavailable");
  assert.equal((await service.decide("alpha", { ...request, decision: "reject" })).status, "rejected");
  assert.equal((await service.context("alpha")).preview, null);
  const newPreview = await service.prepare("alpha", revision);
  selections.set("alpha", targetA);
  assert.equal((await service.context("alpha")).preview, null);
  await assert.rejects(service.page("alpha", newPreview.id, {}), /stale/);
});

test("B1 Git adapter selects remotes and reads immutable objects in a scratch directory", async t => {
  const root = await scratch(t);
  const workspace = join(root, "working");
  const cwd = join(workspace, "composer");
  let names = ["origin"];
  let branch = pin;
  let fetched;
  let invalidTree = false;
  const git = async (dir, args) => {
    const yes = stdout => ({ code: 0, stdout });
    const no = () => ({ code: 1, stdout: "fixture-secret should never escape" });
    switch (args[0]) {
      case "rev-parse": return args.includes("--show-toplevel") ? (names === null ? { ...no(), diagnostic: "not-worktree" } : yes(workspace)) : yes(fetched);
      case "remote": return args.length === 1 ? yes(names.join("\n")) : yes(args.at(-1) === "origin" ? repository : "https://user:fixture-secret@source.example/private.git");
      case "ls-remote": {
        assert.deepEqual(args, ["ls-remote", "--symref", "--", repository, "HEAD", "refs/heads/*"]);
        return yes(`ref: refs/heads/main\tHEAD\n${branch}\trefs/heads/main\n`);
      }
      case "init": assert.deepEqual(await readdir(dir), []); return yes("");
      case "check-ref-format": return args[1].includes("..") ? no() : yes("");
      case "fetch": assert.notEqual(dir, cwd); assert.equal(args.at(-2), repository); fetched = branch; branch = "b".repeat(40); return yes("");
      case "ls-tree": return !invalidTree && args.at(-1) === `${fetched}:composer` ? yes(`100644 blob ${"c".repeat(40)}\tmain.groovy\0`) : no();
      case "cat-file": return yes("pinned content\n");
      default: throw new Error("Unexpected command");
    }
  };
  assert.equal((await discoverRepositories(git, cwd)).defaultRemote, "origin");
  names.push("private");
  const multi = await discoverRepositories(git, cwd);
  assert.equal(multi.defaultRemote, "origin");
  assert.equal(multi.state, "configured");
  assert.equal(multi.subdirectory, "composer");
  assert.deepEqual(multi.repositories, [{ name: "origin", address: repository }, { name: "private", address: null }]);
  names = [];
  assert.deepEqual((await discoverRepositories(git, cwd)).repositories, []);
  names = null;
  assert.deepEqual((await discoverRepositories(git, cwd)).repositories, []);
  assert.equal((await discoverRepositories(git, cwd)).state, "unlinked");
  assert.deepEqual(await listBranches(git, cwd, repository), { state: "connected", branches: ["main"], defaultBranch: "main" });
  assert.equal(repositoryAddress("ext::fixture"), null);
  const tree = await prepareGitTree(git, root, { repository, branch: "main", subdirectory: "composer" });
  assert.equal(tree.commit, pin);
  assert.notEqual(tree.commit, branch);
  assert.equal(tree.digest, fingerprint({ "main.groovy": "pinned content\n" }));
  await assert.rejects(prepareGitTree(git, root, { repository, branch: "a..b", subdirectory: "composer" }), /^Error: Invalid Git branch$/);
  await assert.rejects(prepareGitTree(git, root, { repository, branch: "main", subdirectory: "../composer" }), /subdirectory/);
  invalidTree = true;
  await assert.rejects(prepareGitTree(git, root, { repository, branch: "main", subdirectory: "missing" }), /^Error: Git source subdirectory is missing or invalid$/);
  assert.deepEqual(await readdir(root), []);
  t.diagnostic(`fixture pin ${tree.commit}, ${tree.digest}`);
});

test("Release discovery separates unavailable Git and unsupported configured remotes from manual URL entry", async () => {
  const cwd = resolve("project");
  for (const [diagnostic, state] of [["missing", "missing"], ["not-worktree", "unlinked"], [undefined, "unavailable"]]) {
    const info = await discoverRepositories(async () => ({ code: 1, stdout: "", diagnostic }), cwd);
    assert.equal(info.state, state);
  }
  const discover = names => discoverRepositories(async (_cwd, args) => ({ code: 0, stdout:
    args[0] === "rev-parse" ? cwd : args.length === 1 ? names.join("\n") : args.at(-1) === "legacy" ? "file:///local.git" : repository,
  }), cwd);
  assert.equal((await discover([])).state, "unlinked");
  const legacy = await discover(["legacy"]);
  assert.equal(legacy.state, "configured");
  assert.deepEqual(legacy.repositories, [{ name: "legacy", address: null }]);
  assert.equal(legacy.defaultRemote, null);
  assert.equal((await discover(["primary", "mirror"])).defaultRemote, null);
  assert.equal((await discover(["primary", "legacy"])).defaultRemote, "primary");
  assert.equal((await discover(["unsafe name"])).state, "unavailable");
});

test("Release branch checks classify private authentication, retry and reject unsafe addresses before Git", async () => {
  const cwd = resolve("project");
  let calls = 0;
  let stderr = "fatal: could not read Username for 'https://source.example': terminal prompts disabled";
  const git = async (_cwd, args) => {
    calls++;
    return stderr ? { code: 128, stdout: "fixture-marker", diagnostic: classifyGitFailure(stderr, args[0]) }
      : { code: 0, stdout: `ref: refs/heads/missing\tHEAD\n${pin}\trefs/heads/z\n${pin}\trefs/heads/a\n` };
  };
  for (const input of ["ext::program", "--upload-pack=malicious", "https://name:fixture-marker@host/x", "https://host/x?token=fixture-marker",
    "https://host/x%0A", "https://host/x$(command)", "https://host/x\"", "https://host/x&program", "file:///repo", "http://host/repo"]) {
    assert.deepEqual(await listBranches(git, cwd, input), { state: "unsupported" });
  }
  assert.equal(calls, 0);
  assert.deepEqual(await listBranches(git, cwd, repository), { state: "auth-required", transport: "https",
    command: `git ls-remote --symref -- "${repository}" HEAD "refs/heads/*"` });
  for (const ordinary of ["fatal: Could not resolve host: source.example", "remote: Repository not found.",
    "fatal: unable to access 'https://source.example/': The requested URL returned error: 403", "fatal: Host key verification failed."]) {
    stderr = ordinary;
    assert.deepEqual(await listBranches(git, cwd, repository), { state: "failed" });
  }
  stderr = "git@source.example: Permission denied (publickey).";
  assert.equal((await listBranches(git, cwd, "ssh://git@source.example/repo")).transport, "ssh");
  stderr = "";
  assert.deepEqual(await listBranches(git, cwd, repository), { state: "connected", branches: ["a", "z"], defaultBranch: null });
});

test("B2 fixture reload uses explicit Profile and isolated cwd, accepting only complete scoped inventories", async t => {
  const root = await scratch(t);
  const inventory = envelope([backed(asset("fixture"))]);
  const adapt = (value, exitCode = 0) => async ({ args, cwd }) => {
    assert.deepEqual(args, ["icomposer", "reload", "all", "--profile", "fixture:a", "--json"]);
    assert.notEqual(cwd, root);
    assert.deepEqual(await readdir(cwd), []);
    return { exitCode, stdout: JSON.stringify(value) };
  };
  assert.equal((await loadFixtureBaseline(root, targetA, scope, adapt(inventory))).assets[0].id, "remote-fixture");
  for (const value of [
    { ...inventory, complete: false }, { ...inventory, failed: 1 }, { ...inventory, skipped: 1 },
    { ...inventory, nextCursor: "more" }, { ...inventory, nextCursor: undefined }, { ...inventory, total: 2 },
    { ...inventory, scope: { ...scope, group: "" } }, { ...inventory, target: targetB },
    { ...inventory, assets: [backed(asset("out", "out", { group: "Unmanaged" }))] },
  ]) await assert.rejects(loadFixtureBaseline(root, targetA, scope, adapt(value)), /incomplete/);
  await assert.rejects(loadFixtureBaseline(root, targetA, scope, adapt(inventory, 1)), /incomplete/);
  await assert.rejects(loadLiveBaseline(), /contract is verified/);
  assert.deepEqual(await readdir(root), []);
});

test("C1 scoped comparison, target metadata, Swagger normalization, paging and digest-bound decisions", t => {
  const models = (swagger, groovy) => asset("model", "", { kind: "model", files: { "schema.json": swagger, "generated.groovy": groovy } });
  const sources = [asset("added"), asset("changed"), asset("same", "same\r\n"), asset("bad", "", { files: {} }),
    asset("duplicate"), asset("duplicate"), models('{"swagger":"2.0","a":1}', "source"),
    ...Array.from({ length: 103 }, (_, index) => asset(`paged-${index}`))];
  const environments = [backed(asset("changed", "old")), backed(asset("same", "same\n")), backed(asset("delete")),
    backed(models('{"a":1,"swagger":"2.0"}', "generated")), backed(asset("outside", "", { group: "Unmanaged" }))];
  const input = { workspace: "alpha", revision: 1, target: targetA, scope, snapshot: snapshot(sources), baseline: { scope, assets: environments } };
  const plan = makePlan(input);
  assert.deepEqual(plan.totals, { added: 104, changed: 1, deleted: 1, unchanged: 2, blocked: 2 });
  assert.equal(plan.rows.find(row => row.identity.name === "added").reason, "create-contract-unavailable");
  const changed = plan.rows.find(row => row.identity.name === "changed");
  assert.equal(changed.environment.version, "v3");
  assert.deepEqual(assetDetail(plan, changed.key).before, { "main.groovy": "old" });
  assert.deepEqual(assetDetail(plan, changed.key).after, { "main.groovy": "source\n" });
  const page = pagePlan(plan, { name: "paged-", limit: 100 });
  assert.equal(page.items.length, 100);
  assert.equal(page.next, 100);
  assert.equal(pagePlan(plan, { name: "paged-", limit: 100, offset: 100 }).items.length, 3);
  assert.deepEqual(page.totals, plan.totals);
  assert.equal(makePlan({ ...input, baseline: { scope, assets: [...environments].reverse() } }).digest, plan.digest);
  assert.notEqual(makePlan({ ...input, target: targetB }).digest, plan.digest);
  assert.notEqual(makePlan({ ...input, baseline: { scope, assets: environments.map(item => ({ ...item, version: "v4" })) } }).digest, plan.digest);
  const request = { workspace: "alpha", revision: 1, target: targetA, id: plan.id, digest: plan.digest, decision: "confirm" };
  assert.equal(decidePlan(plan, { ...request, target: targetB }).status, "stale-plan");
  assert.equal(decidePlan(plan, { ...request, digest: "wrong" }).status, "stale-plan");
  assert.equal(decidePlan(plan, { ...request, decision: "reject" }).status, "rejected");
  assert.equal(decidePlan(plan, request).status, "execution-unavailable");
  assert.equal(plan.canExecute, false);
  t.diagnostic(JSON.stringify(plan.totals));
});
