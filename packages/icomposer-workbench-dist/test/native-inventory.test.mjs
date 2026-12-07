import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeObservedBaseline } from '../src/release/native-inventory.ts';
import { makePathPlan } from '../src/release/plan.ts';
import { sourceForScope } from '../src/release/snapshot.ts';

const target = { credentialScope: "global", profile: 'ptdev:gbsbaselineptdev', tenant: 'gbsbaselineptdev', environment: 'imo_kic_insuremo_ptdev', gateway: 'https://ptdev-gw.insuremo.com', revision: 1 };
const scope = { recordUsage: 'Tenant', module: 'GBS_BASELINE', group: 'STD_BASE_BUSINESS' };
const prefix = 'src/dev/Tenant/STD_BASE_BUSINESS';
const reply = body => ({ ok: true, stdout: JSON.stringify(body) });
const receipt = { module_ids: [20], group_id: 731703139, level: 'tenant', module_unresolved: 0,
  resource_types: ['api', 'function', 'model'], conflict_files: [], marker_files: [] };

async function fixture(t, modify = () => undefined, files = [
  ['function/Pair/Pair.groovy', 'environment body'],
  ['function/EnvironmentOnly/EnvironmentOnly.groovy', 'other'],
  ['api/EnvApi/main.groovy', 'api body'],
]) {
  const root = await mkdtemp(join(tmpdir(), 'release-native-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  const profiles = [];
  async function run(cwd, args) {
    calls.push(args);
    assert.notEqual(cwd, root);
    assert.equal(args.at(-2), '--profile');
    profiles.push(args.at(-1));
    const modified = modify(args);
    if (modified) return modified;
    if (args[1] === 'module') return reply({ modules: [{ code: 'GBS_BASELINE', module_id: 20 }] });
    if (args.includes('--list-groups')) return reply({ groups: [{ ModuleCode: 'GBS_BASELINE', Code: 'STD_BASE_BUSINESS', GroupId: 731703139 }] });
    if (args[1] === 'init') {
      assert.ok(['--skip-code', '--skip-sdk', '--skip-utils'].every(flag => args.includes(flag)));
      return reply({});
    }
    assert.deepEqual(args.slice(0, 12), ['icomposer', 'reload', 'all', '--module-id', '20', '--group-id', '731703139', '--level', 'tenant', '--type', 'api,function,model', '--fail-on-conflict']);
    for (const [relative, body] of files) {
      const full = join(cwd, prefix, relative);
      await mkdir(join(full, '..'), { recursive: true });
      await writeFile(full, body);
    }
    return reply(receipt);
  }
  return { root, calls, profiles, run };
}

test('Native observed scope enumerates scoped paths without reading file bodies', async t => {
  const fx = await fixture(t);
  const baseline = await loadNativeObservedBaseline(fx.root, target, scope, fx.run);
  assert.equal(baseline.observed, true);
  assert.equal(baseline.complete, true);
  assert.deepEqual(baseline.scope, scope);
  assert.deepEqual(baseline.paths, [
    `${prefix}/api/EnvApi/main.groovy`,
    `${prefix}/function/EnvironmentOnly/EnvironmentOnly.groovy`,
    `${prefix}/function/Pair/Pair.groovy`,
  ].sort());

  const tree = {
    repository: 'https://github.com/akirajoey/icomposer-source.git', branch: 'main', commit: 'a'.repeat(40),
    subdirectory: '', fetchedAt: '2026-11-26T00:00:00.000Z',
    paths: [
      `${prefix}/function/Pair/Pair.groovy`,                         // present on both sides, different bodies
      `${prefix}/api/GitOnly/main.groovy`,                            // Git only
      `${prefix}/model/Ignored/schema.json`,
      'src/dev/Tenant/Other_Group/api/Outer/main.groovy',             // another scope
    ],
  };
  const source = sourceForScope(tree, scope);
  // model assets are `.json` paths and are compared like any other scoped path.
  assert.deepEqual(source.paths, [`${prefix}/function/Pair/Pair.groovy`, `${prefix}/api/GitOnly/main.groovy`, `${prefix}/model/Ignored/schema.json`].sort());
  const plan = makePathPlan({ workspace: 'fixture', revision: 1, scope, target, provenance: source.provenance, source: source.paths, baseline });
  assert.deepEqual(plan.totals, { added: 2, deleted: 2, unconfirmed: 0 });
  // A path on both sides is omitted even though the bodies differ: no content read.
  assert.equal(plan.rows.some(row => row.path.includes('Pair')), false);
  assert.equal(JSON.stringify(plan).includes('environment body'), false);
  assert.deepEqual(await readdir(fx.root), []);
});

test('a partial download still enumerates its paths but never proves an absence', async t => {
  // A non-code file inside the scoped tree makes the enumeration incomplete.
  const fx = await fixture(t, () => undefined, [['function/Pair/Pair.groovy', 'body'], ['function/Pair/notes.md', 'prose']]);
  const partial = await loadNativeObservedBaseline(fx.root, target, scope, fx.run);
  assert.equal(partial.complete, false);
  assert.match(partial.issue, /file type outside api, function and model sources/);
  assert.deepEqual(partial.paths, [`${prefix}/function/Pair/Pair.groovy`], 'the readable paths are still enumerated');
  const plan = makePathPlan({ workspace: 'w', revision: 1, scope, target,
    provenance: { repository: 'https://github.com/akirajoey/icomposer-source.git', branch: 'main', subdirectory: '', commit: 'a'.repeat(40), fetchedAt: '2026-11-26T00:00:00.000Z' },
    source: [`${prefix}/function/Pair/Pair.groovy`, `${prefix}/api/New/main.groovy`], baseline: partial });
  // A partial read cannot confirm an addition (the path may already exist in the
  // environment) and proves nothing about absence either way.
  assert.deepEqual(plan.totals, { added: 0, deleted: 0, unconfirmed: 1 });
  assert.equal(plan.rows[0].category, 'unconfirmed');
  assert.equal(plan.diagnostics.length, 1);
  assert.match(plan.diagnostics[0].reason, /environment-incomplete.*unconfirmed additions/);
  assert.deepEqual(await readdir(fx.root), []);
});

test('a receipt that only reports unresolved modules marks the scope partial, an alien scope fails closed', async t => {
  const partial = await fixture(t, args => args[1] === 'reload'
    ? reply({ ...receipt, module_unresolved: 4 })
    : undefined);
  const load = await loadNativeObservedBaseline(partial.root, target, scope, partial.run);
  assert.equal(load.complete, false);
  assert.match(load.issue, /4 downloaded resources could not be attributed to a module/);
  const alien = await fixture(t, args => args[1] === 'reload' ? reply({ ...receipt, group_id: 1 }) : undefined);
  await assert.rejects(loadNativeObservedBaseline(alien.root, target, scope, alien.run), /verifiable scoped inventory/);
});

test('Native adapter rejects unauthorized Profile, auth errors, ambiguous scope and mismatched CLI receipts', async t => {
  const auth = await fixture(t, () => ({ ok: false, stdout: '', authRejected: true }));
  // Any complete target is structurally acceptable now; only the IMO read decides.
  await assert.rejects(loadNativeObservedBaseline(auth.root, { ...target, profile: 'other:profile', environment: 'another_env', tenant: 'other_tenant' }, scope, auth.run), /rejected the Active Profile/);
  await assert.rejects(loadNativeObservedBaseline(auth.root, { ...target, tenant: '   ' }, scope, auth.run), /Select a valid Active Profile target/);
  assert.deepEqual(auth.profiles, ['other:profile'], "every IMO call used the selected profile explicitly");
  assert.equal(auth.calls.length, 1, "the incomplete target never reaches IMO");
  await assert.rejects(loadNativeObservedBaseline(auth.root, target, scope, auth.run), /rejected the Active Profile/);
  const ambiguous = await fixture(t, args => args.includes('--list-groups') ? reply({ groups: [1, 2].map(GroupId => ({ ModuleCode: 'GBS_BASELINE', Code: 'STD_BASE_BUSINESS', GroupId })) }) : undefined);
  await assert.rejects(loadNativeObservedBaseline(ambiguous.root, target, scope, ambiguous.run), /exactly one visible scope/);
  const mismatch = await fixture(t, args => args[1] === 'reload' ? reply({ module_ids: [99] }) : undefined);
  await assert.rejects(loadNativeObservedBaseline(mismatch.root, target, scope, mismatch.run), /verifiable scoped inventory/);
  for (const fx of [auth, ambiguous, mismatch]) assert.deepEqual(await readdir(fx.root), []);
});
