import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";

// Resolve React from this package's own node_modules (it is a declared devDependency),
// so the fixture runs identically on any platform and any checkout location.
const anchor = createRequire(import.meta.url);
const reactUrl = pathToFileURL(anchor.resolve("react")).href;
registerHooks({ resolve(name, context, next) { return name === "react" ? { shortCircuit: true, url: reactUrl } : next(name, context); } });
const React = anchor("react");
const { DiffPreview, mountReleaseDraftClient } = await import("../src/client/release-draft.ts");
const { ReactCurrentDispatcher } = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

const target = { profile: "ptdev:gbsbaselineptdev", revision: 1, environment: "imo_kic_insuremo_ptdev", gateway: "gw", tenant: "gbsbaselineptdev" };
const scope = { recordUsage: "BusinessCore", module: "PUB", group: "Test_Group" };
const draft = { revision: 2, repository: "https://git.example/project.git", branch: "main", subdirectory: "", scope };
const nodes = tree => tree && typeof tree === "object" ? [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)] : [];

/** Minimal hook dispatcher: one instance per rendered component. */
function dispatcher() {
  const hooks = [];
  let cursor = 0;
  const effects = [];
  return {
    render(fn) {
      cursor = 0;
      ReactCurrentDispatcher.current = {
        useState(initial) { const i = cursor++; if (!(i in hooks)) hooks[i] = initial; return [hooks[i], next => { hooks[i] = typeof next === "function" ? next(hooks[i]) : next; }]; },
        useRef(initial) { const i = cursor++; return hooks[i] ??= { current: initial }; },
        useEffect(effect, deps) { const i = cursor++; if (i in hooks && deps.every((value, j) => value === hooks[i].deps[j])) return; effects.push(() => { hooks[i]?.dispose?.(); hooks[i] = { deps, dispose: effect() }; }); },
        useSyncExternalStore(_subscribe, snapshot) { return snapshot(); },
      };
      try { return fn(); } finally { ReactCurrentDispatcher.current = null; for (const effect of effects.splice(0)) effect(); }
    },
    unmount() { for (const hook of hooks) hook?.dispose?.(); },
  };
}

test("context is fetched once at boot, polled only while the pane is mounted, and bursts coalesce", async t => {
  const old = { window: globalThis.window, fetch: globalThis.fetch,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  t.after(() => {
    globalThis.window = old.window; globalThis.fetch = old.fetch;
    globalThis.setTimeout = old.setTimeout; globalThis.clearTimeout = old.clearTimeout;
    globalThis.setInterval = old.setInterval; globalThis.clearInterval = old.clearInterval;
  });
  globalThis.window = globalThis;
  const realSetTimeout = globalThis.setTimeout;
  let nextId = 0;
  const timeouts = new Map();
  const intervals = new Map();
  globalThis.setTimeout = (fn, ms) => { const id = ++nextId; timeouts.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = id => { timeouts.delete(id); };
  globalThis.setInterval = (fn, ms) => { const id = ++nextId; intervals.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = id => { intervals.delete(id); };
  t.after(() => { for (const id of [...timeouts.keys()]) timeouts.delete(id); for (const id of [...intervals.keys()]) intervals.delete(id); });

  const calls = [];
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request.operation);
    return { ok: true, json: async () => ({ ok: true, result: { eligible: true, target, draft, preview: null } }) };
  };
  const mounted = (() => {
    let value = "session-a";
    const listeners = new Set();
    return { getSnapshot: () => value, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      set(next) { value = next; for (const listener of listeners) listener(); } };
  })();
  const workspaces = (() => {
    const listeners = new Set();
    return { getSnapshot: () => ({ phase: "ready", items: [{ workspaceId: "ws-a", path: "/ws-a", sessionIds: ["session-a"] },
      { workspaceId: "ws-b", path: "/ws-b", sessionIds: ["session-b"] }] }), subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      emit() { for (const listener of listeners) listener(); } };
  })();
  let paneRender;
  let dispose;
  const seats = {
    sidebarRight: { mounted }, workspaces: { list: workspaces },
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (_name, register) => register(), register: (_entry, render) => { paneRender = render; return () => {}; } },
  };
  mountReleaseDraftClient({ inject: (_keys, apply) => apply({ get: key => seats[key], effect: effect => { dispose = effect(); } }) });

  // Boot probe resolves eligibility; no polling until the pane exists.
  assert.deepEqual(calls, ["context"]);
  assert.equal(intervals.size, 0, "no background interval before the pane is mounted");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  const pane = dispatcher();
  pane.render(() => paneRender());
  assert.equal(calls.length, 2, "opening the pane refreshes at once");
  assert.equal(intervals.size, 1, "one poll while mounted");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  // A burst of store emissions inside the coalescing window issues one request.
  workspaces.emit(); workspaces.emit(); workspaces.emit();
  assert.equal(timeouts.size, 1, "burst collapses into one trailing timer");
  assert.equal(calls.length, 2, "no request before the trailing timer fires");
  for (const { fn } of [...timeouts.values()]) fn();
  timeouts.clear();
  assert.equal(calls.length, 3, "burst produced exactly one request");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  // A scope identity change still refreshes immediately, bypassing the delay.
  mounted.set("session-b");
  assert.equal(calls.length, 4, "identity change refreshes immediately");
  assert.equal(timeouts.size, 0, "identity change cancels the pending trailing refresh");

  // Closing the pane stops polling and the background refresh.
  pane.unmount();
  assert.equal(intervals.size, 0, "unmount stops polling");
  workspaces.emit();
  for (const { fn } of [...timeouts.values()]) fn();
  timeouts.clear();
  assert.equal(calls.length, 4, "closed pane issues no background refresh");

  dispose();
  assert.equal(intervals.size, 0);
});

test("a specific target issue wins over override guidance until a target exists", t => {
  const issue = { code: "profile-tenant-missing", message: "The selected Profile has no tenant code. Reselect it in the Profile Picker, or repair the CLI profile metadata." };
  const context = { eligible: true, draft, target };
  const render = props => {
    const instance = dispatcher();
    return instance.render(() => DiffPreview({ context, workspaceId: "ws-a", draft, ...props }));
  };
  const reasonOf = tree => nodes(tree).find(node => node.type === "p" && node.props.role === "status")?.props.children;
  const partialDraft = { ...draft, scope: { ...scope, group: "" } };
  assert.equal(reasonOf(render({ context: { ...context, target: null, targetIssue: issue }, draft: partialDraft })), issue.message,
    "the target issue is shown verbatim, not the generic prompt");
  assert.equal(reasonOf(render({ draft: partialDraft })), "Fill every Advanced override field, or clear them to compare all source scopes.",
    "override guidance only appears once the target resolves");
  assert.equal(reasonOf(render({ context: { ...context, target: null, targetIssue: null }, draft: partialDraft })), "Select a Profile in the Profile Picker.",
    "a missing issue falls back to the plain prompt");
});

test("returning focus re-reads the target without a restart", async t => {
  const old = { window: globalThis.window, fetch: globalThis.fetch };
  t.after(() => { globalThis.window = old.window; globalThis.fetch = old.fetch; });
  const handlers = new Map();
  globalThis.window = {
    addEventListener(type, handler) { handlers.set(type, handler); },
    removeEventListener(type) { handlers.delete(type); },
  };
  const calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body).operation);
    return { ok: true, json: async () => ({ ok: true, result: { eligible: true, target, targetIssue: null, draft, preview: null } }) };
  };
  const mounted = { getSnapshot: () => "session-a", subscribe: () => () => {} };
  const workspaces = { list: {
    getSnapshot: () => ({ phase: "ready", items: [{ workspaceId: "ws-a", path: "/ws-a", sessionIds: ["session-a"] }] }),
    subscribe: () => () => {},
  } };
  const seats = {
    sidebarRight: { mounted }, workspaces,
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (_name, register) => register(), register: () => () => {} },
  };
  let dispose;
  mountReleaseDraftClient({ inject: (_keys, apply) => apply({ get: key => seats[key], effect: effect => { dispose = effect(); } }) });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ["context"]);
  assert.equal(typeof handlers.get("focus"), "function", "focus listener registered");
  handlers.get("focus")();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ["context", "context"], "focus triggers one retarget read");
  dispose();
  assert.equal(handlers.has("focus"), false, "listener removed on dispose");
});

test("Generate diff reports the first failing precondition and ignores clicks during a branch lookup", t => {
  const context = { eligible: true, draft, target };
  const render = props => {
    const instance = dispatcher();
    const tree = instance.render(() => DiffPreview({ context, workspaceId: "ws-a", draft, ...props }));
    return { tree, instance };
  };
  const reasonOf = tree => nodes(tree).find(node => node.type === "p" && node.props.role === "status")?.props.children;
  const generate = tree => nodes(tree).find(node => node.type === "button" && node.props.children === "Generate diff");

  assert.equal(reasonOf(render({ context: { ...context, target: null } }).tree), "Select a Profile in the Profile Picker.");
  assert.equal(reasonOf(render({ draft: { ...draft, scope: { ...scope, group: "" } } }).tree), "Fill every Advanced override field, or clear them to compare all source scopes.");
  const automatic = { ...draft, scope: { recordUsage: "", module: "", group: "" } };
  assert.equal(reasonOf(render({ context: { ...context, draft: automatic }, draft: automatic }).tree), undefined,
    "empty overrides need no typing and enable the automatic comparison");
  assert.equal(reasonOf(render({ draft: { ...draft, branch: "other" } }).tree), "Save the draft to compare the pinned branch.");
  assert.equal(reasonOf(render({ branchReady: false }).tree), "Connect the repository and choose a branch.");
  assert.equal(reasonOf(render({ connecting: true }).tree), "Waiting for the branch check to finish.");
  assert.equal(reasonOf(render({}).tree), undefined, "a satisfied form shows no reason");
  assert.equal(generate(render({}).tree).props.disabled, false);

  let requests = 0;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async () => { requests += 1; return { ok: true, json: async () => ({ ok: true, result: {} }) }; };
  const waiting = render({ connecting: true });
  assert.equal(generate(waiting.tree).props.disabled, true);
  generate(waiting.tree).props.onClick();
  assert.equal(requests, 0, "click during a branch lookup is ignored");
});
