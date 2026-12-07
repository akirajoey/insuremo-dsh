/**
 * MBR-20261125: Release and the Profile Picker must resolve one current
 * workspace. Release reads `workspace:<id>` for its Active Profile; the Picker
 * writes the same key. This test drives both real resolvers — the Release
 * client's `resolveScope` and the shared Picker resolver — from one state.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

/** CSS Modules are a build-time concern; the pane's stylesheet resolves to its class names here. */
const cssStub = "data:text/javascript,export%20default%20new%20Proxy(%7B%7D%2C%20%7B%20get%3A%20(_%2C%20key)%20%3D%3E%20String(key)%20%7D)";
registerHooks({ resolve(name, context, next) { return name.endsWith(".css") ? { shortCircuit: true, url: cssStub } : next(name, context); } });
const { resolveScope } = await import("../src/client/release-draft.ts");
import { resolveCurrentSession, resolveProfileTarget } from "../../ui-insuremo-status/src/client/current-workspace.ts";

const ready = items => ({ phase: "ready", items });

/** What the picker writes and Release reads for the same state. */
function pickerKey(target) {
  return target.kind === "workspace" ? `workspace:${target.workspaceId}` : target.kind;
}

test("Release and the Picker name the same workspace when no Session carries a main-view marker", () => {
  const workspaces = ready([{ workspaceId: "workspace-a", path: "/project-a", sessionIds: ["session-a"] }]);
  // The observed failure: the picker's own feed has no main-view marker at all.
  const sessions = { byId: { "session-a": { id: "session-a", retainedBy: {} } } };
  const scope = resolveScope("session-a", workspaces);
  const target = resolveProfileTarget(sessions, workspaces, "session-a");
  assert.ok(scope, "Release must resolve the on-screen workspace");
  assert.equal(pickerKey(target), `workspace:${scope.workspaceId}`);
  assert.equal(scope.workspaceId, "workspace-a");
  // The main-view fallback is unchanged for a host that reports no seat.
  assert.equal(resolveProfileTarget(sessions, workspaces).kind, "global");
});

test("Release and the Picker follow the on-screen Session, not another retained one", () => {
  const workspaces = ready([
    { workspaceId: "workspace-a", path: "/project-a", sessionIds: ["session-old"] },
    { workspaceId: "workspace-b", path: "/project-b", sessionIds: ["session-new"] },
  ]);
  // Both Sessions kept a main-view marker; only the seat says which is current.
  const sessions = { byId: {
    "session-old": { id: "session-old", retainedBy: { mainView: 1 } },
    "session-new": { id: "session-new", retainedBy: { mainView: 1 } },
  } };
  const scope = resolveScope("session-new", workspaces);
  const target = resolveProfileTarget(sessions, workspaces, "session-new");
  assert.equal(scope?.workspaceId, "workspace-b");
  assert.equal(pickerKey(target), "workspace:workspace-b");
});

test("no on-screen Session leaves Release without a scope and the Picker on its fallback", () => {
  const workspaces = ready([{ workspaceId: "workspace-a", path: "/project-a", sessionIds: ["session-a"] }]);
  const sessions = { byId: { "session-a": { id: "session-a", retainedBy: { mainView: 1 } } } };
  assert.equal(resolveScope(undefined, workspaces), null);
  // A host without the right sidebar seat keeps the main-view rule.
  assert.equal(pickerKey(resolveProfileTarget(sessions, workspaces)), "workspace:workspace-a");
  assert.equal(resolveCurrentSession(undefined, sessions), "session-a");
});

test("an ungrouped Session keeps the legacy global key on both sides", () => {
  const workspaces = ready([{ workspaceId: "workspace-a", path: "/project-a", sessionIds: ["session-a"] }]);
  const sessions = { byId: { "session-free": { id: "session-free", retainedBy: {} } } };
  assert.equal(resolveScope("session-free", workspaces), null);
  assert.equal(pickerKey(resolveProfileTarget(sessions, workspaces, "session-free")), "global");
});

test("an unsettled workspace list stays unavailable rather than guessing a key", () => {
  const workspaces = { phase: "pending", items: [{ workspaceId: "workspace-a", path: "/project-a", sessionIds: ["session-a"] }] };
  const sessions = { byId: {} };
  assert.equal(resolveScope("session-a", workspaces), null);
  assert.equal(resolveProfileTarget(sessions, workspaces, "session-a").kind, "unavailable");
});
