import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";

const anchor = createRequire(import.meta.url);
const reactUrl = pathToFileURL(anchor.resolve("react")).href;
registerHooks({ resolve(name, context, next) {
  if (name === "react") return { shortCircuit: true, url: reactUrl };
  return next(name, context);
} });
const React = anchor("react");
const { SyncStatusDock, SyncStatusNotice, SyncRunController, describeSyncStatus, definitiveRefusal } = await import("../src/client/sync-status.ts");
// React 18 keeps the hook dispatcher in `ReactCurrentDispatcher.current`; React 19
// exports the shared internals under a renamed symbol and keeps it in `H`. Accept
// either so this fixture runs across the declared peer range.
const ReactInternals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  ?? React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
/** Install the fixture dispatcher for one direct render. */
const setDispatcher = (dispatcher) => {
  if (ReactInternals.ReactCurrentDispatcher !== undefined) ReactInternals.ReactCurrentDispatcher.current = dispatcher;
  else ReactInternals.H = dispatcher;
};

const running = (over = {}) => ({ planId: "run-1", phase: "pushing", replaced: 1, replaceTotal: 1, batches: 3, batch: 2,
  processed: 120, pushTotal: 405, succeeded: 118, failed: 0, unknown: 0, skipped: 0, elapsedMs: 900, conflicts: [], ...over });
const done = (over = {}) => running({ phase: "finished", batch: 3, processed: 405, succeeded: 400, failed: 3, unknown: 2, skipped: 0, ...over });
const blocked = (over = {}) => running({ phase: "blocked", succeeded: 4, failed: 1, unknown: 0, skipped: 3, ...over });
const text = node => typeof node === "string" ? node
  : node === null || typeof node !== "object" ? "" : React.Children.toArray(node.props.children).map(text).join(" ");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** Render with a real-ish hook surface; the store read must be reference-stable. */
function render(Component, props) {
  const hooks = []; let cursor = 0; const effects = [];
  setDispatcher({
    useState(initial) { const i = cursor++; if (!(i in hooks)) hooks[i] = typeof initial === "function" ? initial() : initial; return [hooks[i], next => { hooks[i] = typeof next === "function" ? next(hooks[i]) : next; }]; },
    useEffect(effect) { const i = cursor++; effects.push(() => { hooks[i]?.(); hooks[i] = effect(); }); },
    useSyncExternalStore(subscribe, snapshot) { return snapshot(); },
  });
  try {
    Component(props);
    for (const run of effects.splice(0)) run();
    return Component(props);
  } finally { setDispatcher(null); }
}

const controller = (read, intervalMs = 0) => new SyncRunController(read, intervalMs, 50);

test('a confirmed start is kept before the Host answers, with the confirming chat as origin', () => {
  const c = controller(async () => ({ status: running({ batch: 1 }) }));
  // The pane hands the run over, then the chat switches: nothing here waits on a response.
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: null });
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "B", status: null });
  assert.deepEqual(c.forSession("A").map(entry => entry.runId), ["run-1"], 'A keeps the run');
  assert.deepEqual(c.forSession("B"), [], 'B never inherits it');
  // The late start response is adopted by the tracked run instead of creating one.
  c.applyStartStatus("w1", "run-1", running({ batch: 1 }));
  assert.equal(c.entry("w1", "run-1")?.status?.batch, 1);
  assert.equal(c.getSnapshot().entries.length, 1);
  c.dispose();
});

test('one in-flight status loop per run, and it settles once', async () => {
  let reads = 0;
  const c = controller(async () => { reads += 1; return { status: done({}) }; });
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: null });
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: null });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(reads, 1, 'a second registration never starts a second poller');
  assert.equal(c.entry("w1", "run-1")?.terminal, true);
  assert.equal(c.terminal().length, 1, 'exactly one terminal notice');
  c.dispose();
});

test('a stale read never overrides a settled run', async () => {
  const c = controller(async () => ({ status: running({ batch: 1 }) }));
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: done({}) });
  c.applyStartStatus("w1", "run-1", running({ batch: 1 }));
  assert.equal(c.entry("w1", "run-1")?.status?.phase, "finished");
  assert.equal(c.entry("w1", "run-1")?.terminal, true);
  c.dispose();
});

test('unreadable status becomes visibly unavailable instead of a frozen running card', async () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: null });
  await new Promise(resolve => setTimeout(resolve, 40));
  const entry = c.entry("w1", "run-1");
  assert.equal(entry?.degraded, true);
  assert.equal(entry?.terminal, false);
  assert.match(describeSyncStatus(entry), /status unavailable — retry read/);
  assert.match(text(render(SyncStatusDock, { sessionId: "A", controller: c })), /Retry status read/);
  c.dispose();
});

test('disposal stops reads and drops a late reply', async () => {
  let reads = 0; let release;
  const c = controller(() => { reads += 1; return new Promise(resolve => { release = () => resolve({ status: done({}) }); }); });
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: null });
  await new Promise(resolve => setTimeout(resolve, 5));
  c.dispose();
  release?.();
  await tick();
  assert.equal(c.entry("w1", "run-1")?.terminal, false, 'a reply after disposal settles nothing');
  const before = reads;
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(reads, before, 'no further reads after disposal');
});

test('snapshot identity is stable between changes, so a store read cannot loop', () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: running({}) });
  assert.equal(c.getSnapshot(), c.getSnapshot());
  const first = c.getSnapshot();
  c.dismiss("w1", "run-1");
  assert.notEqual(c.getSnapshot(), first);
  assert.equal(c.getSnapshot(), c.getSnapshot());
  c.dispose();
});

test('the card renders only in the originating conversation, with real counts', () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: done({ processed: 405, pushTotal: 405 }) });
  assert.match(text(render(SyncStatusDock, { sessionId: "A", controller: c })), /Sync finished · run run-1/);
  assert.match(text(render(SyncStatusDock, { sessionId: "A", controller: c })), /405\/405 files/);
  assert.equal(render(SyncStatusDock, { sessionId: "B", controller: c }), null, 'a same-workspace chat never shows another chat run');
  c.dispose();
});

test('the notice shows one blocked outcome, can be dismissed and never claims success', () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-1", originSessionId: "A", status: blocked({}) });
  const opens = [];
  const notice = render(SyncStatusNotice, { controller: c, onOpenSession: id => opens.push(id) });
  assert.match(text(notice), /stopped: 1 failed, 0 unknown, 3 skipped/);
  assert.equal(/finished/.test(text(notice)), false);
  const buttons = [];
  const collect = node => {
    for (const child of React.Children.toArray(node?.props?.children)) {
      if (typeof child !== "object" || child === null) continue;
      if (child.type === "button") buttons.push(child);
      collect(child);
    }
  };
  collect(notice);
  assert.equal(buttons.length, 2, 'View in chat plus Dismiss');
  buttons[0].props.onClick();
  assert.deepEqual(opens, ["A"], 'View in chat asks for the originating conversation');
  const dismiss = buttons.at(-1);
  assert.equal(text(dismiss), "Dismiss");
  dismiss.props.onClick();
  assert.equal(render(SyncStatusNotice, { controller: c }), null, 'a dismissed notice stays gone');
  c.dispose();
});

test('dismissal closes the notice only and leaves the originating card', () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-9", originSessionId: "A", status: done({ planId: "run-9" }) });
  c.dismiss("w1", "run-9");
  assert.equal(render(SyncStatusNotice, { controller: c }), null, 'notice is gone');
  assert.match(text(render(SyncStatusDock, { sessionId: "A", controller: c })), /Sync finished · run run-9/,
    'the chat keeps its result');
  c.dispose();
});

test('a run adopted without a verified origin renders in no conversation', () => {
  const c = controller(async () => undefined);
  c.adopt({ workspaceId: "w1", planId: "run-10", originSessionId: null, status: done({ planId: "run-10" }) });
  assert.equal(render(SyncStatusDock, { sessionId: "A", controller: c }), null);
  assert.equal(render(SyncStatusDock, { sessionId: "B", controller: c }), null);
  assert.equal(c.terminal().length, 1, 'the app notice still reports it');
  c.dispose();
});

test('adoption uses the Host origin and never overrides the live owner', () => {
  const c = controller(async () => undefined);
  c.track({ workspaceId: "w1", planId: "run-11", originSessionId: "A", status: running({ planId: "run-11" }) });
  c.adopt({ workspaceId: "w1", planId: "run-11", originSessionId: "B", status: done({ planId: "run-11" }) });
  assert.deepEqual(c.forSession("A").map(entry => entry.runId), ["run-11"]);
  assert.deepEqual(c.forSession("B"), [], 'a fresh client in B never inherits A history');
  c.dispose();
});

test('only a definitive refusal may drop a started run', async () => {
  for (const code of ["sync-busy", "sync-not-held", "sync-expired", "sync-review-mismatch", "profile-required", "invalid-release-draft", "release-workspace-unavailable"]) {
    assert.equal(definitiveRefusal(code), true, code);
  }
  for (const code of ["network", "abort", "timeout", "http-error", "parse-error"]) {
    assert.equal(definitiveRefusal(code), false, code);
  }
});
