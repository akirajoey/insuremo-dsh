/**
 * App-owned Sync run controller and its in-conversation status surfaces.
 *
 * The controller is created once per client plugin (inside `mountSyncStatusClient`),
 * not at module scope: it owns every timer and listener for the plugin's lifetime
 * and stops them on disposal. The Release pane only *hands a confirmed start to
 * the controller before it awaits the Host*; from then on the controller, not the
 * pane, keeps the run and its originating conversation. Switching chats, closing
 * the sidebar or losing the start response therefore cannot lose the run.
 *
 * The Host remains the only executor and status authority: the controller never
 * starts, retries or replays a run, and it only ever reads `sync-status`.
 */
import { createElement as h, useSyncExternalStore } from "react";
import type { Context } from "@deepseek-ai/cordis";

export type SyncPhase = "claimed" | "preflight" | "replacing" | "pushing" | "finished" | "blocked";
export type SyncStatusView = Readonly<{
  planId: string; phase: SyncPhase; replaced: number; replaceTotal: number; batches: number; batch: number;
  processed: number; pushTotal: number; succeeded: number; failed: number; unknown: number;
  skipped: number; elapsedMs: number; conflicts: readonly string[]; message?: string;
}>;
export type SyncRunEntry = Readonly<{
  runId: string; planId: string; workspaceId: string;
  /** `null` when the Host could not verify a conversation for this run. */
  originSessionId: string | null;
  status: SyncStatusView | null; terminal: boolean; degraded: boolean;
  /** Dismissal closes the app notice only; the originating chat keeps its card. */
  noticeDismissed: boolean;
}>;
/** One immutable, reference-stable snapshot; selectors run over `entries`. */
export type SyncSnapshot = Readonly<{ entries: readonly SyncRunEntry[] }>;
export type StatusRead = Readonly<{ status: SyncStatusView | null }>;
export type StatusReader = (workspaceId: string, planId: string) => Promise<StatusRead | undefined>;

const terminalPhase = (phase: SyncPhase): boolean => phase === "finished" || phase === "blocked";

/** Stable snapshot object so a store read never allocates during render. */
const EMPTY: SyncSnapshot = { entries: [] };

export class SyncRunController {
  private readonly runs = new Map<string, SyncRunEntry>();
  private snapshot: SyncSnapshot = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly failures = new Map<string, number>();
  private disposed = false;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  private readonly read: StatusReader;
  private readonly intervalMs: number;
  private readonly maxPolls: number;
  constructor(read: StatusReader, intervalMs = 700, maxPolls = 900) {
    this.read = read;
    this.intervalMs = intervalMs;
    this.maxPolls = maxPolls;
  }

  /** Reference-stable while nothing changed. */
  getSnapshot = (): SyncSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /**
   * Hand a confirmed start to the controller. Synchronous and idempotent per
   * `(workspaceId, planId)`: the first caller owns the run and its origin, so a
   * remount, a second click or a different chat can never replace them.
   */
  track(input: { workspaceId: string; planId: string; originSessionId: string; status?: SyncStatusView | null }): void {
    if (this.disposed) return;
    const key = `${input.workspaceId}:${input.planId}`;
    const existing = this.runs.get(key);
    if (existing !== undefined) {
      if (input.status !== undefined && input.status !== null && !existing.terminal) this.apply(key, input.status);
      return;
    }
    const settled = input.status !== undefined && input.status !== null && terminalPhase(input.status.phase);
    this.commit({ runId: input.planId, planId: input.planId, workspaceId: input.workspaceId,
      originSessionId: input.originSessionId === "" ? null : input.originSessionId,
      status: input.status ?? null, terminal: settled, degraded: false, noticeDismissed: false });
    if (settled) { this.settle(key); return; }
    this.schedule(key);
  }

  /**
   * Adopt a run the Host already holds (fresh client, remount, reload). The
   * origin must come from the Host, never from the mounted chat; `null` keeps the
   * run visible in Release without attributing it to any conversation.
   */
  adopt(input: { workspaceId: string; planId: string; originSessionId: string | null; status: SyncStatusView }): void {
    if (this.disposed) return;
    const key = `${input.workspaceId}:${input.planId}`;
    if (this.runs.has(key)) return; // the live owner keeps its own origin
    this.track({ workspaceId: input.workspaceId, planId: input.planId,
      originSessionId: input.originSessionId ?? "", status: input.status });
  }

  /** The start response arrived late; only the status is adopted, never a new run. */
  applyStartStatus(workspaceId: string, planId: string, status: SyncStatusView): void {
    if (this.disposed) return;
    const key = `${workspaceId}:${planId}`;
    if (!this.runs.has(key)) return;
    this.apply(key, status);
  }

  /** Restart status reads for a degraded run; never touches the Host write path. */
  retry(workspaceId: string, planId: string): void {
    if (this.disposed) return;
    const key = `${workspaceId}:${planId}`;
    const entry = this.runs.get(key);
    if (entry === undefined || entry.terminal) return;
    this.failures.set(key, 0);
    this.commit({ ...entry, degraded: false });
    this.schedule(key);
  }

  /** Forget a run whose start was refused, so no card claims a run that never began. */
  drop(workspaceId: string, planId: string): void {
    const key = `${workspaceId}:${planId}`;
    if (!this.runs.delete(key)) return;
    this.pending.delete(key);
    this.failures.delete(key);
    this.snapshot = { entries: [...this.runs.values()] };
    for (const listener of [...this.listeners]) listener();
  }

  /** Close the app notice only: the originating conversation keeps its card. */
  dismiss(workspaceId: string, planId: string): void {
    const key = `${workspaceId}:${planId}`;
    const entry = this.runs.get(key);
    if (entry === undefined) return;
    this.commit({ ...entry, noticeDismissed: true });
  }

  /** Runs visible in one conversation: only those that started there. */
  forSession(sessionId: string): readonly SyncRunEntry[] {
    // Dismissal never removes the card: it only closes the app-wide notice.
    return this.snapshot.entries.filter(entry => entry.originSessionId === sessionId);
  }

  /** Undismissed terminal runs, oldest first: the app notice reads this. */
  terminal(): readonly SyncRunEntry[] {
    return this.snapshot.entries.filter(entry => entry.terminal && !entry.noticeDismissed);
  }

  entry(workspaceId: string, planId: string): SyncRunEntry | undefined {
    return this.runs.get(`${workspaceId}:${planId}`);
  }

  /** Stop every timer and ignore late replies; used by plugin disposal. */
  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    this.listeners.clear();
  }

  private commit(entry: SyncRunEntry): void {
    this.runs.set(`${entry.workspaceId}:${entry.planId}`, entry);
    this.snapshot = { entries: [...this.runs.values()] };
    for (const listener of [...this.listeners]) listener();
  }

  private apply(key: string, status: SyncStatusView): void {
    const entry = this.runs.get(key);
    if (entry === undefined || entry.terminal) return; // a stale read never overrides a settlement
    const terminal = terminalPhase(status.phase);
    this.commit({ ...entry, status, terminal, degraded: false });
    if (terminal) this.settle(key);
  }

  private settle(key: string): void {
    const pending = this.pending.get(key);
    this.pending.delete(key);
    // The loop observes `terminal` on its next tick and stops itself.
    void pending?.catch(() => undefined);
    this.failures.delete(key);
  }

  /** One in-flight read loop per run; repeated calls never start a second. */
  private schedule(key: string): void {
    if (this.disposed || this.pending.has(key)) return;
    const task = this.loop(key).finally(() => { this.pending.delete(key); });
    this.pending.set(key, task);
  }

  private async loop(key: string): Promise<void> {
    const entry = this.runs.get(key);
    if (entry === undefined) return;
    for (let poll = 0; poll < this.maxPolls; poll += 1) {
      const timer = new Promise<void>(resolve => {
        const handle = setTimeout(() => { this.timers.delete(handle); resolve(); }, this.intervalMs);
        this.timers.add(handle);
      });
      await timer;
      if (this.disposed) return;
      const current = this.runs.get(key);
      if (current === undefined || current.terminal) return;
      const read = await this.read(current.workspaceId, current.planId).catch(() => undefined);
      if (this.disposed) return; // a late reply after disposal is dropped
      if (read === undefined || read.status === null) {
        const misses = (this.failures.get(key) ?? 0) + 1;
        this.failures.set(key, misses);
        if (misses >= 5 && !current.degraded) {
          // Say the status is unavailable instead of showing a frozen "running".
          this.commit({ ...current, degraded: true });
        }
        continue;
      }
      this.failures.set(key, 0);
      this.apply(key, read.status);
      if (this.runs.get(key)?.terminal === true) return;
    }
    const last = this.runs.get(key);
    if (last !== undefined && !last.terminal && !last.degraded) this.commit({ ...last, degraded: true });
  }
}

/** Human-readable line shared by the card, the notice and the pane. */
export function describeSyncStatus(entry: SyncRunEntry): string {
  const status = entry.status;
  if (status === null) return entry.degraded ? "status unavailable — retry read" : "starting";
  const counts = `${status.succeeded} succeeded, ${status.failed} failed, ${status.unknown} unknown, ${status.skipped} skipped`;
  return `${status.phase} · batch ${status.batch}/${status.batches} · ${status.processed}/${status.pushTotal} files · ${counts}${status.message ? ` · ${status.message}` : ""}`;
}

type EntryProps = Readonly<{ sessionId: string; controller: SyncRunController; onOpenSession?: (sessionId: string) => void }>;

/** Full-width card above the composer of the originating conversation. */
export function SyncStatusDock({ sessionId, controller }: EntryProps) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, () => EMPTY);
  // Filtering happens here, during render, never inside getSnapshot.
  const entries = snapshot.entries.filter(entry => entry.originSessionId === sessionId);
  if (entries.length === 0) return null;
  return h("div", { role: "status", "aria-label": "Release Sync status" },
    ...entries.map(entry => h("div", { key: entry.runId, "data-run": entry.runId },
      h("strong", null, entry.terminal
        ? `Sync ${entry.status?.phase === "finished" ? "finished" : "stopped"} · run ${entry.runId.slice(0, 8)}`
        : `Sync ${entry.status?.phase ?? "running"} · run ${entry.runId.slice(0, 8)}`),
      h("p", null, describeSyncStatus(entry)),
      entry.degraded && !entry.terminal
        ? h("button", { type: "button", onClick: () => controller.retry(entry.workspaceId, entry.planId) }, "Retry status read")
        : null)));
}

/** One dismissible terminal notice per run; it never steals focus by itself. */
export function SyncStatusNotice({ controller, onOpenSession }: { controller: SyncRunController; onOpenSession?: (sessionId: string) => void }) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, () => EMPTY);
  const latest = snapshot.entries.filter(entry => entry.terminal && !entry.noticeDismissed).at(-1);
  if (latest === undefined) return null;
  const succeeded = latest.status?.phase === "finished";
  return h("div", { role: "status", "aria-label": "Release Sync finished", "data-run": latest.runId },
    h("p", null, succeeded
      ? `Release Sync finished: ${latest.status?.succeeded ?? 0} of ${latest.status?.pushTotal ?? 0} files.`
      : `Release Sync stopped: ${latest.status?.failed ?? 0} failed, ${latest.status?.unknown ?? 0} unknown, ${latest.status?.skipped ?? 0} skipped.`),
    onOpenSession !== undefined
      ? h("button", { type: "button", onClick: () => onOpenSession(latest.originSessionId) }, "View in chat")
      : null,
    h("button", { type: "button", onClick: () => controller.dismiss(latest.workspaceId, latest.planId) }, "Dismiss"));
}

/**
 * Register the controller, the session-scoped card and the single app notice.
 * `read` is the Host status read; nothing here can execute a Sync.
 */
export function mountSyncStatusClient(ctx: Context, read: StatusReader): SyncRunController {
  const controller = new SyncRunController(read);
  // The optional navigation service is resolved explicitly; a missing service
  // leaves the notice without the action instead of hiding a failed call.
  const openSession = (sessionId: string): void => {
    const workspace = (ctx as unknown as { get?: (name: string) => { openSession?: (id: string) => void } | undefined }).get?.("uiWorkspace");
    workspace?.openSession?.(sessionId);
  };
  // Registration stays strict: one mount means one entry per slot. A duplicate id
  // is a real programming error that must surface, not be swallowed.
  ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
    name: "conversation.input.dock", id: "workbench-sync-status", order: 30,
    inject: (sessionId: string) => ({ sessionId, controller }),
  }, SyncStatusDock));
  ctx.slots.inject("shell.overlay", () => ctx.slots.register({
    name: "shell.overlay", id: "workbench-sync-notice",
    inject: () => ({ controller, onOpenSession: openSession }),
  }, SyncStatusNotice));
  ctx.effect(() => () => { controller.dispose(); }, "workbench-sync-status: controller disposal");
  return controller;
}

/** Transport ambiguity is not a refusal: the Host may have accepted the start. */
export function definitiveRefusal(code: string): boolean {
  return /^(sync-busy|sync-not-held|sync-expired|sync-review-mismatch|sync-digest-mismatch|invalid-release-draft|profile-required|release-workspace-unavailable)$/u.test(code);
}
