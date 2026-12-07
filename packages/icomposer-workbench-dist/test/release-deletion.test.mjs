/**
 * Release deletion: asset mapping and the confirmed deletion run.
 *
 * A model asset owns `.groovy` and `.json` sidecars, so the deletion unit is the
 * ASSET behind a `deleted` diff row, never the single file. Rows the contract
 * cannot map are reported, never dropped; nothing is sent before the final
 * confirm; failures are sanitized and can never be reported as success.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ICMP_GROUP_BY_KIND, deleteUrl, deletionHeaders, deletionUnits, failureReason, parseBranches,
  parseRepositories, runDeletion, selectedRows,
} from "../src/release/deletion.ts";

const row = (key, path, category = "deleted") => ({ key, path, category, scope: { recordUsage: "Tenant", module: "M", group: "G" } });
const base = "https://gbsbaselinep2dev-ptdev.example.com";

test("one deletion unit per asset: model sidecars collapse, kinds map to their groups", () => {
  const rows = [
    row("m-groovy", "src/dev/Tenant/G/model/Order/Order.groovy"),
    row("m-json", "src/dev/Tenant/G/model/Order/Order.json"),
    row("f", "src/dev/Tenant/G/function/Fn/Fn.groovy"),
    row("a", "src/dev/Tenant/G/api/Submit/main.groovy"),
  ];
  const { units, rejected } = deletionUnits(rows);
  assert.deepEqual(rejected, []);
  assert.deepEqual(units.map(unit => [unit.icmpGroup, unit.name, unit.files.length]), [
    ["groovy-restful", "Submit", 1], ["groovy-function", "Fn", 1], ["groovy-data-model", "Order", 2],
  ], "the documented icmpGroup per kind, one unit per asset");
  assert.equal(units.find(unit => unit.name === "Order").files.length, 2, "both sidecars belong to one unit");
  assert.deepEqual(Object.keys(ICMP_GROUP_BY_KIND), ["api", "function", "model"]);
});

test("unmappable rows are reported, never silently dropped", () => {
  const rows = [
    row("ok", "src/dev/Tenant/G/function/Fn/Fn.groovy"),
    row("flat", "README.md"),
    row("batch", "src/dev/Tenant/G/batch/Nightly/Nightly.groovy"),
    row("added", "src/dev/Tenant/G/api/New/main.groovy", "added"),
  ];
  const { units, rejected } = deletionUnits(rows);
  assert.deepEqual(units.map(unit => unit.name), ["Fn"]);
  assert.deepEqual(rejected.map(entry => entry.key), ["flat", "batch"]);
  assert.match(rejected[0].reason, /not a scoped iComposer asset path/);
  assert.match(rejected[1].reason, /unsupported asset kind/, "a non-scoped kind cannot form a deletion unit");
});

test("selection resolves against the plan rows: all minus exceptions, or explicit keys", () => {
  const rows = [row("a", "src/dev/Tenant/G/api/A/main.groovy"), row("b", "src/dev/Tenant/G/api/B/main.groovy"),
    row("c", "src/dev/Tenant/G/api/C/main.groovy"), row("x", "src/dev/Tenant/G/api/X/main.groovy", "added")];
  assert.deepEqual(selectedRows(rows, { kind: "all" }).map(entry => entry.key), ["a", "b", "c"]);
  assert.deepEqual(selectedRows(rows, { kind: "all", exceptions: ["b"] }).map(entry => entry.key), ["a", "c"]);
  assert.throws(() => selectedRows(rows, { kind: "keys", keys: ["c", "x"] }), /Invalid deletion selection/);
});

test("repository and branch responses parse into options and reject bad shapes", () => {
  assert.deepEqual(parseRepositories('{"gbsbaseline-config-data-bizasset":"https://gitlab.insuremo.com/gbsbaseline/config-data-bizasset","b":"https://x/y"}').map(entry => entry.label), ["b", "gbsbaseline-config-data-bizasset"]);
  assert.deepEqual(parseBranches('["main","p2","main",""]'), ["main", "p2"]);
  assert.throws(() => parseRepositories("[]"), /could not be read/);
  assert.throws(() => parseBranches('{"main":1}'), /could not be read/);
  assert.throws(() => parseRepositories("not json"), /could not be read/);
});

test("the delete URL and headers carry the confirmed picks, not a hard-coded host", () => {
  const url = deleteUrl(`${base}/`, { repository: "https://gitlab/x/y", branch: "p2", icmpGroup: "groovy-restful", name: "Submit", commitMessage: "Delete 1 asset" });
  assert.match(url, new RegExp(`^${base}/api/platform/api-orchestration-test/v1/ide/deleteBiz\\?`));
  const query = new URL(url).searchParams;
  assert.equal(query.get("repository"), "https://gitlab/x/y");
  assert.equal(query.get("branch"), "p2");
  assert.equal(query.get("icmpGroup"), "groovy-restful");
  assert.equal(query.get("name"), "Submit");
  assert.equal(query.get("bizAsset"), "true");
  assert.deepEqual(deletionHeaders({ environment: "imo_kic_insuremo_ptdev", tenant: "gbsbaselinep2dev" }, { identity: "user@example.com" }), {
    Accept: "application/json", "x-mo-env": "imo_kic_insuremo_ptdev", "x-mo-tenant-id": "gbsbaselinep2dev",
    "x-mo-module-permission-code": "API-ORCHI-REST-QUERY", "x-mo-user-identity": "user@example.com", "x-mo-user-name": "user@example.com",
  });
});

test("reasons are fixed phrases: no response body, token or URL ever reaches the pane", () => {
  for (const [status, pattern] of [[401, /authorization was rejected/], [403, /authorization was rejected/], [404, /not found/], [500, /internal error/], [400, /HTTP 400/]]) {
    assert.match(failureReason(status), pattern);
  }
  assert.equal(failureReason(500).includes("Bearer"), false);
  assert.equal(/https?:\/\//u.test(failureReason(500)), false);
});

test("runDeletion is sequential, reports per-asset status, and stops on authorization", async () => {
  const units = deletionUnits([
    row("a", "src/dev/Tenant/G/api/A/main.groovy"),
    row("b", "src/dev/Tenant/G/function/B/B.groovy"),
    row("c", "src/dev/Tenant/G/model/C/C.json"),
  ]).units;
  const calls = [];
  const ok = await runDeletion(async request => { calls.push(new URL(request.url).searchParams.get("name")); return { status: 200, text: '{"success":true}' }; },
    base, units, { repository: "https://gitlab/x/y", branch: "p2", commitMessage: "m", headers: {} });
  assert.deepEqual(calls, ["A", "B", "C"]);
  assert.deepEqual(ok.results.map(result => result.status), ["deleted", "deleted", "deleted"]);
  assert.equal(ok.results[0].upstreamStatus, 200);
  assert.equal(ok.results[0].reply, "an object with keys success");
  assert.equal(ok.complete, true);

  let authorizationCalls = 0;
  const stopped = await runDeletion(async () => { authorizationCalls += 1; return { status: 401, text: "" }; },
    base, units, { repository: "https://gitlab/x/y", branch: "p2", commitMessage: "m", headers: {} });
  assert.equal(stopped.stopped, true);
  assert.equal(authorizationCalls, 1, "no further assets are attempted after authorization is rejected");
  assert.deepEqual(stopped.results.map(result => result.status), ["failed", "skipped", "skipped"],
    "the unattempted assets are reported as skipped, never omitted");
  assert.match(stopped.stoppedReason, /authorization was rejected/);
});

test("an aborted request stops before the next asset", async () => {
  const units = deletionUnits([row("a", "src/dev/Tenant/G/api/A/main.groovy")]).units;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runDeletion(async () => ({ status: 200, text: '{"success":true}' }), base, units,
    { repository: "https://gitlab/x/y", branch: "p2", commitMessage: "m", headers: {} }, { signal: controller.signal }));
});

test("the deletion plan accessor refuses a stale id or digest and returns the live deleted rows", async () => {
  const { ReleasePreviewService } = await import("../src/release/service.ts");
  let stored;
  const target = { profile: "ptdev:gbsbaselinep2dev", revision: 1, environment: "imo_kic_insuremo_ptdev",
    gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselinep2dev", credentialScope: "global", tenantDomain: "https://gbsbaselinep2dev-ptdev.insuremo.com" };
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async () => stored, put: async (_key, value) => { stored = value; } },
    sourceAll: async () => ({ provenance: { repository: "https://github.com/a/b.git", branch: "main", subdirectory: "",
      commit: "a".repeat(40), fetchedAt: "2026-01-01T00:00:00Z" }, paths: ["src/dev/Tenant/G/api/Only/main.groovy"] }),
    catalog: async () => ({ modules: [{ code: "M", name: "M", moduleId: "40" }], groups: [{ module: "M", group: "G", name: "G", groupId: "9" }],
      conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: "2026-01-01T00:00:00Z" }),
    resolveScope: () => ({ ok: true, moduleId: "40", groupId: "9" }),
    baseline: async () => ({ scope: { recordUsage: "Tenant", module: "M", group: "G" },
      paths: ["src/dev/Tenant/G/api/Gone/main.groovy"], complete: true, observed: true }),
  });
  await service.saveDraft("w", 0, { repository: "https://github.com/a/b.git", branch: "main", subdirectory: "", scopes: [{ recordUsage: "Tenant", module: "M", group: "G" }] });
  const preview = await service.prepare("w", 1);
  const plan = await service.planFor("w", preview.id, preview.digest);
  assert.equal(plan.rows.some(entry => entry.category === "deleted"), true);
  assert.equal(plan.target.tenantDomain, target.tenantDomain);
  await assert.rejects(service.planFor("w", preview.id, "sha256:" + "0".repeat(64)), /stale/);
  await assert.rejects(service.planFor("w", "7b0a1f3e-0000-4000-8000-000000000000", preview.digest), /stale/);
  await service.saveDraft("w", 1, { repository: "https://github.com/a/b.git", branch: "main", subdirectory: "", scopes: [] });
  await assert.rejects(service.planFor("w", preview.id, preview.digest), /stale/, "a new draft invalidates the old plan");
});
