import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOriginSession, shouldRecordTerminal, syncStatusRecord } from '../src/release/sync-origin.ts';

const ok = (sessionId, ids = ['A']) => resolveOriginSession({ sessionId, workspaceSessionIds: ids, hasSession: id => id === 'A' || id === 'B' });

test('the originating session is accepted only when it belongs to the bound workspace', () => {
  assert.deepEqual(ok('A'), { ok: true, sessionId: 'A' });
  assert.deepEqual(ok('C'), { ok: false, reason: 'session-not-in-workspace' });
  assert.deepEqual(ok(undefined), { ok: false, reason: 'no-origin-session' });
  assert.deepEqual(ok(''), { ok: false, reason: 'no-origin-session' });
  assert.deepEqual(ok('x'.repeat(200)), { ok: false, reason: 'no-origin-session' });
  assert.deepEqual(resolveOriginSession({ sessionId: 'A', workspaceSessionIds: ['A'], hasSession: () => false }),
    { ok: false, reason: 'session-unavailable' });
});

test('a status record carries the run id and observed counts, with no source or secrets', () => {
  const record = syncStatusRecord({ runId: 'r1', planId: 'p1', workspaceId: 'w1', phase: 'finished',
    batches: 3, processed: 405, pushTotal: 405, succeeded: 405, failed: 0, unknown: 0, skipped: 0 });
  assert.deepEqual(record, { runId: 'r1', planId: 'p1', workspaceId: 'w1', phase: 'finished',
    batches: 3, processed: 405, pushTotal: 405, succeeded: 405, failed: 0, unknown: 0, skipped: 0 });
  assert.equal(JSON.stringify(record).includes('groovy'), false);
  assert.equal(syncStatusRecord({ ...record, message: 'x'.repeat(900) }).message?.length, 500);
});

test('a terminal record is written once per run even after remount or repeated polling', () => {
  const recorded = new Set();
  assert.equal(shouldRecordTerminal(recorded, 'r1'), true);
  recorded.add('r1');
  assert.equal(shouldRecordTerminal(recorded, 'r1'), false);
  assert.equal(shouldRecordTerminal(recorded, 'r2'), true);
});
