import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { loadFixtureBaseline, loadLiveBaseline } from "../src/release/baseline.ts";
import { prepareGitTree } from "../src/release/git.ts";
import { previewAction, previewRequest } from "../src/release/preview-action.ts";
import { ReleasePreviewService } from "../src/release/service.ts";
import { releaseSourcePath, sourceSnapshot } from "../src/release/snapshot.ts";
import React from "react";
import { DiffPreview } from "../src/client/release-draft.ts";

const scope = { recordUsage: "Tenant", module: "Core", group: "Managed" };
const target = { profile: "fixture:target", revision: 1, environment: "test", tenant: "test", gateway: "fixture-gateway" };
const fields = { repository: "https://git.example/project.git", branch: "main", subdirectory: "", scope };
const manifest = JSON.stringify({ contract: "workbench-release-source/v1", complete: true, scope });
const commit = "a".repeat(40);
const manifestPath = ".metadata/release-inventory.json";
const assetPath = "src/dev/Tenant/Managed/function/quote/main.groovy";
const signal = () => new AbortController().signal;

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "workbench-diff-"));
  const sentinel = join(root, "user-project-sentinel");
  await writeFile(sentinel, "keep unchanged");
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  const state = { workspace: { id: "work", canonicalPath: sentinel, detectedIcomposer: true }, target,
    files: { [manifestPath]: manifest, [assetPath]: "new" }, assets: [
      { ...scope, kind: "function", name: "quote", id: "quote-id", version: "1", files: { "main.groovy": "old" } },
    ], complete: true, hold: null, live: false };
  let stored;
  const service = new ReleasePreviewService({
    workspace: async id => id === "work" ? state.workspace : null,
    target: async () => state.target,
    drafts: { get: async () => stored, put: async (_key, draft) => { stored = draft; } },
    source: async (_workspace, draft) => {
      const blobs = Object.entries(state.files).map(([path, contents], i) => ({ path, contents, id: (i + 1).toString(16).padStart(40, "0") }));
      const tree = await prepareGitTree(async (cwd, args) => {
        calls.push(args);
        assert.notEqual(cwd, state.workspace.canonicalPath);
        if (args[0] === "rev-parse") return { code: 0, stdout: commit };
        if (args[0] === "ls-tree") return { code: 0, stdout: blobs.map(b => `100644 blob ${b.id}\t${b.path}\0`).join("") };
        if (args[0] === "cat-file") return { code: 0, stdout: blobs.find(b => b.id === args[2]).contents };
        return { code: 0, stdout: "" };
      }, root, draft, path => releaseSourcePath(draft.scope, path));
      return sourceSnapshot(tree, draft.scope);
    },
    baseline: async (_workspace, selected, requested) => state.live ? loadLiveBaseline() : loadFixtureBaseline(root, selected, requested, async ({ cwd, args }) => {
      assert.notEqual(cwd, state.workspace.canonicalPath);
      assert.equal(args[args.indexOf("--profile") + 1], selected.profile);
      if (state.hold) await state.hold();
      return { exitCode: 0, stdout: JSON.stringify({ contract: "workbench-release-fixture/v1", scope: requested, target: selected,
        complete: state.complete, failed: 0, skipped: 0, nextCursor: null, total: state.assets.length, assets: state.assets }) };
    }),
  });
  await service.saveDraft("work", 0, fields);
  const action = (input, abort = signal()) => {
    const body = { workspaceId: "work", ...input };
    const parsed = previewRequest.find(schema => schema.safeParse(body).success);
    assert.ok(parsed);
    return previewAction(service, parsed.parse(body), abort);
  };
  const generate = (revision = 1, selected = target, abort) => action({ operation: "prepare", revision, target: selected }, abort);
  return { state, service, generate, action, calls, root, sentinel };
}

test("Generate diff pins the saved branch, compares scoped assets, and serves details without writes", async t => {
  const f = await fixture(t);
  const result = await f.generate();
  assert.equal(result.ok, true);
  assert.equal(result.result.source.commit, commit);
  assert.equal(result.result.totals.changed, 1);
  assert.equal(result.result.canExecute, false);
  assert.ok(f.calls.some(args => args[0] === "fetch" && args.at(-1) === "refs/heads/main"));
  const page = await f.action({ operation: "page", planId: result.result.id, offset: 0 });
  const detail = await f.action({ operation: "detail", planId: result.result.id, asset: page.result.items[0].key });
  assert.deepEqual(detail.result.before, { "main.groovy": "old" });
  assert.deepEqual(detail.result.after, { "main.groovy": "new" });
  assert.equal(await readFile(f.sentinel, "utf8"), "keep unchanged");
  assert.deepEqual(await readdir(f.root), ["user-project-sentinel"]);
  assert.ok(f.calls.every(args => ["init", "check-ref-format", "fetch", "rev-parse", "ls-tree", "cat-file"].includes(args[0])));
});

test("An attested empty scope works and incomplete inventories fail with a retryable error", async t => {
  const f = await fixture(t);
  f.state.files = { [manifestPath]: manifest };
  f.state.assets = [];
  f.state.complete = false;
  assert.equal((await f.generate()).error.code, "environment-incomplete");
  f.state.complete = true;
  const empty = await f.generate();
  assert.deepEqual(Object.values(empty.result.totals), [0, 0, 0, 0, 0]);
  assert.equal((await f.action({ operation: "page", planId: empty.result.id, offset: 0 })).result.matched, 0);
  f.state.files = {};
  assert.equal((await f.generate()).error.code, "source-scope-unproven");
  f.state.files = { [manifestPath]: JSON.stringify({ contract: "workbench-release-source/v1", complete: true, scope: { ...scope, module: "Other" } }) };
  assert.equal((await f.generate()).error.code, "source-scope-unproven");
  f.state.files = { [manifestPath]: manifest };
  f.state.live = true;
  assert.equal((await f.generate()).error.code, "environment-unavailable");
  await f.service.saveDraft("work", 1, { ...fields, scope: { ...scope, group: "" } });
  assert.equal((await f.generate(2)).error.code, "scope-required");
});

test("Generate diff control shows a concrete error, retries, and renders pinned details", async t => {
  const f = await fixture(t);
  const initial = await f.service.context("work");
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const result = await f.action(JSON.parse(options.body), options.signal);
    return { ok: true, json: async () => result };
  });
  const hooks = [];
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const view = () => {
    let i = 0;
    internals.ReactCurrentDispatcher.current = {
      useState(value) { const key = i++; if (!(key in hooks)) hooks[key] = value; return [hooks[key], next => { hooks[key] = next; }]; },
      useRef(value) { const key = i++; return hooks[key] ??= { current: value }; },
      useEffect() {},
    };
    try { return DiffPreview({ context: initial, workspaceId: "work", draft: initial.draft }); }
    finally { internals.ReactCurrentDispatcher.current = null; }
  };
  const nodes = tree => tree && typeof tree === "object" ? [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)] : [];
  const button = text => nodes(view()).find(node => node.type === "button" && node.props.children === text);
  const flush = async () => {
    for (let i = 0; i < 200; i++) {
      if (!button("Loading diff…")) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error("Preview request did not settle");
  };
  f.state.live = true;
  assert.equal(button("Generate diff").props.disabled, false);
  button("Generate diff").props.onClick();
  await flush();
  assert.match(nodes(view()).find(node => node.props.role === "alert").props.children, /scoped IMO inventory contract/);
  f.state.live = false;
  button("Retry diff").props.onClick();
  await flush();
  assert.equal(nodes(view()).find(node => node.type === "code").props.children, commit);
  button("changed · function · quote").props.onClick();
  await flush();
  assert.deepEqual(nodes(view()).filter(node => node.type === "pre").map(node => node.props.children), ["main.groovy\nold", "main.groovy\nnew"]);
});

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
