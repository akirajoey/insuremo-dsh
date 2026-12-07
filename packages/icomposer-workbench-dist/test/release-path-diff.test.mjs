/**
 * MBR-20261125 dev-2: the Release diff is path membership only.
 *
 * - Git-only path => added, environment-only path => deleted.
 * - The same relative path is omitted whatever the contents are.
 * - Every Generate diff fetches again: the reported SHA is that fetch's, never
 *   a cached ref, a previous result, or the working tree HEAD.
 * - No blob is ever opened (no `cat-file`), and an incomplete environment read
 *   can never prove that a path is absent.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fetchGitTree } from "../src/release/git.ts";
import { attestedPaths, comparePaths, makePathPlan, pagePathPlan } from "../src/release/plan.ts";
import { parseCodePath } from "../src/release/paths.ts";
import { releaseSourcePath, sourceForScope } from "../src/release/snapshot.ts";
import { enumerateSourcePathScopes, sourcePathAuto } from "../src/release/auto-scope.ts";

const address = "https://fixture.example/project.git";
const scope = { recordUsage: "Tenant", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" };
const target = { profile: "ptdev:gbsbaselineptdev", revision: 1, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselineptdev" };
const api = `${"a"}`.length ? "src/dev/Tenant/STD_BASE_BUSINESS/api" : "";
const fn = "src/dev/Tenant/STD_BASE_BUSINESS/function";
const provenance = (commit, fetchedAt = "2026-11-26T00:00:00.000Z") => ({ repository: address, branch: "main", commit, subdirectory: "", fetchedAt });

async function scratch(t) {
  const path = await mkdtemp(join(tmpdir(), "release-path-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

function run(args, cwd, env = {}) {
  return execFileSync("git", args, {
    cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", ...env },
  });
}

/** A real Git port that records argv, so the test can prove which commands ran. */
function port(bare, calls) {
  return async (cwd, args) => {
    calls.push(args.join(" "));
    const adapted = args.map(value => (value === address ? bare : value));
    try {
      return { code: 0, stdout: run(adapted, cwd) };
    } catch (error) {
      return { code: typeof error.status === "number" ? error.status : 1, stdout: "", ...(error.status === 128 ? { diagnostic: "unavailable" } : {}) };
    }
  };
}

/** A throwaway remote whose next commit is written by `commit()`. */
async function remote(t) {
  const root = await scratch(t);
  const bare = join(root, "remote.git");
  const work = join(root, "work");
  run(["init", "--bare", "-q", bare], root);
  run(["init", "-q", work], root);
  run(["config", "user.email", "fixture@example.invalid"], work);
  run(["config", "user.name", "Fixture"], work);
  run(["symbolic-ref", "HEAD", "refs/heads/main"], work);
  const commit = async (files) => {
    for (const [path, text] of Object.entries(files)) {
      const full = join(work, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, text);
    }
    run(["add", "-A"], work);
    run(["commit", "-q", "-m", "fixture"], work);
    run(["push", "-q", "--force", bare, "HEAD:refs/heads/main"], work);
    return run(["rev-parse", "HEAD"], work).trim();
  };
  return { root, bare, work, commit };
}

test("every Generate diff fetches the branch again and reports that fetch's commit", async t => {
  const fixture = await remote(t);
  const first = await fixture.commit({
    [`${api}/Only/main.groovy`]: "one\n",
    [`${fn}/Echo/Echo.groovy`]: "echo\n",
  });
  const calls = [];
  const tree = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "" });
  assert.equal(tree.commit, first);
  assert.deepEqual(tree.paths, [`${api}/Only/main.groovy`, `${fn}/Echo/Echo.groovy`]);
  assert.match(tree.fetchedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(calls.filter(line => line.startsWith("fetch")).length, 1);
  assert.equal(calls.some(line => line.startsWith("cat-file")), false, "no blob is read");

  const second = await fixture.commit({ [`${api}/Added/main.groovy`]: "added\n" });
  run(["rm", "-q", `${api}/Only/main.groovy`], fixture.work);
  run(["commit", "-q", "-am", "drop"], fixture.work);
  run(["push", "-q", "--force", fixture.bare, "HEAD:refs/heads/main"], fixture.work);
  const latest = run(["rev-parse", "HEAD"], fixture.work).trim();
  assert.notEqual(latest, second, "the fixture moved past the previous tip");

  const again = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "" });
  assert.equal(again.commit, latest, "the second preview reports the newly fetched commit");
  assert.notEqual(again.commit, tree.commit);
  assert.deepEqual(again.paths, [`${api}/Added/main.groovy`, `${fn}/Echo/Echo.groovy`], "deleted paths disappear from the set");
  assert.equal(calls.filter(line => line.startsWith("fetch")).length, 2, "one fetch per preview");
  assert.equal(calls.some(line => line.startsWith("cat-file")), false);
});

test("the fetched tree ignores the local worktree HEAD and uncommitted files", async t => {
  const fixture = await remote(t);
  await fixture.commit({ [`${fn}/Echo/Echo.groovy`]: "echo\n" });
  // A local file that exists only in the working tree, never in the pushed commit.
  await mkdir(join(fixture.work, `${api}/LocalOnly`), { recursive: true });
  await writeFile(join(fixture.work, `${api}/LocalOnly/main.groovy`), "local\n");
  const calls = [];
  const tree = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "" });
  assert.equal(tree.paths.some(path => path.includes("LocalOnly")), false);
  assert.deepEqual(tree.paths, [`${fn}/Echo/Echo.groovy`]);
});

test("path membership: Git-only is added, environment-only is deleted, a shared path is omitted", () => {
  const source = [`${api}/Shared/main.groovy`, `${api}/GitOnly/main.groovy`];
  const baseline = {
    scope, observed: true, complete: true,
    paths: [`${api}/Shared/main.groovy`, `${api}/EnvOnly/main.groovy`],
  };
  const plan = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)), source, baseline });
  assert.deepEqual(plan.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.deepEqual(plan.rows.map(row => [row.category, row.path]), [
    ["deleted", `${api}/EnvOnly/main.groovy`],
    ["added", `${api}/GitOnly/main.groovy`],
  ]);
  // The shared path is absent from the rows even though both sides could have
  // different bodies: contents never enter the comparison.
  assert.equal(plan.rows.some(row => row.path === `${api}/Shared/main.groovy`), false);
  assert.equal(JSON.stringify(plan).includes("main.groovy\n"), false);
  assert.equal(plan.canExecute, false);
  assert.deepEqual(plan.diagnostics, []);

  const renamed = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)),
    source: [`${api}/New/main.groovy`], baseline: { scope, observed: true, complete: true, paths: [`${api}/Old/main.groovy`] } });
  assert.deepEqual(renamed.rows.map(row => row.category), ["added", "deleted"], "a rename is one delete plus one add");
});

test("a partial environment read hides additions but still proves deletions", () => {
  // Git tree complete; PTDEV read partial. The Git-only candidate may already
  // exist in the environment, so it is NOT a confirmed addition; the PTDEV-only
  // path is a confirmed deletion because Git absence is complete.
  const plan = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)),
    source: [`${api}/GitOnly/main.groovy`, `${api}/Shared/main.groovy`],
    baseline: { scope, observed: true, complete: false, issue: "4 downloaded resources could not be attributed to a module",
      paths: [`${api}/Shared/main.groovy`, `${api}/EnvOnly/main.groovy`] } });
  assert.deepEqual(plan.totals, { added: 0, deleted: 1, unconfirmed: 1 });
  assert.deepEqual(plan.rows.map(row => [row.category, row.path]), [
    ["deleted", `${api}/EnvOnly/main.groovy`],
    ["unconfirmed", `${api}/GitOnly/main.groovy`],
  ]);
  assert.equal(plan.diagnostics.length, 1);
  assert.match(plan.diagnostics[0].reason, /environment-incomplete.*1 Git-only path\(s\) are unconfirmed additions/);
  assert.doesNotMatch(plan.diagnostics[0].reason, /deletions are unproven/);
  // The unconfirmed addition is filterable on its own.
  assert.equal(pagePathPlan(plan, { category: "unconfirmed" }).matched, 1);
  assert.equal(pagePathPlan(plan, { category: "added" }).matched, 0);
  assert.equal(pagePathPlan(plan, { category: "deleted" }).matched, 1);

  // The mirror case: complete Git plus complete environment keeps both directions proven.
  const complete = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)),
    source: [`${api}/GitOnly/main.groovy`], baseline: { scope, observed: true, complete: true, paths: [`${api}/EnvOnly/main.groovy`] } });
  assert.deepEqual(complete.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.deepEqual(complete.diagnostics, []);
  assert.equal(pagePathPlan(complete, { category: "added" }).matched, 1);
});

test("the digest covers the path sets and the fetched commit, not file contents", () => {
  const base = { workspace: "w", revision: 1, target, scope, source: [`${api}/A/main.groovy`],
    baseline: { scope, observed: true, complete: true, paths: [] } };
  const one = makePathPlan({ ...base, provenance: provenance("a".repeat(40)) });
  const same = makePathPlan({ ...base, provenance: provenance("a".repeat(40)) });
  const otherCommit = makePathPlan({ ...base, provenance: provenance("b".repeat(40)) });
  const otherPaths = makePathPlan({ ...base, source: [`${api}/B/main.groovy`], provenance: provenance("a".repeat(40)) });
  assert.equal(one.digest, same.digest);
  assert.notEqual(one.digest, otherCommit.digest);
  assert.notEqual(one.digest, otherPaths.digest);
});

test("paging filters by category and prefix over the added/deleted rows", () => {
  const source = Array.from({ length: 120 }, (_, index) => `${api}/A${index}/main.groovy`);
  const plan = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)), source,
    baseline: { scope, observed: true, complete: true, paths: [`${fn}/Gone/Gone.groovy`] } });
  const first = pagePathPlan(plan, { offset: 0, limit: 100 });
  assert.equal(first.items.length, 100);
  assert.equal(first.next, 100);
  assert.equal(pagePathPlan(plan, { offset: 100, limit: 100 }).items.length, 21);
  assert.equal(pagePathPlan(plan, { category: "deleted" }).matched, 1);
  assert.equal(pagePathPlan(plan, { category: "added" }).matched, 120);
  assert.equal(pagePathPlan(plan, { prefix: `${fn}/` }).matched, 1);
  assert.throws(() => pagePathPlan(plan, { limit: 0 }), /Invalid page/);
  assert.throws(() => pagePathPlan(plan, { limit: 201 }), /Invalid page/);
});

test("source and automatic scope read the same fetched tree as one path set", async t => {
  const fixture = await remote(t);
  await fixture.commit({
    [`${api}/Alpha/main.groovy`]: "alpha\n",
    [`${fn}/Beta/Beta.groovy`]: "beta\n",
    "src/dev/Platform/AI_Agent_Mgt/api/Gamma/Gamma.groovy": "gamma\n",
    "src/dev/Tenant/STD_BASE_BUSINESS/batch/Nightly/Nightly.groovy": "out of scope\n",
  });
  const calls = [];
  const tree = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "" });
  const single = sourceForScope(tree, scope);
  assert.deepEqual(single.paths, [`${api}/Alpha/main.groovy`, `${fn}/Beta/Beta.groovy`]);
  assert.equal(single.provenance.commit, tree.commit);
  assert.equal(releaseSourcePath(scope, `${api}/Alpha/main.groovy`), true);
  assert.equal(releaseSourcePath(scope, "src/dev/Platform/AI_Agent_Mgt/api/Gamma/Gamma.groovy"), false);

  const auto = sourcePathAuto(tree);
  assert.deepEqual(auto.buckets.map(bucket => `${bucket.scope.recordUsage}/${bucket.scope.group}`),
    ["Platform/AI_Agent_Mgt", "Tenant/STD_BASE_BUSINESS"]);
  assert.equal(auto.buckets.some(bucket => bucket.paths.some(path => path.includes("/batch/"))), false, "batch paths stay out of scope");
  assert.equal(auto.provenance.commit, tree.commit);
  assert.equal(enumerateSourcePathScopes([]).length, 0);
  assert.throws(() => enumerateSourcePathScopes(["src/dev/Tenant/STD_BASE_BUSINESS/README.md"]), /Source scope is unproven/);
});

test("a nested file path inside an asset parses and survives the strict listing", async t => {
  const nested = `${api}/Nested/sub/dir/main.groovy`;
  const parsed = parseCodePath(nested);
  assert.equal("reason" in parsed, false);
  assert.equal(parsed.file, "sub/dir/main.groovy");
  assert.deepEqual(attestedPaths([nested], true), { paths: [nested] });
  // The strict listing is what a Git tree and a scoped download both go through.
  assert.equal(attestedPaths([`${api}/Nested/sub/dir/notes.md`], true).issue, "a path uses an unsupported file type");
  assert.equal(attestedPaths(["src/dev/Tenant/STD_BASE_BUSINESS/api/N/main.groovy"], true).paths.length, 1);
  const fixture = await remote(t);
  await fixture.commit({ [`${api}/Nested/sub/dir/main.groovy`]: "nested\n" });
  const calls = [];
  const tree = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "" });
  assert.deepEqual(sourceForScope(tree, scope).paths, [nested]);
  const plan = makePathPlan({ workspace: "w", revision: 1, target, scope, provenance: provenance("a".repeat(40)),
    source: [nested], baseline: { scope, observed: true, complete: true, paths: [] } });
  assert.deepEqual(plan.totals, { added: 1, deleted: 0, unconfirmed: 0 });
  assert.deepEqual(plan.rows.map(row => row.path), [nested]);
  assert.equal(pagePathPlan(plan, { prefix: `${api}/Nested/sub/` }).matched, 1);
});

test("a subdirectory pins the project-relative view of the same commit", async t => {
  const fixture = await remote(t);
  await fixture.commit({
    "composer/src/dev/Tenant/STD_BASE_BUSINESS/api/Inner/main.groovy": "inner\n",
    "src/dev/Tenant/STD_BASE_BUSINESS/api/Outer/main.groovy": "outer\n",
  });
  const calls = [];
  const tree = await fetchGitTree(port(fixture.bare, calls), fixture.root, { repository: address, branch: "main", subdirectory: "composer" });
  assert.deepEqual(tree.paths, ["src/dev/Tenant/STD_BASE_BUSINESS/api/Inner/main.groovy"]);
  assert.deepEqual(comparePaths({ scope, provenance: provenance(tree.commit), source: tree.paths,
    baseline: { scope, observed: true, complete: true, paths: tree.paths } }).rows, []);
});
