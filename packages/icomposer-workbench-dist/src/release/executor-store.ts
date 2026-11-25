import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { fingerprint } from "./plan.ts";

interface StoredRun { id: string; targetKey: string }

/** Local-filesystem fixture store. SQLite releases target locks when a host exits. */
export class ExecutorStore<Run extends StoredRun> {
  readonly #root: string;
  readonly #db: DatabaseSync;

  constructor(root: string) {
    mkdirSync(root, { recursive: true });
    this.#root = realpathSync(root);
    this.#db = new DatabaseSync(join(this.#root, "release-executor.sqlite"));
    this.#db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, target TEXT NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS runs_by_target ON runs(target);`);
  }

  close(): void { this.#db.close(); }

  #decode(row: Record<string, unknown>): Run {
    const { id, target, payload, checksum } = row;
    if (typeof payload !== "string" || fingerprint(payload) !== checksum) throw new Error("Invalid executor journal checksum");
    const record = JSON.parse(payload) as Run;
    if (record.id !== id || record.targetKey !== target) throw new Error("Invalid executor journal identity");
    return record;
  }

  get(id: string): Run | undefined {
    const row = this.#db.prepare("SELECT * FROM runs WHERE id = ?").get(id);
    return row && this.#decode(row);
  }

  forTarget(target: string): Run[] {
    return this.#db.prepare("SELECT * FROM runs WHERE target = ?").all(target).map(row => this.#decode(row));
  }

  /** Single statement makes duplicate confirmation atomic across store handles. */
  insert(record: Run): Run {
    const payload = JSON.stringify(record);
    this.#db.prepare("INSERT INTO runs VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING")
      .run(record.id, record.targetKey, payload, fingerprint(payload));
    return this.get(record.id)!;
  }

  /** Call only while holding the target lock. The full intent or receipt commits atomically. */
  save(record: Run): void {
    const payload = JSON.stringify(record);
    const result = this.#db.prepare("UPDATE runs SET payload = ?, checksum = ? WHERE id = ? AND target = ?")
      .run(payload, fingerprint(payload), record.id, record.targetKey);
    if (result.changes !== 1) throw new Error("Executor journal record unavailable");
  }

  async withTarget<T>(target: string, work: () => Promise<T>): Promise<T> {
    if (!/^sha256:[a-f0-9]{64}$/.test(target)) throw new Error("Invalid executor lock key");
    const lock = new DatabaseSync(join(this.#root, `target-${target.slice(7)}.sqlite`));
    try {
      // Separate database per target keeps the journal and other targets writable.
      const deadline = Date.now() + 30_000;
      for (;;) {
        try { lock.exec("BEGIN IMMEDIATE"); break; }
        catch (error) {
          const code = (error as { errcode?: number }).errcode;
          if (code === undefined || ![5, 6].includes(code & 255) || Date.now() >= deadline) throw error;
          await setTimeout(10);
        }
      }
      return await work();
    } finally { lock.close(); }
  }
}
