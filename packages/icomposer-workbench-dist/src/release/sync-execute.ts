/**
 * Host-side run state for one reviewed Sync plan: scoped local switch then
 * sequential profile-bound batch pushes, with a pollable progress record.
 *
 * The runner is transport-agnostic; the Host supplies the scoped transition and
 * the `imo icomposer push batch` invocation. Claiming happens synchronously
 * before the first await, so a replay or a second click cannot start again.
 */
export type RunPhase = "claimed" | "preflight" | "replacing" | "pushing" | "finished" | "blocked";
export type RunStatus = Readonly<{
  planId: string; phase: RunPhase; replaced: number; replaceTotal: number; batches: number;
  batch: number; processed: number; pushTotal: number; succeeded: number; failed: number;
  unknown: number; skipped: number; elapsedMs: number; conflicts: readonly string[];
  message?: string; receiptContract: "verified-dry-run";
}>;
export type RunPorts = Readonly<{
  /** Revalidate draft, source and target; false means stale. */
  current(): Promise<boolean>;
  /**
   * Read-only native dry-run over every planned batch, run BEFORE any local
   * write. A conflict, failure, unknown row or unmapped reply blocks the run.
   */
  preflight(): Promise<{ ok: boolean; conflicts: readonly string[]; message?: string }>;
  replace(progress: (done: number, total: number) => void): Promise<void>;
  push(batch: readonly string[]): Promise<{ items: readonly { path: string; status: "success" | "failed" | "unknown" }[] }>;
  now(): number;
}>;

export class SyncRun {
  #phase: RunPhase = "claimed";
  #replaced = 0; #batch = 0; #processed = 0; #succeeded = 0; #failed = 0; #unknown = 0;
  #startedAt = 0; #message: string | undefined; #conflicts: readonly string[] = [];
  readonly #planId: string;
  readonly #batches: readonly (readonly string[])[];
  readonly #replaceTotal: number;
  readonly #pushTotal: number;
  readonly #ports: RunPorts;
  readonly #clock: () => number;

  constructor(input: { planId: string; batches: readonly (readonly string[])[]; replaceTotal: number; now(): number; ports: RunPorts }) {
    this.#planId = input.planId; this.#batches = input.batches.map(batch => [...batch]);
    this.#replaceTotal = input.replaceTotal; this.#ports = input.ports;
    this.#pushTotal = this.#batches.reduce((sum, batch) => sum + batch.length, 0);
    this.#clock = input.now;
    this.#startedAt = input.now();
  }

  status(): RunStatus {
    return { planId: this.#planId, phase: this.#phase, replaced: this.#replaced, replaceTotal: this.#replaceTotal,
      batches: this.#batches.length, batch: this.#batch, processed: this.#processed, pushTotal: this.#pushTotal,
      succeeded: this.#succeeded, failed: this.#failed, unknown: this.#unknown,
      skipped: this.#pushTotal - this.#processed, elapsedMs: Math.max(0, this.#clock() - this.#startedAt),
      conflicts: this.#conflicts, receiptContract: "verified-dry-run", ...(this.#message ? { message: this.#message } : {}) };
  }

  /** Run to completion. Only the owning Host may call this, exactly once. */
  async run(): Promise<RunStatus> {
    if (!(await this.#ports.current())) { this.#phase = "blocked"; this.#message = "Release draft, scope or Active Profile changed after review"; return this.status(); }
    this.#phase = "preflight";
    let preflight: { ok: boolean; conflicts: readonly string[]; message?: string };
    try { preflight = await this.#ports.preflight(); }
    catch { preflight = { ok: false, conflicts: [], message: "The native dry-run could not be completed; nothing was changed" }; }
    this.#conflicts = preflight.conflicts;
    if (!preflight.ok) { this.#phase = "blocked";
      this.#message = preflight.message ?? (preflight.conflicts.length
        ? `${preflight.conflicts.length} file(s) need a conflict strategy; nothing was changed`
        : "The native dry-run did not report every file as clean; nothing was changed");
      return this.status(); }
    if (!(await this.#ports.current())) { this.#phase = "blocked"; this.#message = "Release draft, workspace or Active Profile changed during preflight"; return this.status(); }
    this.#phase = "replacing";
    try {
      await this.#ports.replace(done => { this.#replaced = Math.min(this.#replaceTotal, Math.max(this.#replaced, done)); });
    } catch (error) {
      this.#phase = "blocked"; this.#message = error instanceof Error ? error.message : "Local replacement failed"; return this.status();
    }
    for (const batch of this.#batches) {
      if (!(await this.#ports.current())) { this.#phase = "blocked"; this.#message = "Release draft or Active Profile changed before this batch"; return this.status(); }
      this.#phase = "pushing"; this.#batch += 1;
      let items: readonly { path: string; status: "success" | "failed" | "unknown" }[];
      try { const result = await this.#ports.push(batch); items = Array.isArray(result?.items) ? result.items : []; }
      catch { items = []; }
      let stop = false;
      for (const path of batch) {
        const status = items.find(item => item.path === path)?.status ?? "unknown";
        if (status === "success") this.#succeeded += 1;
        else if (status === "failed") { this.#failed += 1; stop = true; }
        else { this.#unknown += 1; stop = true; }
      }
      this.#processed += batch.length;
      if (stop) { this.#phase = "blocked"; this.#message = "A batch did not report every requested file as pushed; no further batch was attempted";
        return this.status(); }
    }
    this.#phase = "finished"; return this.status();
  }
}
