/**
 * MBR-20261125 dev-2: the wired preview action - fresh fetch, path membership,
 * no code pane, no detail operation, and the established failure codes.
 */
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const anchor = createRequire(import.meta.url);
const reactUrl = pathToFileURL(anchor.resolve("react")).href;
const cssStub = "data:text/javascript,export%20default%20new%20Proxy(%7B%7D%2C%20%7B%20get%3A%20(_%2C%20key)%20%3D%3E%20String(key)%20%7D)";
// CSS Modules are a build-time concern; the pane's stylesheet resolves to its class names here.
registerHooks({ resolve(name, context, next) {
  if (name === "react") return { shortCircuit: true, url: reactUrl };
  if (name.endsWith(".css")) return { shortCircuit: true, url: cssStub };
  return next(name, context);
} });
const React = anchor("react");
const { DiffPreview } = await import("../src/client/release-draft.ts");
const { SyncRunController } = await import("../src/client/sync-status.ts");
/** A real app controller with an inert status read; this test only renders the pane. */
const testController = (() => { let made; return () => (made ??= new SyncRunController(async () => undefined)); })();
const { fetchGitTree } = await import("../src/release/git.ts");
const { previewAction, previewRequest } = await import("../src/release/preview-action.ts");
const { ReleasePreviewService } = await import("../src/release/service.ts");
const { releaseSourcePath, sourceForScope } = await import("../src/release/snapshot.ts");

const scope = { recordUsage: "Tenant", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" };
const target = { credentialScope: "global", profile: "ptdev:gbsbaselineptdev", revision: 1, environment: "imo_kic_insuremo_ptdev", tenant: "gbsbaselineptdev", gateway: "https://ptdev-gw.insuremo.com" };
const fields = { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", scopes: [scope] };
const commit = "a".repeat(40);
const dir = "src/dev/Tenant/STD_BASE_BUSINESS";
const signal = () => new AbortController().signal;

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "workbench-diff-"));
  const sentinel = join(root, "user-project-sentinel");
  await writeFile(sentinel, "keep unchanged");
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  const state = {
    workspace: { id: "work", canonicalPath: sentinel, detectedIcomposer: true },
    target,
    gitPaths: [`${dir}/function/quote/quote.groovy`, `${dir}/api/Fresh/main.groovy`],
    envPaths: [`${dir}/function/quote/quote.groovy`, `${dir}/api/Gone/main.groovy`],
    baselineError: null,
    hold: null,
  };
  let stored;
  const service = new ReleasePreviewService({
    workspace: async id => id === "work" ? state.workspace : null,
    target: async () => state.target,
    drafts: { get: async () => stored, put: async (_key, draft) => { stored = draft; } },
    sourceAll: async (_workspace, draft) => {
      const tree = await fetchGitTree(async (cwd, args) => {
        calls.push(args);
        assert.notEqual(cwd, state.workspace.canonicalPath);
        if (args[0] === "rev-parse") return { code: 0, stdout: commit };
        if (args[0] === "ls-tree") return { code: 0, stdout: `${state.gitPaths.join("\0")}\0` };
        if (args[0] === "cat-file") throw new Error("the preview must never read a blob");
        return { code: 0, stdout: "" };
      }, root, draft, path => path.startsWith("src/dev/"));
      return { provenance: { repository: tree.repository, branch: tree.branch, commit: tree.commit,
        subdirectory: tree.subdirectory, fetchedAt: tree.fetchedAt }, paths: tree.paths };
    },
    catalog: async () => ({ modules: [{ code: scope.module, name: scope.module }],
      groups: [{ module: scope.module, group: scope.group, name: scope.group }],
      environment: target.environment, tenant: target.tenant, observedAt: "2026-11-26T00:00:00.000Z" }),
    resolveScope: (_catalog, selected) => selected.module === scope.module && selected.group === scope.group
      ? { ok: true, moduleId: "40", groupId: "900003" } : { ok: false, reason: "unknown-group" },
    baseline: async (_workspace, selected, requested) => {
      assert.equal(selected.profile, target.profile);
      assert.deepEqual(requested, scope);
      if (state.baselineError) throw new Error(state.baselineError);
      if (state.hold) await state.hold();
      return { scope: { ...requested }, paths: [...state.envPaths], complete: true, observed: true };
    },
    auto: {
      // Whole-branch mode: one bucket per scope directory of the same fetch.
      source: async () => ({ provenance: { repository: fields.repository, branch: "main", commit, subdirectory: "", fetchedAt: "2026-11-26T00:00:00.000Z" },
        buckets: [{ scope, paths: [...state.gitPaths] }] }),
      baseline: async (_workspace, _target, source) => ({ observed: true,
        scopes: source.buckets.map(bucket => ({ scope: bucket.scope, module: bucket.scope.module, state: "observed", paths: [...state.envPaths], complete: true })) }),
    },
  });
  await service.saveDraft("work", 0, fields);
  const action = (input, abort = signal()) => {
    const body = { workspaceId: "work", ...input };
    const parsed = previewRequest.find(schema => schema.safeParse(body).success);
    assert.ok(parsed, "request is in the preview contract");
    return previewAction(service, parsed.parse(body), abort);
  };
  const generate = (revision = 1, selected = target, abort) => action({ operation: "prepare", revision, target: selected }, abort);
  return { state, service, generate, action, calls, root, sentinel };
}

test("Generate diff fetches the saved branch, lists added and deleted paths, and writes nothing", async t => {
  const f = await fixture(t);
  const result = await f.generate();
  assert.equal(result.ok, true);
  assert.equal(result.result.source.commit, commit);
  assert.equal(result.result.source.branch, "main");
  assert.equal(result.result.source.repository, fields.repository);
  assert.match(result.result.source.fetchedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(result.result.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.deepEqual(result.result.diagnostics, []);
  assert.equal(result.result.canExecute, false);
  assert.ok(f.calls.some(args => args[0] === "fetch" && args.at(-1) === "refs/heads/main"));
  assert.equal(f.calls.some(args => args[0] === "cat-file"), false, "no blob read on the live path");
  const page = await f.action({ operation: "page", planId: result.result.id, offset: 0 });
  assert.deepEqual(page.result.items.map(item => [item.category, item.path]), [
    ["added", `${dir}/api/Fresh/main.groovy`],
    ["deleted", `${dir}/api/Gone/main.groovy`],
  ]);
  assert.equal(page.result.items.some(item => item.path.endsWith("quote/quote.groovy")), false, "a shared path is omitted");
  // The detail operation is gone from the contract: there is no code pane.
  assert.equal(previewRequest.some(schema => schema.safeParse({ workspaceId: "work", operation: "detail", planId: result.result.id, asset: "x" }).success), false);
  assert.equal(await readFile(f.sentinel, "utf8"), "keep unchanged");
  assert.deepEqual(await readdir(f.root), ["user-project-sentinel"]);
  assert.ok(f.calls.every(args => ["init", "check-ref-format", "fetch", "rev-parse", "ls-tree"].includes(args[0])));
});

test("A second Generate diff compares the newly fetched branch state", async t => {
  const f = await fixture(t);
  const first = await f.generate();
  assert.deepEqual(first.result.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  f.state.gitPaths = [`${dir}/function/quote/quote.groovy`, `${dir}/api/Gone/main.groovy`, `${dir}/api/Later/main.groovy`];
  const second = await f.generate();
  assert.equal(f.calls.filter(args => args[0] === "fetch").length, 2, "every diff fetches again");
  assert.deepEqual(second.result.totals, { added: 1, deleted: 0, unconfirmed: 0 });
  assert.deepEqual((await f.action({ operation: "page", planId: second.result.id, offset: 0 })).result.items.map(item => item.path),
    [`${dir}/api/Later/main.groovy`]);
});

test("An anomalous source layout fails the preview while an empty scope compares empty", async t => {
  const f = await fixture(t);
  f.state.gitPaths = [];
  const empty = await f.generate();
  // Both environment paths are now unopposed, so both are deletions.
  assert.deepEqual(empty.result.totals, { added: 0, deleted: 2, unconfirmed: 0 });
  f.state.envPaths = [];
  assert.deepEqual((await f.generate()).result.totals, { added: 0, deleted: 0, unconfirmed: 0 });
  f.state.gitPaths = [`${dir}/function/quote/notes.md`];
  assert.equal((await f.generate()).error.code, "source-scope-unproven");
  f.state.gitPaths = [`${dir}/batch/Nightly/Nightly.groovy`];
  assert.deepEqual((await f.generate()).result.totals, { added: 0, deleted: 0, unconfirmed: 0 }, "batch stays out of scope");
  // A partially filled legacy tuple is a repair state: it blocks the comparison
  // instead of silently becoming automatic or a scope.
  f.state.gitPaths = [`${dir}/function/quote/main.groovy`];
  await f.service.saveDraft("work", 1, { ...fields, scopes: [], legacyScope: { recordUsage: "Tenant", module: "GBS_BASELINE", group: "" } });
  assert.equal((await f.generate(2)).error.code, "legacy-scope-needs-repair");
  await f.service.saveDraft("work", 2, { ...fields, scopes: [] });
  assert.equal((await f.generate(3)).ok, true, "clearing the legacy tuple restores the automatic comparison");
});

test("Environment failures surface as retryable errors, never as deletions", async t => {
  const f = await fixture(t);
  f.state.baselineError = "IMO rejected the Active Profile. Restore access and retry the preview.";
  assert.equal((await f.generate()).error.code, "profile-rejected");
  f.state.baselineError = "Select a valid Active Profile target in the Profile Picker.";
  assert.equal((await f.generate()).error.code, "profile-required");
  // One selected scope that cannot be read is now a scoped failure, not a silent
  // environment verdict: the message names the scope that failed.
  f.state.baselineError = "IMO did not return a verifiable scoped inventory.";
  const scoped = await f.generate();
  assert.equal(scoped.error.code, "scope-load-failed");
  assert.match(scoped.error.message, /No selected Release scope could be loaded/);
  assert.match(scoped.error.message, new RegExp(scope.group));
  f.state.baselineError = null;
  const ok = await f.generate();
  assert.equal(ok.ok, true);
  const git = async (_cwd, args) => args[0] === "ls-tree" ? { code: 1, stdout: "", diagnostic: "auth-required" } : { code: 0, stdout: commit };
  await assert.rejects(fetchGitTree(git, f.root, { repository: fields.repository, branch: "main", subdirectory: "" }), /Cannot list Git tree paths/);
});

/**
 * Minimal hook dispatcher: one hook slot per call position, functional setters
 * applied, effects queued until the render completes. The Release client reads
 * `useSyncExternalStore` for the pane store, so the stub must supply it even
 * though DiffPreview does not use it directly.
 */
function dispatcher() {
  const hooks = [];
  let cursor = 0;
  const effects = [];
  // React 18 keeps the hook dispatcher in `ReactCurrentDispatcher.current`; React 19
  // exports the shared internals under a renamed symbol and keeps it in `H`. Accept
  // either so this fixture runs across the declared peer range.
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
    ?? React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const setDispatcher = (value) => {
    if (internals.ReactCurrentDispatcher !== undefined) internals.ReactCurrentDispatcher.current = value;
    else internals.H = value;
  };
  return {
    render(fn) {
      cursor = 0;
      setDispatcher({
        useState(initial) { const i = cursor++; if (!(i in hooks)) hooks[i] = initial; return [hooks[i], next => { hooks[i] = typeof next === "function" ? next(hooks[i]) : next; }]; },
        useRef(initial) { const i = cursor++; return hooks[i] ??= { current: initial }; },
        useEffect(effect, deps) { const i = cursor++; if (i in hooks && deps.every((value, j) => value === hooks[i].deps[j])) return; effects.push(() => { hooks[i]?.dispose?.(); hooks[i] = { deps, dispose: effect() }; }); },
        useSyncExternalStore(_subscribe, snapshot) { cursor += 1; return snapshot(); },
      });
      try { return fn(); }
      finally { setDispatcher(null); for (const effect of effects.splice(0)) effect(); }
    },
    unmount() { for (const hook of hooks) hook?.dispose?.(); },
  };
}

test("Generate diff control shows the fetched commit, counts and paths, and retries a failure", async t => {
  const f = await fixture(t);
  const initial = await f.service.context("work");
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const result = await f.action(JSON.parse(options.body), options.signal);
    return { ok: true, json: async () => result };
  });
  const instance = dispatcher();
  const view = () => instance.render(() => DiffPreview({ controller: testController(), context: initial, workspaceId: "work", draft: initial.draft }));
  const nodes = tree => tree && typeof tree === "object" ? [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)] : [];
  const button = text => nodes(view()).find(node => node.type === "button" && node.props.children === text);
  const flush = async () => {
    for (let i = 0; i < 400; i++) {
      if (!button("Loading…")) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error("Preview request did not settle");
  };
  f.state.baselineError = "IMO did not return a verifiable scoped inventory.";
  assert.equal(button("Generate diff").props.disabled, false);
  button("Generate diff").props.onClick();
  await flush();
  assert.match(nodes(view()).find(node => node.props.role === "alert").props.children, /verifiable scoped inventory/);
  f.state.baselineError = null;
  button("Retry diff").props.onClick();
  await flush();
  const all = nodes(view());
  assert.equal(all.find(node => node.type === "code" && node.props.children === commit) !== undefined, true, "the fetched commit is shown");
  // The pane splits label and number into separate text nodes; read them as the
  // rendered line so the assertion still covers what the eye sees.
  const text = all.filter(node => typeof node.props?.children === "string").map(node => node.props.children).join(" ").replace(/\s+/g, " ");
  assert.match(text, /added: 1/);
  assert.match(text, /deleted: 1/);
  assert.match(text, new RegExp(`${dir}/api/Fresh/main.groovy`));
  assert.match(text, new RegExp(`${dir}/api/Gone/main.groovy`));
  // No changed/unchanged categories and no code pane remain.
  assert.doesNotMatch(text, /changed:|unchanged:/);
  assert.equal(all.some(node => node.type === "pre"), false);

  // The complete accepted repository URL is visible text inside Details, not a
  // pointer-only title or a stripped host/path form.
  assert.match(text, /https:\/\/github\.com\/akirajoey\/icomposer-source\.git/);
  assert.equal(all.some(node => node.type === "code" && node.props.children === fields.repository), true,
    "Details shows the exact repository URL as selectable code text");
  // The stripped host/path form is gone: the host only ever appears followed by
  // the rest of the accepted URL.
  assert.doesNotMatch(text, /github\.com\/akirajoey\/icomposer-source(?!\.git)/, "the stripped form is gone");

  // The scope reads in the same order as the form and the draft payload:
  // record usage / module / group.
  assert.match(text, /Tenant \/ GBS_BASELINE \/ STD_BASE_BUSINESS/);
  assert.doesNotMatch(text, /Tenant \/ STD_BASE_BUSINESS \/ GBS_BASELINE/);
});

/**
 * Restored from the base suite: a Generate diff in flight must never publish a
 * result once the branch, profile, workspace or the request itself changed.
 */
for (const change of ["branch", "profile", "workspace", "abort"]) {
  test(`Pending diff is discarded on ${change} change`, async t => {
    const f = await fixture(t);
    let start;
    let finish;
    const started = new Promise(resolve => { start = resolve; });
    f.state.hold = () => new Promise(resolve => { finish = resolve; start(); });
    const abort = new AbortController();
    const pending = f.generate(1, target, abort.signal);
    await started;
    if (change === "branch") await f.service.saveDraft("work", 1, { ...fields, branch: "another" });
    if (change === "profile") f.state.target = { ...target, revision: 2 };
    if (change === "workspace") f.state.workspace = null;
    if (change === "abort") abort.abort();
    finish();
    assert.equal((await pending).ok, false);
    assert.equal((await f.service.context("work")).preview ?? null, null);
  });
}
