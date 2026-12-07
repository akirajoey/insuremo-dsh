/**
 * MBR-20261125: the Profile Picker and the Release pane must address the same
 * current workspace, so a selection made in the Picker is the one Release reads.
 *
 * Both cases below are the observed Release failure: the pane resolves its
 * workspace from the right sidebar's on-screen Session, while the Picker could
 * only see its own `retainedBy.mainView` feed. With no main-view marker the
 * Picker wrote `global`; with more than one retained Session it named whichever
 * entry came first. Either way Release kept reading `workspace:<id>`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleRuntime } from "@deepseek-ai/dsh-client-locale/client";
import { SlotTestRuntime, usePinnedBrowserLanguages } from "@deepseek-ai/dsh-client-test-runtime";
import { apply, inject, NS } from "../src/client/index.ts";
import { zh } from "../src/client/locales.ts";

usePinnedBrowserLanguages("zh-CN");

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** A minimal snapshot store, the shape `sidebarRight.mounted` publishes. */
function seat(initial: string | undefined) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: (): string | undefined => value,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: string | undefined): void {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

describe("MBR-20261125 current workspace identity", () => {
  let runtime: SlotTestRuntime;
  let locale: LocaleRuntime;

  beforeEach(async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
      clear: () => { values.clear(); },
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() { return values.size; },
    });
    runtime = await SlotTestRuntime.create();
    await runtime.declare({ "sidebar.footer.action": { kind: "list", scope: "root" } });
    locale = new LocaleRuntime(runtime.ctx);
    runtime.ctx.provide("locale", locale);
    runtime.slots.installLocale(locale);
  });

  afterEach(async () => {
    await runtime.dispose();
    vi.unstubAllGlobals();
  });

  it("selects into the on-screen workspace even when no Session carries a main-view marker", async () => {
    const onScreen = seat(undefined);
    runtime.ctx.provide("sidebarRight", { mounted: onScreen } as never);
    const session = await runtime.sessions.add({ id: "session-a", summary: { cwd: "/project-a" } });
    await runtime.workspaces.update(draft => {
      draft.items = [{ workspaceId: "workspace-a", title: "Project A", path: "/project-a", sessionIds: [session] }];
    });
    // The Release pane's seat names the Session; nothing retained it in the main view.
    onScreen.set(session);
    const urls: string[] = [];
    const bodies: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (init?.body !== undefined) bodies.push({ url, body: JSON.parse(String(init.body)) });
      if (url.includes("/actions/active-profile")) return jsonResponse({ ok: true, result: { status: "completed", profile: "ptdev:gbsbaselineptdev", workspaceId: "workspace-a" } });
      return jsonResponse({ auth: { profiles: [{ name: "ptdev:gbsbaselineptdev", sourceScope: "workspace", isActive: true }], activeProfileName: "ptdev:gbsbaselineptdev" } });
    }));
    await runtime.mount({ inject, apply });
    const view = runtime.renderSlot("sidebar.footer.action", { wide: true });
    (await view.view.findByRole("button", { name: new RegExp(zh.label) })).click();
    await vi.waitFor(() => expect(view.view.getByRole("option", { name: /ptdev:gbsbaselineptdev/ })).toBeTruthy());

    const overview = urls.filter(url => url.includes("/overview?"));
    expect(overview.length).toBeGreaterThan(0);
    expect(overview.every(url => url.includes("workspaceId=workspace-a"))).toBe(true);

    // The selection itself must land on `workspace:workspace-a`, the key Release reads.
    (await view.view.findByRole("option", { name: /ptdev:gbsbaselineptdev/ })).click();
    const picked = bodies.find(entry => entry.url.includes("/actions/active-profile"));
    expect(picked?.body).toEqual({ profile: "ptdev:gbsbaselineptdev", workspaceId: "workspace-a" });
  });

  it("follows the on-screen Session rather than another main-view-retained one", async () => {
    const onScreen = seat(undefined);
    runtime.ctx.provide("sidebarRight", { mounted: onScreen } as never);
    const first = await runtime.sessions.add({ id: "session-old", summary: { cwd: "/project-a" } });
    runtime.sessions.retain(first, { source: "mainView" });
    const second = await runtime.sessions.add({ id: "session-new", summary: { cwd: "/project-b" } });
    runtime.sessions.retain(second, { source: "mainView" });
    await runtime.workspaces.update(draft => {
      draft.items = [
        { workspaceId: "workspace-a", title: "Project A", path: "/project-a", sessionIds: [first] },
        { workspaceId: "workspace-b", title: "Project B", path: "/project-b", sessionIds: [second] },
      ];
    });
    onScreen.set(second);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse({ auth: { profiles: [{ name: "portal:ssapoc", sourceScope: "workspace", isActive: true }], activeProfileName: "portal:ssapoc" } });
    }));
    await runtime.mount({ inject, apply });
    const view = runtime.renderSlot("sidebar.footer.action", { wide: true });
    (await view.view.findByRole("button", { name: new RegExp(zh.label) })).click();
    await vi.waitFor(() => expect(view.view.getByRole("option", { name: /portal:ssapoc/ })).toBeTruthy());

    const overview = urls.filter(url => url.includes("/overview?"));
    expect(overview.length).toBeGreaterThan(0);
    expect(overview.every(url => url.includes("workspaceId=workspace-b"))).toBe(true);
  });

  it("retargets when the right sidebar moves to another workspace", async () => {
    const onScreen = seat(undefined);
    runtime.ctx.provide("sidebarRight", { mounted: onScreen } as never);
    const a = await runtime.sessions.add({ id: "session-a", summary: { cwd: "/project-a" } });
    const b = await runtime.sessions.add({ id: "session-b", summary: { cwd: "/project-b" } });
    await runtime.workspaces.update(draft => {
      draft.items = [
        { workspaceId: "workspace-a", title: "Project A", path: "/project-a", sessionIds: [a] },
        { workspaceId: "workspace-b", title: "Project B", path: "/project-b", sessionIds: [b] },
      ];
    });
    onScreen.set(a);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return jsonResponse({ auth: { profiles: [{ name: "profile-b", sourceScope: "workspace", isActive: true }], activeProfileName: "profile-b" } });
    }));
    await runtime.mount({ inject, apply });
    const view = runtime.renderSlot("sidebar.footer.action", { wide: true });
    (await view.view.findByRole("button", { name: new RegExp(zh.label) })).click();
    await vi.waitFor(() => expect(view.view.getByRole("option", { name: /profile-b/ })).toBeTruthy());
    onScreen.set(b);
    await vi.waitFor(() => expect(urls.at(-1)).toContain("workspaceId=workspace-b"));
  });
});
