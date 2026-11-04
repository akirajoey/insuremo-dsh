// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NewSessionTitle,
  NewSessionTitleController,
  NewSessionTitleNotice,
  type NewSessionTitleSummary,
} from "../src/client/NewSessionTitle.tsx";
import { LocaleRuntime } from "@deepseek-ai/dsh-client-locale/client";
import { SlotTestRuntime } from "@deepseek-ai/dsh-client-test-runtime";
import { apply, inject } from "../src/client/index.ts";

interface Harness {
  readonly controller: NewSessionTitleController;
  readonly rename: ReturnType<typeof vi.fn>;
  readonly sessions: {
    list: { getSnapshot(): { byId: Record<string, NewSessionTitleSummary> }; subscribe(listener: () => void): () => void };
    binding(id: string): { session: { rename(title: string): Promise<{ ok: boolean; value?: { title: string }; error?: { message: string } }> } } | undefined;
  };
  setBlank(id: string, blank: boolean): void;
  setPreset(id: string, preset: string | null): void;
  remove(id: string): void;
}

function harness(
  renameResult: { ok: boolean; value?: { title: string }; error?: { message: string } } = { ok: true, value: { title: "x" } },
  renameImpl?: () => Promise<{ ok: boolean; value?: { title: string }; error?: { message: string } }>,
): Harness {
  const byId: Record<string, NewSessionTitleSummary> = {
    s1: { id: "s1", blank: true, projectionValues: { agentPreset: "standard" } },
    s2: { id: "s2", blank: true, projectionValues: { agentPreset: "standard" } },
  };
  const listeners = new Set<() => void>();
  const rename = vi.fn(renameImpl ?? (async () => renameResult));
  const sessions = {
    list: {
      getSnapshot: () => ({ byId }),
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
    binding: (id: string) => id in byId ? { session: { rename } } : undefined,
  };
  const notify = (): void => { for (const listener of [...listeners]) listener(); };
  return {
    controller: new NewSessionTitleController(sessions),
    rename,
    sessions,
    setBlank: (id, blank) => { byId[id] = { ...byId[id]!, blank }; notify(); },
    setPreset: (id, preset) => { byId[id] = { ...byId[id]!, projectionValues: { agentPreset: preset } }; notify(); },
    remove: (id) => { delete byId[id]; notify(); },
  };
}

afterEach(() => { vi.useRealTimers(); });

describe("TASK-188 New Session title staging", () => {
  it("does not rename before the public blank flag turns false; applies exactly once", async () => {
    const h = harness();
    h.controller.stage("s1", "  My title  ");
    expect(h.rename).not.toHaveBeenCalled();
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    expect(h.rename).toHaveBeenCalledWith("My title");
    h.setBlank("s1", false);
    await Promise.resolve();
    expect(h.rename).toHaveBeenCalledTimes(1);
    h.controller.dispose();
  });

  it("keeps the stage after a failed first send (blank stays true)", async () => {
    const h = harness();
    h.controller.stage("s1", "Retry title");
    expect(h.rename).not.toHaveBeenCalled();
    h.setBlank("s1", true);
    await Promise.resolve();
    expect(h.rename).not.toHaveBeenCalled();
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    h.controller.dispose();
  });

  it("clears a pre-send stage without renaming", async () => {
    const h = harness();
    h.controller.stage("s1", "Cancel me");
    h.controller.clear("s1");
    h.setBlank("s1", false);
    await Promise.resolve();
    expect(h.rename).not.toHaveBeenCalled();
    h.controller.dispose();
  });

  it("keeps sessions isolated and never renames twice", async () => {
    const h = harness();
    h.controller.stage("s1", "First");
    h.controller.stage("s2", "Second");
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledWith("First"));
    h.setBlank("s2", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledWith("Second"));
    expect(h.rename).toHaveBeenCalledTimes(2);
    h.controller.dispose();
  });

  it("surfaces a rejected rename transport without an unhandled rejection", async () => {
    const h = harness(undefined, () => Promise.reject(new Error("transport")));
    h.controller.stage("s1", "Broken");
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.controller.getNotice()?.message).toBe("transport"));
    h.controller.dispose();
  });

  it("ignores a late rejection after controller disposal", async () => {
    let reject: ((error: Error) => void) | undefined;
    const h = harness(undefined, () => new Promise((_resolve, fail) => { reject = fail; }));
    h.controller.stage("s1", "Late");
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    h.controller.dispose();
    reject?.(new Error("late"));
    await Promise.resolve();
    expect(h.controller.getNotice()).toBeNull();
  });

  it("surfaces a failed rename without retrying or blocking the send", async () => {
    const h = harness({ ok: false, error: { message: "title-invalid" } });
    h.controller.stage("s1", "Broken");
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    expect(h.controller.getNotice()?.message).toBe("title-invalid");
    h.controller.dispose();
  });

  it("renders a visible failure notice when rename is refused", async () => {
    const h = harness({ ok: false, error: { message: "title-invalid" } });
    h.controller.stage("s1", "Broken");
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    const view = render(<NewSessionTitleNotice controller={h.controller} t={key => key} />);
    expect(view.getByRole("alert").textContent).toContain("title-invalid");
    view.unmount();
    h.controller.dispose();
  });

  it("clears the old stage when the preset disappears and the input is cleared before send", async () => {
    const h = harness();
    let state: { byId: Record<string, NewSessionTitleSummary> } = h.sessions.list.getSnapshot();
    const useSessions = <T,>(selector: (value: typeof state) => T): T => selector(state);
    const view = render(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={h.controller} />);
    fireEvent.click(view.getByRole("checkbox"));
    fireEvent.change(view.getByRole("textbox"), { target: { value: "Old title" } });
    h.setPreset("s1", null);
    state = h.sessions.list.getSnapshot();
    view.rerender(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={h.controller} />);
    fireEvent.change(view.getByRole("textbox"), { target: { value: "" } });
    h.setBlank("s1", false);
    await Promise.resolve();
    expect(h.rename).not.toHaveBeenCalled();
    view.unmount();
    h.controller.dispose();
  });

  it("clears a staged title when an unchecked hero remounts on the same blank session", async () => {
    const h = harness();
    const useSessions = <T,>(selector: (state: { byId: Record<string, NewSessionTitleSummary> }) => T): T => selector(h.sessions.list.getSnapshot());
    const first = render(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={h.controller} />);
    fireEvent.click(first.getByRole("checkbox"));
    first.unmount();
    const second = render(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={h.controller} />);
    h.setBlank("s1", false);
    await Promise.resolve();
    expect(h.rename).not.toHaveBeenCalled();
    second.unmount();
    h.controller.dispose();
  });

  it("drops pending and applied state when the session disappears from the list", async () => {
    const h = harness();
    h.controller.stage("s1", "Gone");
    h.remove("s1");
    h.controller.stage("s1", "Gone");
    h.setBlank("s1", false);
    await Promise.resolve();
    expect(h.rename).not.toHaveBeenCalled();
    h.controller.dispose();
  });

  it("keeps a staged title when the hero component unmounts", async () => {
    const h = harness();
    const useSessions = <T,>(selector: (state: { byId: Record<string, NewSessionTitleSummary> }) => T): T => selector(h.sessions.list.getSnapshot());
    const view = render(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={h.controller} />);
    fireEvent.click(view.getByRole("checkbox"));
    expect(h.rename).not.toHaveBeenCalled();
    view.unmount();
    h.setBlank("s1", false);
    await vi.waitFor(() => expect(h.rename).toHaveBeenCalledTimes(1));
    h.controller.dispose();
  });

  it("declares the new public client packages in both plugin manifests", () => {
    const status = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"));
    const aggregate = JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/icomposer-workbench-dist/package.json"), "utf8"));
    for (const pkg of ["@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-api-remotes", "@deepseek-ai/dsh-client-ui-conversation"]) {
      expect(status.dsh.client.inject).toContain(pkg);
    }
    for (const pkg of ["@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-api-remotes"]) {
      expect(aggregate.dsh.client.inject).toContain(pkg);
    }
  });

  it("registers through the official conversation.hero.options list and declares the sessions service", async () => {
    expect(inject).toContain("sessions");
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
      clear: () => { values.clear(); },
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() { return values.size; },
    });
    const runtime = await SlotTestRuntime.create();
    try {
      await runtime.declare({ "conversation.hero.options": { kind: "list", scope: "session" } });
      const locale = new LocaleRuntime(runtime.ctx);
      runtime.ctx.provide("locale", locale);
      runtime.slots.installLocale(locale);
      const feature = await runtime.mount({ inject, apply });
      expect(runtime.slots.entries("conversation.hero.options").map(entry => entry.options.id)).toEqual(["insuremo-new-session-title"]);
      await feature.dispose();
    } finally {
      await runtime.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("defaults to the public preset name, follows preset changes while blank, and preserves typed text", async () => {
    const h = harness();
    const roster = async () => ({ ok: true as const, value: { presets: [{ id: "standard", name: "Standard mode" }, { id: "ptc", name: "PTC mode" }] } });
    h.controller.dispose();
    const controller = new NewSessionTitleController(h.sessions, roster);
    const stage = vi.spyOn(controller, "stage");
    const clear = vi.spyOn(controller, "clear");
    let state: { byId: Record<string, NewSessionTitleSummary> } = h.sessions.list.getSnapshot();
    const useSessions = <T,>(selector: (value: typeof state) => T): T => selector(state);
    const view = render(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={controller} />);
    await act(async () => { await Promise.resolve(); });
    expect(stage).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("checkbox"));
    expect(stage).toHaveBeenLastCalledWith("s1", "Standard mode");
    const input = view.getByRole("textbox");
    fireEvent.change(input, { target: { value: "My title" } });
    expect(stage).toHaveBeenLastCalledWith("s1", "My title");
    h.setPreset("s1", "ptc");
    state = h.sessions.list.getSnapshot();
    view.rerender(<NewSessionTitle sessionId="s1" useSessions={useSessions} controller={controller} />);
    expect(stage).toHaveBeenLastCalledWith("s1", "My title");
    fireEvent.change(input, { target: { value: "" } });
    expect(stage).toHaveBeenLastCalledWith("s1", "PTC mode");
    fireEvent.click(view.getByRole("checkbox"));
    expect(clear).toHaveBeenCalledWith("s1");
    view.unmount();
    controller.dispose();
  });
});
