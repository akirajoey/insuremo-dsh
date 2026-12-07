import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSyncPaths } from '../src/release/sync-selection.ts';
const catalog={modules:[{code:'M1',name:'One',moduleId:'1'},{code:'M2',name:'Two',moduleId:'2'}],
 groups:[{module:'M1',group:'G1',name:'G1',groupId:'1'},{module:'M2',group:'G2',name:'G2',groupId:'2'}],
 conflicts:[],environment:'fixture',tenant:'fixture',observedAt:'2026-01-01T00:00:00Z'};
const p='src/dev/Platform/P/api/Plat/Plat.groovy';
const a='src/dev/Tenant/G1/api/A/A.groovy';
const b='src/dev/Tenant/G2/function/B/B.groovy';
test('default includes all attributable non-Platform source paths',()=>{
 const r=selectSyncPaths([p,b,a],catalog); assert.deepEqual(r.selected,[a,b]); assert.deepEqual(r.excludedPlatform,[p]); assert.deepEqual(r.issues,[]);
});
test('optional module and group selection excludes other paths',()=>{
 const r=selectSyncPaths([p,b,a],catalog,[{recordUsage:'Tenant',module:'M1',group:'G1'}]); assert.deepEqual(r.selected,[a]); assert.deepEqual(r.excludedByFilter,[b]); assert.deepEqual(r.excludedPlatform,[p]);
});
test('duplicate group ownership is never guessed even with a module selected',()=>{
 const ambiguous={...catalog,groups:[...catalog.groups,{module:'M2',group:'G1',name:'G1',groupId:'3'}]};
 const r=selectSyncPaths([a],ambiguous,[{recordUsage:'Tenant',module:'M1',group:'G1'}]); assert.deepEqual(r.selected,[]); assert.match(r.issues[0].reason,/uniquely mapped/);
});
test('unknown group and invalid selection fail closed',()=>{
 assert.ok(selectSyncPaths([a.replace('G1','UNKNOWN')],catalog).issues.length);
 assert.ok(selectSyncPaths([a],catalog,[{recordUsage:'Tenant',module:'missing',group:'G1'}]).issues.length);
});
test('Platform-only and mixed saved filters exclude Platform safely',()=>{
 const platform={recordUsage:'Platform',module:'M1',group:'G1'};
 const tenant={recordUsage:'Tenant',module:'M1',group:'G1'};
 const zero=selectSyncPaths([p,a,b],catalog,[platform]);
 assert.deepEqual(zero.selected,[]); assert.match(zero.issues[0].reason,/no eligible/);
 const mixed=selectSyncPaths([p,a,b],catalog,[platform,tenant]);
 assert.deepEqual(mixed.selected,[a]); assert.deepEqual(mixed.excludedPlatform,[p]); assert.deepEqual(mixed.excludedByFilter,[b]);
});
