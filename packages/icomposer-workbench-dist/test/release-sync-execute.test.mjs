import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyReceipt } from '../src/release/sync-receipt.ts';
import { SyncRun } from '../src/release/sync-execute.ts';

const root = '/fixture/ws';
const rel = ['src/dev/Tenant/G1/api/A/A.groovy', 'src/dev/Tenant/G1/function/F/F.groovy'];
const abs = rel.map(path => `${root}/${path}`);

// Row shape captured from the authorized read-only PTDEV dry-run.
const row = (file, over = {}) => ({ action: 'dry-run-push', caller_checks: null, compiled: true, conflict: false,
  conflict_strategy: 'fail', dry_run: true, file, kind: file.includes('/function/') ? 'function' : 'api', local_refreshed: false, metadata_updated: false,
  metadata_warning: null, name: file.split('/')[file.split('/').length - 2], remote_id: '1', remote_saved: false, remote_version: '1', snapshot_warning: null,
  test_opened: false, test_url: null, test_warning: null, would_compile: true, ...over });
const reply = (successes, failures = []) => JSON.stringify({ continue_on_error: false, dry_run: true,
  execution_order: [...successes, ...failures].map(r => r.file), failures, keep_order: false,
  successes, total: successes.length + failures.length });

test('all-clean dry-run maps every requested file and names the contract', () => {
  const receipt = classifyReceipt(reply(abs.map(file => row(file))), rel, { root, dryRun: true });
  assert.deepEqual(receipt.items.map(item => item.status), ['success', 'success']);
  assert.equal(receipt.contract, 'verified-dry-run');
  assert.equal(receipt.unmapped, false);
  assert.deepEqual(receipt.conflicts, []);
});

test('dry-run refuses a different remote asset name', () => {
 const receipt=classifyReceipt(reply([row(abs[0],{name:'Different'})]),[rel[0]],{root,dryRun:true});
 assert.equal(receipt.items[0].status,'unknown');
});

test('a conflict row is a failure even with empty failures and a clean exit', () => {
  const receipt = classifyReceipt(reply([
    row(abs[0], { action: 'conflict-needs-strategy', conflict: true, would_compile: false }),
    row(abs[1]),
  ]), rel, { root, dryRun: true });
  assert.deepEqual(receipt.items.map(item => item.status), ['failed', 'success']);
  assert.deepEqual(receipt.conflicts, [rel[0]]);
  assert.equal(receipt.items[0].action, 'conflict-needs-strategy');
  assert.equal(receipt.items[0].conflict, true);
});

test('rows may arrive in the failures array and still map', () => {
  const receipt = classifyReceipt(reply([row(abs[1])], [row(abs[0], { action: 'failed', conflict: false })]), rel, { root, dryRun: true });
  assert.deepEqual(receipt.items.map(item => item.status), ['failed', 'success']);
});

test('a dry-run row never counts as a real push', () => {
  const receipt = classifyReceipt(reply(abs.map(file => row(file))), rel, { root, dryRun: false });
  assert.deepEqual(receipt.items.map(item => item.status), ['unknown', 'unknown']);
  assert.equal(receipt.dryRun, false);
});

test('real push success literals stay unknown until confirmed', () => {
  const receipt = classifyReceipt(reply(abs.map(file => row(file, { action: 'pushed', dry_run: false }))), rel, { root, dryRun: false });
  assert.deepEqual(receipt.items.map(item => item.status), ['unknown', 'unknown'], 'pushed is a TODO literal, not proof');
});

test('real push success needs explicit save and compile for an evidenced kind', () => {
  const real = rows => JSON.stringify({dry_run:false,successes:rows,failures:[]});
  const good = row(abs[0], {action:'push',dry_run:false,remote_saved:true,compiled:true});
  assert.deepEqual(classifyReceipt(real([good]),[rel[0]],{root,dryRun:false}).items.map(x=>x.status),['success']);
  for (const change of [{compiled:false},{remote_saved:false},{conflict:undefined},{kind:'function'},{action:'pushed'},{dry_run:true}])
    assert.equal(classifyReceipt(real([{...good,...change}]),[rel[0]],{root,dryRun:false}).items[0].status,'unknown');
  const failure=JSON.stringify({dry_run:false,successes:[],failures:[good]});
  assert.equal(classifyReceipt(failure,[rel[0]],{root,dryRun:false}).items[0].status,'failed');
});

// Function rows were captured live in output/release-sync/live-ptdev-fn-2 with the
// same action/save/compile flags as the API rows in live-ptdev-uw-3.
test('a Function row with the observed live flags is successful', () => {
  const fn = row(abs[1], {action:'push',dry_run:false,kind:'function',remote_saved:true,compiled:true,would_compile:true,metadata_updated:true});
  const receipt = classifyReceipt(JSON.stringify({dry_run:false,successes:[fn],failures:[]}),[rel[1]],{root,dryRun:false});
  assert.equal(receipt.items[0].status,'success');
  assert.equal(receipt.items[0].action,'push');
});

test('a Function row without full save-and-compile evidence stays unknown', () => {
  const base = {action:'push',dry_run:false,kind:'function',remote_saved:true,compiled:true};
  for (const change of [{compiled:false},{remote_saved:false},{kind:'api'},{action:'dry-run-push'},{dry_run:true},{conflict:true}]) {
    const fn = row(abs[1], {...base,...change});
    assert.equal(classifyReceipt(JSON.stringify({dry_run:false,successes:[fn],failures:[]}),[rel[1]],{root,dryRun:false}).items[0].status,
      change.kind === 'api' ? 'unknown' : change.conflict ? 'failed' : 'unknown', JSON.stringify(change));
  }
});

test('unobserved kinds never inherit api or function success', () => {
  for (const kind of ['model','hook','batch']) {
    const path = `src/dev/Tenant/G1/${kind}/M/M.groovy`;
    const rowFor = row(`${root}/${path}`, {action:'push',dry_run:false,kind,remote_saved:true,compiled:true});
    assert.equal(classifyReceipt(JSON.stringify({dry_run:false,successes:[rowFor],failures:[]}),[path],{root,dryRun:false}).items[0].status,
      'unknown', kind);
  }
});

test('eleven evidenced API-shaped successes map independently', () => {
  const paths=Array.from({length:11},(_,i)=>`src/dev/Tenant/G1/api/A${i}/A${i}.groovy`);
  const rows=paths.map(path=>row(`${root}/${path}`,{action:'push',dry_run:false,kind:'api',remote_saved:true,compiled:true}));
  const body=JSON.stringify({dry_run:false,successes:rows,failures:[]});
  assert.equal(classifyReceipt(body,paths,{root,dryRun:false}).items.filter(item=>item.status==='success').length,11);
  rows[3].compiled=false;
  const mixed=classifyReceipt(JSON.stringify({dry_run:false,successes:rows,failures:[]}),paths,{root,dryRun:false});
  assert.equal(mixed.items[3].status,'unknown'); assert.equal(mixed.items.filter(item=>item.status==='success').length,10);
});

test('absolute paths outside the bound root, unknown actions and duplicates are unknown', () => {
  const foreign = classifyReceipt(reply(abs.map((file, i) => row(i === 0 ? '/elsewhere/ws/api/A/A.groovy' : file))), rel, { root, dryRun: true });
  assert.deepEqual(foreign.items.map(item => item.status), ['unknown', 'success']);
  assert.equal(foreign.unmapped, true);
  const unknownAction = classifyReceipt(reply(abs.map(file => row(file, { action: 'mystery' }))), rel, { root, dryRun: true });
  assert.deepEqual(unknownAction.items.map(item => item.status), ['unknown', 'unknown']);
  const duplicate = classifyReceipt(reply([row(abs[0]), row(abs[0]), row(abs[1])]), rel, { root, dryRun: true });
  assert.deepEqual(duplicate.items.map(item => item.status), ['unknown', 'success']);
  assert.equal(duplicate.unmapped, true);
});

test('malformed replies are unmapped rather than partially trusted', () => {
  for (const text of ['not json', JSON.stringify({ total: 2, failures: [], successes: [{ file: abs[0] }] }),
    JSON.stringify({ results: abs.map(file => ({ file, action: 'success' })) }), JSON.stringify({ successes: [], failures: [] })]) {
    const receipt = classifyReceipt(text, rel, { root, dryRun: true });
    assert.equal(receipt.unmapped, true, text);
    assert.deepEqual(receipt.items.map(item => item.status), ['unknown', 'unknown']);
  }
});

function runner(overrides = {}) {
  const calls = []; let release = () => {}; let entered = () => {};
  const held = new Promise(resolve => { release = resolve; });
  const reached = new Promise(resolve => { entered = resolve; });
  const ports = {
    current: async () => true,
    preflight: overrides.preflight ?? (async () => ({ ok: true, conflicts: [] })),
    replace: async progress => { calls.push('replace'); progress(1); },
    push: async batch => { calls.push('push'); if (overrides.hold === true && calls.filter(c => c === 'push').length === 1) { entered(); await held; }
      return { items: batch.map(path => ({ path, status: 'success' })) }; },
  };
  const run = new SyncRun({ planId: 'p', batches: [rel], replaceTotal: 1, now: () => 0, ports });
  return { run, calls, release, reached };
}

test('an all-clean preflight proceeds to replace then push', async () => {
  const f = runner();
  const status = await f.run.run();
  assert.deepEqual(f.calls, ['replace', 'push']);
  assert.equal(status.phase, 'finished'); assert.equal(status.succeeded, 2);
});

test('a conflict blocks before any local write and any push', async () => {
  const f = runner({ preflight: async () => ({ ok: false, conflicts: [rel[0]] }) });
  const status = await f.run.run();
  assert.deepEqual(f.calls, [], 'neither replace nor push may run');
  assert.equal(status.phase, 'blocked');
  assert.deepEqual(status.conflicts, [rel[0]]);
  assert.match(status.message, /conflict strategy/);
});

test('an unmapped or failed preflight blocks too', async () => {
  for (const preflight of [async () => { throw new Error('spawn'); }, async () => ({ ok: false, conflicts: [] })]) {
    const f = runner({ preflight });
    const status = await f.run.run();
    assert.deepEqual(f.calls, []); assert.equal(status.phase, 'blocked');
  }
});

test('progress is pollable while a batch is in flight', async () => {
  const f = runner({ hold: true });
  const running = f.run.run(); await f.reached;
  const mid = f.run.status();
  assert.equal(mid.phase, 'pushing'); assert.equal(mid.batch, 1); assert.equal(mid.processed, 0);
  assert.equal(mid.receiptContract, 'verified-dry-run');
  f.release(); const done = await running;
  assert.equal(done.phase, 'finished'); assert.equal(done.succeeded, 2);
});

test('stale target blocks before preflight and never touches files', async () => {
  let touched = 0;
  const run = new SyncRun({ planId: 'p', batches: [rel], replaceTotal: 1, now: () => 0, ports: {
    current: async () => false, preflight: async () => { touched++; return { ok: true, conflicts: [] }; },
    replace: async () => { touched++; }, push: async () => { touched++; return { items: [] }; } } });
  const status = await run.run();
  assert.equal(status.phase, 'blocked'); assert.equal(touched, 0);
});

test('replacement failure yields zero pushes', async () => {
  let pushed = 0;
  const run = new SyncRun({ planId: 'p', batches: [rel], replaceTotal: 1, now: () => 0, ports: {
    current: async () => true, preflight: async () => ({ ok: true, conflicts: [] }),
    replace: async () => { throw Error('Scoped replacement failed; original source restored'); },
    push: async () => { pushed++; return { items: [] }; } } });
  const status = await run.run();
  assert.equal(pushed, 0); assert.equal(status.phase, 'blocked'); assert.match(status.message, /original source restored/);
});

test('a short real-push receipt stops the run with the missing file unknown', async () => {
  let calls = 0;
  const run = new SyncRun({ planId: 'p', batches: [rel], replaceTotal: 0, now: () => 0, ports: {
    current: async () => true, preflight: async () => ({ ok: true, conflicts: [] }), replace: async () => {},
    push: async batch => { calls++; return { items: [{ path: batch[0], status: 'success' }] }; } } });
  const status = await run.run();
  assert.equal(calls, 1); assert.equal(status.unknown, 1); assert.equal(status.skipped, 0); assert.equal(status.phase, 'blocked');
});
