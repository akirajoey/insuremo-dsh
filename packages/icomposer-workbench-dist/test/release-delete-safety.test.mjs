/**
 * Verifier defects for release deletion, each fixed here as a regression:
 *
 *  - `context.target` could not be sent back to `prepare` (strict schema omitted
 *    the trusted tenant origin), and removing it made the preview stale, so no
 *    plan — and therefore no deletion — was reachable.
 *  - two distinct owner tuples sharing a kind and name collapsed into one unit,
 *    although `deleteBiz` can only address the name.
 *  - any 2xx counted as deleted, including `success:false`, `status:0`, `202
 *    PENDING` and an empty body.
 *  - the tenant origin was used without a scheme, and the lease never had to
 *    match the frozen target.
 *  - repository/branch were taken from the request instead of the trusted lists.
 *  - nothing prevented a replayed confirmation from deleting twice.
 *  - an asset with files unchanged on both sides was deletable as a whole.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DeletionClaims, ICMP_GROUP_BY_KIND, deletionHeaders, deletionUnits, executableUnits,
  leaseIdentityIssue, parseDeletionOutcome, runDeletion, selectedRows, untrustedPick,
} from "../src/release/deletion.ts";
import { tenantOriginOf, targetFromProfile } from "../src/release/target.ts";
import { previewRequest, previewAction } from "../src/release/preview-action.ts";
import { ReleasePreviewService } from "../src/release/service.ts";
import { fingerprint } from "../src/release/plan.ts";

const row = (key, path, category = "deleted") => ({ key, path, category, scope: { recordUsage: "Tenant", module: "M", group: "G" } });
const sides = (git, env, envComplete = true) => ({ git, env, envComplete });
const cliProfile = { profileName: "ptdev:gbsbaselinep2dev", env: "imo_kic_insuremo_ptdev", tenantCode: "gbsbaselinep2dev",
  gateway: "https://ptdev-gw.insuremo.com", tenantDomain: "gbsbaselinep2dev-ptdev.insuremo.com", scope: "global", valid: true };

/** The exact client sequence: context.target, then prepare, then page. */
test("context.target is accepted verbatim by prepare and the plan can be paged", async () => {
  const resolved = targetFromProfile(cliProfile, 1);
  assert.equal(resolved.ok, true);
  const target = resolved.target;
  let stored;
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
  await service.saveDraft("w", 0, { repository: "https://github.com/a/b.git", branch: "main", subdirectory: "",
    scopes: [{ recordUsage: "Tenant", module: "M", group: "G" }] });
  const context = await service.context("w");
  assert.equal(context.eligible, true);
  assert.equal(context.target.tenantDomain, "https://gbsbaselinep2dev-ptdev.insuremo.com", "a validated HTTPS origin, not a bare host");

  const prepare = previewRequest[0].safeParse({ operation: "prepare", workspaceId: "w", revision: context.draft.revision, target: context.target });
  assert.equal(prepare.success, true, "the projected target must satisfy the prepare schema");
  const prepared = await previewAction(service, prepare.data, new AbortController().signal);
  assert.equal(prepared.ok, true, "prepare must not fail on its own context target or report a stale preview");

  const page = previewRequest[1].safeParse({ operation: "page", workspaceId: "w", planId: prepared.result.id, offset: 0 });
  assert.equal(page.success, true);
  const paged = await previewAction(service, page.data, new AbortController().signal);
  assert.equal(paged.ok, true);
  assert.equal(paged.result.items.some(entry => entry.category === "deleted"), true);

  const plan = await service.planFor("w", prepared.result.id, prepared.result.digest);
  assert.deepEqual(plan.sides.env, ["src/dev/Tenant/G/api/Gone/main.groovy"], "both comparison sides travel with the plan");
  assert.equal(plan.sides.envComplete, true);
  const [first, concurrent] = await Promise.all([service.claimDeletion("w", prepared.result.id, prepared.result.digest), service.claimDeletion("w", prepared.result.id, prepared.result.digest)]);
  assert.deepEqual([first.status, concurrent.status].sort(), ["claimed", "running"]);
  const holder = first.status === "claimed" ? first : concurrent;
  holder.finish();
  assert.equal((await service.claimDeletion("w", prepared.result.id, prepared.result.digest)).status, "done");
  const replacement = await service.prepare("w", context.draft.revision, undefined, context.target);
  await assert.rejects(service.claimDeletion("w", prepared.result.id, prepared.result.digest), /stale/);
  const fresh = await service.claimDeletion("w", replacement.id, replacement.digest);
  assert.equal(fresh.status, "claimed");
  holder.release(); // old closures cannot clear the replacement plan's claim
  assert.equal((await service.claimDeletion("w", replacement.id, replacement.digest)).status, "running");
  fresh.release();
  assert.equal((await service.claimDeletion("w", replacement.id, replacement.digest)).status, "claimed");
});

test("a legacy target without a tenant origin still prepares (fingerprints stay aligned)", async () => {
  const legacy = targetFromProfile({ ...cliProfile, tenantDomain: undefined }, 1);
  assert.equal(legacy.ok, true);
  assert.equal("tenantDomain" in legacy.target, false);
  assert.equal(previewRequest[0].safeParse({ operation: "prepare", workspaceId: "w", revision: 1, target: legacy.target }).success, true);
  assert.notEqual(fingerprint(legacy.target), fingerprint({ ...legacy.target, tenantDomain: "https://x.example" }),
    "an added origin is a different identity, never silently equivalent");
});

test("the tenant origin is constructed and validated, never guessed", () => {
  assert.equal(tenantOriginOf("gbsbaselinep2dev-ptdev.insuremo.com"), "https://gbsbaselinep2dev-ptdev.insuremo.com");
  assert.equal(tenantOriginOf("https://host.example/"), "https://host.example");
  for (const bad of ["", " ", "http://host.example", "https://user:pw@host.example", "https://host.example/api", "https://host.example?x=1", "not a host", undefined]) {
    assert.equal(tenantOriginOf(bad), undefined, `${String(bad)} is refused`);
  }
  assert.equal(targetFromProfile({ ...cliProfile, tenantDomain: "http://insecure.example" }, 1).target.tenantDomain, undefined);
});

test("an identical kind and name under two owners is refused, not collapsed", () => {
  const rows = [
    row("a", "src/dev/Tenant/STD_NB_BUSINESS/model/JunjieCicdDelTest/JunjieCicdDelTest.json"),
    row("b", "src/dev/Tenant/STD_BASE_BUSINESS/model/JunjieCicdDelTest/JunjieCicdDelTest.json"),
  ];
  const { units, rejected } = deletionUnits(rows);
  assert.equal(units.length, 2, "both owners stay visible");
  assert.equal(rejected.length, 0);
  assert.ok(units.every(unit => unit.blocked?.code === "ambiguous-owner"));
  assert.match(units[0].blocked.reason, /addresses only the name/);
  assert.equal(executableUnits(units).length, 0, "nothing is executable");
});

test("an asset with a file unchanged on both sides cannot be deleted as a whole", () => {
  const asset = "src/dev/Tenant/G/model/Order";
  const rows = [row("a", `${asset}/Order.json`), row("b", `${asset}/Order.groovy`)];
  const complete = deletionUnits(rows, sides([], [`${asset}/Order.json`, `${asset}/Order.groovy`]));
  assert.equal(complete.units.length, 1);
  assert.equal(complete.units[0].blocked, undefined, "every owned file is a deleted row");
  assert.equal(complete.units[0].icmpGroup, "groovy-data-model");

  // Only the .json is a deleted row; the .groovy is unchanged on both sides.
  const partial = deletionUnits([row("a", `${asset}/Order.json`)], sides([`${asset}/Order.groovy`], [`${asset}/Order.json`, `${asset}/Order.groovy`]));
  assert.equal(partial.units[0].blocked.code, "incomplete-asset");
  assert.match(partial.units[0].blocked.reason, /would remove files you did not select/);

  const unproven = deletionUnits(rows, sides([], [`${asset}/Order.json`, `${asset}/Order.groovy`], false));
  assert.equal(unproven.units[0].blocked.code, "incomplete-asset");
  assert.match(unproven.units[0].blocked.reason, /inventory for this comparison is incomplete/);
});

test("icmpGroup comes from documented sources, and unknown kinds stay unaddressable", () => {
  assert.deepEqual(ICMP_GROUP_BY_KIND.api, { group: "groovy-restful", source: "delete-contract" });
  assert.deepEqual(ICMP_GROUP_BY_KIND.function, { group: "groovy-function", source: "supported-tooling" });
  assert.deepEqual(ICMP_GROUP_BY_KIND.model, { group: "groovy-data-model", source: "supported-tooling" });
  // A kind outside the scoped set never becomes a deletion unit, and the row is
  // reported instead of disappearing.
  const { units, rejected } = deletionUnits([row("h", "src/dev/Tenant/G/hook/Hook/Hook.groovy")]);
  assert.equal(units.length, 0);
  assert.match(rejected[0].reason, /unsupported asset kind/);
  assert.equal(rejected[0].path, "src/dev/Tenant/G/hook/Hook/Hook.groovy");
});

test("exact upstream HTTP 200 succeeds regardless of response body", () => {
  for (const body of ['{"code":"0"}', '', 'not json', '{"success":false}', '{"status":0}', '{"code":"PENDING"}']) {
    assert.equal(parseDeletionOutcome(200, body).status, "deleted");
  }
  assert.equal(parseDeletionOutcome(202, '{"code":"PENDING"}').status, "unconfirmed");
  assert.equal(parseDeletionOutcome(204, '').status, "unconfirmed");
  assert.equal(parseDeletionOutcome(0, '').status, "unconfirmed");
  assert.equal(parseDeletionOutcome(401, '').status, "failed");
  assert.equal(parseDeletionOutcome(500, 'secret').status, "failed");
});

test("non-200 diagnostics never expose untrusted keys or values", () => {
  const body = JSON.stringify({code:'PENDING', ['https://secret.example/token']: 'private', nested: {secret:'private'}});
  const outcome = parseDeletionOutcome(202, body);
  assert.equal(outcome.status, "unconfirmed");
  assert.match(outcome.reply, /code; 2 other key/);
  assert.doesNotMatch(JSON.stringify(outcome), /secret|private|https/);
});

test("upstream 200 continues sequentially until an unconfirmed response", async () => {
  const paths=['A','B','C'].map(n=>`src/dev/Tenant/G/api/${n}/main.groovy`);
  const units=deletionUnits(paths.map((p,i)=>row(String(i),p)), sides([],paths)).units;
  const calls=[];
  const result=await runDeletion(async request=>{const name=new URL(request.url).searchParams.get("name"); calls.push(name); return name==='A'?{status:200,text:''}:{status:202,text:'{}'};},
    "https://fixture.invalid",units,{repository:"https://fixture.invalid/repo",branch:"main",commitMessage:"m",headers:{}});
  assert.deepEqual(calls,['A','B']);
  assert.deepEqual(result.results.map(x=>x.status),['deleted','unconfirmed','skipped']);
  assert.equal(result.results[0].upstreamStatus,200);
  assert.equal(result.results[1].upstreamStatus,202);
  assert.equal(result.complete,false);
});

test("the lease must be the frozen target before any request", () => {
  const target = { profile: "ptdev:gbsbaselinep2dev", credentialScope: "global", environment: "imo_kic_insuremo_ptdev",
    gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselinep2dev", tenantDomain: "https://gbsbaselinep2dev-ptdev.insuremo.com" };
  const good = { profileName: target.profile, scope: "global", env: target.environment, envId: null,
    tenantCode: target.tenant, gateway: target.gateway, tenantDomain: "https://gbsbaselinep2dev-ptdev.insuremo.com" };
  assert.equal(leaseIdentityIssue(target, good), null);
  assert.match(leaseIdentityIssue(target, { ...good, profileName: "other" }), /different Profile/);
  assert.match(leaseIdentityIssue(target, { ...good, scope: "workspace" }), /different credential scope/);
  assert.match(leaseIdentityIssue(target, { ...good, env: "other_env" }), /different environment/);
  assert.match(leaseIdentityIssue(target, { ...good, envId: "other_env" }), /different environment/);
  assert.match(leaseIdentityIssue(target, { ...good, tenantCode: "other" }), /different tenant/);
  assert.match(leaseIdentityIssue(target, { ...good, gateway: "https://evil.example" }), /different gateway/);
  assert.match(leaseIdentityIssue(target, { ...good, tenantDomain: "https://evil.example" }), /different tenant domain/);
  assert.equal(leaseIdentityIssue(target, { ...good, scope: null, envId: null, tenantCode: null, gateway: null, tenantDomain: null }), null,
    "an older lease that reports nothing cannot contradict the target");
});

test("repository and branch must be the trusted list's own values", () => {
  const repositories = [{ label: "cfg", url: "https://gitlab/x/config" }];
  const branches = ["main", "p2"];
  assert.equal(untrustedPick("https://gitlab/x/config", "p2", repositories, branches), null);
  assert.match(untrustedPick("https://evil.example/repo", "main", repositories, branches), /repository from the list/);
  assert.match(untrustedPick("https://gitlab/x/config", "unknown", repositories, branches), /branch from the list/);
});

test("a replayed or concurrent confirmation cannot delete twice", () => {
  const claims = new DeletionClaims();
  const key = DeletionClaims.key("w", "7b0a1f3e-0000-4000-8000-000000000000", "sha256:" + "a".repeat(64));
  assert.equal(claims.claim(key), "claimed");
  assert.equal(claims.claim(key), "running");
  claims.release(key);
  assert.equal(claims.claim(key), "claimed", "a run that never posted may be retried");
  claims.finish(key);
  assert.equal(claims.claim(key), "done", "a completed run stays closed until the diff is regenerated");
});

test("records a representative selection with per-asset statuses for the report", async () => {
  const units = deletionUnits([
    row("m-json", "src/dev/Tenant/G/model/Order/Order.json"),
    row("m-groovy", "src/dev/Tenant/G/model/Order/Order.groovy"),
    row("f", "src/dev/Tenant/G/function/Fn/Fn.groovy"),
  ], sides([], ["src/dev/Tenant/G/model/Order/Order.json", "src/dev/Tenant/G/model/Order/Order.groovy", "src/dev/Tenant/G/function/Fn/Fn.groovy"])).units;
  assert.equal(units.length, 2, "one unit per asset, sidecars merged only within the same proven owner");
  const headers = deletionHeaders({ environment: "imo_kic_insuremo_ptdev", tenant: "gbsbaselinep2dev" }, { identity: "u@example.test" });
  assert.equal(headers["x-mo-env"], "imo_kic_insuremo_ptdev", "the trusted environment, not a guessed alias");
  assert.throws(() => selectedRows([row("k", "src/dev/Tenant/G/api/K/main.groovy"), row("x", "src/dev/Tenant/G/api/X/main.groovy", "added")],
    { kind: "keys", keys: ["k", "x"] }), /Invalid deletion selection/);
});

test('unselected known owners still make an API address ambiguous', () => {
  const a = 'src/dev/Tenant/A/api/Same/main.groovy';
  const b = 'src/dev/Tenant/B/api/Same/main.groovy';
  for (const snapshot of [{git: [], env: [a, b]}, {git: [b], env: [a]}]) {
    const result = deletionUnits([row('a', a)], {...snapshot, envComplete: true});
    assert.equal(result.units[0].blocked?.code, 'ambiguous-owner');
  }
  const modules = deletionUnits([row('a', a)], {git: [], env: [a], envComplete: true,
    owners: [{path: a, module: 'M1'}, {path: a, module: 'M2'}]});
  assert.equal(modules.units[0].blocked?.code, 'ambiguous-owner');
  const sidecar = 'src/dev/Tenant/A/model/M/M.json';
  const sibling = 'src/dev/Tenant/A/model/M/M.groovy';
  const same = deletionUnits([row('s', sidecar), row('t', sibling)], {git: [], env: [sidecar, sibling], envComplete: true,
    owners: [{path: sidecar, module: 'M1'}, {path: sibling, module: 'M1'}]});
  assert.equal(same.units.length, 1);
  assert.equal(same.units[0].blocked, undefined);
});


test("a Git-only sibling blocks an asset deletion", () => {
  const asset = "src/dev/Tenant/G/api/Foo";
  const selected = row("one", `${asset}/main.groovy`);
  const result = deletionUnits([selected], sides([`${asset}/extra.groovy`], [selected.path]));
  assert.equal(result.units[0].blocked?.code, "incomplete-asset");
});


test("untrusted JSON keys and nested values never escape diagnostics", () => {
  const secret = "https://private.example/token-123";
  const body = JSON.stringify({success:true, [secret]:"value", nested:{secret}, timestamp:"private"});
  const answer = parseDeletionOutcome(202, body);
  assert.equal(answer.status, "unconfirmed");
  assert.match(answer.reply, /success; 3 other key/);
  assert.equal(JSON.stringify(answer).includes(secret), false);
  assert.equal(JSON.stringify(answer).includes("nested"), false);
  assert.equal(parseDeletionOutcome(200, '{"status":1}').status, "deleted");
  assert.equal(parseDeletionOutcome(0, '').status, "unconfirmed");
});
