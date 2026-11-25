import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeObservedBaseline } from '../src/release/native-inventory.ts';
import { fingerprint, makePlan, assetDetail } from '../src/release/plan.ts';
import { sourceSnapshot } from '../src/release/snapshot.ts';

const target = { profile: 'ptdev:gbsbaselineptdev', tenant: 'gbsbaselineptdev', environment: 'imo_kic_insuremo_ptdev', gateway: 'fixture', revision: 1 };
const scope = { recordUsage: 'BusinessCore', module: 'PUB', group: 'Test_Group' };
const prefix = 'src/dev/BusinessCore/Test_Group';
const reply = body => ({ ok: true, stdout: JSON.stringify(body) });

async function fixture(t, modify = () => undefined) {
  const root = await mkdtemp(join(tmpdir(), 'release-native-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [];
  async function run(cwd, args) {
    calls.push(args);
    assert.notEqual(cwd, root);
    assert.equal(args.at(-2), '--profile');
    assert.equal(args.at(-1), target.profile);
    const modified = modify(args);
    if (modified) return modified;
    if (args[1] === 'module') return reply({ modules: [{ code: 'PUB', module_id: 20 }] });
    if (args.includes('--list-groups')) return reply({ groups: [{ ModuleCode: 'PUB', Code: 'Test_Group', GroupId: 731703139 }] });
    if (args[1] === 'init') {
      assert.ok(['--skip-code', '--skip-sdk', '--skip-utils'].every(flag => args.includes(flag)));
      return reply({});
    }
    assert.deepEqual(args.slice(0, 13), ['icomposer', 'reload', 'all', '--module-id', '20', '--group-id', '731703139', '--level', 'business-core', '--type', 'api,function,model', '--fail-on-conflict', '--json']);
    for (const [name, body] of [['Pair', 'old'], ['EnvironmentOnly', 'other'], ['Partial', 'first']]) {
      const dir = join(cwd, prefix, 'function', name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'main.groovy'), body);
    }
    return reply({ module_ids: [20], group_id: 731703139, level: 'business-core', module_unresolved: 0,
      resource_types: ['api', 'function', 'model'], conflict_files: [], marker_files: [] });
  }
  return { root, calls, run };
}

test('Native observed scope compares standard Git content and suppresses one-sided or incomplete claims', async t => {
  const fx = await fixture(t);
  const baseline = await loadNativeObservedBaseline(fx.root, target, scope, fx.run);
  const content = {
    [`${prefix}/function/Pair/main.groovy`]: 'new', [`${prefix}/function/SourceOnly/main.groovy`]: 'one side',
    [`${prefix}/function/Partial/main.groovy`]: 'first', [`${prefix}/function/Partial/other.groovy`]: 'second',
  };
  const snapshot = sourceSnapshot({ commit: 'a'.repeat(40), digest: fingerprint(content), content }, scope, true);
  const plan = makePlan({ workspace: 'fixture', revision: 1, scope, target, snapshot, baseline });
  assert.equal(plan.observed, true);
  assert.deepEqual(plan.totals, { added: 0, changed: 1, deleted: 0, unchanged: 0, blocked: 3 });
  const paired = plan.rows.find(row => row.identity.name === 'Pair');
  assert.deepEqual(assetDetail(plan, paired.key).before, { 'main.groovy': 'old' });
  const partial = plan.rows.find(row => row.identity.name === 'Partial');
  assert.equal(assetDetail(plan, partial.key).before, undefined);
  assert.equal(plan.canExecute, false);
  assert.deepEqual(await readdir(fx.root), []);
});

test('Native adapter rejects unauthorized Profile, auth errors, ambiguous scope and mismatched CLI receipts', async t => {
  const auth = await fixture(t, () => ({ ok: false, stdout: '', authRejected: true }));
  await assert.rejects(loadNativeObservedBaseline(auth.root, { ...target, profile: 'different' }, scope, auth.run), /verified PTDEV/);
  assert.equal(auth.calls.length, 0);
  await assert.rejects(loadNativeObservedBaseline(auth.root, target, scope, auth.run), /rejected the Active Profile/);
  const ambiguous = await fixture(t, args => args.includes('--list-groups') ? reply({ groups: [1, 2].map(GroupId => ({ ModuleCode: 'PUB', Code: 'Test_Group', GroupId })) }) : undefined);
  await assert.rejects(loadNativeObservedBaseline(ambiguous.root, target, scope, ambiguous.run), /exactly one visible scope/);
  const mismatch = await fixture(t, args => args[1] === 'reload' ? reply({ module_ids: [99] }) : undefined);
  await assert.rejects(loadNativeObservedBaseline(mismatch.root, target, scope, mismatch.run), /verifiable scoped inventory/);
  for (const fx of [auth, ambiguous, mismatch]) assert.deepEqual(await readdir(fx.root), []);
});
