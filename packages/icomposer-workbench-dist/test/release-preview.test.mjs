/**
 * MBR-20261125 dev-2: the Release preview service compares path membership of a
 * fresh fetch against a scoped environment download. These tests keep the
 * established workspace isolation, staleness, target and Git behaviours, on the
 * path-only ports.
 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { classifyGitFailure, discoverRepositories, fetchGitTree, listBranches, repositoryAddress } from "../src/release/git.ts";
import { decidePathPlan, fingerprint, makePathPlan, pagePathPlan } from "../src/release/plan.ts";
import { ReleasePreviewService } from "../src/release/service.ts";

const scope = { recordUsage: "Tenant", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" };
const targetA = { profile: "ptdev:gbsbaselineptdev", revision: 1, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselineptdev" };
const targetB = { profile: "fixture:b", revision: 2, environment: "test-b", gateway: "gateway-b", tenant: "tenant-b" };
const pin = "a".repeat(40);
const repository = "https://github.com/akirajoey/icomposer-source.git";
const pathOf = name => `src/dev/Tenant/STD_BASE_BUSINESS/function/${name}/${name}.groovy`;
const provenance = (commit = pin) => ({ repository, branch: "main", subdirectory: "", commit, fetchedAt: "2026-11-26T00:00:00.000Z" });
const source = paths => ({ provenance: provenance(), paths });
const baseline = (paths, complete = true, issue) => ({ scope, paths, complete, ...(issue ? { issue } : {}), observed: true });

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
  let fetches = 0;
  let load = () => baseline([]);
  let fetch = () => source([pathOf("fixture")]);
  const catalog = {
    modules: [{ code: scope.module, name: scope.module }],
    groups: [{ module: scope.module, group: scope.group, name: scope.group }],
    environment: targetA.environment, tenant: targetA.tenant, observedAt: "2026-11-26T00:00:00.000Z",
  };
  const ports = {
    workspace: async id => ["alpha", "beta", "ordinary"].includes(id) ? { id, canonicalPath: `workspaces/${id}`, detectedIcomposer: id !== "ordinary" } : null,
    target: async id => selections.get(id) ?? null,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => { fetches++; return fetch(); },
    catalog: async () => catalog,
    resolveScope: (value, selected) => value.groups.some(group => group.module === selected.module && group.group === selected.group)
      ? { ok: true, moduleId: "20", groupId: "731703139" } : { ok: false, reason: "unknown-group" },
    baseline: async () => { loads++; return load(); },
  };
  const fields = { repository, branch: "main", subdirectory: "", scopes: [scope] };
  return {
    ports, selections, fields, service: new ReleasePreviewService(ports),
    loads: () => loads, fetches: () => fetches,
    respond: handler => { load = handler; },
    fetchWith: handler => { fetch = handler; },
  };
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
  fixture.fetchWith(async () => { entered.resolve(targetA); return source([pathOf("fixture")]); });
  selections.set("alpha", targetA);
  const stale = service.prepare("alpha", revision);
  // The identity changes while the fetch is in flight, so the result is dropped.
  await entered.promise;
  selections.set("alpha", targetB);
  await assert.rejects(stale, /stale/);
  fixture.respond(() => baseline([pathOf("gone")]));
  const preview = await service.prepare("alpha", revision);
  assert.deepEqual(preview.target, targetB);
  assert.deepEqual(preview.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  const page = await service.page("alpha", preview.id, {});
  assert.deepEqual(page.items.map(item => item.category), ["added", "deleted"]);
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

test("A3 every prepare fetches again and reports the new commit and its paths", async () => {
  const fixture = serviceFixture();
  const { service, selections, fields } = fixture;
  selections.set("alpha", targetA);
  const { revision } = await service.saveDraft("alpha", 0, fields);
  fixture.fetchWith(() => source([pathOf("Echo")]));
  const first = await service.prepare("alpha", revision);
  assert.equal(first.source.commit, pin);
  assert.equal(fixture.fetches(), 1);
  fixture.fetchWith(() => ({ scope, provenance: provenance("b".repeat(40)), paths: [pathOf("Echo"), pathOf("Added")] }));
  fixture.respond(() => baseline([pathOf("Echo"), pathOf("Gone")]));
  const second = await service.prepare("alpha", revision);
  assert.equal(fixture.fetches(), 2, "a second Generate diff fetches again");
  assert.equal(second.source.commit, "b".repeat(40), "the result carries this fetch's commit");
  assert.deepEqual(second.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.deepEqual(pagePathPlan({ rows: [], totals: second.totals, diagnostics: [] }, {}).totals, { added: 1, deleted: 1, unconfirmed: 0 });
});

test("A4 an incomplete environment read yields additions plus an inspectable reason", async () => {
  const fixture = serviceFixture();
  const { service, selections, fields } = fixture;
  selections.set("alpha", targetA);
  const { revision } = await service.saveDraft("alpha", 0, fields);
  fixture.fetchWith(() => source([pathOf("New")]));
  fixture.respond(() => baseline([pathOf("Old")], false, "a scoped download entry could not be read"));
  const preview = await service.prepare("alpha", revision);
  assert.deepEqual(preview.totals, { added: 0, deleted: 1, unconfirmed: 1 });
  assert.equal(preview.diagnostics.length, 1);
  assert.match(preview.diagnostics[0].reason, /environment-incomplete.*unconfirmed additions/);
});

test("B1 Git discovery selects remotes and reads only the selected branch's paths", async t => {
  const root = await scratch(t);
  const workspace = join(root, "working");
  const cwd = join(workspace, "composer");
  let names = ["origin"];
  let branch = pin;
  let fetched;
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
      case "ls-tree": return yes(`${"c".repeat(40)}${"\0"}composer/${pathOf("Echo")}\0composer/src/dev/Tenant/STD_BASE_BUSINESS/api/Alpha/main.groovy\0`);
      case "cat-file": throw new Error("the path-only fetch must never read a blob");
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
  const tree = await fetchGitTree(git, root, { repository, branch: "main", subdirectory: "composer" });
  assert.equal(tree.commit, pin);
  assert.notEqual(tree.commit, branch, "the pinned commit is this fetch's, not a later ref read");
  assert.deepEqual(tree.paths, [pathOf("Echo"), "src/dev/Tenant/STD_BASE_BUSINESS/api/Alpha/main.groovy"]);
  assert.match(tree.fetchedAt, /^\d{4}-\d{2}-\d{2}T/);
  await assert.rejects(fetchGitTree(git, root, { repository, branch: "a..b", subdirectory: "composer" }), /^Error: Invalid Git branch$/);
  await assert.rejects(fetchGitTree(git, root, { repository, branch: "main", subdirectory: "../composer" }), /subdirectory/);
  const truncated = async (_dir, args) => args[0] === "ls-tree" ? { code: 0, stdout: `${"c".repeat(40)}\0composer/${pathOf("Echo")}` } : git(_dir, args);
  await assert.rejects(fetchGitTree(truncated, root, { repository, branch: "main", subdirectory: "composer" }), /truncated/);
  const lossy = async (_dir, args) => args[0] === "ls-tree" ? { code: 0, stdout: "", diagnostic: "unavailable" } : git(_dir, args);
  await assert.rejects(fetchGitTree(lossy, root, { repository, branch: "main", subdirectory: "composer" }), /Cannot list Git tree paths/);
  assert.deepEqual(await readdir(root), []);
  t.diagnostic(`fixture pin ${tree.commit}`);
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

test("C1 path plan totals, scope attestation and digest-bound decisions", () => {
  const input = { workspace: "alpha", revision: 1, target: targetA, scope, provenance: provenance(),
    source: [pathOf("Added"), pathOf("Shared")], baseline: baseline([pathOf("Shared"), pathOf("Deleted")]) };
  const plan = makePathPlan(input);
  assert.deepEqual(plan.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.equal(plan.canExecute, false);
  assert.equal(plan.observed, true);
  assert.equal(plan.source.commit, pin);
  assert.equal(plan.source.repository, repository);
  assert.equal(plan.source.branch, "main");
  assert.throws(() => makePathPlan({ ...input, scope: { ...scope, module: "" } }), /same explicit scope|explicit scope/);
  assert.throws(() => makePathPlan({ ...input, provenance: provenance("not-a-sha") }), /Invalid pinned Git commit/);
  const request = { workspace: "alpha", revision: 1, target: targetA, id: plan.id, digest: plan.digest, decision: "confirm" };
  assert.equal(decidePathPlan(plan, { ...request, target: targetB }).status, "stale-plan");
  assert.equal(decidePathPlan(plan, { ...request, digest: "wrong" }).status, "stale-plan");
  assert.equal(decidePathPlan(plan, { ...request, decision: "reject" }).status, "rejected");
  assert.equal(decidePathPlan(plan, request).status, "execution-unavailable");
  assert.equal(fingerprint(plan.rows), fingerprint(plan.rows));
});
