/**
 * release-advanced-overrides: the user selects complete
 * `Record usage / Module / Group` tuples; an empty list stays automatic.
 * These tests pin the selection round-trip, the legacy draft migration, the
 * one-fetch-for-N-scopes rule, per-scope statuses and the effective source
 * level that is independent of module metadata.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDraft, dedupeScopes, ReleasePreviewService } from "../src/release/service.ts";
import { parseCatalog, resolveCatalogScope, filteredGroups } from "../src/release/catalog.ts";
import { makePathScopesPlan, pagePathPlan } from "../src/release/plan.ts";
import { pathsForScope, projectDirectories, releaseSourcePath, scopeDirectory } from "../src/release/snapshot.ts";

const target = { profile: "ptdev:gbsbaselineptdev", revision: 3, environment: "imo_kic_insuremo_ptdev", gateway: "https://ptdev-gw.insuremo.com", tenant: "gbsbaselineptdev" };
const commit = "a".repeat(40);
const provenance = { repository: "https://github.com/akirajoey/icomposer-source.git", branch: "main", subdirectory: "", commit, fetchedAt: "2026-11-26T00:00:00.000Z" };
const base = "src/dev/Tenant/STD_COMMON_BUSINESS";
const second = "src/dev/Platform/STD_BASE_BUSINESS";
const scopeA = { recordUsage: "Tenant", module: "GBS_BASELINE_COMMON", group: "STD_COMMON_BUSINESS" };
const scopeB = { recordUsage: "Platform", module: "GBS_BASELINE", group: "STD_BASE_BUSINESS" };
const scopeOfDraft = (scopes) => ({ repository: provenance.repository, branch: "main", subdirectory: "", scopes });

function fixture(options = {}) {
  const drafts = new Map();
  const calls = { sourceAll: 0, catalog: 0, baseline: [], resolve: [] };
  const catalog = options.catalog ?? {
    modules: [{ code: scopeA.module, name: "common" }, { code: scopeB.module, name: "base" }],
    groups: [{ module: scopeA.module, group: scopeA.group, name: scopeA.group }, { module: scopeB.module, group: scopeB.group, name: scopeB.group }],
    conflicts: [],
    environment: target.environment, tenant: target.tenant, observedAt: "2026-11-26T00:00:00.000Z",
  };
  const paths = options.paths ?? [`${base}/function/Fn/Fn.groovy`, `${base}/api/Only/main.groovy`, `${second}/api/Two/main.groovy`];
  const envByScope = options.envByScope ?? {
    [JSON.stringify([scopeA.recordUsage, scopeA.module, scopeA.group])]: { paths: [`${base}/function/Fn/Fn.groovy`, `${base}/api/Gone/main.groovy`], complete: true },
    [JSON.stringify([scopeB.recordUsage, scopeB.module, scopeB.group])]: { paths: [`${second}/api/Two/main.groovy`], complete: true },
  };
  const service = new ReleasePreviewService({
    workspace: async id => id === "w" ? { id, canonicalPath: "/ws", detectedIcomposer: true } : null,
    target: async () => options.target ?? target,
    targetIssue: async () => ({ code: "profile-required", message: "Select a Profile in the Profile Picker." }),
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => { calls.sourceAll += 1; return { provenance, paths }; },
    catalog: async () => { calls.catalog += 1; return catalog; },
    resolveScope: (value, scope) => {
      calls.resolve.push(scope);
      if (!value.modules.some(module => module.code === scope.module)) return { ok: false, reason: "unknown-module" };
      if (!value.groups.some(group => group.module === scope.module && group.group === scope.group)) return { ok: false, reason: "unknown-group" };
      return { ok: true, moduleId: scope.module, groupId: `${scope.group}-id` };
    },
    baseline: async (_workspace, _target, scope) => {
      calls.baseline.push(scope);
      const env = envByScope[JSON.stringify([scope.recordUsage, scope.module, scope.group])] ?? { paths: [], complete: true };
      return { scope, paths: env.paths, complete: env.complete, ...(env.issue ? { issue: env.issue } : {}), observed: true };
    },
    auto: {
      source: async () => ({ provenance, buckets: [{ scope: scopeA, paths: [`${base}/function/Fn/Fn.groovy`] }] }),
      baseline: async () => ({ observed: true, scopes: [{ scope: scopeA, module: scopeA.module, state: "observed", paths: [], complete: true }] }),
    },
  });
  return { service, drafts, calls, catalog };
}

test("a saved selection round-trips and compares exactly those scopes", async () => {
  const { service, calls } = fixture();
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA, scopeB]));
  assert.deepEqual(saved.scopes, [scopeA, scopeB]);
  const context = await service.context("w");
  assert.deepEqual(context.draft.scopes, [scopeA, scopeB]);
  const preview = await service.prepare("w", saved.revision);
  assert.equal(calls.sourceAll, 1, "one branch fetch feeds every selected scope");
  assert.equal(calls.catalog, 1, "one catalog read feeds every selected scope");
  assert.deepEqual(calls.baseline.map(scope => scope.group), [scopeA.group, scopeB.group], "one scoped load per selected tuple, in selection order");
  assert.deepEqual(preview.scopes.map(entry => `${entry.recordUsage}/${entry.module}/${entry.group}:${entry.state}`).sort(),
    ["Platform/GBS_BASELINE/STD_BASE_BUSINESS:observed", "Tenant/GBS_BASELINE_COMMON/STD_COMMON_BUSINESS:observed"]);
  assert.deepEqual(preview.totals, { added: 1, deleted: 1, unconfirmed: 0 });
  assert.equal(preview.source.commit, commit);
});

test("legacy drafts convert, stay automatic or ask for repair", () => {
  const single = { revision: 4, repository: provenance.repository, branch: "main", subdirectory: "", scopes: [], legacyScope: scopeA };
  assert.deepEqual(normalizeDraft(single).scopes, [scopeA]);
  assert.equal(normalizeDraft(single).legacyScope, undefined);
  const emptyLegacy = { revision: 2, repository: "", branch: "", subdirectory: "", scopes: [], legacyScope: { recordUsage: "", module: "", group: "" } };
  assert.deepEqual(normalizeDraft(emptyLegacy).scopes, []);
  assert.equal(normalizeDraft(emptyLegacy).legacyScope, undefined, "an empty legacy scope is automatic");
  const partial = { revision: 2, repository: "", branch: "", subdirectory: "", scopes: [], legacyScope: { recordUsage: "Tenant", module: "", group: "G" } };
  assert.deepEqual(normalizeDraft(partial).legacyScope, { recordUsage: "Tenant", module: "", group: "G" }, "a partial legacy scope is surfaced");
  assert.deepEqual(normalizeDraft(partial).scopes, []);
});

test("duplicate selections collapse to one tuple and the service also dedupes", async () => {
  assert.deepEqual(dedupeScopes([scopeA, scopeA, scopeB]), [scopeA, scopeB]);
  const { service, calls } = fixture();
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA, scopeA, scopeB]));
  assert.deepEqual(saved.scopes, [scopeA, scopeB]);
  const preview = await service.prepare("w", saved.revision);
  assert.equal(calls.baseline.length, 2, "a duplicated tuple loads once");
  const page = await service.page("w", preview.id, { offset: 0 });
  // The duplicated tuple is compared once, so its unique path is listed once.
  assert.equal(page.items.filter(item => item.path === `${base}/api/Only/main.groovy`).length, 1,
    "a path reached through a duplicated selection is listed once");
  assert.equal(page.items.filter(item => item.path === `${base}/api/Only/main.groovy`)[0].category, "added");
});

test("two modules with the same group code are ambiguous, never double counted", async () => {
  const twinA = { recordUsage: "Tenant", module: "GBS_BASELINE_COMMON", group: "SHARED" };
  const twinB = { recordUsage: "Tenant", module: "GBS_BASELINE", group: "SHARED" };
  const { service, calls } = fixture({
    paths: [`src/dev/Tenant/SHARED/function/Fn/Fn.groovy`],
    envByScope: { [JSON.stringify(["Tenant", "GBS_BASELINE_COMMON", "SHARED"])]: { paths: [], complete: true } },
    catalog: {
      modules: [{ code: twinA.module, name: twinA.module }, { code: twinB.module, name: twinB.module }],
      groups: [{ module: twinA.module, group: "SHARED", name: "SHARED" }, { module: twinB.module, group: "SHARED", name: "SHARED" }],
      environment: target.environment, tenant: target.tenant, observedAt: provenance.fetchedAt,
    },
  });
  const saved = await service.saveDraft("w", 0, scopeOfDraft([twinA, twinB]));
  const failure = await service.prepare("w", saved.revision).catch(error => error);
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /No selected Release scope could be attributed/);
  assert.equal(calls.baseline.length, 0, "neither ambiguous tuple is downloaded");
});

test("the chosen Record usage drives the Git directory and the reload level", () => {
  // A module's own RecordUsage metadata never decides the source level.
  assert.equal(scopeDirectory(scopeB), second);
  assert.equal(releaseSourcePath(scopeB, `${second}/api/Two/main.groovy`), true);
  assert.equal(releaseSourcePath(scopeB, `${base}/function/Fn/Fn.groovy`), false);
  assert.deepEqual(pathsForScope([`${second}/api/Two/main.groovy`, `${second}/function/Fn/Fn.groovy`], scopeB),
    [`${second}/api/Two/main.groovy`, `${second}/function/Fn/Fn.groovy`]);
  // Same group code under another level is a different directory.
  const asPlatform = { ...scopeA, recordUsage: "Platform" };
  assert.equal(scopeDirectory(asPlatform), "src/dev/Platform/STD_COMMON_BUSINESS");
});

test("one partial scope marks only its own paths unconfirmed while the other still proves deletions", () => {
  const plan = makePathScopesPlan({
    workspace: "w", revision: 1, target, provenance,
    entries: [
      { scope: scopeA, source: [`${base}/api/Only/main.groovy`],
        baseline: { scope: scopeA, paths: [`${base}/api/Gone/main.groovy`], complete: false, issue: "4 downloaded resources could not be attributed to a module", observed: true } },
      { scope: scopeB, source: [`${second}/api/Two/main.groovy`],
        baseline: { scope: scopeB, paths: [`${second}/api/Gone/main.groovy`], complete: true, observed: true } },
    ],
    skipped: [{ scope: { recordUsage: "Tenant", module: "GBS_BASELINE_PARTY", group: "STD_BASE_PARTY" }, reason: "unknown-group: not in this environment" }],
  });
  // Scope B proves one addition and one deletion; scope A only proves its deletion.
  assert.deepEqual(plan.totals, { added: 1, deleted: 2, unconfirmed: 1 });
  const unconfirmed = plan.rows.find(row => row.category === "unconfirmed");
  assert.equal(unconfirmed.path, `${base}/api/Only/main.groovy`);
  assert.deepEqual(unconfirmed.scopes, [scopeA]);
  assert.equal(plan.rows.filter(row => row.category === "deleted").length, 2);
  // Each selected scope appears once: the partial one keeps its rows and carries
  // the reason; the skipped one is blocked; nothing is duplicated.
  assert.equal(plan.scopes.length, 3);
  const partialScope = plan.scopes.find(entry => entry.group === "STD_COMMON_BUSINESS");
  assert.equal(partialScope.state, "observed");
  assert.match(partialScope.reason, /environment-incomplete/);
  assert.equal(plan.scopes.filter(entry => entry.state === "blocked").length, 1, "only the skipped scope is blocked");
  assert.equal(plan.scopes.find(entry => entry.group === "STD_BASE_BUSINESS").state, "observed");
  assert.equal(plan.diagnostics.some(entry => /environment-incomplete/.test(entry.reason)), true);
  assert.equal(pagePathPlan(plan, { category: "deleted" }).matched, 2);
});

test("a changed source or target invalidates the prepared plan", async () => {
  const { service } = fixture();
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA]));
  const preview = await service.prepare("w", saved.revision);
  await service.saveDraft("w", saved.revision, scopeOfDraft([scopeA, scopeB]));
  await assert.rejects(service.page("w", preview.id, { offset: 0 }), /stale/);
  const next = await service.prepare("w", saved.revision + 1);
  assert.equal(next.scopes.length, 2);
});

test("catalog parsing keeps same-named groups apart and resolves only exact tuples", () => {
  const modules = { modules: [{ code: "GBS_BASELINE", name: "base", module_id: 40 }, { code: "GBS_BASELINE_COMMON", name: "common", module_id: 50 }] };
  const groups = { groups: [
    { ModuleCode: "GBS_BASELINE", Code: "SHARED", Name: "Shared", GroupId: 1 },
    { ModuleCode: "GBS_BASELINE_COMMON", Code: "SHARED", Name: "Shared", GroupId: 2 },
    { ModuleCode: "GBS_BASELINE", Code: "STD_BASE_BUSINESS", Name: "Base", GroupId: 3 },
  ] };
  const catalog = parseCatalog(modules, groups, target, provenance.fetchedAt);
  assert.equal(catalog.groups.filter(group => group.group === "SHARED").length, 2, "same code in two modules stays two options");
  assert.deepEqual(resolveCatalogScope(catalog, { recordUsage: "Tenant", module: "GBS_BASELINE", group: "SHARED" }), { ok: true, moduleId: "40", groupId: "1" });
  assert.deepEqual(resolveCatalogScope(catalog, { recordUsage: "Tenant", module: "GBS_BASELINE", group: "NOPE" }), { ok: false, reason: "unknown-group" });
  assert.deepEqual(resolveCatalogScope(catalog, { recordUsage: "Tenant", module: "NOPE", group: "SHARED" }), { ok: false, reason: "unknown-module" });
  assert.deepEqual(filteredGroups(catalog, { module: "GBS_BASELINE_COMMON" }).map(group => group.group), ["SHARED"]);
  // The search also matches module codes, so both GBS_BASELINE groups qualify.
  assert.deepEqual(filteredGroups(catalog, { search: "base" }).map(group => group.group), ["SHARED", "STD_BASE_BUSINESS", "SHARED"]);
  assert.equal(filteredGroups(catalog, { search: "zzz" }).length, 0);
});

test("branch project directories come from the fetched tree, including nested projects", () => {
  const paths = [
    "src/dev/Tenant/STD_COMMON_BUSINESS/api/Only/main.groovy",
    "composer/src/dev/Tenant/STD_BASE_BUSINESS/function/Fn/Fn.groovy",
    "composer/README.md",
    "docs/src/dev-ish/notes.md",
  ];
  assert.deepEqual(projectDirectories(paths), ["", "composer"]);
});

test("one scope's reload failure blocks that scope only and keeps the others usable", async () => {
  const ports = {
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: (() => { const drafts = new Map(); return { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } }; })(),
    sourceAll: async () => ({ provenance, paths: [`${base}/function/Fn/Fn.groovy`, `${second}/api/Two/main.groovy`] }),
    catalog: async () => ({ modules: [{ code: scopeA.module, name: scopeA.module }, { code: scopeB.module, name: scopeB.module }],
      groups: [{ module: scopeA.module, group: scopeA.group, name: scopeA.group }, { module: scopeB.module, group: scopeB.group, name: scopeB.group }],
      conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: provenance.fetchedAt }),
    resolveScope: () => ({ ok: true, moduleId: "40", groupId: "900003" }),
    baseline: async (_workspace, _target, scope) => {
      if (scope.group === scopeA.group) throw new Error("IMO did not return a verifiable scoped inventory.");
      return { scope, paths: [`${second}/api/Two/main.groovy`, `${second}/api/Gone/main.groovy`], complete: true, observed: true };
    },
  };
  const service = new ReleasePreviewService(ports);
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA, scopeB]));
  const preview = await service.prepare("w", saved.revision);
  // B still compares and proves its own deletion; A is reported, never inferred.
  assert.deepEqual(preview.totals, { added: 0, deleted: 1, unconfirmed: 0 });
  const failed = preview.scopes.find(entry => entry.group === scopeA.group);
  assert.equal(failed.state, "blocked");
  assert.match(failed.reason, /scope-load-failed: IMO did not return a verifiable scoped inventory/);
  assert.equal(preview.scopes.find(entry => entry.group === scopeB.group).state, "observed");
  assert.equal(preview.diagnostics.some(entry => entry.scope.group === scopeA.group), true);
  const page = await service.page("w", preview.id, { offset: 0 });
  assert.equal(page.items.some(item => item.path.startsWith(base)), false, "nothing is inferred for the failed scope");
});

test("an aborted request, a stale draft and a rejected Profile still abort the whole preview", async () => {
  const build = (failure) => {
    const drafts = new Map();
    return new ReleasePreviewService({
      workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
      target: async () => target,
      drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
      sourceAll: async () => ({ provenance, paths: [`${base}/function/Fn/Fn.groovy`] }),
      catalog: async () => ({ modules: [{ code: scopeA.module, name: scopeA.module }],
        groups: [{ module: scopeA.module, group: scopeA.group, name: scopeA.group }],
        conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: provenance.fetchedAt }),
      resolveScope: () => ({ ok: true, moduleId: "40", groupId: "900003" }),
      baseline: async () => { throw failure(); },
    });
  };
  for (const [failure, pattern] of [
    [() => new Error("IMO rejected the Active Profile. Restore access and retry the preview."), /rejected the Active Profile/],
    [() => new Error("Release preview is stale"), /stale/],
    [() => new Error("Release draft changed"), /draft changed/],
  ]) {
    const service = build(failure);
    const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA]));
    await assert.rejects(service.prepare("w", saved.revision), pattern, "fatal preview errors are never demoted to one scope");
  }
  // Cancellation observed through the signal is fatal too.
  const service = build(() => new Error("anything"));
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA]));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(service.prepare("w", saved.revision, controller.signal));
});

test("when no selected scope loads, the request reports what failed instead of implying an empty selection", async () => {
  const drafts = new Map();
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => ({ provenance, paths: [] }),
    catalog: async () => ({ modules: [{ code: scopeA.module, name: scopeA.module }, { code: scopeB.module, name: scopeB.module }],
      groups: [{ module: scopeA.module, group: scopeA.group, name: scopeA.group }, { module: scopeB.module, group: scopeB.group, name: scopeB.group }],
      conflicts: [], environment: target.environment, tenant: target.tenant, observedAt: provenance.fetchedAt }),
    resolveScope: () => ({ ok: true, moduleId: "40", groupId: "900003" }),
    baseline: async () => { throw new Error("IMO did not return a verifiable scoped inventory."); },
  });
  const saved = await service.saveDraft("w", 0, scopeOfDraft([scopeA, scopeB]));
  const failure = await service.prepare("w", saved.revision).catch(error => error);
  assert.ok(failure instanceof Error);
  assert.match(failure.message, /No selected Release scope could be loaded/);
  assert.match(failure.message, new RegExp(scopeA.group));
  assert.match(failure.message, new RegExp(scopeB.group));
});

test("catalog identity conflicts are refused in either document order and duplicates coalesce", () => {
  const moduleDoc = (rows) => ({ modules: rows });
  const groupDoc = (rows) => ({ groups: rows });
  const parse = (modules, groups) => parseCatalog(moduleDoc(modules), groupDoc(groups), target, provenance.fetchedAt);

  const conflictingModules = [
    { code: "DUP", name: "first", module_id: 111 },
    { code: "DUP", name: "second", module_id: 222 },
  ];
  const groupsForDup = [{ ModuleCode: "DUP", Code: "G", Name: "g", GroupId: 900 }];
  for (const rows of [conflictingModules, [...conflictingModules].reverse()]) {
    const catalog = parse(rows, groupsForDup);
    const module = catalog.modules.find(entry => entry.code === "DUP");
    assert.equal(module.ambiguous, true, "same code with different ids is ambiguous regardless of order");
    assert.deepEqual(module.moduleId, "111", "the deterministic choice keeps the result order-independent");
    assert.equal(catalog.conflicts.some(conflict => conflict.kind === "module" && conflict.module === "DUP"), true);
    assert.deepEqual(resolveCatalogScope(catalog, { recordUsage: "Tenant", module: "DUP", group: "G" }), { ok: false, reason: "ambiguous-module" });
  }

  const conflictingGroups = [
    { ModuleCode: "M", Code: "G", Name: "first", GroupId: 900 },
    { ModuleCode: "M", Code: "G", Name: "second", GroupId: 901 },
  ];
  for (const rows of [conflictingGroups, [...conflictingGroups].reverse()]) {
    const catalog = parse([{ code: "M", name: "M", module_id: 1 }], rows);
    const group = catalog.groups.find(entry => entry.module === "M" && entry.group === "G");
    assert.equal(group.ambiguous, true);
    assert.deepEqual(resolveCatalogScope(catalog, { recordUsage: "Tenant", module: "M", group: "G" }), { ok: false, reason: "ambiguous-group" });
    // An unaffected sibling scope still resolves.
    const sibling = parse([{ code: "M", name: "M", module_id: 1 }], [...rows, { ModuleCode: "M", Code: "OK", Name: "ok", GroupId: 902 }]);
    assert.deepEqual(resolveCatalogScope(sibling, { recordUsage: "Tenant", module: "M", group: "OK" }), { ok: true, moduleId: "1", groupId: "902" });
  }

  const duplicateModules = [{ code: "M", name: "m1", module_id: 7 }, { code: "M", name: "m2", module_id: 7 }];
  const duplicateGroups = [{ ModuleCode: "M", Code: "G", Name: "g1", GroupId: 5 }, { ModuleCode: "M", Code: "G", Name: "g2", GroupId: 5 }];
  const coalesced = parse(duplicateModules, duplicateGroups);
  assert.equal(coalesced.modules[0].ambiguous, undefined, "the same code and id is one module");
  assert.equal(coalesced.groups[0].ambiguous, undefined, "the same pair and id is one group");
  assert.deepEqual(coalesced.conflicts, []);
  assert.deepEqual(resolveCatalogScope(coalesced, { recordUsage: "Tenant", module: "M", group: "G" }), { ok: true, moduleId: "7", groupId: "5" });
});

test("an ambiguous selected tuple is skipped with a typed reason while a good one still compares", async () => {
  const good = { recordUsage: "Tenant", module: "GOOD", group: "G1" };
  const bad = { recordUsage: "Tenant", module: "DUP", group: "G2" };
  const drafts = new Map();
  const service = new ReleasePreviewService({
    workspace: async id => ({ id, canonicalPath: "/ws", detectedIcomposer: true }),
    target: async () => target,
    drafts: { get: async key => drafts.get(key), put: async (key, value) => { drafts.set(key, value); } },
    sourceAll: async () => ({ provenance, paths: ["src/dev/Tenant/G1/function/Fn/Fn.groovy", "src/dev/Tenant/G2/function/Fx/Fx.groovy"] }),
    catalog: async () => parseCatalog(
      { modules: [{ code: "GOOD", name: "good", module_id: 1 }, { code: "DUP", name: "a", module_id: 111 }, { code: "DUP", name: "b", module_id: 222 }] },
      { groups: [{ ModuleCode: "GOOD", Code: "G1", Name: "g1", GroupId: 10 }, { ModuleCode: "DUP", Code: "G2", Name: "g2", GroupId: 20 }] },
      target, provenance.fetchedAt),
    resolveScope: (catalog, scope) => resolveCatalogScope(catalog, scope),
    baseline: async (_workspace, _target, scope) => ({ scope, paths: ["src/dev/Tenant/G1/function/Fn/Fn.groovy"], complete: true, observed: true }),
  });
  const saved = await service.saveDraft("w", 0, scopeOfDraft([good, bad]));
  const preview = await service.prepare("w", saved.revision);
  assert.equal(preview.scopes.find(entry => entry.group === "G1").state, "observed");
  const blocked = preview.scopes.find(entry => entry.group === "G2");
  assert.equal(blocked.state, "blocked");
  assert.match(blocked.reason, /ambiguous-module/);
  assert.equal(preview.totals.deleted, 0);
  const page = await service.page("w", preview.id, { offset: 0 });
  assert.equal(page.items.some(item => item.path.includes("/G2/")), false, "an ambiguous scope contributes no paths");
});
