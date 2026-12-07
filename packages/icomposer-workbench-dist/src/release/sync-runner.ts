/**
 * Fixture-oriented Sync execution state machine. Not registered in the Host or
 * connected to any real filesystem/IMO adapter: those integrations must prove
 * their own contracts before a whole-workspace Sync can be exposed.
 */
export type SyncBatchResult = Readonly<{ items: readonly Readonly<{ path: string; status: "success" | "failed" | "unknown" }>[] }>;
export type SyncPlan = Readonly<{ id: string; commit: string; target: string; batches: readonly (readonly string[])[]; totalFiles: number }>;
export type SyncProgress = Readonly<{
  phase: "idle" | "replacing" | "pushing" | "finished" | "blocked";
  replaced: number; totalFiles: number; processed: number; totalPush: number;
  batch: number; batches: number; elapsedMs: number;
  succeeded: number; failed: number; unknown: number; skipped: number;
}>;
export type SyncRunnerPorts = Readonly<{
  current(plan: SyncPlan): Promise<boolean>;
  replace(plan: SyncPlan, progress: (completed: number) => void): Promise<void>;
  push(paths: readonly string[], plan: SyncPlan): Promise<SyncBatchResult>;
  now(): number;
}>;

/** In-memory single-flight and replay guard for a single prepared fixture plan. */
export class SyncFixtureRunner {
  #state: SyncProgress | undefined;
  #claimed = false;
  #startedAt = 0;
  readonly #plan: SyncPlan;
  readonly #ports: SyncRunnerPorts;
  constructor(plan: SyncPlan, ports: SyncRunnerPorts) { this.#plan = structuredClone(plan); this.#ports = ports; }
  status(): SyncProgress | undefined {
    return this.#state && { ...this.#state, elapsedMs: Math.max(0, this.#ports.now() - this.#startedAt) };
  }
  async execute(id: string): Promise<SyncProgress> {
    if (id !== this.#plan.id || this.#claimed) throw new Error("Sync preview is stale or already used");
    // Claim synchronously before the first asynchronous current-state check.
    this.#claimed = true;
    this.#startedAt = this.#ports.now();
    const totalPush = this.#plan.batches.reduce((sum, batch) => sum + batch.length, 0);
    this.#state = { phase: "idle", replaced: 0, totalFiles: this.#plan.totalFiles, processed: 0, totalPush,
      batch: 0, batches: this.#plan.batches.length, elapsedMs: 0, succeeded: 0, failed: 0, unknown: 0, skipped: 0 };
    if (!(await this.#ports.current(this.#plan))) { this.#state = { ...this.#state, phase: "blocked", skipped: totalPush }; return this.status()!; }
    this.#state = { ...this.#state, phase: "replacing" };
    try {
      await this.#ports.replace(this.#plan, completed => {
        if (Number.isSafeInteger(completed) && completed >= this.#state!.replaced && completed <= this.#plan.totalFiles)
          this.#state = { ...this.#state!, replaced: completed };
      });
    } catch { this.#state = { ...this.#state, phase: "blocked", skipped: totalPush }; return this.status()!; }
    for (const [index, batch] of this.#plan.batches.entries()) {
      if (!(await this.#ports.current(this.#plan))) break;
      this.#state = { ...this.#state, phase: "pushing", batch: index + 1 };
      let result: SyncBatchResult;
      try { result = await this.#ports.push(batch, this.#plan); }
      catch { result = { items: [] }; }
      // A missing, duplicate, foreign or malformed receipt is unknown; never
      // invent per-asset success from a batch-level exit code.
      const items = Array.isArray(result?.items) ? result.items : [];
      const invalid = items.some(item => !item || !batch.includes(item.path) || !["success", "failed", "unknown"].includes(item.status))
        || new Set(items.map(item => item?.path)).size !== items.length;
      let succeeded = 0, failed = 0, unknown = 0;
      for (const path of batch) {
        const status = invalid ? "unknown" : items.find(item => item.path === path)?.status ?? "unknown";
        if (status === "success") succeeded++; else if (status === "failed") failed++; else unknown++;
      }
      this.#state = { ...this.#state, processed: this.#state.processed + batch.length,
        succeeded: this.#state.succeeded + succeeded, failed: this.#state.failed + failed, unknown: this.#state.unknown + unknown };
      if (failed || unknown) break; // Never retry an uncertain or failed batch automatically.
    }
    this.#state = { ...this.#state, phase: "finished", skipped: totalPush - this.#state.processed };
    return this.status()!;
  }
}
