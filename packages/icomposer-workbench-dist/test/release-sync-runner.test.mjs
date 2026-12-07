import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSyncManifest } from '../src/release/sync-manifest.ts';
import { SyncFixtureRunner } from '../src/release/sync-runner.ts';

const paths = Array.from({length: 405}, (_,i)=>`src/dev/Tenant/G/${i%2?'api':'function'}/F${i}/F${i}.groovy`);
const manifest=buildSyncManifest(paths);
const plan={id:'p',commit:'a'.repeat(40),target:'fixture',batches:manifest.batches,totalFiles:paths.length};

test('fixture progress advances only after each real batch outcome', async () => {
  const calls=[]; let release; let entered; let clock=0;
  const waiting=new Promise(resolve=>{entered=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  const runner=new SyncFixtureRunner(plan, {now:()=>clock, current:async()=>true,
    replace:async (_p,progress)=>{progress(200); assert.equal(runner.status().replaced,200); progress(405);},
    push:async batch=>{calls.push([...batch]); if(calls.length===1){entered(); await hold;} return {items:batch.map(path=>({path,status:'success'}))};}});
  const running=runner.execute('p'); await waiting; clock=3000;
  assert.equal(runner.status().phase,'pushing'); assert.equal(runner.status().processed,0);
  assert.equal(runner.status().batch,1); assert.equal(runner.status().elapsedMs,3000);
  await assert.rejects(runner.execute('p'), /already used/);
  release(); const result=await running;
  assert.deepEqual(calls.map(c=>c.length),[200,200,5]);
  assert.equal(result.succeeded,405); assert.equal(result.processed,405); assert.equal(result.skipped,0);
});

test('replacement failure or stale target prevents any push', async () => {
  for (const stale of [false,true]) {
    let calls=0;
    const runner=new SyncFixtureRunner(plan,{now:()=>0,current:async()=>!stale,replace:async()=>{throw Error('fixture');},push:async()=>{calls++;return {items:[]};}});
    const result=await runner.execute('p');
    assert.equal(calls,0); assert.equal(result.phase,'blocked'); assert.equal(result.skipped,405);
  }
});

test('unknown second batch stops without retry and reports remaining skipped', async () => {
  let calls=0;
  const runner=new SyncFixtureRunner(plan,{now:()=>0,current:async()=>true,replace:async(_p,progress)=>progress(405),push:async batch=>{calls++;return {items:calls===1?batch.map(path=>({path,status:'success'})):[]};}});
  const result=await runner.execute('p');
  assert.equal(calls,2); assert.equal(result.succeeded,200); assert.equal(result.unknown,200); assert.equal(result.skipped,5);
  await assert.rejects(runner.execute('p'), /already used/);
});

test('mixed and missing per-asset receipts are never promoted to success', async () => {
 const small={...plan,batches:[plan.batches[0].slice(0,3)],totalFiles:3};
 const [a,b]=small.batches[0];
 const runner=new SyncFixtureRunner(small,{now:()=>0,current:async()=>true,replace:async()=>{},push:async()=>({items:[{path:a,status:'success'},{path:b,status:'failed'}]})});
 const result=await runner.execute('p');
 assert.equal(result.succeeded,1); assert.equal(result.failed,1); assert.equal(result.unknown,1);
});
