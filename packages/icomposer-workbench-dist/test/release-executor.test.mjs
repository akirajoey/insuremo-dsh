import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ExecutorStore } from "../src/release/executor-store.ts";
import { executionBinding, FixtureReleaseExecutor } from "../src/release/executor.ts";
import { fingerprint } from "../src/release/plan.ts";
import { makePlan } from "../src/release/plan-inventory.ts";

const scope = { recordUsage: "Business", module: "Core", group: "Managed" };
const target = { profile: "fixture:alpha", revision: 1, environment: "sandbox", gateway: "gateway-A", tenant: "tenant-A" };
const keyName = key => JSON.parse(key)[2];
const asset = (kind, name, text = "fixture", version = "v1") => ({ ...scope, kind, name, id: `id-${name}`, version,
  files: kind === "model" ? { "schema.json": JSON.stringify({ swagger: "2.0", title: text }), "generated.groovy": "ignored" } : { "main.groovy": text } });
const digest = item => item.kind === "model" ? fingerprint(JSON.parse(item.files["schema.json"])) : fingerprint(item.files);
const approval = (plan, approvalId = "fixture-approval") => ({ approvalId, binding: executionBinding(plan) });
const entry = (row, item) => ({ key: row.key, id: item.id, version: item.version, digest: digest(item) });
const planFor = ({ before = [], after = [], selected = target, workspace = "fixture-workspace" } = {}) => makePlan({
  workspace, revision: 1, target: selected, scope, snapshot: { scope, commit: "a".repeat(40), digest: fingerprint(after), assets: after }, baseline: { scope, assets: before },
});
const envelope = (request, results) => ({ operationId: request.operationId, inputDigest: request.inputDigest, target: request.target, results });
const names = request => request.items.map(item => keyName(item.key));
const trace = fixture => fixture.calls.map(request => `${request.stage}:${names(request).join("+")}`);
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "release-executor-test-"));
  const stores = new Set();
  const open = () => { const result = new ExecutorStore(root); stores.add(result); return result; };
  const close = store => { stores.delete(store); store.close(); };
  t.after(async () => { for (const store of stores) store.close(); await rm(root, { recursive: true, force: true }); });
  return { root, open, close };
}

function fixture(plan) {
  const inventory = new Map(plan.rows.filter(row => row.environment).map(row => [row.key, entry(row, row.environment)]));
  const calls = [];
  const reconciles = [];
  const observations = [];
  let inspect = response => response;
  const handlers = {};
  const compiled = item => ({ key: item.key, id: item.id, version: item.version, digest: item.digest, status: "compiled",
    sourceCode: { ref: `fixture:source/${item.id}`, digest: fingerprint(item.id) }, classData: { ref: `fixture:class/${item.id}`, digest: fingerprint([item.id]) } });
  const apply = (request, items = request.items) => items.map(item => {
    if (request.stage === "delete") {
      inventory.delete(item.key);
      return { key: item.key, status: "deleted", id: item.id, version: item.version };
    }
    if (request.stage === "compile") return compiled(item);
    const result = { key: item.key, id: item.id, version: item.unchanged ? item.version : `${item.version}-updated`, digest: item.digest };
    inventory.set(item.key, result);
    return { ...result, status: item.unchanged ? "unchanged" : "pushed" };
  });
  const write = async request => {
    calls.push(request);
    assert.ok(Object.isFrozen(request.items[0]));
    assert.deepEqual(request.target, plan.target);
    return handlers[request.stage] ? handlers[request.stage](request) : envelope(request, apply(request));
  };
  const adapter = {
    observe: async input => {
      observations.push(input);
      assert.ok(Object.isFrozen(input.target));
      return inspect({ ...input, ready: true, complete: true, assets: [...inventory.values()] });
    },
    delete: write, push: write, compile: write,
    reconcile: async input => { reconciles.push(input); return handlers.reconcile?.(input); },
  };
  return { adapter, inventory, calls, observations, reconciles, handlers, apply, inspect(fn) { inspect = fn; } };
}

const create = (store, fixtures, size = 2) => new FixtureReleaseExecutor(store, fixtures.adapter, size);

test("authorization freezes the complete plan and duplicate confirmation and execution reuse one run", async t => {
  const { open } = await setup(t);
  const before = asset("api", "api");
  const plan = planFor({ before: [before], after: [asset("api", "api", "new")] });
  const remote = fixture(structuredClone(plan));
  const a = create(open(), remote);
  const b = create(open(), remote, 7);
  await assert.rejects(a.execute("missing"), /Persisted execution authorization/);
  const consent = approval(plan);
  const changed = structuredClone(plan);
  changed.rows[0].source.files["main.groovy"] = "changed after approval";
  assert.throws(() => a.confirm(changed, consent), /authorization mismatch/);
  const queued = a.confirm(plan, consent);
  assert.equal(queued.status, "queued");
  assert.equal(b.confirm(plan, approval(plan, "duplicate-approval")).authorization.approvalId, consent.approvalId);
  assert.throws(() => b.confirm(changed, approval(changed)), /Conflicting authorization/);
  plan.target.tenant = "different";
  plan.rows[0].source.files["main.groovy"] = "input mutated";
  queued.authorization.binding = "changed returned object";
  const results = await Promise.all([a.execute(queued.id), b.execute(queued.id)]);
  assert.deepEqual(results.map(result => result.status), ["compiled", "compiled"]);
  assert.deepEqual(trace(remote), ["push:api", "compile:api"]);
  assert.equal(remote.calls[0].items[0].files["main.groovy"], "new");
  assert.equal(a.status(queued.id).authorization.binding, consent.binding);
});

test("a stored run with mismatched authorization cannot observe or write", async t => {
  const { open } = await setup(t);
  const item = asset("api", "remove");
  const plan = planFor({ before: [item] });
  const remote = fixture(plan);
  const store = open();
  const executor = create(store, remote);
  const run = executor.confirm(plan, approval(plan));
  run.authorization = { ...run.authorization, binding: fingerprint("different plan") };
  await store.withTarget(run.targetKey, async () => store.save(run));
  await assert.rejects(executor.execute(run.id), /Persisted execution authorization unavailable or mismatched/);
  await assert.rejects(executor.resume(run.id), /Persisted execution authorization unavailable or mismatched/);
  assert.deepEqual(remote.observations, []);
  assert.deepEqual(remote.calls, []);
});

test("preflight rejects stale, incomplete, wrong-target and unsupported plans before deletion", async t => {
  const { open } = await setup(t);
  const before = asset("api", "remove");
  for (const [change, reason] of [
    [reply => ({ ...reply, assets: [{ ...reply.assets[0], version: "stale" }] }), "stale-inventory"],
    [reply => ({ ...reply, complete: false }), "preflight-incomplete"],
    [reply => ({ ...reply, ready: false }), "preflight-incomplete"],
    [reply => ({ ...reply, target: { ...reply.target, tenant: "other" } }), "target-or-plan-mismatch"],
    [reply => ({ ...reply, snapshot: { ...reply.snapshot, commit: "b".repeat(40) } }), "target-or-plan-mismatch"],
  ]) {
    const plan = planFor({ before: [before] });
    const remote = fixture(plan);
    remote.inspect(change);
    const executor = create(open(), remote);
    const result = await executor.execute(executor.confirm(plan, approval(plan)).id);
    assert.equal(result.reason, reason);
    assert.equal(result.status, "paused");
    assert.deepEqual(result.journal, []);
    assert.deepEqual(remote.calls, []);
  }
  const additions = planFor({ before: [before], after: [asset("function", "new")] });
  assert.throws(() => create(open(), fixture(additions)).confirm(additions, approval(additions)), /unsupported actions/);
});

test("a pending target lock serializes separate handles while another tenant proceeds", async t => {
  const { open } = await setup(t);
  const item = asset("api", "same");
  const planA = planFor({ before: [item], after: [item] });
  const planB = planFor({ before: [item], after: [item], workspace: "other-workspace",
    selected: { ...target, profile: "fixture:alias", revision: 3, gateway: "gateway-a/" } });
  const planC = planFor({ before: [item], after: [item], selected: { ...target, tenant: "tenant-B" } });
  const first = fixture(planA);
  const second = fixture(planB);
  const third = fixture(planC);
  const gate = deferred();
  const started = deferred();
  first.handlers.push = async request => { started.resolve(); await gate.promise; return envelope(request, first.apply(request)); };
  const a = create(open(), first);
  const b = create(open(), second);
  const c = create(open(), third);
  const active = a.execute(a.confirm(planA, approval(planA)).id);
  await started.promise;
  const waiting = b.execute(b.confirm(planB, approval(planB)).id);
  try {
    assert.equal((await c.execute(c.confirm(planC, approval(planC)).id)).status, "compiled");
    assert.deepEqual(second.observations, []);
  } finally { gate.resolve(); }
  assert.equal((await active).status, "compiled");
  assert.equal((await waiting).status, "compiled");
  assert.deepEqual(trace(second), ["push:same", "compile:same"]);
});

test("deletes precede ordered batches including unchanged items and compile artifact references", async t => {
  const { open } = await setup(t);
  const models = [asset("model", "m1"), asset("model", "m2"), asset("model", "m3")];
  const api = asset("api", "api");
  const fn = asset("function", "fn");
  const plan = planFor({ before: [...models, fn, api, asset("api", "remove"), asset("function", "remove-fn")],
    after: [api, asset("function", "fn", "changed"), ...models] });
  const remote = fixture(plan);
  const store = open();
  const executor = create(store, remote);
  const queued = executor.confirm(plan, approval(plan));
  remote.handlers.delete = request => {
    const onDisk = open().get(queued.id);
    assert.equal(onDisk.journal.at(-1).request.inputDigest, request.inputDigest);
    assert.deepEqual(onDisk.journal.at(-1).results, []);
    return envelope(request, remote.apply(request));
  };
  const result = await executor.execute(queued.id);
  assert.equal(result.status, "compiled");
  assert.deepEqual(trace(remote), ["delete:remove", "delete:remove-fn", "push:m1+m2", "push:m3", "push:fn", "push:api", "compile:m1+m2", "compile:m3", "compile:fn", "compile:api"]);
  assert.deepEqual(Object.keys(remote.calls[2].items[0].files), ["schema.json"]);
  assert.equal(result.journal[2].results[0].status, "unchanged");
  assert.equal(result.journal[4].results[0].version, "v1-updated");
  assert.equal(remote.calls[8].items[0].version, "v1-updated");
  const saved = open().get(queued.id);
  assert.equal(saved.journal.flatMap(intent => intent.results).filter(receipt => receipt.status === "compiled").length, 5);
  assert.deepEqual(saved.journal.at(-1).results[0].classData, { ref: "fixture:class/id-api", digest: fingerprint(["id-api"]) });
  t.diagnostic(trace(remote).join(" → "));
});

test("partial delete dependency failure retains earlier proof and prevents push", async t => {
  const { open } = await setup(t);
  const keep = asset("function", "keep");
  const plan = planFor({ before: [asset("api", "first"), asset("api", "second"), keep], after: [keep] });
  const remote = fixture(plan);
  remote.handlers.delete = request => envelope(request, names(request)[0] === "first" ? remote.apply(request)
    : [{ key: request.items[0].key, status: "failed", code: "dependency" }]);
  const executor = create(open(), remote);
  const run = await executor.execute(executor.confirm(plan, approval(plan)).id);
  assert.equal(run.reason, "dependency");
  assert.equal(run.stage, "delete");
  assert.deepEqual(run.journal.map(intent => intent.results[0].status), ["deleted", "failed"]);
  assert.equal((await executor.resume(run.id)).reason, "dependency");
  assert.deepEqual(trace(remote), ["delete:first", "delete:second"]);
});

test("restart reconciles lost delete receipt and blocks other runs until readback", async t => {
  const { open, close } = await setup(t);
  const keep = asset("function", "keep");
  const plan = planFor({ before: [asset("api", "lost"), keep], after: [keep] });
  const remote = fixture(plan);
  let proof;
  const store = open();
  const executor = create(store, remote);
  remote.handlers.delete = request => {
    proof = envelope(request, remote.apply(request));
    // Place the restart at the intent/receipt boundary, after the fixture effect.
    close(store);
    throw new Error("fixture connection loss");
  };
  const { id } = executor.confirm(plan, approval(plan));
  await assert.rejects(executor.execute(id), /database is not open/i);
  const reopened = create(open(), remote);
  assert.equal(reopened.status(id).status, "running");
  assert.equal((await reopened.execute(id)).reason, "unknown-effect");
  const peerPlan = planFor({ before: [keep], after: [keep], workspace: "peer" });
  const peerRemote = fixture(peerPlan);
  const peer = create(open(), peerRemote);
  assert.equal((await peer.execute(peer.confirm(peerPlan, approval(peerPlan)).id)).reason, "target-has-unresolved-run");
  assert.deepEqual(peerRemote.calls, []);
  assert.equal((await reopened.resume(id)).reason, "unknown-effect");
  remote.handlers.reconcile = ({ request, pending }) => {
    assert.deepEqual(pending.map(keyName), ["lost"]);
    assert.equal(request.stage, "delete");
    return proof;
  };
  assert.equal((await reopened.resume(id)).status, "compiled");
  assert.deepEqual(trace(remote), ["delete:lost", "push:keep", "compile:keep"]);
});

test("process exit releases the target lock and leaves a durable unknown intent", async t => {
  const { root, open } = await setup(t);
  const plan = planFor({ before: [asset("api", "removed")] });
  const remote = fixture(plan);
  const executor = create(open(), remote);
  const { id } = executor.confirm(plan, approval(plan));
  const marker = join(root, "fixture-effect.json");
  const executorUrl = new URL("../src/release/executor.ts", import.meta.url);
  const storeUrl = new URL("../src/release/executor-store.ts", import.meta.url);
  const script = `
    import { writeFileSync } from 'node:fs';
    import { FixtureReleaseExecutor } from ${JSON.stringify(executorUrl.href)};
    import { ExecutorStore } from ${JSON.stringify(storeUrl.href)};
    const [root, id, marker, raw] = process.argv.slice(1);
    const store = new ExecutorStore(root);
    const executor = new FixtureReleaseExecutor(store, {
      observe: async input => ({ ...input, ready: true, complete: true, assets: JSON.parse(raw) }),
      delete: async request => {
        const [{ key, id, version }] = request.items;
        writeFileSync(marker, JSON.stringify({ operationId: request.operationId, inputDigest: request.inputDigest,
          target: request.target, results: [{ key, id, version, status: 'deleted' }] }));
        process.exit(23);
      },
    });
    await executor.execute(id);
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, root, id, marker, JSON.stringify([...remote.inventory.values()])], { stdio: "inherit" });
  const exit = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  assert.equal(exit, 23);
  assert.equal(executor.status(id).status, "running");
  assert.equal((await executor.execute(id)).reason, "unknown-effect");
  const proof = JSON.parse(await readFile(marker, "utf8"));
  remote.inventory.delete(proof.results[0].key);
  remote.handlers.reconcile = () => proof;
  assert.equal((await executor.resume(id)).status, "compiled");
  assert.deepEqual(remote.calls, []);
  t.diagnostic("child exit 23 after fixture effect; parent recovered receipt without replay");
});

test("partial push retains covered receipts, reconciles missing results and does not replay successes", async t => {
  const { open } = await setup(t);
  const before = [asset("function", "one"), asset("function", "two")];
  const plan = planFor({ before, after: [asset("function", "one", "new"), asset("function", "two", "new")] });
  const remote = fixture(plan);
  remote.handlers.push = request => envelope(request, remote.apply(request, request.items.slice(0, 1)));
  const executor = create(open(), remote);
  const run = await executor.execute(executor.confirm(plan, approval(plan)).id);
  assert.equal(run.reason, "unknown-effect");
  assert.equal(run.journal[0].results.length, 1);
  assert.deepEqual(trace(remote), ["push:one+two"]);
  remote.handlers.reconcile = ({ request, pending }) => envelope(request, pending.map(key => ({ key, status: "not-applied" })));
  assert.equal((await executor.resume(run.id)).status, "compiled");
  assert.deepEqual(trace(remote), ["push:one+two", "push:two", "compile:one+two"]);
});

test("push conflict and post-push inventory drift each stop before compile", async t => {
  const { open } = await setup(t);
  const old = asset("api", "api");
  const planA = planFor({ before: [old], after: [asset("api", "api", "new")] });
  const conflict = fixture(planA);
  conflict.handlers.push = request => envelope(request, [{ key: request.items[0].key, status: "failed", code: "conflict" }]);
  const executor = create(open(), conflict);
  const run = await executor.execute(executor.confirm(planA, approval(planA)).id);
  assert.equal(run.reason, "conflict");
  assert.equal((await executor.resume(run.id)).reason, "conflict");
  assert.deepEqual(trace(conflict), ["push:api"]);
  const planB = planFor({ before: [old], after: [asset("api", "api", "new")] });
  const drift = fixture(planB);
  drift.handlers.push = request => {
    const response = envelope(request, drift.apply(request));
    const key = request.items[0].key;
    drift.inventory.get(key).version = "external-write";
    return response;
  };
  const other = create(open(), drift);
  const stale = await other.execute(other.confirm(planB, approval(planB)).id);
  assert.equal(stale.reason, "stale-inventory");
  assert.equal(stale.stage, "compile");
  drift.inventory.get(drift.calls[0].items[0].key).version = "v1-updated";
  assert.equal((await other.resume(stale.id)).reason, "stale-inventory");
  assert.deepEqual(trace(drift), ["push:api"]);
});

test("compile rejects incomplete, mismatched and duplicate artifacts until exact readback", async t => {
  const { open } = await setup(t);
  const list = [asset("api", "a"), asset("api", "b")];
  const plan = planFor({ before: list, after: list });
  const remote = fixture(plan);
  let proof;
  remote.handlers.compile = request => {
    proof = remote.apply(request);
    return envelope(request, [proof[0], { ...proof[1], classData: undefined, digest: fingerprint("wrong") }]);
  };
  const executor = create(open(), remote);
  const run = await executor.execute(executor.confirm(plan, approval(plan)).id);
  assert.equal(run.reason, "unknown-effect");
  assert.equal(run.stage, "compile");
  assert.equal(run.journal.at(-1).results.length, 1);
  remote.handlers.reconcile = ({ request }) => envelope(request, [proof[1], proof[1]]);
  assert.equal((await executor.resume(run.id)).reason, "unknown-effect");
  remote.handlers.reconcile = ({ request }) => ({ ...envelope(request, [proof[1]]), inputDigest: fingerprint("wrong") });
  assert.equal((await executor.resume(run.id)).reason, "unknown-effect");
  remote.handlers.reconcile = ({ request }) => envelope(request, [proof[1]]);
  const done = await executor.resume(run.id);
  assert.equal(done.status, "compiled");
  assert.equal(done.journal.at(-1).results.length, 2);
  assert.deepEqual(trace(remote), ["push:a+b", "compile:a+b"]);
});
