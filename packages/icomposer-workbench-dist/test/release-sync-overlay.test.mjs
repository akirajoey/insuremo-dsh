import test from 'node:test';
import assert from 'node:assert/strict';
import { planSyncOverlay } from '../src/release/sync-overlay.ts';
const catalog={modules:[{code:'M1',name:'M1',moduleId:'1'},{code:'M2',name:'M2',moduleId:'2'}],groups:[{module:'M1',group:'G1',name:'G1',groupId:'11'},{module:'M2',group:'G2',name:'G2',groupId:'12'}],conflicts:[],environment:'fixture',tenant:'fixture',observedAt:'2026-01-01T00:00:00Z'};
const path=(level,group,name,kind='api',ext='groovy')=>`src/dev/${level}/${group}/${kind}/${name}/${name}.${ext}`;
const p=path('Platform','P','Plat','model','json'), a=path('Tenant','G1','A'), b=path('Tenant','G2','B'), localOnly=path('Tenant','G1','Old');
const make=(scopes=[])=>({git:[p,a,b],local:[p,a,b,localOnly],scopes,catalog,revision:1,targetKey:'target',commit:'a'.repeat(40)});
const g1={recordUsage:'Tenant',module:'M1',group:'G1'};
test('blank filter includes both eligible groups, preserves Platform and removes attributable local-only paths',()=>{
 const r=planSyncOverlay(make()); assert.deepEqual(r.issues,[]); assert.deepEqual(r.git,[a,b]); assert.deepEqual(r.removeLocal,[localOnly]); assert.deepEqual(r.preserveLocal,[p]); assert.equal(r.batches.flat().includes(p),false);
});
test('saved scope controls both push and local replacement',()=>{
 const r=planSyncOverlay(make([g1])); assert.deepEqual(r.git,[a]); assert.deepEqual(r.removeLocal,[localOnly]); assert.deepEqual(r.preserveLocal,[p,b].sort()); assert.deepEqual(r.batches,[[a]]);
});
test('Platform-only and ambiguous groups fail before any batches',()=>{
 const r=planSyncOverlay(make([{recordUsage:'Platform',module:'M1',group:'G1'}])); assert.deepEqual(r.batches,[]); assert.match(r.issues[0].reason,/no eligible/);
 const ambiguous={...catalog,groups:[...catalog.groups,{module:'M2',group:'G1',name:'G1',groupId:'13'}]};
 const x=planSyncOverlay({...make([g1]),catalog:ambiguous}); assert.deepEqual(x.batches,[]); assert.ok(x.issues.some(i=>/uniquely mapped/.test(i.reason)));
});
test('review identity changes with saved filter or draft revision',()=>{
 const base=planSyncOverlay(make()); assert.notEqual(base.reviewKey,planSyncOverlay(make([g1])).reviewKey); assert.notEqual(base.reviewKey,planSyncOverlay({...make(),revision:2}).reviewKey);
});
