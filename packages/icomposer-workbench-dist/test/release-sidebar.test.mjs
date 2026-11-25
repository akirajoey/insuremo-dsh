import assert from "node:assert/strict";
import test from "node:test";
import { mountReleaseDraftClient } from "../src/client/release-draft.ts";

function signal(value) {
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(next) { value = next; for (const listener of listeners) listener(); },
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test("release registration hides the guide and vetoes direct opens across workspace switches", async t => {
  const mounted = signal(undefined);
  const workspaces = signal({ phase: "ready", items: [
    { workspaceId: "composer", path: "/composer", sessionIds: ["a"] },
    { workspaceId: "ordinary", path: "/ordinary", sessionIds: ["b"] },
  ] });
  let definition;
  let body;
  let dispose;
  let finishFirst;
  let first = true;
  const calls = [];
  const previousWindow = globalThis.window;
  globalThis.window = globalThis;
  t.after(() => { dispose?.(); globalThis.window = previousWindow; });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request.workspaceId);
    if (first) {
      first = false;
      await new Promise(resolve => { finishFirst = resolve; });
    }
    const context = request.workspaceId === "composer" ? { eligible: true, target: null, draft: { revision: 1 }, preview: null } : { eligible: false };
    return { ok: true, json: async () => ({ ok: true, result: context }) };
  });
  const services = {
    sidebarRight: { mounted }, workspaces: { list: workspaces },
    sidebarRightTabs: { register(value) { definition = value; return () => { definition = undefined; }; } },
    slots: { inject(_name, register) { return register(); }, register(_entry, render) { body = render; return () => { body = undefined; }; } },
  };
  const ctx = {
    inject(keys, apply) {
      assert.ok(keys.every(key => key in services));
      apply({ get: key => services[key], effect: effect => { dispose = effect(); } });
    },
  };
  mountReleaseDraftClient(ctx);
  assert.equal(typeof body, "function");
  assert.equal(definition.guide, undefined);
  assert.equal(definition.canOpen(), false);
  mounted.set("a");
  assert.equal(definition.canOpen(), false);
  mounted.set("b");
  await flush();
  finishFirst();
  await flush();
  assert.equal(definition.guide, undefined);
  assert.equal(definition.canOpen(), false);
  mounted.set("a");
  await flush();
  assert.equal(definition.guide[0].title(), "Release");
  assert.equal(definition.canOpen(), true);
  mounted.set(undefined);
  assert.equal(definition.canOpen(), false);
  assert.equal(definition.guide, undefined);
  assert.deepEqual(calls, ["composer", "ordinary", "composer"]);
});
