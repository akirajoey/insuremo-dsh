import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const anchor = createRequire(import.meta.url);
const reactUrl = pathToFileURL(anchor.resolve('react')).href;
registerHooks({ resolve(name, context, next) {
  if (name === 'react') return { shortCircuit: true, url: reactUrl };
  return next(name, context);
} });
const { mountSyncStatusClient } = await import('../src/client/sync-status.ts');

/** Slot registry stub enforcing the real uniqueness rule. */
function context() {
  const entries = [];
  return {
    entries,
    slots: {
      inject: (_name, apply) => apply(),
      register(definition, component) {
        const key = `${definition.name}#${definition.id ?? ''}`;
        if (entries.some(entry => entry.key === key)) throw new Error(`duplicate slot entry ${key}`);
        entries.push({ key, definition, component });
        return () => {};
      },
    },
    effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose(); }; },
    get() { return undefined; },
  };
}
const read = async () => undefined;

test('one mount registers exactly one dock entry and one notice, sharing one tracker', () => {
  const ctx = context();
  const controller = mountSyncStatusClient(ctx, read);
  const dock = ctx.entries.filter(entry => entry.key === 'conversation.input.dock#workbench-sync-status');
  const notice = ctx.entries.filter(entry => entry.key === 'shell.overlay#workbench-sync-notice');
  assert.equal(dock.length, 1, 'exactly one dock entry');
  assert.equal(notice.length, 1, 'exactly one notice entry');
  const injected = dock[0].definition.inject('session-1');
  assert.equal(injected.controller, controller, 'the entry consumes this controller');
  assert.equal(dock[0].definition.inject('session-2').controller, controller, 'and the same one for every session');
});

test('a second mount is a hard error, so a duplicated call cannot hide', () => {
  const ctx = context();
  mountSyncStatusClient(ctx, read);
  assert.throws(() => mountSyncStatusClient(ctx, read), /duplicate slot entry/);
});

test('the client entry mounts the tracker exactly once, before the Release pane', () => {
  const source = readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8');
  const mounts = [...source.matchAll(/mountSyncStatusClient\(/gu)];
  assert.equal(mounts.length, 1, 'index.ts must mount the tracker exactly once');
  const tracker = source.indexOf('mountSyncStatusClient(');
  const release = source.indexOf('mountReleaseDraftClient(');
  assert.ok(release > tracker, 'the Release pane receives the controller that was just created');
  assert.match(source.slice(release, release + 120), /mountReleaseDraftClient\(ctx, controller\)/u,
    'the same instance is handed to the Release pane');
});
