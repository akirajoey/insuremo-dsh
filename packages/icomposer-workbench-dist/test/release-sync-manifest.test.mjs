import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSyncManifest } from '../src/release/sync-manifest.ts';

test('all source scopes are included and batches preserve dependency order', () => {
  const functions = Array.from({length: 205}, (_, i) => `src/dev/Tenant/Group${i%2}/function/F${i}/F${i}.groovy`);
  const apis = Array.from({length: 206}, (_, i) => `src/dev/BusinessCore/Core/api/A${i}/A${i}.groovy`);
  const result = buildSyncManifest([...apis, ...functions]);
  assert.equal(result.issues.length, 0);
  assert.equal(result.entries.length, 411);
  assert.deepEqual(result.batches.map(batch => batch.length), [200, 200, 11]);
  assert.equal(result.entries.slice(0,205).every(entry => entry.kind === 'function'), true);
  assert.equal(result.entries.slice(205).every(entry => entry.kind === 'api'), true);
  assert.deepEqual(result.batches.flat(), result.entries.map(entry => entry.path));
});

test('a single unsupported source entry blocks every batch', () => {
  const api='src/dev/Tenant/G/api/A/A.groovy';
  for (const path of ['src/dev/Tenant/G/model/M/M.json', 'src/dev/Tenant/G/hook/H/H.groovy',
    'src/dev/Tenant/G/batch/B/B.groovy', 'src/dev/Tenant/G/api/A/config.json', 'src/dev/Tenant/G/api/../bad.groovy']) {
    const result=buildSyncManifest([api,path]);
    assert.ok(result.issues.some(issue=>issue.path===path));
    assert.deepEqual(result.batches, []);
  }
});

test('empty, duplicate and ambiguous asset paths fail closed', () => {
  assert.ok(buildSyncManifest([]).issues.length);
  const path='src/dev/Tenant/G/api/A/A.groovy';
  assert.ok(buildSyncManifest([path,path]).issues.length);
  assert.ok(buildSyncManifest([path,'src/dev/Tenant/G/api/A/B.groovy']).issues.length);
});
test('unsupported Platform sources never block non-Platform push planning',()=>{
 const platform='src/dev/Platform/G/model/M/M.json';
 const api='src/dev/Tenant/G/api/A/A.groovy';
 const r=buildSyncManifest([platform,api]);
 assert.deepEqual(r.excludedPlatform,[platform]); assert.deepEqual(r.issues,[]); assert.deepEqual(r.batches,[[api]]);
 assert.equal(buildSyncManifest([platform]).batches.length,0);
 assert.match(buildSyncManifest([platform]).issues[0].reason,/no eligible/);
});
